// Scans the Claude Code binary for strings around given needles (to find the MCP skill protocol).
// Usage: node scan-binary.mjs <needle> [<needle> ...]  (context: 300 bytes each side, first 8 hits per needle)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const bin = path.join(here, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
const needles = process.argv.slice(2);
if (needles.length === 0) {
  console.error('usage: node scan-binary.mjs <needle> [...]');
  process.exit(2);
}
const buf = fs.readFileSync(bin);
const CTX = Number(process.env.CTX || 300);
const MAX = Number(process.env.MAX || 8);
for (const n of needles) {
  const nb = Buffer.from(n, 'utf8');
  let from = 0;
  let hits = 0;
  const seen = new Set();
  console.log(`\n===== ${n} =====`);
  for (;;) {
    const i = buf.indexOf(nb, from);
    if (i < 0 || hits >= MAX) break;
    from = i + nb.length;
    const s = buf.subarray(Math.max(0, i - CTX), Math.min(buf.length, i + nb.length + CTX)).toString('latin1').replace(/[^\x20-\x7e]/g, '.');
    if (seen.has(s)) continue;
    seen.add(s);
    hits++;
    console.log(`--- @${i}\n${s}`);
  }
}
