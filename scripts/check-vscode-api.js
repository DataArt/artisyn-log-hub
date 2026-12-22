#!/usr/bin/env node
'use strict';
// Checks that the VS Code extension and the Log Hub server / client still agree on their contract
// (docs/knowledgebase/vscode-extension-api-contract.md, skill vscode-api-compat):
//   1. every /api/v1/… or /health/… path in vscode-extension/src (tests excluded) is a row of the
//      article's "HTTP routes" table, and every row with caller `extension` is still used;
//   2. every route row has a contract registry row (`route: '<METHOD> <path>'`) in
//      server/test/contract/registry/;
//   3. the extension's `*_CAPABILITY` constants equal the "Capabilities" table, and every one is in
//      SERVER_CAPABILITIES (server/src/health/health.controller.ts);
//   4. every "Client routes" row is a route of client/src/app-routes.ts;
//   5. every "Frame messages" type appears in the client's embed-mode.ts and in the extension;
//   6. the "API versions" table (0, 1, 2, … each adding one capability), the extension's
//      API_LEVELS / EXTENSION_API_VERSION (vscode-extension/src/decisions.ts), the server's
//      VSCODE_API_VERSION and the contract row F01-health-version's `vscodeApi` agree.
// Prints one line per problem to stderr; exit 0 when there is none, 1 otherwise.
//
// Usage: node scripts/check-vscode-api.js

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ARTICLE = path.join(ROOT, 'docs', 'knowledgebase', 'vscode-extension-api-contract.md');
const EXT_SRC = path.join(ROOT, 'vscode-extension', 'src');
const REGISTRY = path.join(ROOT, 'server', 'test', 'contract', 'registry');
const HEALTH = path.join(ROOT, 'server', 'src', 'health', 'health.controller.ts');
const APP_ROUTES = path.join(ROOT, 'client', 'src', 'app-routes.ts');
const CLIENT_EMBED = path.join(ROOT, 'client', 'src', 'viewer', 'lib', 'embed-mode.ts');
const DECISIONS = path.join(EXT_SRC, 'decisions.ts');
const F01 = path.join(REGISTRY, 'f01-infra.ts');

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

/** Every `.ts` file under a folder, `__tests__` folders skipped. */
function tsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') out.push(...tsFiles(full));
    } else if (entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** The rows of the table under `## <heading>` (or `###`): each row's cells, backticks kept. */
function tableRows(markdown, heading) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{2,3} /.test(l) && l.replace(/^#+ /, '').trim() === heading);
  if (start === -1) throw new Error(`the article has no "## ${heading}" section`);
  const rows = [];
  for (let i = start + 1; i < lines.length && !lines[i].startsWith('#'); i += 1) {
    const line = lines[i].trim();
    if (!line.startsWith('|') || /^\|[\s|:-]+\|$/.test(line)) continue;
    rows.push(line.slice(1, -1).split('|').map((c) => c.trim()));
  }
  // The first row is the header.
  return rows.slice(1);
}

/** The text inside the first backticks of a cell. */
function code(cell) {
  const m = /`([^`]+)`/.exec(cell);
  return m ? m[1] : null;
}

/** Code with comment lines dropped (doc comments name routes the code does not call). */
function codeLines(text) {
  return text
    .split(/\r?\n/)
    .filter((l) => {
      const t = l.trim();
      return !t.startsWith('*') && !t.startsWith('/*') && !t.startsWith('//');
    })
    .join('\n');
}

/** `/api/v1/…` and `/health/…` paths the extension's code calls, `${…}` segments as `:id`. */
function extensionPaths() {
  const found = new Set();
  for (const file of tsFiles(EXT_SRC)) {
    const text = codeLines(read(file));
    const re = /\/(?:api\/v1|health)\/(?:[A-Za-z0-9_.-]+|\$\{[^}]+\})(?:\/(?:[A-Za-z0-9_.-]+|\$\{[^}]+\}))*/g;
    for (const m of text.matchAll(re)) found.add(m[0].replace(/\$\{[^}]+\}/g, ':id'));
  }
  return found;
}

/** The `route: '<METHOD> <path>'` strings of the contract registry. */
function registryRoutes() {
  const routes = new Set();
  for (const file of fs.readdirSync(REGISTRY)) {
    if (!file.endsWith('.ts')) continue;
    for (const m of read(path.join(REGISTRY, file)).matchAll(/route:\s*'([A-Z]+ [^']+)'/g)) routes.add(m[1]);
  }
  return routes;
}

/** The integer of `const NAME = <n>;` in a file. */
function intConst(text, name, file) {
  const m = new RegExp(`const ${name}(?::[^=]+)?\\s*=\\s*(\\d+);`).exec(text);
  if (!m) throw new Error(`no ${name} = <integer> in ${file}`);
  return Number(m[1]);
}

/** The extension's API_LEVELS: `{ level: n, capability: X_CAPABILITY }` entries, constants resolved. */
function apiLevels(text) {
  const caps = {};
  for (const m of text.matchAll(/export const ([A-Z_]+_CAPABILITY) = '([^']+)'/g)) caps[m[1]] = m[2];
  const block = /API_LEVELS[^=]*=\s*\[([\s\S]*?)\];/.exec(text);
  if (!block) throw new Error('no API_LEVELS array in vscode-extension/src/decisions.ts');
  return [...block[1].matchAll(/level:\s*(\d+),\s*capability:\s*([A-Z_]+)/g)].map((m) => ({
    level: Number(m[1]),
    capability: caps[m[2]] || null,
  }));
}

/** A string array literal `NAME … = [ 'a', 'b' ]` of a file. */
function stringArray(text, name) {
  const m = new RegExp(`${name}[^=]*=\\s*\\[([^\\]]*)\\]`).exec(text);
  if (!m) throw new Error(`no ${name} array found`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

function main() {
  const problems = [];
  const article = read(ARTICLE);

  // 1 + 2. HTTP routes.
  const routeRows = tableRows(article, 'HTTP routes').map((cells) => ({ route: code(cells[0]), caller: cells[1] }));
  const used = extensionPaths();
  const documented = new Set();
  const registry = registryRoutes();
  for (const row of routeRows) {
    if (!row.route) {
      problems.push('HTTP routes: a row without a `METHOD /path` in its first cell');
      continue;
    }
    const routePath = row.route.split(' ')[1];
    documented.add(routePath);
    if (row.caller === 'extension' && !used.has(routePath)) {
      problems.push(`HTTP routes: ${row.route} is listed for the extension, which no longer calls it`);
    }
    if (!registry.has(row.route)) {
      problems.push(`HTTP routes: ${row.route} has no contract registry row (server/test/contract/registry/)`);
    }
  }
  for (const p of used) {
    if (!documented.has(p)) problems.push(`HTTP routes: the extension calls ${p}, which the article does not list`);
  }

  // 3. Capabilities.
  const documentedCaps = tableRows(article, 'Capabilities').map((cells) => code(cells[0])).filter(Boolean);
  const extensionCaps = new Set();
  for (const file of tsFiles(EXT_SRC)) {
    for (const m of read(file).matchAll(/export const [A-Z_]+_CAPABILITY = '([^']+)'/g)) extensionCaps.add(m[1]);
  }
  const serverCaps = stringArray(read(HEALTH), 'SERVER_CAPABILITIES');
  for (const c of extensionCaps) {
    if (!documentedCaps.includes(c)) problems.push(`Capabilities: the extension uses ${c}, which the article does not list`);
    if (!serverCaps.includes(c)) problems.push(`Capabilities: the extension uses ${c}, which SERVER_CAPABILITIES lacks`);
  }
  for (const c of documentedCaps) {
    if (!extensionCaps.has(c)) problems.push(`Capabilities: ${c} is listed, but the extension has no constant for it`);
    if (!serverCaps.includes(c)) problems.push(`Capabilities: ${c} is listed, but SERVER_CAPABILITIES lacks it (never remove one)`);
  }

  // 4. Client routes.
  const appRoutes = new Set([...read(APP_ROUTES).matchAll(/:\s*'(\/[^']*)'/g)].map((m) => m[1]));
  for (const cells of tableRows(article, 'Client routes and parameters')) {
    const route = code(cells[0]);
    if (route && !appRoutes.has(route)) problems.push(`Client routes: ${route} is not a route of client/src/app-routes.ts`);
  }

  // 5. Frame messages.
  const clientEmbed = read(CLIENT_EMBED);
  const extensionText = tsFiles(EXT_SRC).map(read).join('\n');
  for (const cells of tableRows(article, 'Frame messages')) {
    const type = code(cells[0]);
    if (!type) continue;
    // Built (`type: 'x'`) or matched (`type === 'x'`) — either side may do either.
    const literal = new RegExp(`type(?::|\\s*===)\\s*'${type}'`);
    if (!literal.test(clientEmbed)) problems.push(`Frame messages: ${type} does not appear in the client's embed-mode.ts`);
    if (!literal.test(extensionText)) problems.push(`Frame messages: ${type} does not appear in the extension`);
  }

  // 6. API versions.
  const versionRows = tableRows(article, 'API versions').map((cells) => ({
    version: Number(code(cells[0])),
    capability: code(cells[1]),
  }));
  versionRows.forEach((row, i) => {
    if (row.version !== i) problems.push(`API versions: row ${i + 1} is version ${row.version}, expected ${i} (0, 1, 2, … in order)`);
    if (i > 0 && !row.capability) problems.push(`API versions: version ${row.version} adds no capability`);
    if (row.capability && !serverCaps.includes(row.capability)) {
      problems.push(`API versions: ${row.capability} (version ${row.version}) is not in SERVER_CAPABILITIES`);
    }
  });
  const topVersion = versionRows.length - 1;
  const decisions = read(DECISIONS);
  const levels = apiLevels(decisions);
  const tableLevels = versionRows.slice(1);
  if (levels.length !== tableLevels.length) {
    problems.push(`API versions: the table has ${tableLevels.length} levels above 0, API_LEVELS has ${levels.length}`);
  }
  levels.forEach((l, i) => {
    const row = tableLevels[i];
    if (row && (row.version !== l.level || row.capability !== l.capability)) {
      problems.push(`API versions: API_LEVELS entry ${i + 1} is ${l.level} → ${l.capability}, the table says ${row.version} → ${row.capability}`);
    }
  });
  const extVersion = intConst(decisions, 'EXTENSION_API_VERSION', 'decisions.ts');
  const serverVersion = intConst(read(HEALTH), 'VSCODE_API_VERSION', 'health.controller.ts');
  if (extVersion !== topVersion) problems.push(`API versions: EXTENSION_API_VERSION is ${extVersion}, the table ends at ${topVersion}`);
  if (serverVersion !== topVersion) problems.push(`API versions: VSCODE_API_VERSION is ${serverVersion}, the table ends at ${topVersion}`);
  const f01 = /vscodeApi:\s*(\d+)/.exec(read(F01));
  if (!f01 || Number(f01[1]) !== topVersion) {
    problems.push(`API versions: contract row F01-health-version expects vscodeApi ${f01 ? f01[1] : '(none)'}, the table ends at ${topVersion}`);
  }

  for (const p of problems) process.stderr.write(`check-vscode-api: ${p}\n`);
  process.stdout.write(
    `check-vscode-api: ${routeRows.length} routes, ${documentedCaps.length} capabilities, API version ${topVersion} checked; ${problems.length} problem(s)\n`,
  );
  return problems.length === 0 ? 0 : 1;
}

try {
  process.exit(main());
} catch (err) {
  process.stderr.write(`check-vscode-api error: ${err.message}\n`);
  process.exit(1);
}
