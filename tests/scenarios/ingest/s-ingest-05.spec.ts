// S-INGEST-05. Very large transcripts and the move of old bodies to blocks
// (2026-12-23-large-transcript-ingest): what needs a server of its own, with a small heap, a lease
// of a few seconds, a kill or a restart. The stand is the scenario's own (helpers/own-stand.ts).
//
//   1. A 300 MB transcript, over the 268 435 455 bytes that one jsonb array can hold, goes through
//      the ingest and every background job with a 256 MB heap, and needs about as much memory as a
//      50 MB one (AC-5, AC-7). The run in a memory-limited container is the load tool's.
//   2. A server killed in the middle of an ingest leaves the previous version (AC-6), and a line
//      over LOGS_MAX_LINE_MB is taken after the limit was raised (AC-9; the refusal: S-INGEST-03).
//   3. The migration of old bodies, stopped in the middle by a kill (AC-10).
//
// Only mode A: the auth mode does not matter here. The blocks an append or a re-upload writes:
// S-INGEST-02. The page that loads a log block by block: S-SESS-03.
import { createHash, randomBytes } from 'crypto';
import { isDeepStrictEqual } from 'util';
import { gunzipSync, gzipSync } from 'zlib';
import type { Pool } from 'pg';
import { expect, type ScenarioUser } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import { defaultGoldenBase, goldenRunId, materializeGolden, uploadGolden } from '../helpers/golden';
import {
  holdSessionTreeLock,
  measurementOutcomes,
  ndjson,
  postLogs,
  postLogsInSlices,
  settledBlocks,
  storedBody,
  storeOldBody,
} from '../helpers/ingest';
import { ownStandTest } from '../helpers/own-stand';
import { ownRepoId, promptSessionBodies, uploadPromptSession } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import { rawGet } from '../helpers/raw-http';
import { fakeAwsKeyId, waitForSessionSecrets } from '../helpers/secrets';
import { skipNewUserNudge } from '../helpers/teams';
import { scaled } from '../../timeout-scale';

const MB = 1024 * 1024;
const LEASE_MS = 3000;
const HEAP_MB = 256;
/** The most bytes PostgreSQL stores in one jsonb array. */
const JSONB_ARRAY_LIMIT = 268_435_455;
/** Peak memory of the 300 MB transcript, in peaks of the 50 MB one. */
const PEAK_RATIO_LIMIT = 1.4;

const ENV = { LOGS_MAX_BODY_MB: '8', UPLOAD_QUEUE_LEASE_TIMEOUT_MS: String(LEASE_MS) };
const SLICE_BYTES = 7 * MB;

const test = ownStandTest('a', ENV, { heapMb: HEAP_MB });

/** Random words to cut tool results from, so that they compress like text. */
const WORDS = (() => {
  const words = Array.from({ length: 5000 }, () => randomBytes(4).toString('hex').slice(0, 3 + Math.floor(Math.random() * 6)));
  let text = '';
  while (text.length < 5 * MB) text += `${words[Math.floor(Math.random() * words.length)]} `;
  return text;
})();

const TOOLS = [
  { name: 'Bash', input: { command: 'npm test' } },
  { name: 'PowerShell', input: { command: 'git commit -m "Large transcript"' } },
  { name: 'Write', input: { file_path: '/work/scn-repo/src/new.ts', content: 'a\nb\n' } },
];

interface Transcript {
  body: Buffer;
  turns: number;
  /** The same lines again: a transcript of this size is not kept twice in memory. */
  lines(): Generator<object>;
}

/**
 * A transcript of at least `bytes` bytes: turns of a prompt, a tool call, its result of 60 KB (one
 * of them 4 MB) and an answer. A longer one with the same `sessionId` starts with the same lines.
 * `secret` stands in the result of the first turn.
 */
function transcript(sessionId: string, bytes: number, secret = ''): Transcript {
  const start = Date.now() - 24 * 60 * 60 * 1000;
  const turn = (n: number): object[] => {
    const at = (sec: number) => new Date(start + n * 10_000 + sec * 1000).toISOString();
    const id = (part: string) => `${sessionId}-${part}${n}`;
    const tool = TOOLS[n % TOOLS.length];
    const size = n === 5 ? 4 * MB : 60_000;
    const from = (n * 7919) % (WORDS.length - size);
    const answer = (part: string, parent: string, sec: number, content: object) => ({
      type: 'assistant', uuid: id(part), parentUuid: id(parent), sessionId, timestamp: at(sec),
      message: { id: id(`m-${part}`), role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 10, output_tokens: 5 }, content: [content] },
    });
    return [
      {
        type: 'user', uuid: id('u'), ...(n > 0 ? { parentUuid: `${sessionId}-a${n - 1}` } : {}), sessionId, timestamp: at(0),
        message: { role: 'user', content: [{ type: 'text', text: `Large prompt ${n}` }] },
      },
      answer('t', 'u', 1, { type: 'tool_use', id: id('tool'), ...tool }),
      {
        type: 'user', uuid: id('r'), parentUuid: id('t'), sessionId, timestamp: at(2),
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: id('tool'), content: `${n === 0 ? secret : ''} ${WORDS.slice(from, from + size)}` }],
        },
      },
      answer('a', 'r', 3, { type: 'text', text: `Answer ${n}` }),
    ];
  };
  const chunks: Buffer[] = [];
  let total = 0;
  let turns = 0;
  while (total < bytes) {
    const chunk = Buffer.from(ndjson(turn(turns)));
    chunks.push(chunk);
    total += chunk.length;
    turns += 1;
  }
  return {
    body: Buffer.concat(chunks),
    turns,
    *lines() {
      for (let n = 0; n < turns; n += 1) yield* turn(n);
    },
  };
}

interface SystemInfo {
  memory: { processRssBytes: number };
  logBlocksMigration: { moved: number; remaining: number; failed: number; lastError: string | null; finishedAt: string | null };
}

async function systemInfo(admin: ScenarioUser): Promise<SystemInfo> {
  const res = await admin.api.get('/api/v1/admin/system');
  expect(res.status(), 'GET /api/v1/admin/system').toBe(200);
  return (await res.json()) as SystemInfo;
}

/** Reads the memory of the server until `stop`, which gives the peak and the slowest answer. */
function watchServer(admin: ScenarioUser): { stop(): Promise<{ peakBytes: number; slowestMs: number }> } {
  let running = true;
  let peakBytes = 0;
  let slowestMs = 0;
  const watch = (async () => {
    while (running) {
      const asked = Date.now();
      const { memory } = await systemInfo(admin);
      slowestMs = Math.max(slowestMs, Date.now() - asked);
      peakBytes = Math.max(peakBytes, memory.processRssBytes);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  })();
  // Reported by `stop`; without this an earlier failure of the test would hide behind it.
  watch.catch(() => undefined);
  return {
    async stop() {
      running = false;
      await watch;
      return { peakBytes, slowestMs };
    },
  };
}

interface ManifestPart {
  sessionId: string;
  logType: string;
  rev: string;
  blocks?: Array<{ rev: string; lines: number; bytes: number }>;
}

const sessionPath = (repoId: number, sessionId: string) => `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}`;

async function manifestParts(user: ScenarioUser, repoId: number, sessionId: string): Promise<ManifestPart[]> {
  const res = await user.api.get(`${sessionPath(repoId, sessionId)}/logs/parts`);
  expect(res.status(), `parts of ${sessionId}`).toBe(200);
  return ((await res.json()) as { parts: ManifestPart[] }).parts;
}

interface DerivedRow {
  session_pk: number;
  input_tokens: string;
  output_tokens: string;
  claude_line_count: number;
  commit_count: number;
  lines_added: number;
  workflows: unknown;
  workflows_version: number | null;
  tool_usage_version: number | null;
  okf_extract_version: number | null;
}

async function derivedRow(db: Pool, sessionId: string): Promise<DerivedRow> {
  const { rows } = await db.query<DerivedRow>(
    `SELECT s.id AS session_pk, ss.input_tokens, ss.output_tokens, ss.claude_line_count, ss.commit_count, ss.lines_added,
            ss.workflows, ss.workflows_version, s.tool_usage_version, s.okf_extract_version
       FROM sessions s JOIN session_stats ss ON ss.session_id = s.id WHERE s.session_id = $1`,
    [sessionId],
  );
  return rows[0];
}

test('@S-INGEST-05 a 300 MB transcript with a 256 MB heap: ingest, background jobs and reads need the memory of a 50 MB one @mode-a @serial', async ({
  api,
  db,
  users,
  ownStand,
  stand,
}) => {
  test.setTimeout(900_000);
  const run = randomBytes(4).toString('hex');
  const owner = await users.user('admin', { label: 'ing05' });
  const { key } = await createApiKey(owner.api);

  /** Takes a transcript of `megabytes` through everything the server does with it, from a fresh start. */
  const peakOf = async (megabytes: number): Promise<number> => {
    const sessionId = `ing05-${run}-${megabytes}`;
    const repoUrl = `https://git.arrakis.test/scn/${run}/ing05-${megabytes}`;
    const { artisyn } = promptSessionBodies({ sessionId, prompt: 'Large prompt 0', repoUrl });
    const secret = fakeAwsKeyId();
    const large = transcript(sessionId, megabytes * MB, secret);
    await ownStand.restart(ENV);
    const watched = watchServer(owner);
    const jobDone = (message: string, done: () => Promise<boolean>) =>
      expect.poll(done, { message: `${megabytes} MB: ${message}`, timeout: scaled(180_000), intervals: [500] }).toBe(true);

    await test.step(`${megabytes} MB: the ingest is done once, also when it is longer than the lease`, async () => {
      expect((await postLogs(api, key, { sessionId, type: 'artisyn' }, artisyn)).status()).toBe(201);
      await postLogsInSlices(api, key, { sessionId, type: 'claude' }, large.body, SLICE_BYTES);
      let attempts = 0;
      await expect
        .poll(
          async () => {
            const { rows } = await db.query<{ status: string; attempts: number; error_message: string | null }>(
              'SELECT status, attempts, error_message FROM upload_queue WHERE session_id = $1',
              [sessionId],
            );
            for (const row of rows) {
              attempts = Math.max(attempts, row.attempts);
              if (row.status === 'failed') throw new Error(`the ingest failed: ${row.error_message}`);
            }
            return rows.length;
          },
          { message: 'the queue is empty', timeout: 300_000, intervals: [200] },
        )
        .toBe(0);
      expect(attempts, 'no lost lease').toBe(0);
      const measured = async () =>
        (await db.query<{ outcome: string; duration_ms: number }>(
          "SELECT outcome, duration_ms FROM upload_queue_measurements WHERE session_id = $1 AND log_type = 'claude'",
          [sessionId],
        )).rows;
      await expect.poll(async () => (await measured()).map((m) => m.outcome)).toEqual(['success']);
      if (megabytes === 300) expect((await measured())[0].duration_ms, 'longer than the lease').toBeGreaterThan(LEASE_MS);

      const derived = await derivedRow(db, sessionId);
      expect(derived).toMatchObject({
        input_tokens: String(large.turns * 20),
        output_tokens: String(large.turns * 10),
        claude_line_count: large.turns * 4,
        lines_added: 0,
      });
      expect(derived.commit_count).toBeGreaterThan(0);
    });

    await test.step(`${megabytes} MB: every background job completes`, async () => {
      await jobDone('the blocks are compressed', async () => {
        const { rows } = await db.query('SELECT 1 FROM log_blocks b JOIN logs l ON l.id = b.log_id JOIN sessions s ON s.id = l.session_id WHERE s.session_id = $1 AND b.gz IS NULL', [sessionId]);
        return rows.length === 0;
      });
      await waitForSessionSecrets(owner.api, sessionId, (found) => found.findings.length > 0, 180_000);
      const { rows: scans } = await db.query<{ current: boolean }>(
        `SELECT NOT c.pending AND c.scanned_body_rev = l.body_rev AS current
           FROM secret_scan_state c JOIN logs l ON l.id = c.log_id JOIN sessions s ON s.id = l.session_id
          WHERE s.session_id = $1 AND l.log_type = 'claude'`,
        [sessionId],
      );
      expect(scans, 'the scan covers the stored version').toEqual([{ current: true }]);

      // The lines of an edit come with an artisyn upload, so the transcript is extracted again.
      const edit = {
        hook_event_name: 'PostToolUse', timestamp: new Date().toISOString(), session_id: sessionId, tool_name: 'Write',
        tool_use_id: `${sessionId}-tool2`, edit_result: { added: 5, removed: 0, changeKind: 'added', filePath: 'src/new.ts' },
      };
      expect((await postLogs(api, key, { sessionId, type: 'artisyn' }, artisyn + ndjson([edit]))).status()).toBe(201);
      await jobDone('the transcript is extracted again', async () => (await derivedRow(db, sessionId)).lines_added === 5);
      await jobDone('the tool calls are counted', async () => (await derivedRow(db, sessionId)).tool_usage_version !== null);

      const before = await derivedRow(db, sessionId);
      await db.query('UPDATE session_stats SET workflows = NULL, workflows_version = NULL WHERE session_id = $1', [before.session_pk]);
      await jobDone('the workflows are filled in', async () => (await derivedRow(db, sessionId)).workflows_version !== null);

      await db.query('UPDATE session_stats SET commit_count = 0 WHERE session_id = $1', [before.session_pk]);
      await db.query('UPDATE sessions SET okf_extract_version = 1 WHERE id = $1', [before.session_pk]);
      await jobDone('the shell figures are filled in', async () => (await derivedRow(db, sessionId)).okf_extract_version !== 1);
      expect(await derivedRow(db, sessionId), 'the same figures as before').toEqual(before);
    });

    await test.step(`${megabytes} MB: the lines read back are the uploaded ones, by block and as a whole`, async () => {
      const repoId = await ownRepoId(owner.api, repoUrl);
      const blocks = (await manifestParts(owner, repoId, sessionId)).find((p) => p.logType === 'claude')?.blocks ?? [];
      const bytes = blocks.reduce((sum, block) => sum + block.bytes, 0);
      if (megabytes === 300) expect(bytes, 'over the limit of one jsonb array').toBeGreaterThan(JSONB_ARRAY_LIMIT);
      const path = `${sessionPath(repoId, sessionId)}/logs/parts/${sessionId}/claude`;
      const uploaded = large.lines();
      const joined = createHash('sha256').update('[');
      let line = 0;
      for (const [n, block] of blocks.entries()) {
        const res = await rawGet(stand.url, owner, `${path}?block=${n}`);
        expect(res.status, `block ${n}`).toBe(200);
        const text = res.body.toString('utf8');
        const stored = JSON.parse(text) as object[];
        expect(stored, `block ${n}`).toHaveLength(block.lines);
        for (const row of stored) {
          if (!isDeepStrictEqual(row, uploaded.next().value)) throw new Error(`line ${line} of block ${n} is not the uploaded one`);
          line += 1;
        }
        joined.update(n === 0 ? '' : ', ').update(text.slice(1, -1));
      }
      expect(uploaded.next().done, 'no line is missing').toBe(true);

      const whole = await rawGet(stand.url, owner, path, 'gzip');
      expect(whole.status).toBe(200);
      expect(whole.headers['content-encoding']).toBe('gzip');
      const wholeHash = createHash('sha256').update(gunzipSync(whole.body)).digest('hex');
      expect(wholeHash, 'the whole log is its blocks in one array').toBe(joined.update(']').digest('hex'));
    });

    const { peakBytes, slowestMs } = await watched.stop();
    test.info().annotations.push({
      type: 'memory',
      description: `${megabytes} MB: peak ${Math.round(peakBytes / MB)} MB, slowest answer ${slowestMs} ms`,
    });
    expect(slowestMs, `${megabytes} MB: the server answers meanwhile`).toBeLessThan(scaled(5000));
    return peakBytes;
  };

  const small = await peakOf(50);
  const large = await peakOf(300);
  expect(large / small, `peak memory: ${Math.round(large / MB)} MB for 300 MB, ${Math.round(small / MB)} MB for 50 MB`).toBeLessThan(PEAK_RATIO_LIMIT);
  expect(ownStand.readLog(), 'no thread ran out of memory').not.toContain('The extraction thread stopped');
});

test('@S-INGEST-05 a server killed during an ingest leaves the previous version; a line over the limit is taken after it was raised @mode-a @serial', async ({
  api,
  db,
  users,
  ownStand,
}) => {
  test.setTimeout(300_000);
  const run = randomBytes(4).toString('hex');
  const owner = await users.user('admin', { label: 'ing05k' });
  const { key } = await createApiKey(owner.api);
  await ownStand.restart(ENV);

  await test.step('1. The server is killed after the new blocks are written → the old version stays whole; the next start stores the new one', async () => {
    const sessionId = `ing05-${run}-kill`;
    await uploadPromptSession(api, key, { sessionId, prompt: 'Large prompt 0', repoUrl: `https://git.arrakis.test/scn/${run}/ing05-kill` }, { db, userId: owner.id });
    const first = transcript(sessionId, 9 * MB);
    await postLogsInSlices(api, key, { sessionId, type: 'claude' }, first.body, SLICE_BYTES);
    await waitForQueueIdle(db, owner.id, { timeoutMs: 60_000 });
    const before = await settledBlocks(db, sessionId, 'claude');
    expect(before.length).toBeGreaterThan(1);

    // The ingest writes the blocks, then the figures: this lock stops it in between.
    const second = transcript(sessionId, 20 * MB);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('LOCK TABLE session_stats IN SHARE MODE');
      await postLogsInSlices(api, key, { sessionId, type: 'claude' }, second.body, SLICE_BYTES);
      await expect
        .poll(
          async () =>
            (await db.query(
              `SELECT 1 FROM pg_locks waiting JOIN pg_locks written ON written.pid = waiting.pid
                WHERE waiting.relation = 'session_stats'::regclass AND NOT waiting.granted
                  AND written.relation = 'log_blocks'::regclass AND written.mode = 'RowExclusiveLock' AND written.granted`,
            )).rows.length,
          { message: 'the ingest has written blocks and waits', timeout: 60_000 },
        )
        .toBeGreaterThan(0);
      await ownStand.kill();
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect(await settledBlocks(db, sessionId, 'claude'), 'no block of the new version').toEqual(before);
    expect(await storedBody(db, sessionId, 'claude')).toHaveLength(first.turns * 4);

    await ownStand.restart(ENV);
    await waitForQueueIdle(db, owner.id, { timeoutMs: 90_000 });
    expect(isDeepStrictEqual(await storedBody(db, sessionId, 'claude'), [...second.lines()]), 'the new version').toBe(true);
    expect((await derivedRow(db, sessionId)).claude_line_count).toBe(second.turns * 4);
  });

  await test.step('2. A line over LOGS_MAX_LINE_MB=2 is refused at once; with the limit raised, the retry of the kept file stores it', async () => {
    const sessionId = `ing05-${run}-line`;
    await ownStand.restart({ ...ENV, LOGS_MAX_LINE_MB: '2' });
    const lines = [{ type: 'user', text: 'short' }, { type: 'user', text: 'x'.repeat(3 * MB) }];
    expect((await postLogs(api, key, { sessionId, type: 'claude' }, ndjson(lines))).status()).toBe(201);
    await waitForQueueIdle(db, owner.id, { allowFailed: true, timeoutMs: 60_000 });
    const { rows } = await db.query('SELECT status, attempts, error_kind, error_message FROM upload_queue WHERE session_id = $1', [sessionId]);
    expect(rows).toEqual([{ status: 'failed', attempts: 1, error_kind: 'refused', error_message: 'line 2 is 3.1 MB, over LOGS_MAX_LINE_MB=2' }]);
    expect(await storedBody(db, sessionId, 'claude')).toBeNull();

    await ownStand.restart(ENV);
    expect((await owner.api.post('/api/v1/admin/upload-queue/reprocess-failed')).status()).toBe(200);
    await waitForQueueIdle(db, owner.id, { timeoutMs: 60_000 });
    expect(await storedBody(db, sessionId, 'claude')).toEqual(lines);
  });
});

test('@S-INGEST-05 old bodies move to blocks in the background, across a kill in the middle; every session reads the same meanwhile @mode-a @serial', async ({
  api,
  db,
  users,
  ownStand,
  page,
}) => {
  test.setTimeout(300_000);
  const run = goldenRunId();
  const owner = await users.user('admin', { label: 'ing05m' });
  const { key } = await createApiKey(owner.api);
  const stopped = { ...ENV, LOG_BLOCKS_MIGRATION_INTERVAL_MS: '3600000' };
  await ownStand.restart(stopped);

  // A repository as an earlier version left it: whole bodies in `logs`, some with their gzip copy.
  const base = defaultGoldenBase();
  const golden = ['gs-01', 'gs-03', 'gs-06'].map((id) => materializeGolden(id, { runId: run, base }));
  for (const { fixtureId } of golden) await uploadGolden(api, key, fixtureId, { runId: run, base, queue: { db, userId: owner.id, timeoutMs: 60_000 } });
  const largeId = `ing05-${run}-large`;
  const large = transcript(largeId, 12 * MB);
  await uploadPromptSession(api, key, { sessionId: largeId, prompt: 'Large prompt 0', repoUrl: golden[0].repoUrl }, { db, userId: owner.id });
  await postLogsInSlices(api, key, { sessionId: largeId, type: 'claude' }, large.body, SLICE_BYTES);
  await waitForQueueIdle(db, owner.id, { timeoutMs: 60_000 });
  const repoId = await ownRepoId(owner.api, golden[0].repoUrl.replace(/\.git$/, ''));

  // The job takes the newest body first, so the bodies stored here first are moved last.
  const roots = [...golden.flatMap((g) => g.roots.map((r) => r.sessionId)), largeId];
  const bodies = [
    ...golden.flatMap((g) => g.uploads.map(({ sessionId, type }) => ({ sessionId, type: String(type) }))),
    { sessionId: largeId, type: 'artisyn' },
    { sessionId: largeId, type: 'claude' },
  ];
  const logOf = 'FROM sessions s WHERE s.id = l.session_id AND s.session_id = $1 AND l.log_type = $2';
  for (const [i, { sessionId, type }] of bodies.entries()) {
    const rows = ((await storedBody(db, sessionId, type)) ?? []) as object[];
    const { rows: hash } = await db.query<{ body_sha256: string | null }>(
      'SELECT l.body_sha256 FROM logs l JOIN sessions s ON s.id = l.session_id WHERE s.session_id = $1 AND l.log_type = $2',
      [sessionId, type],
    );
    await storeOldBody(db, sessionId, type, rows);
    await db.query(`UPDATE logs l SET body_sha256 = $3 ${logOf}`, [sessionId, type, hash[0].body_sha256]);
    if (i % 2 === 0) {
      await db.query(`UPDATE logs l SET body_gz = $3, body_gz_rev = l.body_rev ${logOf}`, [sessionId, type, gzipSync(JSON.stringify(rows))]);
    }
  }

  const readAll = async () => {
    const sessions: Record<string, { logs: Record<string, unknown>; revs: string[] }> = {};
    for (const sessionId of roots) {
      const res = await owner.api.get(`${sessionPath(repoId, sessionId)}/logs`);
      expect(res.status(), `logs of ${sessionId}`).toBe(200);
      const logs = (await res.json()) as Record<string, unknown>;
      const parts = await manifestParts(owner, repoId, sessionId);
      sessions[sessionId] = { logs, revs: parts.map((p) => `${p.sessionId} ${p.logType} ${p.rev}`) };
    }
    return sessions;
  };
  const before = await readAll();
  const sameAsBefore = async (when: string) => {
    const now = await readAll();
    for (const sessionId of roots) {
      expect(now[sessionId].revs, `${when}: revisions of ${sessionId}`).toEqual(before[sessionId].revs);
      expect(isDeepStrictEqual(now[sessionId].logs, before[sessionId].logs), `${when}: logs of ${sessionId}`).toBe(true);
    }
  };
  expect((await systemInfo(owner)).logBlocksMigration).toMatchObject({ remaining: bodies.length, finishedAt: null });

  await test.step('1. The job is stopped at a session in the middle: some bodies are moved, some are not, all sessions read the same; the admin sees the progress', async () => {
    // The first pass starts with the server, so the lock has to be there before it.
    const release = await holdSessionTreeLock(db, golden[1].roots[0].sessionId);
    try {
      await ownStand.restart(ENV);
      const waiting = bodies.map((b) => golden[1].sessionIds.includes(b.sessionId)).lastIndexOf(true) + 1;
      await expect
        .poll(async () => (await systemInfo(owner)).logBlocksMigration.remaining, { message: 'bodies left', timeout: 60_000 })
        .toBe(waiting);
      expect(waiting).toBeLessThan(bodies.length);
      await sameAsBefore('in the middle');

      await skipNewUserNudge(page.context());
      await owner.signIn(page);
      await page.goto('/#/admin');
      await page.getByTestId('tab-admin-system-info').click();
      const card = page.getByTestId('log-blocks-migration-card');
      await expect(card.getByTestId('log-blocks-migration-remaining')).toHaveText(`${waiting} remaining · 0 failed`);
      await expect(card.getByTestId('log-blocks-migration-error')).toHaveCount(0);
      await ownStand.kill();
    } finally {
      await release();
    }
  });

  await test.step('2. The next start moves the rest; nothing is left of the old storage, the revisions are the same, an identical upload is still skipped', async () => {
    await ownStand.restart(ENV);
    await expect
      .poll(async () => (await systemInfo(owner)).logBlocksMigration, { message: 'the job is finished', timeout: 60_000 })
      .toMatchObject({ remaining: 0, failed: 0, lastError: null, finishedAt: expect.stringMatching(/^\d{4}-/) });
    const { rows } = await db.query('SELECT id FROM logs WHERE body IS NOT NULL OR body_gz IS NOT NULL OR body_block_count IS NULL');
    expect(rows, 'old storage').toEqual([]);
    await sameAsBefore('after the move');

    await page.goto('/#/admin');
    await page.reload();
    await page.getByTestId('tab-admin-system-info').click();
    await expect(page.getByTestId('tab-admin-system-info')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('log-blocks-migration-card')).toHaveCount(0);

    await postLogsInSlices(api, key, { sessionId: largeId, type: 'claude' }, large.body, SLICE_BYTES);
    await waitForQueueIdle(db, owner.id, { timeoutMs: 60_000 });
    await expect.poll(async () => (await measurementOutcomes(db, largeId)).at(-1)).toBe('skipped');
  });
});
