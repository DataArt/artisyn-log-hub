// S-REPO-11. Import: a session conflict is settled by «the longer one wins»; a bootstrap import
// creates the repository and a team (docs/qaa-overview/scenarios/02-repos-sessions.md §S-REPO-11;
// no mode in the design → A and C, DD SC4).
//
// Uploads go through POST /api/v2/logs (impl-plan DD SC3). The «length» the merge compares is the
// number of lines of each log body; turns are counted the same way here.
//
// Code facts that differ from the design text:
//   - a session is one global row: importing S1 into another repository of the same server links
//     the same log rows to it instead of creating a second copy, so «B with S1 in 3 turns» next to
//     «A with S1 in 5 turns» cannot exist. The «longer overwrites» case is reached the way it
//     happens in practice: the hook re-sends a shorter log of S1 (an upload replaces the body),
//     then a longer archive is imported;
//   - an import job reports only `processed`/`total`, no «skipped / overwritten» counters: the
//     outcome is read from the stored body (line count, `updated_at`);
//   - step 6: a bootstrap import by a user who already has a repository with
//     `meta.sourceRepoUrl` reuses it; a new repository is created for a user who has none;
//   - step 7: every bootstrap import resolves or creates the caller's team
//     `Imported: <repoUrl>` (`TeamsService.resolveOrCreateImportTeam`), whatever
//     `meta.sourceRepoContext` says; team names are unique across the server, so a second user's
//     team gets the suffix « (2)».
//
// Ownership conflicts (docs/knowledgebase/session-export-import.md): every import upload and
// confirm runs a pre-check as the importer (no admin bypass). Outside mode A an archive is refused
// with 409 `{ message, conflicts: [{ sessionId, reason }] }` when one of its sessions exists with
// another user's logs (`foreign-session`), names a registered other user as author
// (`foreign-author`) or hangs under another user's parent (`foreign-parent`); a refused staged
// upload can never be confirmed (404 with the same message). Mode A (`AUTH_MODE=none`) is
// single-user: there are no checks, no placeholder authors, and every imported session is
// reassigned to the importer — steps 5 and 7 assert that, steps 9-14 run in mode C only. An
// archive that repeats a session id is refused with 422 in every mode (step 15).
//
// OKF usage tab (2026-10-27-okf-usage-tab, DD-21, DD-42), steps 17–19: an archive from before the
// OKF tab (no `okfSnapshotId`, no OKF lines) still imports and leaves the session unbound; a later
// archive of the same session with OKF lines stores the snapshot for the importer and binds the
// session (recompute-all then fills its OKF rows from the now-known roots); a third archive with a
// different snapshot never rebinds it.
//
// Step 19b (2026-11-23-session-logs-streaming, DD-19/DD-23): an imported body goes through the
// same transcript extraction as an upload — a root and its sub-agent (an archive session with a
// `parentSessionId`) get their `session_stats` re-derived — and is stored without a body hash
// (`body_sha256` NULL), so the next hook upload of the same body is processed, not skipped.
//
// Step 19c (2026-12-23-large-transcript-ingest): a transcript of several blocks survives import and
// export, its archive is the same when the body is still in the old column, a longer archive
// replaces such an old body, and one malformed line fails the import.
//
// Step 19d (2027-01-01-session-end-resume-shift, algorithm doc session-time-span.md): the span of an
// imported session comes from its logs, not from an inflated end in session.json.
//
// Step 20 (2026-11-19-export-import-staging-mount, FR4): with the staging dir replaced by a file,
// repeated identical cleanup-sweep failures write one ERROR; the first good sweep logs one INFO.
//
// Replaces:
//   - server/test/repository-export-import.spec.ts (7 of 8: «overwrites when longer», «leaves
//     untouched when shorter or equal», «bootstrap import», «retries numbered suffix», «404 other
//     user status»)
//   - server/src/logs/repository-export-import.service.spec.ts (merge part)
import { randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';
import { test, expect } from '../fixtures';
import type { ScenarioUser } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import {
  bootstrapImport,
  confirmBootstrap,
  exportRepo,
  importZip,
  stageBootstrap,
  stageImport,
  uploadZip,
  waitForJob,
  type UploadSummary,
} from '../helpers/export-import';
import { ndjson, storedBody, storeOldBody } from '../helpers/ingest';
import { okfSessionTree, type OkfSessionTreeSpec } from '../helpers/okf';
import { ownRepoId, promptSessionBodies, uploadPromptSession, type PromptSession } from '../helpers/prompt-session';
import { buildExportZip, buildZip, readZip } from '../helpers/zip';

interface ConflictBody {
  statusCode: number;
  message: string;
  conflicts: Array<{ sessionId: string; reason: 'foreign-session' | 'foreign-author' | 'foreign-parent' }>;
}

interface LogShape {
  claudeLines: number;
  artisynLines: number;
  updatedAt: string;
}

test('@S-REPO-11 import conflicts: the longer log wins; bootstrap import creates a repository and a team @mode-a @mode-c @serial', async ({
  api,
  db,
  stand,
  users,
}) => {
  test.setTimeout(180_000);
  // Step 20 alone waits ~11 s for cleanup sweeps.
  test.setTimeout(120_000);
  /** Mode A (AUTH_MODE=none): no ownership checks, imported sessions are reassigned to the importer. */
  const singleUser = stand.authMode === 'none';
  const run = randomBytes(4).toString('hex');
  const repoUrl = `https://git.arrakis.test/scn/${run}/merge`;
  const owner = await users.user('user', { label: 'r11-owner' });
  const regular = await users.user('user', { label: 'r11-other' });
  const ownerKey = await createApiKey(owner.api);
  const queue = { db, userId: owner.id };
  const s1 = (turns: number): PromptSession => ({ sessionId: `r11-${run}-s1`, prompt: `merge me ${run}`, repoUrl, turns });

  /** Line counts of S1's claude and artisyn logs, and the claude log's last write. */
  const logShape = async (sessionId: string): Promise<LogShape> => {
    const { rows } = await db.query<{ log_type: string; lines: string | null; updated_at: Date }>(
      `SELECT l.log_type, l.updated_at,
              (SELECT sum(b.line_count) FROM log_body_blocks b WHERE b.log_id = l.id) AS lines
         FROM logs l JOIN sessions s ON s.id = l.session_id
        WHERE s.session_id = $1 AND l.log_type IN ('claude', 'artisyn')`,
      [sessionId],
    );
    const byType = new Map(rows.map((r) => [r.log_type, r]));
    return {
      claudeLines: Number(byType.get('claude')?.lines ?? 0),
      artisynLines: Number(byType.get('artisyn')?.lines ?? 0),
      updatedAt: new Date(byType.get('claude')!.updated_at).toISOString(),
    };
  };
  const turnsOf = async (sessionId: string) => (await logShape(sessionId)).claudeLines / 2;
  const listRepos = async (user: ScenarioUser) =>
    (await (await user.api.get('/api/v1/repositories')).json()) as Array<{ id: number; repoUrl: string }>;
  const teamsOf = async (user: ScenarioUser) =>
    (await (await user.api.get('/api/v1/teams')).json()) as Array<{ id: number; name: string }>;
  /** Distinct `logs.user_id` of a session, sorted. */
  const logUserIds = async (sessionId: string): Promise<number[]> => {
    const { rows } = await db.query<{ user_id: number }>(
      `SELECT DISTINCT l.user_id FROM logs l JOIN sessions s ON s.id = l.session_id
        WHERE s.session_id = $1 ORDER BY l.user_id`,
      [sessionId],
    );
    return rows.map((r) => Number(r.user_id));
  };
  const sessionIdsOf = async (user: ScenarioUser, repoId: number) =>
    ((await (await user.api.get(`/api/v1/repositories/${repoId}/sessions`)).json()) as Array<{ sessionId: string }>).map(
      (s) => s.sessionId,
    );

  const { repoA, z1, z2 } = await test.step('setup: S1 with 3 turns → archive Z1; S1 grows to 5 turns → archive Z2', async () => {
    await uploadPromptSession(api, ownerKey.key, s1(3), queue);
    const repoA = await ownRepoId(owner.api, repoUrl);
    const { zip: z1 } = await exportRepo(owner.api, repoA);
    await uploadPromptSession(api, ownerKey.key, s1(5), queue);
    expect(await turnsOf(s1(5).sessionId)).toBe(5);
    const { zip: z2 } = await exportRepo(owner.api, repoA);
    return { repoA, z1, z2 };
  });
  const sid = s1(1).sessionId;

  await test.step('2. Importing the shorter Z1 into A leaves S1 with 5 turns, untouched', async () => {
    const before = await logShape(sid);
    const status = await importZip(owner.api, repoA, z1);
    expect(status).toMatchObject({ status: 'done', processed: 1, total: 1 });
    expect(await logShape(sid)).toEqual(before);
    expect(before.claudeLines).toBe(10);
    expect(before.artisynLines).toBe(10);
  });

  await test.step('3. The hook re-sends a 3-turn S1; importing the longer Z2 overwrites it back to 5 turns', async () => {
    await uploadPromptSession(api, ownerKey.key, s1(3), queue);
    expect(await turnsOf(sid)).toBe(3);
    await importZip(owner.api, repoA, z2);
    const after = await logShape(sid);
    expect(after.claudeLines).toBe(10);
    expect(after.artisynLines).toBe(10);
  });

  await test.step('4. Importing Z2 again (equal length) does not rewrite the log', async () => {
    const before = await logShape(sid);
    await importZip(owner.api, repoA, z2);
    expect(await logShape(sid)).toEqual(before);
    const summary = (await (await owner.api.get(`/api/v1/repositories/${repoA}/summary`)).json()) as { sessionCount: number };
    expect(summary.sessionCount).toBe(1);
  });

  await test.step('5. An author unknown to the server: placeholder user with their e-mail (mode A: the importer), the importer owns the repo', async () => {
    const ghostEmail = `ghost-${run}@arrakis.test`;
    const ghostSession = `r11-${run}-ghost`;
    await importZip(
      owner.api,
      repoA,
      buildExportZip({ sourceRepoUrl: repoUrl, sessions: [{ sessionId: ghostSession, prompt: `ghost ${run}`, repoUrl, userEmail: ghostEmail }] }),
    );
    const { rows } = await db.query<{ id: number }>('SELECT id FROM users WHERE email = $1', [ghostEmail]);
    expect(rows).toHaveLength(singleUser ? 0 : 1);
    const sessions = (await (await owner.api.get(`/api/v1/repositories/${repoA}/sessions`)).json()) as Array<{
      sessionId: string;
      userEmail?: string;
      userId: number | null;
    }>;
    const ghost = sessions.find((s) => s.sessionId === ghostSession);
    if (singleUser) expect(ghost).toMatchObject({ userEmail: owner.email, userId: owner.id });
    else expect(ghost).toMatchObject({ userEmail: ghostEmail, userId: rows[0].id });
    const repoOwner = await db.query<{ user_id: number }>('SELECT user_id FROM repositories WHERE id = $1', [repoA]);
    expect(repoOwner.rows[0].user_id).toBe(owner.id);
    expect((await listRepos(owner)).map((r) => r.id)).toContain(repoA);
  });

  const importTeamName = `Imported: ${repoUrl}`;

  await test.step('6. Bootstrap by OWNER (has the repository): the same repository A and team `Imported: <url>`, twice', async () => {
    const first = await bootstrapImport(owner.api, z1);
    const second = await bootstrapImport(owner.api, z1);
    expect(first.repoId).toBe(repoA);
    expect(second.repoId).toBe(repoA);
    expect(second.teamId).toBe(first.teamId);
    const team = (await teamsOf(owner)).find((t) => t.id === first.teamId);
    expect(team?.name).toBe(importTeamName);
    expect(await turnsOf(sid)).toBe(5);
  });

  const regularRepoId = await test.step('7. Bootstrap by REGULAR (no repository): a new personal repository, reused on repeat; team name gets « (2)»; OWNER’s S1 → 409 (mode A: reassigned to REGULAR)', async () => {
    expect((await listRepos(regular)).map((r) => r.repoUrl)).not.toContain(repoUrl);
    const regSession = `r11-${run}-reg`;
    const own = buildExportZip({
      sourceRepoUrl: repoUrl,
      sessions: [{ sessionId: regSession, prompt: `regular ${run}`, repoUrl, userEmail: regular.email }],
    });
    const first = await bootstrapImport(regular.api, own);
    const second = await bootstrapImport(regular.api, own);
    expect(first.repoId).not.toBe(repoA);
    expect(second.repoId).toBe(first.repoId);
    expect((await listRepos(regular)).filter((r) => r.repoUrl === repoUrl).map((r) => r.id)).toEqual([first.repoId]);
    expect(await sessionIdsOf(regular, first.repoId)).toEqual([regSession]);
    const team = (await teamsOf(regular)).find((t) => t.id === first.teamId);
    expect(team?.name).toBe(`${importTeamName} (2)`);
    expect(second.teamId).toBe(first.teamId);

    const before = await logShape(sid);
    if (singleUser) {
      const imported = await bootstrapImport(regular.api, z1);
      expect(imported.repoId).toBe(first.repoId);
      expect(await logUserIds(sid)).toEqual([regular.id]);
    } else {
      const res = await uploadZip(regular.api, '/api/v1/repositories/bootstrap-import/upload', z1);
      expect(res.status()).toBe(409);
      const body = (await res.json()) as ConflictBody;
      expect(body.conflicts).toEqual(
        expect.arrayContaining([
          { sessionId: sid, reason: 'foreign-session' },
          { sessionId: sid, reason: 'foreign-author' },
        ]),
      );
      expect(body.message).toContain(sid);
      expect(await logShape(sid)).toEqual(before);
      expect(await logUserIds(sid)).toEqual([owner.id]);
    }
    return first.repoId;
  });

  await test.step('8. REGULAR cannot confirm OWNER’s staged bootstrap upload nor read OWNER’s job → 404', async () => {
    const staged = await stageBootstrap(owner.api, z1);
    expect((await regular.api.post(`/api/v1/repositories/bootstrap-import/${staged.uploadToken}/confirm`, { data: {} })).status()).toBe(404);
    const { jobId } = await confirmBootstrap(owner.api, staged.uploadToken);
    expect((await regular.api.get(`/api/v1/repositories/bootstrap-import/${jobId}/status`)).status()).toBe(404);
    expect((await regular.api.get(`/api/v1/repositories/${repoA}/import/${jobId}/status`)).status()).toBe(404);
  });

  await test.step('9. Mode C: REGULAR imports a longer S1 of their own into their repository → 409 foreign-session, nothing changes', async () => {
    if (singleUser) return;
    const snapshot = async () =>
      (
        await db.query<{ id: number; parent_session_id: string | null; workflow_run_id: string | null }>(
          'SELECT id, parent_session_id, workflow_run_id FROM sessions WHERE session_id = $1',
          [sid],
        )
      ).rows;
    const sessionRow = await snapshot();
    const before = await logShape(sid);
    const archive = buildExportZip({
      sourceRepoUrl: repoUrl,
      sessions: [{ sessionId: sid, prompt: `merge me ${run}`, repoUrl, turns: 7, userEmail: regular.email }],
    });
    const res = await stageImport(regular.api, regularRepoId, archive);
    expect(res.status()).toBe(409);
    const body = (await res.json()) as ConflictBody;
    expect(body.conflicts).toEqual([{ sessionId: sid, reason: 'foreign-session' }]);
    expect(await logShape(sid)).toEqual(before);
    expect(await logUserIds(sid)).toEqual([owner.id]);
    expect(await snapshot()).toEqual(sessionRow);
    expect(await sessionIdsOf(regular, regularRepoId)).not.toContain(sid);
  });

  await test.step('10. Mode C: OWNER’s hook takes a session after REGULAR staged it → confirm 409, a second confirm 404 with the same message', async () => {
    if (singleUser) return;
    const race: PromptSession = { sessionId: `r11-${run}-race`, prompt: `race ${run}`, repoUrl };
    const staged = await stageImport(
      regular.api,
      regularRepoId,
      buildExportZip({ sourceRepoUrl: repoUrl, sessions: [{ ...race, userEmail: regular.email }] }),
    );
    expect(staged.status()).toBe(201);
    const { uploadToken } = (await staged.json()) as UploadSummary;
    await uploadPromptSession(api, ownerKey.key, race, queue);

    const confirmPath = `/api/v1/repositories/${regularRepoId}/import/${uploadToken}/confirm`;
    const first = await regular.api.post(confirmPath, { data: {} });
    expect(first.status()).toBe(409);
    const conflict = (await first.json()) as ConflictBody;
    expect(conflict.conflicts).toEqual([{ sessionId: race.sessionId, reason: 'foreign-session' }]);
    const again = await regular.api.post(confirmPath, { data: {} });
    expect(again.status()).toBe(404);
    expect(((await again.json()) as { message: string }).message).toBe(conflict.message);
    expect(await logUserIds(race.sessionId)).toEqual([owner.id]);
  });

  const sessionRowCount = async (sessionId: string) =>
    Number((await db.query<{ n: string }>('SELECT count(*) AS n FROM sessions WHERE session_id = $1', [sessionId])).rows[0].n);
  const userCount = async () => Number((await db.query<{ n: string }>('SELECT count(*) AS n FROM users')).rows[0].n);

  await test.step('11. Mode C: REGULAR imports a new session authored as OWNER → 409 foreign-author, nothing is created', async () => {
    if (singleUser) return;
    const spoof = `r11-${run}-spoof`;
    const usersBefore = await userCount();
    const res = await stageImport(
      regular.api,
      regularRepoId,
      buildExportZip({ sourceRepoUrl: repoUrl, sessions: [{ sessionId: spoof, prompt: `spoof ${run}`, repoUrl, userEmail: owner.email }] }),
    );
    expect(res.status()).toBe(409);
    expect(((await res.json()) as ConflictBody).conflicts).toEqual([{ sessionId: spoof, reason: 'foreign-author' }]);
    expect(await sessionRowCount(spoof)).toBe(0);
    expect(await userCount()).toBe(usersBefore);
  });

  await test.step('12. Mode C: REGULAR imports a new child session of OWNER’s S1 → 409 foreign-parent, no child row', async () => {
    if (singleUser) return;
    const child = `r11-${run}-child`;
    const res = await stageImport(
      regular.api,
      regularRepoId,
      buildExportZip({
        sourceRepoUrl: repoUrl,
        sessions: [{ sessionId: child, prompt: `child ${run}`, repoUrl, userEmail: regular.email, parentSessionId: sid }],
      }),
    );
    expect(res.status()).toBe(409);
    expect(((await res.json()) as ConflictBody).conflicts).toEqual([{ sessionId: child, reason: 'foreign-parent' }]);
    expect(await sessionRowCount(child)).toBe(0);
  });

  await test.step('13. Mode C: OWNER imports a longer S1 authored by an unknown e-mail → body overwritten, S1 stays OWNER’s, no placeholder', async () => {
    if (singleUser) return;
    const ghost2 = `r11-${run}-ghost2@arrakis.test`;
    const status = await importZip(
      owner.api,
      repoA,
      buildExportZip({ sourceRepoUrl: repoUrl, sessions: [{ sessionId: sid, prompt: `merge me ${run}`, repoUrl, turns: 7, userEmail: ghost2 }] }),
    );
    expect(status).toMatchObject({ status: 'done', processed: 1, total: 1 });
    expect((await logShape(sid)).claudeLines).toBe(14);
    expect(await logUserIds(sid)).toEqual([owner.id]);
    expect((await db.query('SELECT id FROM users WHERE email = $1', [ghost2])).rows).toHaveLength(0);
  });

  await test.step('14. Mode C: the author e-mail is OWNER’s in upper case with spaces → still 409 foreign-author', async () => {
    if (singleUser) return;
    const spoof = `r11-${run}-spoof-case`;
    const res = await stageImport(
      regular.api,
      regularRepoId,
      buildExportZip({
        sourceRepoUrl: repoUrl,
        sessions: [{ sessionId: spoof, prompt: `spoof case ${run}`, repoUrl, userEmail: `  ${owner.email.toUpperCase()} ` }],
      }),
    );
    expect(res.status()).toBe(409);
    expect(((await res.json()) as ConflictBody).conflicts).toEqual([{ sessionId: spoof, reason: 'foreign-author' }]);
    expect(await sessionRowCount(spoof)).toBe(0);
  });

  await test.step('15. An archive with the same session twice → 422 in every mode, nothing is created', async () => {
    const dup: PromptSession = { sessionId: `r11-${run}-dup`, prompt: `dup ${run}`, repoUrl };
    const res = await stageImport(
      regular.api,
      regularRepoId,
      buildExportZip({
        sourceRepoUrl: repoUrl,
        sessions: [
          { ...dup, userEmail: regular.email },
          { ...dup, userEmail: regular.email },
        ],
      }),
    );
    expect(res.status()).toBe(422);
    expect(((await res.json()) as { message: string }).message).toContain(dup.sessionId);
    expect(await sessionRowCount(dup.sessionId)).toBe(0);
  });

  await test.step('16. Importing an archive whose artisyn.jsonl carries snapshot lines (DD-14) stores the snapshot and binds the session', async () => {
    const snapSid = `r11-${run}-snap`;
    const snapSession: PromptSession = { sessionId: snapSid, prompt: `snap ${run}`, repoUrl };
    const bodies = promptSessionBodies(snapSession);
    const snapshotId = randomBytes(32).toString('hex');
    const artisynWithSnapshot =
      bodies.artisyn +
      ndjson([
        { type: 'harness-snapshot-ref', snapshotId },
        {
          type: 'harness-snapshot',
          snapshotId,
          schemaVersion: 1,
          perToolDetailSupported: true,
          skills: [],
          agents: [],
          mcpServers: [],
          systemContext: null,
        },
      ]);
    const at = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const end = new Date(at.getTime() + 60_000);
    const zip = buildZip([
      {
        name: 'meta.json',
        data: JSON.stringify({
          formatVersion: 1,
          createdAt: new Date().toISOString(),
          sourceHost: 'scenario-suite',
          sourceRepoUrl: repoUrl,
          sourceRepoContext: { type: 'personal' },
          sessionCount: 1,
          approxUncompressedBytes: bodies.claude.length + artisynWithSnapshot.length,
        }),
      },
      {
        name: `sessions/${snapSid}/session.json`,
        data: JSON.stringify({
          sessionId: snapSid,
          parentSessionId: null,
          workflowRunId: null,
          firstPrompt: snapSession.prompt,
          startTime: at.toISOString(),
          endTime: end.toISOString(),
          gitBranch: 'main',
          stats: null,
          logs: { claude: { userEmail: owner.email }, artisyn: { userEmail: owner.email } },
        }),
      },
      { name: `sessions/${snapSid}/claude.jsonl`, data: bodies.claude },
      { name: `sessions/${snapSid}/artisyn.jsonl`, data: artisynWithSnapshot },
    ]);

    const status = await importZip(owner.api, repoA, zip);
    expect(status).toMatchObject({ status: 'done', processed: 1, total: 1 });

    const snap = await db.query<{ snapshot_id: string }>(
      'SELECT snapshot_id FROM harness_snapshots WHERE user_id = $1 AND snapshot_id = $2',
      [owner.id, snapshotId],
    );
    expect(snap.rows, 'the importer owns a harness_snapshots row for this id').toHaveLength(1);
    const bound = await db.query<{ harness_snapshot_id: string | null }>(
      'SELECT harness_snapshot_id FROM sessions WHERE session_id = $1',
      [snapSid],
    );
    expect(bound.rows[0]?.harness_snapshot_id, 'the imported session is bound to it').toBe(snapshotId);
  });

  // ── OKF snapshot binding on import ────────────────────────────────────────────────────────
  const okfSid = `r11-${run}-okf`;
  const okfKb = `docs/kb-${run}`;
  const okfSpec = (bundleRoot: string): OkfSessionTreeSpec => ({
    sessionId: okfSid,
    repoUrl,
    prompt: `okf ${run}`,
    snapshot: { bundles: [{ root: bundleRoot, files: [`${bundleRoot}/a.md`, `${bundleRoot}/b.md`] }] },
    actions: [{ read: `${bundleRoot}/index.md` }, { read: `${bundleRoot}/a.md`, bytes: 1500 }],
  });
  /** A current-format archive of the OKF session: `okfSnapshotId` in session.json, OKF lines in artisyn.jsonl. */
  const okfZip = (spec: OkfSessionTreeSpec) => {
    const tree = okfSessionTree(spec);
    const [artisyn, claude] = tree.uploads.map((u) => u.body);
    const at = new Date(Date.now() - 24 * 60 * 60 * 1000);
    return {
      okfSnapshotId: tree.okfSnapshotId!,
      zip: buildZip([
        {
          name: 'meta.json',
          data: JSON.stringify({
            formatVersion: 1,
            createdAt: new Date().toISOString(),
            sourceHost: 'scenario-suite',
            sourceRepoUrl: repoUrl,
            sourceRepoContext: { type: 'personal' },
            sessionCount: 1,
            approxUncompressedBytes: artisyn.length + claude.length,
          }),
        },
        {
          name: `sessions/${okfSid}/session.json`,
          data: JSON.stringify({
            sessionId: okfSid,
            parentSessionId: null,
            workflowRunId: null,
            firstPrompt: spec.prompt,
            startTime: at.toISOString(),
            endTime: new Date(at.getTime() + 120_000).toISOString(),
            gitBranch: 'main',
            okfSnapshotId: tree.okfSnapshotId,
            stats: null,
            logs: { claude: { userEmail: owner.email }, artisyn: { userEmail: owner.email } },
          }),
        },
        { name: `sessions/${okfSid}/claude.jsonl`, data: claude },
        { name: `sessions/${okfSid}/artisyn.jsonl`, data: artisyn },
      ]),
    };
  };
  const okfBinding = async () =>
    (await db.query<{ okf_snapshot_id: string | null }>('SELECT okf_snapshot_id FROM sessions WHERE session_id = $1', [okfSid])).rows[0]
      ?.okf_snapshot_id;
  const okfStored = async (id: string) =>
    (await db.query('SELECT 1 FROM okf_snapshots WHERE user_id = $1 AND snapshot_id = $2', [owner.id, id])).rows.length;

  await test.step('17. DD-42: an archive from before the OKF tab (no okfSnapshotId, no OKF lines) imports; the session stays unbound', async () => {
    const status = await importZip(
      owner.api,
      repoA,
      buildExportZip({ sourceRepoUrl: repoUrl, sessions: [{ sessionId: okfSid, prompt: `okf ${run}`, repoUrl, userEmail: owner.email }] }),
    );
    expect(status).toMatchObject({ status: 'done', processed: 1, total: 1 });
    expect(await sessionIdsOf(owner, repoA)).toContain(okfSid);
    expect(await okfBinding()).toBeNull();
  });

  const first = okfZip(okfSpec(okfKb));

  await test.step('18. DD-21: an archive of the same session with OKF lines stores the snapshot for the importer and binds it; recompute fills its OKF rows', async () => {
    const status = await importZip(owner.api, repoA, first.zip);
    expect(status).toMatchObject({ status: 'done', processed: 1, total: 1 });
    expect(await okfStored(first.okfSnapshotId), 'the importer owns an okf_snapshots row for this id').toBe(1);
    expect(await okfBinding()).toBe(first.okfSnapshotId);
    expect((await owner.api.post(`/api/v1/repositories/${repoA}/recompute-all-sessions`)).status()).toBe(201);
    const rows = await db.query<{ path_key: string }>(
      `SELECT a.path_key FROM session_okf_access a JOIN sessions s ON s.id = a.session_id WHERE s.session_id = $1 ORDER BY a.path_key`,
      [okfSid],
    );
    expect(rows.rows.map((r) => r.path_key)).toEqual([`${okfKb}/a.md`, `${okfKb}/index.md`]);
  });

  await test.step('19. DD-21: a third archive with a different snapshot never rebinds the session', async () => {
    const other = okfZip(okfSpec(`${okfKb}-other`));
    expect(other.okfSnapshotId).not.toBe(first.okfSnapshotId);
    await importZip(owner.api, repoA, other.zip);
    expect(await okfBinding()).toBe(first.okfSnapshotId);
  });

  await test.step('19b. DD-19/DD-23: zip import re-extracts the stats of a root and its sub-agent from the imported bodies and leaves body_sha256 NULL, so the next hook upload is processed', async () => {
    const root = (turns: number): PromptSession => ({ sessionId: `r11-${run}-xroot`, prompt: `extract ${run}`, repoUrl, turns });
    const agent = (turns: number) => ({ sessionId: `r11-${run}-xagent`, prompt: `extract agent ${run}`, repoUrl, turns, userEmail: owner.email, parentSessionId: root(1).sessionId });
    const archive = (rootTurns: number, agentTurns: number) =>
      buildExportZip({ sourceRepoUrl: repoUrl, sessions: [{ ...root(rootTurns), userEmail: owner.email }, agent(agentTurns)] });
    /** Tokens of the session's `session_stats` row and the hash / receive time of its claude log. */
    const extracted = async (sessionId: string) => {
      const { rows } = await db.query<{ input_tokens: string; output_tokens: string; body_sha256: string | null; body_received_at: Date | null; parent_session_id: string | null }>(
        `SELECT st.input_tokens, st.output_tokens, l.body_sha256, l.body_received_at, s.parent_session_id
           FROM sessions s
           JOIN logs l ON l.session_id = s.id AND l.log_type = 'claude'
           LEFT JOIN session_stats st ON st.session_id = s.id
          WHERE s.session_id = $1`,
        [sessionId],
      );
      expect(rows, sessionId).toHaveLength(1);
      const r = rows[0];
      return { input: Number(r.input_tokens), output: Number(r.output_tokens), sha: r.body_sha256, receivedAt: r.body_received_at, parent: r.parent_session_id };
    };

    // The hook uploads the 1-turn root first: its claude log carries a body hash.
    await uploadPromptSession(api, ownerKey.key, root(1), queue);
    expect((await extracted(root(1).sessionId)).sha).toMatch(/^[0-9a-f]{64}$/);

    // Import: the 3-turn root and a 1-turn sub-agent, then a longer archive with a 2-turn sub-agent.
    expect(await importZip(owner.api, repoA, archive(3, 1))).toMatchObject({ status: 'done', processed: 2, total: 2 });
    expect(await extracted(root(1).sessionId)).toMatchObject({ input: 30, output: 15, sha: null, parent: null });
    expect(await extracted(agent(1).sessionId)).toMatchObject({ input: 10, output: 5, sha: null, parent: root(1).sessionId });
    await importZip(owner.api, repoA, archive(3, 2));
    const agentAfter = await extracted(agent(1).sessionId);
    expect(agentAfter, 'the longer sub-agent body was re-extracted').toMatchObject({ input: 20, output: 10, sha: null });
    expect(agentAfter.receivedAt, 'import stamps body_received_at').not.toBeNull();

    // The same 3-turn body from the hook: the stored hash is NULL, so it is processed (not skipped) and hashed.
    await uploadPromptSession(api, ownerKey.key, root(3), queue);
    const rootAfter = await extracted(root(1).sessionId);
    expect(rootAfter.sha).toMatch(/^[0-9a-f]{64}$/);
    expect(rootAfter).toMatchObject({ input: 30, output: 15 });
  });

  await test.step('19c. a transcript of several blocks: import, export, the same export from the old column, a longer archive over it; a malformed line fails the import', async () => {
    const big: PromptSession = { sessionId: `r11-${run}-big`, prompt: `big ${run}`, repoUrl, turns: 3 };
    const claudeEntry = `sessions/${big.sessionId}/claude.jsonl`;
    const small = buildExportZip({ sourceRepoUrl: repoUrl, sessions: [{ ...big, userEmail: owner.email }] });
    const archive = (claude: string) =>
      buildZip([...readZip(small)].map(([name, data]) => ({ name, data: name === claudeEntry ? claude : data })));
    const claudeOf = async () => {
      const { zip } = await exportRepo(owner.api, repoA, { scope: 'sessionIds', sessionIds: [big.sessionId] });
      const text = readZip(zip).get(claudeEntry)?.toString('utf8') ?? '';
      expect(text.endsWith('\n'), 'no final line break').toBe(false);
      return text;
    };
    const parse = (text: string) => text.split('\n').map((line) => JSON.parse(line) as object);
    const blocks = async () => {
      const { rows } = await db.query<{ n: string; old: boolean }>(
        `SELECT (SELECT count(*) FROM log_blocks b WHERE b.log_id = l.id) AS n, l.body IS NOT NULL AS old
           FROM logs l JOIN sessions s ON s.id = l.session_id WHERE s.session_id = $1 AND l.log_type = 'claude'`,
        [big.sessionId],
      );
      return { n: Number(rows[0].n), old: rows[0].old };
    };

    // Three lines of 3 MB: no two of them fit one block of 4 MB.
    const filler = ['a', 'ы', '€'].map((char, i) => ({ type: 'system', subtype: 'filler', n: i, text: char.repeat(3 * 1024 * 1024) }));
    const lines = [...parse(readZip(small).get(claudeEntry)!.toString('utf8').trimEnd()), ...filler];
    await importZip(owner.api, repoA, archive(ndjson(lines)));
    expect(await storedBody(db, big.sessionId, 'claude')).toEqual(lines);
    expect(await blocks()).toEqual({ n: 3, old: false });
    const { rows: stats } = await db.query<{ input_tokens: string }>(
      'SELECT st.input_tokens FROM session_stats st JOIN sessions s ON s.id = st.session_id WHERE s.session_id = $1',
      [big.sessionId],
    );
    expect(Number(stats[0]?.input_tokens)).toBe(30);

    const exported = await claudeOf();
    expect(parse(exported)).toEqual(lines);
    await storeOldBody(db, big.sessionId, 'claude', lines);
    expect(await blocks()).toEqual({ n: 0, old: true });
    expect((await claudeOf()) === exported, 'the archive does not depend on where the body is').toBe(true);

    const longer = [...lines, { type: 'system', subtype: 'filler', n: 3, text: 'end' }];
    await importZip(owner.api, repoA, archive(ndjson(longer)));
    expect(await storedBody(db, big.sessionId, 'claude')).toEqual(longer);
    expect(await blocks()).toEqual({ n: 3, old: false });

    const staged = await stageImport(owner.api, repoA, archive(`${ndjson(longer)}{"torn\n{}\n`));
    const { uploadToken } = (await staged.json()) as UploadSummary;
    const confirm = await owner.api.post(`/api/v1/repositories/${repoA}/import/${uploadToken}/confirm`, { data: {} });
    const { jobId } = (await confirm.json()) as { jobId: string };
    const failed = await waitForJob(owner.api, `/api/v1/repositories/${repoA}/import/${jobId}/status`);
    expect(failed.status).toBe('error');
    expect(failed.errorMessage).toContain(`Malformed NDJSON: invalid JSON line ${longer.length + 1} of `);
    expect(await storedBody(db, big.sessionId, 'claude')).toEqual(longer);
  });

  await test.step('19d. an archive whose session.json ends at a later SessionStart (an older server): the imported session ends at its last answer', async () => {
    const at = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
    const reopened = new Date(at.getTime() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const session: PromptSession = { sessionId: `r11-${run}-reopened`, prompt: `reopened ${run}`, repoUrl, at };
    const dir = `sessions/${session.sessionId}`;
    const entries = readZip(buildExportZip({ sourceRepoUrl: repoUrl, sessions: [{ ...session, userEmail: owner.email }] }));
    const sessionJson = JSON.parse(entries.get(`${dir}/session.json`)!.toString('utf8')) as Record<string, unknown>;
    entries.set(`${dir}/session.json`, Buffer.from(JSON.stringify({ ...sessionJson, endTime: reopened })));
    // Only the prompt and the reopening: the answer, one minute after the prompt, is in the transcript alone.
    const [promptStart] = entries.get(`${dir}/artisyn.jsonl`)!.toString('utf8').split('\n');
    const sessionStart = { type: 'artisyn', hook_event_name: 'SessionStart', timestamp: reopened, session_id: session.sessionId };
    entries.set(`${dir}/artisyn.jsonl`, Buffer.from(`${promptStart}\n${JSON.stringify(sessionStart)}\n`));

    const zip = buildZip([...entries].map(([name, data]) => ({ name, data })));
    expect(await importZip(owner.api, repoA, zip)).toMatchObject({ status: 'done', processed: 1, total: 1 });
    const sessions = (await (await owner.api.get(`/api/v1/repositories/${repoA}/sessions`)).json()) as Array<{
      sessionId: string;
      startTime: string;
      endTime: string;
    }>;
    expect(sessions.find((s) => s.sessionId === session.sessionId)).toMatchObject({
      startTime: at.toISOString(),
      endTime: new Date(at.getTime() + 60_000).toISOString(),
    });
  });

  await test.step('20. a broken staging dir logs one cleanup-sweep ERROR, not one per sweep; recovery logs one INFO and export works again', async () => {
    // The stand ticks the cleanup every 2 s (FAST_TICK_ENV) and is one process, so 7 s is ≥ 3
    // failed sweeps of one worker. A regular file at the dir path breaks mkdirSync on every OS.
    const admin = await users.user('admin', { label: 'r11-admin' });
    const stagingDir = path.join(stand.runDir, 'export-import');
    const backupDir = `${stagingDir}.bak`;
    const sweepErrors = async (since: number) => {
      const res = await admin.api.get('/api/v1/admin/error-logs');
      expect(res.status(), 'admin error logs').toBe(200);
      const { entries } = (await res.json()) as { entries: Array<{ timestamp: string; message: string }> };
      return entries.filter(
        (e) => Date.parse(e.timestamp) >= since && e.message.includes('Export/import job cleanup sweep failed'),
      ).length;
    };
    // On Windows renaming a dir fails with EPERM/EBUSY while anything (the virus scanner reading
    // the export zips written seconds ago) holds a file inside it open: retry for a few seconds.
    // Whatever is at `to` goes first: the file below, or the empty dir a sweep has just made there.
    const renameDir = async (from: string, to: string) => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          fs.rmSync(to, { recursive: true, force: true });
          fs.renameSync(from, to);
          return;
        } catch (err) {
          const code = err instanceof Error && 'code' in err ? err.code : undefined;
          if ((code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') || attempt >= 50) throw err;
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      }
    };
    // A sweep between the rename and the write makes the dir again, and the write fails with
    // EISDIR: remove that empty dir and write again.
    const putFile = () => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          fs.writeFileSync(stagingDir, 'not a directory');
          return;
        } catch (err) {
          if (attempt >= 5 || !fs.statSync(stagingDir, { throwIfNoEntry: false })?.isDirectory()) throw err;
          fs.rmdirSync(stagingDir);
        }
      }
    };
    await renameDir(stagingDir, backupDir);
    const t0 = Date.now();
    try {
      putFile();
      await expect
        .poll(() => sweepErrors(t0), { message: 'the first failed sweep logs an ERROR', timeout: 10_000 })
        .toBe(1);
      // Negative window: one sweep interval (EXPORT_IMPORT_CLEANUP_INTERVAL_MS = 2000 ms on the
      // stand) plus a 1 s margin, so at least one more identical failure happens inside it.
      await new Promise((resolve) => setTimeout(resolve, 2000 + 1000));
      expect(await sweepErrors(t0), 'one ERROR for repeated identical sweep failures').toBe(1);
    } finally {
      await renameDir(backupDir, stagingDir);
    }
    await exportRepo(owner.api, repoA);
    const logsDir = path.join(stand.runDir, 'logs');
    const recovered = () =>
      fs
        .readdirSync(logsDir)
        .filter((name) => /^app-.*\.log$/.test(name))
        .some((name) => fs.readFileSync(path.join(logsDir, name), 'utf8').includes('Export/import job cleanup sweep recovered after'));
    await expect.poll(recovered, { message: 'a recovered INFO in the server log', timeout: 10_000 }).toBe(true);
    expect(await sweepErrors(t0), 'no new ERROR after the dir is restored').toBe(1);
  });
});
