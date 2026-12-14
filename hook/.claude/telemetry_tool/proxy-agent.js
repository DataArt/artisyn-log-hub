'use strict';

/**
 * Outbound HTTP(S) proxy for the hook's requests to Log Hub and to a forwarded OTEL collector
 * (hook 5.1.0+).
 *
 * The hook honours the standard proxy variables of the environment Claude Code runs it in —
 * `HTTPS_PROXY` / `https_proxy` for an `https:` target, `HTTP_PROXY` / `http_proxy` for an `http:`
 * one, and `NO_PROXY` / `no_proxy` (comma list of hosts, `.domain` suffixes, `*`) — through Node's
 * built-in proxy support (`http(s).Agent({ proxyEnv })`; tunnels `https:` with CONNECT). Rules:
 *
 * - **A loopback target never goes through a proxy** (`localhost`, `*.localhost`, `127.x.x.x`,
 *   `::1`, IPv4-mapped `::ffff:127.x.x.x`), whatever `NO_PROXY` says: a proxy cannot reach this
 *   machine's loopback, and every hook before 5.1.0 connected to it directly.
 * - No proxy variable set → `undefined`: the request uses Node's default agent, exactly as before.
 * - A Node.js that predates built-in proxy support ignores `proxyEnv` and connects directly (the
 *   pre-5.1.0 behaviour) — fail-open, nothing to detect.
 * - The proxy URL may carry credentials (`http://user:pass@proxy:3128`); only {@link proxyLabel}'s
 *   `host:port` is ever written to a log.
 *
 * Agents are cached per protocol and proxy settings, so a long-running process (the OTEL
 * receiver) reuses its tunnels instead of opening a new agent per request.
 */

const http = require('http');
const https = require('https');

/** The variables Node's `proxyEnv` reads; only these are handed to the agent. */
const PROXY_ENV_KEYS = Object.freeze(['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy']);

/** @type {Map<string, http.Agent>} */
const agentCache = new Map();

/**
 * True for a host on this machine's loopback.
 * @param {string} hostname - `URL.hostname` (an IPv6 literal keeps its brackets)
 * @returns {boolean}
 */
function isLoopbackHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '::1' || h === '0:0:0:0:0:0:0:1') return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  // IPv4-mapped loopback: `::ffff:127.0.0.1` as typed, `::ffff:7f00:1` as WHATWG URL normalises it.
  return /^(?:::|0:0:0:0:0:)ffff:(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|7f[0-9a-f]{2}:[0-9a-f]{1,4})$/.test(h);
}

/**
 * The proxy variable that applies to `protocol`, or '' when none is set.
 * @param {'http:'|'https:'} protocol
 * @param {Record<string, string|undefined>} env
 * @returns {string}
 */
function proxyUrlFor(protocol, env) {
  const keys = protocol === 'https:' ? ['HTTPS_PROXY', 'https_proxy'] : ['HTTP_PROXY', 'http_proxy'];
  for (const k of keys) {
    const v = typeof env[k] === 'string' ? env[k].trim() : '';
    if (v) return v;
  }
  return '';
}

/**
 * True when `hostname` matches a `NO_PROXY` list (`*`, exact host, `.suffix` / `suffix` matching
 * the host and its subdomains; a `:port` on an entry is ignored). Only decides whether to log
 * "via proxy" — Node applies the same list itself when the request goes out.
 * @param {string} hostname
 * @param {Record<string, string|undefined>} env
 * @returns {boolean}
 */
function noProxyMatches(hostname, env) {
  const raw = (typeof env.NO_PROXY === 'string' && env.NO_PROXY) || (typeof env.no_proxy === 'string' && env.no_proxy) || '';
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  for (const part of raw.split(/[,\s]+/)) {
    let entry = part.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    entry = entry.replace(/^\*?\./, '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    if (host === entry || host.endsWith(`.${entry}`)) return true;
  }
  return false;
}

/**
 * The agent to pass as `agent` to `http(s).request` for `url`: a proxying agent when a proxy
 * variable applies to it, else `undefined` (Node's default agent, the pre-5.1.0 behaviour).
 * Never throws.
 * @param {URL|string} url
 * @param {Record<string, string|undefined>} [env]
 * @returns {http.Agent|undefined}
 */
function proxyAgentFor(url, env = process.env) {
  try {
    const u = url instanceof URL ? url : new URL(String(url));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    if (isLoopbackHostname(u.hostname)) return undefined;
    if (!proxyUrlFor(u.protocol, env)) return undefined;
    /** @type {Record<string, string>} */
    const proxyEnv = {};
    for (const k of PROXY_ENV_KEYS) {
      if (typeof env[k] === 'string' && env[k] !== '') proxyEnv[k] = env[k];
    }
    const key = `${u.protocol}${JSON.stringify(proxyEnv)}`;
    let agent = agentCache.get(key);
    if (!agent) {
      agent = new (u.protocol === 'https:' ? https : http).Agent({ proxyEnv });
      agentCache.set(key, agent);
    }
    return agent;
  } catch {
    return undefined;
  }
}

/**
 * `host:port` of the proxy a request to `url` goes through (no credentials, no path), or null when
 * it goes direct. For log lines and error context only.
 * @param {URL|string} url
 * @param {Record<string, string|undefined>} [env]
 * @returns {string|null}
 */
function proxyLabel(url, env = process.env) {
  try {
    const u = url instanceof URL ? url : new URL(String(url));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (isLoopbackHostname(u.hostname)) return null;
    const proxy = proxyUrlFor(u.protocol, env);
    if (!proxy || noProxyMatches(u.hostname, env)) return null;
    const p = new URL(proxy.includes('://') ? proxy : `http://${proxy}`);
    return p.host || null;
  } catch {
    return null;
  }
}

/**
 * The `hostname` to put in `http(s).request` options for `url`: `URL.hostname` without the
 * brackets of an IPv6 literal (`http://[fd00::10]:3000` → `fd00::10`). Node hands the option to
 * `getaddrinfo` as is; Windows resolves `[fd00::10]`, glibc and macOS answer ENOTFOUND (hook 5.2.1).
 * @param {URL} url
 * @returns {string}
 */
function requestHostname(url) {
  const h = url.hostname;
  return h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
}

module.exports = { proxyAgentFor, proxyLabel, isLoopbackHostname, noProxyMatches, requestHostname };
