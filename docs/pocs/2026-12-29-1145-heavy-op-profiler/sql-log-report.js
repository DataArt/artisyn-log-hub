'use strict';
/**
 * Finds N+1 and heavy routes in the SQL logs that the server already writes (sql-*.log).
 * Usage: node sql-log-report.js <dir with sql-*.log>
 */
const fs = require('fs');
const path = require('path');

const REPEAT_LIMIT = 10;

function routeOf(endpoint) {
  return endpoint
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ':uuid')
    .replace(/\/agent-[^/]+/g, '/:agent')
    .replace(/\/\d+(?=\/|$)/g, '/:n');
}

function shapeOf(sql) {
  return sql
    .replace(/\s+/g, ' ')
    .replace(/\$\d+/g, '?')
    .replace(/\(\s*\?(\s*,\s*\?)+\s*\)/g, '(?…)')
    .replace(/(\(\?…\))(\s*,\s*\(\?…\))+/g, '$1…');
}

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function readCalls(dir) {
  const calls = new Map();
  const background = new Map();
  let lines = 0;
  let noContext = 0;
  for (const name of fs.readdirSync(dir).filter((f) => /^sql-.*\.log$/.test(f))) {
    for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) {
      if (!line) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      lines++;
      const shape = shapeOf(entry.sql);
      if (!entry.callUuid) {
        noContext++;
        const b = background.get(shape) ?? { count: 0, ms: 0 };
        b.count++;
        b.ms += entry.durationMs;
        background.set(shape, b);
        continue;
      }
      let call = calls.get(entry.callUuid);
      if (!call) {
        call = { route: routeOf(entry.endpoint), queries: 0, ms: 0, shapes: new Map() };
        calls.set(entry.callUuid, call);
      }
      call.queries++;
      call.ms += entry.durationMs;
      call.shapes.set(shape, (call.shapes.get(shape) ?? 0) + 1);
    }
  }
  return { calls, background, lines, noContext };
}

try {
  const { calls, background, lines, noContext } = readCalls(process.argv[2]);
  const routes = new Map();
  for (const call of calls.values()) {
    const r = routes.get(call.route) ?? { queries: [], ms: [], repeats: 0, worst: 0, shape: '' };
    r.queries.push(call.queries);
    r.ms.push(call.ms);
    const [shape, count] = [...call.shapes].sort((a, b) => b[1] - a[1])[0];
    if (count > REPEAT_LIMIT) r.repeats++;
    if (count > r.worst) {
      r.worst = count;
      r.shape = shape;
    }
    routes.set(call.route, r);
  }
  const rows = [...routes].map(([route, r]) => {
    const q = r.queries.sort((a, b) => a - b);
    const ms = r.ms.sort((a, b) => a - b);
    return {
      route: route.slice(0, 75),
      calls: q.length,
      qP50: percentile(q, 0.5),
      qMax: q[q.length - 1],
      dbP95: percentile(ms, 0.95),
      dbMax: ms[ms.length - 1],
      worstRepeat: r.worst,
      nPlus1Calls: r.repeats,
      shape: r.shape,
    };
  });
  console.log(`lines ${lines}, without request context ${noContext} (${((100 * noContext) / lines).toFixed(1)}%), requests ${calls.size}`);
  console.log('\nBy worst repeat of one SQL shape in one call');
  const suspects = rows.sort((a, b) => b.worstRepeat - a.worstRepeat).slice(0, 15);
  console.table(suspects.map(({ shape, ...row }) => row));
  for (const s of suspects.slice(0, 8)) console.log(`x${s.worstRepeat} ${s.route}\n   ${s.shape.slice(0, 220)}`);
  console.log('\nBy total DB time of one call');
  console.table(rows.sort((a, b) => b.dbMax - a.dbMax).slice(0, 12).map(({ shape, ...row }) => row));
  console.log('\nBackground, by total DB time');
  for (const [shape, b] of [...background].sort((a, c) => c[1].ms - a[1].ms).slice(0, 8)) {
    console.log(`${b.count} runs, ${b.ms} ms: ${shape.slice(0, 160)}`);
  }
  process.exit(0);
} catch (err) {
  process.stderr.write(`sql-log-report error: ${err.stack}\n`);
  process.exit(1);
}
