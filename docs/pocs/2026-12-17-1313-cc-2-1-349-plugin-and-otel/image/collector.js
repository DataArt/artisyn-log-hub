'use strict';
// Minimal OTLP/HTTP JSON sink: appends every POST body (logs, traces, metrics) to /out/otlp.jsonl.
const http = require('http');
const fs = require('fs');

const OUT = process.env.OUT_FILE || '/out/otlp.jsonl';

http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    let parsed = null;
    try { parsed = JSON.parse(body); } catch { parsed = { raw: body.slice(0, 2000) }; }
    fs.appendFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), path: req.url, body: parsed }) + '\n');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
}).listen(4318, '127.0.0.1');
