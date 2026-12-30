#!/usr/bin/env node
// Pre-renders the Log Hub static site (GitHub Pages) into tmp/site/ (impl-plan DD-18, DD-19):
//
//   index.html, features.html,    site/pages/{home,features,questions}.html wrapped by layout.mjs
//   questions.html
//   docs/<slug>.html              every user-docs/nav.json page (markdown → HTML, heading ids, TOC)
//   docs/images/                  the user-docs/images/ files those pages link to
//   deck/                         copy of site/deck/ with placeholders filled in every .html
//   log-hub-onepager/             copy of site/log-hub-onepager/, placeholders filled the same way
//   assets/                      copy of site/assets/
//   404.html                      site/pages/404.html (noindex, absolute SITE_URL links; GitHub Pages
//                                 serves it for a miss at any depth)
//   sitemap.xml                   canonical URL of every .html page except 404.html
//
// ESM exemption from the nodejs-script CJS rule: unified/remark/rehype are ESM-only packages
// (precedent: scripts/scenarios/*.mjs). Everything else follows the rule — sync file I/O,
// path.join, diagnostics on stderr, explicit exit codes.
//
// Validation (all errors are collected and printed, then exit 1, nothing is written):
//   - every relative link in every page resolves to a nav page (scripts/user-docs/links.js);
//   - site/data/example-dataset.json is consistent (dataset.mjs checkDataset);
//   - every {{ds:…}} / {{site:…}} placeholder in Home, Features, Questions, 404, the deck and the
//     one-pager is known;
//   - site/assets/favicon.svg exists (committed copy of client/public/favicon.svg);
//   - every indexable page (docs, Home, Features, Questions, deck, one-pager) has a description of
//     50–160 chars, unique across the site (docs: nav.json `description`; deck and one-pager: their
//     <meta name="description">);
//   - every sitemap URL is under SITE_URL.
// Docs pages get {{RETENTION_DAYS}} replaced by a generic phrase (DD-16).
//
// Output guard: --out must be inside the repo and not the repo root. An existing output folder is
// emptied only when it carries this script's marker file (or is empty) — never anything else.
//
// Usage: node scripts/site/build-site.mjs [--out <dir>]     (default tmp/site, relative to cwd)
// Exit codes: 0 site written, 1 validation or build failure, 2 bad arguments / refused --out.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import rehypeSlug from 'rehype-slug';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';

import { checkDataset, fillPlaceholders } from './dataset.mjs';
import { RELEASES_URL, REPO_URL, SITE_NAME, SITE_URL, canonicalUrl, page, sitemapXml } from './layout.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { loadNav, resolveLink, findLinks } = require(path.join(ROOT, 'scripts', 'user-docs', 'links.js'));

const SITE_DIR = path.join(ROOT, 'site');
const MARKER = '.loghub-site-output';
const RETENTION_PHRASE = 'the retention period configured on your server (default 30 days)';
const SITE_VALUES = { url: SITE_URL, repo: REPO_URL, releases: RELEASES_URL };
const SITE_RE = /\{\{site:([^}]*)\}\}/g;
const LEFTOVER_RE = /\{\{(?:ds|site):[^}]*\}\}/;
const DECK_TITLE_RE = /<title>([^<]*)<\/title>/;
const DECK_DESCRIPTION_RE = /<meta name="description" content="([^"]*)">/;
const DESCRIPTION_MIN = 50;
const DESCRIPTION_MAX = 160;

/** Layout pages: [source name in site/pages/, title, activeSection, description (50–160 chars)]. */
const LAYOUT_PAGES = [
  ['home', `${SITE_NAME} — your Claude Code harness, measured`, 'home', 'Self-hosted analytics for Claude Code: see what each part of your harness does to the quality, cost, speed, autonomy and safety of a session.'],
  ['features', 'Features', 'features', 'Nine questions Log Hub answers about Claude Code sessions: cost drivers, harness health, impact, speed, autonomy, team trends, tools and KB use.'],
  ['questions', 'FAQ', 'questions', 'Answers to the questions teams ask before adopting Log Hub: what data it collects, where it is stored, who can see it and how long it is kept.'],
];

function fail(code, lines) {
  for (const line of lines) process.stderr.write(`${line}\n`);
  process.exit(code);
}

function rel(p) {
  return path.relative(ROOT, p).split(path.sep).join('/');
}

function parseArgs(argv) {
  let out = path.join('tmp', 'site');
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && i + 1 < argv.length) {
      out = argv[++i];
    } else if (argv[i].startsWith('--out=')) {
      out = argv[i].slice('--out='.length);
    } else {
      fail(2, [`build-site: unknown argument: ${argv[i]}`, 'usage: node scripts/site/build-site.mjs [--out <dir>]']);
    }
  }
  if (!out) fail(2, ['build-site: --out needs a directory']);
  return { out: path.resolve(process.cwd(), out) };
}

function checkOutDir(out) {
  const r = path.relative(ROOT, out);
  if (r === '' || r.startsWith('..') || path.isAbsolute(r)) {
    fail(2, [`build-site: refusing --out ${out}: it must be a folder inside the repository, not the repository root`]);
  }
  if (fs.existsSync(out)) {
    if (!fs.statSync(out).isDirectory()) fail(2, [`build-site: refusing --out ${out}: not a directory`]);
    const entries = fs.readdirSync(out);
    if (entries.length > 0 && !entries.includes(MARKER)) {
      fail(2, [`build-site: refusing --out ${out}: folder is not empty and was not created by this script`]);
    }
  }
}

function fillSite(text) {
  return text.replace(SITE_RE, (_m, key) => {
    const k = key.trim();
    if (!Object.prototype.hasOwnProperty.call(SITE_VALUES, k)) throw new Error(`unknown site key: ${k}`);
    return SITE_VALUES[k];
  });
}

/** Fills {{site:…}} and {{ds:…}}; throws on an unknown key/format or a malformed leftover. */
function fillAll(text, ds) {
  const filled = fillPlaceholders(fillSite(text), ds);
  const left = LEFTOVER_RE.exec(filled);
  if (left) throw new Error(`unfilled placeholder: ${left[0]}`);
  return filled;
}

/** Decodes the entities escapeHtml produces, so a hand-written attribute is measured as raw text. */
function decodeAttr(s) {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Description rules (impl-plan DD-6): present, DESCRIPTION_MIN–MAX chars (raw `.length`), unique. */
function checkDescriptions(meta) {
  const errors = [];
  const seen = new Map();
  for (const m of meta) {
    if (typeof m.description !== 'string' || m.description.trim() === '') {
      errors.push(`${m.source}: description missing`);
      continue;
    }
    const len = m.description.length;
    if (len < DESCRIPTION_MIN || len > DESCRIPTION_MAX) {
      errors.push(`${m.source}: description is ${len} chars (${DESCRIPTION_MIN}–${DESCRIPTION_MAX})`);
    }
    const first = seen.get(m.description);
    if (first !== undefined) errors.push(`${m.source}: description duplicates ${first}`);
    else seen.set(m.description, m.path);
  }
  return errors;
}

function substituteRetention(md) {
  return md.split('{{RETENTION_DAYS}} days').join(RETENTION_PHRASE).split('{{RETENTION_DAYS}}').join(RETENTION_PHRASE);
}

function walk(node, fn) {
  fn(node);
  if (Array.isArray(node.children)) for (const child of node.children) walk(child, fn);
}

function hastText(node) {
  if (node.type === 'text') return node.value;
  return Array.isArray(node.children) ? node.children.map(hastText).join('') : '';
}

/**
 * remark plugin: page links → `<slug>.html[#anchor]`; a link to a page of the app (`#/route`), which
 * the site does not have, → its plain text; reports links links.js cannot resolve.
 */
function remarkSiteLinks({ fromFile, nav, errors }) {
  return (tree) => {
    walk(tree, (node) => {
      if ((node.type !== 'link' && node.type !== 'definition' && node.type !== 'image') || typeof node.url !== 'string') return;
      const res = resolveLink(node.url, fromFile, nav);
      if (res.kind === 'asset') {
        node.url = res.path; // copied to docs/images/, next to the page
      } else if (res.kind === 'page') {
        node.url = res.anchor === null ? `${res.slug}.html` : `${res.slug}.html#${res.anchor}`;
      } else if (res.kind === 'anchor' && res.anchor.startsWith('/') && node.type === 'link') {
        node.type = 'appRoute';
        delete node.url;
        node.data = { hName: 'span' };
      } else if (res.kind === 'unresolved') {
        errors.push(`${rel(fromFile)}: ${node.url}`);
      }
    });
  };
}

/**
 * remark plugin: a fenced block whose info string carries `diagram=<name>` (e.g. ```text diagram=architecture)
 * becomes a Mermaid figure from site/diagrams/<name>.mmd, with the original block kept as its
 * "Text version". The in-app help and GitHub ignore the meta and show the text block as before.
 */
function remarkSiteDiagrams({ fromFile, errors }) {
  return (tree, file) => {
    walk(tree, (node) => {
      if (node.type !== 'code' || typeof node.meta !== 'string') return;
      const m = /(?:^|\s)diagram=([a-z0-9-]+)(?:\s|$)/.exec(node.meta);
      if (!m) return;
      const src = path.join(SITE_DIR, 'diagrams', `${m[1]}.mmd`);
      if (!fs.existsSync(src)) {
        errors.push(`${rel(fromFile)}: diagram ${m[1]} has no ${rel(src)}`);
        return;
      }
      const mmd = fs.readFileSync(src, 'utf8');
      const text = node.value;
      file.data.hasDiagram = true;
      node.type = 'siteDiagram';
      delete node.value;
      node.data = {
        hName: 'figure',
        hProperties: { className: ['diagram'] },
        hChildren: [
          { type: 'element', tagName: 'pre', properties: { className: ['mermaid'] }, children: [{ type: 'text', value: mmd }] },
          {
            type: 'element',
            tagName: 'details',
            properties: { open: true },
            children: [
              { type: 'element', tagName: 'summary', properties: {}, children: [{ type: 'text', value: 'Text version' }] },
              { type: 'element', tagName: 'pre', properties: {}, children: [{ type: 'element', tagName: 'code', properties: {}, children: [{ type: 'text', value: text }] }] },
            ],
          },
        ],
      };
    });
  };
}

/** rehype plugin (after rehype-slug): collects h2/h3 into file.data.toc. */
function rehypeToc() {
  return (tree, file) => {
    const toc = [];
    walk(tree, (node) => {
      if (node.type === 'element' && (node.tagName === 'h2' || node.tagName === 'h3') && node.properties && node.properties.id) {
        toc.push({ depth: node.tagName === 'h2' ? 2 : 3, id: String(node.properties.id), text: hastText(node).trim() });
      }
    });
    file.data.toc = toc;
  };
}

/** A code name in a table cell longer than this may break, but only after a separator. */
const CELL_CODE_NOWRAP_MAX = 26;
/** Container widths (px) below which theme.css can show a table as records; keep in sync with it. */
const RECORD_WIDTHS = [360, 480, 600, 680, 750, 840, 960];

const isElement = (node, ...tags) => node.type === 'element' && tags.includes(node.tagName);

/** Splits a long name after its separators (`_ / . , - = :`) with <wbr>, so that it never breaks mid-word. */
function breakableText(value) {
  const parts = value.split(/(?<=[^_/.,\-=:\\\s][_/.,\-=:\\])(?=[^_/.,\-=:\\\s])/);
  return parts.flatMap((part, i) => [
    ...(i > 0 ? [{ type: 'element', tagName: 'wbr', properties: {}, children: [] }] : []),
    { type: 'text', value: part },
  ]);
}

/**
 * rehype plugin: makes the tables readable at every width. Code names break only after a separator,
 * and a table gets the class `records-<width>`: below that container width theme.css shows each row
 * as a record — the short columns side by side on top, every long column (`td.long`) under them over
 * the full width. A first column that needs the room (`td.record-name`) gets a line of its own above them.
 * Cells carry their column name (`data-label`) for that layout.
 */
function rehypeTables() {
  return (tree) => {
    walk(tree, (table) => {
      if (!isElement(table, 'table')) return;
      const rows = [];
      walk(table, (node) => {
        if (isElement(node, 'tr')) rows.push(node.children.filter((c) => isElement(c, 'td', 'th')));
      });
      const labels = (rows[0] ?? []).map((cell) => hastText(cell).trim());
      const proseWidth = labels.length <= 3 ? 320 : labels.length <= 5 ? 190 : 160;
      const topColumns = [];
      const longest = labels.map((_, col) => Math.max(...rows.map((row) => (row[col] ? hastText(row[col]).trim().length : 0))));
      const longColumns = longest.map((length, col) => col > 0 && length > 60);
      const numbered = longest[0] <= 3;
      // Only a row number is short: the first long column stands next to it.
      if (numbered && longColumns.slice(1).every(Boolean)) longColumns[1] = false;
      const shortCount = longColumns.filter((long) => !long).length;
      // A list of code names wraps well in half the width; a sentence does not.
      const nameIsProse = rows.slice(1).some((row) => hastText(row[0]).trim().length > 60 && !row[0].children.some((c) => isElement(c, 'code')));
      const plainText = labels.length <= 3 || /^(notes|description)$/i.test(labels[labels.length - 1]);
      const labelLong = nameIsProse || !plainText || longColumns.filter(Boolean).length > 1;
      const lead = !numbered && shortCount > 1 && (nameIsProse || shortCount > 2);
      let needed = 0;
      for (let col = 0; col < labels.length; col++) {
        let width = 0;
        for (const row of rows) {
          const cell = row[col];
          if (!cell) continue;
          const length = hastText(cell).trim().length;
          const word = Math.max(...hastText(cell).trim().split(/\s+/).map((w) => w.length));
          const short = cell.tagName === 'th' ? word * 8.5 : Math.min(length * 8, 90);
          width = Math.max(width, cell.tagName === 'td' && (longColumns[col] || length > 60) ? proseWidth : short);
          walk(cell, (node) => {
            if (!isElement(node, 'code')) return;
            const code = hastText(node);
            if (code.length <= CELL_CODE_NOWRAP_MAX) {
              node.properties = { ...node.properties, className: ['nowrap'] };
              width = Math.max(width, code.length * 8.8 + 14);
            } else {
              node.children = node.children.flatMap((c) => (c.type === 'text' ? breakableText(c.value) : [c]));
              const pieces = node.children.flatMap((c) => hastText(c).split(/\s+/));
              // The name of a row should not fall into several pieces.
              const longestPiece = Math.max(...pieces.map((p) => p.length), col === 0 ? CELL_CODE_NOWRAP_MAX : 0);
              width = Math.max(width, longestPiece * 8.8 + 14);
            }
          });
          if (cell.tagName !== 'td') continue;
          const className = longColumns[col] ? ['long'] : lead && col === 0 ? ['record-name'] : [];
          // The first column names the record; a single column of notes explains itself.
          const label = col > 0 && (!longColumns[col] || labelLong) ? { dataLabel: labels[col] } : {};
          cell.properties = { ...cell.properties, ...(className.length > 0 ? { className } : {}), ...label };
        }
        if (!longColumns[col] && !(lead && col === 0)) topColumns.push(col === 0 && numbered ? '2rem' : 'minmax(0, 1fr)');
        needed += width + 21;
      }
      // A matrix of short marks (RACI) keeps several values on a line even on a phone.
      const matrix = topColumns.length > 3 && longest.every((length, col) => col === 0 || length <= 14);
      const at = RECORD_WIDTHS.find((w) => w >= needed) ?? RECORD_WIDTHS[RECORD_WIDTHS.length - 1];
      table.properties = { ...table.properties, className: [`records-${at}`, ...(matrix ? ['records-many'] : [])], style: `--top: ${topColumns.join(' ') || 'minmax(0, 1fr)'}` };
    });
  };
}

/**
 * rehype plugin: text drawings (box characters) keep their lines and shrink to the column width
 * (`--cols`, their longest line); every other code block wraps its long lines.
 */
function rehypeCodeBlocks() {
  return (tree) => {
    walk(tree, (node) => {
      if (!isElement(node, 'pre') || (node.properties?.className ?? []).includes('mermaid')) return;
      const text = hastText(node);
      if (!/[\u2500-\u257F]/.test(text)) return;
      const cols = Math.max(...text.split('\n').map((line) => [...line].length));
      node.properties = { ...node.properties, className: ['drawing'], style: `--cols: ${cols}` };
    });
  };
}

function renderMarkdown(md, fromFile, nav, errors) {
  const file = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkSiteLinks, { fromFile, nav, errors })
    .use(remarkSiteDiagrams, { fromFile, errors })
    .use(remarkRehype)
    .use(rehypeSlug)
    .use(rehypeToc)
    .use(rehypeTables)
    .use(rehypeCodeBlocks)
    .use(rehypeStringify)
    .processSync(md);
  return { html: String(file), toc: file.data.toc || [], diagrams: file.data.hasDiagram === true };
}

function readUtf8(p, errors) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch (err) {
    errors.push(`${rel(p)}: cannot read (${err.code || err.message})`);
    return null;
  }
}

function listFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full));
  }
  return out;
}

function main() {
  const { out } = parseArgs(process.argv.slice(2));
  checkOutDir(out);

  const errors = [];
  const nav = loadNav(ROOT);
  const files = new Map();

  // Link validation over the raw markdown (same scanner as the help generator).
  const sources = new Map();
  for (const p of nav.pages) {
    const md = readUtf8(p.file, errors);
    if (md === null) continue;
    sources.set(p.slug, md);
    for (const href of findLinks(md)) {
      const res = resolveLink(href, p.file, nav);
      if (res.kind === 'unresolved') errors.push(`${rel(p.file)}: ${href}`);
      if (res.kind !== 'asset') continue;
      const src = path.join(ROOT, 'user-docs', res.path);
      if (fs.existsSync(src)) files.set(path.join('docs', res.path), fs.readFileSync(src));
      else errors.push(`${rel(p.file)}: ${href} (missing user-docs/${res.path})`);
    }
  }

  // Dataset.
  let ds = null;
  const dsFile = path.join(SITE_DIR, 'data', 'example-dataset.json');
  const dsText = readUtf8(dsFile, errors);
  if (dsText !== null) {
    try {
      ds = JSON.parse(dsText);
    } catch (err) {
      errors.push(`${rel(dsFile)}: invalid JSON (${err.message})`);
    }
  }
  if (ds !== null) for (const e of checkDataset(ds)) errors.push(`${rel(dsFile)}: ${e}`);

  // Favicon (the site keeps a committed copy; Pages does not build client/).
  if (!fs.existsSync(path.join(SITE_DIR, 'assets', 'favicon.svg'))) {
    errors.push('site/assets/favicon.svg: missing (copy of client/public/favicon.svg)');
  }

  if (errors.length === 0) {
    // Description of every indexable page: { path (POSIX output path), source (where it is authored), description }.
    const meta = [];
    // Docs pages.
    const linkErrors = [];
    nav.pages.forEach((p, i) => {
      const md = sources.get(p.slug);
      if (md === undefined) return;
      const { html, toc, diagrams } = renderMarkdown(substituteRetention(md), p.file, nav, linkErrors);
      const prev = i > 0 ? nav.pages[i - 1] : undefined;
      const next = i < nav.pages.length - 1 ? nav.pages[i + 1] : undefined;
      const outPath = `docs/${p.slug}.html`;
      meta.push({ path: outPath, source: `user-docs/nav.json: ${p.slug}`, description: p.description });
      files.set(path.join('docs', `${p.slug}.html`), page({
        title: p.title,
        depth: 1,
        nav,
        activeSection: p.section,
        activeSlug: p.slug,
        body: html,
        toc,
        prevNext: { prev, next },
        diagrams,
        path: outPath,
        description: p.description,
      }));
    });
    for (const e of linkErrors) if (!errors.includes(e)) errors.push(e);

    // Home, Features and Questions.
    for (const [name, title, activeSection, description] of LAYOUT_PAGES) {
      const src = path.join(SITE_DIR, 'pages', `${name}.html`);
      const text = readUtf8(src, errors);
      if (text === null) continue;
      const outPath = name === 'home' ? 'index.html' : `${name}.html`;
      meta.push({ path: outPath, source: `scripts/site/build-site.mjs: ${name}`, description });
      try {
        const body = fillAll(text, ds);
        files.set(outPath, page({ title, depth: 0, nav, activeSection, body, path: outPath, description }));
      } catch (err) {
        errors.push(`${rel(src)}: ${err.message}`);
      }
    }

    // 404 (absolute SITE_URL links, noindex; not in the sitemap).
    const notFoundSrc = path.join(SITE_DIR, 'pages', '404.html');
    const notFoundText = readUtf8(notFoundSrc, errors);
    if (notFoundText !== null) {
      try {
        const body = fillAll(notFoundText, ds);
        files.set('404.html', page({ title: 'Page not found', depth: 0, nav, activeSection: '404', body, notFound: true }));
      } catch (err) {
        errors.push(`${rel(notFoundSrc)}: ${err.message}`);
      }
    }

    // Deck and one-pager (standalone pages; placeholders filled in every .html) and assets (copied as is).
    for (const [dir, target, fill] of [
      [path.join(SITE_DIR, 'deck'), 'deck', true],
      [path.join(SITE_DIR, 'log-hub-onepager'), 'log-hub-onepager', true],
      [path.join(SITE_DIR, 'assets'), 'assets', false],
    ]) {
      if (!fs.existsSync(dir)) {
        if (fill) errors.push(`${rel(dir)}: missing`);
        continue;
      }
      for (const f of listFiles(dir)) {
        const src = path.join(dir, f);
        if (fill && f.toLowerCase().endsWith('.html')) {
          let filled;
          try {
            filled = fillAll(fs.readFileSync(src, 'utf8'), ds);
          } catch (err) {
            errors.push(`${rel(src)}: ${err.message}`);
            continue;
          }
          files.set(path.join(target, f), filled);
          const dm = DECK_DESCRIPTION_RE.exec(filled);
          if (dm) meta.push({ path: `${target}/${f.split(path.sep).join('/')}`, source: rel(src), description: decodeAttr(dm[1]) });
          else errors.push(`${rel(src)}: <meta name="description"> missing`);
          if (!DECK_TITLE_RE.test(filled)) errors.push(`${rel(src)}: <title> missing`);
        } else {
          files.set(path.join(target, f), fs.readFileSync(src));
        }
      }
    }

    // Descriptions: present, 50–160 chars, unique.
    for (const e of checkDescriptions(meta)) errors.push(e);

    // Sitemap: every .html page except 404.html, canonical URLs (last, once all pages are in `files`).
    const urls = [];
    for (const key of files.keys()) {
      const posix = key.split(path.sep).join('/');
      if (!posix.toLowerCase().endsWith('.html') || posix === '404.html') continue;
      const url = canonicalUrl(posix);
      if (!url.startsWith(SITE_URL)) errors.push(`sitemap: ${url} is not under SITE_URL`);
      urls.push(url);
    }
    files.set('sitemap.xml', sitemapXml(urls));
  }

  if (errors.length > 0) {
    fail(1, ['build-site: failed —', ...errors.map((e) => `  ${e}`)]);
  }

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, MARKER), 'Generated by scripts/site/build-site.mjs — safe to delete.\n');
  for (const [relPath, content] of files) {
    const dest = path.join(out, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  }
  process.stdout.write(`build-site: wrote ${files.size} files to ${rel(out)}\n`);
  process.exit(0);
}

main();
