/**
 * The fixed workload of the final profiling run of 2026-12-29-profiling-findings-fix (chunk 12), used
 * by profiling-run.mjs as its stand `workload`:
 *
 *   node client/node_modules/esbuild/bin/esbuild \
 *     docs/tasks/todo/2026-12-29-profiling-findings-fix/research/profiling-workload.ts \
 *     --bundle --platform=node --format=esm --packages=external --outfile=tmp/profiling-workload.mjs \
 *     '--define:__dirname="tests/scenarios/helpers"'
 *
 * `prepare` runs with the profiling mode off: two users, three teams (both access modes),
 * repositories, configuration and budgets. `run` runs with it on, and has only operations that
 * findings.md names: every kind of upload (the set of compare-derived.ts), a re-extraction and a
 * rebuild of every tree, idle OTEL roots, the API calls, a login and a page load of Home.
 */
import { chromium } from '@playwright/test';
import pg from 'pg';
import { consentSettingValue } from '../../../../../tests/scenarios/helpers/notice-hash';
import { transcriptBodies } from '../../../../../tests/scenarios/fixtures/otel/otel-lines';
import { defaultGoldenBase } from '../../../../../tests/scenarios/helpers/golden';
import { buildSteps, HOUR, log, ndjson, REPO, RUN, sleep, type Step, type Who } from './compare-derived';

interface Stand {
  url: string;
  schema: string;
  databaseUrl: string;
}
type Json = Record<string, unknown>;

const PASSWORD = 'Workload-1-password';
const SNAPSHOT_ID = 'a'.repeat(64);
/** No longer than the idle OTEL step needs for more than two runs: it runs every 6 s on a stand. */
const IDLE_ROOT_MS = 30_000;

export class Workload {
  private readonly db: pg.Pool;
  private readonly cookies = {} as Record<Who, string>;
  private readonly keys = {} as Record<Who, string>;
  private readonly teams: number[] = [];
  private readonly steps: Step[] = buildSteps();

  constructor(private readonly stand: Stand) {
    this.db = new pg.Pool({ connectionString: stand.databaseUrl, options: `-c search_path=${stand.schema}` });
  }

  async close(): Promise<void> {
    await this.db.end();
  }

  // ---------- requests ----------

  private async request(method: string, url: string, headers: Record<string, string>, body?: string): Promise<Response> {
    const res = await fetch(`${this.stand.url}${url}`, { method, headers, body });
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${(await res.text()).slice(0, 400)}`);
    return res;
  }

  private async api(who: Who, method: string, url: string, body?: object): Promise<Json> {
    const res = await this.request(method, url, { 'Content-Type': 'application/json', cookie: this.cookies[who] }, body && JSON.stringify(body));
    const text = await res.text();
    return (text === '' ? {} : JSON.parse(text)) as Json;
  }

  private async send(step: Extract<Step, { kind: 'upload' | 'append' | 'realtime' }>): Promise<void> {
    if (step.kind === 'realtime') {
      await this.request('POST', '/api/v2/otel-realtime', { 'Content-Type': 'application/json', 'X-API-Key': this.keys[step.who] }, JSON.stringify(step.body));
      return;
    }
    const url = `/api/v2/logs${step.kind === 'append' ? '/append' : ''}?${new URLSearchParams(step.params)}`;
    await this.request('POST', url, { 'Content-Type': 'application/x-ndjson', 'X-API-Key': this.keys[step.who] }, step.body);
  }

  private async login(who: Who): Promise<void> {
    const res = await this.request('POST', '/api/v1/auth/login', { 'Content-Type': 'application/json' }, JSON.stringify({ email: this.email(who), password: PASSWORD }));
    this.cookies[who] = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  }

  private email(who: Who): string {
    return `${who}-${RUN}@example.com`;
  }

  // ---------- the database ----------

  private async rows(sql: string, params: unknown[] = []): Promise<Json[]> {
    return (await this.db.query(sql, params)).rows as Json[];
  }

  private async repoId(who: Who, repoUrl: string): Promise<number> {
    const [row] = await this.rows('SELECT r.id FROM repositories r JOIN users u ON u.id = r.user_id WHERE u.email = $1 AND r.repo_url = $2', [this.email(who), repoUrl]);
    if (!row) throw new Error(`no repository ${repoUrl} of ${who}`);
    return Number(row.id);
  }

  /** Waits until no queue has work left. */
  private async settle(what: string): Promise<void> {
    const deadline = Date.now() + 300_000;
    for (;;) {
      const failed = await this.rows("SELECT session_id, log_type, error_message FROM upload_queue WHERE status = 'failed'");
      if (failed.length > 0) throw new Error(`upload failed: ${JSON.stringify(failed[0])}`);
      const [work] = await this.rows(`SELECT (SELECT count(*) FROM upload_queue) + (SELECT count(*) FROM session_reextract_queue) + (SELECT count(*) FROM otel_reclass_queue)
        + (SELECT count(*) FROM team_repo_recompute_queue) + (SELECT count(*) FROM team_session_rules_queue) + (SELECT count(*) FROM logs_otel WHERE otel_projection_version IS NULL)
        + (SELECT count(*) FROM secret_scan_state WHERE pending) + (SELECT count(*) FROM log_blocks WHERE gz IS NULL)
        + (SELECT count(*) FROM sessions WHERE tool_usage_version IS NULL AND NOT deleted AND parent_session_id IS NULL) AS n`);
      if (Number(work.n) === 0) return;
      if (Date.now() > deadline) throw new Error(`timeout: ${what}: ${work.n} items left`);
      await sleep(500);
    }
  }

  // ---------- the profiling mode is off ----------

  async prepare(): Promise<void> {
    for (const who of ['owner', 'member'] as const) {
      await this.request('POST', '/api/v1/auth/signup', { 'Content-Type': 'application/json' }, JSON.stringify({ email: this.email(who), password: PASSWORD, passwordConfirm: PASSWORD }));
      await this.login(who);
      await this.api(who, 'PUT', '/api/v1/user-settings/dataCollectionNotice', { value: consentSettingValue() });
      this.keys[who] = String((await this.api(who, 'POST', '/api/v1/api-keys', { name: 'workload' })).key);
    }
    for (const accessMode of ['restricted', 'transparent', 'restricted'] as const) {
      const id = Number((await this.api('owner', 'POST', '/api/v1/teams', { name: `Workload ${this.teams.length} ${accessMode}` })).id);
      if (accessMode === 'transparent') await this.api('owner', 'PATCH', `/api/v1/teams/${id}`, { accessMode });
      const invitation = await this.api('owner', 'POST', `/api/v1/teams/${id}/invitations`, { email: this.email('member') });
      await this.api('member', 'PATCH', `/api/v1/invitations/${invitation.id}`, { action: 'accept', acknowledgedAccessMode: accessMode });
      this.teams.push(id);
    }

    // A session per user and repository, so that every repository exists before the configuration.
    const at = new Date(defaultGoldenBase().getTime() - 48 * HOUR);
    for (const who of ['owner', 'member'] as const) {
      for (const [name, repo] of Object.entries(REPO)) {
        const sessionId = `${RUN}-seed-${who}-${name}`;
        const body = ndjson([
          { event: 'prompt_start', timestamp: at.toISOString(), session_id: sessionId, prompt: 'Seed', git: { repo, branch: 'main' } },
          { event: 'prompt_stop', timestamp: new Date(at.getTime() + HOUR).toISOString(), session_id: sessionId },
        ]);
        await this.send({ kind: 'upload', who, params: { sessionId, type: 'artisyn' }, body });
      }
    }
    await this.settle('the seed sessions');

    const [restricted, ...others] = this.teams;
    for (const repoUrl of [REPO.gold, REPO.kb, REPO.tools, REPO.tree, REPO.otel]) await this.api('owner', 'POST', `/api/v1/teams/${restricted}/repositories`, { repoUrl });
    for (const team of others) for (const repoUrl of [REPO.gold, REPO.kb]) await this.api('owner', 'POST', `/api/v1/teams/${team}/repositories`, { repoUrl });
    const config = { fileCategories: [{ name: 'kb', patterns: ['docs/kb/.*'] }, { name: 'source', patterns: ['src/.*'] }], highCacheCreationThreshold: 5000 };
    const toolConfig = { paused: false, tools: ['rg', 'jq'].map((name) => ({ name, enabled: true, capture: 'full' })) };
    for (const url of [REPO.gold, REPO.kb]) {
      const id = await this.repoId('owner', url);
      await this.api('owner', 'PUT', `/api/v1/repositories/${id}/settings/user`, { config });
      await this.api('owner', 'PUT', `/api/v1/repositories/${id}/settings/team?teamId=${restricted}`, { config: { ...config, highCacheCreationThreshold: 1000 } });
    }
    // Only the team has a configuration here: a personal one hides it from post-turn-analysis/config.
    await this.api('owner', 'PUT', `/api/v1/repositories/${await this.repoId('owner', REPO.tree)}/settings/team?teamId=${restricted}`, { config });
    await this.api('owner', 'PUT', `/api/v1/repositories/${await this.repoId('owner', REPO.tools)}/tool-monitoring/config`, toolConfig);
    await this.api('owner', 'POST', `/api/v1/repositories/${await this.repoId('owner', REPO.big)}/secret-patterns`, {
      name: 'Workload key', regex: 'WORKLOAD-[A-Z0-9]{10}', severity: 'high', examplesMatch: ['key WORKLOAD-7QX2M9KD4P end'], examplesNoMatch: ['WORKLOAD-12'],
    });

    // Budgets with equal scopes: two periods for a user, for a team, and for a repository of a team.
    const budget = (period: string) => ({ period, amountUsd: 0.01, thresholds: [75, 90, 100], timeZone: 'UTC' });
    const kb = await this.repoId('owner', REPO.kb);
    for (const period of ['week', 'month']) {
      for (const url of [`/api/v1/repositories/${kb}/budgets`, `/api/v1/repositories/${kb}/budgets?teamId=${restricted}`, `/api/v1/teams/${restricted}/budgets`]) await this.api('owner', 'POST', url, budget(period));
    }
    await this.settle('the configuration');
  }

  // ---------- the profiling mode is on ----------

  async run(): Promise<void> {
    await this.uploads();
    await this.redo();
    await this.reads();
    await this.homePage();
    log(`idle OTEL roots for ${IDLE_ROOT_MS / 1000} s`);
    await sleep(IDLE_ROOT_MS);
  }

  private async uploads(): Promise<void> {
    // Not one after another: several trees wait at the same time, so a job claims more than one.
    for (const [index, step] of this.steps.entries()) {
      if (step.kind === 'settle') await this.settle('the background jobs');
      if (step.kind === 'append') await this.settle('the start of the transcript');
      // Only events that come after the transcript of their session stay provisional.
      if (step.kind === 'realtime' && this.steps[index - 1].kind !== 'realtime') await this.settle('the transcript of the root');
      if (step.kind === 'upload' || step.kind === 'append' || step.kind === 'realtime') await this.send(step);
    }
    await this.settle('the uploads');
    log('uploads done');

    // Several chunks of two roots at once: the projection takes them in one tick.
    const chunks = [1, 2].map((n) => {
      const step = this.steps.find((s) => s.kind === 'upload' && s.params.type === 'claude-otel' && s.params.sessionId === `${RUN}-otel-${n}`);
      if (step?.kind !== 'upload') throw new Error(`no chunk of root ${n}`);
      return { step, tag: `${RUN}o${n}` };
    });
    await Promise.all([1, 2, 3].flatMap((k) => chunks.map(({ step, tag }) => this.send({ ...step, body: step.body.replaceAll(tag, `${tag}more${k}`) }))));
    await this.settle('the OTEL chunks');

    // An `artisyn` log that comes again after the transcripts of its tree, with a snapshot of the harness, a
    // code inventory and another start of the session in a second repository.
    for (const who of ['owner', 'member'] as const) {
      const first = this.steps.find((step) => step.kind === 'upload' && step.params.sessionId === `${RUN}-kb-${who}` && step.params.type === 'artisyn');
      if (first?.kind !== 'upload') throw new Error('no artisyn upload of the knowledge-base tree');
      const at = new Date(defaultGoldenBase().getTime() + 60 * HOUR).toISOString();
      const skill = { name: 'deploy', kind: 'skill', source: 'project', description: 'Deploys', body: '', path: '.claude/skills/deploy/SKILL.md', bytes: 10, contentHash: 'b'.repeat(64) };
      const extra = ndjson([
        { event: 'prompt_start', timestamp: at, session_id: first.params.sessionId, prompt: 'Go on', git: { repo: REPO.effort, branch: 'main', root: '/work/kb' } },
        { type: 'harness-snapshot', snapshotId: SNAPSHOT_ID, schemaVersion: 1, perToolDetailSupported: true, skills: [skill], agents: [], mcpServers: [], systemContext: null },
        { type: 'harness-snapshot-ref', snapshotId: SNAPSHOT_ID },
        { type: 'code-inventory', capturedAt: at, trackedFiles: 10, trackedLines: 100, trackedBinaryFiles: 0, projectRoot: '/work/kb', branch: 'main', commitSha: 'c'.repeat(40) },
      ]);
      await this.send({ ...first, body: `${first.body.trimEnd()}\n${extra}` });
    }
    await this.settle('the second artisyn uploads');
    log('second artisyn uploads done');
  }

  /** Every tree is extracted again and its tool usage rebuilt; then two roots become idle, one gets its request ids late. */
  private async redo(): Promise<void> {
    await this.db.query('UPDATE sessions SET tool_usage_version = NULL');
    await this.db.query('INSERT INTO session_reextract_queue (session_pk) SELECT id FROM sessions WHERE parent_session_id IS NULL ON CONFLICT DO NOTHING');
    await this.settle('the re-extraction');
    // As after a new secret pattern: every transcript is scanned from its first line.
    await this.db.query('UPDATE secret_scan_state SET pending = true, lease_until = NULL, config_key = NULL, lines_scanned = 0');
    await this.settle('the secret scan');

    // The re-extraction settles every root, so new events come after it.
    for (const n of [3, 4]) {
      const sent = this.steps.find((step) => step.kind === 'realtime' && (step.body as Json).sessionId === `${RUN}-otel-${n}`);
      if (sent?.kind !== 'realtime') throw new Error(`no events of root ${n}`);
      const body = JSON.parse(JSON.stringify(sent.body).replaceAll(`${RUN}o${n}`, `${RUN}late${n}`)) as Json;
      await this.send({ kind: 'realtime', who: 'owner', body: { ...body, batchSeq: 9 } });
    }
    await this.settle('the events after the re-extraction');
    await this.db.query("UPDATE otel_session_state SET rt_last_at = rt_last_at - interval '1 hour', chunk_last_at = chunk_last_at - interval '1 hour'");
    const at = new Date(defaultGoldenBase().getTime() + (11 * 24 + 9) * HOUR);
    const late = transcriptBodies({ sessionId: `${RUN}-otel-4`, prompt: 'otel 4', repoUrls: [REPO.otel], branch: 'main', at, requestIds: [`${RUN}late4-req-1`, `${RUN}late4-req-2`] });
    await this.send({ kind: 'upload', who: 'owner', params: { sessionId: `${RUN}-otel-4`, type: 'claude' }, body: late.claude });
    await this.settle('the late request ids');
    const [idle] = await this.rows("SELECT count(*) AS n FROM otel_session_state WHERE has_provisional AND GREATEST(rt_last_at, chunk_last_at) < now() - interval '30 minutes'");
    if (Number(idle.n) === 0) throw new Error(`no idle OTEL root is left: ${JSON.stringify(await this.rows('SELECT s.session_id, st.has_provisional, st.rt_last_at, st.chunk_last_at, now() AS now, (SELECT count(*) FROM session_request_ids r WHERE r.session_id = s.id) AS ids FROM otel_session_state st JOIN sessions s ON s.id = st.session_id'))}`);
    log(`every tree extracted again, ${idle.n} idle OTEL roots`);
  }

  private async reads(): Promise<void> {
    const [restricted] = this.teams;
    const id = Object.fromEntries(await Promise.all(Object.entries(REPO).map(async ([name, url]) => [name, await this.repoId('owner', url)] as const)));
    // Key files of this repository and of the folders of two others. Only a repository without a remote is matched by its folder.
    await this.db.query("INSERT INTO repositories (repo_url, user_id) SELECT v.url, u.id FROM users u CROSS JOIN (VALUES ('dev@host.test/home/dev/side'), ('dev@host.test/home/dev/far')) AS v(url) WHERE u.email = $1", [this.email('owner')]);
    await this.db.query(
      `INSERT INTO secret_findings (log_id, session_id, user_id, occurrence_key, rule_id, category, severity, source, line, occurred_at, location, file_path, mask, context)
       SELECT l.id, l.session_id, l.user_id, repeat(v.k, 64), 'key-file', 'key-file', 'high', 'attachment', 0, now(), 'A', v.path, '*.pem', v.context::jsonb
         FROM logs l JOIN sessions s ON s.id = l.session_id
         CROSS JOIN (VALUES ('a', 'main.pem', NULL), ('b', 'side.pem', '{"repoDir":"side"}'), ('c', 'far.pem', '{"repoDir":"far"}')) AS v(k, path, context)
        WHERE s.session_id = $1 AND l.log_type = 'claude'`,
      [`${RUN}-kb-owner`],
    );
    const day = (n: number) => new Date(defaultGoldenBase().getTime() + n * 24 * HOUR).toISOString().slice(0, 10);
    const range = `from=${day(0)}&to=${day(13)}&tz=UTC`;
    const dates = `startDate=${day(0)}&endDate=${day(13)}`;
    const repo = `/api/v1/repositories/${id.kb}`;
    for (const who of ['owner', 'member'] as const) {
      await this.api(who, 'GET', '/api/v1/otel/live/status');
      await this.api(who, 'GET', '/api/v1/otel/live?tz=UTC');
    }
    for (const team of ['', `&teamId=${restricted}`]) {
      await this.api('owner', 'GET', `/api/v1/repositories/${id.otel}/otel/facts?${range}${team}`);
      await this.api('owner', 'GET', `${repo}/reports/executive-summary?${dates}${team}`);
      await this.api('owner', 'GET', `${repo}/secrets/key-files?${team.slice(1)}`);
      await this.api('owner', 'GET', `${repo}/sessions/export-scope?from=${day(0)}&to=${day(13)}${team}`);
      await this.api('owner', 'GET', `${repo}/settings?${team.slice(1)}`);
      await this.api('owner', 'GET', `${repo}/spend?period=month&offset=0&tz=UTC${team}`);
      await this.api('owner', 'GET', `${repo}/tool-monitoring/config?${team.slice(1)}`);
      await this.api('owner', 'GET', `/api/v1/repositories/${id.tools}/tool-monitoring/summary?${dates}&${range}${team}`);
    }
    await this.api('owner', 'GET', `/api/v1/teams/${restricted}/members`);
    await this.api('owner', 'GET', `/api/v1/teams/${restricted}/otel/facts?${range}`);
    await this.request('GET', `/api/v2/post-turn-analysis/config?repoUrl=${encodeURIComponent(REPO.tree)}&sessionId=${RUN}-tree`, { 'X-API-Key': this.keys.owner });
    await this.login('owner');
    log('API calls done');
  }

  private async homePage(): Promise<void> {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext();
      await context.addCookies(this.cookies.owner.split('; ').map((cookie) => {
        const cut = cookie.indexOf('=');
        return { name: cookie.slice(0, cut), value: cookie.slice(cut + 1), url: this.stand.url };
      }));
      const page = await context.newPage();
      // Home mounts after the left menu has its lists, as in step 5 of s-prof-01.
      const answered = (list: RegExp) => page.waitForResponse((res) => list.test(new URL(res.url()).pathname));
      const lists = Promise.all([/\/v1\/repositories$/, /\/v1\/teams$/].map(answered));
      await page.route(/\/workspace-lazy-group[^/]*\.js$/, async (route) => {
        await lists;
        // The menu asks for the repositories of the teams after that.
        await sleep(1000);
        await route.continue();
      });
      await page.goto(`${this.stand.url}/#/main`);
      await page.getByTestId(`home-repo-${await this.repoId('owner', REPO.kb)}`).waitFor();
      // The page sends the summary of its load after it became quiet.
      await sleep(12_000);
    } finally {
      await browser.close();
    }
    log('Home loaded');
  }
}
