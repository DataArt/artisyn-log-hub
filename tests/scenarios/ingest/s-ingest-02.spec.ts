// S-INGEST-02. First upload of a session: repository, branch, user, context, re-uploads without
// duplicates (docs/qaa-overview/scenarios/04-ingest-hook-installer-platform.md §S-INGEST-02; layer
// UI+API, no mode in the design → mode A only — the auth mode does not matter here, scenario audit 2026-12-08).
//
// Only v2 (impl-plan DD SC3): the design's `POST /api/v1/logs` → 201 with an empty body is
// `POST /api/v2/logs` → 201 `{warnings: []}` followed by `waitForQueueIdle`.
//
// Code facts that differ from the design text:
//   - the artisyn log alone creates the repository, the session row and its repository link, but
//     the session list (`GET …/sessions`) only lists sessions that also have a `claude` log; the
//     design's step-5 claude upload therefore runs right after step 1 (1a), and step 5 re-sends it
//     to show it does not overwrite the artisyn-derived branch and times. The other sessions of
//     the scenario (late repo, user B) get a claude log too;
//   - the session list row shows the end time, cost, first prompt and branch, not a duration; the
//     4-minute span is read from the session pane's Info tab (Timeline → Duration), which also
//     shows the repository, branch and user;
//   - the hook `context` of `prompt_start` is no longer projected (2026-11-24 otel-session-tags:
//     session tags come from OTEL resource attributes); an old hook that still sends it is
//     ingested without error, the line is stored verbatim and no `session_tags` row appears
//     (AC-11, step 8);
//   - a whitespace-only `git.repo` is dropped after normalisation (`logs.service.ts`), a numeric
//     one before it (`extractRepoUrls`).
//
// Steps 12–16 (2026-11-23 session-logs-streaming) cover the ingest hash skip
// (algorithm doc ingest-hash-skip.md), the newer-upload-wins guard, coalescing of a burst
// (`superseded` measurements), the re-extract drain on new artisyn edit records and the
// workflows backfill / gzip drains filling rows that lack their derived data.
//
// Steps 17–23 (2026-11-24-traffic-optimization) cover append uploads (`POST /api/v2/logs/append`,
// algorithm doc ingest-append.md): full + deltas equal one full upload, the row fields a delta
// leaves, the next full upload, a stale delta, ordering of append rows, a gzipped delta and two
// concurrent deltas with the same startLine.
//
// Step 24 (2026-12-10-strip-transcript-images, algorithm doc transcript-binary-stub.md): the server
// ingest replaces base64 image / PDF payloads with stubs in a full upload and in an append delta,
// and never rewrites the stored part of an append (a row seeded with payloads keeps them).
//
// Step 25 (2026-12-23-large-transcript-ingest, AC-8, algorithm doc log-body-blocks.md): a transcript
// of several blocks that grows, by an append and by a full upload, gets only its last block and new
// ones written, and the result equals a first upload of the same file.
//
// Steps 12a and 15b (2026-12-29-profiling-findings-fix): a skipped sub-agent upload still applies its
// late label and parent link, and a re-extraction of a tree gives every session its own lines.
//
// Steps 26–29 (2027-01-01-session-end-resume-shift, algorithm doc session-time-span.md): the start and
// end of a session follow its activity and its last answer, not a later reopening, whatever log
// arrives first, and a session stored by the previous version is corrected.
//
// Replaces:
//   - server/test/logs.e2e-spec.ts block «artisyn log extraction» (17)
//   - server/src/logs/artisyn-extractor.spec.ts (repository, branch and time extraction: ≈ 8)
import { createHash, randomBytes } from 'crypto';
import { constants, crc32, gzipSync, inflateRawSync } from 'zlib';
import { test, expect } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import {
  holdSessionTreeLock,
  measurementOutcomes,
  ndjson,
  postLogs,
  postLogsAppend,
  postLogsInSlices,
  processedSizes,
  queueRowCount,
  sessionRowCount,
  settledBlocks,
  storedBody,
  storeOldBody,
} from '../helpers/ingest';
import { imageTranscript, payloadsIn, stubbedRows } from '../fixtures/binary/binary-payloads';
import { ownRepoId } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import { infoValue, openSession } from '../helpers/session-view';
import type { Pool } from 'pg';

const DAY_MS = 24 * 60 * 60 * 1000;

interface SessionRow {
  sessionId: string;
  gitBranch?: string;
  userEmail?: string;
  firstPrompt: string | null;
}

async function countRows(db: Pool, sql: string, params: unknown[]): Promise<number> {
  return Number((await db.query<{ n: string }>(sql, params)).rows[0].n);
}

/** `session_tags` rows of the session with string id `$1` (tags live on the root row). */
const sessionTagCountSql = `SELECT count(*) AS n FROM session_tags st JOIN sessions s ON s.id = st.session_id
                             WHERE s.session_id = $1`;

test('@S-INGEST-02 first v2 upload: repository, branch, user, context; re-uploads add no duplicates @mode-a', async ({
  api,
  db,
  users,
  page,
}) => {
  test.setTimeout(300_000);
  const run = randomBytes(4).toString('hex');
  const host = 'git.arrakis.test';
  const sshUrl = `git@${host}:scn/${run}/shop.git`;
  const httpsUrl = `https://${host}/scn/${run}/shop.git`;
  const canonical = `https://${host}/scn/${run}/shop`;
  const owner = await users.user('user', { label: 'ing02-owner' });
  const userB = await users.user('user', { label: 'ing02-b' });
  const key = await createApiKey(owner.api);
  const keyB = await createApiKey(userB.api);
  const queueA = () => waitForQueueIdle(db, owner.id);

  // Yesterday 10:00:00Z → 10:04:00Z, so default "last 30 days" ranges include the session.
  const day = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
  const at = (hms: string) => `${day}T${hms}Z`;
  const sidX = `sess-x-${run}`;
  const sidLate = `sess-late-${run}`;
  const sidJunk = `sess-junk-${run}`;
  const prompt = `Add the cart page ${run}`;

  const artisynX = (repo: string) =>
    ndjson([
      {
        event: 'prompt_start',
        timestamp: at('10:00:00'),
        session_id: sidX,
        prompt,
        git: { repo, branch: 'feature/cart', user: 'Jane Dev' },
        context: { project: 'shop', lab: 'team-a', count: 3, tags: ['a', 'b'] },
      },
      { event: 'prompt_stop', timestamp: at('10:04:00'), session_id: sidX },
    ]);
  const claudeX = ndjson([
    {
      type: 'user',
      uuid: `${sidX}-u1`,
      sessionId: sidX,
      timestamp: at('10:00:00'),
      message: { role: 'user', content: [{ type: 'text', text: prompt }] },
    },
    {
      type: 'assistant',
      uuid: `${sidX}-a1`,
      parentUuid: `${sidX}-u1`,
      sessionId: sidX,
      timestamp: at('10:04:00'),
      message: {
        id: `msg-${run}`,
        role: 'assistant',
        model: 'claude-sonnet-4-6',
        usage: { input_tokens: 120, output_tokens: 40 },
        content: [{ type: 'text', text: `Cart page added ${run}.` }],
      },
    },
  ]);
  const claudeFor = (sessionId: string, text: string, hms: string) =>
    ndjson([
      {
        type: 'user',
        uuid: `${sessionId}-u1`,
        sessionId,
        timestamp: at(hms),
        message: { role: 'user', content: [{ type: 'text', text }] },
      },
    ]);
  const send = async (k: string, sessionId: string, type: string, body: string) => {
    const res = await postLogs(api, k, { sessionId, type }, body);
    expect(res.status(), `${type} ${sessionId}`).toBe(201);
    expect(await res.json()).toEqual({ warnings: [] });
  };
  const ownerRepos = () => countRows(db, 'SELECT count(*) AS n FROM repositories WHERE user_id = $1', [owner.id]);
  const artisynLog = async () =>
    (
      await db.query<{ id: number; created_at: Date; updated_at: Date }>(
        `SELECT l.id, l.created_at, l.updated_at FROM logs l JOIN sessions s ON s.id = l.session_id
          WHERE s.session_id = $1 AND l.log_type = 'artisyn'`,
        [sidX],
      )
    ).rows;
  const linksOf = (logId: number) => countRows(db, 'SELECT count(*) AS n FROM log_repositories WHERE log_id = $1', [logId]);

  const repoId = await test.step('1. v2 upload of the artisyn log (ssh remote) → 201 {warnings: []}; the repository exists, the list waits for the claude log', async () => {
    await send(key.key, sidX, 'artisyn', artisynX(sshUrl));
    await queueA();
    expect(await ownerRepos()).toBe(1);
    const id = await ownRepoId(owner.api, canonical);
    expect(await (await owner.api.get(`/api/v1/repositories/${id}/sessions`)).json()).toEqual([]);
    return id;
  });
  const base = `/api/v1/repositories/${repoId}`;

  await test.step('1a. v2 upload of the claude transcript (the design’s step-5 upload, moved up) → 201', async () => {
    await send(key.key, sidX, 'claude', claudeX);
    await queueA();
  });

  const firstLog = await test.step('2. API: one repository (ssh normalised to https), one session of the key owner on feature/cart', async () => {
    const repos = (await (await owner.api.get('/api/v1/repositories')).json()) as Array<{ repoUrl: string }>;
    expect(repos.map((r) => r.repoUrl)).toEqual([canonical]);
    const sessions = (await (await owner.api.get(`${base}/sessions`)).json()) as SessionRow[];
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ sessionId: sidX, gitBranch: 'feature/cart', userEmail: owner.email, firstPrompt: prompt });
    const branches = (await (await owner.api.get(`${base}/sessions/branches`)).json()) as Array<{ branch: string | null }>;
    expect(branches.map((b) => b.branch)).toEqual(['feature/cart']);
    const rows = await artisynLog();
    expect(rows).toHaveLength(1);
    expect(await linksOf(rows[0].id)).toBe(1);
    expect(await sessionRowCount(db, sidX)).toBe(1);
    return rows[0];
  });

  await test.step('3. UI: the repository lists the session with its branch and first prompt', async () => {
    await openSession(page, owner, repoId, sidX);
    const item = page.getByTestId('session-item').filter({ hasText: prompt });
    await expect(item).toBeVisible({ timeout: 15_000 });
    await expect(item).toContainText('feature/cart');
  });

  await test.step('4. The same log with the https URL → still one repository, one link, one session; created_at kept, updated_at grows', async () => {
    // Not a wait for a condition: a 50 ms clock margin (well over the 1 µs timestamp resolution)
    // so a grown updated_at is strictly later than the first upload's.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await send(key.key, sidX, 'artisyn', artisynX(httpsUrl));
    await queueA();
    expect(await ownerRepos()).toBe(1);
    const rows = await artisynLog();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(firstLog.id);
    expect(rows[0].created_at.getTime()).toBe(firstLog.created_at.getTime());
    expect(rows[0].updated_at.getTime()).toBeGreaterThan(firstLog.updated_at.getTime());
    expect(await linksOf(rows[0].id)).toBe(1);
    expect(await sessionRowCount(db, sidX)).toBe(1);
  });

  await test.step('5. type=claude again → the session logs carry the messages; branch and time from artisyn stay; UI Info: repo, branch, user, 4 min', async () => {
    await send(key.key, sidX, 'claude', claudeX);
    await queueA();
    const logsRes = await owner.api.get(`${base}/sessions/${sidX}/logs`);
    expect(logsRes.status()).toBe(200);
    const logsText = await logsRes.text();
    expect(logsText).toContain(`Cart page added ${run}.`);
    expect(logsText).toContain(prompt);
    const sessions = (await (await owner.api.get(`${base}/sessions`)).json()) as Array<SessionRow & { startTime: string; endTime: string }>;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ gitBranch: 'feature/cart', startTime: at('10:00:00').replace('Z', '.000Z'), endTime: at('10:04:00').replace('Z', '.000Z') });

    await openSession(page, owner, repoId, sidX, { tab: 'info' });
    await expect(infoValue(page, 'Repository')).toHaveText(canonical);
    await expect(infoValue(page, 'Branch')).toHaveText('feature/cart');
    await expect(infoValue(page, 'User')).toHaveText(owner.email);
    await expect(infoValue(page, 'Duration')).toHaveText('0:04:00');
  });

  await test.step('6. A second session: no git.repo in the first upload, the repo only in later lines → linked after the second upload', async () => {
    const early = {
      event: 'prompt_start',
      timestamp: at('11:00:00'),
      session_id: sidLate,
      prompt: `Late repo ${run}`,
    };
    const late = { event: 'prompt_start', timestamp: at('11:02:00'), session_id: sidLate, prompt: `Late repo again ${run}`, git: { repo: httpsUrl, branch: 'main' } };
    await send(key.key, sidLate, 'claude', claudeFor(sidLate, `Late repo ${run}`, '11:00:00'));
    await send(key.key, sidLate, 'artisyn', ndjson([early]));
    await queueA();
    let ids = ((await (await owner.api.get(`${base}/sessions`)).json()) as SessionRow[]).map((s) => s.sessionId);
    expect(ids).not.toContain(sidLate);
    await send(key.key, sidLate, 'artisyn', ndjson([early, late]));
    await queueA();
    ids = ((await (await owner.api.get(`${base}/sessions`)).json()) as SessionRow[]).map((s) => s.sessionId);
    expect(ids.sort()).toEqual([sidLate, sidX].sort());
    expect(await ownerRepos()).toBe(1);
  });

  await test.step('7. Junk: git.repo «   » and 42, context {"": "x"} and "str" → 201, no new repository, no tag', async () => {
    const junk = [
      { event: 'prompt_start', timestamp: at('12:00:00'), session_id: sidJunk, prompt: `junk ${run}`, git: { repo: '   ', branch: 'main' }, context: { '': 'x' } },
      { event: 'prompt_start', timestamp: at('12:01:00'), session_id: sidJunk, prompt: `junk 2 ${run}`, git: { repo: 42 }, context: 'str' },
    ];
    await send(key.key, sidJunk, 'artisyn', ndjson(junk));
    await queueA();
    expect(await ownerRepos()).toBe(1);
    expect(await countRows(db, sessionTagCountSql, [sidJunk])).toBe(0);
    expect(await sessionRowCount(db, sidJunk)).toBe(1);
  });

  await test.step('8. Old hook (AC-11): the `context` of prompt_start is stored verbatim, ingests without error and projects no tag', async () => {
    // Session tags come from OTEL resource attributes only (2026-11-24 otel-session-tags); an
    // old hook still sends `prompt_start.context` — the line is kept as sent and ignored.
    const body = (await storedBody(db, sidX, 'artisyn')) as Array<{ event?: string; context?: unknown }>;
    expect(body.find((l) => l.event === 'prompt_start')?.context).toEqual({ project: 'shop', lab: 'team-a', count: 3, tags: ['a', 'b'] });
    expect(await countRows(db, sessionTagCountSql, [sidX])).toBe(0);
    expect(await countRows(db, 'SELECT count(*) AS n FROM upload_queue WHERE session_id = $1 AND status = $2', [sidX, 'failed'])).toBe(0);
    expect((await owner.api.get(`${base}/contexts`)).status()).toBe(200);
    expect(await (await owner.api.get(`${base}/contexts`)).json()).toEqual([]);
    const row = ((await (await owner.api.get(`${base}/sessions`)).json()) as Array<SessionRow & { tags?: unknown[] }>).find(
      (s) => s.sessionId === sidX,
    );
    expect(row?.tags).toEqual([]);
    expect(await (await owner.api.get(`${base}/session-tags/values`)).json()).toEqual({ tags: {}, noisyKeys: [] });
  });

  await test.step('9. User B uploads the same repository URL with its own key → B gets its own repository; A is untouched', async () => {
    const sidB = `sess-b-${run}`;
    await send(keyB.key, sidB, 'claude', claudeFor(sidB, `B prompt ${run}`, '13:00:00'));
    await send(keyB.key, sidB, 'artisyn', ndjson([
      { event: 'prompt_start', timestamp: at('13:00:00'), session_id: sidB, prompt: `B prompt ${run}`, git: { repo: httpsUrl, branch: 'main' } },
    ]));
    await waitForQueueIdle(db, userB.id);
    const repoB = await ownRepoId(userB.api, canonical);
    expect(repoB).not.toBe(repoId);
    const sessionsB = (await (await userB.api.get(`/api/v1/repositories/${repoB}/sessions`)).json()) as SessionRow[];
    expect(sessionsB.map((s) => s.sessionId)).toEqual([sidB]);
    const sessionsA = (await (await owner.api.get(`${base}/sessions`)).json()) as SessionRow[];
    expect(sessionsA.map((s) => s.sessionId).sort()).toEqual([sidLate, sidX].sort());
    expect(await ownerRepos()).toBe(1);
  });

  await test.step('10. Harness snapshot: the same snapshotId from two owners stores two isolated rows (each session reads its own body); a later ref to a different id never moves an already-bound session (COALESCE)', async () => {
    const SNAP_SHARED = 'b7cd7696dff2d64be4ad428f8f3dde1cc104ac5ad42a33284561258b9aa963c9';
    const SNAP_OTHER = 'f4a647d9a2a0ae48b469cab6fd8491f7bc70d9de14e3d988b654cf0813c51971';
    const sidSnapA = `sess-snap-a-${run}`;
    const sidSnapB = `sess-snap-b-${run}`;

    const refLine = (snapshotId: string) => ({ type: 'harness-snapshot-ref', snapshotId });
    const snapshotLine = (snapshotId: string, skillName: string) => ({
      type: 'harness-snapshot',
      snapshotId,
      schemaVersion: 1,
      perToolDetailSupported: true,
      skills: [
        {
          name: skillName,
          kind: 'skill',
          source: 'project',
          description: 'A test skill',
          body: '',
          path: `.claude/skills/${skillName}/SKILL.md`,
          bytes: 10,
          contentHash: skillName.padEnd(64, '0'),
        },
      ],
      agents: [],
      mcpServers: [],
      systemContext: null,
    });
    const snapArtisyn = (sessionId: string, skillName: string) =>
      ndjson([
        {
          event: 'prompt_start',
          timestamp: at('14:00:00'),
          session_id: sessionId,
          prompt: `Snapshot test ${run}`,
          git: { repo: httpsUrl, branch: 'main' },
        },
        refLine(SNAP_SHARED),
        snapshotLine(SNAP_SHARED, skillName),
      ]);
    const boundIdOf = async (sessionId: string) =>
      (
        await db.query<{ harness_snapshot_id: string | null }>(
          'SELECT harness_snapshot_id FROM sessions WHERE session_id = $1',
          [sessionId],
        )
      ).rows[0]?.harness_snapshot_id;

    const resA = await postLogs(
      api,
      key.key,
      { sessionId: sidSnapA, type: 'artisyn', snapshotId: SNAP_SHARED, snapshotFull: '1' },
      snapArtisyn(sidSnapA, 'owner-only-skill'),
    );
    expect(resA.status()).toBe(201);
    await queueA();

    const resB = await postLogs(
      api,
      keyB.key,
      { sessionId: sidSnapB, type: 'artisyn', snapshotId: SNAP_SHARED, snapshotFull: '1' },
      snapArtisyn(sidSnapB, 'userb-only-skill'),
    );
    expect(resB.status()).toBe(201);
    await waitForQueueIdle(db, userB.id);

    // GET …/sessions/:sessionId/logs 404s without a `claude` log (Step 2's `if (!claudeLog)`
    // guard) — give each session one so `harnessSnapshot` is reachable.
    await send(key.key, sidSnapA, 'claude', claudeFor(sidSnapA, `Snapshot test ${run}`, '14:00:00'));
    await queueA();
    await send(keyB.key, sidSnapB, 'claude', claudeFor(sidSnapB, `Snapshot test ${run}`, '14:01:00'));
    await waitForQueueIdle(db, userB.id);

    expect(
      await countRows(db, 'SELECT count(*) AS n FROM harness_snapshots WHERE snapshot_id = $1', [SNAP_SHARED]),
      'one harness_snapshots row per owner, same snapshotId',
    ).toBe(2);
    expect(await boundIdOf(sidSnapA)).toBe(SNAP_SHARED);
    expect(await boundIdOf(sidSnapB)).toBe(SNAP_SHARED);

    const repoBId = await ownRepoId(userB.api, canonical);
    const logsA = (await (await owner.api.get(`${base}/sessions/${sidSnapA}/logs`)).json()) as {
      harnessSnapshot?: { skills: Array<{ name: string }> } | null;
    };
    const logsB = (await (await userB.api.get(`/api/v1/repositories/${repoBId}/sessions/${sidSnapB}/logs`)).json()) as {
      harnessSnapshot?: { skills: Array<{ name: string }> } | null;
    };
    expect(logsA.harnessSnapshot?.skills.map((s) => s.name), 'owner reads its own body').toEqual(['owner-only-skill']);
    expect(logsB.harnessSnapshot?.skills.map((s) => s.name), 'user B reads its own body').toEqual(['userb-only-skill']);

    const resRef = await postLogs(
      api,
      key.key,
      { sessionId: sidSnapA, type: 'artisyn', snapshotId: SNAP_OTHER },
      ndjson([refLine(SNAP_OTHER)]),
    );
    expect(resRef.status()).toBe(201);
    expect((await resRef.json()).unknownSnapshotId, 'SNAP_OTHER was never stored or queued').toBe(SNAP_OTHER);
    await queueA();
    expect(
      await boundIdOf(sidSnapA),
      'COALESCE: an already-bound session never moves to a later ref',
    ).toBe(SNAP_SHARED);
  });

  await test.step('11. otel-status (hook 2.30.0): the latest event by timestamp is stored, an older upload never moves it back, an unknown state/reason is stored as «unknown», and the artisyn end_time ignores the event', async () => {
    const sidOtel = `sess-otel-status-${run}`;
    const statusLine = (hms: string, state: string, reason: string | null, logs: number) => ({
      type: 'otel-status',
      timestamp: at(hms),
      sessionId: sidOtel,
      state,
      reason,
      detail: null,
      received: { logs, metrics: 0, spans: 0, firstAt: logs > 0 ? at('15:01:00') : null },
      claudeVersion: '2.1.300',
      forward: 'off',
      hookVersion: '2.30.0',
      receiverVersion: '2.30.0',
    });
    const stored = async () =>
      (
        await db.query<{
          otel_state: string | null;
          otel_reason: string | null;
          ts: string | null;
          logs: string | null;
          end_time: Date | null;
        }>(
          `SELECT ss.otel_state, ss.otel_reason, ss.otel_status ->> 'timestamp' AS ts,
                  ss.otel_status -> 'received' ->> 'logs' AS logs, l.end_time
             FROM sessions s
             LEFT JOIN session_stats ss ON ss.session_id = s.id
             LEFT JOIN logs l ON l.session_id = s.id AND l.log_type = 'artisyn'
            WHERE s.session_id = $1`,
          [sidOtel],
        )
      ).rows[0];
    const endTime = new Date(at('15:04:00')).toISOString();

    // The hook appends the event to the session's artisyn log and uploads the whole log, so
    // every body below carries the activity lines (15:00 → 15:04) too.
    const activity = [
      {
        event: 'prompt_start',
        timestamp: at('15:00:00'),
        session_id: sidOtel,
        prompt: `OTEL status ${run}`,
        git: { repo: httpsUrl, branch: 'main' },
      },
      { event: 'prompt_stop', timestamp: at('15:04:00'), session_id: sidOtel },
    ];
    const first = [statusLine('15:06:00', 'none', 'not-configured', 0), statusLine('15:10:00', 'partial', 'managed-endpoint', 3)];

    // Two events in one body: the later one (15:10) wins.
    await send(key.key, sidOtel, 'artisyn', ndjson([...activity, ...first]));
    await queueA();
    let row = await stored();
    expect(row, 'the latest event of the body').toMatchObject({
      otel_state: 'partial',
      otel_reason: 'managed-endpoint',
      ts: new Date(at('15:10:00')).toISOString(),
      logs: '3',
    });
    expect(row.end_time?.toISOString(), 'end_time stays at the last activity line').toBe(endTime);

    // A late retry of an older body, whose latest event is 15:08, does not overwrite the stored
    // 15:10 one.
    await send(key.key, sidOtel, 'artisyn', ndjson([...activity, statusLine('15:08:00', 'ok', null, 9)]));
    await queueA();
    row = await stored();
    expect(row, 'an older event never moves the status back').toMatchObject({
      otel_state: 'partial',
      otel_reason: 'managed-endpoint',
      ts: new Date(at('15:10:00')).toISOString(),
    });

    // A newer event with values this server does not know is stored as «unknown».
    await send(
      key.key,
      sidOtel,
      'artisyn',
      ndjson([...activity, ...first, statusLine('15:20:00', 'weird', 'galaxy-brain', 0)]),
    );
    await queueA();
    row = await stored();
    expect(row, 'unknown state and reason → unknown').toMatchObject({
      otel_state: 'unknown',
      otel_reason: 'unknown',
      ts: new Date(at('15:20:00')).toISOString(),
    });
    expect(row.end_time?.toISOString(), 'end_time never follows an otel-status timestamp').toBe(endTime);
  });

  // Steps 12–16 (2026-11-23 session-logs-streaming, FR-5 / FR-6 / FR-8): the server hash skip,
  // the newer-upload-wins guard, coalescing of a burst, the re-extract on new edit records and
  // the convergence of legacy rows through the background drains. Own sessions, so the steps
  // above keep their numbers.
  const sidEdit = `sess-edit-${run}`;
  const writeId = `toolu_w_${run}`;
  const artisynEdit = (extra: object[] = []) =>
    ndjson([
      { event: 'prompt_start', timestamp: at('16:00:00'), session_id: sidEdit, prompt: `Edit records ${run}`, git: { repo: httpsUrl, branch: 'main' } },
      ...extra,
      { event: 'prompt_stop', timestamp: at('16:03:00'), session_id: sidEdit },
    ]);
  // A Write call (no patch in the transcript, so its lines are uncovered until the hook's
  // edit record arrives) and a Workflow call (a stored workflow run).
  const claudeEdit = (answer: string) =>
    ndjson([
      { type: 'user', uuid: `${sidEdit}-u1`, sessionId: sidEdit, timestamp: at('16:00:00'), message: { role: 'user', content: [{ type: 'text', text: `Edit records ${run}` }] } },
      {
        type: 'assistant', uuid: `${sidEdit}-a1`, parentUuid: `${sidEdit}-u1`, sessionId: sidEdit, timestamp: at('16:01:00'),
        message: {
          id: `msg-edit-${run}-1`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 50, output_tokens: 20 },
          content: [
            { type: 'tool_use', id: writeId, name: 'Write', input: { file_path: 'src/new.ts', content: 'a\nb\nc\nd\ne\n' } },
            { type: 'tool_use', id: `toolu_wf_${run}`, name: 'Workflow', input: { name: 'ShipIt' } },
          ],
        },
      },
      {
        type: 'user', uuid: `${sidEdit}-u2`, parentUuid: `${sidEdit}-a1`, sessionId: sidEdit, timestamp: at('16:02:00'),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: writeId, content: 'File created' }] },
      },
      {
        type: 'assistant', uuid: `${sidEdit}-a2`, parentUuid: `${sidEdit}-u2`, sessionId: sidEdit, timestamp: at('16:03:00'),
        message: { id: `msg-edit-${run}-2`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 60, output_tokens: 10 }, content: [{ type: 'text', text: answer }] },
      },
    ]);
  const claudeRow = async (sessionId: string) =>
    (
      await db.query<{
        id: number;
        updated_at: Date;
        body_rev: string | null;
        body_sha256: string | null;
        body_received_at: Date | null;
        stats: unknown;
      }>(
        `SELECT l.id, l.updated_at, l.body_rev::text AS body_rev, l.body_sha256, l.body_received_at, to_jsonb(ss) AS stats
           FROM logs l JOIN sessions s ON s.id = l.session_id
           LEFT JOIN session_stats ss ON ss.session_id = s.id
          WHERE s.session_id = $1 AND l.log_type = 'claude'`,
        [sessionId],
      )
    ).rows[0];
  const outcomesOf = (sessionId: string) => measurementOutcomes(db, sessionId);
  const countOf = (list: string[], outcome: string) => list.filter((o) => o === outcome).length;

  await test.step('12. An identical claude re-upload is skipped: logs.updated_at, body_rev and session_stats stay; after a forced re-process of the same body the hash is kept and the next identical upload is skipped again', async () => {
    // The artisyn log first, so the transcript is extracted against the tree's edit revision.
    await send(key.key, sidEdit, 'artisyn', artisynEdit());
    await queueA();
    const body = claudeEdit(`Done ${run}`);
    await send(key.key, sidEdit, 'claude', body);
    await queueA();
    await expect.poll(() => outcomesOf(sidEdit)).toEqual(['success', 'success']);
    const before = await claudeRow(sidEdit);
    expect(before.body_sha256, 'the processed upload stores its body hash').toMatch(/^[0-9a-f]{64}$/);

    // Not a wait for a condition: a 50 ms clock margin (well over the 1 µs timestamp resolution)
    // so a changed logs.updated_at would be visible.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await send(key.key, sidEdit, 'claude', body);
    await queueA();
    await expect.poll(async () => countOf(await outcomesOf(sidEdit), 'skipped'), 'measured as skipped').toBe(1);
    const after = await claudeRow(sidEdit);
    expect(after.updated_at.getTime(), 'updated_at kept').toBe(before.updated_at.getTime());
    expect(after.body_rev, 'body_rev kept').toBe(before.body_rev);
    expect(after.stats, 'session_stats untouched').toEqual(before.stats);

    // A stale extraction revision forces the "process" path for the same body: the upsert
    // rewrites the same hash with a new body_received_at, and the logs_body_guard trigger keeps it.
    await db.query('UPDATE logs SET stats_edit_sha256 = NULL WHERE id = $1', [before.id]);
    await send(key.key, sidEdit, 'claude', body);
    await queueA();
    await expect.poll(async () => countOf(await outcomesOf(sidEdit), 'success'), 'the same body processed again').toBe(3);
    const reprocessed = await claudeRow(sidEdit);
    expect(reprocessed.body_sha256, 'the trigger kept the hash on the re-write').toBe(before.body_sha256);
    await send(key.key, sidEdit, 'claude', body);
    await queueA();
    await expect.poll(async () => countOf(await outcomesOf(sidEdit), 'skipped'), 'the next identical upload is skipped').toBe(2);
  });

  await test.step('12a. An identical sub-agent re-upload is skipped but still applies its late label and parent link; one more without a label keeps them', async () => {
    const sidParent = `sess-late-parent-${run}`;
    const sidAgent = `agent-late-${run}`;
    const body = claudeFor(sidAgent, `Late agent ${run}`, '16:20:30');
    const sendAgent = async (params: Record<string, string>) => {
      const res = await postLogs(api, key.key, { sessionId: sidAgent, type: 'claude-subagent', ...params }, body);
      expect(res.status()).toBe(201);
      await queueA();
    };
    const agentRow = async () =>
      (
        await db.query(
          `SELECT parent_session_id AS parent, agent_description AS label, workflow_phase AS phase, workflow_run_id AS run
             FROM sessions WHERE session_id = $1`,
          [sidAgent],
        )
      ).rows[0];
    const agentLog = async () =>
      (
        await db.query<{ updated_at: Date; body_rev: string }>(
          `SELECT l.updated_at, l.body_rev::text AS body_rev FROM logs l JOIN sessions s ON s.id = l.session_id
            WHERE s.session_id = $1 AND l.log_type = 'claude-subagent'`,
          [sidAgent],
        )
      ).rows[0];
    await send(key.key, sidParent, 'claude', claudeFor(sidParent, `Late parent ${run}`, '16:20:00'));
    await sendAgent({});
    expect(await agentRow()).toEqual({ parent: null, label: null, phase: null, run: null });
    const stored = await agentLog();

    const linked = { parent: sidParent, label: `late label ${run}`, phase: 'Review', run: `wf_${run}` };
    await sendAgent({ parentSessionId: linked.parent, agentDescription: linked.label, workflowPhase: linked.phase, workflowRunId: linked.run });
    await expect.poll(() => outcomesOf(sidAgent)).toEqual(['success', 'skipped']);
    expect(await agentRow()).toEqual(linked);
    expect(await agentLog(), 'the log is not written').toEqual(stored);

    await sendAgent({ parentSessionId: linked.parent });
    await expect.poll(() => outcomesOf(sidAgent)).toEqual(['success', 'skipped', 'skipped']);
    expect(await agentRow(), 'an upload without a label clears nothing').toEqual(linked);
  });

  await test.step('13. An upload older than the stored body (body_received_at in the future) writes nothing and is measured superseded', async () => {
    const stored = await claudeRow(sidEdit);
    const bodyBefore = await storedBody(db, sidEdit, 'claude');
    await db.query("UPDATE logs SET body_received_at = now() + interval '1 hour' WHERE id = $1", [stored.id]);
    try {
      await send(key.key, sidEdit, 'claude', claudeEdit(`Older answer ${run}`));
      await queueA();
      await expect.poll(async () => countOf(await outcomesOf(sidEdit), 'superseded')).toBe(1);
      expect(await storedBody(db, sidEdit, 'claude'), 'the newer body stays').toEqual(bodyBefore);
      expect((await claudeRow(sidEdit)).body_rev, 'no body write').toBe(stored.body_rev);
    } finally {
      await db.query('UPDATE logs SET body_received_at = $2 WHERE id = $1', [stored.id, stored.body_received_at]);
    }
  });

  await test.step('14. Three quick uploads of one transcript: one processed row (the newest body) plus two superseded measurements', async () => {
    const sidBlock = `sess-block-${run}`;
    const sidBurst = `sess-burst-${run}`;
    // The queue processes one row at a time: a blocker upload whose tree lock the scenario
    // holds keeps the tick busy, so all three uploads of the burst are queued together.
    const release = await holdSessionTreeLock(db, sidBlock);
    try {
      await send(key.key, sidBlock, 'claude', claudeFor(sidBlock, `Blocker ${run}`, '17:00:00'));
      await expect
        .poll(async () => (await db.query<{ status: string }>('SELECT status FROM upload_queue WHERE session_id = $1', [sidBlock])).rows[0]?.status)
        .toBe('processing');
      for (const n of [1, 2, 3]) {
        await send(key.key, sidBurst, 'claude', claudeFor(sidBurst, `Burst ${n} ${run}`, '17:10:00'));
      }
    } finally {
      await release();
    }
    await queueA();
    await expect.poll(async () => (await outcomesOf(sidBurst)).sort()).toEqual(['success', 'superseded', 'superseded']);
    const stored = (await storedBody(db, sidBurst, 'claude')) as Array<{ message: { content: Array<{ text: string }> } }>;
    expect(stored[0].message.content[0].text, 'the newest body is stored').toBe(`Burst 3 ${run}`);
    expect(await queueRowCount(db, sidBurst), 'no queued leftovers').toBe(0);
  });

  await test.step('15. An artisyn upload adding an edit_result record re-extracts the transcript through the drain: lines_added 0 → 5', async () => {
    const linesAdded = async () =>
      (
        await db.query<{ lines_added: number }>(
          'SELECT ss.lines_added FROM session_stats ss JOIN sessions s ON s.id = ss.session_id WHERE s.session_id = $1',
          [sidEdit],
        )
      ).rows[0]?.lines_added;
    expect(await linesAdded(), 'a Write without a patch is uncovered').toBe(0);
    await send(
      key.key,
      sidEdit,
      'artisyn',
      artisynEdit([
        {
          hook_event_name: 'PostToolUse',
          timestamp: at('16:02:00'),
          session_id: sidEdit,
          tool_name: 'Write',
          tool_use_id: writeId,
          edit_result: { added: 5, removed: 0, changeKind: 'added', filePath: 'src/new.ts' },
        },
      ]),
    );
    await queueA();
    await expect.poll(linesAdded, { timeout: 30_000 }).toBe(5);
    await expect
      .poll(async () => countRows(db, 'SELECT count(*) AS n FROM session_reextract_queue q JOIN sessions s ON s.id = q.session_pk WHERE s.session_id = $1', [sidEdit]))
      .toBe(0);
  });

  await test.step('15a. Files changed by shell commands count: the transcript’s bashEditDiff, then the hook’s shell_result for a call without one; git checkout and unknown shapes do not', async () => {
    const sidShell = `sess-shell-${run}`;
    const id = (n: number) => `toolu_sh${n}_${run}`;
    const commands = ['sed -i s/a/b/ src/a.ts', 'git checkout main -- src/b.ts', 'node gen.mjs', 'npm run format'];
    const diff = (filePath: string, lines: string[], extra: object = {}) => ({
      stdout: '',
      stderr: '',
      bashEditDiff: { files: [{ filePath, hunks: [{ oldStart: 1, lines }] }], changedFiles: [filePath], moreFiles: 0, ...extra },
    });
    const results: (object | string)[] = [
      diff('src/a.ts', ['-old', '+new', '+more'], { changedFiles: ['src/a.ts', 'src/old.ts'], deletedFiles: ['src/old.ts'], moreFiles: 3 }),
      diff('src/b.ts', ['-x', '+y']),
      'plain text, as in a workflow agent',
      { stdout: '', stderr: '', bashEditDiff: { files: 'unknown shape' } },
    ];
    const lines = [
      { type: 'user', uuid: `${sidShell}-u0`, sessionId: sidShell, timestamp: at('16:10:00'), message: { role: 'user', content: 'Change files by commands' } },
      ...commands.flatMap((command, i) => [
        {
          type: 'assistant', uuid: `${sidShell}-a${i}`, sessionId: sidShell, timestamp: at(`16:1${i + 1}:00`),
          message: {
            id: `msg-${sidShell}-${i}`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 10, output_tokens: 5 },
            content: [{ type: 'tool_use', id: id(i), name: 'Bash', input: { command } }],
          },
        },
        {
          type: 'user', uuid: `${sidShell}-r${i}`, sessionId: sidShell, timestamp: at(`16:1${i + 1}:30`), toolUseResult: results[i],
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id(i), content: 'ok' }] },
        },
      ]),
    ];
    const artisyn = (extra: object[] = []) =>
      [
        { event: 'prompt_start', timestamp: at('16:10:00'), session_id: sidShell, prompt: 'Change files by commands', git: { repo: httpsUrl, branch: 'main' } },
        ...extra,
      ].map((l) => JSON.stringify(l)).join('\n');
    const stats = async () =>
      (
        await db.query<Record<string, number>>(
          `SELECT ss.lines_added AS added, ss.lines_removed AS removed, ss.shell_calls AS calls, ss.shell_change_calls AS changes,
                  ss.shell_lines_added AS "shellAdded", ss.shell_lines_removed AS "shellRemoved", ss.shell_files_without_lines AS missing
             FROM session_stats ss JOIN sessions s ON s.id = ss.session_id WHERE s.session_id = $1`,
          [sidShell],
        )
      ).rows[0];
    await send(key.key, sidShell, 'artisyn', artisyn());
    await send(key.key, sidShell, 'claude', lines.map((l) => JSON.stringify(l)).join('\n'));
    await queueA();
    // moreFiles 3 = the named src/old.ts and two unnamed files.
    await expect
      .poll(stats, { timeout: 30_000 })
      .toEqual({ added: 2, removed: 1, calls: 4, changes: 1, shellAdded: 2, shellRemoved: 1, missing: 3 });

    const hook = (n: number, file: string, added: number) => ({
      hook_event_name: 'PostToolUse', timestamp: at('16:14:00'), session_id: sidShell, tool_name: 'Bash', tool_use_id: id(n),
      shell_result: { files: [{ filePath: file, added, removed: 0, changeKind: 'added' }], unnamedFiles: 0 },
    });
    // The record of the first call is ignored (the transcript has one), as is that of git checkout.
    await send(key.key, sidShell, 'artisyn', artisyn([hook(0, 'src/a.ts', 100), hook(1, 'src/b.ts', 100), hook(2, 'src/gen.ts', 7)]));
    await queueA();
    await expect
      .poll(stats, { timeout: 30_000 })
      .toEqual({ added: 9, removed: 1, calls: 4, changes: 2, shellAdded: 9, shellRemoved: 1, missing: 3 });
    const paths = await db.query<{ path: string; kind: string; added: number }>(
      `SELECT p.raw_path AS path, p.change_kind AS kind, p.lines_added AS added FROM session_changed_paths p JOIN sessions s ON s.id = p.session_id
        WHERE s.session_id = $1 ORDER BY p.raw_path`,
      [sidShell],
    );
    expect(paths.rows).toEqual([
      { path: 'src/a.ts', kind: 'modified', added: 2 },
      { path: 'src/gen.ts', kind: 'added', added: 7 },
      { path: 'src/old.ts', kind: 'deleted', added: 0 },
    ]);
  });

  await test.step('15b. Re-extraction of a tree: each session gets the changed lines of its own edit records — the root, a sub-agent and a sub-agent without edits; costs stay', async () => {
    const sidRoot = `sess-tree-${run}`;
    const agentId = `tree${run}`;
    const sidAgent = `agent-${agentId}`;
    const sidIdle = `agent-idle${run}`;
    const sids = [sidRoot, sidAgent, sidIdle];
    const rootDir = '/work/tree-repo';
    const writeCall = (sid: string) => `toolu_${sid}`;
    const transcriptOf = (sid: string, file: string | null) =>
      ndjson([
        { type: 'user', uuid: `${sid}-u1`, sessionId: sid, timestamp: at('16:30:00'), message: { role: 'user', content: [{ type: 'text', text: `Tree ${run}` }] } },
        {
          type: 'assistant', uuid: `${sid}-a1`, parentUuid: `${sid}-u1`, sessionId: sid, requestId: `req-${sid}`, timestamp: at('16:31:00'),
          message: {
            id: `msg-${sid}`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, output_tokens: 200 },
            content: file === null
              ? [{ type: 'text', text: 'Nothing to change.' }]
              : [{ type: 'tool_use', id: writeCall(sid), name: 'Write', input: { file_path: `${rootDir}/${file}`, content: 'x\n' } }],
          },
        },
        ...(file === null
          ? []
          : [{
              type: 'user', uuid: `${sid}-u2`, parentUuid: `${sid}-a1`, sessionId: sid, timestamp: at('16:32:00'),
              message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: writeCall(sid), content: 'File created' }] },
            }]),
      ]);
    const record = (sid: string, file: string, added: number, removed: number, agent?: string) => ({
      hook_event_name: 'PostToolUse', timestamp: at('16:32:00'), session_id: sidRoot, tool_name: 'Write', tool_use_id: writeCall(sid),
      ...(agent ? { agent_id: agent } : {}),
      edit_result: { added, removed, changeKind: 'modified', filePath: `${rootDir}/${file}` },
    });
    const artisynTree = (records: object[]) =>
      ndjson([
        { event: 'prompt_start', timestamp: at('16:30:00'), session_id: sidRoot, prompt: `Tree ${run}`, git: { repo: httpsUrl, branch: 'main', root: rootDir } },
        ...records,
        { event: 'prompt_stop', timestamp: at('16:33:00'), session_id: sidRoot },
      ]);
    const statsOf = async () => {
      const { rows } = await db.query<{ sid: string; added: number; removed: number; files: number | null; folders: number | null; paths: unknown }>(
        `SELECT s.session_id AS sid, ss.lines_added AS added, ss.lines_removed AS removed, ss.cs_changed_files AS files, ss.cs_folders_touched AS folders,
                (SELECT jsonb_agg(jsonb_build_array(p.rel_path, p.lines_added, p.lines_removed) ORDER BY p.rel_path)
                   FROM session_changed_paths p WHERE p.session_id = s.id) AS paths
           FROM sessions s JOIN session_stats ss ON ss.session_id = s.id WHERE s.session_id = ANY($1)`,
        [sids],
      );
      return Object.fromEntries(rows.map(({ sid, ...rest }) => [sid, rest]));
    };
    const costsOf = async () =>
      (
        await db.query<{ sid: string; cost: { cost: number | null } }>(
          `SELECT s.session_id AS sid, to_jsonb(c) - 'computed_at' AS cost FROM session_costs c JOIN sessions s ON s.id = c.session_id
            WHERE s.session_id = ANY($1) ORDER BY s.session_id`,
          [sids],
        )
      ).rows;
    const nothing = { added: 0, removed: 0, files: 0, folders: 0, paths: null };

    await send(key.key, sidRoot, 'artisyn', artisynTree([]));
    await send(key.key, sidRoot, 'claude', transcriptOf(sidRoot, 'src/root.ts'));
    for (const [sid, file] of [[sidAgent, 'lib/agent.ts'], [sidIdle, null]] as const) {
      const res = await postLogs(api, key.key, { sessionId: sid, type: 'claude-subagent', parentSessionId: sidRoot }, transcriptOf(sid, file));
      expect(res.status()).toBe(201);
    }
    await queueA();
    expect(await statsOf(), 'no edit record yet: the paths without lines').toEqual({
      [sidRoot]: { added: 0, removed: 0, files: 1, folders: 1, paths: [['src/root.ts', 0, 0]] },
      [sidAgent]: { added: 0, removed: 0, files: 1, folders: 1, paths: [['lib/agent.ts', 0, 0]] },
      [sidIdle]: nothing,
    });
    const costs = await costsOf();
    expect(costs).toHaveLength(3);
    for (const c of costs) expect(c.cost.cost, c.sid).toBeGreaterThan(0);

    await send(key.key, sidRoot, 'artisyn', artisynTree([record(sidRoot, 'src/root.ts', 5, 2), record(sidAgent, 'lib/agent.ts', 3, 1, agentId)]));
    await queueA();
    await expect.poll(statsOf, { timeout: 30_000 }).toEqual({
      [sidRoot]: { added: 5, removed: 2, files: 1, folders: 1, paths: [['src/root.ts', 5, 2]] },
      [sidAgent]: { added: 3, removed: 1, files: 1, folders: 1, paths: [['lib/agent.ts', 3, 1]] },
      [sidIdle]: nothing,
    });
    expect(await costsOf(), 'recomputed to the same costs').toEqual(costs);
  });

  await test.step('16. Rows without derived data converge: the backfill restores the workflows, the gzip drain the gzip part of the body block', async () => {
    const stored = await db.query<{ log_id: number; session_pk: number; workflows: unknown }>(
      `SELECT l.id AS log_id, s.id AS session_pk, ss.workflows
         FROM logs l JOIN sessions s ON s.id = l.session_id JOIN session_stats ss ON ss.session_id = s.id
        WHERE s.session_id = $1 AND l.log_type = 'claude'`,
      [sidEdit],
    );
    const { log_id: logId, session_pk: sessionPk, workflows } = stored.rows[0];
    expect(workflows, 'the Workflow call is stored as one run').toHaveLength(1);
    await db.query('UPDATE session_stats SET workflows = NULL, workflows_version = NULL WHERE session_id = $1', [sessionPk]);
    await db.query('UPDATE log_blocks SET gz = NULL, gz_crc32 = NULL, gz_text_bytes = NULL WHERE log_id = $1', [logId]);

    await expect
      .poll(
        async () =>
          (await db.query<{ v: number | null }>('SELECT workflows_version AS v FROM session_stats WHERE session_id = $1', [sessionPk])).rows[0]
            .v,
        { timeout: 30_000 },
      )
      .not.toBeNull();
    const restored = await db.query<{ workflows: unknown }>('SELECT workflows FROM session_stats WHERE session_id = $1', [sessionPk]);
    expect(restored.rows[0].workflows, 'the same workflows').toEqual(workflows);

    const blocks = async () =>
      (
        await db.query<{ gz: Buffer | null; gz_crc32: string | null; gz_text_bytes: number | null; t: string }>(
          'SELECT gz, gz_crc32, gz_text_bytes, body::text AS t FROM log_blocks WHERE log_id = $1 ORDER BY block_no',
          [logId],
        )
      ).rows;
    await expect.poll(async () => (await blocks()).map((b) => b.gz !== null), { timeout: 30_000 }).toEqual([true]);
    const [block] = await blocks();
    const text = inflateRawSync(block.gz!, { finishFlush: constants.Z_SYNC_FLUSH });
    expect(`[${text.toString('utf8')}]`, 'the gzip part is the text of the block without its brackets').toBe(block.t);
    expect({ crc: Number(block.gz_crc32), bytes: block.gz_text_bytes }).toEqual({ crc: crc32(text), bytes: text.length });
  });

  // Steps 17–23 (2026-11-24-traffic-optimization, FR-4a/4d/5/9, algorithm doc
  // ingest-append.md): `POST /api/v2/logs/append` deltas on top of a full upload. Every session
  // below gets the same 9-line transcript, parametrised only by its session id.
  const transcript = (sessionId: string): object[] => {
    const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: 10 });
    const assistant = (n: number, parent: string, hms: string, content: object[], u: object) => ({
      type: 'assistant', uuid: `${sessionId}-a${n}`, parentUuid: parent, sessionId, timestamp: at(hms),
      message: { id: `msg-${sessionId}-${n}`, role: 'assistant', model: 'claude-sonnet-4-6', usage: u, content },
    });
    const user = (n: number, parent: string | null, hms: string, content: object[]) => ({
      type: 'user', uuid: `${sessionId}-u${n}`, ...(parent ? { parentUuid: parent } : {}), sessionId, timestamp: at(hms),
      message: { role: 'user', content },
    });
    return [
      user(1, null, '18:00:00', [{ type: 'text', text: `Append transcript ${run}` }]),
      assistant(1, `${sessionId}-u1`, '18:00:10', [
        { type: 'tool_use', id: `toolu_bash_${sessionId}`, name: 'Bash', input: { command: 'ls' } },
        { type: 'tool_use', id: `toolu_wf_${sessionId}`, name: 'Workflow', input: { name: 'ShipIt' } },
      ], usage(100, 30)),
      user(2, `${sessionId}-a1`, '18:00:20', [{ type: 'tool_result', tool_use_id: `toolu_bash_${sessionId}`, content: 'a.ts' }]),
      assistant(2, `${sessionId}-u2`, '18:00:30', [
        { type: 'tool_use', id: `toolu_w_${sessionId}`, name: 'Write', input: { file_path: 'src/a.ts', content: 'x\ny\n' } },
      ], usage(120, 40)),
      user(3, `${sessionId}-a2`, '18:00:40', [{ type: 'tool_result', tool_use_id: `toolu_w_${sessionId}`, content: 'File created' }]),
      assistant(3, `${sessionId}-u3`, '18:00:50', [{ type: 'text', text: `First answer ${run}` }], usage(130, 20)),
      user(4, `${sessionId}-a3`, '18:01:00', [{ type: 'text', text: `Second prompt ${run}` }]),
      assistant(4, `${sessionId}-u4`, '18:01:10', [
        { type: 'tool_use', id: `toolu_bash2_${sessionId}`, name: 'Bash', input: { command: 'npm test' } },
      ], usage(140, 25)),
      assistant(5, `${sessionId}-a4`, '18:01:20', [{ type: 'text', text: `Second answer ${run}` }], usage(150, 35)),
    ];
  };
  const appendOk = async (sessionId: string, startLine: number, rows: object[], gzip = false) => {
    const res = await postLogsAppend(api, { key: key.key, sessionId, type: 'claude', startLine, body: ndjson(rows), gzip });
    expect(res.status(), `append ${sessionId} @${startLine}`).toBe(201);
    expect(await res.json()).toEqual({ warnings: [] });
  };
  const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
  // Everything ingest derives from the transcript, with the session's own ids replaced, so two
  // sessions with the same transcript compare equal.
  const derived = async (sessionId: string) => {
    const { rows } = await db.query<{ stats: unknown; tools: unknown; cost: unknown }>(
      `SELECT to_jsonb(ss) - 'session_id' - 'updated_at' - 'cs_computed_at' AS stats,
              (SELECT jsonb_agg(to_jsonb(t) - 'session_id' ORDER BY t.tool_name) FROM session_tool_stats t WHERE t.session_id = s.id) AS tools,
              (SELECT to_jsonb(c) - 'session_id' - 'computed_at' FROM session_costs c WHERE c.session_id = s.id) AS cost
         FROM sessions s LEFT JOIN session_stats ss ON ss.session_id = s.id
        WHERE s.session_id = $1`,
      [sessionId],
    );
    return JSON.parse(JSON.stringify(rows[0]).split(sessionId).join('<sid>')) as { stats: Record<string, unknown>; tools: unknown; cost: unknown };
  };
  const sidAp = `sess-append-${run}`;
  const sidOne = `sess-oneshot-${run}`;
  const linesAp = transcript(sidAp);

  await test.step('17. A full upload of 3 lines, then a delta of 3 more (startLine 3): the queued row carries start_line; afterwards body_sha256 is NULL, body_received_at is the row’s received_at and body_rev advanced', async () => {
    await send(key.key, sidAp, 'claude', ndjson(linesAp.slice(0, 3)));
    await queueA();
    const before = await claudeRow(sidAp);
    expect(before.body_sha256).toMatch(/^[0-9a-f]{64}$/);
    let receivedAt: string;
    // The tree lock keeps the delta queued, so its row can be read before the worker deletes it.
    const release = await holdSessionTreeLock(db, sidAp);
    try {
      await appendOk(sidAp, 3, linesAp.slice(3, 6));
      const { rows } = await db.query<{ start_line: number | null; received_at: string }>(
        // The worker carries received_at as a JS Date, so body_received_at has millisecond precision.
        "SELECT start_line, date_trunc('milliseconds', received_at)::text AS received_at FROM upload_queue WHERE session_id = $1",
        [sidAp],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].start_line).toBe(3);
      receivedAt = rows[0].received_at;
    } finally {
      await release();
    }
    await queueA();
    expect(await storedBody(db, sidAp, 'claude'), 'stored body + delta').toEqual(linesAp.slice(0, 6));
    const after = await db.query<{ body_sha256: string | null; body_received_at: string; body_rev: string }>(
      `SELECT l.body_sha256, l.body_received_at::text AS body_received_at, l.body_rev::text AS body_rev
         FROM logs l JOIN sessions s ON s.id = l.session_id WHERE s.session_id = $1 AND l.log_type = 'claude'`,
      [sidAp],
    );
    expect(after.rows[0].body_sha256, 'a delta leaves no whole-body hash').toBeNull();
    expect(after.rows[0].body_received_at).toBe(receivedAt!);
    expect(BigInt(after.rows[0].body_rev) > BigInt(before.body_rev!), 'body_rev advanced').toBe(true);
    await expect.poll(() => outcomesOf(sidAp)).toEqual(['success', 'success']);
  });

  await test.step('18. A second delta (startLine 6): full + deltas equal one full upload of the whole transcript — body, stats, workflows, tool stats and cost', async () => {
    await appendOk(sidAp, 6, linesAp.slice(6));
    await send(key.key, sidOne, 'claude', ndjson(transcript(sidOne)));
    await queueA();
    expect(await storedBody(db, sidAp, 'claude')).toEqual(linesAp);
    const ap = await derived(sidAp);
    const one = await derived(sidOne);
    expect(one.stats.workflows, 'the Workflow call is one stored run').toHaveLength(1);
    expect(one.tools, 'tool stats are there').not.toBeNull();
    expect(one.cost, 'cost is there').not.toBeNull();
    expect(ap).toEqual(one);
  });

  await test.step('19. The next full upload after a delta is processed, not skipped (no stored hash), and stores its hash again', async () => {
    const body = ndjson(linesAp);
    await send(key.key, sidAp, 'claude', body);
    await queueA();
    await expect.poll(async () => countOf(await outcomesOf(sidAp), 'success'), 'processed').toBe(4);
    expect(countOf(await outcomesOf(sidAp), 'skipped')).toBe(0);
    expect((await claudeRow(sidAp)).body_sha256).toBe(sha256Hex(body));
    expect(await storedBody(db, sidAp, 'claude')).toEqual(linesAp);
  });

  await test.step('20. An append older than the stored body is discarded: body unchanged, measured superseded, and it is not in failedUploads', async () => {
    const stored = await claudeRow(sidAp);
    await db.query("UPDATE logs SET body_received_at = now() + interval '1 hour' WHERE id = $1", [stored.id]);
    try {
      await appendOk(sidAp, linesAp.length, [{ type: 'user', uuid: `${sidAp}-late`, sessionId: sidAp, timestamp: at('18:02:00'), message: { role: 'user', content: 'late' } }]);
      await queueA();
      await expect.poll(async () => countOf(await outcomesOf(sidAp), 'superseded')).toBe(1);
      expect(await storedBody(db, sidAp, 'claude'), 'the body stays').toEqual(linesAp);
      expect((await claudeRow(sidAp)).body_rev, 'no body write').toBe(stored.body_rev);
      const sidFb = `sess-fb-${run}`;
      const fb = await postLogs(api, key.key, { sessionId: sidFb, type: 'artisyn', uploadFeedback: 1 }, ndjson([{ event: 'prompt_start', timestamp: at('18:03:00'), session_id: sidFb, prompt: `fb ${run}` }]));
      expect(fb.status()).toBe(201);
      expect(await fb.json()).toEqual({ warnings: [], failedUploads: [] });
      await queueA();
    } finally {
      await db.query('UPDATE logs SET body_received_at = $2 WHERE id = $1', [stored.id, stored.body_received_at]);
    }
  });

  await test.step('21. A full row followed by two append rows, all queued together: never superseded, applied in order', async () => {
    const sidBlock = `sess-block2-${run}`;
    const sidOrd = `sess-order-${run}`;
    const lines = transcript(sidOrd);
    const release = await holdSessionTreeLock(db, sidBlock);
    try {
      await send(key.key, sidBlock, 'claude', claudeFor(sidBlock, `Blocker 2 ${run}`, '17:00:00'));
      await expect
        .poll(async () => (await db.query<{ status: string }>('SELECT status FROM upload_queue WHERE session_id = $1', [sidBlock])).rows[0]?.status)
        .toBe('processing');
      await send(key.key, sidOrd, 'claude', ndjson(lines.slice(0, 2)));
      await appendOk(sidOrd, 2, lines.slice(2, 5));
      await appendOk(sidOrd, 5, lines.slice(5));
      const { rows } = await db.query<{ start_line: number | null }>(
        "SELECT start_line FROM upload_queue WHERE session_id = $1 AND status = 'pending' ORDER BY id",
        [sidOrd],
      );
      expect(rows.map((r) => r.start_line)).toEqual([null, 2, 5]);
    } finally {
      await release();
    }
    await queueA();
    await expect.poll(() => outcomesOf(sidOrd)).toEqual(['success', 'success', 'success']);
    expect(await storedBody(db, sidOrd, 'claude')).toEqual(lines);
  });

  await test.step('22. A gzipped delta (Content-Encoding: gzip) is stored exactly like a plain one; its processed size is the staged (gzipped) size — an indicator, FR-11 of 2026-12-10-otel-loss-waf-heal', async () => {
    const sidGz = `sess-append-gz-${run}`;
    const lines = transcript(sidGz);
    await send(key.key, sidGz, 'claude', ndjson(lines.slice(0, 3)));
    await queueA();
    await appendOk(sidGz, 3, lines.slice(3), true);
    await queueA();
    expect(await storedBody(db, sidGz, 'claude')).toEqual(lines);
    await expect
      .poll(() => processedSizes(db, sidGz))
      // FR-11: the body is staged as received and size_bytes is the staged size, so the gzipped
      // delta is measured by its compressed bytes (the same gzipSync output the helper sent).
      .toEqual([Buffer.byteLength(ndjson(lines.slice(0, 3))), gzipSync(Buffer.from(ndjson(lines.slice(3)), 'utf8')).length]);
  });

  await test.step('23. Two concurrent deltas with the same startLine: one is applied, the other fails «upload-full» and is reported in failedUploads; the full re-upload leaves exactly one copy of every line', async () => {
    const sidCc = `sess-append-cc-${run}`;
    const lines = transcript(sidCc);
    await send(key.key, sidCc, 'claude', ndjson(lines.slice(0, 3)));
    await queueA();
    await Promise.all([appendOk(sidCc, 3, lines.slice(3)), appendOk(sidCc, 3, lines.slice(3))]);
    await waitForQueueIdle(db, owner.id, { allowFailed: true });
    const failed = await db.query<{ error_message: string }>(
      "SELECT error_message FROM upload_queue WHERE session_id = $1 AND status = 'failed'",
      [sidCc],
    );
    expect(failed.rows.map((r) => r.error_message)).toEqual(['upload-full']);
    expect(await storedBody(db, sidCc, 'claude'), 'the applied delta, once').toEqual(lines);
    const fb = await postLogs(api, key.key, { sessionId: sidCc, type: 'artisyn', uploadFeedback: 1 }, ndjson([{ event: 'prompt_start', timestamp: at('18:00:00'), session_id: sidCc, prompt: `cc ${run}` }]));
    expect(fb.status()).toBe(201);
    expect(((await fb.json()) as { failedUploads?: unknown }).failedUploads).toEqual([{ sessionId: sidCc, type: 'claude' }]);
    await send(key.key, sidCc, 'claude', ndjson(lines));
    await queueA();
    const stored = (await storedBody(db, sidCc, 'claude')) as Array<{ uuid: string }>;
    expect(stored).toEqual(lines);
    expect(new Set(stored.map((l) => l.uuid)).size, 'every line once').toBe(lines.length);
  });

  await test.step('24. Transcript binary stub: a full upload and an append delta with PNG / JPEG / PDF payloads are stored as stubs; an append onto a row stored before the change (payloads written straight into logs.body) keeps the stored lines as they are and stubs only the delta', async () => {
    const sidImg = `sess-img-${run}`;
    const first = imageTranscript(sidImg, { at: new Date(at('19:00:00')) });
    const more = imageTranscript(sidImg, { prefix: 'more', at: new Date(at('19:05:00')) });
    await send(key.key, sidImg, 'claude', ndjson(first));
    await queueA();
    const stored = await storedBody(db, sidImg, 'claude');
    expect(payloadsIn(JSON.stringify(stored)), 'no payload stored by a full upload').toEqual([]);
    expect(stored, 'every record kept, payloads as stubs').toEqual(stubbedRows(first));
    await appendOk(sidImg, first.length, more);
    await queueA();
    expect(await storedBody(db, sidImg, 'claude'), 'the delta is stubbed too').toEqual(stubbedRows([...first, ...more]));

    // A row stored before the change: the ingest path would stub it, so its payload body is
    // written straight into the old column.
    const sidOld = `sess-img-old-${run}`;
    const oldRows = imageTranscript(sidOld, { at: new Date(at('19:10:00')) });
    await send(key.key, sidOld, 'claude', ndjson(oldRows));
    await queueA();
    await storeOldBody(db, sidOld, 'claude', oldRows);
    expect(payloadsIn(JSON.stringify(await storedBody(db, sidOld, 'claude'))), 'the seeded row holds payloads').toEqual(['png', 'jpeg', 'pdf']);
    const oldMore = imageTranscript(sidOld, { prefix: 'more', at: new Date(at('19:15:00')) });
    await appendOk(sidOld, oldRows.length, oldMore);
    await queueA();
    const after = (await storedBody(db, sidOld, 'claude')) ?? [];
    expect(after, 'stored + delta').toHaveLength(oldRows.length + oldMore.length);
    expect(after.slice(0, oldRows.length), 'the stored lines are not rewritten').toEqual(oldRows);
    expect(after.slice(oldRows.length), 'only the delta is stubbed').toEqual(stubbedRows(oldMore));
  });

  await test.step('25. A transcript of three blocks grows by an append, then by a full upload: only the last block and new ones are written; body and derived rows equal those of a first upload of the same file', async () => {
    // Lines of 1.5 MB: two of them fit a block of 4 MB, a third does not.
    const grown = (sessionId: string): object[] => [
      ...transcript(sessionId),
      ...Array.from({ length: 8 }, (_, i) => ({
        type: 'user', uuid: `${sessionId}-f${i}`, sessionId, timestamp: at(`18:10:0${i}`),
        message: { role: 'user', content: [{ type: 'text', text: `Long prompt ${i} ${run} ${'abc '.repeat(393_216)}` }] },
      })),
    ];
    const upload = async (sessionId: string, rows: object[]) => {
      await postLogsInSlices(api, key.key, { sessionId, type: 'claude' }, Buffer.from(ndjson(rows)), 1.5 * 1024 * 1024);
      await waitForQueueIdle(db, owner.id, { timeoutMs: 60_000 });
    };
    const sidGrow = `sess-grow-${run}`;
    const lines = grown(sidGrow);
    const small = transcript(sidGrow).length;
    await upload(sidGrow, lines.slice(0, small + 5));
    const first = await settledBlocks(db, sidGrow, 'claude');
    expect(first.map((b) => b.lines)).toEqual([small + 2, 2, 1]);

    // One line more fits the last block.
    await upload(sidGrow, lines.slice(0, small + 6));
    const second = await settledBlocks(db, sidGrow, 'claude');
    expect(second.map((b) => b.lines)).toEqual([small + 2, 2, 2]);
    expect(second.slice(0, 2), 'a full upload: the closed blocks are not written').toEqual(first.slice(0, 2));
    expect(second[2].version).not.toBe(first[2].version);

    // The last block is full now: an append only adds one.
    await appendOk(sidGrow, small + 6, lines.slice(small + 6, small + 7));
    await waitForQueueIdle(db, owner.id, { timeoutMs: 60_000 });
    const third = await settledBlocks(db, sidGrow, 'claude');
    expect(third.map((b) => b.lines)).toEqual([small + 2, 2, 2, 1]);
    expect(third.slice(0, 2), 'an append: the closed blocks are not written').toEqual(second.slice(0, 2));
    expect(third.slice(0, 3).map((b) => b.checksum)).toEqual(second.map((b) => b.checksum));

    await appendOk(sidGrow, small + 7, lines.slice(small + 7));
    await waitForQueueIdle(db, owner.id, { timeoutMs: 60_000 });
    const sidWhole = `sess-whole-${run}`;
    await upload(sidWhole, grown(sidWhole));
    expect(await storedBody(db, sidGrow, 'claude')).toEqual(lines);
    expect((await settledBlocks(db, sidGrow, 'claude')).map((b) => b.lines)).toEqual((await settledBlocks(db, sidWhole, 'claude')).map((b) => b.lines));
    expect(await derived(sidGrow)).toEqual(await derived(sidWhole));
  });

  // Steps 26–29 (2027-01-01-session-end-resume-shift, algorithm doc session-time-span.md): the
  // session's start and end come from both of its logs. Sessions of a repository of their own.
  const spanUrl = `https://${host}/scn/${run}/span`;
  /** Day 0 is the original day of a session, day 2 (yesterday) the day it is reopened. */
  const onDay = (days: number, hms: string) => new Date(Date.parse(at(hms)) + (days - 2) * DAY_MS).toISOString();
  const spanPrompt = (sessionId: string, when: string, text: string) => ({
    event: 'prompt_start', timestamp: when, session_id: sessionId, prompt: text, git: { repo: spanUrl, branch: 'main' },
  });
  const lifecycle = (sessionId: string, event: 'SessionStart' | 'SessionEnd', when: string) => ({
    type: 'artisyn', hook_event_name: event, timestamp: when, session_id: sessionId, git: { repo: spanUrl, branch: 'main' },
  });
  /** A transcript of one prompt and one answer without tool calls. */
  const answered = (sessionId: string, text: string, askedAt: string, answeredAt: string) =>
    ndjson([
      { type: 'user', uuid: `${sessionId}-u1`, sessionId, timestamp: askedAt, message: { role: 'user', content: [{ type: 'text', text }] } },
      {
        type: 'assistant', uuid: `${sessionId}-a1`, parentUuid: `${sessionId}-u1`, sessionId, timestamp: answeredAt,
        message: {
          id: `msg-${sessionId}`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 120, output_tokens: 40 },
          content: [{ type: 'text', text: `Answer ${text}` }],
        },
      },
    ]);
  const sendNow = async (sessionId: string, type: 'artisyn' | 'claude', body: string) => {
    await send(key.key, sessionId, type, body);
    await queueA();
  };
  const spanBase = async () => `/api/v1/repositories/${await ownRepoId(owner.api, spanUrl)}`;
  const spanList = async () =>
    (await (await owner.api.get(`${await spanBase()}/sessions`)).json()) as Array<{ sessionId: string; startTime: string; endTime: string }>;
  const spanOf = async (sessionId: string) => {
    const row = (await spanList()).find((s) => s.sessionId === sessionId);
    return row && { start: row.startTime, end: row.endTime };
  };
  const recomputeSpans = async () => {
    expect((await owner.api.post(`${await spanBase()}/recompute-all-sessions`)).status()).toBe(201);
  };
  const expectDuration = async (sessionId: string, duration: string) => {
    // A fresh document, so the value does not come from the query cache.
    await page.goto('about:blank');
    await openSession(page, owner, await ownRepoId(owner.api, spanUrl), sessionId, { tab: 'info' });
    await expect(infoValue(page, 'Duration')).toHaveText(duration);
  };
  const UPLOAD_ORDERS = [['artisyn', 'claude'], ['claude', 'artisyn']] as const;

  await test.step('26. A session reopened two days later stays under its original day, a late SessionEnd keeps its Duration, a new prompt moves it to the new day', async () => {
    const sid = `sess-reopen-${run}`;
    const sidBetween = `sess-between-${run}`;
    const text = `Reopened ${run}`;
    const artisyn: object[] = [
      lifecycle(sid, 'SessionStart', onDay(0, '09:59:00')),
      spanPrompt(sid, onDay(0, '10:00:00'), text),
      { event: 'prompt_stop', timestamp: onDay(0, '10:04:00'), session_id: sid },
    ];
    await sendNow(sid, 'artisyn', ndjson(artisyn));
    await sendNow(sid, 'claude', answered(sid, text, onDay(0, '10:00:00'), onDay(0, '10:04:00')));
    // A session of the day in between: it is above the reopened one until the new prompt.
    await sendNow(sidBetween, 'artisyn', ndjson([spanPrompt(sidBetween, onDay(1, '10:00:00'), `Between ${run}`)]));
    await sendNow(sidBetween, 'claude', answered(sidBetween, `Between ${run}`, onDay(1, '10:00:00'), onDay(1, '10:01:00')));

    const shownAt = async (end: string, duration: string, order: string[]) => {
      expect(await spanOf(sid)).toEqual({ start: onDay(0, '10:00:00'), end });
      await expectDuration(sid, duration);
      const items = page.getByTestId('session-item');
      await expect(items).toHaveCount(2);
      const time = await page.evaluate((iso) => new Date(iso).toLocaleString('sv-SE'), end);
      await expect(items.filter({ hasText: text })).toContainText(time);
      for (const [i, prompt] of order.entries()) await expect(items.nth(i)).toContainText(prompt);
    };

    artisyn.push(lifecycle(sid, 'SessionStart', onDay(2, '09:00:00')));
    await sendNow(sid, 'artisyn', ndjson(artisyn));
    await shownAt(onDay(0, '10:04:00'), '0:04:00', [`Between ${run}`, text]);

    artisyn.push(lifecycle(sid, 'SessionEnd', onDay(2, '09:30:00')));
    await sendNow(sid, 'artisyn', ndjson(artisyn));
    await shownAt(onDay(0, '10:04:00'), '0:04:00', [`Between ${run}`, text]);

    artisyn.push(spanPrompt(sid, onDay(2, '10:00:00'), `${text} again`));
    await sendNow(sid, 'artisyn', ndjson(artisyn));
    await shownAt(onDay(2, '10:00:00'), '48:00:00', [text, `Between ${run}`]);
  });

  await test.step('27. One prompt, no tool calls and a later answer: the session ends at the answer in both upload orders', async () => {
    for (const order of UPLOAD_ORDERS) {
      const sid = `sess-answer-${order[0]}-${run}`;
      const bodies = {
        artisyn: ndjson([spanPrompt(sid, onDay(0, '11:00:00'), `Answer last ${order[0]} ${run}`)]),
        claude: answered(sid, `Answer last ${order[0]} ${run}`, onDay(0, '11:00:00'), onDay(0, '11:03:00')),
      };
      for (const type of order) await sendNow(sid, type, bodies[type]);
      expect(await spanOf(sid), `${order.join(', then ')}`).toEqual({ start: onDay(0, '11:00:00'), end: onDay(0, '11:03:00') });
    }
  });

  await test.step('28. Only a later SessionStart in the artisyn log, earlier answers in the transcript: start = end = the last answer, Duration 0, priced at that day — in both upload orders and after recompute', async () => {
    const priceDate = async (sessionId: string) =>
      (
        await db.query<{ d: string }>(
          'SELECT c.price_date::text AS d FROM session_costs c JOIN sessions s ON s.id = c.session_id WHERE s.session_id = $1',
          [sessionId],
        )
      ).rows[0]?.d;
    // The list shows only sessions with a first prompt, so the times of these two come from the row.
    const storedSpan = async (sessionId: string) => {
      const { rows } = await db.query<{ start: Date | null; end: Date | null }>(
        `SELECT l.start_time AS start, l.end_time AS end FROM logs l JOIN sessions s ON s.id = l.session_id
          WHERE s.session_id = $1 AND l.log_type = 'artisyn'`,
        [sessionId],
      );
      return { start: rows[0]?.start?.toISOString(), end: rows[0]?.end?.toISOString() };
    };
    const lastAnswer = onDay(0, '12:05:00');
    const sids = UPLOAD_ORDERS.map(([first]) => `sess-opened-${first}-${run}`);
    const check = async (sessionId: string, when: string) => {
      expect(await storedSpan(sessionId), `${sessionId} ${when}`).toEqual({ start: lastAnswer, end: lastAnswer });
      expect(await priceDate(sessionId), `price date of ${sessionId} ${when}`).toBe(lastAnswer.slice(0, 10));
    };
    for (const [i, order] of UPLOAD_ORDERS.entries()) {
      const sid = sids[i];
      const bodies = {
        artisyn: ndjson([lifecycle(sid, 'SessionStart', onDay(2, '12:00:00'))]),
        claude: answered(sid, `Opened later ${run}`, onDay(0, '12:00:00'), lastAnswer),
      };
      for (const type of order) await sendNow(sid, type, bodies[type]);
      await check(sid, 'after the uploads');
    }

    // A session that had its prompt before its hook log was started again keeps the prompt: it is listed.
    const sidListed = `sess-opened-listed-${run}`;
    const text = `Opened later, listed ${run}`;
    await sendNow(sidListed, 'artisyn', ndjson([spanPrompt(sidListed, onDay(0, '12:00:00'), text)]));
    await sendNow(sidListed, 'claude', answered(sidListed, text, onDay(0, '12:00:00'), lastAnswer));
    await sendNow(sidListed, 'artisyn', ndjson([lifecycle(sidListed, 'SessionStart', onDay(2, '12:00:00'))]));
    await check(sidListed, 'after the new hook log');
    expect(await spanOf(sidListed)).toEqual({ start: lastAnswer, end: lastAnswer });
    await expectDuration(sidListed, '0:00:00');

    await recomputeSpans();
    for (const sid of [...sids, sidListed]) await check(sid, 'after recompute');
  });

  await test.step('29. A session stored by the previous version (end at a later SessionStart, both new columns NULL) is corrected by an artisyn upload, by an identical claude upload and by recompute-all-sessions', async () => {
    const inflated = onDay(2, '13:00:00');
    const right = { start: onDay(0, '13:00:00'), end: onDay(0, '13:03:00') };
    const old = async (name: string) => {
      const sid = `sess-old-${name}-${run}`;
      const artisyn: object[] = [
        spanPrompt(sid, right.start, `Old ${name} ${run}`),
        lifecycle(sid, 'SessionStart', inflated),
      ];
      const claude = answered(sid, `Old ${name} ${run}`, right.start, right.end);
      await sendNow(sid, 'artisyn', ndjson(artisyn));
      await sendNow(sid, 'claude', claude);
      // No endpoint writes the state of an older server.
      await db.query(
        `UPDATE logs l SET activity_end_time = NULL, ingest_version = 2,
                end_time = CASE WHEN l.log_type = 'artisyn' THEN $2::timestamptz ELSE l.end_time END
           FROM sessions s WHERE s.id = l.session_id AND s.session_id = $1`,
        [sid, inflated],
      );
      await db.query('UPDATE session_stats ss SET last_answer_at = NULL FROM sessions s WHERE s.id = ss.session_id AND s.session_id = $1', [sid]);
      expect(await spanOf(sid), `${name}: the old state`).toEqual({ start: right.start, end: inflated });
      return { sid, artisyn, claude };
    };
    const saved = async (sid: string) =>
      (
        await db.query<{ activity: Date | null; answer: Date | null }>(
          `SELECT l.activity_end_time AS activity, ss.last_answer_at AS answer
             FROM sessions s JOIN logs l ON l.session_id = s.id AND l.log_type = 'artisyn'
             JOIN session_stats ss ON ss.session_id = s.id WHERE s.session_id = $1`,
          [sid],
        )
      ).rows[0];
    const expectCorrected = async (sid: string, by: string) => {
      expect(await spanOf(sid), `corrected by ${by}`).toEqual(right);
      expect(await saved(sid), `both values saved by ${by}`).toEqual({ activity: new Date(right.start), answer: new Date(right.end) });
    };
    const byArtisyn = await old('artisyn');
    const byClaude = await old('claude');
    const byRecompute = await old('recompute');

    await sendNow(byArtisyn.sid, 'artisyn', ndjson([...byArtisyn.artisyn, lifecycle(byArtisyn.sid, 'SessionEnd', onDay(2, '13:30:00'))]));
    await expectCorrected(byArtisyn.sid, 'an artisyn upload');
    await sendNow(byClaude.sid, 'claude', byClaude.claude);
    await expectCorrected(byClaude.sid, 'a claude upload');

    expect(await spanOf(byRecompute.sid), 'the other uploads do not touch it').toEqual({ start: right.start, end: inflated });
    await recomputeSpans();
    await expectCorrected(byRecompute.sid, 'recompute');
  });
});
