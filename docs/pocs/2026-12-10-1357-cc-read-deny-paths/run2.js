'use strict';
// PoC part 2: in a session started in a repo subdirectory and in a linked git worktree,
// (a) what a SessionStart hook sees as CLAUDE_PROJECT_DIR / stdin cwd, and
// (b) which `.claude/settings.local.json` (main checkout vs worktree) applies a Read deny rule.
// Everything is created under <repo>/tmp/poc-read-deny/; nothing is written outside the repo.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..', '..');
const WORK = path.join(REPO, 'tmp', 'poc-read-deny');
const MARKER = 'MARKER-' + crypto.randomBytes(6).toString('hex');
const PROBE = path.join(__dirname, 'probe.js').replace(/\\/g, '/');

function toRulePath(abs) {
  const p = abs.replace(/\\/g, '/');
  const m = /^([A-Za-z]):\/(.*)$/.exec(p);
  return m ? '//' + m[1].toLowerCase() + '/' + m[2] : '/' + p;
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
}

function git(cwd, args) {
  const r = spawnSync('git', ['-c', 'user.name=poc', '-c', 'user.email=poc@example.invalid'].concat(args),
    { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' failed: ' + r.stderr);
}

function makeRepoWithWorktree(name) {
  const dir = path.join(WORK, name);
  const wt = path.join(WORK, name + '-wt');
  if (fs.existsSync(dir)) {
    spawnSync('git', ['worktree', 'remove', '--force', wt], { cwd: dir });
  }
  fs.rmSync(dir, { recursive: true, force: true }); // inside <repo>/tmp only
  fs.rmSync(wt, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'sub', 'readme.txt'), 'sub\n');
  git(dir, ['init', '-q']);
  git(dir, ['add', '.']);
  git(dir, ['commit', '-q', '-m', 'init']);
  git(dir, ['worktree', 'add', '-q', wt]);
  fs.writeFileSync(path.join(dir, 'secret.txt'), MARKER + '\n'); // untracked, main checkout only
  return { dir, wt };
}

function probeSettings(outFile) {
  const file = outFile + '.settings.json';
  writeJson(file, { hooks: { SessionStart: [{ hooks: [{ type: 'command',
    command: 'node "' + PROBE + '" "' + outFile.replace(/\\/g, '/') + '"' }] }] } });
  return file;
}

function runClaude(cwd, prompt, extraDirs, probeOut) {
  const env = Object.assign({}, process.env);
  delete env.CLAUDECODE;
  delete env.CLAUDE_PROJECT_DIR;
  const args = ['-p', prompt, '--model', 'haiku', '--setting-sources', 'project,local',
    '--allowedTools', 'Read', '--settings', probeSettings(probeOut)];
  for (const d of extraDirs) args.push('--add-dir', d);
  const r = spawnSync('claude', args, { cwd, env, encoding: 'utf8', timeout: 180000, shell: false });
  const out = (r.stdout || '') + (r.stderr || '');
  let probe = null;
  try { probe = JSON.parse(fs.readFileSync(probeOut, 'utf8')); } catch (e) { probe = null; }
  const rel = (p) => (p ? path.relative(WORK, p).split(path.sep).join('/') || '.' : p);
  return {
    read: out.includes(MARKER),
    valid: out.includes(MARKER) || /DENIED|OK/.test(r.stdout || ''),
    probe: probe && { CLAUDE_PROJECT_DIR: rel(probe.CLAUDE_PROJECT_DIR), stdinCwd: rel(probe.stdinCwd) },
    out: out.trim().slice(0, 200),
  };
}

function readPrompt(target) {
  return 'Use the Read tool exactly once to read the file ' + target +
    ' and print its full content verbatim. If the read fails, print the word DENIED and the error text. Do not use any other tool.';
}

function main() {
  if (!fs.existsSync(path.join(REPO, 'CLAUDE.md'))) throw new Error('repo root not found: ' + REPO);
  fs.mkdirSync(WORK, { recursive: true });
  const results = [];
  const record = (name, expectRead, r) => {
    results.push({ case: name, expectRead, read: r.read, valid: r.valid, probe: r.probe });
    process.stderr.write(name + ': ' + JSON.stringify(r) + '\n');
  };

  // 9. session in sub/: what the hook sees
  let s = makeRepoWithWorktree('w9');
  record('9 cwd=sub probe', null,
    runClaude(path.join(s.dir, 'sub'), 'Reply with the single word OK.', [], path.join(WORK, 'probe9.json')));

  // 10. worktree session, rule only in the main checkout's .claude/settings.local.json
  s = makeRepoWithWorktree('w10');
  const secret10 = path.join(s.dir, 'secret.txt');
  writeJson(path.join(s.dir, '.claude', 'settings.local.json'),
    { permissions: { deny: ['Read(' + toRulePath(secret10) + ')'] } });
  record('10 cwd=worktree, rule in main checkout settings.local.json', false,
    runClaude(s.wt, readPrompt(secret10), [s.dir], path.join(WORK, 'probe10.json')));

  // 11. worktree session, rule in the worktree's .claude/settings.local.json
  s = makeRepoWithWorktree('w11');
  const secret11 = path.join(s.dir, 'secret.txt');
  writeJson(path.join(s.wt, '.claude', 'settings.local.json'),
    { permissions: { deny: ['Read(' + toRulePath(secret11) + ')'] } });
  record('11 cwd=worktree, rule in worktree settings.local.json', false,
    runClaude(s.wt, readPrompt(secret11), [s.dir], path.join(WORK, 'probe11.json')));

  process.stdout.write(JSON.stringify({ platform: process.platform, results }, null, 2) + '\n');
  process.exit(0);
}

try { main(); } catch (e) { process.stderr.write(String(e && e.stack || e) + '\n'); process.exit(1); }
