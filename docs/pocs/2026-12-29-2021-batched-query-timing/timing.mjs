// Times the batched queries of the plan against the per-item queries they replace, on a real
// Log Hub database reached over ssh + docker exec. See README.md.
// Reads run in BEGIN READ ONLY. The write group uses TEMP copies only and always rolls back.
//
// node timing.mjs --ssh <user@host> [--runs 7] [--container artisyn-log-hub-db] [--db a-log]
import { spawnSync } from 'node:child_process';

const args = { runs: '7', container: 'artisyn-log-hub-db', db: 'a-log' };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
if (!args.ssh) throw new Error('--ssh is required');
const RUNS = Number(args.runs);

function psql(text) {
  const remote = `docker exec -i ${args.container} psql -U postgres -d ${args.db} -At -X -q -v ON_ERROR_STOP=1`;
  const r = spawnSync('ssh', ['-o', 'BatchMode=yes', args.ssh, remote], {
    input: text, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000,
  });
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr || r.error}`);
  return r.stdout.trim();
}
const readOnly = (text) => psql(`BEGIN READ ONLY;\n${text}\nROLLBACK;\n`);
const lit = (s) => `'${String(s).replaceAll("'", "''")}'`;
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

/** Runs the statement lists; returns per list the median of summed planning + execution time. */
function time(groups, { prologue = '', reset = '', write = false } = {}) {
  const explain = (s) => `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${s};`;
  let text = prologue;
  for (let run = 0; run < RUNS; run++) {
    for (const [name, statements] of Object.entries(groups)) {
      text += `SELECT '@@${name}';\n${reset}\n${statements.map(explain).join('\n')}\n`;
    }
  }
  const out = write ? psql(`BEGIN;\n${text}\nROLLBACK;\n`) : readOnly(text);
  const samples = {};
  const jit = new Set();
  for (const part of out.split('@@').slice(1)) {
    const nl = part.indexOf('\n');
    const name = part.slice(0, nl).trim();
    let ms = 0;
    for (const m of part.slice(nl).matchAll(/"(?:Planning|Execution) Time": ([\d.]+)/g)) ms += Number(m[1]);
    if (/"JIT"/.test(part)) jit.add(name);
    (samples[name] ??= []).push(ms);
  }
  return Object.entries(groups).map(([name, s]) => ({
    name, statements: s.length, medianMs: Number(median(samples[name]).toFixed(3)), jit: jit.has(name),
  }));
}

// ── FR-1: scopes of the caller's teams ──
const teamRow = (t, u) => `SELECT teams.access_mode, teams.owner_id, tm.user_id, tm.is_manager, tm.is_adlc_trainer
  FROM teams LEFT JOIN team_members tm ON tm.team_id = teams.id AND tm.user_id = ${u} WHERE teams.id = ${t}`;
const linkIds = (t) => `SELECT tr.id FROM team_repositories tr WHERE tr.team_id = ${t} AND (tr.session_policy = 'deny'
  OR EXISTS (SELECT 1 FROM team_repository_session_rules r WHERE r.team_repository_id = tr.id)) ORDER BY tr.id`;
const acked = (t) => `SELECT user_id FROM team_members WHERE team_id = ${t} AND disclosure_acknowledged_at IS NOT NULL`;
const batched = (ts, u) => `SELECT t.id, t.access_mode, t.owner_id, me.user_id, me.is_manager, me.is_adlc_trainer,
    COALESCE((SELECT array_agg(tm.user_id) FROM team_members tm WHERE tm.team_id = t.id
      AND tm.disclosure_acknowledged_at IS NOT NULL), '{}'::int[]) AS acknowledged,
    COALESCE((SELECT array_agg(tr.id ORDER BY tr.id) FROM team_repositories tr WHERE tr.team_id = t.id
      AND (tr.session_policy = 'deny' OR EXISTS (SELECT 1 FROM team_repository_session_rules r
        WHERE r.team_repository_id = tr.id))), '{}'::int[]) AS filtered_link_ids
  FROM teams t LEFT JOIN team_members me ON me.team_id = t.id AND me.user_id = ${u}
  WHERE t.id = ANY('{${ts.join(',')}}'::int[])`;

const user = readOnly('SELECT user_id FROM team_members GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1;');
const teams = readOnly('SELECT id FROM teams ORDER BY id;').split('\n');
const oldScopes = (ts) => ts.flatMap((t) => [teamRow(t, user), linkIds(t), acked(t)]);
const report = { runs: RUNS, teams: teams.length };
report.scopes = time({
  'one team, per team': oldScopes(teams.slice(0, 1)),
  'one team, batched': [batched(teams.slice(0, 1), user)],
  'all teams, per team': oldScopes(teams),
  'all teams, batched': [batched(teams, user)],
});

// ── FR-7: repository visibility ──
const one = (u, r) => `SELECT (SELECT s.is_public FROM repo_visibility_settings s WHERE s.user_id = ${u} AND s.repo_url = ${lit(r)}) AS manual,
  p.visibility, p.reason, p.checked_at FROM (SELECT 1) one LEFT JOIN repo_visibility_probes p ON p.repo_url = ${lit(r)}`;
const many = (rs) => `SELECT k.user_id, k.repo_url, s.is_public AS manual, p.visibility, p.reason, p.checked_at
  FROM (VALUES ${rs.map(([u, r]) => `(${u}::int, ${lit(r)}::text)`).join(',')}) k(user_id, repo_url)
  LEFT JOIN repo_visibility_settings s ON s.user_id = k.user_id AND s.repo_url = k.repo_url
  LEFT JOIN repo_visibility_probes p ON p.repo_url = k.repo_url`;
const repos = readOnly('SELECT DISTINCT user_id, repo_url FROM repositories;').split('\n').map((l) => l.split('|'));
report.repositories = repos.length;
report.visibility = time({
  'one repository, per item': [one(...repos[0])],
  'one repository, batched': [many(repos.slice(0, 1))],
  'all repositories, per item': repos.map((r) => one(...r)),
  'all repositories, batched': [many(repos)],
});

// ── FR-9: changed paths and counters of one tree, on TEMP copies ──
const trees = readOnly(`WITH RECURSIVE d AS (SELECT id, session_id, id AS root FROM sessions WHERE parent_session_id IS NULL
  UNION ALL SELECT s.id, s.session_id, d.root FROM sessions s JOIN d ON s.parent_session_id = d.session_id)
  SELECT string_agg(d.id::text, ',') FROM d GROUP BY d.root ORDER BY count(*) DESC LIMIT 1;`).split(',');
const prologue = `
CREATE TEMP TABLE t_paths (LIKE session_changed_paths INCLUDING INDEXES INCLUDING CONSTRAINTS) ON COMMIT DROP;
INSERT INTO t_paths SELECT * FROM session_changed_paths;
CREATE TEMP TABLE t_stats (LIKE session_stats INCLUDING DEFAULTS INCLUDING INDEXES INCLUDING CONSTRAINTS) ON COMMIT DROP;
INSERT INTO t_stats SELECT * FROM session_stats;
CREATE TEMP TABLE t_src ON COMMIT DROP AS SELECT * FROM t_paths WHERE session_id = ANY('{${trees.join(',')}}'::int[]);
CREATE INDEX ON t_src (session_id);
CREATE TEMP TABLE t_have ON COMMIT DROP AS SELECT DISTINCT session_id FROM t_src;
ANALYZE t_paths; ANALYZE t_stats; ANALYZE t_src;
`;
const withRows = new Set(readOnly(`SELECT DISTINCT session_id FROM session_changed_paths WHERE session_id = ANY('{${trees.join(',')}}'::int[]);`).split('\n'));
const counters = (ids) => `INSERT INTO t_stats (session_id, cs_changed_files, cs_folders_touched, cs_outside_repo_files, cs_computed_at, updated_at)
  SELECT v.* FROM (VALUES ${ids.map((id) => `(${id}, 0, 0, 0, now(), now())`).join(',')}) v
  ON CONFLICT (session_id) DO UPDATE SET cs_changed_files = excluded.cs_changed_files, cs_folders_touched = excluded.cs_folders_touched,
    cs_outside_repo_files = excluded.cs_outside_repo_files, cs_computed_at = excluded.cs_computed_at, updated_at = excluded.updated_at`;
const del = (ids) => `DELETE FROM t_paths WHERE session_id = ANY('{${ids.join(',')}}'::int[])`;
const ins = (ids) => `INSERT INTO t_paths SELECT * FROM t_src WHERE session_id = ANY('{${ids.join(',')}}'::int[])`;
const perNode = (ids) => ids.flatMap((id) => [
  `DELETE FROM t_paths WHERE session_id = ${id}`, ...(withRows.has(id) ? [ins([id])] : []), counters([id])]);
const single = [...withRows].slice(0, 1);
report.tree = { sessions: trees.length, withPaths: withRows.size };
report.changedPaths = time({
  'one session, per session': perNode(single),
  'one session, batched': [del(single), ins(single), counters(single)],
  'whole tree, per session': perNode(trees),
  'whole tree, batched': [del(trees), ins(trees), counters(trees)],
}, { prologue, write: true });

console.log(JSON.stringify(report, null, 2));
