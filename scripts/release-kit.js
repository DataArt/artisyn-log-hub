#!/usr/bin/env node
// Builds the install kit published as the assets of a GitHub Release (release job `kit` in
// .github/workflows/release.yml). Algorithm and examples: docs/knowledgebase/algorithms/release-assets.md.
//
// From release-template/ it writes into --out:
//   README.md            INSTALL.md with {{VERSION}} / {{GIT_COMMIT}} filled
//   docker-compose.yml   with {{VERSION}} / {{GIT_COMMIT}} filled (image ghcr.io/dataart/artisyn-log-hub:X.Y.Z)
//   env.example          .env.example unchanged — GitHub renames release assets whose names start with '.'
//   install.sh           unchanged
//   install.ps1          unchanged
//   artisyn-log-hub-<version>.zip   the same five files, packed by scripts/zip-dir.js under one
//                        folder `artisyn-log-hub/`, with env.example named .env.example again, plus
//                        m2m/README.md and m2m/generate-token.js, the M2M token generator freshly
//                        bundled by m2m/scripts/build.js. The m2m/ files are in the zip only.
//                        Needs the generator's dependencies (npm ci --prefix m2m)
//   log-hub-hook-<hook version>-sourcemaps.zip
//                        one `<name>.js.map` per shipped hook `.js` (core.js and every entry) at the
//                        zip root, from a fresh hook build (hook/scripts/build.js into hook/build/,
//                        self-checked), `sources` rewritten to repo-relative paths. Unpacked next to
//                        an installed plugin's scripts/ it maps the minified code back to the sources
//                        at this release's tag. Needs the hook's dependencies (npm ci --prefix hook).
//   artisyn-log-hub-vscode-<extension version>.vsix
//                        the VS Code extension, only with --vsix <file> (a package the release job
//                        builds with vsce); copied, never built here
//   SHA256SUMS           `<sha256>  <name>` for both zips, the .vsix and every loose file, sorted by name
// release-template/LOCAL-BUNDLE.md belongs to scripts/local-release-bundle.js and is never shipped.
//
// Modes:
//   node scripts/release-kit.js --version X.Y.Z --commit <sha> --out <dir> [--vsix <file>]
//
//   require('scripts/release-kit.js') exports IMAGE, kitFiles, zipFiles, sha256sums, kitAssetNames,
//   repoRelativeMapSources and the helpers shared with scripts/local-release-bundle.js and
//   scripts/local-loghub.js (gitCommit, hostArch, applyPlaceholders, generateReleaseEnv). The hook
//   build (esbuild from hook/node_modules) is loaded only inside buildSourceMapsZip and the
//   generator's (from m2m/node_modules) only inside buildGenerator, so requiring this module needs
//   the dependencies of neither.
//
// Exit codes: 0 after writing the kit, 1 on a usage, build or I/O error.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { zipDir } = require('./zip-dir');
const { sourceMapsZipName } = require('./hook-release-names.js');
const { buildGenerator } = require('../m2m/scripts/build.js');

const repoRoot = path.resolve(__dirname, '..');
const templateDir = path.join(repoRoot, 'release-template');
const hookBuildScript = path.join(repoRoot, 'hook', 'scripts', 'build.js');
const m2mReadme = path.join(repoRoot, 'm2m', 'README.md');

const IMAGE = 'ghcr.io/dataart/artisyn-log-hub';
const VERSION_RE = /^\d+\.\d+\.\d+$/;
// Folder every zip entry sits under — the default install directory name, so unpacking the zip
// in the home directory gives the same layout the installers create.
const ZIP_FOLDER = 'artisyn-log-hub';

// Kit layout: template file -> loose asset name, name inside the zip, placeholders filled or not.
const KIT_LAYOUT = [
  { template: 'INSTALL.md', name: 'README.md', zipName: 'README.md', fill: true },
  { template: 'docker-compose.yml', name: 'docker-compose.yml', zipName: 'docker-compose.yml', fill: true },
  { template: '.env.example', name: 'env.example', zipName: '.env.example', fill: false },
  { template: 'install.sh', name: 'install.sh', zipName: 'install.sh', fill: false },
  { template: 'install.ps1', name: 'install.ps1', zipName: 'install.ps1', fill: false },
];

// Which TARGETS entry matches the machine running this script. That one is also loaded into the
// local image store at the end, so `artisyn-log-hub:latest` stays runnable here.
function hostArch() {
  return process.arch === 'arm64' ? 'arm64' : 'amd64';
}

function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch (_) {
    return 'unknown';
  }
}

function applyPlaceholders(content, values) {
  return Object.keys(values).reduce(
    (acc, key) => acc.split(`{{${key}}}`).join(values[key]),
    content,
  );
}

// Turns the checked-in .env.example template into a drop-in, ready-to-run .env for this
// release: real random secrets in place of the "change-me" placeholders, so `docker compose
// up -d` works with no manual editing. Only for fresh installs — an upgrade must keep the
// existing .env instead of overwriting it with a new one full of different random secrets.
//
// Generated once and shared by every bundle: the architectures are alternative downloads of the
// same release, not separate installs, so a user who grabs the wrong one first and then the
// right one should not find the secrets have changed underneath them.
//
// It also pins NODE_ENV=production (passed to the app by docker-compose.yml), so the server's
// production-only behaviour applies even if the image's own ENV is ever overridden.
function generateReleaseEnv(templateContent) {
  const eol = templateContent.includes('\r\n') ? '\r\n' : '\n';
  const body = templateContent
    .replace('POSTGRES_PASSWORD=change-me', `POSTGRES_PASSWORD=${crypto.randomBytes(18).toString('hex')}`)
    .replace(
      'SESSION_SECRET=change-me-to-a-long-random-string',
      `SESSION_SECRET=${crypto.randomBytes(32).toString('hex')}`,
    );
  const separator = body.endsWith('\n') ? '' : eol;
  return `${body}${separator}${eol}NODE_ENV=production${eol}`;
}

// Pure: `templates` maps a release-template/ file name to its text. Returns the kit files as
// [{name, zipName, content}] in KIT_LAYOUT order. Only README.md and docker-compose.yml get
// their placeholders filled; the installers and .env.example are shipped byte for byte.
function kitFiles(templates, { version, commit }) {
  return KIT_LAYOUT.map((entry) => {
    const text = templates[entry.template];
    if (typeof text !== 'string') {
      throw new Error(`release-template/${entry.template} is missing`);
    }
    const content = entry.fill
      ? applyPlaceholders(text, { VERSION: version, GIT_COMMIT: commit })
      : text;
    return { name: entry.name, zipName: entry.zipName, content };
  });
}

// Pure: what the install-kit zip holds, as [{zipName, content}] with '/' in the names: the files of
// kitFiles, then the m2m/ folder. `m2m` is { readme, generator }, the texts of its two files.
function zipFiles(files, m2m) {
  return [
    ...files.map(({ zipName, content }) => ({ zipName, content })),
    { zipName: 'm2m/README.md', content: m2m.readme },
    { zipName: 'm2m/generate-token.js', content: m2m.generator },
  ];
}

// Pure: `files` is [{name, content}] (content a string or a Buffer). Returns the SHA256SUMS text,
// one `<hex>  <name>` line per file (two spaces, as `sha256sum -c` expects), sorted by name.
function sha256sums(files) {
  return [...files]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((f) => `${crypto.createHash('sha256').update(f.content).digest('hex')}  ${f.name}\n`)
    .join('');
}

function zipFileName(version) {
  return `artisyn-log-hub-${version}.zip`;
}

// The VS Code extension package of a release (vscode-extension/, packaged by the kit job). It is
// named by the extension's own version (vscode-extension/package.json), not the Log Hub version.
function vsixFileName(extensionVersion) {
  return `artisyn-log-hub-vscode-${extensionVersion}.vsix`;
}

// Pure: the release assets SHA256SUMS lists, in kit order — the loose kit files, the install-kit
// zip, the hook source-maps zip and, when the kit carries it (`vsixVersion`, the extension's own
// version), the VS Code extension.
// (SHA256SUMS itself and CHANGES.md, written by the publish job, are not listed.)
function kitAssetNames({ version, hookVersion, vsixVersion = null }) {
  return [
    ...KIT_LAYOUT.map((entry) => entry.name),
    zipFileName(version),
    sourceMapsZipName(hookVersion),
    ...(vsixVersion ? [vsixFileName(vsixVersion)] : []),
  ];
}

// Pure twin of absolutiseMapSources in hook/scripts/build.js: rewrites a map's absolute `sources`
// to POSIX paths relative to `root` (the repo root), so the shipped maps name files of the
// repository at the release tag and never a path of the build machine. Generated modules of the
// build (`hook/build/core-entry.generated.js`, `hook/build/core-stub/<id>`) keep their build-folder
// path. A source outside `root` throws.
function repoRelativeMapSources(map, root) {
  return {
    ...map,
    sourceRoot: '',
    sources: (map.sources || []).map((s) => {
      const rel = path.relative(path.resolve(root), path.resolve(s)).split(path.sep).join('/');
      if (!rel || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) {
        throw new Error(`source map source is outside the repository: ${s}`);
      }
      return rel;
    }),
  };
}

// Stops the esbuild service child the hook build started (the same cached module instance
// hook/scripts/build.js loads). Left running, that child holds the step's inherited stderr open
// after this process exits, and the CI step never ends: the release run of 2026-12-17 sat in
// "Build the install kit" for its whole 15-minute job timeout after printing every kit file, and
// the runner killed an orphaned esbuild at cleanup. Never throws: a missing / older esbuild has
// nothing to stop.
function stopEsbuildService() {
  try {
    const esbuild = require(path.join(repoRoot, 'hook', 'node_modules', 'esbuild'));
    if (typeof esbuild.stop === 'function') esbuild.stop();
  } catch {
    // nothing to stop
  }
}

// Builds the hook afresh (hook/build/, self-checked) and packs one map per shipped .js into
// <outDir>/log-hub-hook-<hook version>-sourcemaps.zip, at the zip root. Returns { name, hookVersion }.
async function buildSourceMapsZip(outDir) {
  // Loaded here, not at the top: only this step needs esbuild from hook/node_modules.
  const hookBuild = require(hookBuildScript);
  let buildDir;
  try {
    ({ outDir: buildDir } = await hookBuild.buildHook());
  } finally {
    stopEsbuildService();
  }
  const problems = hookBuild.checkBuild(buildDir);
  if (problems.length) throw new Error(`hook build self-check failed: ${problems.join('; ')}`);
  const hookVersion = JSON.parse(fs.readFileSync(path.join(buildDir, 'version.json'), 'utf8')).version;
  if (typeof hookVersion !== 'string' || !VERSION_RE.test(hookVersion)) {
    throw new Error(`hook build has no X.Y.Z version (got "${hookVersion}")`);
  }

  const name = sourceMapsZipName(hookVersion);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'release-kit-maps-'));
  try {
    for (const js of [hookBuild.CORE_FILE, ...hookBuild.ENTRY_FILES]) {
      const mapName = `${js}.map`;
      const mapFile = path.join(buildDir, mapName);
      if (!fs.existsSync(mapFile)) throw new Error(`hook build has no ${mapName}`);
      const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
      fs.writeFileSync(path.join(stage, mapName), JSON.stringify(repoRelativeMapSources(map, repoRoot)), 'utf8');
    }
    zipDir(stage, path.join(outDir, name), { root: true });
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  return { name, hookVersion };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if ((a === '--version' || a === '--commit' || a === '--out' || a === '--vsix') && i + 1 < argv.length) {
      args[a.slice(2)] = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`unknown or incomplete argument: ${a}`);
    }
  }
  if (!args.version || !VERSION_RE.test(args.version)) {
    throw new Error(`--version must be X.Y.Z, got "${args.version || ''}"`);
  }
  if (!args.commit) throw new Error('--commit <sha> is required');
  if (!args.out) throw new Error('--out <dir> is required');
  return args;
}

function readTemplates() {
  const templates = {};
  for (const entry of KIT_LAYOUT) {
    templates[entry.template] = fs.readFileSync(path.join(templateDir, entry.template), 'utf8');
  }
  return templates;
}

async function buildKit({ version, commit, out, vsix }) {
  const outDir = path.resolve(out);
  fs.mkdirSync(outDir, { recursive: true });
  const files = kitFiles(readTemplates(), { version, commit });
  const m2m = {
    readme: fs.readFileSync(m2mReadme, 'utf8'),
    generator: fs.readFileSync(buildGenerator(), 'utf8'),
  };

  for (const f of files) {
    fs.writeFileSync(path.join(outDir, f.name), f.content, 'utf8');
  }

  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'release-kit-'));
  try {
    const folder = path.join(stage, ZIP_FOLDER);
    for (const f of zipFiles(files, m2m)) {
      const target = path.join(folder, f.zipName);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, f.content, 'utf8');
    }
    zipDir(folder, path.join(outDir, zipFileName(version)));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }

  const { hookVersion } = await buildSourceMapsZip(outDir);

  // The extension package is built by the caller (vsce, in the release job) and only copied here,
  // so the published Marketplace package and the release asset are the same bytes.
  let vsixVersion = null;
  if (vsix) {
    if (!fs.statSync(vsix, { throwIfNoEntry: false })?.isFile()) throw new Error(`--vsix: no such file: ${vsix}`);
    vsixVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, 'vscode-extension', 'package.json'), 'utf8')).version;
    if (typeof vsixVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(vsixVersion)) {
      throw new Error(`vscode-extension/package.json: not an X.Y.Z version: ${vsixVersion}`);
    }
    fs.copyFileSync(vsix, path.join(outDir, vsixFileName(vsixVersion)));
  }

  const names = kitAssetNames({ version, hookVersion, vsixVersion });
  const sums = sha256sums(names.map((name) => ({ name, content: fs.readFileSync(path.join(outDir, name)) })));
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS'), sums, 'utf8');
  return { outDir, names: [...names, 'SHA256SUMS'] };
}

if (require.main === module) {
  const fail = (err) => {
    process.stderr.write(`release-kit: ${err && err.message ? err.message : String(err)}\n`
      + 'Usage: node scripts/release-kit.js --version X.Y.Z --commit <sha> --out <dir> [--vsix <file>]\n');
    process.exit(1);
  };
  try {
    const args = parseArgs(process.argv.slice(2));
    buildKit(args).then(({ outDir, names }) => {
      process.stdout.write(`release-kit: v${args.version} (${args.commit}) -> ${outDir}\n`);
      for (const name of names) process.stdout.write(`  ${name}\n`);
      process.exit(0);
    }, fail);
  } catch (err) {
    fail(err);
  }
}

module.exports = {
  IMAGE,
  KIT_LAYOUT,
  gitCommit,
  hostArch,
  applyPlaceholders,
  generateReleaseEnv,
  kitFiles,
  zipFiles,
  sha256sums,
  zipFileName,
  vsixFileName,
  kitAssetNames,
  sourceMapsZipName,
  repoRelativeMapSources,
  buildSourceMapsZip,
};
