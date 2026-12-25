// S-INGEST-03. Hostile and huge bodies: empty, malformed, NUL bytes, gzip in four shapes, size limit
// (docs/qaa-overview/scenarios/04-ingest-hook-installer-platform.md §S-INGEST-03; layer API, no mode
// in the design → mode A only — the auth mode does not matter here, scenario audit 2026-12-08). The stand runs with LOGS_MAX_BODY_MB=2 (DD C2), the design's
// ENV-B setting.
//
// Only v2 (impl-plan DD SC3). The design runs steps 1–2 on both /api/v1/logs and /api/v2/logs; v1
// is gone (404, S-INGEST-01), so they run on v2 only.
//
// Code facts that differ from the design text:
//   - v2 does not parse NDJSON on the request path (`logs-v2.controller.ts`): a malformed body is
//     staged → 201, and the queue turns it into a `failed` row whose error starts «Malformed
//     NDJSON» — still no `logs` and no `sessions` row. A body of blank lines is refused up front
//     (400 «Request body must not be empty»), like whitespace;
//   - the stored log is the jsonb array of lines, so «byte-identical» for the plain and gzip
//     variants is an exact equality of the stored lines plus an equal processed size;
//   - the uncompressed size of a gzip upload is read from `upload_queue_measurements.size_bytes`
//     (the queue row's size, recorded when the row is processed and deleted).
//
// Step 10 (2026-11-24-traffic-optimization): the 400s of `POST /api/v2/logs/append`, in the
// controller's check order (type, startLine, body).
//
// Steps 11 and 11b (2026-12-23-large-transcript-ingest, FR-14): a good file that this server cannot
// process is «refused»: kept, named in the warning and the admin list, never asked for again.
//
// The same line taken after the limit was raised needs a restart of the server: S-INGEST-05.
//
// Steps 12–14 (2026-12-10-otel-loss-waf-heal, FR-10 / FR-11): zstd is accepted and advertised
// (`X-LogHub-Accept-Encoding`); a body is staged as received and inflated by the worker, so the
// request path answers only from the declaration (magic bytes → 400, declared size → 413) and a
// body that lies about its size or is corrupt past its magic is a 201 followed by a failed «file»
// row. The recorded size is the staged size. Step 14 drives the real hook against the stand.
//
// Replaces:
//   - server/test/logs.e2e-spec.ts (400 sessionId/type/empty, > 100 KB, 413, NUL ×2, limit: ≈ 11)
//   - server/test/logs-gzip.e2e-spec.ts (13)
//   - server/src/logs/gzip-sniff.middleware.spec.ts (6)
//   (server/src/logs/ndjson-parser.spec.ts was folded into the ndjson-tolerance table test,
//   docs/knowledgebase/algorithms/ndjson-tolerance.md)
import { randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { constants as zlibConstants, gzipSync, zstdCompressSync } from 'zlib';
import { test, expect } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import { copyToolDir, makeFakeGitRepo, makeFakeHome, readHookLog, runHook, telemetryDir, tempDirs, writeStandConfig } from '../helpers/hook-process';
import {
  logRowCount,
  ndjson,
  postLogs,
  postLogsAppend,
  postLogsInSlices,
  processedSizes,
  queueRowCount,
  sessionRowCount,
  storedBody,
} from '../helpers/ingest';
import { promptSessionBodies } from '../helpers/prompt-session';
import { skipNewUserNudge } from '../helpers/teams';
import { waitForQueueIdle } from '../helpers/queue';
import { scaled } from '../../timeout-scale';

const MB = 1024 * 1024;

/** NDJSON of `{event:'note', i, pad}` lines totalling at least `bytes` bytes. */
function paddedBody(bytes: number, lineBytes = 4096): string {
  const lines: object[] = [];
  const pad = 'x'.repeat(lineBytes);
  for (let i = 0; lines.length * (lineBytes + 30) < bytes; i += 1) lines.push({ event: 'note', i, pad });
  return ndjson(lines);
}

test('@S-INGEST-03 hostile and huge bodies: empty, malformed, NUL, four gzip shapes, size limit @mode-a @serial', async ({
  api,
  db,
  users,
  page,
  stand,
}) => {
  test.setTimeout(420_000);
  const run = randomBytes(4).toString('hex');
  const owner = await users.user('admin', { label: 'ing03' });
  const key = (await createApiKey(owner.api)).key;
  const sid = (name: string) => `ing03-${run}-${name}`;
  const post = (name: string, body: string | Buffer, headers: Record<string, string> = {}) =>
    postLogs(api, key, { sessionId: sid(name), type: 'artisyn' }, body, headers);
  const ok = async (name: string, body: string | Buffer, headers: Record<string, string> = {}) => {
    const res = await post(name, body, headers);
    expect(res.status(), `${name}: ${await res.text()}`).toBe(201);
  };
  const refusedWith = async (status: number, message: RegExp | null, res: Awaited<ReturnType<typeof post>>, what: string) => {
    expect(res.status(), what).toBe(status);
    if (message) expect(((await res.json()) as { message: string }).message, what).toMatch(message);
  };
  const nothingStored = async (name: string) => {
    expect(await queueRowCount(db, sid(name)), `${name}: upload_queue`).toBe(0);
    expect(await sessionRowCount(db, sid(name)), `${name}: sessions`).toBe(0);
    expect(await logRowCount(db, sid(name)), `${name}: logs`).toBe(0);
  };
  const valid: string[] = [];
  const T = ndjson([
    { event: 'prompt_start', timestamp: new Date(Date.now() - 3_600_000).toISOString(), prompt: `gzip twin ${run} — кириллица 🚀` },
    { event: 'note', text: 'second line', n: 2 },
  ]);

  await test.step('1. Structural 400: no sessionId, no type, empty body, whitespace body, blank lines → nothing stored', async () => {
    await refusedWith(400, /Missing sessionId/, await postLogs(api, key, { type: 'artisyn' }, T), 'no sessionId');
    await refusedWith(400, /Missing type/, await postLogs(api, key, { sessionId: sid('s1') }, T), 'no type');
    await refusedWith(400, /must not be empty/, await post('s1', ''), 'empty body');
    await refusedWith(400, /must not be empty/, await post('s1', '   \t  '), 'whitespace body');
    await refusedWith(400, /must not be empty/, await post('s1', '\n\n  \n'), 'blank lines');
    await nothingStored('s1');
    expect(await waitForQueueIdle(db, owner.id)).toEqual({});
  });

  await test.step('2. Malformed NDJSON → 201 staged, then a failed queue row «Malformed NDJSON»; no logs, no session', async () => {
    await ok('bad', '{"a":1}\nNOT-JSON\n');
    const counts = await waitForQueueIdle(db, owner.id, { allowFailed: true });
    expect(counts).toEqual({ failed: 1 });
    const { rows } = await db.query<{ error_message: string; error_kind: string | null; attempts: number }>(
      'SELECT error_message, error_kind, attempts FROM upload_queue WHERE session_id = $1',
      [sid('bad')],
    );
    expect(rows[0].error_message).toMatch(/^Malformed NDJSON: invalid JSON line 2 of 3/);
    // A broken body is the file's fault and is not retried.
    expect(rows[0].error_kind).toBe('file');
    expect(rows[0].attempts).toBe(1);
    expect(await sessionRowCount(db, sid('bad'))).toBe(0);
    expect(await logRowCount(db, sid('bad'))).toBe(0);
    // The next upload's response carries the failure as a warning (until an admin clears it).
    const next = await post('after-bad', T);
    expect(next.status()).toBe(201);
    const { warnings } = (await next.json()) as { warnings: string[] };
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Hook uploaded broken file: \S+\.raw — Malformed NDJSON/);
    valid.push('after-bad');
    await waitForQueueIdle(db, owner.id, { allowFailed: true });

    // A server-side failure (here: the retries of a deadlock ran out) does not blame the hook,
    // and a row failed before migration 0083 (raw Drizzle text, local paths in its params) is
    // shown as one short line without SQL or paths.
    const warningAfter = async (label: string): Promise<string> => {
      const res = await post(label, T);
      expect(res.status()).toBe(201);
      valid.push(label);
      const body = (await res.json()) as { warnings: string[] };
      await waitForQueueIdle(db, owner.id, { allowFailed: true });
      expect(body.warnings).toHaveLength(1);
      return body.warnings[0];
    };
    await db.query(
      `UPDATE upload_queue SET error_kind = 'server', error_message = 'database error 40P01: deadlock detected (after 5 attempts)'
       WHERE session_id = $1`,
      [sid('bad')],
    );
    expect(await warningAfter('after-server')).toMatch(
      new RegExp(`^Session \`${sid('bad')}\`: transcript of 0\\.1 MB could not be processed \\(database error 40P01: deadlock detected \\(after 5 attempts\\)\\)\\. The file is kept, an admin can retry it\\.$`),
    );
    await db.query(
      `UPDATE upload_queue SET error_kind = NULL, error_message = $2 WHERE session_id = $1`,
      [sid('bad'), 'Failed query: insert into "session_changed_paths" ("session_id") values ($1)\nparams: 1,D:\\work\\repo\\x.ts'],
    );
    const legacy = await warningAfter('after-legacy');
    expect(legacy).toMatch(/could not be processed \(database query failed\)\. The file is kept/);
    expect(legacy).not.toContain('params');
    expect(legacy).not.toContain('D:\\');
    const cleared = await owner.api.delete('/api/v1/admin/upload-queue/failed');
    expect(cleared.status()).toBe(200);
    expect(await waitForQueueIdle(db, owner.id)).toEqual({});
  });

  await test.step('3. NUL: a real U+0000 → 201 and stored «ab»; a literal «\\u0000» in text stays as text', async () => {
    await ok('nul', ndjson([{ event: 'note', text: 'a\u0000b' }, { event: 'note', text: 'literal \\u0000 here' }]));
    await waitForQueueIdle(db, owner.id);
    expect(await storedBody(db, sid('nul'), 'artisyn')).toEqual([
      { event: 'note', text: 'ab' },
      { event: 'note', text: 'literal \\u0000 here' },
    ]);
    valid.push('nul');
  });

  await test.step('4. A 150 KB body (over the old 100 KB express.json limit) → 201', async () => {
    const body = paddedBody(150 * 1024);
    expect(Buffer.byteLength(body)).toBeGreaterThan(150 * 1024);
    await ok('150kb', body);
    await waitForQueueIdle(db, owner.id);
    expect(await logRowCount(db, sid('150kb'))).toBe(1);
    valid.push('150kb');
  });

  await test.step('5. One body T four ways: plain, gzip + Content-Encoding, gzip without the header → identical; FR-11: a gzip-declared plain body → synchronous 400 «Malformed gzip request body»', async () => {
    const gz = gzipSync(Buffer.from(T, 'utf8'));
    await ok('gz-plain', T);
    await ok('gz-header', gz, { 'Content-Encoding': 'gzip' });
    await ok('gz-sniffed', gz);
    // The first bytes do not match the declared encoding (a proxy inflated the body and kept the
    // header): answered before anything is staged, so the 3.7.1 plain resend keeps working.
    await refusedWith(400, /^Malformed gzip request body$/, await post('gz-mismatch', T, { 'Content-Encoding': 'gzip' }), 'gzip-declared plain body');
    await waitForQueueIdle(db, owner.id);
    await nothingStored('gz-mismatch');
    const plain = await storedBody(db, sid('gz-plain'), 'artisyn');
    expect(plain).toHaveLength(2);
    expect(await storedBody(db, sid('gz-header'), 'artisyn')).toEqual(plain);
    expect(await storedBody(db, sid('gz-sniffed'), 'artisyn')).toEqual(plain);
    // FR-11: the body is staged as received, so the recorded size is the staged (wire) size — an
    // indicator, not the inflated size.
    const sizes: Record<string, number> = { 'gz-plain': Buffer.byteLength(T, 'utf8'), 'gz-header': gz.length, 'gz-sniffed': gz.length };
    for (const [name, size] of Object.entries(sizes)) {
      await expect.poll(() => processedSizes(db, sid(name)), { message: `${name}: staged size` }).toEqual([size]);
    }
    valid.push('gz-plain', 'gz-header', 'gz-sniffed');
  });

  await test.step('6. Limit 2 MB: 3 MB plain → 413; gzip over 2 MB compressed → 413; a small gzip bomb → 413, not 400', async () => {
    await refusedWith(413, null, await post('big-plain', paddedBody(3 * MB)), '3 MB plain');
    // Random base64 hardly compresses: ~3 MB of text is still > 2 MB gzipped.
    const noisy = gzipSync(Buffer.from(ndjson([{ event: 'note', noise: randomBytes(2_300_000).toString('base64') }])));
    expect(noisy.length).toBeGreaterThan(2 * MB);
    await refusedWith(413, null, await post('big-gz-header', noisy, { 'Content-Encoding': 'gzip' }), 'big gzip with header');
    await refusedWith(413, null, await post('big-gz-sniffed', noisy), 'big gzip without header');
    const bomb = gzipSync(Buffer.from(ndjson([{ event: 'note', pad: 'a'.repeat(3 * MB) }])));
    expect(bomb.length).toBeLessThan(64 * 1024);
    await refusedWith(413, null, await post('bomb-header', bomb, { 'Content-Encoding': 'gzip' }), 'bomb with header');
    await refusedWith(413, null, await post('bomb-sniffed', bomb), 'bomb without header');
    for (const name of ['big-plain', 'big-gz-header', 'big-gz-sniffed', 'bomb-header', 'bomb-sniffed']) await nothingStored(name);
  });

  await test.step('6b. FR-8 / FR-9 (2026-12-04 public-deploy-hardening): br → 415, a zstd-declared plain body → 400 «Malformed zstd request body» (FR-10); an unknown type and a bad sessionId → 400; a 3 MB body without a key or with a wrong key → 401, not 413 (refused before the body is read)', async () => {
    await refusedWith(415, null, await post('enc-br', T, { 'Content-Encoding': 'br' }), 'br');
    await nothingStored('enc-br');
    await refusedWith(400, /^Malformed zstd request body$/, await post('enc-zstd', T, { 'Content-Encoding': 'zstd' }), 'zstd-declared plain body');
    await nothingStored('enc-zstd');
    await refusedWith(400, null, await postLogs(api, key, { sessionId: sid('bad-type'), type: 'evil' }, T), 'unknown type');
    await nothingStored('bad-type');
    await refusedWith(400, null, await postLogs(api, key, { sessionId: '../etc/passwd', type: 'artisyn' }, T), 'bad sessionId');
    const big = paddedBody(3 * MB);
    const anon = await api.post('/api/v2/logs', {
      params: { sessionId: sid('anon-big'), type: 'artisyn' },
      headers: { 'Content-Type': 'application/x-ndjson' },
      data: big,
    });
    expect(anon.status(), 'no key, 3 MB').toBe(401);
    const wrong = await postLogs(api, `${key.slice(0, 7)}${'z'.repeat(Math.max(key.length - 7, 10))}`, { sessionId: sid('wrong-big'), type: 'artisyn' }, big);
    expect(wrong.status(), 'wrong key, 3 MB').toBe(401);
    await nothingStored('anon-big');
    await nothingStored('wrong-big');
  });

  await test.step('6c. SEC-25: a Bash call with a pathological git command (thousands of global flags, no commit) is processed promptly; the real commit next to it counts once', async () => {
    const s = { sessionId: sid('sec25'), prompt: `sec25 ${run}`, repoUrl: `https://git.arrakis.test/scn/${run}/sec25` };
    const bodies = promptSessionBodies(s);
    const pathological = `git ${'--no-pager '.repeat(5000)}status; git commit -m "x"`;
    const claude = bodies.claude.trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    const at = new Date(Date.now() - 3_000_000).toISOString();
    claude.push(
      {
        type: 'assistant',
        uuid: `${s.sessionId}-bash`,
        sessionId: s.sessionId,
        timestamp: at,
        message: {
          role: 'assistant',
          model: 'claude-sonnet-4-6',
          usage: { input_tokens: 10, output_tokens: 5 },
          content: [{ type: 'tool_use', id: `${s.sessionId}-t1`, name: 'Bash', input: { command: pathological } }],
        },
      },
      {
        type: 'user',
        uuid: `${s.sessionId}-bash-r`,
        parentUuid: `${s.sessionId}-bash`,
        sessionId: s.sessionId,
        timestamp: at,
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `${s.sessionId}-t1`, content: 'ok' }] },
      },
    );
    // Its own uploader, so step 9's per-owner log count stays the list of valid uploads.
    const uploader = await users.user('user', { label: 'ing03-sec25' });
    const uploaderKey = (await createApiKey(uploader.api)).key;
    expect((await postLogs(api, uploaderKey, { sessionId: s.sessionId, type: 'artisyn' }, bodies.artisyn)).status()).toBe(201);
    const started = Date.now();
    const res = await postLogs(api, uploaderKey, { sessionId: s.sessionId, type: 'claude' }, ndjson(claude));
    expect(res.status()).toBe(201);
    await waitForQueueIdle(db, uploader.id, { timeoutMs: 30_000 });
    expect(Date.now() - started, 'processed promptly').toBeLessThan(scaled(30_000));
    const { rows } = await db.query<{ commit_count: number }>(
      'SELECT ss.commit_count FROM session_stats ss JOIN sessions s ON s.id = ss.session_id WHERE s.session_id = $1',
      [s.sessionId],
    );
    expect(rows.map((r) => r.commit_count)).toEqual([1]);
    expect((await api.get('/health')).status()).toBe(200);
  });

  await test.step('7. A body just under the limit (1.9 MB) → 201', async () => {
    const body = paddedBody(1.9 * MB - 64 * 1024);
    expect(Buffer.byteLength(body)).toBeLessThan(2 * MB);
    expect(Buffer.byteLength(body)).toBeGreaterThan(1.8 * MB);
    await ok('just-under', body);
    await waitForQueueIdle(db, owner.id);
    expect(await logRowCount(db, sid('just-under'))).toBe(1);
    valid.push('just-under');
  });

  await test.step('8. v2 chunks gzipped: the stored size is the decompressed totalSize', async () => {
    const body = Buffer.from(paddedBody(300 * 1024), 'utf8');
    const cut = body.indexOf(0x0a, Math.floor(body.length / 2)) + 1;
    const parts = [body.subarray(0, cut), body.subarray(cut)];
    // FR-9: uploadId must be a UUID.
    const uploadId = randomUUID();
    for (const [i, part] of parts.entries()) {
      const res = await postLogs(
        api,
        key,
        { sessionId: sid('gz-chunks'), type: 'artisyn', uploadId, chunkIndex: i, totalChunks: 2, ...(i === 0 ? { totalSize: body.length } : {}) },
        gzipSync(part),
        { 'Content-Encoding': 'gzip' },
      );
      expect(res.status()).toBe(201);
      expect(((await res.json()) as { complete: boolean }).complete).toBe(i === 1);
    }
    await waitForQueueIdle(db, owner.id);
    await expect.poll(() => processedSizes(db, sid('gz-chunks'))).toEqual([body.length]);
    expect(await storedBody(db, sid('gz-chunks'), 'artisyn')).toEqual(
      body.toString('utf8').trim().split('\n').map((l) => JSON.parse(l) as unknown),
    );
    valid.push('gz-chunks');
  });

  await test.step('9. The server is alive and every valid upload left exactly one logs row', async () => {
    expect((await api.get('/health')).status()).toBe(200);
    for (const name of valid) expect(await logRowCount(db, sid(name)), name).toBe(1);
    const { rows } = await db.query<{ n: string }>('SELECT count(*) AS n FROM logs WHERE user_id = $1', [owner.id]);
    expect(Number(rows[0].n)).toBe(valid.length);
  });

  await test.step('10. Append route 400s: non-claude type, missing / bad startLine, empty and whitespace delta → nothing stored', async () => {
    const delta = ndjson([{ type: 'user', uuid: `ing03-${run}-d1`, message: { role: 'user', content: 'delta' } }]);
    const append = (name: string, type: string, startLine: number | string | undefined, body: string) =>
      postLogsAppend(api, { key, sessionId: sid(name), type, startLine, body });
    await refusedWith(
      400,
      /^Append is supported only for claude and claude-subagent logs$/,
      await append('ap', 'artisyn', 0, delta),
      'artisyn type',
    );
    await refusedWith(
      400,
      /^Append is supported only for claude and claude-subagent logs$/,
      await append('ap', 'tool-calls', 0, delta),
      'tool-calls type',
    );
    await refusedWith(400, /^Missing startLine query parameter$/, await append('ap', 'claude', undefined, delta), 'no startLine');
    for (const bad of ['abc', '-1', '1.5', '1234567890', '']) {
      await refusedWith(400, /^startLine must be a non-negative integer$/, await append('ap', 'claude', bad, delta), `startLine «${bad}»`);
    }
    await refusedWith(400, /must not be empty/, await append('ap', 'claude', 0, ''), 'empty delta');
    await refusedWith(400, /must not be empty/, await append('ap', 'claude-subagent', 3, ' \n \n'), 'whitespace delta');
    await nothingStored('ap');
  });

  await test.step('11. FR-10 quarantine: a row one attempt below the limit whose lease expired is reclaimed as refused «worker stopped 5 times», never processed again', async () => {
    // The stand's DB stands in for a worker that died mid-row four times already (attempts 4 of
    // UPLOAD_QUEUE_MAX_ATTEMPTS 5) and whose lease is long gone; the next reclaim counts the
    // lost lease as the fifth attempt.
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO upload_queue (file_name, size_bytes, session_id, log_type, user_id, status, attempts, updated_at)
       VALUES ('poison.ndjson', 10, $1, 'artisyn', $2, 'processing', 4, now() - interval '1 hour')
       RETURNING id`,
      [sid('poison'), owner.id],
    );
    const id = rows[0].id;
    await expect
      .poll(async () => (await db.query<{ status: string; error_message: string | null; error_kind: string | null; attempts: number }>(
        'SELECT status, error_message, error_kind, attempts FROM upload_queue WHERE id = $1',
        [id],
      )).rows[0], { message: 'the poison row is quarantined', timeout: 15_000 })
      .toEqual({ status: 'failed', error_message: 'worker stopped 5 times', error_kind: 'refused', attempts: 5 });
    expect(await logRowCount(db, sid('poison'))).toBe(0);
    await db.query('DELETE FROM upload_queue WHERE id = $1', [id]);
  });

  await test.step('11b. FR-14: a refused transcript stays with its file and is not asked for again, neither by itself nor through appends; the whole file is asked for after its successful retry; a line over LOGS_MAX_LINE_MB is refused at the first attempt', async () => {
    const uploader = await users.user('user', { label: 'ing03-refused' });
    const uploaderKey = (await createApiKey(uploader.api)).key;
    const S = sid('refused');
    const line = (i: number, pad = '') => ({
      type: 'user',
      uuid: `${S}-${i}`,
      sessionId: S,
      timestamp: new Date(Date.now() - 3_600_000 + i * 1000).toISOString(),
      message: { role: 'user', content: `line ${i}${pad}` },
    });
    const idle = () => waitForQueueIdle(db, uploader.id, { allowFailed: true, timeoutMs: 60_000 });
    const append = async (startLine: number) => {
      const res = await postLogsAppend(api, { key: uploaderKey, sessionId: S, type: 'claude', startLine, body: ndjson([line(startLine)]) });
      expect(res.status()).toBe(201);
      await idle();
    };
    const feedback = async () => {
      const res = await postLogs(api, uploaderKey, { sessionId: sid('refused-other'), type: 'artisyn', uploadFeedback: 1 }, T);
      expect(res.status()).toBe(201);
      await idle();
      return (await res.json()) as { warnings: string[]; failedUploads: Array<{ sessionId: string; type: string }> };
    };
    const failedRows = async () =>
      (await db.query<{ error_message: string; error_kind: string; attempts: number }>(
        "SELECT error_message, error_kind, attempts FROM upload_queue WHERE session_id = $1 AND status = 'failed' ORDER BY id",
        [S],
      )).rows;
    const listed = async () => {
      const res = await owner.api.get('/api/v1/admin/upload-queue');
      expect(res.status()).toBe(200);
      const rows = (await res.json()) as Array<Record<string, unknown> & { sessionId: string }>;
      return rows.filter((r) => r.sessionId === S);
    };

    const full = (count: number) => ndjson(Array.from({ length: count }, (_, i) => line(i)));
    expect((await postLogs(api, uploaderKey, { sessionId: S, type: 'claude' }, full(2))).status()).toBe(201);
    await idle();
    // A good staged file in the state an earlier version left after a quarantine.
    expect((await postLogs(api, uploaderKey, { sessionId: S, type: 'claude', contentSha256: '0'.repeat(64) }, full(4))).status()).toBe(201);
    await idle();
    await db.query(
      `UPDATE upload_queue SET content_sha256 = NULL, attempts = 5, error_kind = 'file', error_message = 'quarantined: lease lost 5 times'
       WHERE session_id = $1 AND status = 'failed'`,
      [S],
    );
    const text = `Session \`${S}\`: transcript of 0.1 MB could not be processed (worker stopped 5 times). The file is kept, an admin can retry it.`;
    // The hook believes that the server has 4 lines; the second request replaces the first one.
    await append(4);
    await append(5);
    expect((await failedRows()).map((r) => r.error_message)).toEqual(['quarantined: lease lost 5 times', 'upload-full']);
    // A delta that fits is stored and leaves the refused row alone.
    await append(2);
    expect(await storedBody(db, S, 'claude')).toHaveLength(3);
    const held = await feedback();
    expect(held.warnings).toEqual([text]);
    expect(held.failedUploads, 'the whole file is not asked for').toEqual([]);
    const [row] = await listed();
    expect(row).toMatchObject({ errorMessage: text, userEmail: uploader.email, attempts: 5, maxAttempts: 5, fileKept: true });

    // An upload received before the stored body loses to it, so the retried one is made the newest.
    await db.query("UPDATE upload_queue SET received_at = now() WHERE session_id = $1 AND error_kind = 'file'", [S]);
    await db.query("UPDATE upload_queue SET received_at = now() + interval '1 second' WHERE session_id = $1 AND error_message = 'upload-full'", [S]);
    expect((await owner.api.post('/api/v1/admin/upload-queue/reprocess-failed')).status()).toBe(200);
    await idle();
    expect(await storedBody(db, S, 'claude')).toHaveLength(4);
    const delivered = await feedback();
    expect(delivered.warnings).toEqual([]);
    expect(delivered.failedUploads).toEqual([{ sessionId: S, type: 'claude' }]);
    expect(await failedRows()).toEqual([]);

    // One line of 17 MB, in slices under the stand's body limit.
    const long = Buffer.from(ndjson([line(0), line(1, 'x'.repeat(17 * MB))]));
    await postLogsInSlices(api, uploaderKey, { sessionId: S, type: 'claude' }, long, 1.5 * MB);
    await idle();
    expect(await failedRows()).toEqual([{ error_message: 'line 2 is 17.1 MB, over LOGS_MAX_LINE_MB=16', error_kind: 'refused', attempts: 1 }]);
    const refused = await feedback();
    expect(refused.warnings).toEqual([
      `Session \`${S}\`: transcript of 17 MB could not be processed (line 2 is 17.1 MB, over LOGS_MAX_LINE_MB=16). The file is kept, an admin can retry it.`,
    ]);
    expect(refused.failedUploads).toEqual([]);
    expect(await storedBody(db, S, 'claude'), 'the stored log is untouched').toHaveLength(4);
    // The admin reads the same reason in the queue. (The raised limit and the retry: S-INGEST-05.)
    await skipNewUserNudge(page.context());
    await owner.signIn(page);
    await page.goto('/#/admin?tab=upload-queue');
    const queueRow = page.getByRole('row').filter({ hasText: 'Transcript of 17 MB could not be processed' });
    await expect(queueRow).toContainText('could not be processed: line 2 is 17.1 MB, over LOGS_MAX_LINE_MB=16.', { timeout: 15_000 });
    await expect(queueRow).toContainText('The file is kept. Retry it when the cause is fixed.');
    await expect(queueRow).not.toContainText('broken');
    expect((await owner.api.delete('/api/v1/admin/upload-queue/failed')).status()).toBe(200);
  });

  await test.step('12. FR-10 / FR-11: zstd with Content-Encoding and with the header stripped → 201, staged as received and ingested exactly like T; an honest gzip or zstd bomb (declared size over the limit) → synchronous 413; X-LogHub-Accept-Encoding on 2xx and 4xx', async () => {
    const tz = zstdWithSize(Buffer.from(T, 'utf8'));
    const header = await post('zstd-header', tz, { 'Content-Encoding': 'zstd' });
    expect(header.status(), await header.text()).toBe(201);
    expect(header.headers()['x-loghub-accept-encoding']).toBe('zstd, gzip');
    await ok('zstd-sniffed', tz);
    await waitForQueueIdle(db, owner.id);
    const plain = await storedBody(db, sid('gz-plain'), 'artisyn');
    for (const name of ['zstd-header', 'zstd-sniffed']) {
      expect(await storedBody(db, sid(name), 'artisyn'), name).toEqual(plain);
      await expect.poll(() => processedSizes(db, sid(name)), { message: `${name}: staged size` }).toEqual([tz.length]);
    }
    const bombBody = Buffer.from(ndjson([{ event: 'note', pad: 'a'.repeat(3 * MB) }]));
    const zBomb = zstdWithSize(bombBody);
    expect(zBomb.length).toBeLessThan(64 * 1024);
    const refusedZ = await post('zbomb-header', zBomb, { 'Content-Encoding': 'zstd' });
    await refusedWith(413, null, refusedZ, 'zstd bomb with header');
    expect(refusedZ.headers()['x-loghub-accept-encoding'], 'on a 413 too').toBe('zstd, gzip');
    await refusedWith(413, null, await post('zbomb-sniffed', zBomb), 'zstd bomb without header');
    const mismatch = await post('zstd-mismatch', T, { 'Content-Encoding': 'zstd' });
    await refusedWith(400, /^Malformed zstd request body$/, mismatch, 'zstd-declared plain body');
    expect(mismatch.headers()['x-loghub-accept-encoding'], 'on a 400 too').toBe('zstd, gzip');
    const anon = await postLogs(api, null, { sessionId: sid('zstd-anon'), type: 'artisyn' }, tz, { 'Content-Encoding': 'zstd' });
    expect(anon.status()).toBe(401);
    expect(anon.headers()['x-loghub-accept-encoding'], 'on the API-key precheck 401 too').toBe('zstd, gzip');
    for (const name of ['zbomb-header', 'zbomb-sniffed', 'zstd-mismatch', 'zstd-anon']) await nothingStored(name);
  });

  await test.step('13. FR-11: bodies that lie about their size (patched gzip ISIZE, zstd without Frame_Content_Size), a zstd frame asking for a window over the cap and a gzip corrupt past its magic → 201, then a failed «file» row each and a broken-file warning; nothing stored', async () => {
    const bombBody = Buffer.from(ndjson([{ event: 'note', pad: 'a'.repeat(3 * MB) }]));
    const lyingGz = gzipSync(bombBody);
    lyingGz.writeUInt32LE(100, lyingGz.length - 4);
    const lyingZstd = zstdCompressSync(bombBody, { params: { [zlibConstants.ZSTD_c_contentSizeFlag]: 0 } });
    // A frame header without Single_Segment / FCS carries a Window_Descriptor in byte 5: exponent 17
    // asks for a 2^27 window, over the server's ZSTD_d_windowLogMax of 23.
    const wideWindow = zstdCompressSync(Buffer.from(T, 'utf8'), { params: { [zlibConstants.ZSTD_c_contentSizeFlag]: 0 } });
    expect(wideWindow[4] & 0xe0, 'no FCS, no Single_Segment').toBe(0);
    wideWindow[5] = 17 << 3;
    const gzBroken = Buffer.concat([Buffer.from([0x1f, 0x8b]), randomBytes(64), Buffer.from([100, 0, 0, 0])]);
    const cases: Array<[string, Buffer, Record<string, string>, RegExp]> = [
      ['lie-gz', lyingGz, { 'Content-Encoding': 'gzip' }, /exceeds the allowed size after decompression/],
      ['lie-zstd', lyingZstd, { 'Content-Encoding': 'zstd' }, /exceeds the allowed size after decompression/],
      ['zstd-window', wideWindow, { 'Content-Encoding': 'zstd' }, /zstd/i],
      ['gz-broken', gzBroken, {}, /gzip/i],
    ];
    for (const [name, body, headers] of cases) await ok(name, body, headers);
    expect(await waitForQueueIdle(db, owner.id, { allowFailed: true })).toEqual({ failed: cases.length });
    for (const [name, , , message] of cases) {
      const { rows } = await db.query<{ error_message: string; error_kind: string | null }>(
        'SELECT error_message, error_kind FROM upload_queue WHERE session_id = $1',
        [sid(name)],
      );
      expect(rows, name).toHaveLength(1);
      expect(rows[0].error_kind, name).toBe('file');
      expect(rows[0].error_message, name).toMatch(message);
      expect(await logRowCount(db, sid(name)), name).toBe(0);
      expect(await sessionRowCount(db, sid(name)), name).toBe(0);
    }
    const next = await post('after-lies', T);
    expect(next.status()).toBe(201);
    const { warnings } = (await next.json()) as { warnings: string[] };
    expect(warnings.some((w) => /^Hook uploaded broken file: /.test(w)), warnings.join('\n')).toBe(true);
    expect((await owner.api.delete('/api/v1/admin/upload-queue/failed')).status()).toBe(200);
    expect(await waitForQueueIdle(db, owner.id)).toEqual({});
  });

  await test.step('14. FR-11 sync answer: the real hook uploads a 6 MB artisyn file chunked to the stand as a remote server; its first gzip slice declares more than LOGS_MAX_BODY_MB (2) → synchronous 413, the hook halves its wire budget and the upload completes byte-exactly', async () => {
    const dirs = tempDirs();
    try {
      const toolDir = copyToolDir(dirs);
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:scn/${run}/ing03-hook.git` });
      const home = makeFakeHome(dirs);
      // The same stand, addressed so the hook does not see a loopback URL and compresses (gzip first:
      // nothing is known about the server yet).
      writeStandConfig(repo, `http://[::ffff:127.0.0.1]:${new URL(stand.url).port}`, key, { sendLogsTimeoutMs: 60_000 });
      // ≈ 5× compressible lines: the first plan (default ratio 8, 900 KiB budget) settles on a
      // ≈ 2.9 MB plain slice — over the 2 MB limit by its gzip ISIZE.
      const rows: object[] = [];
      for (let i = 0; rows.length * 260 < 6.2 * MB; i += 1) {
        rows.push({ event: 'note', i, id: randomBytes(12).toString('hex'), text: `${'the quick brown fox jumps over the lazy dog '.repeat(3)}${randomBytes(20).toString('base64')}` });
      }
      fs.writeFileSync(path.join(telemetryDir(repo), `${sid('hook-413')}.jsonl`), ndjson(rows));
      const res = await runHook(toolDir, { hook_event_name: 'Stop', session_id: sid('hook-cur'), cwd: repo }, { home, timeoutMs: 180_000 });
      expect(res.code, res.stderr).toBe(0);
      const log = readHookLog(repo).join('\n');
      expect(log).toMatch(/answered HTTP 413, wire budget halved to \d+ B/);
      expect(log).toMatch(new RegExp(`artisyn/${sid('hook-413')}\\.jsonl: chunked upload \\S+ complete at chunk`));
      await waitForQueueIdle(db, owner.id, { timeoutMs: 60_000 });
      // The hook adds its own event lines to an artisyn upload; the file's lines arrive whole, in order.
      const stored = (await storedBody(db, sid('hook-413'), 'artisyn')) ?? [];
      expect(stored.filter((l) => isNote(l))).toEqual(rows);
    } finally {
      dirs.cleanup();
    }
  });
});

function isNote(line: unknown): boolean {
  return typeof line === 'object' && line !== null && 'event' in line && line.event === 'note';
}

/** zstd as the hook sends it: one-shot, with the content size in the frame (`Frame_Content_Size`). */
function zstdWithSize(buf: Buffer): Buffer {
  return zstdCompressSync(buf, { params: { [zlibConstants.ZSTD_c_contentSizeFlag]: 1 }, pledgedSrcSize: buf.length });
}

