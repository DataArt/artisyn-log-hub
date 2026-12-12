#!/usr/bin/env node
'use strict';
/**
 * PoC measurements for the core.js build (run build-core.js and build-core.js --trace first).
 *
 * Usage (from this folder): node measure.js [runs] [baselineBuild] [coreBuild]
 *   runs           measured runs per case and build (default 20, 3 warm-up rounds discarded)
 *   baselineBuild  today's build (default ../../../hook/build)
 *   coreBuild      the PoC build (default ./out/min)
 *
 * 1. tarball: gzip -9 size of a ustar archive of the shipped files of each build (top-level *.js,
 *    wasm/*, version.json, package.json — no maps), same header format as build-hooks-installer.js.
 * 2. FR-4: runs the per-tool-call events against ./out/trace with LH_TRACE_CORE=1 and prints which
 *    core.js modules were evaluated.
 * 3. start-up: `--self-check` of every entry and a real lifecycle-hook PostToolUse, round-robin
 *    between the two builds, median / p90 ms. Writes results/measure-<os>-node<v>.json.
 *
 * Everything it writes stays under ./work/ and ./results/ (gitignored). Throw-away git repo,
 * isolated HOME, no server config — nothing leaves the machine.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync, execFileSync } = require('child_process');

const RUNS = Number(process.argv[2]) || 20;
const WARMUP = 3;
const BASE = path.resolve(process.argv[3] || path.join(__dirname, '..', '..', '..', 'hook', 'build'));
const CORE = path.resolve(process.argv[4] || path.join(__dirname, 'out', 'min'));
const TRACE = path.join(__dirname, 'out', 'trace');
const WORK = path.join(__dirname, 'work');
const RESULTS = path.join(__dirname, 'results');

function freshDir(dir) {
  const abs = path.resolve(dir);
  if (!abs.startsWith(WORK + path.sep)) throw new Error(`refusing to touch ${abs}`);
  fs.rmSync(abs, { recursive: true, force: true });
  fs.mkdirSync(abs, { recursive: true });
  return abs;
}

// ---------- 1. tarball ----------
function octal(n, w) { return n.toString(8).padStart(w - 1, '0') + '\0'; }
function header(name, size) {
  const buf = Buffer.alloc(512, 0);
  Buffer.from(name).copy(buf, 0, 0, 100);
  Buffer.from(octal(0o644, 8)).copy(buf, 100);
  Buffer.from(octal(0, 8)).copy(buf, 108);
  Buffer.from(octal(0, 8)).copy(buf, 116);
  Buffer.from(octal(size, 12)).copy(buf, 124);
  Buffer.from(octal(0, 12)).copy(buf, 136);
  buf[156] = 0x30;
  Buffer.from('ustar\0').copy(buf, 257);
  Buffer.from('00').copy(buf, 263);
  buf.fill(0x20, 148, 156);
  let c = 0;
  for (let i = 0; i < 512; i++) c += buf[i];
  Buffer.from(octal(c, 7) + '\0').copy(buf, 148);
  return buf;
}
function shipped(dir) {
  const files = fs.readdirSync(dir).filter((n) => /\.js$|^version\.json$|^package\.json$/.test(n)).sort();
  const wasm = fs.readdirSync(path.join(dir, 'wasm')).sort().map((n) => `wasm/${n}`);
  return [...files, ...wasm];
}
function tarSize(dir) {
  const parts = [];
  let raw = 0;
  let js = 0;
  for (const rel of shipped(dir)) {
    let d = fs.readFileSync(path.join(dir, rel));
    if (rel.endsWith('.js')) {
      d = Buffer.from(d.toString('utf8').replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '\n'));
      js += d.length;
    }
    raw += d.length;
    parts.push(header(`scripts/${rel}`, d.length), d);
    const pad = 512 - (d.length % 512);
    if (pad < 512) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(1024));
  return { files: shipped(dir).length, rawBytes: raw, jsBytes: js, gzipBytes: zlib.gzipSync(Buffer.concat(parts), { level: 9 }).length };
}

// ---------- fixtures ----------
function baseEnv(home) {
  const keep = ['PATH', 'Path', 'SystemRoot', 'windir', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'SystemDrive'];
  const env = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  return { ...env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') };
}
/** A throw-away git repo with the build installed in the user layout. Returns { project, scripts, home }. */
function install(name, build) {
  const root = freshDir(path.join(WORK, name));
  const project = path.join(root, 'project');
  const home = path.join(root, 'home');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  try { execFileSync('git', ['init', '-q'], { cwd: project }); } catch { /* slim images have no git: the hook still runs */ }
  fs.writeFileSync(path.join(project, 'a.txt'), 'hello\n');
  const scripts = path.join(project, '.artisyn', 'marketplace', 'plugins', 'log-hub-hooks', 'scripts');
  fs.cpSync(build, scripts, { recursive: true, filter: (s) => !s.endsWith('.map') });
  return { project, scripts, home };
}
function payload(project, event, extra = {}) {
  return JSON.stringify({
    hook_event_name: event, session_id: '00000000-0000-4000-8000-000000000001', cwd: project,
    tool_name: 'Read', tool_use_id: 'toolu_poc', tool_input: { file_path: path.join(project, 'a.txt') },
    ...extra,
  });
}
function run(fx, script, argv, input, env = {}) {
  const t = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [path.join(fx.scripts, script), ...argv], {
    cwd: fx.project, env: { ...baseEnv(fx.home), ...env }, input: input || '', encoding: 'utf8', windowsHide: true,
  });
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  if (r.status !== 0) throw new Error(`${script} ${argv.join(' ')} exited ${r.status}: ${r.stderr}`);
  return { ms, stderr: r.stderr, stdout: r.stdout };
}

// ---------- 2. FR-4 trace ----------
function traceCases(fx) {
  const ps = { tool_name: 'PowerShell', permission_mode: 'bypassPermissions', tool_input: { command: 'git status' } };
  return [
    ['lifecycle-hook.js', 'PostToolUse', payload(fx.project, 'PostToolUse')],
    ['lifecycle-hook.js', 'PostToolUseFailure', payload(fx.project, 'PostToolUseFailure')],
    ['lifecycle-hook.js', 'PermissionRequest', payload(fx.project, 'PermissionRequest')],
    ['telemetry-hook.js', 'PreToolUse', payload(fx.project, 'PreToolUse')],
    ['tool-wrap-powershell.js', 'PreToolUse(PowerShell)', payload(fx.project, 'PreToolUse', ps)],
  ];
}
function fr4() {
  if (!fs.existsSync(TRACE)) return { skipped: 'no ./out/trace — run node build-core.js --trace' };
  const fx = install('trace', TRACE);
  const out = {};
  for (const [script, label, input] of traceCases(fx)) {
    const r = run(fx, script, [], input, { LH_TRACE_CORE: '1' });
    const mods = [...new Set(r.stderr.split(/\r?\n/).filter((l) => l.startsWith('[core] ')).map((l) => l.slice(7)))];
    const heavy = mods.filter((m) => /web-tree-sitter|tree-sitter|shell-parsers|js-yaml|okf-|skill-catalog|harness-snapshot/.test(m));
    out[`${script} ${label}`] = { modules: mods.length, heavy, list: mods };
  }
  return out;
}

// ---------- 3. start-up ----------
function stats(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { median: +q(0.5).toFixed(1), p90: +q(0.9).toFixed(1) };
}
function bench() {
  const fxs = { base: install('base', BASE), core: install('core', CORE) };
  const entries = fs.readdirSync(BASE).filter((n) => n.endsWith('.js')).sort();
  const cases = entries.map((e) => [e, ['--self-check'], null]);
  cases.push(['lifecycle-hook.js', [], 'PostToolUse']);
  const res = {};
  for (const [script, argv, event] of cases) {
    const key = event ? `${script} ${event}` : `${script} --self-check`;
    const times = { base: [], core: [] };
    for (let i = 0; i < WARMUP + RUNS; i++) {
      for (const b of i % 2 ? ['core', 'base'] : ['base', 'core']) {
        const fx = fxs[b];
        const r = run(fx, script, argv, event ? payload(fx.project, event) : null);
        if (i >= WARMUP) times[b].push(r.ms);
      }
    }
    res[key] = { base: stats(times.base), core: stats(times.core) };
    process.stderr.write(`${key.padEnd(44)} base ${res[key].base.median} / ${res[key].base.p90}   core ${res[key].core.median} / ${res[key].core.p90}\n`);
  }
  return res;
}

function main() {
  fs.mkdirSync(WORK, { recursive: true });
  fs.mkdirSync(RESULTS, { recursive: true });
  const out = {
    node: process.version, platform: process.platform, runs: RUNS,
    tarball: { base: tarSize(BASE), core: tarSize(CORE) },
    fr4: fr4(),
  };
  process.stderr.write(`${JSON.stringify({ tarball: out.tarball }, null, 2)}\n`);
  for (const [k, v] of Object.entries(out.fr4)) process.stderr.write(`FR-4 ${k}: ${v.modules} modules, heavy: [${(v.heavy || []).join(', ')}]\n`);
  out.startup = bench();
  const tag = process.env.MEASURE_TAG ? `-${process.env.MEASURE_TAG}` : '';
  const file = path.join(RESULTS, `measure-${process.platform}-node${process.version.slice(1)}${tag}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
  process.stderr.write(`written ${path.relative(__dirname, file)}\n`);
}

main();
