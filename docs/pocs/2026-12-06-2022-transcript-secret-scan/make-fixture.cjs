'use strict';
// Writes a synthetic transcript with FAKE, randomly generated secret-shaped values into out/fixture/
// (ignored) so scan.cjs can be sanity-checked. Values are random, never real credentials.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function rnd(alpha, n) { let s = ''; const b = crypto.randomBytes(n); for (let i = 0; i < n; i++) s += alpha[b[i] % alpha.length]; return s; }

const awsId = 'AKIA' + rnd(A, 16);
const awsSecret = rnd(B + '/+', 40);
const gh = 'ghp_' + rnd(B, 36);
const ant = 'sk-ant-api03-' + rnd(B + '-_', 93) + 'AA';
const pg = `postgres://app:${rnd(B, 18)}@db.internal:5432/app`;

const lines = [
  { type: 'user', timestamp: 't1', message: { role: 'user', content: `deploy please, creds: aws_access_key_id=${awsId} aws_secret_access_key=${awsSecret}` } },
  { type: 'assistant', timestamp: 't2', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: `AWS_ACCESS_KEY_ID=${awsId} aws s3 ls` } }] } },
  { type: 'assistant', timestamp: 't3', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu2', name: 'Read', input: { file_path: 'src/main/resources/application.properties' } }] } },
  { type: 'user', timestamp: 't4', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu2', content: `spring.datasource.url=${pg}\ngithub.token=${gh}` }] } },
  { type: 'assistant', timestamp: 't5', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu3', name: 'mcp__jira__create_issue', input: { body: `use token ${gh}` } }] } },
  { type: 'user', timestamp: 't6', message: { role: 'user', content: `my anthropic key is ${ant}` } },
];
const dir = path.join(__dirname, 'out', 'fixture', 'proj');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'fake.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');
process.stderr.write(`fixture written to ${dir}\n`);
