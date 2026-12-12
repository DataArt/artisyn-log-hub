#!/usr/bin/env node
'use strict';
/**
 * Start-up benchmark of the bundled hook with and without Node's on-disk compile cache
 * (`module.enableCompileCache`, Node >= 22.1).
 *
 * Usage (from this folder, after `npm run build` in hook/):
 *   node bench.js [runs] [buildDir]
 *     runs      measured runs per case (default 30; 3 warm-up rounds are discarded)
 *     buildDir  a hook build (default ../../../hook/build)
 *
 * Variants (each case runs round-robin across them):
 *   plain         `node <entry>` — today's hook
 *   env-warm      plain + NODE_COMPILE_CACHE=<dir> (warm) — upper bound, NOT shippable as is
 *   launcher-warm `<entry>` is a 3-line launcher that calls module.enableCompileCache(<dir>) and
 *                 requires `<entry>.bundle.js` (the unchanged bundle) — the shippable shape
 *   launcher-cold the launcher with an empty cache dir each run — the first run after an upgrade
 *
 * Cases: `--self-check` of every entry, and a real `PostToolUse` event of `lifecycle-hook.js` (the
 * hook Claude Code starts after every tool call) in a throw-away git repo, isolated HOME, no
 * server config (nothing leaves the machine).
 *
 * Everything it writes stays under ./work/ (gitignored) and ./results/.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const RUNS = Number(process.argv[2]) || 30;
const WARMUP = 3;
const BUILD = path.resolve(process.argv[3] || path.join(__dirname, '..', '..', '..', 'hook', 'build'));
const WORK = path.join(__dirname, 'work');
const RESULTS = path.join(__dirname, 'results');

/** Creates a folder this script owns (always under ./work), refusing anything outside it. */
function freshDir(dir) {
  const abs = path.resolve(dir);
  if (!abs.startsWith(WORK + path.sep)) throw new Error(`refusing to touch ${abs}`);
  fs.rmSync(abs, { recursive: true, force: true });
  fs.mkdirSync(abs, { recursive: true });
  return abs;
}

/** Copies the build (without source maps) into `dest`. */
function copyBuild(dest) {
  fs.cpSync(BUILD, dest, { recursive: true, filter: (src) => !src.endsWith('.map') });
}

/** Entry points = top-level *.js files of the build. */
function entries() {
  return fs.readdirSync(BUILD).filter((f) => f.endsWith('.js')).sort();
}

const LAUNCHER = (entry) => `#!/usr/bin/env node
'use strict';
// PoC launcher: compile cache for the bundle (Node >= 22.1), fail-open.
try {
  const m = require('module');
  if (typeof m.enableCompileCache === 'function') {
    m.enableCompileCache(require('path').join(require('os').homedir(), '.artisyn', 'compile-cache'));
  }
} catch { /* no cache, same behaviour */ }
require('./${entry.replace(/\.js$/, '.bundle.js')}');
`;

/** Builds the launcher variant: every entry renamed to *.bundle.js, a launcher under the old name. */
function makeLauncherCopy(dest) {
  copyBuild(dest);
  for (const e of entries()) {
    fs.renameSync(path.join(dest, e), path.join(dest, e.replace(/\.js$/, '.bundle.js')));
    fs.writeFileSync(path.join(dest, e), LAUNCHER(e), 'utf8');
  }
}

/** Minimal env: OS basics only, so the benchmarking session's own hook/OTEL env does not leak in. */
function baseEnv(home) {
  const keep = ['PATH', 'Path', 'SystemRoot', 'windir', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'SystemDrive'];
  const env = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  Object.assign(env, {
    HOME: home, USERPROFILE: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
  });
  return env;
}

function median(a) { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }
function p90(a) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * 0.9))]; }

function timeRun(file, args, opts) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [file, ...args], { ...opts, windowsHide: true, encoding: 'utf8' });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  if (r.status !== 0) throw new Error(`${file} ${args.join(' ')} exited ${r.status}: ${r.stderr}`);
  return ms;
}

function main() {
  if (!fs.existsSync(BUILD)) throw new Error(`no build at ${BUILD} — run npm run build in hook/`);
  fs.mkdirSync(WORK, { recursive: true });
  fs.mkdirSync(RESULTS, { recursive: true });

  const plainDir = freshDir(path.join(WORK, 'plain'));
  copyBuild(plainDir);
  const launchDir = freshDir(path.join(WORK, 'launcher'));
  makeLauncherCopy(launchDir);

  const home = freshDir(path.join(WORK, 'home'));
  const coldHome = freshDir(path.join(WORK, 'home-cold'));
  const envCache = freshDir(path.join(WORK, 'env-cache'));
  const project = freshDir(path.join(WORK, 'project'));
  fs.writeFileSync(path.join(project, 'a.txt'), 'x\n');
  let hasGit = true;
  try {
    execFileSync('git', ['init', '-q'], { cwd: project, stdio: 'ignore' });
    execFileSync('git', ['-c', 'user.name=poc', '-c', 'user.email=poc@example.invalid', 'add', '.'], { cwd: project, stdio: 'ignore' });
    execFileSync('git', ['-c', 'user.name=poc', '-c', 'user.email=poc@example.invalid', 'commit', '-qm', 'init'], { cwd: project, stdio: 'ignore' });
  } catch {
    hasGit = false; // e.g. a slim Docker image: only the --self-check cases run
  }

  const env = baseEnv(home);
  const payload = JSON.stringify({
    hook_event_name: 'PostToolUse', session_id: '00000000-0000-4000-8000-000000000001', cwd: project,
    tool_name: 'Read', tool_use_id: 'toolu_poc', tool_input: { file_path: path.join(project, 'a.txt') },
    tool_response: { ok: true },
  });

  const variants = {
    plain: (entry) => ({ file: path.join(plainDir, entry), env }),
    'env-warm': (entry) => ({ file: path.join(plainDir, entry), env: { ...env, NODE_COMPILE_CACHE: envCache } }),
    'launcher-warm': (entry) => ({ file: path.join(launchDir, entry), env }),
    'launcher-cold': (entry) => {
      fs.rmSync(path.join(coldHome, '.artisyn', 'compile-cache'), { recursive: true, force: true });
      return { file: path.join(launchDir, entry), env: { ...baseEnv(coldHome) } };
    },
  };

  const cases = [
    ...entries().map((e) => ({ name: `${e} --self-check`, entry: e, args: ['--self-check'], input: '' })),
    ...(hasGit ? [{ name: 'lifecycle-hook.js PostToolUse', entry: 'lifecycle-hook.js', args: [], input: payload }] : []),
  ];

  const out = { node: process.version, platform: `${os.platform()} ${os.arch()}`, runs: RUNS, cases: [] };
  for (const c of cases) {
    const times = Object.fromEntries(Object.keys(variants).map((v) => [v, []]));
    for (let i = 0; i < WARMUP + RUNS; i++) {
      for (const [name, make] of Object.entries(variants)) {
        const { file, env: e } = make(c.entry);
        const ms = timeRun(file, c.args, { env: e, cwd: project, input: c.input });
        if (i >= WARMUP) times[name].push(ms);
      }
    }
    const row = { case: c.name };
    for (const [name, t] of Object.entries(times)) row[name] = { median: +median(t).toFixed(1), p90: +p90(t).toFixed(1) };
    out.cases.push(row);
    const fmt = (v) => `${row[v].median.toFixed(1)}/${row[v].p90.toFixed(1)}`;
    process.stdout.write(`${c.name.padEnd(42)} plain ${fmt('plain')}  env-warm ${fmt('env-warm')}  ` +
      `launcher-warm ${fmt('launcher-warm')}  launcher-cold ${fmt('launcher-cold')}\n`);
  }

  const cacheDir = path.join(home, '.artisyn', 'compile-cache');
  let cacheBytes = 0;
  let cacheFiles = 0;
  const walk = (d) => { for (const x of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, x.name);
    if (x.isDirectory()) walk(p); else { cacheFiles++; cacheBytes += fs.statSync(p).size; }
  } };
  if (fs.existsSync(cacheDir)) walk(cacheDir);
  out.launcherCache = { files: cacheFiles, kib: Math.round(cacheBytes / 1024) };
  process.stdout.write(`launcher cache: ${cacheFiles} files, ${out.launcherCache.kib} KiB\n`);

  const file = path.join(RESULTS, `bench-${process.platform}-node${process.versions.node}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2), 'utf8');
  process.stdout.write(`written ${path.relative(__dirname, file)}\n`);
  process.exit(0);
}

try {
  main();
} catch (err) {
  process.stderr.write(`bench failed: ${err.message}\n`);
  process.exit(1);
}
