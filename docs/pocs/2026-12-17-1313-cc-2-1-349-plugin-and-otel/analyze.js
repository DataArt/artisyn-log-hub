'use strict';
// Summarises the OTLP dump of one run: api_request / api_error log events and llm_request spans.
//   node analyze.js runs/<cc-version>/<run-name>
const fs = require('fs');
const path = require('path');

const KEEP = ['event.name', 'request_id', 'request_status', 'model', 'cost_usd', 'input_tokens', 'output_tokens',
  'cache_read_tokens', 'cache_creation_tokens', 'duration_ms', 'attempt', 'status_code', 'error', 'query_source',
  'speed', 'event.sequence'];

function attrValue(v) {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('intValue' in v) return Number(v.intValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('boolValue' in v) return v.boolValue;
  return JSON.stringify(v);
}

function attrs(list) {
  const out = {};
  for (const a of list || []) out[a.key] = attrValue(a.value);
  return out;
}

try {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node analyze.js <run dir>');
  const lines = fs.readFileSync(path.join(dir, 'otlp.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  for (const { path: p, body } of lines) {
    if (p.includes('/v1/logs')) {
      for (const rl of body.resourceLogs || []) for (const sl of rl.scopeLogs || []) for (const r of sl.logRecords || []) {
        const a = attrs(r.attributes);
        const name = a['event.name'] || (r.body && r.body.stringValue);
        if (!/api_request|api_error|api_retr/.test(String(name))) continue;
        const kept = {};
        for (const k of KEEP) if (a[k] !== undefined) kept[k] = a[k];
        const extra = Object.keys(a).filter((k) => !KEEP.includes(k) && !/^(session|user|organization|terminal|prompt|app|host|os|service|event\.timestamp)/.test(k));
        process.stdout.write(`LOG ${JSON.stringify(kept)}${extra.length ? ' other=' + extra.join(',') : ''}\n`);
      }
    } else if (p.includes('/v1/traces')) {
      for (const rs of body.resourceSpans || []) for (const ss of rs.scopeSpans || []) for (const s of ss.spans || []) {
        const a = attrs(s.attributes);
        if (!/llm_request/.test(s.name)) continue;
        const kept = {};
        for (const [k, v] of Object.entries(a)) if (/request_id|token|status|attempt|response\.id|model|cost|error/.test(k)) kept[k] = v;
        process.stdout.write(`SPAN ${s.name} ${JSON.stringify(kept)}\n`);
      }
    }
  }
  process.exit(0);
} catch (err) {
  process.stderr.write(`analyze.js: ${err.message}\n`);
  process.exit(1);
}
