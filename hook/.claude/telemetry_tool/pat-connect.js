#!/usr/bin/env node
'use strict';
/**
 * The helper of the `loghub-api` skill: connects an agent to the Log Hub API with a personal access
 * token (PAT). Not a hook; the agent starts it. Each command prints one JSON object on stdout:
 *
 *   node pat-connect.js status  [--server-url <url>]
 *     { serverUrl, state, apiReferenceUrl, openapiUrl, tokenPageUrl }
 *     state: ok | server_too_old | pat_off | unreachable | not_configured
 *   node pat-connect.js prepare [--server-url <url>]
 *     { file, created, ignored, scriptsDir }
 *     Creates the empty token file, only once git ignores it, and the ignored scripts folder.
 *     `ignored`: git cannot pick the file up (also true where there is no repository).
 *   node pat-connect.js check   [--server-url <url>]
 *     { state }: ok | empty | unreachable | the server's 401 code (`pat_invalid`, `pat_expired`, …)
 *
 * The server address is `--server-url`, else `serverUrl` of the hook config. Outside a repository
 * there is no hook config: without `--server-url` every command answers `state: not_configured`.
 *
 * The files belong to the installed root (the repository the hook config is read from), or to the
 * home directory when the working directory is in no repository:
 *   token    <root>/.artisyn/config/log-hub-pat.local   ~/.artisyn/log-hub-pat.local
 *   scripts  <root>/.artisyn/loghub-api/                ~/.artisyn/loghub-api/
 *
 * The token is never printed, in no output and no error. Explanations go to stderr. Exit code: 0 =
 * answered, 1 = `prepare` refused or an unexpected error, 2 = wrong arguments.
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

const USAGE = 'usage: node pat-connect.js status|prepare|check [--server-url <url>]\n';
const REQUEST_TIMEOUT_MS = 10000;
/** The capability of a server that knows personal access tokens (`GET /health/version`). */
const PAT_CAPABILITY = 'pat-1';
/** A cheap route that a PAT may read. */
const CHECK_PATH = '/api/v1/sessions/retention-days';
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
 * @returns {{ command: string, serverUrl: string|null }}
 */
function parseArgs(argv) {
  let command = null;
  let serverUrl = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--server-url') {
      i += 1;
      serverUrl = argv[i] || '';
    } else if (arg.startsWith('--server-url=')) {
      serverUrl = arg.slice('--server-url='.length);
    } else if (command === null && ['status', 'prepare', 'check'].includes(arg)) {
      command = arg;
    } else {
      throw new UsageError(`unexpected argument ${JSON.stringify(arg)}`);
    }
  }
  if (command === null) throw new UsageError('no command given');
  return { command, serverUrl };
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
 * @returns {string|null}
 */
function resolveServerUrl(option, place, cwd) {
  if (option !== null) {
    const url = normalizeServerUrl(option);
    if (!url) throw new UsageError('--server-url needs an http:// or https:// address');
    return url;
  }
  // Without the folder `loadConfig` would only log a warning into a repository that has no hook.
  if (!place.root || !fs.existsSync(path.join(place.root, '.artisyn', 'config'))) return null;
  return normalizeServerUrl(loadConfig(cwd).serverUrl);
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
    openapiUrl: link('/openapi/v1.json'),
    tokenPageUrl: link('/#/api-keys?tab=access-tokens'),
  };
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

  const tracked = git('ls-files', '--error-unmatch');
  if (tracked === 0) {
    return `git tracks ${file}; remove it from version control first (git rm --cached), commit that, and revoke a token it held`;
  }
  if (tracked !== 1) return `git could not tell whether ${file} is tracked`;
  if (git('check-ignore', '-q') === 0) return null;

  const gitignore = path.join(dir, '.gitignore');
  const existing = fs.existsSync(gitignore) ? fs.readFileSync(gitignore, 'utf8') : '';
  const separator = existing === '' || existing.endsWith('\n') ? '' : '\n';
  fs.appendFileSync(gitignore, `${separator}${name}\n`);
  return git('check-ignore', '-q') === 0 ? null : `git does not ignore ${file}, although ${gitignore} lists it`;
}

/** @param {{ tokenFile: string, scriptsDir: string }} place */
function runPrepare({ tokenFile, scriptsDir }) {
  fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
  const refusal = ignoreFile(tokenFile);
  if (refusal) {
    note(`refused: ${refusal}`);
    process.exitCode = 1;
    return { file: tokenFile, created: false, ignored: false, scriptsDir };
  }

  let created = true;
  try {
    fs.writeFileSync(tokenFile, '', { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    created = false;
    // Windows has no such mode; the profile and the repository keep their own permissions there.
    if (process.platform !== 'win32') fs.chmodSync(tokenFile, 0o600);
  }

  fs.mkdirSync(scriptsDir, { recursive: true });
  const scriptsIgnore = path.join(scriptsDir, '.gitignore');
  if (!fs.existsSync(scriptsIgnore)) fs.writeFileSync(scriptsIgnore, '*\n');
  return { file: tokenFile, created, ignored: true, scriptsDir };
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
  const { command, serverUrl: option } = parseArgs(argv);
  const cwd = process.cwd();
  const place = resolvePlace(cwd);
  const serverUrl = resolveServerUrl(option, place, cwd);
  if (command === 'status') return runStatus(serverUrl);
  if (!serverUrl && (command === 'check' || !place.root)) return { state: 'not_configured' };
  if (command === 'prepare') return runPrepare(place);
  return { state: await readTokenState(serverUrl, place.tokenFile) };
}

run(process.argv.slice(2)).then(
  (result) => process.stdout.write(`${JSON.stringify(result)}\n`),
  (err) => {
    note(err.message);
    if (err instanceof UsageError) process.stderr.write(USAGE);
    process.exitCode = err instanceof UsageError ? 2 : 1;
  },
);
