#!/usr/bin/env node
'use strict';

// Shipped-content scan: nothing specific to the company that publishes Log Hub, its clients or
// its people may reach what users get — the Docker image, the release kit, the in-app help, the
// release notes (docs/changelog), the hook and the installer. Defaults, examples and comments must
// be neutral (`MyIdP`, `example.com`, the standard OIDC `email` claim), not one organisation's
// values.
//
// The names themselves are NOT in this file: they come from the same gitignored terms file as
// scripts/docs-sensitive-scan.js (<root>/tmp/docs-sensitive-terms.json), so the published script
// names nobody. A missing terms file is an error, never a silent pass.
//
// The project's own identity is allowed: `<org>/artisyn-log-hub` in repository, image and site
// addresses (github.com/…, ghcr.io/…, <org>.github.io/…, `-R <org>/artisyn-log-hub`) is removed
// from a line before it is matched.
//
// Usage: node scripts/shipped-company-scan.js [--terms <file>] [--root <dir>]
// Output: findings on stdout as `<file>:<line>: [<rule>] <excerpt>`, a summary on stderr.
// Exit 0 when clean, 1 when there are findings, 2 on a usage, terms or git error.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { parseTerms, excerptOf, isBinary } = require('./docs-sensitive-scan');

/** What ships to users (git pathspecs, repo-relative). */
const SHIPPED = [
  'Dockerfile',
  'release-template',
  'user-docs',
  'server/src',
  'server/drizzle',
  'server/profiling',
  'client/src',
  'client/public',
  'client/index.html',
  'hook',
  'artisyn-hooks-installer/src',
  'artisyn-hooks-installer/package.json',
  'packages',
  'm2m',
  'docs/changelog',
];

/** Paths under SHIPPED that never reach users: tests and generated lockfiles. */
const NOT_SHIPPED = /(?:^|\/)(?:__tests__|__mocks__|test|tests)\/|\.(?:spec|test|algo\.spec|algo\.test)\.[cm]?[jt]sx?$|(?:^|\/)(?:package-lock\.json|bun\.lockb?|yarn\.lock)$/;

/** The project's own repository / image / site address, with whatever owner it is published under. */
const PROJECT_IDENTITY = /[\w.-]+\/artisyn-log-hub\b/gi;

/**
 * Confirmed intentional mentions, scoped as narrowly as possible: { rule, file, match, reason }.
 * A real leak is always fixed, never allowlisted.
 */
const ALLOW = [
  { rule: 'user-name', file: /(?:^|\/)package\.json$/, match: /^\s*"author":/,
    reason: 'the published npm packages name their author' },
  { rule: 'user-name', file: /^(?:server\/src\/vscode-auth\/vscode-auth\.util\.ts|client\/src\/viewer\/pages\/vscode-authorize\/VscodeAuthorizePage\.tsx)$/,
    match: /EXTENSION_AUTHORITY = '[\w-]+\.artisyn-log-hub'|vscode:\/\/[\w-]+\.artisyn-log-hub\//,
    reason: 'the VS Code extension id (Marketplace publisher chosen by the owner) is the allowed redirect authority' },
  { rule: 'company', file: /^user-docs\/about\.md$/, match: /^Copyright \(c\) \d{4} /,
    reason: 'the About article quotes the project LICENSE, whose copyright line names its holder' },
];

/** Findings of one line: one per matching term rule, after the project identity is removed. */
function scanLine(file, n, line, termRules) {
  const neutral = line.replace(PROJECT_IDENTITY, (m) => ' '.repeat(m.length));
  const out = [];
  for (const r of termRules) {
    if (ALLOW.some((a) => a.rule === r.rule && a.file.test(file) && a.match.test(line))) continue;
    const m = r.re.exec(neutral);
    if (m) out.push({ file, line: n, rule: r.rule, excerpt: excerptOf(line, m.index) });
  }
  return out;
}

/** True when a repo-relative path ships to users. */
function isShipped(rel) {
  return !NOT_SHIPPED.test(rel);
}

function parseArgs(argv) {
  const opts = { terms: null, root: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--terms' || a === '--root') {
      const v = argv[++i];
      if (!v) throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = v;
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  return opts;
}

function fail(msg) {
  process.stderr.write(`shipped-company-scan: ${msg}\n`);
  process.stderr.write('usage: node scripts/shipped-company-scan.js [--terms <file>] [--root <dir>]\n');
  process.exit(2);
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(err.message);
  }
  let root;
  try {
    root = opts.root
      ? path.resolve(opts.root)
      : execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  } catch (err) {
    fail(`cannot find the repository root: ${err.message}`);
  }
  const termsFile = opts.terms
    ? path.resolve(process.cwd(), opts.terms)
    : path.join(root, 'tmp', 'docs-sensitive-terms.json');
  let termRules;
  try {
    termRules = parseTerms(fs.readFileSync(termsFile, 'utf8'));
  } catch (err) {
    fail(`terms file ${termsFile}: ${err.code === 'ENOENT' ? 'not found (copy it from the owner\'s machine)' : err.message}`);
  }

  let files;
  try {
    files = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard', '--', ...SHIPPED], {
      cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    }).split('\0').filter(Boolean);
  } catch (err) {
    fail(`git ls-files failed: ${err.message}`);
  }
  files = [...new Set(files)].filter(isShipped).sort();

  let scanned = 0;
  const findings = [];
  for (const rel of files) {
    const abs = path.join(root, ...rel.split('/'));
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const buf = fs.readFileSync(abs);
    if (isBinary(buf)) continue;
    scanned++;
    buf.toString('utf8').split(/\r?\n/).forEach((line, i) => {
      findings.push(...scanLine(rel, i + 1, line, termRules));
    });
  }

  if (findings.length > 0) {
    fs.writeSync(1, findings.map((f) => `${f.file}:${f.line}: [${f.rule}] ${f.excerpt}\n`).join(''));
  }
  process.stderr.write(`shipped-company-scan: scanned ${scanned} shipped files, findings ${findings.length}\n`);
  process.exit(findings.length > 0 ? 1 : 0);
}

module.exports = { SHIPPED, NOT_SHIPPED, PROJECT_IDENTITY, ALLOW, scanLine, isShipped, parseArgs };

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`shipped-company-scan error: ${err.message}\n`);
    process.exit(2);
  }
}
