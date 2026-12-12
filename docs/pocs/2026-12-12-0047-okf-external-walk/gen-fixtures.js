'use strict';
/**
 * Generate the two large external-KB fixtures of question 1 under `<repo>/tmp/okf-external-walk-fixtures/` (gitignored, excluded from the in-repo OKF walk):
 *
 *   big-kb-repo/   fresh `git init`; OKF KB `docs/kb/` = root OKF index.md + 1000 articles of
 *                  ~100 KiB (≈ 100 MiB) in 10 areas × 2 sub-folders, one nested OKF index
 *                  (`docs/kb/area-03/index.md`); `.gitignore` ignores `docs/kb/area-09/`.
 *   many-kb-repo/  fresh `git init`; OKF KB `kb/` = index.md + 19999 small articles (20000 files,
 *                  exactly `OKF_SNAPSHOT_MAX_FILES`) in 20 areas × 50 topics.
 *
 * Usage: node gen-fixtures.js [--force]   (--force regenerates a fixture that already exists)
 */
const path = require('path');
const fs = require('fs');
const { FIXTURES, ensureFixtureBase, writeFile, removeFixtureDir, gitInit, timed } = require('./lib');

const BIG_ARTICLES = 1000;
const BIG_ARTICLE_BYTES = 100 * 1024;
const MANY_FILES = 20000;

/** @param {Record<string, string>} fm @returns {string} */
function frontMatter(fm) {
  return ['---', ...Object.entries(fm).map(([k, v]) => `${k}: ${v}`), '---', ''].join('\n');
}

/** @param {number} seed @returns {string} one ~1 KiB paragraph that differs per seed */
function paragraph(seed) {
  const words = ['bundle', 'index', 'snapshot', 'hook', 'upload', 'server', 'walk', 'root', 'folder',
    'cache', 'hash', 'stat', 'ignored', 'tracked', 'session', 'agent', 'transcript', 'external',
    'knowledge', 'article', 'section', 'example', 'limit', 'budget'];
  let x = seed * 2654435761 >>> 0;
  const out = [];
  let len = 0;
  while (len < 1000) {
    x = (x * 1103515245 + 12345) >>> 0;
    const w = words[x % words.length];
    out.push(w);
    len += w.length + 1;
  }
  return out.join(' ') + '\n\n';
}

const OKF_INDEX = (title) => frontMatter({
  okf_version: '"0.3"',
  type: '"Index"',
  title: `"${title}"`,
  description: '"Generated PoC knowledge base"',
}) + `\n# ${title}\n`;

function genBig() {
  const root = path.join(FIXTURES, 'big-kb-repo');
  gitInit(root);
  writeFile(path.join(root, '.gitignore'), 'docs/kb/area-09/\n');
  writeFile(path.join(root, 'README.md'), '# big fixture repo\n');
  writeFile(path.join(root, 'docs', 'kb', 'index.md'), OKF_INDEX('Big KB'));
  writeFile(path.join(root, 'docs', 'kb', 'area-03', 'index.md'), OKF_INDEX('Nested area 03'));
  let total = 0;
  for (let i = 0; i < BIG_ARTICLES; i++) {
    const area = `area-${String(Math.floor(i / 100)).padStart(2, '0')}`;
    const sub = i % 2 === 0 ? 'sub-a' : 'sub-b';
    const name = `article-${String(i).padStart(4, '0')}-generated-topic.md`;
    let body = frontMatter({
      type: '"Article"',
      title: `"Article ${i}"`,
      description: `"Generated article number ${i} of the big KB"`,
      generated: '{ by: "poc", at: "2026-12-12T00:00:00Z" }',
    }) + `\n# Article ${i}\n\n`;
    let k = 0;
    while (Buffer.byteLength(body) < BIG_ARTICLE_BYTES) body += paragraph(i * 1000 + k++);
    body = body.slice(0, BIG_ARTICLE_BYTES);
    total += Buffer.byteLength(body);
    writeFile(path.join(root, 'docs', 'kb', area, sub, name), body);
  }
  return { root, files: BIG_ARTICLES + 2, bytes: total };
}

function genMany() {
  const root = path.join(FIXTURES, 'many-kb-repo');
  gitInit(root);
  writeFile(path.join(root, 'kb', 'index.md'), OKF_INDEX('Many-files KB'));
  let total = 0;
  let n = 0;
  for (let a = 0; a < 20 && n < MANY_FILES - 1; a++) {
    for (let t = 0; t < 50 && n < MANY_FILES - 1; t++) {
      for (let f = 0; f < 20 && n < MANY_FILES - 1; f++) {
        const rel = path.join('kb', `area-${String(a).padStart(2, '0')}`, `topic-${String(t).padStart(3, '0')}`,
          `article-${String(n).padStart(5, '0')}-some-descriptive-slug.md`);
        const body = frontMatter({
          type: '"Article"',
          title: `"Small article ${n}"`,
          description: `"Generated small article ${n}"`,
          generated: '{ by: "poc", at: "2026-12-12T00:00:00Z" }',
        }) + `\n# Small article ${n}\n\n` + paragraph(n).slice(0, 500);
        total += Buffer.byteLength(body);
        writeFile(path.join(root, rel), body);
        n++;
      }
    }
  }
  return { root, files: n + 1, bytes: total };
}

try {
  ensureFixtureBase();
  const force = process.argv.includes('--force');
  for (const [name, gen] of [['big-kb-repo', genBig], ['many-kb-repo', genMany]]) {
    const dir = path.join(FIXTURES, name);
    if (fs.existsSync(dir)) {
      if (!force) {
        process.stdout.write(`${name}: exists, kept (use --force to regenerate)\n`);
        continue;
      }
      removeFixtureDir(dir);
    }
    const { value, ms } = timed(gen);
    process.stdout.write(`${name}: ${value.files} .md files, ${(value.bytes / 1024 / 1024).toFixed(1)} MiB of articles, generated in ${(ms / 1000).toFixed(1)} s\n`);
  }
  process.exit(0);
} catch (err) {
  process.stderr.write(`gen-fixtures: ${err.message}\n`);
  process.exit(1);
}
