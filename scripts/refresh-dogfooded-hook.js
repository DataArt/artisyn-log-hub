#!/usr/bin/env node
'use strict';

/**
 * Refreshes this repo's own dogfooded plugin `.artisyn/marketplace/plugins/log-hub-hooks/` from the
 * plugin tarball `npm run build:hooks-installer` packs (hook 5.0.0+: bundled entry points + `wasm/`):
 *
 *   npm run build:hooks-installer && npm run refresh:dogfooded-hook
 *   node scripts/refresh-dogfooded-hook.js [--tarball <hooks.tar.gz>]
 *
 * Writes every file of the archive's `log-hub-hooks` plugin tree (plugin.json, hooks.json,
 * scripts/** including the shared `core.js`, skills/**, config-template/, and since hook 5.2.0 the filled
 * README.md with INSTALL_HOOK.md and HOW_HOOK_WORKS.md at the plugin root) and deletes the files under the plugin's `scripts/` and `skills/`
 * that the archive no longer has, so no stale module or skill stays. Nothing outside
 * the plugin folder is touched; the marketplace.json (per-repo name) is left alone. The copy is a
 * build output: never edit it by hand.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { PLUGIN_ROOT, DEFAULT_STATIC_DIR } = require('./build-hooks-installer.js');

const ROOT = path.join(__dirname, '..');
const PLUGIN_DIR = path.join(ROOT, ...PLUGIN_ROOT.split('/'));

/** `[name, data]` of every regular file of a gzipped ustar archive (names < 100 bytes, no prefix). */
function readTarGz(gz) {
  const tar = zlib.gunzipSync(gz);
  const entries = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    if (!name) break;
    const size = parseInt(header.subarray(124, 136).toString('ascii').replace(/[\0 ]+$/, '').trim(), 8) || 0;
    const type = String.fromCharCode(header[156]);
    offset += 512;
    if (type === '0' || type === '\0') entries.push([name, Buffer.from(tar.subarray(offset, offset + size))]);
    offset += Math.ceil(size / 512) * 512;
  }
  return entries;
}

/** Plugin-relative files of the archive: `[rel, data]` for every entry under PLUGIN_ROOT/. Pure. */
function pluginFiles(entries, pluginRoot = PLUGIN_ROOT) {
  const prefix = `${pluginRoot}/`;
  return entries
    .filter(([name]) => name.startsWith(prefix))
    .map(([name, data]) => [name.slice(prefix.length), data])
    .filter(([rel]) => rel && !rel.split('/').includes('..'));
}

/** Folders of the plugin that hold only shipped files. */
const SHIPPED_DIRS = ['scripts', 'skills'];

/** Plugin-relative paths of every file under the plugin's `SHIPPED_DIRS`. */
function listShippedFiles(pluginDir) {
  const out = [];
  const walk = (dir, rel) => {
    let items;
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      const childRel = `${rel}/${item.name}`;
      if (item.isDirectory()) walk(path.join(dir, item.name), childRel);
      else out.push(childRel);
    }
  };
  for (const dir of SHIPPED_DIRS) walk(path.join(pluginDir, dir), dir);
  return out;
}

/** Files that are on disk but not in the archive. Pure. */
function staleFiles(onDisk, archived) {
  const keep = new Set(archived);
  return onDisk.filter((rel) => !keep.has(rel)).sort();
}

function parseArgs(argv) {
  let tarball = path.join(DEFAULT_STATIC_DIR, 'hooks.tar.gz');
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--tarball' && argv[i + 1]) {
      tarball = path.resolve(argv[i + 1]);
      i += 1;
    } else {
      throw new Error(`unknown argument: ${argv[i]} (usage: [--tarball <hooks.tar.gz>])`);
    }
  }
  return { tarball };
}

function main() {
  const { tarball } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(tarball)) throw new Error(`${tarball} not found — run npm run build:hooks-installer first`);
  const files = pluginFiles(readTarGz(fs.readFileSync(tarball)));
  if (!files.some(([rel]) => rel === 'hooks/hooks.json')) throw new Error(`${tarball} has no ${PLUGIN_ROOT}/hooks/hooks.json`);

  let written = 0;
  for (const [rel, data] of files) {
    const target = path.join(PLUGIN_DIR, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    let same = false;
    try {
      same = fs.readFileSync(target).equals(data);
    } catch {
      // missing — write it
    }
    if (!same) {
      fs.writeFileSync(target, data);
      written += 1;
    }
  }
  const stale = staleFiles(listShippedFiles(PLUGIN_DIR), files.map(([rel]) => rel));
  for (const rel of stale) fs.rmSync(path.join(PLUGIN_DIR, ...rel.split('/')), { force: true });
  const version = JSON.parse(files.find(([rel]) => rel === '.claude-plugin/plugin.json')[1].toString('utf8')).version;
  console.log(`Dogfooded plugin ${path.relative(ROOT, PLUGIN_DIR)} → hook ${version}: ${written} file(s) written, ${stale.length} stale removed`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`refresh-dogfooded-hook: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  }
}

module.exports = { readTarGz, pluginFiles, staleFiles, listShippedFiles, PLUGIN_DIR };
