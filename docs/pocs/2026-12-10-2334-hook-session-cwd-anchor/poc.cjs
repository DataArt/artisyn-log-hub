'use strict';
/**
 * PoC driver: builds two sandbox "worlds" (current hook vs hook + fix prototype) under ./work/,
 * each with a harness repo that has the hook installed repo-locally, a linked worktree of it and a
 * sibling app repo without a hook; runs the REAL installed scripts against them with a fake home and
 * prints what the hook sends / where it writes. Exits 1 when an expectation for the fixed hook fails.
 *
 * Never touches the real home: HOME, USERPROFILE and CLAUDE_CONFIG_DIR point into ./work/. Never
 * deletes anything; each run gets a fresh ./work/run-<timestamp>/ folder (clean ./work/ by hand).
 */
const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const POC_DIR = __dirname;
const REPO_ROOT = path.resolve(POC_DIR, '..', '..', '..');
const HOOK_SRC = path.join(REPO_ROOT, 'hook', '.claude', 'telemetry_tool');
const SESSION_ID = '11111111-2222-4333-8444-555555555555';
const failures = [];

function check(label, ok, detail) {
  if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  return ok;
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function slug(p) {
  return path.resolve(p).replace(/[^a-zA-Z0-9-]/g, '-');
}

/** Copy the hook source (top-level files) into `<root>/.artisyn/marketplace/plugins/log-hub-hooks/scripts`. */
function installHook(harness, withFix) {
  const dest = path.join(harness, '.artisyn', 'marketplace', 'plugins', 'log-hub-hooks', 'scripts');
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(HOOK_SRC, { withFileTypes: true })) {
    if (e.isFile()) fs.copyFileSync(path.join(HOOK_SRC, e.name), path.join(dest, e.name));
  }
  if (withFix) {
    fs.copyFileSync(path.join(POC_DIR, 'fix', 'session-cwd.js'), path.join(dest, 'session-cwd.js'));
    patchTelemetryHook(path.join(dest, 'telemetry-hook.js'));
  }
  return dest;
}

/** The two-line entry-point change the fix needs in telemetry-hook.js (anchors must exist). */
function patchTelemetryHook(file) {
  let s = fs.readFileSync(file, 'utf8');
  const nl = s.includes('\r\n') ? '\r\n' : '\n';
  const edits = [
    ['    const cwd = input.cwd || null;',
      `    const sessionCwdInfo = require('./session-cwd').resolveSessionCwd(input.cwd || null);${nl}`
      + '    const cwd = sessionCwdInfo.cwd;'],
  ];
  for (const [from, to] of edits) {
    if (s.split(from).length !== 2) throw new Error(`patch anchor not found exactly once in telemetry-hook.js: ${from.trim()}`);
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}

function makeWorld(runDir, name, withFix) {
  const world = path.join(runDir, name);
  const harness = path.join(world, 'harness-repo');
  const worktree = path.join(world, 'harness-wt');
  const app = path.join(world, 'app-repo-1');
  for (const [dir, remote] of [[harness, 'harness-repo'], [app, 'app-repo-1']]) {
    fs.mkdirSync(dir, { recursive: true });
    git(['init', '-q', '-b', 'main'], dir);
    git(['remote', 'add', 'origin', `https://example.invalid/org/${remote}.git`], dir);
  }
  fs.mkdirSync(path.join(harness, 'src'), { recursive: true });
  git(['-c', 'user.name=poc', '-c', 'user.email=poc@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init'], harness);
  git(['worktree', 'add', '-q', '-b', 'feature', worktree], harness);
  const configDir = path.join(harness, '.artisyn', 'config');
  fs.mkdirSync(configDir, { recursive: true });
  // No server, no OTEL receiver, no background upload: the PoC never opens a socket or spawns a daemon.
  fs.writeFileSync(path.join(configDir, 'log-hub.json'),
    JSON.stringify({ otelEnabled: false, sendLogsOnPromptEnabled: false }, null, 2) + '\n');
  const scripts = installHook(harness, withFix);
  return { world, harness, worktree, app, scripts };
}

function seedClaudeProjects(home, w) {
  const projects = path.join(home, '.claude', 'projects');
  // The session's own transcript, where Claude Code writes it: the LAUNCH dir's slug folder.
  const own = path.join(projects, slug(w.harness));
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, `${SESSION_ID}.jsonl`),
    JSON.stringify({ type: 'user', sessionId: SESSION_ID, cwd: w.harness }) + '\n');
  // AC-3: an earlier, unrelated session started directly in the app repo (no hook there).
  const other = path.join(projects, slug(w.app));
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'other-session.jsonl'),
    JSON.stringify({ type: 'user', sessionId: 'other-session', cwd: w.app }) + '\n');
}

function childEnv(home, extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(ARTISYN_|CLAUDE_|OTEL_|GIT_)/.test(k)) continue;
    env[k] = v;
  }
  return { ...env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), ...extra };
}

function probe(w, variant, cwd, env) {
  const r = spawnSync(process.execPath, [path.join(POC_DIR, 'probe.cjs'), w.scripts, variant, SESSION_ID],
    { cwd, env, encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) throw new Error(`probe ${variant} failed: ${r.stderr || r.error}`);
  return JSON.parse(r.stdout);
}

/** Run the real installed telemetry-hook.js (UserPromptSubmit) with the session cwd in the app repo. */
function runPromptHook(w, cwd, env) {
  const payload = { hook_event_name: 'UserPromptSubmit', session_id: SESSION_ID, cwd, prompt: 'fix the bug',
    transcript_path: path.join(env.CLAUDE_CONFIG_DIR, 'projects', slug(w.harness), `${SESSION_ID}.jsonl`) };
  const r = spawnSync(process.execPath, [path.join(w.scripts, 'telemetry-hook.js')],
    { cwd, env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) throw new Error(`telemetry-hook.js exited ${r.status}: ${r.stderr}`);
  return r;
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out;
}

function lastPromptStart(harness) {
  let last = null;
  for (const f of walkFiles(path.join(harness, '.artisyn', 'ai_work_dir'))) {
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      if (!line.includes('"prompt_start"')) continue;
      try { last = JSON.parse(line); } catch { /* not a JSON line */ }
    }
  }
  return last;
}

/** JS port of server/src/logs/artisyn-extractor.ts `extractRepoUrls` (the repos a log is linked to). */
function extractRepoUrls(lines) {
  const seen = new Set();
  for (const rec of lines) {
    const g = rec && rec.git && typeof rec.git === 'object' ? rec.git : null;
    const repo = g ? g.repo : rec.git === null ? rec.cwd : undefined;
    if (typeof repo === 'string' && repo !== '') seen.add(repo);
  }
  return [...seen];
}

function promptHookReport(w, env) {
  runPromptHook(w, w.app, env);
  const ps = lastPromptStart(w.harness);
  const hookLog = path.join(w.harness, '.artisyn', 'ai_work_dir', 'hook.log');
  return {
    appRepoHasArtisynDir: fs.existsSync(path.join(w.app, '.artisyn')),
    appRepoFiles: walkFiles(path.join(w.app, '.artisyn')).map((f) => path.relative(w.app, f)),
    harnessHookLogHasPromptLine: fs.existsSync(hookLog) && fs.readFileSync(hookLog, 'utf8').includes('UserPromptSubmit received'),
    promptStart: ps ? { git: ps.git, cwd: ps.cwd } : null,
    linkedRepos: ps ? extractRepoUrls([ps]) : [],
  };
}

function main() {
  const runDir = path.join(POC_DIR, 'work', `run-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  if (fs.existsSync(runDir)) throw new Error(`run dir already exists: ${runDir}`);
  fs.mkdirSync(runDir, { recursive: true });
  const home = path.join(runDir, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });

  const cur = makeWorld(runDir, 'world-current', false);
  const fix = makeWorld(runDir, 'world-fixed', true);
  seedClaudeProjects(home, cur);
  seedClaudeProjects(home, fix);

  const result = {};
  const envFor = (w, extra) => childEnv(home, { CLAUDE_PROJECT_DIR: w.harness, ...extra });

  // S1 — launched in the harness repo, cd'd into the sibling app repo (the bug).
  result.S1_moved = {
    current: { probe: probe(cur, 'current', cur.app, envFor(cur)), promptHook: promptHookReport(cur, envFor(cur)) },
    fixed: { probe: probe(fix, 'fixed', fix.app, envFor(fix)), promptHook: promptHookReport(fix, envFor(fix)) },
  };
  const f1 = result.S1_moved.fixed;
  const harnessRemote = 'https://example.invalid/org/harness-repo.git';
  check('S1 fixed: register accepted by receiver', f1.probe.register.receiverAccepts);
  check('S1 fixed: upload job accepted by receiver', f1.probe.job.receiverAccepts);
  check('S1 fixed: register repo is the harness remote', f1.probe.register.repo === harnessRemote, f1.probe.register.repo);
  check('S1 fixed: hook work dir in harness', f1.probe.workDir.startsWith(fix.harness), f1.probe.workDir);
  check('S1 fixed: transcript found via harness slug', f1.probe.transcriptFound);
  check('S1 fixed: app slug folder not scanned', !f1.probe.slugDirs.includes(slug(fix.app)), f1.probe.slugDirs.join(','));
  check('S1 fixed: app repo got no .artisyn/', !f1.promptHook.appRepoHasArtisynDir, f1.promptHook.appRepoFiles.join(','));
  check('S1 fixed: hook.log line in harness', f1.promptHook.harnessHookLogHasPromptLine);
  check('S1 fixed: prompt_start git.repo = harness', f1.promptHook.promptStart && f1.promptHook.promptStart.git.repo === harnessRemote);
  check('S1 fixed: server links the session to the harness only',
    JSON.stringify(f1.promptHook.linkedRepos) === JSON.stringify([harnessRemote]), f1.promptHook.linkedRepos.join(','));

  // S2 — regression: never left the harness (a subfolder of it). Fixed must equal current.
  const s2c = probe(cur, 'current', path.join(cur.harness, 'src'), envFor(cur));
  const s2f = probe(fix, 'fixed', path.join(fix.harness, 'src'), envFor(fix));
  result.S2_stayed = { current: s2c, fixed: s2f };
  // Two sandboxes differ only by their folder: mask it (also in slug form) and the path-derived repoKey hash.
  const strip = (o, w) => JSON.parse(JSON.stringify({ ...o, variant: null, info: null, register: { ...o.register, repoKey: null } })
    .split(JSON.stringify(w.world).slice(1, -1)).join('<world>')
    .split(`-${path.basename(w.world)}-`).join('-<world>-'));
  check('S2 fixed == current when the session stays in the harness',
    JSON.stringify(strip(s2c, cur)) === JSON.stringify(strip(s2f, fix)));

  // S3 — launched in a linked worktree of the harness, then cd'd into the app repo.
  const wtEnv = (w) => childEnv(home, { CLAUDE_PROJECT_DIR: w.worktree });
  const s3f = probe(fix, 'fixed', fix.app, wtEnv(fix));
  const s3n = probe(fix, 'naive', fix.app, wtEnv(fix));
  result.S3_worktree_moved = { fixed: s3f, naive_install_root_git_context: s3n };
  check('S3 fixed: worktreeRoot is the launch worktree', s3f.git && path.resolve(s3f.git.worktreeRoot) === path.resolve(fix.worktree), s3f.git && s3f.git.worktreeRoot);
  check('S3 fixed: branch is the worktree branch', s3f.git && s3f.git.branch === 'feature', s3f.git && s3f.git.branch);
  check('S3 fixed: register accepted', s3f.register.receiverAccepts);

  // S4 — ARTISYN_PROJECT_ROOT set to the harness, cwd leaves it.
  const s4f = probe(fix, 'fixed', fix.app, envFor(fix, { ARTISYN_PROJECT_ROOT: fix.harness }));
  result.S4_override_moved = { fixed: s4f };
  check('S4 fixed: register accepted with ARTISYN_PROJECT_ROOT', s4f.register.receiverAccepts);
  check('S4 fixed: work dir in harness', s4f.workDir.startsWith(fix.harness), s4f.workDir);

  // S5 — regression: launched in and kept in the linked worktree. Fixed must equal current.
  const s5c = probe(cur, 'current', cur.worktree, wtEnv(cur));
  const s5f = probe(fix, 'fixed', fix.worktree, wtEnv(fix));
  result.S5_worktree_stayed = { current: s5c, fixed: s5f };
  check('S5 fixed == current when the session stays in its worktree',
    JSON.stringify(strip(s5c, cur)) === JSON.stringify(strip(s5f, fix)));

  const text = JSON.stringify({ result, failures }, null, 2).split(JSON.stringify(runDir).slice(1, -1)).join('<run>');
  fs.writeFileSync(path.join(runDir, 'result.json'), text + '\n');

  const c1 = result.S1_moved.current;
  const row = (label, a, b) => process.stdout.write(`${label.padEnd(44)} | ${String(a).padEnd(26)} | ${b}\n`);
  process.stdout.write('\nS1 — launched in harness-repo, cd into app-repo-1\n');
  row('', 'current hook', 'hook + fix');
  row('register gitRoot', path.basename(c1.probe.register.gitRoot), path.basename(f1.probe.register.gitRoot));
  row('receiver accepts register', c1.probe.register.receiverAccepts, f1.probe.register.receiverAccepts);
  row('job gitRoot', path.basename(c1.probe.job.gitRoot), path.basename(f1.probe.job.gitRoot));
  row('receiver accepts upload job', c1.probe.job.receiverAccepts, f1.probe.job.receiverAccepts);
  row('hook work dir (hook.log, state)', path.relative(runDir, c1.probe.workDir).split(path.sep).slice(1).join('/'),
    path.relative(runDir, f1.probe.workDir).split(path.sep).slice(1).join('/'));
  row('app-repo-1/.artisyn created (real hook run)', c1.promptHook.appRepoHasArtisynDir, f1.promptHook.appRepoHasArtisynDir);
  const shortSlug = (w) => (d) => d.split(`-${path.basename(w.world)}-`).pop();
  row('slug folders scanned', c1.probe.slugDirs.map(shortSlug(cur)).join(','), f1.probe.slugDirs.map(shortSlug(fix)).join(','));
  row('own transcript found by slug lookup', c1.probe.transcriptFound, f1.probe.transcriptFound);
  row('prompt_start git.repo', c1.promptHook.promptStart && c1.promptHook.promptStart.git.repo.split('/').pop(),
    f1.promptHook.promptStart && f1.promptHook.promptStart.git.repo.split('/').pop());
  row('repos the server links (extractRepoUrls)', c1.promptHook.linkedRepos.map((r) => r.split('/').pop()).join(','),
    f1.promptHook.linkedRepos.map((r) => r.split('/').pop()).join(','));
  process.stdout.write('\nS3 — launched in linked worktree harness-wt (branch feature), cd into app-repo-1\n');
  row('', 'naive: git in install root', 'fix: git in launch dir');
  row('git.worktreeRoot', path.basename(s3n.git.worktreeRoot), path.basename(s3f.git.worktreeRoot));
  row('git.branch', s3n.git.branch, s3f.git.branch);
  process.stdout.write(`\nS2 (stayed in harness) fixed == current: ${!failures.some((f) => f.startsWith('S2'))}\n`);
  process.stdout.write(`S4 (ARTISYN_PROJECT_ROOT) fixed register accepted: ${s4f.register.receiverAccepts}\n`);
  process.stdout.write(`S5 (stayed in worktree) fixed == current: ${!failures.some((f) => f.startsWith('S5'))}\n`);
  process.stdout.write(`\nresult: <run>/result.json (run dir: work/${path.basename(runDir)})\n`);
  if (failures.length) {
    process.stdout.write(`\nFAILED expectations for the fixed hook:\n - ${failures.join('\n - ')}\n`);
    process.exit(1);
  }
  process.stdout.write('\nAll expectations for the fixed hook hold.\n');
  process.exit(0);
}

try {
  main();
} catch (err) {
  process.stderr.write(`poc error: ${err.stack || err.message}\n`);
  process.exit(1);
}
