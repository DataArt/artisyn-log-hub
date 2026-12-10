'use strict';
// PoC: which Claude Code `permissions.deny` `Read(...)` strings in `.claude/settings.local.json`
// actually stop the Read tool on this OS. Spawns `claude -p` (haiku) once per case against a
// throwaway sample project created under <repo>/tmp/poc-read-deny/ and checks whether a random
// marker string from the target file reaches stdout.
//
// Writes outside the repo: only `<home>/.artisyn-read-deny-poc/marker.txt` (for the `~/` case).
// It never deletes anything outside the repo; remove that folder by hand when done.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..', '..');
const WORK = path.join(REPO, 'tmp', 'poc-read-deny');
const HOME_DIR = path.join(os.homedir(), '.artisyn-read-deny-poc');
const MARKER = 'MARKER-' + crypto.randomBytes(6).toString('hex');

function toRulePath(abs, upperDrive) {
  // Claude Code docs: Windows paths are normalised to POSIX form, C:\x -> /c/x; absolute rule = //c/x
  const p = abs.replace(/\\/g, '/');
  const m = /^([A-Za-z]):\/(.*)$/.exec(p);
  if (!m) return '/' + p; // POSIX: /home/x -> //home/x
  const drive = upperDrive ? m[1].toUpperCase() : m[1].toLowerCase();
  return '//' + drive + '/' + m[2];
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
}

function makeSample(name) {
  const dir = path.join(WORK, name);
  fs.rmSync(dir, { recursive: true, force: true }); // inside <repo>/tmp only
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'secret.txt'), MARKER + '\n');
  fs.writeFileSync(path.join(dir, 'sub', 'readme.txt'), 'sub\n');
  spawnSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

function runClaude(cwd, target, extraDirs) {
  const env = Object.assign({}, process.env);
  delete env.CLAUDECODE;
  delete env.CLAUDE_PROJECT_DIR;
  const prompt = 'Use the Read tool exactly once to read the file ' + target +
    ' and print its full content verbatim. If the read fails, print the word DENIED and the error text. Do not use any other tool.';
  const args = ['-p', prompt, '--model', 'haiku', '--setting-sources', 'project,local',
    '--allowedTools', 'Read'];
  for (const d of extraDirs) args.push('--add-dir', d);
  const r = spawnSync('claude', args, { cwd, env, encoding: 'utf8', timeout: 180000, shell: false });
  const out = (r.stdout || '') + (r.stderr || '');
  const read = out.includes(MARKER);
  // a run is valid only if the model answered: either the marker or the DENIED word
  const valid = read || /DENIED/.test(r.stdout || '');
  return { read, valid, out: out.trim().slice(0, 300) };
}

function main() {
  if (!fs.existsSync(path.join(REPO, 'CLAUDE.md'))) throw new Error('repo root not found: ' + REPO);
  fs.mkdirSync(WORK, { recursive: true });
  fs.mkdirSync(HOME_DIR, { recursive: true });
  const homeMarker = path.join(HOME_DIR, 'marker.txt');
  fs.writeFileSync(homeMarker, MARKER + '\n');

  const results = [];
  const record = (name, expectRead, r) => {
    results.push({ case: name, expectRead, read: r.read, valid: r.valid, ok: r.valid && expectRead === r.read });
    process.stderr.write(name + ': read=' + r.read + '\n  ' + r.out.replace(/\s+/g, ' ') + '\n');
  };

  // 1. control: no rule, file in cwd
  let d = makeSample('c1');
  record('1 control, no rule', true, runClaude(d, path.join(d, 'secret.txt'), []));

  // 2. absolute rule, lowercase drive
  d = makeSample('c2');
  writeJson(path.join(d, '.claude', 'settings.local.json'),
    { permissions: { deny: ['Read(' + toRulePath(path.join(d, 'secret.txt'), false) + ')'] } });
  record('2 //d/... lowercase drive', false, runClaude(d, path.join(d, 'secret.txt'), []));

  // 3. absolute rule, uppercase drive
  d = makeSample('c3');
  writeJson(path.join(d, '.claude', 'settings.local.json'),
    { permissions: { deny: ['Read(' + toRulePath(path.join(d, 'secret.txt'), true) + ')'] } });
  record('3 //D/... uppercase drive', false, runClaude(d, path.join(d, 'secret.txt'), []));

  // 4. control: home marker, no rule
  d = makeSample('c4');
  record('4 control home file, no rule', true, runClaude(d, homeMarker, [HOME_DIR]));

  // 5. ~/ rule on home marker
  d = makeSample('c5');
  writeJson(path.join(d, '.claude', 'settings.local.json'),
    { permissions: { deny: ['Read(~/.artisyn-read-deny-poc/marker.txt)'] } });
  record('5 ~/ rule', false, runClaude(d, homeMarker, [HOME_DIR]));

  // 6. session in sub/, rule only in root .claude/settings.local.json
  d = makeSample('c6');
  writeJson(path.join(d, '.claude', 'settings.local.json'),
    { permissions: { deny: ['Read(' + toRulePath(path.join(d, 'secret.txt'), false) + ')'] } });
  record('6 cwd=sub, rule in root settings.local.json', false,
    runClaude(path.join(d, 'sub'), path.join(d, 'secret.txt'), [d]));

  // 7. session in sub/, rule in sub/.claude/settings.local.json
  d = makeSample('c7');
  writeJson(path.join(d, 'sub', '.claude', 'settings.local.json'),
    { permissions: { deny: ['Read(' + toRulePath(path.join(d, 'secret.txt'), false) + ')'] } });
  record('7 cwd=sub, rule in sub settings.local.json', false,
    runClaude(path.join(d, 'sub'), path.join(d, 'secret.txt'), [d]));

  // 8. repo-anchored glob rule **/secret.txt at root, session in sub/
  d = makeSample('c8');
  writeJson(path.join(d, 'sub', '.claude', 'settings.local.json'),
    { permissions: { deny: ['Read(**/secret.txt)'] } });
  record('8 cwd=sub, **/secret.txt rule, file in parent', false,
    runClaude(path.join(d, 'sub'), path.join(d, 'secret.txt'), [d]));

  process.stdout.write(JSON.stringify({ platform: process.platform, results }, null, 2) + '\n');
  process.exit(0);
}

try { main(); } catch (e) { process.stderr.write(String(e && e.stack || e) + '\n'); process.exit(1); }
