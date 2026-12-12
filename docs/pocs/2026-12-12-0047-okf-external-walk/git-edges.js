'use strict';
/**
 * Question 3 — git edge cases of the external walk, run with real git under
 * `<repo>/tmp/okf-external-walk-fixtures/git-edges/`. Nothing touches global git config.
 *
 *   a) a plain folder under a parent that IS a git repo (home dir under git), and a plain folder
 *      under no repo of its own (here: under this repo's gitignored `tmp/`), with and
 *      without GIT_CEILING_DIRECTORIES;
 *   b) a linked worktree: --show-toplevel / --git-common-dir from both checkouts and the hook's
 *      getGitRoot(); is a main-checkout path inside roots = {main, worktree}?
 *   c) `git check-ignore --stdin -z` in a foreign repo with its own .gitignore: cwd = that repo,
 *      cwd = a sub-folder (bundle-relative paths), cwd = the session repo (absolute paths);
 *   d) dubious ownership (safe.directory), simulated per process with
 *      GIT_TEST_ASSUME_DIFFERENT_OWNER=1.
 *
 * Usage: node git-edges.js
 */
const path = require('path');
const { FIXTURES, HOOK_TOOL_DIR, ensureFixtureBase, writeFile, gitInit, git, scrub, writeResult } = require('./lib');

const { getGitRoot } = require(path.join(HOOK_TOOL_DIR, 'git-context.js'));

const OKF = '---\nokf_version: "0.3"\n---\n# kb\n';
const report = {};

/** Print one git call: args, exit, stdout / stderr (NUL shown as `\0`), machine paths scrubbed. */
function show(section, label, args, cwd, opts) {
  const r = git(args, cwd, opts);
  const rec = {
    label,
    cwd: scrub(cwd).replace(/\\/g, '/'),
    cmd: scrub(`git ${args.join(' ')}`),
    env: opts && opts.env ? Object.keys(opts.env).map((k) => `${k}=${scrub(opts.env[k]).replace(/\\/g, '/')}`) : undefined,
    stdin: opts && opts.input ? scrub(opts.input.replace(/\0/g, '\\0')) : undefined,
    exit: r.status,
    stdout: scrub(r.stdout.replace(/\0/g, '\\0').trim()),
    stderr: scrub(r.stderr.trim()),
    ms: +r.ms.toFixed(1),
  };
  (report[section] = report[section] || []).push(rec);
  process.stdout.write(`[${section}] ${label}\n  cwd=${rec.cwd}${rec.env ? ` env ${rec.env.join(' ')}` : ''}\n  $ ${rec.cmd}${rec.stdin ? `  <<< ${rec.stdin}` : ''}\n  exit ${rec.exit}; stdout: ${rec.stdout || '(empty)'}${rec.stderr ? `; stderr: ${rec.stderr}` : ''}\n`);
  return r;
}

/** @param {string} p @param {string[]} roots @returns {boolean} lexical containment, case-insensitive */
function insideRoots(p, roots) {
  const f = (s) => path.resolve(s).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return roots.some((r) => f(p) === f(r) || f(p).startsWith(`${f(r)}/`));
}

try {
  ensureFixtureBase();
  const G = path.join(FIXTURES, 'git-edges');

  // ---- a) home under git ------------------------------------------------------------------
  const home = path.join(G, 'home-git');
  gitInit(home);
  writeFile(path.join(home, '.gitignore'), 'notes/kb/secret/\n');
  writeFile(path.join(home, '.bashrc'), '# dotfile\n');
  writeFile(path.join(home, 'notes', 'kb', 'index.md'), OKF);
  writeFile(path.join(home, 'notes', 'kb', 'tracked.md'), '# tracked\n');
  writeFile(path.join(home, 'notes', 'kb', 'untracked.md'), '# untracked\n');
  writeFile(path.join(home, 'notes', 'kb', 'secret', 'private.md'), '# private\n');
  git(['add', '.gitignore', '.bashrc', 'notes/kb/tracked.md'], home);
  git(['commit', '-q', '-m', 'dotfiles'], home);
  const kb = path.join(home, 'notes', 'kb');
  show('a-home-under-git', 'top-level seen from a KB folder of a home under git', ['rev-parse', '--show-toplevel'], kb);
  show('a-home-under-git', 'prefix of the KB folder inside that repo', ['rev-parse', '--show-prefix'], kb);
  show('a-home-under-git', 'check-ignore of the KB files (paths relative to the KB root)', ['check-ignore', '--stdin', '-z'], kb,
    { input: 'index.md\0tracked.md\0untracked.md\0secret/private.md\0' });
  show('a-home-under-git', 'tracked files under the KB root (the FR-12 "tracked" test)', ['ls-files', '-z', '--cached', '--', '.'], kb);
  show('a-home-under-git', 'untracked, not ignored files under the KB root', ['ls-files', '-z', '--others', '--exclude-standard', '--', '.'], kb);

  const plain = path.join(G, 'plain-under-outer', 'kb');
  writeFile(path.join(plain, 'index.md'), OKF);
  writeFile(path.join(plain, 'doc.md'), '# doc\n');
  show('a-plain-folder', 'top-level of a plain folder under an outer repo (this repo, folder gitignored)', ['rev-parse', '--show-toplevel'], plain);
  show('a-plain-folder', 'check-ignore there', ['check-ignore', '--stdin', '-z'], plain, { input: 'index.md\0doc.md\0' });
  const ceiling = { GIT_CEILING_DIRECTORIES: path.dirname(plain) };
  show('a-plain-folder', 'same with GIT_CEILING_DIRECTORIES = the folder\'s parent', ['rev-parse', '--show-toplevel'], plain, { env: ceiling });
  show('a-plain-folder', 'check-ignore with the ceiling', ['check-ignore', '--stdin', '-z'], plain, { input: 'index.md\0doc.md\0', env: ceiling });
  const homeCeiling = { GIT_CEILING_DIRECTORIES: path.dirname(home) };
  show('a-home-under-git', 'home-under-git with GIT_CEILING_DIRECTORIES = parent of home (does NOT hide home itself)', ['rev-parse', '--show-toplevel'], kb, { env: homeCeiling });
  show('a-home-under-git', 'home-under-git with GIT_CEILING_DIRECTORIES = home (hides the home repo)', ['rev-parse', '--show-toplevel'], kb, { env: { GIT_CEILING_DIRECTORIES: home } });

  // ---- b) linked worktree -----------------------------------------------------------------
  const main = path.join(G, 'wt-main');
  const linked = path.join(G, 'wt-linked');
  gitInit(main);
  writeFile(path.join(main, 'docs', 'kb', 'index.md'), OKF);
  writeFile(path.join(main, 'docs', 'kb', 'x.md'), '# x\n');
  git(['add', '.'], main);
  git(['commit', '-q', '-m', 'kb'], main);
  if (git(['worktree', 'list', '--porcelain'], main).stdout.indexOf('wt-linked') < 0) {
    show('b-worktree', 'create the linked worktree', ['worktree', 'add', '-q', linked, '-b', 'poc-linked'], main);
  }
  show('b-worktree', 'show-toplevel from the linked worktree', ['rev-parse', '--show-toplevel'], linked);
  show('b-worktree', 'git-common-dir from the linked worktree', ['rev-parse', '--git-common-dir'], linked);
  show('b-worktree', 'git-dir from the linked worktree', ['rev-parse', '--git-dir'], linked);
  show('b-worktree', 'show-toplevel from the main checkout', ['rev-parse', '--show-toplevel'], main);
  show('b-worktree', 'git-common-dir from the main checkout', ['rev-parse', '--git-common-dir'], main);
  const hookRoot = getGitRoot(linked);
  const roots = [hookRoot, linked];
  const mainKbFile = path.join(main, 'docs', 'kb', 'x.md');
  report['b-worktree-roots'] = {
    hookGetGitRootFromLinked: scrub(hookRoot).replace(/\\/g, '/'),
    roots: roots.map((r) => scrub(r).replace(/\\/g, '/')),
    mainCheckoutKbFileInsideRoots: insideRoots(mainKbFile, roots),
    linkedFileInsideRoots: insideRoots(path.join(linked, 'docs', 'kb', 'x.md'), roots),
  };
  process.stdout.write(`[b-worktree] hook getGitRoot(linked) = ${report['b-worktree-roots'].hookGetGitRootFromLinked}; main-checkout KB file inside {main, linked}: ${report['b-worktree-roots'].mainCheckoutKbFileInsideRoots}\n`);

  // ---- c) check-ignore in a foreign repo --------------------------------------------------
  const foreign = path.join(G, 'foreign');
  const session = path.join(G, 'session');
  gitInit(foreign);
  gitInit(session);
  writeFile(path.join(foreign, '.gitignore'), 'docs/kb/private/\n');
  writeFile(path.join(foreign, 'docs', 'kb', 'index.md'), OKF);
  writeFile(path.join(foreign, 'docs', 'kb', 'pub.md'), '# pub\n');
  writeFile(path.join(foreign, 'docs', 'kb', 'private', 'p.md'), '# p\n');
  writeFile(path.join(session, '.gitignore'), 'nothing-here/\n');
  const fkb = path.join(foreign, 'docs', 'kb');
  show('c-foreign-check-ignore', 'cwd = foreign repo root, repo-relative paths', ['check-ignore', '--stdin', '-z'], foreign,
    { input: 'docs/kb/index.md\0docs/kb/pub.md\0docs/kb/private/p.md\0' });
  show('c-foreign-check-ignore', 'cwd = the external bundle root, bundle-relative paths', ['check-ignore', '--stdin', '-z'], fkb,
    { input: 'index.md\0pub.md\0private/p.md\0' });
  const absInput = ['index.md', 'pub.md', 'private/p.md'].map((p) => path.join(fkb, p)).join('\0') + '\0';
  show('c-foreign-check-ignore', 'cwd = the SESSION repo, absolute paths of the foreign files', ['check-ignore', '--stdin', '-z'], session,
    { input: absInput });
  show('c-foreign-check-ignore', 'cwd = the external bundle root, absolute paths', ['check-ignore', '--stdin', '-z'], fkb,
    { input: absInput });

  // ---- d) dubious ownership ---------------------------------------------------------------
  const dub = { GIT_TEST_ASSUME_DIFFERENT_OWNER: '1' };
  show('d-dubious-ownership', 'rev-parse in a repo owned by someone else (simulated)', ['rev-parse', '--show-toplevel'], fkb, { env: dub });
  show('d-dubious-ownership', 'check-ignore there (simulated)', ['check-ignore', '--stdin', '-z'], fkb, { input: 'pub.md\0private/p.md\0', env: dub });
  show('d-dubious-ownership', 'ls-files there (simulated)', ['ls-files', '-z', '--', '.'], fkb, { env: dub });
  show('d-dubious-ownership', 'safe.directory=* given per command (no global config change)', ['-c', 'safe.directory=*', 'rev-parse', '--show-toplevel'], fkb, { env: dub });

  writeResult('git-edges.json', report);
  process.stdout.write(`git version: ${git(['--version'], G).stdout.trim()}\n`);
  process.exit(0);
} catch (err) {
  process.stderr.write(`git-edges: ${err.stack || err.message}\n`);
  process.exit(1);
}
