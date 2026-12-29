'use strict';
// Times the two new Usage Ranking queries (tool activity, file categories) next to the existing
// loadToolGroups query, against a real Log Hub database reached over ssh + docker exec.
// Read-only: every statement runs inside BEGIN READ ONLY ... ROLLBACK.
//
// node query-timing.js --ssh <user@host> --repo <repoId> --days <n|all> [--runs 5]
//   [--container artisyn-log-hub-db] [--db a-log] [--out <dir>]

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const HOUR = 3600000;

function parseArgs(argv) {
  const args = { runs: '5', container: 'artisyn-log-hub-db', db: 'a-log' };
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--')) throw new Error(`unexpected argument ${argv[i]}`);
    args[argv[i].slice(2)] = argv[i + 1];
  }
  for (const k of ['ssh', 'repo', 'days']) {
    if (!args[k]) throw new Error(`--${k} is required`);
  }
  if (!/^\d+$/.test(args.repo)) throw new Error('--repo must be a number');
  return args;
}

function psql(args, sqlText) {
  const remote = `docker exec -i ${args.container} psql -U postgres -d ${args.db} -At -X -q -v ON_ERROR_STOP=1`;
  const res = spawnSync('ssh', ['-o', 'BatchMode=yes', args.ssh, remote], {
    input: `BEGIN READ ONLY;\n${sqlText}\nROLLBACK;\n`,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: 300000,
  });
  if (res.status !== 0) throw new Error(`psql failed: ${res.stderr || res.error}`);
  return res.stdout.trim();
}

function bucketAxis(start, end) {
  const windowMs = Math.max(0, end - start);
  const bucketMs = Math.max(HOUR, Math.ceil(windowMs / 100 / HOUR) * HOUR);
  const count = Math.max(1, Math.ceil(windowMs / bucketMs));
  return { bucketMs, count };
}

function descendantCte(ids) {
  return `descendant_sessions AS (
    SELECT id, session_id, parent_session_id, id AS root_id, 0 AS depth
    FROM sessions WHERE id = ANY('{${ids.join(',')}}'::bigint[])
    UNION ALL
    SELECT s.id, s.session_id, s.parent_session_id, d.root_id, d.depth + 1
    FROM sessions s JOIN descendant_sessions d ON s.parent_session_id = d.session_id
    WHERE d.depth < 50 AND s.deleted = false
  )`;
}

function phaseASql(repo, startIso, endIso) {
  return `SELECT s.id, l.start_time, l.user_id
    FROM sessions s
    JOIN logs l ON l.session_id = s.id
    JOIN log_repositories lr ON lr.log_id = l.id
    WHERE lr.repo_id = ${repo} AND l.log_type = 'artisyn' AND l.first_prompt IS NOT NULL
      AND s.deleted = false
      AND EXISTS (SELECT 1 FROM logs cl WHERE cl.session_id = l.session_id AND cl.log_type = 'claude')
      AND l.start_time >= '${startIso}' AND l.start_time <= '${endIso}'`;
}

function loadToolGroupsSql(ids) {
  return `WITH RECURSIVE ${descendantCte(ids)},
  scoped AS (SELECT ds.id AS session_id, (ds.depth = 0) AS is_main FROM descendant_sessions ds),
  base AS (
    SELECT sc.is_main, sts.tool_name, SUM(sts.calls) AS calls, SUM(sts.failures) AS failures,
      SUM(sts.unresolved) AS unresolved, SUM(sts.duration_covered_calls) AS covered,
      SUM(sts.duration_ms_total) AS total_ms, MAX(sts.duration_ms_max) AS max_ms,
      SUM(sts.parallel_batch_calls) AS parallel_calls
    FROM scoped sc JOIN session_tool_stats sts ON sts.session_id = sc.session_id
    GROUP BY sc.is_main, sts.tool_name),
  hist AS (
    SELECT sc.is_main, sts.tool_name, h.idx, SUM(h.value::bigint) AS n
    FROM scoped sc JOIN session_tool_stats sts ON sts.session_id = sc.session_id
    CROSS JOIN LATERAL jsonb_array_elements_text(sts.duration_ms_histogram) WITH ORDINALITY AS h(value, idx)
    GROUP BY sc.is_main, sts.tool_name, h.idx),
  hist_agg AS (SELECT is_main, tool_name, jsonb_agg(n ORDER BY idx) AS histogram FROM hist GROUP BY is_main, tool_name),
  src AS (
    SELECT sc.is_main, sts.tool_name, k.key, SUM(k.value::bigint) AS n
    FROM scoped sc JOIN session_tool_stats sts ON sts.session_id = sc.session_id
    CROSS JOIN LATERAL jsonb_each_text(sts.duration_by_source) AS k(key, value)
    GROUP BY sc.is_main, sts.tool_name, k.key),
  src_agg AS (SELECT is_main, tool_name, jsonb_object_agg(key, n) AS by_source FROM src GROUP BY is_main, tool_name)
  SELECT b.*, ha.histogram, sa.by_source FROM base b
  LEFT JOIN hist_agg ha ON ha.is_main = b.is_main AND ha.tool_name = b.tool_name
  LEFT JOIN src_agg sa ON sa.is_main = b.is_main AND sa.tool_name = b.tool_name`;
}

function rootBucketCte(ids, buckets) {
  return `root_bucket AS (
    SELECT * FROM unnest('{${ids.join(',')}}'::bigint[], '{${buckets.join(',')}}'::int[]) AS rb(root_id, bucket)
  )`;
}

function toolActivitySql(ids, buckets) {
  return `WITH RECURSIVE ${descendantCte(ids)}, ${rootBucketCte(ids, buckets)}
  SELECT (ds.depth = 0) AS is_main, sts.tool_name, rb.bucket, SUM(sts.calls) AS calls
  FROM descendant_sessions ds
  JOIN root_bucket rb ON rb.root_id = ds.root_id
  JOIN session_tool_stats sts ON sts.session_id = ds.id
  GROUP BY 1, 2, 3`;
}

function fileCategoriesSql(ids, buckets, scopeFilter) {
  return `WITH RECURSIVE ${descendantCte(ids)}, ${rootBucketCte(ids, buckets)}
  SELECT sfs.category_name, rb.bucket, SUM(sfs.file_count) AS reads, SUM(sfs.byte_count) AS chars
  FROM descendant_sessions ds
  JOIN root_bucket rb ON rb.root_id = ds.root_id
  JOIN session_file_stats sfs ON sfs.session_id = ds.id
  WHERE ${scopeFilter}
  GROUP BY 1, 2`;
}

function walkPlan(node, acc) {
  acc.nodes.push(node['Node Type'] + (node['Relation Name'] ? `:${node['Relation Name']}` : ''));
  if (node['Node Type'] === 'Seq Scan') acc.seq.push(node['Relation Name']);
  for (const child of node.Plans || []) walkPlan(child, acc);
  return acc;
}

function timeQuery(args, name, sqlText) {
  const runs = Number(args.runs);
  const exec = [];
  let plan = null;
  for (let i = 0; i < runs; i++) {
    const out = psql(args, `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sqlText};`);
    const parsed = JSON.parse(out)[0];
    exec.push(parsed['Execution Time'] + parsed['Planning Time']);
    plan = parsed;
  }
  exec.sort((a, b) => a - b);
  const shape = walkPlan(plan.Plan, { nodes: [], seq: [] });
  return {
    name,
    medianMs: Number(exec[Math.floor(exec.length / 2)].toFixed(2)),
    minMs: Number(exec[0].toFixed(2)),
    maxMs: Number(exec[exec.length - 1].toFixed(2)),
    rowsOut: plan.Plan['Actual Rows'],
    seqScans: [...new Set(shape.seq)],
    sqlBytes: Buffer.byteLength(sqlText),
    plan,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const end = new Date();
  const start = args.days === 'all' ? new Date('2000-01-01T00:00:00Z') : new Date(end.getTime() - Number(args.days) * 86400000);
  const startIso = start.toISOString();
  const endIso = end.toISOString();

  const phaseA = timeQuery(args, 'phaseA', phaseASql(args.repo, startIso, endIso));
  const roots = psql(args, `${phaseASql(args.repo, startIso, endIso)};`)
    .split('\n').filter(Boolean).map((line) => {
      const [id, st, userId] = line.split('|');
      return { id: Number(id), start: new Date(st.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).getTime(), userId: Number(userId) };
    });
  if (roots.length === 0) throw new Error('no root sessions in scope');

  const axis = bucketAxis(start.getTime(), end.getTime());
  const ids = roots.map((r) => r.id);
  const buckets = roots.map((r) => Math.min(axis.count - 1, Math.floor((r.start - start.getTime()) / axis.bucketMs)));

  const byUser = new Map();
  for (const r of roots) byUser.set(r.userId, (byUser.get(r.userId) || 0) + 1);
  const topUser = [...byUser.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const treeSize = Number(psql(args, `WITH RECURSIVE ${descendantCte(ids)} SELECT count(*) FROM descendant_sessions;`));
  const teamId = psql(args, `WITH RECURSIVE ${descendantCte(ids)}
    SELECT sfs.team_id FROM descendant_sessions ds JOIN session_file_stats sfs ON sfs.session_id = ds.id
    WHERE sfs.team_id IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1;`);

  const results = [
    phaseA,
    timeQuery(args, 'loadToolGroups (existing)', loadToolGroupsSql(ids)),
    timeQuery(args, 'toolActivity (new)', toolActivitySql(ids, buckets)),
    timeQuery(args, 'fileCategories personal (new)', fileCategoriesSql(ids, buckets, `sfs.user_id = ${topUser}`)),
  ];
  if (args.split === 'yes') {
    // Where the existing query spends its time: each CTE family alone over the same tree.
    const head = `WITH RECURSIVE ${descendantCte(ids)},
      scoped AS (SELECT ds.id AS session_id, (ds.depth = 0) AS is_main FROM descendant_sessions ds)`;
    results.push(timeQuery(args, 'split: base sums only', `${head}
      SELECT sc.is_main, sts.tool_name, SUM(sts.calls) FROM scoped sc
      JOIN session_tool_stats sts ON sts.session_id = sc.session_id GROUP BY 1, 2`));
    results.push(timeQuery(args, 'split: histogram only', `${head}
      SELECT sc.is_main, sts.tool_name, h.idx, SUM(h.value::bigint) FROM scoped sc
      JOIN session_tool_stats sts ON sts.session_id = sc.session_id
      CROSS JOIN LATERAL jsonb_array_elements_text(sts.duration_ms_histogram) WITH ORDINALITY AS h(value, idx)
      GROUP BY 1, 2, 3`));
    results.push(timeQuery(args, 'split: by-source only', `${head}
      SELECT sc.is_main, sts.tool_name, k.key, SUM(k.value::bigint) FROM scoped sc
      JOIN session_tool_stats sts ON sts.session_id = sc.session_id
      CROSS JOIN LATERAL jsonb_each_text(sts.duration_by_source) AS k(key, value)
      GROUP BY 1, 2, 3`));
  }
  if (teamId) results.push(timeQuery(args, 'fileCategories team (new)', fileCategoriesSql(ids, buckets, `sfs.team_id = ${Number(teamId)}`)));

  const summary = {
    window: args.days, roots: roots.length, treeSessions: treeSize, axis,
    queries: results.map(({ plan, ...rest }) => rest),
  };
  if (args.out) {
    fs.mkdirSync(args.out, { recursive: true });
    const file = path.join(args.out, `timing-repo${args.repo}-${args.days}.json`);
    fs.writeFileSync(file, JSON.stringify({ summary, plans: results.map((r) => ({ name: r.name, plan: r.plan })) }, null, 2), 'utf8');
  }
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  process.exit(0);
}

try {
  main();
} catch (err) {
  process.stderr.write(`query-timing error: ${err.message}\n`);
  process.exit(1);
}
