'use strict';
/**
 * Question 4 — prototype of the FR-5 lexical key normaliser, and a check of what the server's
 * `server/src/logs/change-surface/path-normalise.ts` already gives for matching accesses against
 * an external root (loaded read-only through Node's TypeScript type stripping, Node >= 22.18).
 *
 * normaliseBundleKey(raw, { msys }):
 *   - trim; strip the Win32 long-path prefixes `\\?\` and `\\?\UNC\`; `\` → `/`;
 *   - UNC `//server/share/…` keeps its leading `//` (needs server + share);
 *   - with `msys` (the hook runs on Windows): `/d/…` and `/cygdrive/d/…` → `D:/…`
 *     (`/mnt/d/…` is WSL — a different machine view — and is never rewritten);
 *   - a drive letter is upper-cased; `C:foo` (drive-relative) is rejected;
 *   - relative paths, `~`, empty input → null;
 *   - `.` / empty segments dropped, `..` pops lexically (never above the root); no `realpath`;
 *   - no trailing slash.
 *
 * Usage: node normalise-key.js
 */
const path = require('path');
const { REPO_ROOT, writeResult } = require('./lib');

/**
 * @param {string} raw
 * @param {{ msys?: boolean }} [opts]
 * @returns {string|null}
 */
function normaliseBundleKey(raw, opts = {}) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  s = s.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').replace(/^\/\/\?\/UNC\//i, '//').replace(/^\/\/\?\//, '');
  s = s.replace(/\\/g, '/');
  let prefix;
  let rest;
  const unc = /^\/\/([^/]+)\/([^/]+)(\/.*)?$/.exec(s);
  const drive = /^([a-zA-Z]):(\/.*)?$/.exec(s);
  const msys = opts.msys ? /^\/(?:cygdrive\/)?([a-zA-Z])(\/.*)?$/.exec(s) : null;
  if (unc) {
    prefix = `//${unc[1]}/${unc[2]}`;
    rest = unc[3] || '';
  } else if (drive) {
    if (drive[2] === undefined && s.length > 2) return null; // `C:foo` — relative to the drive's cwd
    prefix = `${drive[1].toUpperCase()}:`;
    rest = drive[2] || '';
  } else if (msys) {
    prefix = `${msys[1].toUpperCase()}:`;
    rest = msys[2] || '';
  } else if (s.startsWith('/') && !s.startsWith('//')) {
    prefix = '';
    rest = s;
  } else {
    return null; // relative, `~`, `//server` without a share
  }
  const out = [];
  for (const seg of rest.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length) out.pop();
      continue;
    }
    out.push(seg);
  }
  const tail = out.join('/');
  if (prefix === '') return `/${tail}`;
  return tail ? `${prefix}/${tail}` : `${prefix}/`;
}

const INPUTS = [
  'd:\\work\\kb',
  'D:/work/kb/',
  '/d/work/kb',
  '/D/work/kb/',
  '/cygdrive/d/work/kb',
  'd:\\work\\kb\\..\\kb\\.\\',
  'D:\\\\work\\\\kb',
  '\\\\?\\D:\\work\\kb',
  'C:\\local-kb',
  '/home/u/kb',
  '/home/u/kb/../kb/',
  '/mnt/d/work/kb',
  '\\\\server\\share\\kb',
  '//server/share/kb/',
  '\\\\?\\UNC\\server\\share\\kb',
  '\\\\server',
  'C:',
  'C:kb',
  '/d',
  '~/kb',
  'docs/kb',
  '',
];

try {
  const rows = INPUTS.map((input) => ({
    input,
    windowsHook: normaliseBundleKey(input, { msys: true }),
    posixHook: normaliseBundleKey(input, { msys: false }),
  }));
  process.stdout.write('input  →  key (hook on Windows, msys on)  |  key (hook on POSIX, msys off)\n');
  for (const r of rows) {
    process.stdout.write(`${JSON.stringify(r.input).padEnd(32)} → ${String(r.windowsHook).padEnd(24)} | ${r.posixHook}\n`);
  }

  // What the server already has. `msysToWindows` / `collapseDots` are module-private; the exported
  // `resolveRepoPath(absPath, roots)` is the matcher FR-9 needs (case-insensitive, `/` boundary,
  // msys retry), so use the key as the only "root".
  const pn = require(path.join(REPO_ROOT, 'server', 'src', 'logs', 'change-surface', 'path-normalise.ts'));
  const matches = [
    ['D:/work/kb', 'd:\\work\\kb\\sub\\a.md'],
    ['D:/work/kb', '/d/work/kb/sub/a.md'],
    ['D:/work/kb', 'D:/work/kb2/a.md'],
    ['D:/work/kb', 'D:/work/kb/../other/a.md'],
    ['D:/work/kb', 'D:/work/kb'],
    ['/home/u/kb', '/home/u/kb/a.md'],
    ['/home/u/kb', '/home/U/kb/a.md'],
    ['//server/share/kb', '\\\\server\\share\\kb\\a.md'],
    ['//server/share/kb', '//server/share/kb/a.md'],
  ].map(([key, access]) => ({ key, access, resolveRepoPath: pn.resolveRepoPath(access, [key]) }));
  process.stdout.write('\nserver resolveRepoPath(access, [key]) as the FR-9 external matcher:\n');
  for (const m of matches) {
    process.stdout.write(`  key ${m.key.padEnd(20)} access ${JSON.stringify(m.access).padEnd(34)} → ${JSON.stringify(m.resolveRepoPath)}\n`);
  }
  process.stdout.write(`\nserver path-normalise.ts exports: ${Object.keys(pn).join(', ')}\n`);
  writeResult('normalise-key.json', { rows, matches, serverExports: Object.keys(pn) });
  process.exit(0);
} catch (err) {
  process.stderr.write(`normalise-key: ${err.stack || err.message}\n`);
  process.exit(1);
}
