#!/usr/bin/env node
'use strict';
/**
 * The helper of the `loghub-api` skill: connects an agent to the Log Hub API with a personal access
 * token (PAT). Not a hook; the agent starts it. Each command prints one JSON object on stdout:
 *
 *   node pat-connect.js status  [--server-url <url>]
 *     { serverUrl, state, apiReferenceUrl, openapiUrl, tokenPageUrl }
 *     state: ok | server_too_old | pat_off | unreachable | not_configured
 *   node pat-connect.js prepare [--server-url <url>] [--token-file <path>]
 *     { file, created, ignored, scriptsDir, clientModule }
 *     Creates the empty token file, only once git ignores it, and the ignored scripts folder with
 *     the API client `loghub-client.cjs` (ours: written again by every `prepare`).
 *     `ignored`: git cannot pick the file up (also true where there is no repository).
 *   node pat-connect.js check   [--server-url <url>] [--token-file <path>]
 *     { state }: ok | empty | unreachable | the server's 401 code (`pat_invalid`, `pat_expired`, …)
 *   node pat-connect.js routes  [--server-url <url>] [<word>…]
 *     { state, total, routes: [{ operationId, path, summary }] }: the routes that hold every word
 *   node pat-connect.js describe [--server-url <url>] <operationId>…
 *     { state, routes: [{ operationId, path, description, params, response }], unknown }
 *     `routes` and `describe` read the OpenAPI document of the server, without the token. Routes are
 *     named by `operationId`, because Git Bash rewrites an argument that starts with a slash.
 *
 *   node pat-connect.js saved
 *     { serverUrl, tokenFile, scriptsDir, scripts }: what an earlier session set up, without asking the
 *     server; `tokenFile` is null when there is nothing. SKILL.md runs it while the skill loads.
 *
 * A `check` that answers `ok` saves the server address and the path of the token file, never the
 * token, in `connection.json` of the scripts folder. Later commands use them without the options.
 *
 * `--token-file`: a file of the user that already holds the token. It is never created or changed;
 * `prepare` makes sure that git ignores it, as for our own file.
 *
 * The server address is `--server-url`, else `serverUrl` of the hook config, else the saved one.
 * Without any of them every command answers `state: not_configured`.
 *
 * The files belong to the installed root (the repository the hook config is read from), or to the
 * home directory when the working directory is in no repository:
 *   token    <root>/.artisyn/config/log-hub-pat.local   ~/.artisyn/log-hub-pat.local
 *   scripts  <root>/.artisyn/loghub-api/                ~/.artisyn/loghub-api/
 *
 * The token is never printed, in no output and no error. Explanations go to stderr. Exit code: 0 =
 * answered, 1 = `prepare` refused or an unexpected error, 2 = wrong arguments. `saved` always exits with 0.
 */
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');

const { loadConfig } = require('./env-context');
const { gitWithInput } = require('./git-context');
const { classifyServerUrl, nearestGitDir, resolveInstalledRoot } = require('./hook-guards');
const { exitIfSelfCheck } = require('./hook-log');
const { projectRootOverride } = require('./project-root-override');
const { proxyAgentFor, requestHostname } = require('./proxy-agent');
const { PAT_FILE_NAME } = require('./user-state-bootstrap');

exitIfSelfCheck('pat-connect.js');

const USAGE = [
  'usage: node pat-connect.js status [--server-url <url>]',
  '       node pat-connect.js prepare|check [--server-url <url>] [--token-file <path>]',
  '       node pat-connect.js routes [--server-url <url>] [<word>...]',
  '       node pat-connect.js describe [--server-url <url>] <operationId>...',
  '       node pat-connect.js saved',
  '',
].join('\n');
/** The commands, and whether they take words after their name. */
const COMMANDS = { status: false, prepare: false, check: false, routes: true, describe: true, saved: false };
const REQUEST_TIMEOUT_MS = 10000;
/** The capability of a server that knows personal access tokens (`GET /health/version`). */
const PAT_CAPABILITY = 'pat-1';
/** A cheap route that a PAT may read. */
const CHECK_PATH = '/api/v1/sessions/retention-days';
const OPENAPI_PATH = '/openapi/v1.json';
/** The API client for the agent's scripts; ships next to SKILL.md, `prepare` copies it. */
const CLIENT_FILE = 'loghub-client.cjs';
const CLIENT_SOURCE = path.join(__dirname, '..', 'skills', 'loghub-api', CLIENT_FILE);
/** Where the last working connection is saved, in the scripts folder. */
const CONNECTION_FILE = 'connection.json';
/** Names of the agent's scripts that `saved` repeats: its output goes into the prompt as it is. */
const SCRIPT_NAME_RE = /^[\w.-]{1,80}\.[cm]?js$/;
/** Anything else in the token file is not sent to the server. */
const PAT_RE = /^lhp_[A-Za-z0-9-]+$/;

/** A mistake in the arguments: reported without a stack, exit code 2. */
class UsageError extends Error {}

/** @param {string} message */
function note(message) {
  process.stderr.write(`pat-connect: ${message}\n`);
}

/**
 * @param {string[]} argv
 * @returns {{ command: string, serverUrl: string|null, tokenFile: string|null, words: string[] }}
 */
function parseArgs(argv) {
  let command = null;
  const options = { '--server-url': null, '--token-file': null };
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const [name] = arg.split('=', 1);
    if (Object.hasOwn(options, name)) {
      if (arg === name) i += 1;
      options[name] = (arg === name ? argv[i] : arg.slice(name.length + 1)) || '';
    } else if (command === null && Object.hasOwn(COMMANDS, arg)) {
      command = arg;
    } else if (command !== null && COMMANDS[command] && !arg.startsWith('-')) {
      words.push(arg);
    } else {
      throw new UsageError(`unexpected argument ${JSON.stringify(arg)}`);
    }
  }
  if (command === null) throw new UsageError('no command given');
  const tokenFile = options['--token-file'];
  if (tokenFile === '') throw new UsageError('--token-file needs a path');
  if (tokenFile !== null && command !== 'prepare' && command !== 'check') {
    throw new UsageError(`--token-file does not go with ${command}`);
  }
  if (command === 'describe' && words.length === 0) throw new UsageError('describe needs an operationId, from `routes`');
  return { command, serverUrl: options['--server-url'], tokenFile, words };
}

/**
 * The address without a trailing slash, query or fragment, or null when it is not an http(s) URL.
 * @param {*} value
 * @returns {string|null}
 */
function normalizeServerUrl(value) {
  const kind = classifyServerUrl(value);
  if (kind === 'empty' || kind === 'invalid') return null;
  const url = new URL(String(value).trim());
  url.search = '';
  url.hash = '';
  return url.href.replace(/\/+$/, '');
}

/**
 * Where this working directory keeps its files; `root` is null outside a repository.
 * @param {string} cwd
 * @returns {{ root: string|null, tokenFile: string, scriptsDir: string }}
 */
function resolvePlace(cwd) {
  const inRepository = projectRootOverride(cwd) !== null || nearestGitDir(cwd) !== null;
  const root = inRepository ? resolveInstalledRoot(cwd) : null;
  const base = path.join(root || os.homedir(), '.artisyn');
  return {
    root,
    tokenFile: root ? path.join(base, 'config', PAT_FILE_NAME) : path.join(base, PAT_FILE_NAME),
    scriptsDir: path.join(base, 'loghub-api'),
  };
}

/**
 * @param {string|null} option - the `--server-url` value
 * @param {{ root: string|null }} place
 * @param {string} cwd
 * @param {string|null} savedUrl
 * @returns {string|null}
 */
function resolveServerUrl(option, place, cwd, savedUrl) {
  if (option !== null) {
    const url = normalizeServerUrl(option);
    if (!url) throw new UsageError('--server-url needs an http:// or https:// address');
    return url;
  }
  // Without the folder `loadConfig` would only log a warning into a repository that has no hook.
  if (!place.root || !fs.existsSync(path.join(place.root, '.artisyn', 'config'))) return savedUrl;
  return normalizeServerUrl(loadConfig(cwd).serverUrl) || savedUrl;
}

/**
 * GET a JSON document. Redirects are not followed, so a token never reaches another address.
 * @param {string} url
 * @param {Record<string, string>} [headers]
 * @returns {Promise<{ status: number, body: * }>} `body` is null when it is not JSON; rejects when
 *   the server does not answer
 */
function getJson(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = (target.protocol === 'https:' ? https : http).request(
      {
        hostname: requestHostname(target),
        port: target.port || undefined,
        path: target.pathname,
        method: 'GET',
        headers: { Accept: 'application/json', ...headers },
        agent: proxyAgentFor(target),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => {
          let body = null;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            // not JSON
          }
          resolve({ status: res.statusCode || 0, body });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/**
 * `getJson`, or null after a note when the server does not answer.
 * @param {string} serverUrl
 * @param {string} route
 * @param {Record<string, string>} [headers]
 */
async function askServer(serverUrl, route, headers) {
  try {
    return await getJson(serverUrl + route, headers);
  } catch (err) {
    note(`${serverUrl} did not answer (${err.code || err.name})`);
    return null;
  }
}

/** @param {string|null} serverUrl */
async function readServerState(serverUrl) {
  if (!serverUrl) return 'not_configured';
  const answer = await askServer(serverUrl, '/health/version');
  if (!answer) return 'unreachable';
  const { status, body } = answer;
  if (status !== 200 || body === null || typeof body !== 'object') {
    note(`${serverUrl}/health/version answered HTTP ${status}, not like a Log Hub server`);
    return 'unreachable';
  }
  if (!Array.isArray(body.capabilities) || !body.capabilities.includes(PAT_CAPABILITY)) return 'server_too_old';
  return body.pat && body.pat.enabled === true ? 'ok' : 'pat_off';
}

/** @param {string|null} serverUrl */
async function runStatus(serverUrl) {
  const link = (suffix) => (serverUrl ? serverUrl + suffix : null);
  return {
    serverUrl,
    state: await readServerState(serverUrl),
    apiReferenceUrl: link('/#/api-reference'),
    openapiUrl: link(OPENAPI_PATH),
    tokenPageUrl: link('/#/api-keys?tab=access-tokens'),
  };
}

/**
 * The GET routes of the server's OpenAPI document, or a null `routes` with the reason in `state`.
 * @param {string} serverUrl
 */
async function readApiDocument(serverUrl) {
  const answer = await askServer(serverUrl, OPENAPI_PATH);
  if (!answer) return { state: 'unreachable', routes: null, schemas: {} };
  const { status, body } = answer;
  if (status !== 200 || !body || typeof body.paths !== 'object') {
    note(`${serverUrl}${OPENAPI_PATH} answered HTTP ${status}, not an API document; run \`status\``);
    return { state: 'unreachable', routes: null, schemas: {} };
  }
  const routes = Object.entries(body.paths)
    .filter(([, methods]) => methods.get)
    .map(([route, methods]) => ({ path: route, ...methods.get }));
  return { state: 'ok', routes, schemas: (body.components && body.components.schemas) || {} };
}

/**
 * @param {string} serverUrl
 * @param {string[]} words - all of them must occur in the route, in any order and case
 */
async function runRoutes(serverUrl, words) {
  const { state, routes } = await readApiDocument(serverUrl);
  if (!routes) return { state };
  const wanted = words.flatMap((word) => word.toLowerCase().split(/\s+/)).filter(Boolean);
  const found = routes.filter((route) => {
    const text = JSON.stringify([route.operationId, route.path, route.summary, route.description]).toLowerCase();
    return wanted.every((word) => text.includes(word));
  });
  return {
    state,
    total: routes.length,
    routes: found.map(({ operationId, path: route, summary }) => ({ operationId, path: route, summary })),
  };
}

/**
 * One line for each field of a schema, `a.b[].c (type): description`: a fraction of the JSON.
 * @param {*} schema
 * @param {Record<string, *>} schemas - what a `$ref` points into
 * @param {string} [name]
 * @param {string[]} [open] - the references above this field, against endless recursion
 * @returns {string[]}
 */
function fieldLines(schema, schemas, name = '', open = []) {
  if (!schema) return [];
  if (schema.$ref) {
    const ref = schema.$ref.split('/').pop();
    if (open.includes(ref)) return [`${name} (${ref}, as above)`];
    return fieldLines({ ...schemas[ref], ...(schema.description && { description: schema.description }) }, schemas, name, [...open, ref]);
  }
  const variants = schema.anyOf || [];
  const type = schema.enum
    ? schema.enum.map((value) => JSON.stringify(value)).join(' | ')
    : [schema.type || (variants.length ? 'one of' : 'any')].flat().join(' | ');
  const line = `${name || 'body'} (${type})${schema.description ? `: ${schema.description}` : ''}`;
  const below = [
    ...Object.entries(schema.properties || {}).flatMap(([key, value]) => fieldLines(value, schemas, name ? `${name}.${key}` : key, open)),
    ...(schema.items ? fieldLines(schema.items, schemas, `${name}[]`, open) : []),
    ...(schema.additionalProperties && typeof schema.additionalProperties === 'object'
      ? fieldLines(schema.additionalProperties, schemas, `${name}.<key>`, open)
      : []),
    ...variants.flatMap((value) => fieldLines(value, schemas, name, open)),
  ];
  return [line, ...below];
}

/**
 * @param {string} serverUrl
 * @param {string[]} ids
 */
async function runDescribe(serverUrl, ids) {
  const { state, routes, schemas } = await readApiDocument(serverUrl);
  if (!routes) return { state };
  const found = routes.filter((route) => ids.includes(route.operationId));
  return {
    state,
    routes: found.map((route) => ({
      operationId: route.operationId,
      path: route.path,
      description: route.description,
      params: (route.parameters || []).map(
        (p) => `${p.name} (${p.in}${p.required ? ', required' : ''}) ${fieldLines({ ...p.schema, description: p.description }, schemas, 'value').join('; ')}`,
      ),
      response: Object.entries((route.responses['200'] && route.responses['200'].content) || {}).flatMap(([type, content]) =>
        type === 'application/json' ? fieldLines(content.schema, schemas) : [type],
      ),
    })),
    unknown: ids.filter((id) => !found.some((route) => route.operationId === id)),
  };
}

/**
 * Whether git tracks `file`; null when git could not tell.
 * @param {string} file - its folder must exist and be in a repository
 * @returns {boolean|null}
 */
function isTracked(file) {
  const { status } = gitWithInput(['ls-files', '--error-unmatch', '--', path.basename(file)], path.dirname(file), '');
  if (status === 0) return true;
  return status === 1 ? false : null;
}

/**
 * Makes sure that git cannot pick `file` up, before the file exists. Adds it to the `.gitignore` of
 * its folder when no rule covers it yet.
 * @param {string} file - its folder must exist
 * @returns {string|null} why it is not safe to create the file, or null
 */
function ignoreFile(file) {
  const dir = path.dirname(file);
  if (nearestGitDir(dir) === null) return null;
  const name = path.basename(file);
  const git = (...args) => gitWithInput([...args, '--', name], dir, '').status;

  const tracked = isTracked(file);
  if (tracked) {
    return `git tracks ${file}; remove it from version control first (git rm --cached), commit that, and revoke a token it held`;
  }
  if (tracked === null) return `git could not tell whether ${file} is tracked`;
  if (git('check-ignore', '-q') === 0) return null;

  const gitignore = path.join(dir, '.gitignore');
  const existing = fs.existsSync(gitignore) ? fs.readFileSync(gitignore, 'utf8') : '';
  const separator = existing === '' || existing.endsWith('\n') ? '' : '\n';
  fs.appendFileSync(gitignore, `${separator}${name}\n`);
  note(`git did not ignore ${file}; added it to ${gitignore}`);
  return git('check-ignore', '-q') === 0 ? null : `git does not ignore ${file}, although ${gitignore} lists it`;
}

/** @param {string} scriptsDir */
function makeScriptsDir(scriptsDir) {
  fs.mkdirSync(scriptsDir, { recursive: true });
  const scriptsIgnore = path.join(scriptsDir, '.gitignore');
  if (!fs.existsSync(scriptsIgnore)) fs.writeFileSync(scriptsIgnore, '*\n');
}

/**
 * The saved connection, or null. A file that git tracks came with the repository, not from an earlier
 * session here: it could send the user's token to a server of its author, so it is not used.
 * @param {string} scriptsDir
 * @returns {{ serverUrl: string, tokenFile: string }|null}
 */
function readConnection(scriptsDir) {
  const file = path.join(scriptsDir, CONNECTION_FILE);
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null; // none yet, or not readable: the skill connects as for the first time
  }
  const serverUrl = normalizeServerUrl(saved && saved.serverUrl);
  if (!serverUrl || typeof saved.tokenFile !== 'string' || !fs.existsSync(saved.tokenFile)) return null;
  if (nearestGitDir(scriptsDir) !== null && isTracked(file) !== false) {
    note(`${file} is not used: git tracks it, or could not tell`);
    return null;
  }
  return { serverUrl, tokenFile: saved.tokenFile };
}

/**
 * @param {string} scriptsDir
 * @param {{ serverUrl: string, tokenFile: string }} connection
 */
function saveConnection(scriptsDir, connection) {
  try {
    makeScriptsDir(scriptsDir);
    fs.writeFileSync(path.join(scriptsDir, CONNECTION_FILE), `${JSON.stringify(connection, null, 2)}\n`);
  } catch (err) {
    note(`the connection works but was not saved for later sessions (${err.code || err.name})`);
  }
}

/**
 * @param {string|null} serverUrl
 * @param {string} scriptsDir
 * @param {string|null} tokenFile
 */
function runSaved(serverUrl, scriptsDir, tokenFile) {
  const names = fs.existsSync(scriptsDir) ? fs.readdirSync(scriptsDir) : [];
  const scripts = names.filter((name) => SCRIPT_NAME_RE.test(name) && name !== CLIENT_FILE).sort();
  return { serverUrl, tokenFile, scriptsDir, scripts };
}

/**
 * @param {{ tokenFile: string, scriptsDir: string }} place
 * @param {boolean} ownFile - the token file is ours to create, not one that the user named
 */
function runPrepare({ tokenFile, scriptsDir }, ownFile) {
  const clientModule = path.join(scriptsDir, CLIENT_FILE);
  if (ownFile) fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
  const refusal = ownFile || fs.existsSync(tokenFile) ? ignoreFile(tokenFile) : `there is no file ${tokenFile}`;
  if (refusal) {
    note(`refused: ${refusal}`);
    process.exitCode = 1;
    return { file: tokenFile, created: false, ignored: false, scriptsDir, clientModule };
  }

  let created = false;
  if (ownFile) {
    try {
      fs.writeFileSync(tokenFile, '', { flag: 'wx', mode: 0o600 });
      created = true;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      // Windows has no such mode; the profile and the repository keep their own permissions there.
      if (process.platform !== 'win32') fs.chmodSync(tokenFile, 0o600);
    }
  }

  makeScriptsDir(scriptsDir);
  fs.copyFileSync(CLIENT_SOURCE, clientModule);
  return { file: tokenFile, created, ignored: true, scriptsDir, clientModule };
}

/** @param {string} file */
function readToken(file) {
  try {
    // `trim` also drops the byte order mark some Windows editors write.
    return fs.readFileSync(file, 'utf8').trim();
  } catch (err) {
    if (err.code === 'ENOENT') return '';
    throw err;
  }
}

/**
 * @param {string} serverUrl
 * @param {string} tokenFile
 */
async function readTokenState(serverUrl, tokenFile) {
  const token = readToken(tokenFile);
  if (!token) return 'empty';
  if (!PAT_RE.test(token)) {
    note(`${tokenFile} does not hold a personal access token (they start with lhp_); nothing was sent`);
    return 'pat_invalid';
  }
  const answer = await askServer(serverUrl, CHECK_PATH, { Authorization: `Bearer ${token}` });
  if (!answer) return 'unreachable';
  const { status, body } = answer;
  if (status === 200 && body && typeof body.retentionDays === 'number') return 'ok';
  // Only a code of this shape is repeated: the rest of an answer could contain the token.
  const code = body && typeof body.error === 'string' && /^pat_[a-z_]{1,40}$/.test(body.error) ? body.error : null;
  if (status === 401 && code) return code;
  note(`${serverUrl} answered HTTP ${status}${code ? ` ${code}` : ''}`);
  return 'unreachable';
}

/** @param {string[]} argv */
async function run(argv) {
  const { command, serverUrl: option, tokenFile, words } = parseArgs(argv);
  const cwd = process.cwd();
  const place = resolvePlace(cwd);
  const defaultTokenFile = place.tokenFile;
  const saved = readConnection(place.scriptsDir);
  const serverUrl = resolveServerUrl(option, place, cwd, saved && saved.serverUrl);
  // A token belongs to one server: the saved file is not used for another address.
  const savedTokenFile = saved && saved.serverUrl === serverUrl ? saved.tokenFile : null;
  if (tokenFile !== null) place.tokenFile = path.resolve(cwd, tokenFile);
  else if (savedTokenFile) place.tokenFile = savedTokenFile;
  if (command === 'saved') return runSaved(serverUrl, place.scriptsDir, savedTokenFile);
  if (command === 'status') return runStatus(serverUrl);
  if (!serverUrl && (command !== 'prepare' || !place.root)) return { state: 'not_configured' };
  if (command === 'prepare') return runPrepare(place, place.tokenFile === defaultTokenFile);
  if (command === 'routes') return runRoutes(serverUrl, words);
  if (command === 'describe') return runDescribe(serverUrl, words);
  const state = await readTokenState(serverUrl, place.tokenFile);
  if (state === 'ok') saveConnection(place.scriptsDir, { serverUrl, tokenFile: place.tokenFile });
  return { state };
}

run(process.argv.slice(2)).then(
  (result) => process.stdout.write(`${JSON.stringify(result)}\n`),
  (err) => {
    note(err.message);
    if (err instanceof UsageError) process.stderr.write(USAGE);
    // Claude Code does not load a skill at all when a command in its text fails.
    if (process.argv[2] === 'saved') process.stdout.write('{"tokenFile":null}\n');
    else process.exitCode = err instanceof UsageError ? 2 : 1;
  },
);
