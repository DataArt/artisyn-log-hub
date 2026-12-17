'use strict';
// Forwarding proxy for ANTHROPIC_BASE_URL that injects faults into POST /v1/messages calls.
// FAULT_PLAN: comma list consumed one entry per /v1/messages call, then "ok" forever.
//   ok   — forward to https://api.anthropic.com
//   529  — answer 529 overloaded_error (retryable)
//   500  — answer 500 api_error (retryable)
//   400  — answer 400 invalid_request_error (not retryable)
//   hang — never answer (lets the caller cancel / time out)
//   cut  — forward, pass the first response chunk, then destroy the connection
//   stall — forward, pass the first response chunk, then send nothing more
// Every call is logged to /out/proxy.jsonl (no headers, no bodies beyond the model name).
const http = require('http');
const https = require('https');
const fs = require('fs');

const LOG = '/out/proxy.jsonl';
const plan = (process.env.FAULT_PLAN || '').split(',').map((s) => s.trim()).filter(Boolean);
let n = 0;

function log(entry) {
  fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
}

function errorBody(type, message) {
  return JSON.stringify({ type: 'error', error: { type, message } });
}

http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const isMessages = req.method === 'POST' && req.url.startsWith('/v1/messages') && !req.url.includes('count_tokens');
    let action = 'ok';
    let model = '';
    if (isMessages) {
      action = plan[n] || 'ok';
      try { model = JSON.parse(body.toString('utf8')).model || ''; } catch { model = '?'; }
      n += 1;
    }
    log({ call: isMessages ? n : null, method: req.method, url: req.url.split('?')[0], model, action });
    if (action === 'hang') return;
    if (action === '529') { res.writeHead(529, { 'content-type': 'application/json', 'request-id': `req_fault_${n}` }); res.end(errorBody('overloaded_error', 'Overloaded (injected)')); return; }
    if (action === '500') { res.writeHead(500, { 'content-type': 'application/json', 'request-id': `req_fault_${n}` }); res.end(errorBody('api_error', 'Internal error (injected)')); return; }
    if (action === '400') { res.writeHead(400, { 'content-type': 'application/json', 'request-id': `req_fault_${n}` }); res.end(errorBody('invalid_request_error', 'Bad request (injected)')); return; }
    const headers = { ...req.headers, host: 'api.anthropic.com' };
    delete headers['content-length'];
    headers['content-length'] = String(body.length);
    const call = n;
    const up = https.request({ host: 'api.anthropic.com', port: 443, path: req.url, method: req.method, headers }, (ur) => {
      log({ call: isMessages ? call : null, upstreamStatus: ur.statusCode, requestId: ur.headers['request-id'] || '' });
      res.writeHead(ur.statusCode, ur.headers);
      if (action === 'cut' || action === 'stall') {
        // Pass the first chunk (message_start with usage) through, then break the stream:
        // cut — destroy the socket (stream error); stall — keep it open and send nothing more.
        ur.once('data', (chunk) => {
          res.write(chunk);
          ur.pause();
          log({ call, broke: action, bytes: chunk.length });
          if (action === 'cut') setTimeout(() => { res.socket.destroy(); ur.destroy(); }, 300);
        });
        return;
      }
      ur.pipe(res);
    });
    up.on('error', (e) => { log({ upstreamError: e.message }); res.writeHead(502); res.end(); });
    up.end(body);
  });
}).listen(8080, '127.0.0.1');
