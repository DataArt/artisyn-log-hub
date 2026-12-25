// Research scan (task 2026-12-11-okf-external-kb-bundles, FR-1 / FR-5 / FR-9).
//
// Question: in real Claude Code transcripts on this machine, what shapes do paths take when the
// agent touches `.md` files (or searches folders) OUTSIDE the session's working directory?
//
// Read-only. Reads `~/.claude/projects/**/*.jsonl` (the most recent N files, default 400) and, for
// the ancestor `index.md` check, at most the first 8 KB of `index.md` files on disk. Writes ONE
// file: `<repo>/tmp/okf-external-path-scan.json` (tmp/ is gitignored) — it holds real paths, so it
// must never be committed or quoted outside tmp/.
//
// Usage (from anywhere):  node docs/tasks/done/2026-12-11-okf-external-kb-bundles/research/scan-transcript-paths.mjs [--max 400]
//
// Notes:
// - `.mjs` (file name fixed by the task) → ESM imports; otherwise follows nodejs-script conventions
//   (sync I/O, built-ins only).
// - Shell commands are tokenised heuristically (quotes, `&&` / `;` / `|` / newline separators,
//   `cd` / `pushd` / `Set-Location` / `sl` / `chdir` / `Push-Location`), not with the product's
//   tree-sitter parsers; tokens inside inline scripts (`node -e "…"`) can be counted too.
// - "Server would handle" simulates `toAbsolute` (okf-access-extractor.ts) + `collapseDots` /
//   `msysToWindows` (path-normalise.ts → resolveRepoPath) and compares the result with this
//   script's own resolution of the path. Even when that matches, today's `resolveRepoPath` drops
//   every path outside the session's repo roots, so no outside path yields a row yet.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../../../../..');
const outFile = path.join(repoRoot, 'tmp', 'okf-external-path-scan.json');
const home = os.homedir();
const projectsDir = path.join(home, '.claude', 'projects');
const SAMPLES_PER_BUCKET = 15;
const INDEX_HEAD_BYTES = 8192;

function parseArgs(argv) {
  const out = { max: 400 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--max' && argv[i + 1]) out.max = Number(argv[++i]) || out.max;
  }
  return out;
}

// ---------- path helpers ----------

const toPosix = (s) => s.replace(/\\/g, '/');
const homePosix = toPosix(home);

function collapseDots(p) {
  const lead = p.startsWith('/');
  const out = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length > 0 && !/^[a-zA-Z]:$/.test(out[out.length - 1])) out.pop();
      continue;
    }
    out.push(seg);
  }
  return (lead ? '/' : '') + out.join('/');
}

function msysToWin(p) {
  const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p);
  return m ? `${m[1].toUpperCase()}:${m[2] ?? '/'}` : null;
}

/** Env-var / tilde prefix expansion this scan can do (the server cannot). */
function expandPrefix(raw) {
  let p = raw;
  if (/^~([\\/]|$)/.test(p)) return homePosix + p.slice(1);
  p = p.replace(/^\$HOME(?=[\\/]|$)/, homePosix).replace(/^\$\{HOME\}(?=[\\/]|$)/, homePosix);
  p = p.replace(/^\$env:USERPROFILE(?=[\\/]|$)/i, homePosix).replace(/^\$env:HOME(?=[\\/]|$)/i, homePosix);
  p = p.replace(/^%USERPROFILE%(?=[\\/]|$)/i, homePosix);
  return p;
}

const isAbsLike = (p) => p.startsWith('/') || /^[a-zA-Z]:(\/|$)/.test(p);

/**
 * This scan's own absolute resolution of `raw` against `dirs` (first relative base wins, then
 * the next …). Returns a canonical key (posix, lowercase, msys → drive) or null.
 */
function truthResolve(raw, ...dirs) {
  let cur = toPosix(expandPrefix(raw.trim()));
  if (cur.startsWith('//')) return `unc:${cur.toLowerCase()}`;
  for (const d of dirs) {
    if (isAbsLike(cur)) break;
    if (!d) continue;
    const b = toPosix(expandPrefix(d.trim()));
    cur = `${b.replace(/\/+$/, '')}/${cur}`;
  }
  if (!isAbsLike(cur)) return null;
  let c = collapseDots(cur);
  const w = msysToWin(c);
  if (w) c = w;
  return c.toLowerCase();
}

/** Simulation of server toAbsolute + resolveRepoPath's collapseDots / msys retry. */
function serverResolve(raw, ...dirs) {
  let cur = toPosix(raw.trim());
  if (cur.startsWith('~')) return null;
  if (/^(\$|%)/.test(cur)) return null; // a variable is not a literal word in either shell parser
  for (const d of dirs) {
    if (isAbsLike(cur)) break;
    if (!d) continue;
    const b = toPosix(d.trim());
    if (b.startsWith('~') || /^(\$|%)/.test(b)) return null;
    cur = cur === '' ? b : `${b.replace(/\/+$/, '')}/${cur}`;
  }
  if (!isAbsLike(cur)) return null;
  let c = collapseDots(cur);
  const w = msysToWin(c);
  if (w) c = w;
  return c.toLowerCase();
}

function isInside(childKey, parentKey) {
  if (!childKey || !parentKey) return false;
  const p = parentKey.replace(/\/+$/, '');
  return childKey === p || childKey.startsWith(`${p}/`);
}

/** Shape bucket of a raw path spelling. */
function shapeOf(raw, afterCd) {
  const r = raw.trim();
  if (/^(\\\\|\/\/)/.test(r)) return 'unc';
  if (/^~([\\/]|$)/.test(r)) return 'tilde';
  if (/^(\$HOME|\$\{HOME\}|\$env:|%[A-Za-z_]+%)/i.test(r)) return 'env-var';
  if (/^\/[a-zA-Z]\//.test(r)) return 'msys-drive';
  const drive = /^([a-zA-Z]):([\\/])/.exec(r);
  if (drive) {
    const lower = drive[1] === drive[1].toLowerCase();
    const hasBack = r.includes('\\');
    const hasFwd = r.slice(2).includes('/');
    const sep = hasBack && hasFwd ? 'mixed' : hasBack ? 'backslash' : 'forward';
    return `win-${sep}${lower ? '-lowerdrive' : ''}`;
  }
  if (r.startsWith('/')) return 'posix-abs-other';
  const hasDotDot = toPosix(r).split('/').includes('..');
  if (afterCd) return hasDotDot ? 'relative-after-cd-with-dotdot' : 'relative-after-cd';
  return hasDotDot ? 'relative-dotdot' : 'relative-plain';
}

/** Where an outside path lives, coarse. */
function locationOf(key) {
  if (!key) return 'unresolved';
  const h = homePosix.toLowerCase();
  if (isInside(key, `${h}/.claude/plugins`)) return 'home/.claude/plugins';
  if (isInside(key, `${h}/.claude/projects`)) return 'home/.claude/projects';
  if (isInside(key, `${h}/.claude/plans`)) return 'home/.claude/plans';
  if (isInside(key, `${h}/.claude`)) return 'home/.claude/other';
  if (isInside(key, h)) return 'home/other';
  if (key.startsWith('unc:')) return 'unc';
  if (/^[a-z]:\/(tmp|temp)\b/.test(key) || key.includes('/appdata/local/temp')) return 'temp';
  if (/^[a-z]:/.test(key)) return 'other-drive-path';
  return 'posix-other';
}

/** Session project root: nearest ancestor of the first cwd holding `.git` (dir or file), else the cwd. */
const rootCache = new Map();
function projectRootKey(cwd) {
  const k = truthResolve(cwd);
  if (!k) return null;
  if (rootCache.has(k)) return rootCache.get(k);
  let dir = k;
  let found = null;
  for (let i = 0; i < 64; i++) {
    try {
      if (fs.existsSync(path.join(dir, '.git'))) {
        found = dir;
        break;
      }
    } catch {
      // unreadable — keep walking
    }
    const parent = path.posix.dirname(dir);
    if (parent === dir || /^[a-z]:\/?$/.test(dir)) break;
    dir = parent;
  }
  const out = found ?? k;
  rootCache.set(k, out);
  return out;
}

function existsKey(key) {
  const p = keyToFsPath(key);
  if (!p) return false;
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

// ---------- index.md ancestor check (read-only) ----------

const indexCache = new Map(); // dir key -> {hasIndex, okf}

function keyToFsPath(key) {
  if (!key || key.startsWith('unc:')) return null;
  if (!/^[a-z]:\//.test(key) && !/^[a-z]:$/.test(key)) return null;
  return key;
}

function dirIndexInfo(dirFs) {
  const k = dirFs.toLowerCase();
  if (indexCache.has(k)) return indexCache.get(k);
  let info = { hasIndex: false, okf: false };
  const f = path.join(dirFs, 'index.md');
  try {
    const st = fs.statSync(f);
    if (st.isFile()) {
      const fd = fs.openSync(f, 'r');
      try {
        const buf = Buffer.alloc(Math.min(INDEX_HEAD_BYTES, st.size));
        fs.readSync(fd, buf, 0, buf.length, 0);
        info = { hasIndex: true, okf: buf.toString('utf8').includes('okf_version') };
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch {
    // missing or unreadable — no index
  }
  indexCache.set(k, info);
  return info;
}

/** Nearest ancestor (incl. the folder itself) with index.md; prefers an OKF one. */
function ancestorIndex(key, isFolder) {
  const fsKey = keyToFsPath(key);
  if (!fsKey) return { checked: false };
  let dir = isFolder ? fsKey : path.posix.dirname(fsKey);
  let firstIndex = null;
  let okfIndex = null;
  for (let i = 0; i < 64; i++) {
    const info = dirIndexInfo(dir);
    if (info.hasIndex && firstIndex === null) firstIndex = dir;
    if (info.okf) {
      okfIndex = dir;
      break;
    }
    const parent = path.posix.dirname(dir);
    if (parent === dir || /^[a-z]:\/?$/.test(dir)) break;
    dir = parent;
  }
  return { checked: true, firstIndex, okfIndex };
}

// ---------- shell tokenising ----------

const CD_WORDS = new Set(['cd', 'pushd', 'set-location', 'sl', 'chdir', 'push-location']);

/** Split into words, keeping quote kind; separators become {sep:true}. */
function shellWords(cmd) {
  const out = [];
  let i = 0;
  const n = cmd.length;
  while (i < n) {
    const ch = cmd[i];
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '\n' || ch === ';' || ch === '|' || ch === '(' || ch === ')' || ch === '{' || ch === '}') {
      out.push({ sep: true });
      i++;
      if ((ch === '|') && cmd[i] === '|') i++;
      continue;
    }
    if (ch === '&') {
      out.push({ sep: true });
      i++;
      if (cmd[i] === '&') i++;
      continue;
    }
    let text = '';
    let quote = 'none';
    while (i < n && !/[\s;|&(){}]/.test(cmd[i])) {
      const c = cmd[i];
      if (c === '"' || c === '\'') {
        quote = quote === 'none' ? (c === '"' ? 'double' : 'single') : quote;
        const end = cmd.indexOf(c, i + 1);
        if (end < 0) {
          text += cmd.slice(i + 1);
          i = n;
          break;
        }
        text += cmd.slice(i + 1, end);
        i = end + 1;
        continue;
      }
      text += c;
      i++;
    }
    if (text !== '') out.push({ text, quote });
  }
  return out;
}

const MD_TOKEN = /\.md$/i;

/** .md path tokens of a shell command, with the cd state in effect at each. */
function shellMdTokens(cmd, lineCwd) {
  const words = shellWords(cmd);
  const out = [];
  let cdDir = null; // effective dir after cd(s) in this command (raw-resolved posix, not lowercased)
  let cdRawFirst = null;
  let cdCount = 0;
  let atStart = true;
  let pendingCd = false;
  for (const w of words) {
    if (w.sep) {
      atStart = true;
      pendingCd = false;
      continue;
    }
    if (atStart) {
      atStart = false;
      if (CD_WORDS.has(w.text.toLowerCase())) {
        pendingCd = true;
        continue;
      }
    }
    if (pendingCd) {
      if (/^-/.test(w.text)) continue; // -LiteralPath / -Path / flags
      const base = cdDir ?? lineCwd;
      const exp = toPosix(expandPrefix(w.text));
      cdDir = isAbsLike(exp) ? exp : `${toPosix(base || '').replace(/\/+$/, '')}/${exp}`;
      if (cdRawFirst === null) cdRawFirst = w.text;
      cdCount++;
      pendingCd = false;
      continue;
    }
    // strip trailing punctuation that is not part of a path
    const t = w.text.replace(/[,:]+$/, '');
    if (!MD_TOKEN.test(t)) continue;
    if (/^https?:/i.test(t) || /[*?]/.test(t) || t.includes('=') || t.length > 400) continue;
    out.push({ raw: t, quote: w.quote, cdDir, cdRawFirst, cdCount });
  }
  return out;
}

// ---------- main ----------

function listJsonl(dir) {
  const acc = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let ents;
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile() && e.name.endsWith('.jsonl')) {
        acc.push({ p, mtime: fs.statSync(p).mtimeMs });
      }
    }
  }
  return acc.sort((a, b) => b.mtime - a.mtime);
}

function bump(obj, k, by = 1) {
  obj[k] = (obj[k] ?? 0) + by;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const all = listJsonl(projectsDir);
  const files = all.slice(0, args.max);

  const stats = {
    filesTotal: all.length,
    filesScanned: files.length,
    toolCallsScanned: 0,
    mdAccessesTotal: 0,
    mdAccessesInsideCwd: 0,
    folderAccessesTotal: 0,
    outsideHits: 0,
    outsideMdHits: 0,
    outsideFolderHits: 0,
    unresolvedRelative: 0,
    outsideLineCwdInsideProjectRoot: 0,
    existsByShape: {},
    shellByTool: {},
    byShape: {},
    byTool: {},
    byShapeTool: {},
    byLocation: {},
    byQuote: {},
    serverHandling: {},
    serverHandlingByShape: {},
    shell: {
      commandsScanned: 0,
      commandsWithCd: 0,
      // "outside" = outside both the line's cwd and the session's project root (git root of first cwd)
    commandsWithCdOutsideCwd: 0,
      commandsCdThenRelativeMd: 0,
      commandsCdOutsideThenRelativeMd: 0,
      commandsWithMultipleCd: 0,
    },
    cwdDrift: {
      filesWithCwd: 0,
      filesWithCwdChange: 0,
      filesWithCwdOutsideFirst: 0,
      linesCwdChanged: 0,
      linesCwdOutsideFirst: 0,
    },
    indexCheck: {
      outsideHitsChecked: 0,
      withAncestorIndex: 0,
      withAncestorOkfIndex: 0,
      distinctOkfRoots: 0,
      distinctIndexRoots: 0,
      okfHitsByShapeTool: {},
    },
  };
  const samples = {};
  const okfRoots = new Set();
  const indexRoots = new Set();
  const seenIds = new Set();
  let sessionRootKey = null;

  const record = (hit) => {
    stats.outsideHits++;
    if (hit.isFolder) stats.outsideFolderHits++;
    else stats.outsideMdHits++;
    bump(stats.byShape, hit.shape);
    bump(stats.byTool, hit.tool);
    bump(stats.byShapeTool, `${hit.shape} | ${hit.tool}`);
    bump(stats.byLocation, hit.location);
    if (hit.quote) bump(stats.byQuote, `${hit.tool}:${hit.quote}`);
    bump(stats.serverHandling, hit.server);
    bump(stats.serverHandlingByShape, `${hit.shape} | ${hit.server}`);
    const idx = ancestorIndex(hit.key, hit.isFolder);
    if (idx.checked) {
      stats.indexCheck.outsideHitsChecked++;
      if (idx.firstIndex) {
        stats.indexCheck.withAncestorIndex++;
        indexRoots.add(idx.firstIndex);
      }
      if (idx.okfIndex) {
        stats.indexCheck.withAncestorOkfIndex++;
        bump(stats.indexCheck.okfHitsByShapeTool, `${hit.shape} | ${hit.tool} | ${hit.server}`);
        okfRoots.add(idx.okfIndex);
      }
    }
    bump(stats.existsByShape, `${hit.shape} | ${hit.exists ? 'exists' : 'missing'}`);
    const sampleKey = `${hit.shape} | ${hit.server}`;
    const list = samples[sampleKey] ?? (samples[sampleKey] = []);
    if (list.length < SAMPLES_PER_BUCKET) {
      list.push({ ...hit, ancestorIndex: idx.firstIndex ?? null, ancestorOkf: idx.okfIndex ?? null });
    }
  };

  /** Classify one path access; `dirs` = relative bases in order (cd dir, line cwd). */
  const consider = ({ raw, tool, isFolder, cwd, afterCd, cdDir, quote, command, extra }) => {
    if (typeof raw !== 'string' || raw.trim() === '') return;
    if (isFolder) stats.folderAccessesTotal++;
    else stats.mdAccessesTotal++;
    const key = truthResolve(raw, cdDir, cwd);
    const cwdKey = cwd ? truthResolve(cwd) : null;
    if (key === null) {
      stats.unresolvedRelative++;
      return;
    }
    if (cwdKey && isInside(key, cwdKey)) {
      if (!isFolder) stats.mdAccessesInsideCwd++;
      return;
    }
    if (!cwdKey) return;
    if (sessionRootKey && isInside(key, sessionRootKey)) {
      // Outside the line's cwd but inside the session's project root: cwd drifted into a subfolder.
      stats.outsideLineCwdInsideProjectRoot++;
      return;
    }
    const shape = shapeOf(raw, afterCd);
    const srv = serverResolve(raw, cdDir, cwd);
    const server = srv === null ? 'dropped(null)' : srv === key ? 'resolves-correctly' : 'resolves-wrong';
    record({
      tool,
      shape,
      isFolder,
      raw,
      quote: quote ?? null,
      cwd,
      cdDir: cdDir ?? null,
      key,
      server,
      serverKey: srv,
      location: locationOf(key),
      exists: existsKey(key),
      command: command ? command.slice(0, 300) : undefined,
      ...extra,
    });
  };

  for (const { p: file } of files) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    let firstCwd = null;
    let firstCwdKey = null;
    let prevCwd = null;
    let lineCwd = null;
    let changed = false;
    let outsideFirst = false;
    sessionRootKey = null;
    for (const line of text.split('\n')) {
      if (line.length < 2) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof rec.cwd === 'string' && rec.cwd !== '') {
        lineCwd = rec.cwd;
        if (firstCwd === null) {
          firstCwd = rec.cwd;
          firstCwdKey = truthResolve(rec.cwd);
          sessionRootKey = projectRootKey(rec.cwd);
        } else if (rec.cwd !== prevCwd) {
          stats.cwdDrift.linesCwdChanged++;
          changed = true;
          if (!isInside(truthResolve(rec.cwd), firstCwdKey) && !isInside(truthResolve(rec.cwd), sessionRootKey)) {
            stats.cwdDrift.linesCwdOutsideFirst++;
            outsideFirst = true;
          }
        }
        prevCwd = rec.cwd;
      }
      if (rec.type !== 'assistant') continue;
      const content = rec.message && rec.message.content;
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        if (!b || b.type !== 'tool_use') continue;
        if (b.id) {
          if (seenIds.has(b.id)) continue;
          seenIds.add(b.id);
        }
        stats.toolCallsScanned++;
        const input = b.input || {};
        const name = b.name;
        const cwd = lineCwd;
        if (['Read', 'Edit', 'MultiEdit', 'Write'].includes(name)) {
          const fp = input.file_path;
          if (typeof fp === 'string' && /\.md$/i.test(fp)) {
            consider({ raw: fp, tool: name, isFolder: false, cwd, afterCd: false });
          }
        } else if (name === 'Grep') {
          const gp = input.path;
          if (typeof gp === 'string' && gp !== '') {
            const isMd = /\.md$/i.test(gp);
            const looksFile = /\.[^./\\]+$/.test(gp);
            if (isMd || !looksFile) {
              consider({ raw: gp, tool: 'Grep', isFolder: !isMd, cwd, afterCd: false, extra: { glob: input.glob } });
            }
          }
        } else if (name === 'Glob') {
          const gp = typeof input.path === 'string' && input.path !== '' ? input.path : null;
          const pat = typeof input.pattern === 'string' ? input.pattern : '';
          const patPosix = toPosix(pat);
          const absPat = isAbsLike(toPosix(expandPrefix(pat))) || /^~/.test(pat) || /^(\\\\|\/\/)/.test(pat);
          if (gp) {
            consider({ raw: gp, tool: 'Glob(path)', isFolder: true, cwd, afterCd: false, extra: { pattern: pat } });
          }
          if (absPat || patPosix.split('/').includes('..')) {
            const segs = patPosix.split('/');
            const stat = [];
            for (const s of segs) {
              if (/[*?[\]{}]/.test(s)) break;
              stat.push(s);
            }
            const prefix = stat.join('/') || '/';
            consider({ raw: prefix, tool: 'Glob(pattern)', isFolder: true, cwd, afterCd: false, cdDir: gp, extra: { pattern: pat } });
          }
        } else if (name === 'Bash' || name === 'PowerShell') {
          const cmd = input.command;
          if (typeof cmd !== 'string') continue;
          stats.shell.commandsScanned++;
          const toks = shellMdTokens(cmd, cwd);
          const words = shellWords(cmd);
          // cd stats for this command
          let cds = 0;
          let cdOutside = false;
          let atStart = true;
          let pending = false;
          let dir = cwd;
          const cwdKey = cwd ? truthResolve(cwd) : null;
          for (const w of words) {
            if (w.sep) {
              atStart = true;
              pending = false;
              continue;
            }
            if (atStart) {
              atStart = false;
              if (CD_WORDS.has(w.text.toLowerCase())) {
                pending = true;
                continue;
              }
            }
            if (pending && !/^-/.test(w.text)) {
              cds++;
              const k = truthResolve(w.text, dir);
              if (k && cwdKey && !isInside(k, cwdKey) && !isInside(k, sessionRootKey)) cdOutside = true;
              dir = k ?? dir;
              pending = false;
            }
          }
          bump(stats.shellByTool, `${name}:commands`);
          if (cds > 0) bump(stats.shellByTool, `${name}:withCd`);
          if (cdOutside) bump(stats.shellByTool, `${name}:cdOutsideCwd`);
          if (cds > 0) stats.shell.commandsWithCd++;
          if (cds > 1) stats.shell.commandsWithMultipleCd++;
          if (cdOutside) stats.shell.commandsWithCdOutsideCwd++;
          const relAfterCd = toks.some((t) => t.cdCount > 0 && !isAbsLike(toPosix(expandPrefix(t.raw))) && !/^(\\\\|\/\/)/.test(t.raw));
          if (relAfterCd) stats.shell.commandsCdThenRelativeMd++;
          if (relAfterCd && cdOutside) stats.shell.commandsCdOutsideThenRelativeMd++;
          for (const t of toks) {
            const relative = !isAbsLike(toPosix(expandPrefix(t.raw))) && !/^(\\\\|\/\/)/.test(t.raw);
            consider({
              raw: t.raw,
              tool: name,
              isFolder: false,
              cwd,
              afterCd: relative && t.cdCount > 0,
              cdDir: t.cdDir,
              quote: t.quote,
              command: cmd,
            });
          }
        }
      }
    }
    if (firstCwd !== null) stats.cwdDrift.filesWithCwd++;
    if (changed) stats.cwdDrift.filesWithCwdChange++;
    if (outsideFirst) stats.cwdDrift.filesWithCwdOutsideFirst++;
  }

  stats.indexCheck.distinctOkfRoots = okfRoots.size;
  stats.indexCheck.distinctIndexRoots = indexRoots.size;

  const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : 0);
  const shapePct = {};
  for (const [k, v] of Object.entries(stats.byShape)) shapePct[k] = pct(v, stats.outsideHits);

  const out = {
    generatedAt: new Date().toISOString(),
    note: 'Contains real local paths — tmp/ only, never commit or quote.',
    stats,
    shapePct,
    okfRoots: [...okfRoots],
    indexRoots: [...indexRoots],
    samples,
  };
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2), 'utf8');
  process.stderr.write(`scanned ${stats.filesScanned}/${stats.filesTotal} files, ${stats.outsideHits} outside hits → ${outFile}\n`);
  process.exit(0);
}

try {
  main();
} catch (err) {
  process.stderr.write(`scan-transcript-paths error: ${err.stack || err.message}\n`);
  process.exit(1);
}
