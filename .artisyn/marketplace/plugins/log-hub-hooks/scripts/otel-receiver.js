#!/usr/bin/env node
"use strict";
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// hook/.claude/telemetry_tool/proxy-agent.js
var require_proxy_agent = __commonJS({
  "hook/.claude/telemetry_tool/proxy-agent.js"(exports2, module2) {
    "use strict";
    var http2 = require("http");
    var https2 = require("https");
    var PROXY_ENV_KEYS = Object.freeze(["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy"]);
    var agentCache = /* @__PURE__ */ new Map();
    function isLoopbackHostname(hostname) {
      const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
      if (h === "localhost" || h.endsWith(".localhost")) return true;
      if (h === "::1" || h === "0:0:0:0:0:0:0:1") return true;
      if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
      return /^(?:::|0:0:0:0:0:)ffff:(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|7f[0-9a-f]{2}:[0-9a-f]{1,4})$/.test(h);
    }
    function proxyUrlFor(protocol, env) {
      const keys = protocol === "https:" ? ["HTTPS_PROXY", "https_proxy"] : ["HTTP_PROXY", "http_proxy"];
      for (const k of keys) {
        const v = typeof env[k] === "string" ? env[k].trim() : "";
        if (v) return v;
      }
      return "";
    }
    function noProxyMatches(hostname, env) {
      const raw = typeof env.NO_PROXY === "string" && env.NO_PROXY || typeof env.no_proxy === "string" && env.no_proxy || "";
      const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
      for (const part of raw.split(/[,\s]+/)) {
        let entry = part.trim().toLowerCase();
        if (!entry) continue;
        if (entry === "*") return true;
        entry = entry.replace(/^\*?\./, "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
        if (host === entry || host.endsWith(`.${entry}`)) return true;
      }
      return false;
    }
    function proxyAgentFor2(url, env = process.env) {
      try {
        const u = url instanceof URL ? url : new URL(String(url));
        if (u.protocol !== "http:" && u.protocol !== "https:") return void 0;
        if (isLoopbackHostname(u.hostname)) return void 0;
        if (!proxyUrlFor(u.protocol, env)) return void 0;
        const proxyEnv = {};
        for (const k of PROXY_ENV_KEYS) {
          if (typeof env[k] === "string" && env[k] !== "") proxyEnv[k] = env[k];
        }
        const key = `${u.protocol}${JSON.stringify(proxyEnv)}`;
        let agent = agentCache.get(key);
        if (!agent) {
          agent = new (u.protocol === "https:" ? https2 : http2).Agent({ proxyEnv });
          agentCache.set(key, agent);
        }
        return agent;
      } catch {
        return void 0;
      }
    }
    function proxyLabel(url, env = process.env) {
      try {
        const u = url instanceof URL ? url : new URL(String(url));
        if (u.protocol !== "http:" && u.protocol !== "https:") return null;
        if (isLoopbackHostname(u.hostname)) return null;
        const proxy = proxyUrlFor(u.protocol, env);
        if (!proxy || noProxyMatches(u.hostname, env)) return null;
        const p = new URL(proxy.includes("://") ? proxy : `http://${proxy}`);
        return p.host || null;
      } catch {
        return null;
      }
    }
    module2.exports = { proxyAgentFor: proxyAgentFor2, proxyLabel, isLoopbackHostname, noProxyMatches };
  }
});

// hook/.claude/telemetry_tool/otel-receiver.js
var childProcess = require("child_process");
var crypto = require("crypto");
var fs = require("fs");
var http = require("http");
var https = require("https");
var os = require("os");
var path = require("path");
var zlib = require("zlib");
var { proxyAgentFor } = require_proxy_agent();
var DEFAULT_PORT = 25317;
var DEFAULT_IDLE_TIMEOUT_MS = 6e5;
var DEFAULT_MAX_BODY_BYTES = 8388608;
var RECEIVER_LOG_MAX_BYTES = 1048576;
var SWEEP_INTERVAL_MS = 6e4;
var SWEEP_QUIET_MS = 6e4;
var UPLOADER_SCRIPT = "send-logs-hook.js";
var SESSION_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
var SESSION_ID_ATTR = "session.id";
var OTLP_LOGS_PATH = "/v1/logs";
var OTLP_METRICS_PATH = "/v1/metrics";
var OTLP_TRACES_PATH = "/v1/traces";
var REGISTER_PATH = "/artisyn/register";
var SHUTDOWN_PATH = "/artisyn/shutdown";
var KNOWN_PATHS = [OTLP_LOGS_PATH, OTLP_METRICS_PATH, OTLP_TRACES_PATH, REGISTER_PATH, SHUTDOWN_PATH];
var HELLO_PATH = "/artisyn/hello";
var SESSION_STATUS_PATH = "/artisyn/session-status";
var SHARED_KNOWN_PATHS = [...KNOWN_PATHS, HELLO_PATH, SESSION_STATUS_PATH];
var AUTH_HEADER = "x-artisyn-auth";
var AUTH_SCHEME = "v1";
var SHARED_IDLE_TIMEOUT_MS = 6e5;
var REGISTER_CONTRACT = 1;
var CAPABILITIES = ["shared", "auth-v1", "spans", "realtime", "forward", "session-status", "upload-queue-v1"];
var UPLOAD_DIR = "upload";
var QUEUE_DIR = "queue";
var FAILED_DIR = "failed";
var HEARTBEAT_FILE = "heartbeat.json";
var UPLOADER_LOCK_FILE = "uploader.lock";
var UPLOAD_QUEUE_CAPABILITY = "upload-queue-v1";
var UPLOAD_CONTRACT = 1;
var JOB_SCHEMA = 1;
var HEARTBEAT_STALE_MS = 15e3;
var JOB_RUN_TIMEOUT_MS = 9e5;
var BACKOFF_BASE_MS = 3e4;
var BACKOFF_MAX_MS = 9e5;
var SUPPORTED_UPLOAD_CONTRACTS = Object.freeze([1]);
var HEARTBEAT_INTERVAL_MS = 5e3;
var QUEUE_POLL_MS = 1e4;
var JOB_MAX_CRASHES = 3;
var BUSY_RETRY_MS = 5e3;
var MAX_PARALLEL_JOBS = 2;
var MIN_UPLOADER_MAJOR = 3;
var UPLOADER_LOCK_STALE_MS = HEARTBEAT_STALE_MS * 4;
var JOB_EXIT = Object.freeze({
  done: 0,
  retryable: 10,
  permanent: 11,
  busy: 12,
  dropped: 13
});
var JOB_NAME_RE = /^([A-Za-z0-9-]{1,64})_(\d{8}T\d{9}Z)_(stop|session-end)_(\d+)-([0-9a-f]{4})\.json$/;
var JOB_TRIGGERS = Object.freeze(["stop", "session-end"]);
var JOB_CLAIM_SUFFIX = ".claim";
var FAILED_REQUEUE_MIN_GAP_MS = 6e4;
var FAILED_REQUEUE_INTERVAL_MS = 18e5;
var REQUEUEABLE_FAILURES = Object.freeze(["over-age", "max-attempts", "uploader-crash"]);
var NONCE_TTL_MS = 3e4;
var NONCE_MAX = 256;
var REGISTRY_TTL_MS = 864e5;
var REGISTRY_PERSIST_DEBOUNCE_MS = 5e3;
var PENDING_TTL_MS = 3e5;
var PENDING_MAX_RECORDS = 5e3;
var FORWARD_QUEUE_MAX_REQUESTS = 1e3;
var FORWARD_QUEUE_MAX_BYTES = 33554432;
var FORWARD_BACKOFF_MIN_MS = 1e3;
var FORWARD_BACKOFF_MAX_MS = 6e4;
var FORWARD_MAX_ATTEMPTS = 6;
var FORWARD_BACKOFF_MIN_ENV = "ARTISYN_OTEL_FORWARD_BACKOFF_MIN_MS";
var FORWARD_BACKOFF_ENV_FLOOR_MS = 20;
var FORWARD_DEGRADED_WINDOW_MS = 3e5;
var REPO_ATTR_KEY = "artisyn.repo";
var STATE_TOKEN_FILE = "token";
var STATE_REGISTRY_FILE = "registry.json";
var STATE_LOG_FILE = "receiver.log";
var REGISTRY_FILE_VERSION = 1;
var TOKEN_RE = /^[0-9a-f]{64}$/;
var CLIENT_NONCE_RE = /^[0-9a-f]{32}$/;
var SERVER_NONCE_RE = /^[0-9a-f]{32}$/;
var SHA256_HEX_RE = /^[0-9a-f]{64}$/;
var REPO_KEY_RE = /^[0-9a-f]{16}$/;
var SHARED_UPLOADER_NAME = "send-logs-hook.js";
var PLUGINS_DIR_SEGMENTS = [".claude", "plugins"];
var EXIT_USAGE = 2;
var RT_ROUTE = "/api/v2/otel-realtime";
var RT_MIN_INTERVAL_MS = 5e3;
var RT_REQUEST_TIMEOUT_MS = 5e3;
var RT_MAX_BATCH_BYTES = 786432;
var RT_MAX_LINE_BYTES = 262144;
var RT_BUFFER_MAX_LINES = 2e3;
var RT_STATUS_SET = Object.freeze([400, 401, 403, 404]);
var RT_ENCODING_LATCH_MS = 36e5;
var RT_ZSTD_REFUSE_MS = 24 * 36e5;
var RT_INTERMEDIARY_DISABLE_STREAK = 10;
var RT_INTERMEDIARY_LOG_MS = 36e5;
var RT_SNIPPET_MAX_BYTES = 200;
var RT_ZSTD_LEVEL = 3;
var RT_BACKOFF_BASE_MS = 5e3;
var RT_BACKOFF_MAX_MS = 6e4;
var RT_DISABLE_MS = 36e5;
var RT_SHUTDOWN_FLUSH_MS = 2e3;
var RT_SERVER_INTERVAL_CAP_MS = 36e5;
var RT_SIGNALS = ["logs", "spans"];
var SUPPORTED_ENCODINGS = ["gzip", "deflate"];
var METRIC_CONTAINERS = ["sum", "gauge", "histogram", "exponentialHistogram", "summary"];
var ATTR_VALUE_FIELDS = ["stringValue", "intValue", "boolValue", "doubleValue"];
var ARGV_FLAGS = {
  "--port": "port",
  "--idleTimeoutMs": "idleTimeoutMs",
  "--maxBodyBytes": "maxBodyBytes",
  "--dir": "dir",
  "--owner": "owner",
  // Shared launch (DD-7), kebab-case spelling.
  "--idle-timeout-ms": "idleTimeoutMs",
  "--max-body-bytes": "maxBodyBytes",
  "--owner-home": "ownerHome",
  "--state-dir": "stateDir"
};
var ARGV_SWITCHES = {
  "--shared": "shared"
};
var ENV_FALLBACKS = {
  port: "ARTISYN_OTEL_PORT",
  idleTimeoutMs: "ARTISYN_OTEL_IDLE_TIMEOUT_MS",
  maxBodyBytes: "ARTISYN_OTEL_MAX_BODY_BYTES",
  dir: "ARTISYN_OTEL_DIR",
  owner: "ARTISYN_OTEL_OWNER_JSON",
  shared: "ARTISYN_OTEL_SHARED",
  ownerHome: "ARTISYN_OTEL_OWNER_HOME",
  stateDir: "ARTISYN_OTEL_STATE_DIR"
};
function parsePositiveInt(value, fallback, max) {
  if (value === void 0 || value === null || value === "") return fallback;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return fallback;
  if (max !== void 0 && num > max) return fallback;
  return num;
}
function parseOwner(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const gitRoot = typeof parsed.gitRoot === "string" ? parsed.gitRoot.trim() : "";
  if (!gitRoot) return null;
  const repo = typeof parsed.repo === "string" ? parsed.repo.trim() : "";
  return { gitRoot, repo };
}
function parseArgs(argv, env) {
  const source = env || {};
  const raw = {};
  const list = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < list.length; i++) {
    const switchField = ARGV_SWITCHES[list[i]];
    if (switchField) {
      raw[switchField] = "1";
      continue;
    }
    const field = ARGV_FLAGS[list[i]];
    if (field && i + 1 < list.length) {
      raw[field] = list[i + 1];
      i++;
    }
  }
  const pick = (field) => raw[field] !== void 0 ? raw[field] : source[ENV_FALLBACKS[field]];
  const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;
  const dir = text(pick("dir"));
  const ownerRaw = text(pick("owner"));
  const sharedRaw = pick("shared");
  const shared2 = sharedRaw === "1" || typeof sharedRaw === "string" && sharedRaw.trim().toLowerCase() === "true";
  return {
    port: parsePositiveInt(pick("port"), DEFAULT_PORT, 65535),
    idleTimeoutMs: parsePositiveInt(pick("idleTimeoutMs"), DEFAULT_IDLE_TIMEOUT_MS),
    maxBodyBytes: parsePositiveInt(pick("maxBodyBytes"), DEFAULT_MAX_BODY_BYTES),
    dir,
    owner: parseOwner(ownerRaw),
    shared: shared2,
    ownerHome: text(pick("ownerHome")),
    stateDir: text(pick("stateDir")),
    conflict: shared2 && (dir !== null || ownerRaw !== null)
  };
}
function isValidSessionId(value) {
  return typeof value === "string" && SESSION_ID_RE.test(value);
}
function attrValue(attributes, key) {
  if (!Array.isArray(attributes)) return null;
  for (const entry of attributes) {
    if (!entry || typeof entry !== "object" || entry.key !== key) continue;
    const value = entry.value;
    if (!value || typeof value !== "object") return null;
    for (const field of ATTR_VALUE_FIELDS) {
      if (value[field] !== void 0 && value[field] !== null) return String(value[field]);
    }
    return null;
  }
  return null;
}
function flattenAttributes(attributes) {
  const flat = {};
  if (!Array.isArray(attributes)) return flat;
  for (const entry of attributes) {
    if (!entry || typeof entry !== "object" || typeof entry.key !== "string") continue;
    if (flat[entry.key] !== void 0) continue;
    const value = attrValue([entry], entry.key);
    if (value !== null) flat[entry.key] = value;
  }
  return flat;
}
function normalizeScope(scope) {
  const source = scope && typeof scope === "object" ? scope : {};
  return {
    name: typeof source.name === "string" ? source.name : "",
    version: typeof source.version === "string" ? source.version : ""
  };
}
function resolveSessionId(recordAttributes, resourceAttributes) {
  const found = attrValue(recordAttributes, SESSION_ID_ATTR) ?? attrValue(resourceAttributes, SESSION_ID_ATTR);
  return isValidSessionId(found) ? found : null;
}
function pushLine(groups, sessionId, line) {
  const existing = groups.get(sessionId);
  const serialised = `${JSON.stringify(line)}
`;
  if (existing) existing.push(serialised);
  else groups.set(sessionId, [serialised]);
}
function collectLogs(payload, receivedAt) {
  const records = [];
  let invalid = 0;
  const resourceLogs = payload && Array.isArray(payload.resourceLogs) ? payload.resourceLogs : [];
  for (const resourceEntry of resourceLogs) {
    if (!resourceEntry || typeof resourceEntry !== "object") continue;
    const resourceAttributes = resourceEntry.resource ? resourceEntry.resource.attributes : null;
    const resource = flattenAttributes(resourceAttributes);
    const repoAttr = attrValue(resourceAttributes, REPO_ATTR_KEY);
    const scopeLogs = Array.isArray(resourceEntry.scopeLogs) ? resourceEntry.scopeLogs : [];
    for (const scopeEntry of scopeLogs) {
      if (!scopeEntry || typeof scopeEntry !== "object") continue;
      const scope = normalizeScope(scopeEntry.scope);
      const logRecords = Array.isArray(scopeEntry.logRecords) ? scopeEntry.logRecords : [];
      for (const record of logRecords) {
        if (!record || typeof record !== "object") {
          invalid++;
          continue;
        }
        records.push({
          sessionId: resolveSessionId(record.attributes, resourceAttributes),
          repoAttr,
          signal: "logs",
          line: { signal: "logs", receivedAt, resource, scope, record }
        });
      }
    }
  }
  return { records, invalid };
}
function collectMetrics(payload, receivedAt) {
  const records = [];
  let invalid = 0;
  const resourceMetrics = payload && Array.isArray(payload.resourceMetrics) ? payload.resourceMetrics : [];
  for (const resourceEntry of resourceMetrics) {
    if (!resourceEntry || typeof resourceEntry !== "object") continue;
    const resourceAttributes = resourceEntry.resource ? resourceEntry.resource.attributes : null;
    const resource = flattenAttributes(resourceAttributes);
    const repoAttr = attrValue(resourceAttributes, REPO_ATTR_KEY);
    const scopeMetrics = Array.isArray(resourceEntry.scopeMetrics) ? resourceEntry.scopeMetrics : [];
    for (const scopeEntry of scopeMetrics) {
      if (!scopeEntry || typeof scopeEntry !== "object") continue;
      const scope = normalizeScope(scopeEntry.scope);
      const metrics = Array.isArray(scopeEntry.metrics) ? scopeEntry.metrics : [];
      for (const metric of metrics) {
        if (!metric || typeof metric !== "object") {
          invalid++;
          continue;
        }
        for (const container of METRIC_CONTAINERS) {
          const holder = metric[container];
          if (!holder || typeof holder !== "object") continue;
          const dataPoints = Array.isArray(holder.dataPoints) ? holder.dataPoints : [];
          const envelope = {
            name: typeof metric.name === "string" ? metric.name : "",
            unit: typeof metric.unit === "string" ? metric.unit : "",
            description: typeof metric.description === "string" ? metric.description : "",
            type: container
          };
          for (const dataPoint of dataPoints) {
            if (!dataPoint || typeof dataPoint !== "object") {
              invalid++;
              continue;
            }
            records.push({
              sessionId: resolveSessionId(dataPoint.attributes, resourceAttributes),
              repoAttr,
              signal: "metrics",
              line: { signal: "metrics", receivedAt, resource, scope, metric: envelope, dataPoint }
            });
          }
        }
      }
    }
  }
  return { records, invalid };
}
function collectSpans(payload, receivedAt) {
  const records = [];
  let invalid = 0;
  const resourceSpans = payload && Array.isArray(payload.resourceSpans) ? payload.resourceSpans : [];
  for (const resourceEntry of resourceSpans) {
    if (!resourceEntry || typeof resourceEntry !== "object") continue;
    const resourceAttributes = resourceEntry.resource ? resourceEntry.resource.attributes : null;
    const resource = flattenAttributes(resourceAttributes);
    const repoAttr = attrValue(resourceAttributes, REPO_ATTR_KEY);
    const scopeSpans = Array.isArray(resourceEntry.scopeSpans) ? resourceEntry.scopeSpans : [];
    for (const scopeEntry of scopeSpans) {
      if (!scopeEntry || typeof scopeEntry !== "object") continue;
      const scope = normalizeScope(scopeEntry.scope);
      const spans = Array.isArray(scopeEntry.spans) ? scopeEntry.spans : [];
      for (const record of spans) {
        if (!record || typeof record !== "object") {
          invalid++;
          continue;
        }
        records.push({
          sessionId: resolveSessionId(record.attributes, resourceAttributes),
          repoAttr,
          signal: "spans",
          line: { signal: "spans", receivedAt, resource, scope, record }
        });
      }
    }
  }
  return { records, invalid };
}
function collectSignal(signal, payload, receivedAt) {
  if (signal === "metrics") return collectMetrics(payload, receivedAt);
  if (signal === "spans") return collectSpans(payload, receivedAt);
  return collectLogs(payload, receivedAt);
}
function groupCollected(collected, hookVersion) {
  const groups = /* @__PURE__ */ new Map();
  let kept = 0;
  let dropped = collected.invalid;
  for (const item of collected.records) {
    if (!item.sessionId) {
      dropped++;
      continue;
    }
    pushLine(groups, item.sessionId, withHookVersion(item.line, hookVersion));
    kept++;
  }
  return { groups, kept, dropped };
}
function walkLogs(payload, receivedAt, hookVersion) {
  return groupCollected(collectLogs(payload, receivedAt), hookVersion);
}
function walkMetrics(payload, receivedAt, hookVersion) {
  return groupCollected(collectMetrics(payload, receivedAt), hookVersion);
}
function walkSpans(payload, receivedAt, hookVersion) {
  return groupCollected(collectSpans(payload, receivedAt), hookVersion);
}
function withHookVersion(line, hookVersion, receiverVersion) {
  if (typeof hookVersion === "string" && hookVersion) line.hookVersion = hookVersion;
  if (typeof receiverVersion === "string" && receiverVersion) line.receiverVersion = receiverVersion;
  return line;
}
var chunkSeq = 0;
function writeGroups(groups, target) {
  let sessions = 0;
  let failed = 0;
  const written = [];
  const otelDir = target && typeof target.otelDir === "string" ? target.otelDir : "";
  if (!otelDir || !fs.existsSync(otelDir)) {
    if (!runtime.shared) {
      let lineCount = 0;
      for (const lines of groups.values()) lineCount += lines.length;
      receiverLog(
        "dir-gone",
        `otel directory ${otelDir} no longer exists — dropped ${groups.size} session group(s), ${lineCount} line(s)`
      );
    }
    return { sessions: 0, failed: groups.size, written, dirGone: true };
  }
  const stamp = Date.now();
  for (const [sessionId, lines] of groups) {
    const sessionDir = path.join(otelDir, sessionId);
    const base = `${stamp}-${String(chunkSeq++).padStart(6, "0")}`;
    const tempPath = path.join(sessionDir, `${base}.tmp`);
    const target2 = path.join(sessionDir, `${base}.jsonl`);
    try {
      try {
        fs.mkdirSync(sessionDir);
      } catch (mkdirErr) {
        if (!mkdirErr || mkdirErr.code !== "EEXIST") throw mkdirErr;
      }
      fs.writeFileSync(tempPath, lines.join(""), "utf8");
      fs.renameSync(tempPath, target2);
      sessions++;
      written.push(sessionId);
    } catch (err) {
      failed++;
      receiverLog("write-error", `cannot write ${lines.length} line(s) to ${target2}: ${err && err.message ? err.message : String(err)}`);
      try {
        fs.rmSync(tempPath, { force: true });
      } catch {
      }
    }
  }
  return { sessions, failed, written, dirGone: false };
}
var versionCache;
function getReceiverVersion() {
  if (versionCache !== void 0) return versionCache;
  try {
    const raw = fs.readFileSync(path.join(__dirname, "version.json"), "utf8");
    const parsed = JSON.parse(raw);
    versionCache = typeof parsed.version === "string" && parsed.version ? parsed.version : null;
  } catch {
    versionCache = null;
  }
  return versionCache;
}
function normalizeGitRoot(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  let resolved;
  try {
    resolved = path.resolve(value.trim());
  } catch {
    resolved = value.trim();
  }
  resolved = resolved.replace(/[\\/]+$/, "");
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}
function normalizeForKey(value, platform = process.platform) {
  const impl = platform === "win32" ? path.win32 : path.posix;
  let resolved = impl.resolve(String(value)).replace(/\\/g, "/");
  if (resolved.length > 1 && !/^[A-Za-z]:\/$/.test(resolved)) resolved = resolved.replace(/\/+$/, "");
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}
function repoKey(gitRoot, platform = process.platform) {
  return crypto.createHash("sha256").update(normalizeForKey(gitRoot, platform)).digest("hex").slice(0, 16);
}
function ownerHash(home, platform = process.platform) {
  return crypto.createHash("sha256").update(normalizeForKey(home, platform)).digest("hex");
}
var runtime = {
  otelDir: null,
  logFilePath: null,
  port: DEFAULT_PORT,
  idleTimeoutMs: DEFAULT_IDLE_TIMEOUT_MS,
  maxBodyBytes: DEFAULT_MAX_BODY_BYTES,
  owner: null,
  // Epoch ms of the most recent request on any route; a sweep tick fires only once this is
  // `SWEEP_QUIET_MS` in the past.
  lastRequestAt: Date.now(),
  // Shared mode (DD-7): the per-user receiver. `ownerHome` is never logged — only `ownerHash`.
  shared: false,
  ownerHome: null,
  ownerHash: null,
  stateDir: null,
  token: null,
  // Shared mode, DD-8: the OTLP port was busy but this process holds the uploader role, so it runs
  // only the upload queue — no listener, no sweep, no registry writes (the listener owns those).
  queueOnly: false
};
var idleTimer = null;
var sweepTimer = null;
function receiverLog(event, message) {
  const line = formatLogLine(event, message);
  if (!runtime.logFilePath) {
    try {
      process.stderr.write(line);
    } catch {
    }
    return;
  }
  if (!appendLogLine(runtime.logFilePath, line)) {
    try {
      process.stderr.write(line);
    } catch {
    }
  }
}
function formatLogLine(event, message) {
  const flat = String(message === void 0 || message === null ? "" : message).replace(/\s*\r?\n\s*/g, " ").trim();
  return `${(/* @__PURE__ */ new Date()).toISOString()} ${event} ${flat}
`;
}
function lastLogEvent() {
  if (!runtime.logFilePath) return null;
  let fd = null;
  try {
    fd = fs.openSync(runtime.logFilePath, "r");
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString("utf8").split(/\r?\n/).filter((l) => l.trim().length > 0);
    const last = lines[lines.length - 1];
    return last ? last.split(" ")[1] || null : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) try {
      fs.closeSync(fd);
    } catch {
    }
  }
}
function appendLogLine(file, line) {
  try {
    try {
      const stat = fs.statSync(file);
      if (stat.size >= RECEIVER_LOG_MAX_BYTES) fs.writeFileSync(file, "", "utf8");
    } catch {
    }
    fs.appendFileSync(file, line, "utf8");
    return true;
  } catch {
    return false;
  }
}
function receiverLogMirrored(otelDir, event, message) {
  receiverLog(event, message);
  if (!otelDir) return;
  try {
    if (!fs.statSync(otelDir).isDirectory()) return;
  } catch {
    return;
  }
  appendLogLine(path.join(otelDir, "receiver.log"), formatLogLine(event, message));
}
function exitStartupFailure(message) {
  receiverLog("fatal", message);
  if (runtime.logFilePath) {
    try {
      process.stderr.write(`otel-receiver: ${message}
`);
    } catch {
    }
  }
  process.exit(1);
}
function armIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (uploaderRole.held && (runningJobs.size > 0 || hasBlockingQueueJob())) {
      armIdleTimer();
      return;
    }
    if (runtime.queueOnly) {
      receiverLog("idle-exit", `queue-only: no queued or running job for ${runtime.idleTimeoutMs}ms — exiting`);
      process.exit(0);
      return;
    }
    flushRegistry();
    if (runtime.shared) sweepSharedRepos("idle-exit", true);
    else if (hasPendingChunks(runtime.otelDir)) spawnOtelSweep("idle-exit");
    else receiverLog("sweep-skip", "idle-exit: no pending otel chunks");
    if (runtime.shared) {
      prunePendingSpool(Date.now());
      receiverLog(
        "idle-exit",
        `idleMs=${runtime.idleTimeoutMs} ingests=${shared.ingests} sessions=${registry.size} pending=${pendingSpool.records.length} pendingExpired=${pendingSpool.expired} pendingOverflow=${pendingSpool.overflow} droppedSignal=${shared.droppedSignal}`
      );
      if (shared.ingests === 0) {
        receiverLog(
          "no-data",
          `no OTLP request since start on 127.0.0.1:${runtime.port} — Claude Code is not exporting here. Check: the OTEL env is in ~/.claude/settings.json (Claude Code 2.1.282+ ignores it in a project's .claude/settings*.json), it points at this port, managed settings do not disable telemetry; then restart Claude Code`
        );
      }
      logForwardSummary();
    }
    if (hasQueuedRealtime()) {
      if (!runtime.shared) receiverLog("idle-exit", `no request for ${runtime.idleTimeoutMs}ms — final realtime send, then exiting`);
      flushRealtime(RT_SHUTDOWN_FLUSH_MS).then(() => process.exit(0), () => process.exit(0));
      return;
    }
    if (!runtime.shared) receiverLog("idle-exit", `no request for ${runtime.idleTimeoutMs}ms — exiting`);
    process.exit(0);
  }, runtime.idleTimeoutMs);
}
var OTEL_BLOCKED_FILE = "otel-blocked.json";
var BLOCKED_PER_RUN = 20;
function dueBlockedPaths(file, now, limit = BLOCKED_PER_RUN) {
  if (!file || typeof file !== "object" || file.v !== 1) return [];
  const records = file.records;
  if (!records || typeof records !== "object" || Array.isArray(records)) return [];
  const due = [];
  for (const [key, r] of Object.entries(records)) {
    if (!r || typeof r !== "object" || Array.isArray(r)) continue;
    const at = typeof r.nextAttemptAt === "number" && Number.isFinite(r.nextAttemptAt) ? r.nextAttemptAt : 0;
    if (at <= now) due.push({ key, at });
  }
  due.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return due.slice(0, Math.max(0, limit)).map((d) => d.key);
}
function hasPendingChunks(otelDir, now = Date.now()) {
  if (!otelDir) return false;
  let entries;
  try {
    entries = fs.readdirSync(otelDir, { withFileTypes: true });
  } catch {
    return false;
  }
  let records = null;
  let due = /* @__PURE__ */ new Set();
  if (entries.some((e) => e.isFile() && e.name === OTEL_BLOCKED_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(otelDir, OTEL_BLOCKED_FILE), "utf8"));
      if (parsed && parsed.v === 1 && parsed.records && typeof parsed.records === "object" && !Array.isArray(parsed.records)) {
        records = parsed.records;
        due = new Set(dueBlockedPaths(parsed, now));
      }
    } catch {
      records = null;
    }
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    let files;
    try {
      files = fs.readdirSync(path.join(otelDir, entry.name));
    } catch {
      continue;
    }
    for (const name of files) {
      if (!name.endsWith(".jsonl")) continue;
      const key = `${entry.name}/${name}`;
      const rec = records && Object.prototype.hasOwnProperty.call(records, key) ? records[key] : null;
      if (!rec || typeof rec !== "object" || Array.isArray(rec) || due.has(key)) return true;
    }
  }
  return false;
}
function spawnOtelSweep(reason) {
  if (!runtime.owner || !runtime.owner.gitRoot) {
    receiverLog("sweep-skip", `${reason}: no owner gitRoot`);
    return;
  }
  spawnUploader(reason, path.join(__dirname, UPLOADER_SCRIPT), runtime.owner.gitRoot, "");
}
function spawnUploader(reason, script, gitRoot, label) {
  if (!fs.existsSync(script)) {
    receiverLog("sweep-skip", `${label}${reason}: uploader ${runtime.shared ? UPLOADER_SCRIPT : script} not found`);
    return;
  }
  try {
    const child = childProcess.spawn(process.execPath, [script, "--otel-sweep", "--cwd", gitRoot], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      cwd: os.tmpdir()
    });
    child.on("error", (err) => {
      receiverLog("sweep-error", `${label}${reason}: spawn of ${UPLOADER_SCRIPT} failed: ${err && err.message ? err.message : String(err)}`);
    });
    child.unref();
    receiverLog("sweep-spawn", `${label}${reason}: launched ${UPLOADER_SCRIPT} --otel-sweep pid=${child.pid}`);
  } catch (err) {
    receiverLog("sweep-error", `${label}${reason}: spawn of ${UPLOADER_SCRIPT} failed: ${err && err.message ? err.message : String(err)}`);
  }
}
var sweepRepos = /* @__PURE__ */ new Map();
function noteRepoWrite(target, now) {
  const key = normalizeGitRoot(target.gitRoot);
  const existing = sweepRepos.get(key);
  sweepRepos.set(key, {
    gitRoot: target.gitRoot,
    otelDir: target.otelDir,
    repoKey: target.repoKey,
    uploader: target.uploader || (existing ? existing.uploader : null),
    lastWriteAt: now
  });
}
function resolveSweepUploader(repo) {
  const candidates = [repo.uploader];
  const listed = findRepoByKey(readReposCached(), repo.repoKey);
  if (listed) candidates.push(listed.uploader);
  for (const candidate of candidates) {
    if (candidate && isAllowedUploader(candidate, repo.gitRoot, runtime.ownerHome)) return candidate;
  }
  return null;
}
function sweepSharedRepos(reason, ignoreQuiet) {
  const now = Date.now();
  let withChunks = 0;
  for (const [key, repo] of sweepRepos) {
    if (!ignoreQuiet && now - repo.lastWriteAt < SWEEP_QUIET_MS) continue;
    if (!fs.existsSync(repo.otelDir)) {
      retireRepo(key, repo.repoKey);
      continue;
    }
    if (!hasPendingChunks(repo.otelDir)) continue;
    withChunks++;
    const uploader = resolveSweepUploader(repo);
    if (!uploader) {
      receiverLog("sweep-skip", `repo=${repo.repoKey} ${reason}: no registered or listed uploader`);
      continue;
    }
    spawnUploader(reason, uploader, repo.gitRoot, `repo=${repo.repoKey} `);
  }
  if (ignoreQuiet && withChunks === 0) receiverLog("sweep-skip", `${reason}: no pending otel chunks`);
}
function sweepTick() {
  if (runtime.shared) {
    prunePendingSpool(Date.now());
    sweepSharedRepos("tick", false);
    return;
  }
  if (Date.now() - runtime.lastRequestAt < SWEEP_QUIET_MS) return;
  if (!hasPendingChunks(runtime.otelDir)) return;
  spawnOtelSweep("tick");
}
function startSweepTimer() {
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = setInterval(sweepTick, SWEEP_INTERVAL_MS);
  if (typeof sweepTimer.unref === "function") sweepTimer.unref();
}
function parseJobTs(ts) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(String(ts));
  if (!m) return NaN;
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().replace(/[-:.]/g, "") !== ts) return NaN;
  return ms;
}
function parseJobName(name) {
  const m = JOB_NAME_RE.exec(String(name));
  if (!m) return null;
  const tsMs = parseJobTs(m[2]);
  if (!Number.isFinite(tsMs)) return null;
  return { name: m[0], sid: m[1], ts: m[2], tsMs, trigger: m[3], pid: Number(m[4]), rand: m[5] };
}
function buildJobName({ sessionId, trigger, now, pid, rand }) {
  if (!JOB_TRIGGERS.includes(trigger)) throw new TypeError(`unknown job trigger: ${trigger}`);
  const ms = Number.isFinite(now) ? now : Date.now();
  const p = Number.isInteger(pid) && pid >= 0 ? pid : process.pid;
  const r = typeof rand === "string" && /^[0-9a-f]{4}$/.test(rand) ? rand : crypto.randomBytes(2).toString("hex");
  const sid = String(sessionId == null ? "" : sessionId).replace(/[^A-Za-z0-9-]/g, "").slice(0, 64) || "nosession";
  return `${sid}_${new Date(ms).toISOString().replace(/[-:.]/g, "")}_${trigger}_${p}-${r}.json`;
}
function isRequeueableFailure(reason) {
  return typeof reason === "string" && REQUEUEABLE_FAILURES.includes(reason);
}
function isHeartbeatFresh(hb, now) {
  if (!hb || typeof hb !== "object") return false;
  if (typeof hb.ts !== "number" || !Number.isFinite(hb.ts)) return false;
  if (now - hb.ts > HEARTBEAT_STALE_MS) return false;
  if (!Array.isArray(hb.capabilities) || !hb.capabilities.includes(UPLOAD_QUEUE_CAPABILITY)) return false;
  return typeof hb.uploadContract === "number" && hb.uploadContract >= UPLOAD_CONTRACT;
}
function isClaimStale(claim, now, isAlive) {
  if (!claim || typeof claim !== "object" || !Number.isInteger(claim.pid)) return true;
  const started = Date.parse(claim.startedAt);
  if (!Number.isFinite(started)) return true;
  if (!isAlive(claim.pid)) return true;
  return now - started > JOB_RUN_TIMEOUT_MS;
}
function backoffMs(n) {
  const k = Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
  if (k > 30) return BACKOFF_MAX_MS;
  return Math.min(BACKOFF_BASE_MS * 2 ** (k - 1), BACKOFF_MAX_MS);
}
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return !(err && err.code === "ESRCH");
  }
}
function readJsonObjectFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeFileAtomic(file, text) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 448 });
    fs.writeFileSync(tmp, text, { encoding: "utf8", mode: 384 });
    fs.renameSync(tmp, file);
    return true;
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
    }
    return false;
  }
}
function uploadStateDir() {
  return path.join(runtime.ownerHome, ".artisyn", UPLOAD_DIR);
}
function uploadQueueDir() {
  return path.join(uploadStateDir(), QUEUE_DIR);
}
var uploaderRole = {
  held: false,
  startedAt: null,
  listening: false,
  exitHooked: false,
  heartbeatTimer: null,
  pollTimer: null,
  watcher: null,
  scanPending: false,
  // The periodic `failed/` re-queue timer, the time of the last re-queue pass, and whether a pass
  // triggered by a `done` job is already scheduled.
  requeueTimer: null,
  lastRequeueAt: 0,
  requeuePending: false
};
var runningJobs = /* @__PURE__ */ new Map();
var jobRetryAt = /* @__PURE__ */ new Map();
var jobCrashCount = /* @__PURE__ */ new Map();
var dueScan = { timer: null, at: 0 };
function isUploaderLockStale(lock, lockPath, now) {
  if (lock && Number.isInteger(lock.pid) && !isPidAlive(lock.pid)) return true;
  const hb = readJsonObjectFile(path.join(uploadStateDir(), HEARTBEAT_FILE));
  if (hb && typeof hb.ts === "number" && Number.isFinite(hb.ts)) return now - hb.ts > UPLOADER_LOCK_STALE_MS;
  try {
    return now - fs.statSync(lockPath).mtimeMs > UPLOADER_LOCK_STALE_MS;
  } catch {
    return true;
  }
}
function acquireUploaderRole() {
  if (uploaderRole.held) return true;
  if (!runtime.shared || !runtime.ownerHome) return false;
  const dir = uploadStateDir();
  const lockPath = path.join(dir, UPLOADER_LOCK_FILE);
  try {
    fs.mkdirSync(path.join(dir, QUEUE_DIR), { recursive: true, mode: 448 });
  } catch (err) {
    receiverLog("uploader-error", `cannot create the upload queue dir: ${err && err.message ? err.message : String(err)}`);
    return false;
  }
  const startedAt = (/* @__PURE__ */ new Date()).toISOString();
  const body = JSON.stringify({ pid: process.pid, startedAt, version: getReceiverVersion() }) + "\n";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lockPath, body, { encoding: "utf8", flag: "wx", mode: 384 });
      uploaderRole.held = true;
      uploaderRole.startedAt = startedAt;
      break;
    } catch (err) {
      if (!err || err.code !== "EEXIST" || attempt > 0) return false;
      const lock = readJsonObjectFile(lockPath);
      if (lock && lock.pid === process.pid) {
        uploaderRole.held = true;
        uploaderRole.startedAt = typeof lock.startedAt === "string" ? lock.startedAt : startedAt;
        break;
      }
      if (!isUploaderLockStale(lock, lockPath, Date.now())) return false;
      const again = readJsonObjectFile(lockPath);
      if (JSON.stringify(again) !== JSON.stringify(lock)) return false;
      receiverLog("uploader-lock-stale", `removed a stale ${UPLOADER_LOCK_FILE} of pid=${lock && lock.pid !== void 0 ? lock.pid : "unknown"}`);
      try {
        fs.unlinkSync(lockPath);
      } catch (e) {
        if (!e || e.code !== "ENOENT") return false;
      }
    }
  }
  if (!uploaderRole.held) return false;
  if (!uploaderRole.exitHooked) {
    uploaderRole.exitHooked = true;
    process.on("exit", releaseUploaderRole);
  }
  writeHeartbeat();
  receiverLog("uploader-role", `acquired pid=${process.pid} receiverVersion=${getReceiverVersion() || "unknown"}`);
  startQueueWatch();
  scheduleQueueScan();
  return true;
}
function releaseUploaderRole() {
  if (!uploaderRole.held) return;
  uploaderRole.held = false;
  stopQueueWatch();
  const dir = uploadStateDir();
  for (const name of [HEARTBEAT_FILE, UPLOADER_LOCK_FILE]) {
    const file = path.join(dir, name);
    const content = readJsonObjectFile(file);
    if (content && content.pid !== process.pid) continue;
    try {
      fs.unlinkSync(file);
    } catch {
    }
  }
}
function writeHeartbeat() {
  if (!uploaderRole.held) return;
  const hb = {
    schema: 1,
    pid: process.pid,
    version: getReceiverVersion(),
    capabilities: CAPABILITIES,
    uploadContract: UPLOAD_CONTRACT,
    listening: uploaderRole.listening,
    startedAt: uploaderRole.startedAt,
    ts: Date.now()
  };
  if (!writeFileAtomic(path.join(uploadStateDir(), HEARTBEAT_FILE), JSON.stringify(hb) + "\n")) {
    receiverLog("uploader-error", `cannot write ${HEARTBEAT_FILE}`);
  }
}
function heartbeatTick() {
  if (uploaderRole.held) {
    const lock = readJsonObjectFile(path.join(uploadStateDir(), UPLOADER_LOCK_FILE));
    if (lock && lock.pid === process.pid) {
      writeHeartbeat();
      return;
    }
    receiverLog("uploader-role", `lost — ${UPLOADER_LOCK_FILE} no longer names pid=${process.pid}`);
    uploaderRole.held = false;
    stopQueueWatch();
  }
  acquireUploaderRole();
}
function startHeartbeatTimer() {
  if (uploaderRole.heartbeatTimer) clearInterval(uploaderRole.heartbeatTimer);
  uploaderRole.heartbeatTimer = setInterval(heartbeatTick, HEARTBEAT_INTERVAL_MS);
  if (typeof uploaderRole.heartbeatTimer.unref === "function") uploaderRole.heartbeatTimer.unref();
}
function startQueueWatch() {
  stopQueueWatch();
  try {
    const watcher = fs.watch(uploadQueueDir(), () => scheduleQueueScan());
    watcher.on("error", () => {
      try {
        watcher.close();
      } catch {
      }
      if (uploaderRole.watcher === watcher) uploaderRole.watcher = null;
    });
    if (typeof watcher.unref === "function") watcher.unref();
    uploaderRole.watcher = watcher;
  } catch (err) {
    receiverLog("uploader-error", `cannot watch the upload queue: ${err && err.message ? err.message : String(err)}`);
  }
  uploaderRole.pollTimer = setInterval(scheduleQueueScan, QUEUE_POLL_MS);
  if (typeof uploaderRole.pollTimer.unref === "function") uploaderRole.pollTimer.unref();
  uploaderRole.requeueTimer = setInterval(() => runRequeuePass("periodic"), FAILED_REQUEUE_INTERVAL_MS);
  if (typeof uploaderRole.requeueTimer.unref === "function") uploaderRole.requeueTimer.unref();
}
function stopQueueWatch() {
  if (uploaderRole.watcher) {
    try {
      uploaderRole.watcher.close();
    } catch {
    }
    uploaderRole.watcher = null;
  }
  if (uploaderRole.pollTimer) {
    clearInterval(uploaderRole.pollTimer);
    uploaderRole.pollTimer = null;
  }
  if (uploaderRole.requeueTimer) {
    clearInterval(uploaderRole.requeueTimer);
    uploaderRole.requeueTimer = null;
  }
}
function scheduleQueueScan() {
  if (uploaderRole.scanPending) return;
  uploaderRole.scanPending = true;
  setImmediate(() => {
    uploaderRole.scanPending = false;
    try {
      scanQueue();
    } catch (err) {
      receiverLog("uploader-error", `queue scan failed: ${err && err.message ? err.message : String(err)}`);
    }
  });
}
function listQueueJobs() {
  const dir = uploadQueueDir();
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const jobs = [];
  for (const name of names) {
    if (name.endsWith(".tmp") || name.endsWith(JOB_CLAIM_SUFFIX)) continue;
    const parsed = parseJobName(name);
    if (parsed) jobs.push({ ...parsed, path: path.join(dir, name) });
  }
  return jobs.sort((a, b) => {
    if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
    if (a.name === b.name) return 0;
    return a.name < b.name ? -1 : 1;
  });
}
function readJobClaim(jobPath) {
  const parsed = readJsonObjectFile(jobPath + JOB_CLAIM_SUFFIX);
  if (!parsed || !Number.isInteger(parsed.pid) || typeof parsed.startedAt !== "string") return null;
  return { pid: parsed.pid, startedAt: parsed.startedAt };
}
function isSupportedJob(job) {
  return !!job && SUPPORTED_UPLOAD_CONTRACTS.includes(job.uploaderContract);
}
function jobDirKey(job) {
  return normalizeGitRoot(typeof job.telemetryDir === "string" ? job.telemetryDir : "");
}
function scanQueue() {
  if (!uploaderRole.held) return;
  const now = Date.now();
  const jobs = listQueueJobs();
  const present = new Set(jobs.map((j) => j.name));
  for (const name of [...jobRetryAt.keys()]) if (!present.has(name)) jobRetryAt.delete(name);
  for (const name of [...jobCrashCount.keys()]) if (!present.has(name)) jobCrashCount.delete(name);
  let earliestDue = Infinity;
  const busyDirs = new Set([...runningJobs.values()].map((r) => r.dirKey));
  for (const entry of jobs) {
    if (runningJobs.size >= MAX_PARALLEL_JOBS) break;
    if (runningJobs.has(entry.name)) continue;
    const retryAt = jobRetryAt.get(entry.name);
    if (retryAt !== void 0 && retryAt > now) {
      earliestDue = Math.min(earliestDue, retryAt);
      continue;
    }
    if (!isClaimStale(readJobClaim(entry.path), now, isPidAlive)) continue;
    const read = readQueueJobFile(entry.path);
    if (read.state === "missing") continue;
    if (read.state === "ok" && !isSupportedJob(read.job)) continue;
    const verdict = read.state === "ok" ? validateQueueJob(read.job) : { ok: false, reason: "invalid-json" };
    if (!verdict.ok) {
      failQueueJob(entry.path, read.job, verdict.reason);
      continue;
    }
    const job = read.job;
    const nextAttemptAt = job.nextAttemptAt;
    if (typeof nextAttemptAt === "number" && Number.isFinite(nextAttemptAt) && nextAttemptAt > now) {
      earliestDue = Math.min(earliestDue, nextAttemptAt);
      continue;
    }
    const dirKey = jobDirKey(job);
    if (busyDirs.has(dirKey)) continue;
    if (runJobProcess(job, entry.path)) busyDirs.add(dirKey);
    else {
      const crashRetryAt = jobRetryAt.get(entry.name);
      if (crashRetryAt !== void 0 && crashRetryAt > now) earliestDue = Math.min(earliestDue, crashRetryAt);
    }
  }
  armDueScan(earliestDue);
}
function armDueScan(at) {
  if (!Number.isFinite(at)) return;
  if (dueScan.timer && dueScan.at <= at) return;
  if (dueScan.timer) clearTimeout(dueScan.timer);
  dueScan.at = at;
  dueScan.timer = setTimeout(() => {
    dueScan.timer = null;
    dueScan.at = 0;
    scheduleQueueScan();
  }, Math.max(0, at - Date.now()) + 1);
  if (typeof dueScan.timer.unref === "function") dueScan.timer.unref();
}
function readQueueJobFile(jobPath) {
  let raw;
  try {
    raw = fs.readFileSync(jobPath, "utf8");
  } catch {
    return { state: "missing", job: null };
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return { state: "ok", job: parsed };
  } catch {
  }
  return { state: "invalid-json", job: null };
}
function uploaderMajorVersion(uploader) {
  const real = realpathOrNull(uploader);
  if (!real) return NaN;
  const info = readJsonObjectFile(path.join(path.dirname(real), "version.json"));
  if (!info || typeof info.version !== "string") return NaN;
  const m = /^(\d+)\./.exec(info.version.trim());
  return m ? Number(m[1]) : NaN;
}
function validateQueueJob(job) {
  if (job.schema !== JOB_SCHEMA) return { ok: false, reason: "unknown-schema" };
  const gitRoot = typeof job.gitRoot === "string" ? job.gitRoot : "";
  if (!isAllowedUploader(job.uploader, gitRoot, runtime.ownerHome)) return { ok: false, reason: "uploader-not-allowed" };
  const major = uploaderMajorVersion(job.uploader);
  if (!Number.isFinite(major)) return { ok: false, reason: "uploader-version-unknown" };
  if (major < MIN_UPLOADER_MAJOR) return { ok: false, reason: "uploader-too-old" };
  return { ok: true, reason: null };
}
function failQueueJob(jobPath, job, reason) {
  const name = path.basename(jobPath);
  const moved = moveQueueJobToFailed(jobPath, job, reason);
  receiverLog("job-failed", `job=${name} reason=${reason}${moved ? ` — moved to ${FAILED_DIR}/` : ` (could not move to ${FAILED_DIR}/)`}`);
  if (moved) {
    jobRetryAt.delete(name);
    jobCrashCount.delete(name);
  } else {
    jobRetryAt.set(name, Date.now() + BUSY_RETRY_MS);
    armDueScan(Date.now() + BUSY_RETRY_MS);
  }
}
function moveQueueJobToFailed(jobPath, job, reason) {
  let base;
  if (job && typeof job === "object" && !Array.isArray(job)) {
    base = { ...job };
  } else {
    let raw = null;
    try {
      raw = fs.readFileSync(jobPath, "utf8");
    } catch {
    }
    base = { job: null, raw };
  }
  const record = { ...base, failedAt: (/* @__PURE__ */ new Date()).toISOString(), failedReason: String(reason) };
  const target = path.join(uploadStateDir(), FAILED_DIR, path.basename(jobPath));
  if (!writeFileAtomic(target, JSON.stringify(record, null, 2) + "\n")) return false;
  try {
    fs.unlinkSync(jobPath);
  } catch {
  }
  try {
    fs.unlinkSync(jobPath + JOB_CLAIM_SUFFIX);
  } catch {
  }
  return true;
}
function runJobProcess(job, jobPath) {
  const name = path.basename(jobPath);
  let child;
  try {
    child = childProcess.spawn(process.execPath, [job.uploader, "--run-job", jobPath], {
      stdio: "ignore",
      windowsHide: true,
      cwd: os.tmpdir()
    });
  } catch (err) {
    onJobExit(jobPath, null, `spawn failed: ${err && err.message ? err.message : String(err)}`, false);
    return false;
  }
  const run = { child, dirKey: jobDirKey(job), timer: null, timedOut: false };
  runningJobs.set(name, run);
  let finished = false;
  const finish = (code, detail) => {
    if (finished) return;
    finished = true;
    if (run.timer) clearTimeout(run.timer);
    runningJobs.delete(name);
    onJobExit(jobPath, code, detail, run.timedOut);
    scheduleQueueScan();
  };
  run.timer = setTimeout(() => {
    run.timedOut = true;
    try {
      child.kill();
    } catch {
    }
  }, JOB_RUN_TIMEOUT_MS);
  if (typeof run.timer.unref === "function") run.timer.unref();
  child.on("error", (err) => finish(null, `spawn failed: ${err && err.message ? err.message : String(err)}`));
  child.on("exit", (code, signal) => finish(code, signal ? `signal=${signal}` : ""));
  receiverLog("job-start", `job=${name} trigger=${job.trigger || "unknown"} pid=${child.pid}`);
  return true;
}
function onJobExit(jobPath, code, detail, timedOut) {
  const name = path.basename(jobPath);
  const suffix = detail ? ` ${detail}` : "";
  const forget = () => {
    jobRetryAt.delete(name);
    jobCrashCount.delete(name);
  };
  const crash = (what) => {
    const n = (jobCrashCount.get(name) || 0) + 1;
    jobCrashCount.set(name, n);
    const read = readQueueJobFile(jobPath);
    if (read.state === "missing") {
      forget();
      receiverLog("job-crash", `job=${name} exit=${what} — crash ${n}, job no longer queued${suffix}`);
      return;
    }
    if (n >= JOB_MAX_CRASHES) {
      receiverLog("job-crash", `job=${name} exit=${what} — crash ${n} of ${JOB_MAX_CRASHES}${suffix}`);
      failQueueJob(jobPath, read.job, "uploader-crash");
      return;
    }
    const delay = backoffMs(n);
    jobRetryAt.set(name, Date.now() + delay);
    armDueScan(Date.now() + delay);
    receiverLog("job-crash", `job=${name} exit=${what} — crash ${n} of ${JOB_MAX_CRASHES}, retry in ${delay}ms${suffix}`);
  };
  if (timedOut) {
    crash(`timeout after ${JOB_RUN_TIMEOUT_MS}ms`);
    return;
  }
  switch (code) {
    case JOB_EXIT.done:
      forget();
      receiverLog("job-done", `job=${name} exit=${code}`);
      scheduleRequeueAfterDone();
      return;
    case JOB_EXIT.retryable: {
      jobRetryAt.delete(name);
      const job = readQueueJobFile(jobPath).job;
      const at = job && typeof job.nextAttemptAt === "number" && Number.isFinite(job.nextAttemptAt) ? job.nextAttemptAt : null;
      receiverLog("job-retry", `job=${name} exit=${code} retryable — attempts=${job && Number.isInteger(job.attempts) ? job.attempts : "unknown"} nextAttemptAt=${at === null ? "none" : new Date(at).toISOString()}`);
      return;
    }
    case JOB_EXIT.permanent:
      forget();
      receiverLog("job-failed", `job=${name} exit=${code} — moved to ${FAILED_DIR}/ by the uploader`);
      return;
    case JOB_EXIT.busy:
      jobRetryAt.set(name, Date.now() + BUSY_RETRY_MS);
      armDueScan(Date.now() + BUSY_RETRY_MS);
      receiverLog("job-retry", `job=${name} exit=${code} busy — retry in ${BUSY_RETRY_MS}ms`);
      return;
    case JOB_EXIT.dropped:
      forget();
      receiverLog("job-dropped", `job=${name} exit=${code} — repo or telemetry dir gone`);
      return;
    default:
      crash(code === null ? "none" : String(code));
  }
}
function hasBlockingQueueJob() {
  const now = Date.now();
  for (const entry of listQueueJobs()) {
    if (!isClaimStale(readJobClaim(entry.path), now, isPidAlive)) continue;
    if (isSupportedJob(readJsonObjectFile(entry.path))) return true;
  }
  return false;
}
function scheduleRequeueAfterDone() {
  if (uploaderRole.requeuePending) return;
  if (Date.now() - uploaderRole.lastRequeueAt < FAILED_REQUEUE_MIN_GAP_MS) return;
  uploaderRole.requeuePending = true;
  setImmediate(() => {
    uploaderRole.requeuePending = false;
    runRequeuePass("after-done");
  });
}
function runRequeuePass(trigger) {
  if (!uploaderRole.held) return;
  try {
    requeueFailedJobs(Date.now());
  } catch (err) {
    receiverLog("uploader-error", `${trigger} re-queue of ${FAILED_DIR}/ failed: ${err && err.message ? err.message : String(err)}`);
  }
}
function requeueFailedJobs(now) {
  if (!uploaderRole.held) return 0;
  uploaderRole.lastRequeueAt = now;
  const failedDir = path.join(uploadStateDir(), FAILED_DIR);
  let names;
  try {
    names = fs.readdirSync(failedDir);
  } catch {
    return 0;
  }
  const groups = /* @__PURE__ */ new Map();
  for (const name of names) {
    const parsed = parseJobName(name);
    if (!parsed) continue;
    const file = path.join(failedDir, name);
    const record = readJsonObjectFile(file);
    if (!record || !isRequeueableFailure(record.failedReason)) continue;
    if (typeof record.telemetryDir !== "string" || record.telemetryDir === "") continue;
    const key = jobDirKey(record);
    const group = groups.get(key) || [];
    group.push({ parsed, file, record });
    groups.set(key, group);
  }
  if (groups.size === 0) return 0;
  const queuedDirs = /* @__PURE__ */ new Set();
  for (const entry of listQueueJobs()) {
    const job = readJsonObjectFile(entry.path);
    if (job) queuedDirs.add(jobDirKey(job));
  }
  let written = 0;
  for (const [key, group] of groups) {
    if (queuedDirs.has(key)) continue;
    group.sort((a, b) => {
      if (a.parsed.ts !== b.parsed.ts) return a.parsed.ts < b.parsed.ts ? -1 : 1;
      if (a.parsed.name === b.parsed.name) return 0;
      return a.parsed.name < b.parsed.name ? -1 : 1;
    });
    const newest = group[group.length - 1].record;
    const requeueCount = Math.max(...group.map((g) => Number.isInteger(g.record.requeueCount) && g.record.requeueCount > 0 ? g.record.requeueCount : 0)) + 1;
    const job = { ...newest };
    delete job.failedAt;
    delete job.failedReason;
    Object.assign(job, {
      trigger: "stop",
      hookEvent: "Stop",
      createdAt: new Date(now).toISOString(),
      attempts: 0,
      nextAttemptAt: null,
      lastError: null,
      requeuedFrom: group.map((g) => g.parsed.name),
      requeueCount
    });
    const reasons = [...new Set(group.map((g) => g.record.failedReason))].join(",");
    const verdict = isSupportedJob(job) ? validateQueueJob(job) : { ok: false, reason: "unsupported-contract" };
    if (!verdict.ok) {
      receiverLog("job-requeue-skip", `${group.length} ${FAILED_DIR}/ job(s) of ${job.telemetryDir} stay: ${verdict.reason}`);
      continue;
    }
    const name = buildJobName({ sessionId: typeof job.sessionId === "string" ? job.sessionId : "", trigger: "stop", now });
    if (!writeFileAtomic(path.join(uploadQueueDir(), name), JSON.stringify(job, null, 2) + "\n")) {
      receiverLog("uploader-error", `cannot write the re-queued job ${name}`);
      continue;
    }
    for (const g of group) {
      try {
        fs.unlinkSync(g.file);
      } catch {
      }
    }
    written++;
    receiverLog("job-requeued", `${name} from ${group.length} failed (${reasons}) requeueCount=${requeueCount}`);
  }
  if (written > 0) scheduleQueueScan();
  return written;
}
var RT_CONFIG_DIR_SEGMENTS = [".artisyn", "config"];
var RT_CONFIG_FILES = ["log-hub.json", "log-hub.local.json"];
var rt = {
  // A random id per receiver process: a restart is a new receiver with an empty buffer.
  receiverId: crypto.randomBytes(12).toString("hex"),
  /** @type {Map<string, RealtimeChannel>} */
  channels: /* @__PURE__ */ new Map(),
  // Global insertion counter: tells which session holds the oldest queued line on overflow.
  entrySeq: 0,
  // Set during the final send on idle exit, so a timer cannot start a second request.
  flushing: false
};
function nextRealtimeDelay(failures) {
  const n = typeof failures === "number" && Number.isFinite(failures) && failures > 0 ? Math.floor(failures) : 0;
  return Math.min(RT_BACKOFF_BASE_MS * 2 ** Math.min(n, 30), RT_BACKOFF_MAX_MS);
}
function clampRealtimeInterval(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return RT_MIN_INTERVAL_MS;
  return Math.max(Math.floor(value), RT_MIN_INTERVAL_MS);
}
function readConfigFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    return { value: {}, state: err && err.code === "ENOENT" ? "missing" : "unreadable" };
  }
  try {
    const parsed = JSON.parse(text.charCodeAt(0) === 65279 ? text.slice(1) : text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return { value: parsed, state: "ok" };
  } catch {
  }
  return { value: {}, state: "invalid" };
}
function readRealtimeConfigFiles(files, signature) {
  const shared2 = readConfigFile(files[0]);
  const local = readConfigFile(files[1]);
  const merged = { ...shared2.value };
  delete merged.requireHttps;
  for (const [key, value] of Object.entries(local.value)) {
    if (value !== null) merged[key] = value;
  }
  let serverUrl = typeof merged.serverUrl === "string" ? merged.serverUrl.trim().replace(/\/+$/, "") : "";
  if (merged.requireHttps === true && isInsecureHttpUrl(serverUrl)) serverUrl = "";
  return {
    target: {
      serverUrl,
      apiKey: typeof merged.apiKey === "string" ? merged.apiKey.trim() : "",
      enabled: merged.otelRealtime !== false,
      intervalMs: clampRealtimeInterval(merged.otelRealtimeIntervalMs),
      signature
    },
    localState: local.state
  };
}
function configSignature(files) {
  return files.map((file) => {
    try {
      const stat = fs.statSync(file);
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return "-";
    }
  }).join("|");
}
function isInsecureHttpUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:") return false;
  const h = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return !(h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127(?:\.\d{1,3}){3}$/.test(h));
}
var rtTargetCache = null;
function readRealtimeTarget(gitRoot) {
  const root = typeof gitRoot === "string" ? gitRoot.trim() : "";
  if (!root) return { serverUrl: "", apiKey: "", enabled: false, intervalMs: RT_MIN_INTERVAL_MS, signature: "" };
  const files = RT_CONFIG_FILES.map((name) => path.join(root, ...RT_CONFIG_DIR_SEGMENTS, name));
  const signature = configSignature(files);
  if (rtTargetCache && rtTargetCache.root === root && rtTargetCache.signature === signature) {
    return rtTargetCache.target;
  }
  const { target } = readRealtimeConfigFiles(files, signature);
  rtTargetCache = { root, signature, target };
  return target;
}
var KEY_PATH_SUFFIX = `/${RT_CONFIG_DIR_SEGMENTS.join("/")}/${RT_CONFIG_FILES[1]}`;
var KEY_TARGET_CACHE_MAX = 1e3;
var KEY_UNAVAILABLE_LOGGED_MAX = 5e3;
function isValidKeyPath(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || !path.isAbsolute(trimmed)) return false;
  return trimmed.replace(/\\/g, "/").endsWith(KEY_PATH_SUFFIX);
}
function deriveKeyPath(gitRoot) {
  const root = String(gitRoot || "").trim();
  const sep = root.includes("\\") ? "\\" : "/";
  const base = root.replace(/[\\/]+$/, "");
  return [base, ...RT_CONFIG_DIR_SEGMENTS, RT_CONFIG_FILES[1]].join(sep);
}
var keyTargetCache = /* @__PURE__ */ new Map();
var keyUnavailableLogged = /* @__PURE__ */ new Set();
function resolveKeyPathTarget(keyPath) {
  const files = [path.join(path.dirname(keyPath), RT_CONFIG_FILES[0]), keyPath];
  const signature = configSignature(files);
  const cached = keyTargetCache.get(keyPath);
  if (cached && cached.signature === signature) return cached;
  const resolved = readRealtimeConfigFiles(files, signature);
  const entry = { signature, target: resolved.target, localState: resolved.localState };
  if (!cached && keyTargetCache.size >= KEY_TARGET_CACHE_MAX) {
    const oldest = keyTargetCache.keys().next();
    if (!oldest.done) keyTargetCache.delete(oldest.value);
  }
  keyTargetCache.set(keyPath, entry);
  return entry;
}
function logKeyUnavailable(label, keyPath, signature, reason) {
  const key = `${keyPath}
${signature}`;
  if (keyUnavailableLogged.has(key)) return;
  if (keyUnavailableLogged.size >= KEY_UNAVAILABLE_LOGGED_MAX) keyUnavailableLogged.clear();
  keyUnavailableLogged.add(key);
  receiverLog(
    "rt-key-unavailable",
    `${label}no realtime: ${reason} (keyPath=${keyPath}) — nothing is sent until the file is fixed; chunks still upload`
  );
}
function keyUnavailableReason(target, localState) {
  if (!target.enabled || target.serverUrl && target.apiKey) return null;
  const missing = [!target.serverUrl ? "no serverUrl" : "", !target.apiKey ? "no apiKey" : ""].filter(Boolean).join(", ");
  return localState === "ok" ? missing : `${missing}; ${RT_CONFIG_FILES[1]} ${localState}`;
}
var sharedRealtimeTargets = /* @__PURE__ */ new Map();
function setSharedRealtimeTarget(target) {
  if (!target || target.via !== "registry") return;
  const key = normalizeGitRoot(target.gitRoot);
  sharedRealtimeTargets.set(key, { realtime: target.realtime || null, hookVersion: target.hookVersion || null });
  const channel = rt.channels.get(key);
  if (channel) channel.hookVersion = target.hookVersion || null;
}
function sharedRealtimeTarget(key, label = "") {
  const known = sharedRealtimeTargets.get(key);
  const realtime = known ? known.realtime : null;
  if (!realtime) return { serverUrl: "", apiKey: "", enabled: false, intervalMs: RT_MIN_INTERVAL_MS, signature: "" };
  let fields = { enabled: realtime.enabled, serverUrl: realtime.serverUrl, apiKey: realtime.apiKey, intervalMs: realtime.intervalMs };
  const fromFiles = realtime.keySource === "keyPath" || !realtime.apiKey;
  if (fromFiles && isValidKeyPath(realtime.keyPath)) {
    const resolved = resolveKeyPathTarget(realtime.keyPath);
    fields = realtime.keySource === "keyPath" ? { enabled: resolved.target.enabled, serverUrl: resolved.target.serverUrl, apiKey: resolved.target.apiKey, intervalMs: resolved.target.intervalMs } : Object.assign({}, fields, { apiKey: resolved.target.apiKey });
    const reason = keyUnavailableReason(Object.assign({ signature: "" }, fields), resolved.localState);
    if (reason) logKeyUnavailable(label, realtime.keyPath, resolved.signature, reason);
  }
  const keyHash = crypto.createHash("sha256").update(fields.apiKey).digest("hex").slice(0, 12);
  return {
    serverUrl: fields.serverUrl,
    apiKey: fields.apiKey,
    enabled: fields.enabled,
    intervalMs: fields.intervalMs,
    signature: `${fields.enabled}|${fields.serverUrl}|${fields.intervalMs}|${keyHash}`
  };
}
function realtimeChannel(key, label, resolveTarget) {
  let channel = rt.channels.get(key);
  if (!channel) {
    channel = {
      key,
      label,
      resolveTarget,
      hookVersion: null,
      sessions: /* @__PURE__ */ new Map(),
      queuedLines: 0,
      inFlight: null,
      ready: [],
      failures: 0,
      backoffUntil: 0,
      serverMinIntervalMs: 0,
      disabledUntil: 0,
      lastSignature: null,
      failureLogged: false,
      encodingLatch: null,
      zstdAdvertised: false,
      zstdRefusedUntil: 0,
      intermediaryStreak: 0,
      intermediaryLoggedAt: /* @__PURE__ */ new Map()
    };
    rt.channels.set(key, channel);
  }
  return channel;
}
function legacyRealtimeChannel() {
  return realtimeChannel("", "", () => readRealtimeTarget(runtime.owner ? runtime.owner.gitRoot : ""));
}
function sharedRealtimeChannel(target) {
  const key = normalizeGitRoot(target.gitRoot);
  const label = `repo=${target.repoKey} `;
  const channel = realtimeChannel(key, label, () => sharedRealtimeTarget(key, label));
  const known = sharedRealtimeTargets.get(key);
  if (known) channel.hookVersion = known.hookVersion;
  return channel;
}
function retireRealtimeChannel(key) {
  const channel = rt.channels.get(key);
  if (!channel) return;
  for (const session of channel.sessions.values()) {
    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = null;
    }
    session.queue = [];
  }
  channel.queuedLines = 0;
  channel.ready = [];
  rt.channels.delete(key);
}
function currentRealtimeTarget(channel) {
  const target = channel.resolveTarget();
  const changed = channel.lastSignature !== null && target.signature !== channel.lastSignature;
  if (changed && channel.disabledUntil > 0) {
    channel.disabledUntil = 0;
    channel.failures = 0;
    channel.backoffUntil = 0;
    receiverLog("rt-enable", `${channel.label}${runtime.shared ? "registration or key file changed" : "project config changed"} — realtime channel re-enabled`);
  }
  if (changed) resetRealtimeEncodingState(channel);
  channel.lastSignature = target.signature;
  return target;
}
function realtimeUsable(target) {
  return target.enabled && !!target.serverUrl && !!target.apiKey;
}
function realtimeDisabled(channel) {
  return channel.disabledUntil > Date.now();
}
function realtimeSession(channel, sessionId) {
  let session = channel.sessions.get(sessionId);
  if (!session) {
    session = {
      id: sessionId,
      queue: [],
      dropped: 0,
      batchSeq: 0,
      retrySeq: null,
      timer: null,
      // The first batch of a session waits one interval, so the logs and spans of Claude Code's
      // first export travel together.
      lastSendAt: Date.now(),
      stopped: false,
      halved: false
    };
    channel.sessions.set(sessionId, session);
  }
  return session;
}
function discardRealtimeQueue(channel, session) {
  session.dropped += session.queue.length;
  channel.queuedLines -= session.queue.length;
  session.queue = [];
}
function trimRealtimeBuffer(channel) {
  let trimmed = 0;
  while (channel.queuedLines > RT_BUFFER_MAX_LINES) {
    let oldest = null;
    for (const session of channel.sessions.values()) {
      if (session.queue.length && (!oldest || session.queue[0].n < oldest.queue[0].n)) oldest = session;
    }
    if (!oldest) {
      channel.queuedLines = 0;
      break;
    }
    oldest.queue.shift();
    oldest.dropped++;
    channel.queuedLines--;
    trimmed++;
  }
  if (trimmed > 0) {
    receiverLog("rt-overflow", `${channel.label}realtime buffer over ${RT_BUFFER_MAX_LINES} lines — dropped the oldest ${trimmed} (still in the chunk files)`);
  }
}
function enqueueRealtime(channel, sessionId, serializedLines) {
  if (!Array.isArray(serializedLines) || serializedLines.length === 0) return;
  const target = currentRealtimeTarget(channel);
  if (!realtimeUsable(target)) return;
  const session = realtimeSession(channel, sessionId);
  if (session.stopped) return;
  if (realtimeDisabled(channel)) {
    session.dropped += serializedLines.length;
    return;
  }
  for (const raw of serializedLines) {
    const text = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
    const bytes = Buffer.byteLength(text, "utf8");
    if (bytes > RT_MAX_LINE_BYTES) {
      session.dropped++;
      continue;
    }
    session.queue.push({ text, bytes, n: rt.entrySeq++ });
    channel.queuedLines++;
  }
  trimRealtimeBuffer(channel);
  scheduleRealtime(channel, session, target);
}
function realtimeIntervalMs(channel, target) {
  return Math.max(target.intervalMs, channel.serverMinIntervalMs);
}
function scheduleRealtime(channel, session, target) {
  if (session.timer || session.stopped || session.queue.length === 0) return;
  const now = Date.now();
  const due = Math.max(session.lastSendAt + realtimeIntervalMs(channel, target), channel.backoffUntil, now);
  session.timer = setTimeout(() => {
    session.timer = null;
    if (!channel.ready.includes(session.id)) channel.ready.push(session.id);
    pumpRealtime(channel);
  }, due - now);
  if (typeof session.timer.unref === "function") session.timer.unref();
}
function pumpRealtime(channel) {
  if (channel.inFlight || rt.flushing) return;
  if (rt.channels.get(channel.key) !== channel) return;
  while (channel.ready.length) {
    const session = channel.sessions.get(channel.ready.shift());
    if (!session || session.stopped || session.queue.length === 0) continue;
    const target = currentRealtimeTarget(channel);
    if (!realtimeUsable(target) || realtimeDisabled(channel)) {
      discardRealtimeQueue(channel, session);
      continue;
    }
    if (Date.now() < channel.backoffUntil) {
      scheduleRealtime(channel, session, target);
      continue;
    }
    channel.inFlight = sendRealtimeBatch(channel, session, target, RT_REQUEST_TIMEOUT_MS).catch((err) => {
      receiverLog("rt-error", `${channel.label}realtime send failed: ${err && err.message ? err.message : String(err)}`);
    }).then(() => {
      channel.inFlight = null;
      scheduleRealtime(channel, session, currentRealtimeTarget(channel));
      pumpRealtime(channel);
    });
    return;
  }
}
function takeRealtimeBatch(channel, session) {
  const limit = session.halved ? Math.floor(RT_MAX_BATCH_BYTES / 2) : RT_MAX_BATCH_BYTES;
  const entries = [];
  let bytes = 0;
  while (session.queue.length) {
    const next = session.queue[0];
    const add = next.bytes + (entries.length ? 1 : 0);
    if (entries.length && bytes + add > limit) break;
    entries.push(session.queue.shift());
    channel.queuedLines--;
    bytes += add;
  }
  return entries;
}
function sendRealtimeBatch(channel, session, target, timeoutMs) {
  const entries = takeRealtimeBatch(channel, session);
  if (entries.length === 0) return Promise.resolve();
  const batchSeq = session.retrySeq !== null ? session.retrySeq : session.batchSeq + 1;
  session.batchSeq = Math.max(session.batchSeq, batchSeq);
  session.retrySeq = null;
  session.lastSendAt = Date.now();
  const reportedDropped = session.dropped;
  const head = JSON.stringify({
    sessionId: session.id,
    hookVersion: channel.hookVersion || getReceiverVersion() || "unknown",
    receiverId: rt.receiverId,
    batchSeq,
    droppedLines: reportedDropped
  });
  const body = Buffer.from(`${head.slice(0, -1)},"lines":[${entries.map((e) => e.text).join(",")}]}`, "utf8");
  const ladder = realtimeEncodingLadder({
    loopback: isLoopbackUrl(target.serverUrl),
    zstdAdvertised: channel.zstdAdvertised,
    zstdAvailable: isRealtimeZstdAvailable(),
    zstdRefusedUntil: channel.zstdRefusedUntil,
    latch: channel.encodingLatch
  }, Date.now());
  const tried = [];
  const steps = [];
  const step = (encoding) => postRealtime(target, body, timeoutMs, encoding).then((result) => {
    tried.push(encoding);
    if (result.sentEncoding && result.sentEncoding !== encoding) tried.push(result.sentEncoding);
    noteRealtimeAdvertisement(channel, result);
    const decision = decideRealtimeAnswer({
      status: result.status,
      error: result.error,
      bodyText: result.bodyText,
      sentEncoding: result.sentEncoding || encoding,
      ladder,
      tried,
      steps,
      halved: session.halved
    });
    if (decision.step) {
      steps.push(decision.step);
      if (decision.step.encoding === "zstd" && decision.step.encodingRefusal) {
        channel.zstdRefusedUntil = Date.now() + RT_ZSTD_REFUSE_MS;
      }
      if (decision.step.intermediary) logIntermediary(channel, result, decision);
    }
    if (decision.action === "resend") return step(decision.encoding);
    applyRealtimeResult(channel, session, entries, batchSeq, reportedDropped, result, decision, steps);
    return void 0;
  });
  return step(ladder[0]);
}
function resetRealtimeEncodingState(channel) {
  channel.encodingLatch = null;
  channel.zstdAdvertised = false;
  channel.zstdRefusedUntil = 0;
  channel.intermediaryStreak = 0;
  channel.intermediaryLoggedAt = /* @__PURE__ */ new Map();
}
function noteRealtimeAdvertisement(channel, result) {
  const ok = result.status >= 200 && result.status < 300;
  if (!ok && !isLogHubError(result.status, result.bodyText || "")) return;
  channel.zstdAdvertised = parseRealtimeAcceptEncoding(result.acceptEncoding).includes("zstd");
}
function logIntermediary(channel, result, decision) {
  const now = Date.now();
  if (!shouldLogIntermediary(channel.intermediaryLoggedAt.get(result.status), now)) return;
  channel.intermediaryLoggedAt.set(result.status, now);
  const what = decision.action === "resend" ? `resending as ${encodingLabel(decision.encoding)}` : "no encoding left — batch dropped (still in the chunk files)";
  receiverLog(
    "rt-intermediary",
    `${channel.label}realtime batch refused by an intermediary (HTTP ${result.status}, ${encodingLabel(decision.step.encoding)}) — ${what}; answer: ${result.snippet || ""}`
  );
}
function encodingLabel(enc) {
  return enc === "identity" ? "plain" : String(enc);
}
function requeueRealtimeBatch(channel, session, entries, batchSeq) {
  session.queue.unshift(...entries);
  channel.queuedLines += entries.length;
  session.retrySeq = batchSeq;
  trimRealtimeBuffer(channel);
}
function stopRealtimeSession(channel, session, reason) {
  session.stopped = true;
  channel.queuedLines -= session.queue.length;
  session.queue = [];
  if (session.timer) {
    clearTimeout(session.timer);
    session.timer = null;
  }
  receiverLog("rt-session-stop", `${channel.label}session ${session.id}: ${reason} — realtime stopped for this session`);
}
function disableRealtime(channel, reason) {
  channel.disabledUntil = Date.now() + RT_DISABLE_MS;
  for (const session of channel.sessions.values()) discardRealtimeQueue(channel, session);
  receiverLog(
    "rt-disable",
    `${channel.label}${reason} — realtime channel off for ${RT_DISABLE_MS}ms or until the ${runtime.shared ? "registration" : "project config"} changes; chunk uploads continue`
  );
}
function applyRealtimeResult(channel, session, entries, batchSeq, reportedDropped, result, decision, steps = []) {
  const status = result.status;
  const label = channel.label;
  const now = Date.now();
  const logHubSeen = decision.action === "accept" || steps.some((s) => s.logHub) || isLogHubError(status, result.bodyText || "");
  channel.intermediaryStreak = nextIntermediaryStreak(channel.intermediaryStreak, decision.action, logHubSeen).streak;
  switch (decision.action) {
    case "accept": {
      const memory = realtimeSuccessMemory(steps, result.sentEncoding || "identity", now);
      if (memory.latch) channel.encodingLatch = memory.latch;
      if (memory.refuseZstd) channel.zstdRefusedUntil = now + RT_ZSTD_REFUSE_MS;
      session.dropped = Math.max(0, session.dropped - reportedDropped);
      session.halved = false;
      if (channel.failureLogged) receiverLog("rt-recovered", `${label}realtime channel reachable again after ${channel.failures} failure(s)`);
      channel.failures = 0;
      channel.backoffUntil = 0;
      channel.failureLogged = false;
      const body = result.body && typeof result.body === "object" ? result.body : {};
      if (typeof body.minIntervalMs === "number" && Number.isFinite(body.minIntervalMs) && body.minIntervalMs > 0) {
        channel.serverMinIntervalMs = Math.min(body.minIntervalMs, RT_SERVER_INTERVAL_CAP_MS);
      }
      if (body.ignored === "deleted") stopRealtimeSession(channel, session, "the session is deleted on the server");
      return;
    }
    case "drop-blocked": {
      session.dropped += entries.length;
      session.retrySeq = batchSeq;
      if (channel.intermediaryStreak >= RT_INTERMEDIARY_DISABLE_STREAK) {
        channel.intermediaryStreak = 0;
        disableRealtime(channel, "blocked by an intermediary");
      }
      return;
    }
    case "disable":
      session.dropped += entries.length;
      session.retrySeq = batchSeq;
      disableRealtime(channel, decision.reason || `server answered ${status}`);
      return;
    case "stop-session":
      stopRealtimeSession(channel, session, "server answered 409 (the session belongs to another user)");
      return;
    case "halve":
      session.halved = true;
      requeueRealtimeBatch(channel, session, entries, batchSeq);
      receiverLog("rt-too-large", `${label}session ${session.id}: batch of ${entries.length} line(s) answered 413 — retrying at half size`);
      return;
    case "backoff":
      requeueRealtimeBatch(channel, session, entries, batchSeq);
      channel.backoffUntil = now + nextRealtimeDelay(channel.failures);
      channel.failures++;
      if (!channel.failureLogged) {
        channel.failureLogged = true;
        receiverLog("rt-fail", `${label}realtime send failed (${status === 0 ? result.error || "network" : `HTTP ${status}`}) — retrying with backoff`);
      }
      return;
    default: {
      if (status === 413) session.halved = false;
      session.dropped += entries.length;
      session.retrySeq = batchSeq;
      const what = status === 413 ? "half-size batch" : "batch";
      receiverLog(
        status === 413 ? "rt-too-large" : "rt-rejected",
        `${label}session ${session.id}: ${what} of ${entries.length} line(s) answered ${status} — dropped (still in the chunk files)`
      );
    }
  }
}
var RAW_ERROR_BODY_CAP = 65536;
function isLogHubError(status, bodyText) {
  if (typeof status !== "number" || status >= 200 && status < 300) return false;
  const text = typeof bodyText === "string" ? bodyText.trim() : "";
  if (!text.startsWith("{")) return false;
  try {
    const parsed = JSON.parse(text);
    return !!parsed && typeof parsed === "object" && typeof parsed.statusCode === "number";
  } catch {
    return /"statusCode"\s*:\s*-?\d/.test(text);
  }
}
function encodingRetry(sentEncoding, status, bodyText, statusSet) {
  const enc = sentEncoding === "gzip" || sentEncoding === "zstd" ? sentEncoding : "identity";
  if (typeof status !== "number" || status >= 200 && status < 300) return null;
  if (status === 415 && enc !== "identity") return "next";
  if (isLogHubError(status, bodyText)) {
    if (status !== 400 || enc === "identity") return null;
    let message = "";
    try {
      const parsed = JSON.parse(bodyText);
      message = parsed && typeof parsed.message === "string" ? parsed.message : "";
    } catch {
    }
    return message === `Malformed ${enc} request body` ? "next" : null;
  }
  return Array.isArray(statusSet) && statusSet.includes(status) ? "next" : null;
}
function isLoopbackUrl(url) {
  const raw = typeof url === "string" ? url.trim() : "";
  if (!raw) return false;
  let host;
  try {
    host = new URL(raw).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}
function parseRealtimeAcceptEncoding(value) {
  const raw = Array.isArray(value) ? value.join(",") : value;
  if (typeof raw !== "string") return [];
  return raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}
function realtimeEncodingLadder(input, now) {
  if (input.loopback) return ["identity"];
  const latch = input.latch && typeof input.latch.until === "number" && input.latch.until > now ? input.latch.encoding : null;
  if (latch === "identity") return ["identity", "gzip"];
  if (latch === "gzip") return ["gzip", "identity"];
  const refused = typeof input.zstdRefusedUntil === "number" && input.zstdRefusedUntil > now;
  return input.zstdAdvertised && input.zstdAvailable && !refused ? ["zstd", "gzip", "identity"] : ["gzip", "identity"];
}
function nextRealtimeEncoding(ladder, current, tried) {
  const done = new Set(tried);
  done.add(current);
  const at = ladder.indexOf(current);
  for (let i = at + 1; i < ladder.length && at >= 0; i++) {
    if (!done.has(ladder[i])) return (
      /** @type {'zstd'|'gzip'|'identity'} */
      ladder[i]
    );
  }
  if (current === "identity" && ladder.includes("gzip") && !done.has("gzip")) return "gzip";
  return null;
}
function classifyRealtimeAnswer(sentEncoding, status, bodyText) {
  const enc = sentEncoding === "gzip" || sentEncoding === "zstd" ? sentEncoding : "identity";
  const logHub = isLogHubError(
    /** @type {number} */
    status,
    bodyText
  );
  const out = { retry: (
    /** @type {'next'|null} */
    null
  ), logHub, intermediary: false, encodingRefusal: false };
  if (typeof status !== "number" || status >= 200 && status < 300) return out;
  const shared2 = encodingRetry(enc, status, bodyText, RT_STATUS_SET);
  if (logHub) {
    if (status === 400 && enc !== "identity") {
      out.retry = "next";
      out.encodingRefusal = true;
    } else if (status === 415 && enc !== "identity") {
      out.retry = "next";
      out.encodingRefusal = true;
    }
    return out;
  }
  if (status === 415 && enc !== "identity") {
    out.retry = "next";
    out.encodingRefusal = true;
    return out;
  }
  if (shared2 === "next") {
    out.retry = "next";
    out.intermediary = true;
  }
  return out;
}
function realtimeEncodingRetry(sentEncoding, status, bodyText) {
  return classifyRealtimeAnswer(sentEncoding, status, bodyText).retry;
}
function isBlockedRealtimeLadder(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return false;
  return steps.every((s) => s.intermediary || s.encodingRefusal) && steps.some((s) => s.intermediary);
}
function decideRealtimeAnswer(input) {
  const status = input.status;
  if (status >= 200 && status < 300) return { action: "accept" };
  const sent = input.sentEncoding === "gzip" || input.sentEncoding === "zstd" ? input.sentEncoding : "identity";
  const cls = classifyRealtimeAnswer(sent, status, input.bodyText || "");
  if (cls.retry === "next") {
    const step = { encoding: sent, status, logHub: cls.logHub, intermediary: cls.intermediary, encodingRefusal: cls.encodingRefusal };
    const next = nextRealtimeEncoding(input.ladder, sent, input.tried);
    if (next) return { action: "resend", encoding: next, step };
    const all = [...Array.isArray(input.steps) ? input.steps : [], step];
    return { action: isBlockedRealtimeLadder(all) ? "drop-blocked" : "drop", step };
  }
  if (status === 404 || status === 401 || status === 403) {
    return {
      action: "disable",
      reason: status === 404 ? "server answered 404 (older Log Hub without the realtime route)" : `server answered ${status} (API key rejected)`
    };
  }
  if (status === 409) return { action: "stop-session" };
  if (status === 413) return { action: input.halved ? "drop" : "halve" };
  if (status === 0 && input.error === "bad-url") return { action: "disable", reason: "serverUrl is not a valid URL" };
  if (status === 0 || status >= 500) return { action: "backoff" };
  return { action: "drop" };
}
function realtimeSuccessMemory(steps, successEncoding, now) {
  if (!Array.isArray(steps) || steps.length === 0) return { latch: null, refuseZstd: false };
  return {
    latch: { encoding: successEncoding, until: now + RT_ENCODING_LATCH_MS },
    refuseZstd: successEncoding !== "zstd" && steps.some((s) => s.encoding === "zstd" && s.intermediary)
  };
}
function nextIntermediaryStreak(streak, action, logHubSeen) {
  const prev = typeof streak === "number" && streak > 0 ? Math.floor(streak) : 0;
  let next = prev;
  if (action === "drop-blocked") next = prev + 1;
  else if (action === "accept" || logHubSeen) next = 0;
  return { streak: next, disable: next >= RT_INTERMEDIARY_DISABLE_STREAK };
}
function shouldLogIntermediary(lastLoggedAt, now) {
  return typeof lastLoggedAt !== "number" || now - lastLoggedAt >= RT_INTERMEDIARY_LOG_MS || now < lastLoggedAt;
}
function realtimeSnippet(body) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : "", "utf8");
  let text = buf.subarray(0, RT_SNIPPET_MAX_BYTES).toString("utf8").replace(/\uFFFD+$/, "");
  text = text.replace(/[ ]*[\t\n\r][\t\n\r ]*/g, " ").replace(/[\x00-\x1f\x7f\u2028\u2029]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`).trim();
  if (Buffer.byteLength(text, "utf8") <= RT_SNIPPET_MAX_BYTES) return text;
  let out = "";
  let bytes = 0;
  for (const ch of text) {
    const n = Buffer.byteLength(ch, "utf8");
    if (bytes + n > RT_SNIPPET_MAX_BYTES) break;
    out += ch;
    bytes += n;
  }
  return out;
}
function hasRealtimeZstdContentSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 5) return false;
  if (buf[0] !== 40 || buf[1] !== 181 || buf[2] !== 47 || buf[3] !== 253) return false;
  return buf[4] >> 6 !== 0 || (buf[4] & 32) !== 0;
}
function realtimeZstd(buf) {
  const z = (
    /** @type {any} */
    zlib
  );
  if (typeof z.zstdCompressSync !== "function") return null;
  try {
    const c = z.constants;
    const params = {};
    if (typeof c.ZSTD_c_compressionLevel === "number") params[c.ZSTD_c_compressionLevel] = RT_ZSTD_LEVEL;
    if (typeof c.ZSTD_c_contentSizeFlag === "number") params[c.ZSTD_c_contentSizeFlag] = 1;
    const out = z.zstdCompressSync(buf, { params, pledgedSrcSize: buf.length });
    return hasRealtimeZstdContentSize(out) ? out : null;
  } catch {
    return null;
  }
}
var rtZstdAvailable = null;
function isRealtimeZstdAvailable() {
  if (rtZstdAvailable === null) rtZstdAvailable = realtimeZstd(Buffer.from('{"probe":true}', "utf8")) !== null;
  return rtZstdAvailable;
}
function encodeRealtimeBody(encoding, buf) {
  if (encoding === "zstd") {
    const z = realtimeZstd(buf);
    if (z) return { body: z, encoding: "zstd" };
    encoding = "gzip";
  }
  if (encoding === "gzip") {
    try {
      return { body: zlib.gzipSync(buf), encoding: "gzip" };
    } catch {
      return { body: buf, encoding: "identity" };
    }
  }
  return { body: buf, encoding: "identity" };
}
function postRealtime(target, rawBody, timeoutMs, encoding = "gzip") {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const done = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    let url;
    try {
      url = new URL(`${target.serverUrl}${RT_ROUTE}`);
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("protocol");
    } catch {
      done({ status: 0, error: "bad-url", sentEncoding: encoding });
      return;
    }
    const encoded = encodeRealtimeBody(encoding, rawBody);
    const payload = encoded.body;
    const sentEncoding = encoded.encoding;
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-API-Key": target.apiKey
    };
    if (sentEncoding !== "identity") headers["Content-Encoding"] = sentEncoding;
    headers["Content-Length"] = String(payload.length);
    try {
      const isHttps = url.protocol === "https:";
      const req = (isHttps ? https : http).request({
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method: "POST",
        headers,
        // HTTP(S)_PROXY / NO_PROXY (hook 5.1.0+); undefined = Node's default agent, as before.
        agent: proxyAgentFor(url)
      }, (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          if (size < RAW_ERROR_BODY_CAP) {
            const part = chunk.subarray(0, RAW_ERROR_BODY_CAP - size);
            chunks.push(part);
            size += part.length;
          }
        });
        res.on("error", () => done({ status: 0, error: "network", sentEncoding }));
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          const bodyText = raw.toString("utf8");
          let parsed = null;
          try {
            parsed = JSON.parse(bodyText);
          } catch {
            parsed = null;
          }
          const header = res.headers ? res.headers["x-loghub-accept-encoding"] : void 0;
          done({
            status: res.statusCode || 0,
            body: parsed,
            bodyText,
            sentEncoding,
            snippet: realtimeSnippet(raw),
            acceptEncoding: Array.isArray(header) ? header.join(",") : typeof header === "string" ? header : null
          });
        });
      });
      timer = setTimeout(() => {
        done({ status: 0, error: "timeout", sentEncoding });
        try {
          req.destroy();
        } catch {
        }
      }, Math.max(1, timeoutMs));
      req.on("error", (err) => done({ status: 0, error: err && err.code ? err.code : "network", sentEncoding }));
      req.end(payload);
    } catch {
      done({ status: 0, error: "network", sentEncoding });
    }
  });
}
function hasQueuedRealtime() {
  for (const channel of rt.channels.values()) {
    for (const session of channel.sessions.values()) {
      if (!session.stopped && session.queue.length) return true;
    }
  }
  return false;
}
function flushRealtime(boundMs) {
  rt.flushing = true;
  for (const channel of rt.channels.values()) {
    for (const session of channel.sessions.values()) {
      if (session.timer) {
        clearTimeout(session.timer);
        session.timer = null;
      }
    }
  }
  const deadline = Date.now() + boundMs;
  const run = async () => {
    for (const channel of rt.channels.values()) {
      if (channel.inFlight) await channel.inFlight;
      const target = currentRealtimeTarget(channel);
      if (!realtimeUsable(target) || realtimeDisabled(channel)) continue;
      for (const session of channel.sessions.values()) {
        if (session.stopped || session.queue.length === 0) continue;
        const remaining = deadline - Date.now();
        if (remaining <= 0) return;
        await sendRealtimeBatch(channel, session, target, remaining);
        if (channel.failures > 0) break;
      }
    }
  };
  return new Promise((resolve) => {
    const bound = setTimeout(resolve, boundMs);
    run().catch(() => {
    }).then(() => {
      clearTimeout(bound);
      resolve();
    });
  });
}
function computeHelloProof(token, clientNonce, serverNonce) {
  return crypto.createHmac("sha256", token).update(`srv
${clientNonce}
${serverNonce}`).digest("hex");
}
function computeAuthMac(token, serverNonce, urlPath, rawBody) {
  const bodyHash = crypto.createHash("sha256").update(rawBody === void 0 || rawBody === null ? "" : rawBody).digest("hex");
  return crypto.createHmac("sha256", token).update(`cli
${serverNonce}
${urlPath}
${bodyHash}`).digest("hex");
}
function parseAuthHeader(value) {
  if (typeof value !== "string") return null;
  const parts = value.trim().split(/\s+/);
  if (parts.length !== 3 || parts[0] !== AUTH_SCHEME) return null;
  const nonce = parts[1].toLowerCase();
  const mac = parts[2].toLowerCase();
  if (!SERVER_NONCE_RE.test(nonce) || !SHA256_HEX_RE.test(mac)) return null;
  return { nonce, mac };
}
function hexEqual(a, b) {
  const left = Buffer.from(String(a), "hex");
  const right = Buffer.from(String(b), "hex");
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}
function createNonceStore(opts = {}) {
  const ttlMs = opts.ttlMs || NONCE_TTL_MS;
  const max = opts.max || NONCE_MAX;
  const random = opts.random || (() => crypto.randomBytes(16).toString("hex"));
  const outstanding = /* @__PURE__ */ new Map();
  const prune = (now) => {
    for (const [nonce, expiresAt] of outstanding) {
      if (expiresAt <= now) outstanding.delete(nonce);
    }
  };
  return {
    issue(now) {
      prune(now);
      while (outstanding.size >= max) outstanding.delete(outstanding.keys().next().value);
      const nonce = random();
      outstanding.set(nonce, now + ttlMs);
      return nonce;
    },
    // A known nonce is used up by any attempt, valid MAC or not, so a nonce can never be probed twice.
    consume(nonce, now) {
      const expiresAt = outstanding.get(nonce);
      if (expiresAt === void 0) return false;
      outstanding.delete(nonce);
      return expiresAt > now;
    },
    size() {
      return outstanding.size;
    }
  };
}
var nonces = createNonceStore();
function requireAuth(req, rawBody) {
  const route = requestPath(req);
  let reason = null;
  const parsed = parseAuthHeader(req.headers[AUTH_HEADER]);
  if (!runtime.token) reason = "no-token";
  else if (!parsed) reason = req.headers[AUTH_HEADER] === void 0 ? "missing-header" : "malformed-header";
  else if (!nonces.consume(parsed.nonce, Date.now())) reason = "unknown-nonce";
  else if (!hexEqual(parsed.mac, computeAuthMac(runtime.token, parsed.nonce, route, rawBody))) reason = "bad-mac";
  if (reason === null) return true;
  receiverLog("auth-reject", `route=${route} reason=${reason}`);
  return false;
}
function readSharedToken(stateDir) {
  try {
    const value = fs.readFileSync(path.join(stateDir, STATE_TOKEN_FILE), "utf8").trim();
    return TOKEN_RE.test(value) ? value : null;
  } catch {
    return null;
  }
}
var registry = /* @__PURE__ */ new Map();
var registryPersistTimer = null;
function registryEntryAlive(entry, now) {
  if (!entry || typeof entry !== "object") return false;
  const seen = Date.parse(entry.lastSeenAt);
  return Number.isFinite(seen) && now - seen < REGISTRY_TTL_MS;
}
function pruneRegistry(sessions, now) {
  const live = /* @__PURE__ */ new Map();
  if (!sessions || typeof sessions !== "object" || Array.isArray(sessions)) return live;
  for (const [sessionId, entry] of Object.entries(sessions)) {
    if (!isValidSessionId(sessionId) || !entry || typeof entry !== "object") continue;
    if (entry.sessionId !== sessionId || typeof entry.gitRoot !== "string" || typeof entry.otelDir !== "string") continue;
    if (!registryEntryAlive(entry, now)) continue;
    live.set(sessionId, entry);
  }
  return live;
}
function loadRegistry() {
  registry.clear();
  if (!runtime.stateDir) return;
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(path.join(runtime.stateDir, STATE_REGISTRY_FILE), "utf8"));
  } catch {
    parsed = null;
  }
  const sessions = parsed && typeof parsed === "object" ? parsed.sessions : null;
  const total = sessions && typeof sessions === "object" ? Object.keys(sessions).length : 0;
  let withKey = 0;
  for (const [sessionId, entry] of pruneRegistry(sessions, Date.now())) {
    const raw = entry.realtime;
    if (raw && typeof raw === "object" && typeof raw.apiKey === "string" && raw.apiKey.trim()) withKey++;
    entry.realtime = normalizeRealtime(raw, entry.gitRoot, { persisted: true });
    registry.set(sessionId, entry);
  }
  if (total > 0) receiverLog("registry-load", `sessions=${registry.size} expired=${total - registry.size}${withKey ? ` keyed=${withKey}` : ""}`);
  if (withKey > 0) scheduleRegistryPersist();
}
function flushRegistry() {
  if (registryPersistTimer) {
    clearTimeout(registryPersistTimer);
    registryPersistTimer = null;
  }
  if (!runtime.shared || !runtime.stateDir) return;
  const now = Date.now();
  for (const [sessionId, entry] of registry) {
    if (!registryEntryAlive(entry, now)) registry.delete(sessionId);
  }
  const file = path.join(runtime.stateDir, STATE_REGISTRY_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  const body = { version: REGISTRY_FILE_VERSION, savedAt: new Date(now).toISOString(), sessions: Object.fromEntries([...registry].map(([id, entry]) => [id, toPersistedEntry(entry)])) };
  try {
    fs.writeFileSync(tmp, JSON.stringify(body), { encoding: "utf8", mode: 384 });
    fs.renameSync(tmp, file);
  } catch (err) {
    receiverLog("registry-error", `cannot persist ${STATE_REGISTRY_FILE}: ${err && err.message ? err.message : String(err)}`);
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
    }
  }
}
function scheduleRegistryPersist() {
  if (registryPersistTimer) return;
  registryPersistTimer = setTimeout(() => {
    registryPersistTimer = null;
    flushRegistry();
  }, REGISTRY_PERSIST_DEBOUNCE_MS);
  if (typeof registryPersistTimer.unref === "function") registryPersistTimer.unref();
}
function isPathInside(child, parent) {
  const rel = path.relative(parent, child);
  if (rel === "") return true;
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}
function realpathOrNull(value) {
  try {
    return fs.realpathSync(value);
  } catch {
    return null;
  }
}
function isAllowedUploader(uploader, gitRoot, ownerHome) {
  if (typeof uploader !== "string" || !uploader || !path.isAbsolute(uploader)) return false;
  if (path.basename(uploader) !== SHARED_UPLOADER_NAME) return false;
  const real = realpathOrNull(uploader);
  if (!real || path.basename(real) !== SHARED_UPLOADER_NAME) return false;
  try {
    if (!fs.statSync(real).isFile()) return false;
  } catch {
    return false;
  }
  const roots = [realpathOrNull(gitRoot)];
  if (ownerHome) roots.push(realpathOrNull(path.join(ownerHome, ...PLUGINS_DIR_SEGMENTS)));
  const fold = (value) => process.platform === "win32" ? value.toLowerCase() : value;
  return roots.some((root) => !!root && isPathInside(fold(real), fold(root)));
}
function normalizeSignals(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    logs: source.logs !== false,
    metrics: source.metrics !== false,
    spans: source.spans === true
  };
}
function normalizeRealtime(value, gitRoot, options = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const sentKeyPath = isValidKeyPath(value.keyPath);
  const keySource = sentKeyPath && !(options.persisted && value.keySource === "register") ? "keyPath" : "register";
  return {
    enabled: value.enabled !== false,
    serverUrl: typeof value.serverUrl === "string" ? value.serverUrl.trim().replace(/\/+$/, "") : "",
    apiKey: keySource === "register" && typeof value.apiKey === "string" ? value.apiKey.trim() : "",
    intervalMs: clampRealtimeInterval(value.intervalMs),
    keyPath: sentKeyPath ? value.keyPath.trim() : deriveKeyPath(gitRoot),
    keySource
  };
}
function toPersistedEntry(entry) {
  const realtime = entry && entry.realtime && typeof entry.realtime === "object" ? normalizeRealtime(entry.realtime, entry.gitRoot, { persisted: true }) : null;
  return Object.assign({}, entry, {
    realtime: realtime ? {
      enabled: realtime.enabled,
      serverUrl: realtime.serverUrl,
      apiKey: "",
      intervalMs: realtime.intervalMs,
      keyPath: realtime.keyPath,
      keySource: realtime.keySource
    } : null
  });
}
function validateRegisterPayload(payload, ownerHome) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { ok: false, reason: "body invalid" };
  const field = (name) => payload[name];
  const missing = (value) => value === void 0 || value === null || value === "";
  if (missing(field("sessionId"))) return { ok: false, reason: "sessionId missing" };
  if (!isValidSessionId(field("sessionId"))) return { ok: false, reason: "sessionId invalid" };
  for (const name of ["gitRoot", "otelDir"]) {
    const value = field(name);
    if (missing(value)) return { ok: false, reason: `${name} missing` };
    if (typeof value !== "string" || !value.trim() || !path.isAbsolute(value.trim())) return { ok: false, reason: `${name} invalid` };
  }
  if (missing(field("hookVersion"))) return { ok: false, reason: "hookVersion missing" };
  if (typeof field("hookVersion") !== "string" || !field("hookVersion").trim()) return { ok: false, reason: "hookVersion invalid" };
  const gitRoot = field("gitRoot").trim();
  let uploader = null;
  if (!missing(field("uploader"))) {
    if (!isAllowedUploader(field("uploader"), gitRoot, ownerHome)) return { ok: false, reason: "uploader-not-allowed" };
    uploader = field("uploader");
  }
  const sentKey = typeof field("repoKey") === "string" ? field("repoKey").toLowerCase() : "";
  return {
    ok: true,
    value: {
      sessionId: field("sessionId"),
      gitRoot,
      otelDir: field("otelDir").trim(),
      hookVersion: field("hookVersion").trim(),
      contract: Number.isInteger(field("contract")) ? field("contract") : REGISTER_CONTRACT,
      repoKey: REPO_KEY_RE.test(sentKey) ? sentKey : repoKey(gitRoot),
      signals: normalizeSignals(field("signals")),
      uploader,
      realtime: normalizeRealtime(field("realtime"), gitRoot)
    }
  };
}
function upsertRegistryEntry(value, now) {
  const previous = registry.get(value.sessionId) || null;
  const iso = new Date(now).toISOString();
  const entry = Object.assign({}, value, {
    registeredAt: iso,
    lastSeenAt: iso,
    received: previous && previous.received && typeof previous.received === "object" ? {
      logs: Number(previous.received.logs) || 0,
      metrics: Number(previous.received.metrics) || 0,
      spans: Number(previous.received.spans) || 0
    } : { logs: 0, metrics: 0, spans: 0 },
    firstRecordAt: previous && typeof previous.firstRecordAt === "string" ? previous.firstRecordAt : null
  });
  registry.set(value.sessionId, entry);
  const rebound = !!previous && previous.repoKey !== value.repoKey;
  return { entry, rebound, previousRepoKey: previous ? previous.repoKey : null };
}
var PENDING_NO_SESSION_KEY = "__none__";
var STATE_REPOS_FILE = "repos.json";
var shared = {
  // OTLP requests ingested.
  ingests: 0,
  // Records dropped because their repo does not take that signal (DD-18 `dropped-signal`).
  droppedSignal: 0
};
function targetFromEntry(entry) {
  return {
    via: "registry",
    otelDir: entry.otelDir,
    gitRoot: entry.gitRoot,
    hookVersion: typeof entry.hookVersion === "string" && entry.hookVersion ? entry.hookVersion : null,
    repoKey: entry.repoKey,
    uploader: typeof entry.uploader === "string" && entry.uploader ? entry.uploader : null,
    realtime: entry.realtime && typeof entry.realtime === "object" ? entry.realtime : null
  };
}
function targetFromRepo(repo) {
  return {
    via: "tag",
    otelDir: repo.otelDir,
    gitRoot: repo.gitRoot,
    hookVersion: repo.hookVersion,
    repoKey: repo.repoKey,
    uploader: null,
    realtime: null
  };
}
function findRepoByKey(repos, key) {
  if (typeof key !== "string" || !key) return null;
  const wanted = key.toLowerCase();
  return (Array.isArray(repos) ? repos : []).find((repo) => repo.repoKey === wanted) || null;
}
function routeRecord(ctx) {
  const sessionId = ctx && isValidSessionId(ctx.sessionId) ? ctx.sessionId : null;
  if (!sessionId) return { action: "pending", key: PENDING_NO_SESSION_KEY };
  const signal = ctx.signal;
  const entry = ctx.entry && typeof ctx.entry === "object" ? ctx.entry : null;
  if (entry) {
    const target = targetFromEntry(entry);
    if (!entry.signals || entry.signals[signal] !== true) return { action: "drop", reason: "dropped-signal", target };
    return { action: "route", via: "registry", target };
  }
  const repo = findRepoByKey(ctx.repos, ctx.repoAttr);
  if (repo) {
    const target = targetFromRepo(repo);
    const allowed = signal === "logs" || signal === "metrics" || signal === "spans" && repo.traces === true;
    if (!allowed) return { action: "drop", reason: "dropped-signal", target };
    return { action: "route", via: "tag", target };
  }
  return { action: "pending", key: sessionId };
}
function parseReposFile(parsed) {
  const list = parsed && typeof parsed === "object" && Array.isArray(parsed.repos) ? parsed.repos : [];
  const repos = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const key = typeof item.repoKey === "string" ? item.repoKey.toLowerCase() : "";
    if (!REPO_KEY_RE.test(key)) continue;
    if (typeof item.gitRoot !== "string" || !path.isAbsolute(item.gitRoot)) continue;
    if (typeof item.otelDir !== "string" || !path.isAbsolute(item.otelDir)) continue;
    repos.push({
      repoKey: key,
      gitRoot: item.gitRoot,
      otelDir: item.otelDir,
      uploader: typeof item.uploader === "string" && item.uploader ? item.uploader : null,
      traces: item.traces === true,
      hookVersion: typeof item.hookVersion === "string" && item.hookVersion ? item.hookVersion : null
    });
  }
  return repos;
}
var reposCache = { signature: null, repos: [] };
function readReposCached() {
  if (!runtime.stateDir) return [];
  const file = path.join(runtime.stateDir, STATE_REPOS_FILE);
  const signature = configSignature([file]);
  if (reposCache.signature === signature) return reposCache.repos;
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    parsed = null;
  }
  reposCache = { signature, repos: parseReposFile(parsed) };
  return reposCache.repos;
}
function liveRegistryEntry(sessionId, now) {
  if (!sessionId) return null;
  const entry = registry.get(sessionId);
  if (!entry) return null;
  if (registryEntryAlive(entry, now)) return entry;
  registry.delete(sessionId);
  return null;
}
var pendingSpool = {
  /** @type {PendingRecord[]} oldest first */
  records: [],
  // Records dropped since start: past `PENDING_TTL_MS`, or the oldest on a full spool.
  expired: 0,
  overflow: 0
};
function prunePendingSpool(now) {
  let n = 0;
  while (pendingSpool.records.length && now - pendingSpool.records[0].at >= PENDING_TTL_MS) {
    pendingSpool.records.shift();
    n++;
  }
  if (n > 0) {
    pendingSpool.expired += n;
    receiverLog("pending-expire", `records=${n} expiredTotal=${pendingSpool.expired} pending=${pendingSpool.records.length}`);
  }
}
function addPending(items, now) {
  prunePendingSpool(now);
  let dropped = 0;
  for (const item of items) {
    if (pendingSpool.records.length >= PENDING_MAX_RECORDS) {
      pendingSpool.records.shift();
      dropped++;
    }
    pendingSpool.records.push(item);
  }
  if (dropped > 0) {
    pendingSpool.overflow += dropped;
    receiverLog("pending-overflow", `dropped=${dropped} overflowTotal=${pendingSpool.overflow} cap=${PENDING_MAX_RECORDS}`);
  }
}
function takePending(sessionId, now) {
  prunePendingSpool(now);
  const taken = [];
  const kept = [];
  for (const item of pendingSpool.records) {
    if (item.key === sessionId) taken.push(item);
    else kept.push(item);
  }
  if (taken.length) pendingSpool.records = kept;
  return taken;
}
function pendingCount(sessionId) {
  let n = 0;
  for (const item of pendingSpool.records) if (item.key === sessionId) n++;
  return n;
}
var dirGoneRepos = /* @__PURE__ */ new Set();
function retireRepo(key, key16, droppedLines) {
  sweepRepos.delete(key);
  retireRealtimeChannel(key);
  if (dirGoneRepos.has(key)) return;
  dirGoneRepos.add(key);
  receiverLog(
    "dir-gone",
    `repo=${key16} otel directory no longer exists — records for this repo are dropped${droppedLines ? ` (${droppedLines} line(s) now)` : ""}; other repos are unaffected`
  );
}
var firstRecordLogged = /* @__PURE__ */ new Set();
var FIRST_RECORD_LOGGED_MAX = 5e3;
function logToken(value) {
  if (typeof value !== "string" || value.trim() === "") return "-";
  return value.trim().replace(/\s+/g, "_").slice(0, 64);
}
function logFirstRecord(target, sessionId, signal, serialised) {
  const key = `${sessionId}
${signal}`;
  if (firstRecordLogged.has(key)) return;
  if (firstRecordLogged.size >= FIRST_RECORD_LOGGED_MAX) firstRecordLogged.clear();
  firstRecordLogged.add(key);
  let line;
  try {
    line = typeof serialised === "string" ? JSON.parse(serialised) : void 0;
  } catch {
    line = void 0;
  }
  const resource = line && line.resource && typeof line.resource === "object" ? line.resource : {};
  const scope = line && line.scope && typeof line.scope === "object" ? line.scope : {};
  receiverLogMirrored(
    target.otelDir,
    "first-record",
    `repo=${target.repoKey} session=${logToken(sessionId)} signal=${signal} service=${logToken(resource["service.name"])} serviceVersion=${logToken(resource["service.version"])} scope=${logToken(scope.name)}@${logToken(scope.version)}`
  );
}
function dispatchRecords(items, wireBytes, now) {
  const repos = readReposCached();
  const receiverVersion = getReceiverVersion();
  const slices = /* @__PURE__ */ new Map();
  const pending = [];
  const touchedEntries = /* @__PURE__ */ new Set();
  for (const item of items) {
    const entry = liveRegistryEntry(item.sessionId, now);
    const decision = routeRecord({ sessionId: item.sessionId, signal: item.signal, repoAttr: item.repoAttr, entry, repos });
    if (decision.action === "pending") {
      pending.push({ key: decision.key, sessionId: item.sessionId, repoAttr: item.repoAttr, signal: item.signal, line: item.line, at: now });
      continue;
    }
    const sliceKey = `${normalizeGitRoot(decision.target.gitRoot)}
${item.signal}`;
    let slice = slices.get(sliceKey);
    if (!slice) {
      slice = { target: decision.target, signal: item.signal, groups: /* @__PURE__ */ new Map(), records: 0, dropped: 0 };
      slices.set(sliceKey, slice);
    }
    if (entry) {
      entry.lastSeenAt = new Date(now).toISOString();
      touchedEntries.add(entry);
    }
    if (decision.action === "drop") {
      slice.dropped++;
      shared.droppedSignal++;
      continue;
    }
    if (decision.via === "registry") slice.target = decision.target;
    pushLine(slice.groups, item.sessionId, withHookVersion(item.line, decision.target.hookVersion, receiverVersion));
    slice.records++;
  }
  const iso = new Date(now).toISOString();
  for (const slice of slices.values()) {
    const target = slice.target;
    const key = normalizeGitRoot(target.gitRoot);
    const written = slice.groups.size ? writeGroups(slice.groups, target) : { sessions: 0, failed: 0, written: [], dirGone: false };
    if (written.dirGone) {
      retireRepo(key, target.repoKey, slice.records);
    } else if (written.written.length) {
      dirGoneRepos.delete(key);
      noteRepoWrite(target, now);
      for (const sessionId of written.written) {
        const lines = slice.groups.get(sessionId) || [];
        const entry = registry.get(sessionId);
        logFirstRecord(target, sessionId, slice.signal, lines[0]);
        if (entry && normalizeGitRoot(entry.gitRoot) === key) {
          if (!entry.received || typeof entry.received !== "object") entry.received = { logs: 0, metrics: 0, spans: 0 };
          entry.received[slice.signal] = (Number(entry.received[slice.signal]) || 0) + lines.length;
          if (!entry.firstRecordAt) entry.firstRecordAt = iso;
          touchedEntries.add(entry);
        }
        if (target.via === "registry" && RT_SIGNALS.includes(slice.signal)) {
          try {
            setSharedRealtimeTarget(target);
            enqueueRealtime(sharedRealtimeChannel(target), sessionId, lines);
          } catch (err) {
            receiverLog("rt-error", `repo=${target.repoKey} enqueue failed for session ${sessionId}: ${err && err.message ? err.message : String(err)}`);
          }
        }
      }
    }
    receiverLogMirrored(
      written.dirGone ? "" : target.otelDir,
      "ingest",
      `repo=${target.repoKey} receiverVersion=${receiverVersion || "unknown"} signal=${slice.signal} bytes=${wireBytes} sessions=${written.sessions} records=${slice.records} dropped=${slice.dropped} writeErrors=${written.failed}`
    );
  }
  if (touchedEntries.size) scheduleRegistryPersist();
  if (pending.length) addPending(pending, now);
  return { pending };
}
function ingestShared(signal, payload, wireBytes) {
  const now = Date.now();
  shared.ingests++;
  const collected = collectSignal(signal, payload, new Date(now).toISOString());
  const { pending } = dispatchRecords(collected.records, wireBytes, now);
  if (pending.length || collected.invalid || collected.records.length === 0) {
    const sessions = new Set(pending.map((item) => item.key)).size;
    receiverLog(
      "ingest",
      `repo=pending receiverVersion=${getReceiverVersion() || "unknown"} signal=${signal} bytes=${wireBytes} sessions=${sessions} records=${pending.length} dropped=${collected.invalid} writeErrors=0`
    );
  }
}
function reroutePending(sessionId) {
  const now = Date.now();
  const taken = takePending(sessionId, now);
  if (!taken.length) return;
  const { pending } = dispatchRecords(taken, 0, now);
  receiverLog("pending-reroute", `session=${sessionId} records=${taken.length} routed=${taken.length - pending.length}`);
}
var STATE_FORWARD_FILE = "forward.json";
var FORWARD_SIGNALS = ["logs", "metrics", "spans"];
var FORWARD_DROPPED_HEADERS = ["host", "connection", "content-length", "transfer-encoding"];
var FORWARD_ARTISYN_HEADER_PREFIX = "x-artisyn-";
var FORWARD_REQUEST_TIMEOUT_MS = 1e4;
var LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "[::1]", "::1"];
function forwardHeaders(incoming) {
  const out = {};
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return out;
  for (const [rawName, value] of Object.entries(incoming)) {
    const name = String(rawName).toLowerCase();
    if (FORWARD_DROPPED_HEADERS.includes(name) || name.startsWith(FORWARD_ARTISYN_HEADER_PREFIX)) continue;
    if (typeof value === "string") out[name] = value;
    else if (Array.isArray(value) && value.every((item) => typeof item === "string")) out[name] = value.slice();
  }
  return out;
}
function toEpochMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
function forwardHealth(stats, now) {
  if (!stats || typeof stats !== "object" || stats.enabled !== true) return "off";
  const nowMs = toEpochMs(now);
  if (nowMs === null) return "ok";
  for (const at of [toEpochMs(stats.lastDropAt), toEpochMs(stats.lastRetryAt)]) {
    if (at !== null && nowMs - at < FORWARD_DEGRADED_WINDOW_MS) return "degraded";
  }
  return "ok";
}
function isSelfUrl(url, ownPort) {
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  return LOOPBACK_HOSTS.includes(url.hostname.toLowerCase()) && port === ownPort;
}
function parseForwardConfig(parsed, ownPort) {
  const config = { mode: "none", signals: {} };
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return config;
  if (typeof parsed.mode === "string") config.mode = parsed.mode;
  if (config.mode !== "proxy") return config;
  const signals = parsed.signals && typeof parsed.signals === "object" && !Array.isArray(parsed.signals) ? parsed.signals : {};
  for (const signal of FORWARD_SIGNALS) {
    const entry = signals[signal];
    if (!entry || typeof entry !== "object" || typeof entry.endpoint !== "string") continue;
    let url;
    try {
      url = new URL(entry.endpoint.trim());
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (isSelfUrl(url, ownPort)) continue;
    config.signals[signal] = { url, protocol: typeof entry.protocol === "string" ? entry.protocol : null };
  }
  return config;
}
var forwarder = {
  /** @type {ReturnType<typeof parseForwardConfig>} */
  config: { mode: "none", signals: {} },
  signature: null,
  /** @type {Map<string, ForwardQueue>} */
  queues: /* @__PURE__ */ new Map(),
  /** @type {number|null} */
  lastDropAt: null,
  /** @type {number|null} */
  lastRetryAt: null
};
function refreshForwardConfig() {
  if (!runtime.shared || !runtime.stateDir) return;
  const file = path.join(runtime.stateDir, STATE_FORWARD_FILE);
  const signature = configSignature([file]);
  if (forwarder.signature === signature) return;
  forwarder.signature = signature;
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    parsed = null;
  }
  forwarder.config = parseForwardConfig(parsed, runtime.port);
  const enabled = Object.keys(forwarder.config.signals);
  for (const [signal, queue] of forwarder.queues) {
    if (enabled.includes(signal)) continue;
    if (queue.timer) clearTimeout(queue.timer);
    queue.timer = null;
    if (queue.items.length) receiverLog("forward-off", `signal=${signal} discarded=${queue.items.length} — no longer forwarded`);
    queue.items = [];
    queue.bytes = 0;
  }
  receiverLog("forward-config", `mode=${forwarder.config.mode} signals=${enabled.length ? enabled.join(",") : "none"}`);
}
function forwardQueue(signal) {
  let queue = forwarder.queues.get(signal);
  if (!queue) {
    queue = { items: [], bytes: 0, sending: false, timer: null, sent: 0, dropped: 0, retries: 0 };
    forwarder.queues.set(signal, queue);
  }
  return queue;
}
function noteForwardDrop(queue) {
  queue.dropped++;
  forwarder.lastDropAt = Date.now();
}
function enqueueForward(signal, body, incomingHeaders) {
  if (!forwarder.config.signals[signal]) return;
  const queue = forwardQueue(signal);
  if (body.length > FORWARD_QUEUE_MAX_BYTES) {
    noteForwardDrop(queue);
    receiverLog("forward", `signal=${signal} status=too-large queued=${queue.items.length} dropped=${queue.dropped}`);
    return;
  }
  let evicted = 0;
  while (queue.items.length && (queue.items.length >= FORWARD_QUEUE_MAX_REQUESTS || queue.bytes + body.length > FORWARD_QUEUE_MAX_BYTES)) {
    const old = queue.items.shift();
    queue.bytes -= old.body.length;
    evicted++;
  }
  if (evicted) {
    for (let i = 0; i < evicted; i++) noteForwardDrop(queue);
    receiverLog("forward", `signal=${signal} status=overflow queued=${queue.items.length} dropped=${queue.dropped}`);
  }
  queue.items.push({ body, headers: forwardHeaders(incomingHeaders), attempts: 0 });
  queue.bytes += body.length;
  pumpForward(signal);
}
function resolveForwardBackoffMinMs(raw) {
  if (typeof raw !== "string" || !raw.trim()) return FORWARD_BACKOFF_MIN_MS;
  const num = Number(raw.trim());
  if (!Number.isInteger(num) || num < FORWARD_BACKOFF_ENV_FLOOR_MS || num > FORWARD_BACKOFF_MAX_MS) {
    return FORWARD_BACKOFF_MIN_MS;
  }
  return num;
}
var FORWARD_BACKOFF_EFFECTIVE_MIN_MS = resolveForwardBackoffMinMs(process.env[FORWARD_BACKOFF_MIN_ENV]);
function forwardBackoffMs(attempts, minMs = FORWARD_BACKOFF_EFFECTIVE_MIN_MS) {
  const n = Math.max(0, Math.min(attempts - 1, 30));
  return Math.min(minMs * 2 ** n, FORWARD_BACKOFF_MAX_MS);
}
function pumpForward(signal) {
  const queue = forwarder.queues.get(signal);
  if (!queue || queue.sending || queue.timer || !queue.items.length) return;
  const target = forwarder.config.signals[signal];
  if (!target) return;
  const item = queue.items[0];
  queue.sending = true;
  sendForward(target.url, item, (status) => {
    queue.sending = false;
    if (queue.items[0] !== item) {
      pumpForward(signal);
      return;
    }
    const ok = typeof status === "number" && status >= 200 && status < 300;
    const retryable = typeof status !== "number" || status === 429 || status >= 500;
    if (ok) {
      queue.items.shift();
      queue.bytes -= item.body.length;
      queue.sent++;
    } else if (retryable && item.attempts + 1 < FORWARD_MAX_ATTEMPTS) {
      item.attempts++;
      queue.retries++;
      forwarder.lastRetryAt = Date.now();
      queue.timer = setTimeout(() => {
        queue.timer = null;
        pumpForward(signal);
      }, forwardBackoffMs(item.attempts));
      queue.timer.unref();
    } else {
      queue.items.shift();
      queue.bytes -= item.body.length;
      noteForwardDrop(queue);
    }
    receiverLog("forward", `signal=${signal} status=${status} queued=${queue.items.length} dropped=${queue.dropped}`);
    if (!queue.timer) pumpForward(signal);
  });
}
function sendForward(url, item, done) {
  let settled = false;
  const finish = (status) => {
    if (settled) return;
    settled = true;
    done(status);
  };
  try {
    const transport = url.protocol === "https:" ? https : http;
    const req = transport.request(url, {
      method: "POST",
      headers: { ...item.headers, "content-length": String(item.body.length) },
      timeout: FORWARD_REQUEST_TIMEOUT_MS,
      // HTTP(S)_PROXY / NO_PROXY (hook 5.1.0+), as Claude Code's own OTEL exporter would use.
      agent: proxyAgentFor(url)
    }, (res) => {
      res.resume();
      res.on("end", () => finish(res.statusCode || 0));
      res.on("error", () => finish(res.statusCode || 0));
    });
    req.on("timeout", () => {
      req.destroy();
      finish("timeout");
    });
    req.on("error", () => finish("error"));
    req.end(item.body);
  } catch {
    finish("error");
  }
}
function logForwardSummary() {
  for (const [signal, queue] of forwarder.queues) {
    receiverLog(
      "forward-summary",
      `signal=${signal} sent=${queue.sent} retries=${queue.retries} dropped=${queue.dropped} queued=${queue.items.length}`
    );
  }
}
function forwardStatus() {
  return forwardHealth({
    enabled: Object.keys(forwarder.config.signals).length > 0,
    lastDropAt: forwarder.lastDropAt,
    lastRetryAt: forwarder.lastRetryAt
  }, Date.now());
}
function handleSessionStatus(payload, res) {
  const sessionId = payload && typeof payload === "object" && !Array.isArray(payload) ? payload.sessionId : void 0;
  if (sessionId === void 0 || sessionId === null || sessionId === "") {
    sendJson(res, 400, { error: "bad-request", reason: "sessionId missing" });
    return;
  }
  if (!isValidSessionId(sessionId)) {
    sendJson(res, 400, { error: "bad-request", reason: "sessionId invalid" });
    return;
  }
  const now = Date.now();
  prunePendingSpool(now);
  const entry = liveRegistryEntry(sessionId, now);
  const received = entry && entry.received && typeof entry.received === "object" ? entry.received : {};
  sendJson(res, 200, {
    receiverVersion: getReceiverVersion(),
    registered: !!entry,
    received: {
      logs: Number(received.logs) || 0,
      metrics: Number(received.metrics) || 0,
      spans: Number(received.spans) || 0
    },
    firstRecordAt: entry && typeof entry.firstRecordAt === "string" ? entry.firstRecordAt : null,
    pending: pendingCount(sessionId),
    forward: forwardStatus()
  });
}
function sendJson(res, status, body, extraHeaders) {
  try {
    if (res.headersSent) {
      res.end();
      return;
    }
    const payload = JSON.stringify(body === void 0 ? {} : body);
    res.writeHead(status, Object.assign({
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload)
    }, extraHeaders || {}));
    res.end(payload);
  } catch {
    try {
      res.destroy();
    } catch {
    }
  }
}
function discardBody(req) {
  try {
    req.resume();
  } catch {
  }
}
function requestPath(req) {
  const url = typeof req.url === "string" ? req.url : "";
  const cut = url.indexOf("?");
  const bare = cut === -1 ? url : url.slice(0, cut);
  return bare.length > 1 ? bare.replace(/\/+$/, "") : bare;
}
function mediaType(req) {
  return String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
}
function readBody(req, res, onBody) {
  const chunks = [];
  let total = 0;
  let rejected = false;
  req.on("data", (chunk) => {
    if (rejected) return;
    total += chunk.length;
    if (total > runtime.maxBodyBytes) {
      rejected = true;
      receiverLog("too-large", `${requestPath(req)} body exceeded maxBodyBytes=${runtime.maxBodyBytes} — rejected, nothing written`);
      sendJson(res, 413, { ok: false, error: "payload-too-large" }, { Connection: "close" });
      res.on("finish", () => {
        try {
          req.destroy();
        } catch {
        }
      });
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => {
    if (rejected) return;
    onBody(Buffer.concat(chunks, total));
  });
}
function decodeBody(body, encoding) {
  if (encoding === "gzip") return zlib.gunzipSync(body);
  if (encoding === "deflate") return zlib.inflateSync(body);
  return body;
}
function handleOtlp(route, payload, wireBytes, res, raw) {
  const signal = signalForRoute(route);
  if (runtime.shared) {
    if (raw) {
      try {
        enqueueForward(signal, raw.body, raw.headers);
      } catch (err) {
        receiverLog("forward-error", `enqueue failed: ${err && err.message ? err.message : String(err)}`);
      }
    }
    ingestShared(signal, payload, wireBytes);
    sendJson(res, 200, { partialSuccess: {} });
    return;
  }
  const receivedAt = (/* @__PURE__ */ new Date()).toISOString();
  const hookVersion = getReceiverVersion();
  let walked;
  if (signal === "metrics") walked = walkMetrics(payload, receivedAt, hookVersion);
  else if (signal === "spans") walked = walkSpans(payload, receivedAt, hookVersion);
  else walked = walkLogs(payload, receivedAt, hookVersion);
  const written = writeGroups(walked.groups, {
    otelDir: runtime.otelDir,
    gitRoot: runtime.owner ? runtime.owner.gitRoot : "",
    hookVersion
  });
  if (RT_SIGNALS.includes(signal)) {
    const channel = legacyRealtimeChannel();
    for (const sessionId of written.written) {
      try {
        enqueueRealtime(channel, sessionId, walked.groups.get(sessionId) || []);
      } catch (err) {
        receiverLog("rt-error", `enqueue failed for session ${sessionId}: ${err && err.message ? err.message : String(err)}`);
      }
    }
  }
  receiverLog(
    "ingest",
    `signal=${signal} bytes=${wireBytes} sessions=${written.sessions} records=${walked.kept} dropped=${walked.dropped} writeErrors=${written.failed}`
  );
  sendJson(res, 200, { partialSuccess: {} });
}
function signalForRoute(route) {
  if (route === OTLP_METRICS_PATH) return "metrics";
  if (route === OTLP_TRACES_PATH) return "spans";
  return "logs";
}
function handleRegister(payload, res) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    sendJson(res, 400, { ok: false, error: "invalid-body" });
    return;
  }
  const gitRoot = typeof payload.gitRoot === "string" ? payload.gitRoot.trim() : "";
  if (!gitRoot) {
    sendJson(res, 400, { ok: false, error: "missing-git-root" });
    return;
  }
  const sessionId = payload.sessionId;
  if (sessionId !== void 0 && sessionId !== null && !isValidSessionId(sessionId)) {
    sendJson(res, 400, { ok: false, error: "invalid-session-id" });
    return;
  }
  if (normalizeGitRoot(gitRoot) !== normalizeGitRoot(runtime.owner.gitRoot)) {
    receiverLog(
      "owner-mismatch",
      `register from foreign gitRoot=${gitRoot} rejected — this receiver on port ${runtime.port} belongs to ${runtime.owner.gitRoot} (${runtime.owner.repo})`
    );
    sendJson(res, 409, { ok: false, error: "owner-mismatch", ownerRepo: runtime.owner.repo });
    return;
  }
  sendJson(res, 200, {
    ok: true,
    receiverVersion: getReceiverVersion(),
    port: runtime.port
  });
}
function handleShutdown(payload, res) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    sendJson(res, 400, { ok: false, error: "invalid-body" });
    return;
  }
  const gitRoot = typeof payload.gitRoot === "string" ? payload.gitRoot.trim() : "";
  if (!gitRoot) {
    sendJson(res, 400, { ok: false, error: "missing-git-root" });
    return;
  }
  const sessionId = payload.sessionId;
  if (sessionId !== void 0 && sessionId !== null && !isValidSessionId(sessionId)) {
    sendJson(res, 400, { ok: false, error: "invalid-session-id" });
    return;
  }
  if (normalizeGitRoot(gitRoot) !== normalizeGitRoot(runtime.owner.gitRoot)) {
    receiverLog(
      "owner-mismatch",
      `shutdown from foreign gitRoot=${gitRoot} rejected — this receiver on port ${runtime.port} belongs to ${runtime.owner.gitRoot} (${runtime.owner.repo})`
    );
    sendJson(res, 409, { ok: false, error: "owner-mismatch", ownerRepo: runtime.owner.repo });
    return;
  }
  sendJson(res, 200, { ok: true });
  res.on("finish", () => {
    process.exit(0);
  });
}
function handleHello(payload, res) {
  const clientNonce = payload && typeof payload === "object" && typeof payload.clientNonce === "string" ? payload.clientNonce.toLowerCase() : "";
  const sentOwner = payload && typeof payload === "object" && typeof payload.ownerHash === "string" ? payload.ownerHash.toLowerCase() : "";
  if (!CLIENT_NONCE_RE.test(clientNonce) || !SHA256_HEX_RE.test(sentOwner)) {
    sendJson(res, 400, { error: "bad-request", reason: !CLIENT_NONCE_RE.test(clientNonce) ? "clientNonce invalid" : "ownerHash invalid" });
    return;
  }
  if (sentOwner !== runtime.ownerHash) {
    receiverLog("owner-mismatch", `hello from ownerHash=${sentOwner.slice(0, 12)} rejected`);
    sendJson(res, 409, { error: "owner-mismatch" });
    return;
  }
  refreshForwardConfig();
  const serverNonce = nonces.issue(Date.now());
  sendJson(res, 200, {
    serverNonce,
    proof: computeHelloProof(runtime.token, clientNonce, serverNonce),
    receiverVersion: getReceiverVersion(),
    contract: REGISTER_CONTRACT,
    capabilities: CAPABILITIES
  });
}
function ensureRegisteredOtelDir(entry) {
  const rel = path.relative(entry.gitRoot, entry.otelDir);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return;
  try {
    if (!fs.existsSync(entry.gitRoot)) return;
    fs.mkdirSync(entry.otelDir, { recursive: true });
    dirGoneRepos.delete(normalizeGitRoot(entry.gitRoot));
  } catch (err) {
    receiverLog("error", `cannot create the otel directory of repo ${entry.repoKey}: ${err && err.message ? err.message : String(err)}`);
  }
}
function handleSharedRegister(payload, res) {
  const checked = validateRegisterPayload(payload, runtime.ownerHome);
  if (!checked.ok) {
    receiverLog("register-reject", `reason=${checked.reason}`);
    sendJson(res, 400, { error: "bad-request", reason: checked.reason });
    return;
  }
  const { entry, rebound, previousRepoKey } = upsertRegistryEntry(checked.value, Date.now());
  ensureRegisteredOtelDir(entry);
  if (rebound) receiverLog("register-rebind", `session=${entry.sessionId} from=${previousRepoKey} to=${entry.repoKey}`);
  else receiverLog("register", `session=${entry.sessionId} repo=${entry.repoKey} hookVersion=${entry.hookVersion} sessions=${registry.size}`);
  setSharedRealtimeTarget(targetFromEntry(entry));
  try {
    reroutePending(entry.sessionId);
  } catch (err) {
    receiverLog("error", `pending re-route failed for session ${entry.sessionId}: ${err && err.message ? err.message : String(err)}`);
  }
  scheduleRegistryPersist();
  sendJson(res, 200, {
    ok: true,
    receiverVersion: getReceiverVersion(),
    contract: REGISTER_CONTRACT,
    capabilities: CAPABILITIES,
    rebound
  });
}
function handleSharedShutdown(res) {
  receiverLog("shutdown", `authenticated shutdown request — sessions=${registry.size}`);
  flushRegistry();
  sendJson(res, 200, { ok: true });
  res.on("finish", () => {
    process.exit(0);
  });
}
function handleRequest(req, res) {
  const route = requestPath(req);
  if (!(runtime.shared ? SHARED_KNOWN_PATHS : KNOWN_PATHS).includes(route)) {
    discardBody(req);
    sendJson(res, 404, { ok: false, error: "not-found" });
    return;
  }
  if (req.method !== "POST") {
    discardBody(req);
    sendJson(res, 405, { ok: false, error: "method-not-allowed" });
    return;
  }
  if (req.headers.origin || req.headers.referer) {
    discardBody(req);
    receiverLog("rejected-origin", `${route} carried an Origin/Referer header — refused, nothing written`);
    sendJson(res, 403, { ok: false, error: "forbidden" });
    return;
  }
  if (mediaType(req) !== "application/json") {
    discardBody(req);
    sendJson(res, 415, { ok: false, error: "unsupported-media-type" });
    return;
  }
  const encoding = String(req.headers["content-encoding"] || "").trim().toLowerCase();
  if (encoding && encoding !== "identity" && !SUPPORTED_ENCODINGS.includes(encoding)) {
    discardBody(req);
    sendJson(res, 415, { ok: false, error: "unsupported-content-encoding" });
    return;
  }
  readBody(req, res, (body) => {
    try {
      const needsAuth = runtime.shared && (route === REGISTER_PATH || route === SHUTDOWN_PATH || route === SESSION_STATUS_PATH);
      if (needsAuth && !requireAuth(req, body)) {
        sendJson(res, 401, { error: "unauthorized" });
        return;
      }
      let payload;
      try {
        payload = JSON.parse(decodeBody(body, encoding).toString("utf8"));
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid-json" });
        return;
      }
      if (runtime.shared && route === HELLO_PATH) handleHello(payload, res);
      else if (runtime.shared && route === REGISTER_PATH) handleSharedRegister(payload, res);
      else if (runtime.shared && route === SHUTDOWN_PATH) handleSharedShutdown(res);
      else if (runtime.shared && route === SESSION_STATUS_PATH) handleSessionStatus(payload, res);
      else if (route === REGISTER_PATH) handleRegister(payload, res);
      else if (route === SHUTDOWN_PATH) handleShutdown(payload, res);
      else handleOtlp(route, payload, body.length, res, { body, headers: req.headers });
    } catch (err) {
      receiverLog("error", `request handler failed on ${route}: ${err && err.message ? err.message : String(err)}`);
      sendJson(res, 500, { ok: false, error: "internal-error" });
    }
  });
}
function main() {
  try {
    process.chdir(os.tmpdir());
  } catch (err) {
    receiverLog("chdir-failed", `cannot chdir to ${os.tmpdir()}: ${err && err.message ? err.message : String(err)}`);
  }
  const args = parseArgs(process.argv.slice(2), process.env);
  if (args.conflict) {
    try {
      process.stderr.write("otel-receiver: --shared cannot be combined with --owner or --dir\n");
    } catch {
    }
    process.exit(EXIT_USAGE);
  }
  if (args.shared) {
    startShared(args);
    return;
  }
  if (!args.dir) {
    exitStartupFailure("missing required --dir / ARTISYN_OTEL_DIR — refusing to start without a project otel directory");
  }
  try {
    fs.mkdirSync(args.dir, { recursive: true });
  } catch (err) {
    exitStartupFailure(`cannot create otel directory ${args.dir}: ${err.message}`);
  }
  runtime.otelDir = args.dir;
  runtime.logFilePath = path.join(args.dir, "receiver.log");
  runtime.port = args.port;
  runtime.idleTimeoutMs = args.idleTimeoutMs;
  runtime.maxBodyBytes = args.maxBodyBytes;
  if (!args.owner) {
    exitStartupFailure('missing or invalid --owner / ARTISYN_OTEL_OWNER_JSON (expected {"gitRoot":"…","repo":"…"}) — refusing to start ownerless');
  }
  runtime.owner = args.owner;
  listen(() => {
    receiverLog(
      "start",
      `listening on 127.0.0.1:${runtime.port} dir=${runtime.otelDir} owner=${runtime.owner.gitRoot} ownerRepo=${runtime.owner.repo} idleTimeoutMs=${runtime.idleTimeoutMs} maxBodyBytes=${runtime.maxBodyBytes} pid=${process.pid} rtReceiverId=${rt.receiverId}`
    );
  });
}
function startShared(args) {
  if (!args.ownerHome || !args.stateDir) {
    exitStartupFailure("shared mode needs --owner-home / ARTISYN_OTEL_OWNER_HOME and --state-dir / ARTISYN_OTEL_STATE_DIR — refusing to start");
  }
  runtime.shared = true;
  runtime.ownerHome = path.resolve(args.ownerHome);
  runtime.ownerHash = ownerHash(runtime.ownerHome);
  runtime.stateDir = path.resolve(args.stateDir);
  runtime.logFilePath = path.join(runtime.stateDir, STATE_LOG_FILE);
  runtime.port = args.port;
  runtime.idleTimeoutMs = args.idleTimeoutMs;
  runtime.maxBodyBytes = args.maxBodyBytes;
  runtime.token = readSharedToken(runtime.stateDir);
  if (!runtime.token) {
    receiverLog("no-token", `no valid ${STATE_TOKEN_FILE} in the state dir — shared receiver not started`);
    process.exit(0);
  }
  loadRegistry();
  refreshForwardConfig();
  acquireUploaderRole();
  startHeartbeatTimer();
  listen(() => {
    uploaderRole.listening = true;
    writeHeartbeat();
    receiverLog(
      "start",
      `listening on 127.0.0.1:${runtime.port} mode=shared ownerHash=${runtime.ownerHash.slice(0, 12)} receiverVersion=${getReceiverVersion() || "unknown"} sessions=${registry.size} idleTimeoutMs=${runtime.idleTimeoutMs} maxBodyBytes=${runtime.maxBodyBytes} pid=${process.pid} rtReceiverId=${rt.receiverId}`
    );
  });
}
function listen(onListening) {
  process.on("uncaughtException", (err) => {
    receiverLog("uncaught", err && err.stack ? err.stack : String(err));
  });
  const server = http.createServer((req, res) => {
    runtime.lastRequestAt = Date.now();
    armIdleTimer();
    req.on("error", () => {
      discardBody(req);
    });
    try {
      handleRequest(req, res);
    } catch (err) {
      receiverLog("error", `request handler failed: ${err && err.message ? err.message : String(err)}`);
      sendJson(res, 500, { ok: false, error: "internal-error" });
    }
  });
  server.on("error", (err) => {
    if (err && err.code === "EADDRINUSE" && runtime.shared && uploaderRole.held) {
      runtime.queueOnly = true;
      uploaderRole.listening = false;
      writeHeartbeat();
      receiverLog(
        "queue-only",
        `queue-only: port ${runtime.port} busy — running the upload queue without a listener receiverVersion=${getReceiverVersion() || "unknown"} pid=${process.pid}`
      );
      armIdleTimer();
      return;
    }
    if (err && err.code === "EADDRINUSE") {
      if (lastLogEvent() !== "addr-in-use") {
        receiverLog("addr-in-use", `port ${runtime.port} already bound — another receiver is serving this project, exiting (repeats suppressed until the next other line)`);
      }
      process.exit(0);
    }
    receiverLog("listen-error", `cannot listen on 127.0.0.1:${runtime.port}: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  });
  server.listen({ host: "127.0.0.1", port: runtime.port }, () => {
    onListening();
    armIdleTimer();
    startSweepTimer();
  });
}
if (require.main === module) {
  if (process.argv.includes("--self-check")) {
    process.stdout.write(JSON.stringify({ selfCheck: "ok", script: "otel-receiver.js", hookVersion: getReceiverVersion(), node: process.version }) + "\n");
    process.exit(0);
  }
  main();
}
module.exports = {
  parseArgs,
  parseOwner,
  isValidSessionId,
  attrValue,
  flattenAttributes,
  walkLogs,
  walkMetrics,
  walkSpans,
  getReceiverVersion,
  readRealtimeTarget,
  nextRealtimeDelay,
  OTLP_TRACES_PATH,
  RT_ROUTE,
  RT_MIN_INTERVAL_MS,
  RT_REQUEST_TIMEOUT_MS,
  RT_MAX_BATCH_BYTES,
  RT_MAX_LINE_BYTES,
  RT_BUFFER_MAX_LINES,
  // "who answered" rule twins of upload-logs.js (pinned by upload-skip.algo.test.js)
  RAW_ERROR_BODY_CAP,
  isLogHubError,
  encodingRetry,
  // realtime encoding ladder and answer decision (pinned by otel-realtime.algo.test.js)
  RT_STATUS_SET,
  RT_ENCODING_LATCH_MS,
  RT_ZSTD_REFUSE_MS,
  RT_INTERMEDIARY_DISABLE_STREAK,
  RT_INTERMEDIARY_LOG_MS,
  RT_SNIPPET_MAX_BYTES,
  isLoopbackUrl,
  realtimeEncodingLadder,
  nextRealtimeEncoding,
  classifyRealtimeAnswer,
  realtimeEncodingRetry,
  isBlockedRealtimeLadder,
  decideRealtimeAnswer,
  realtimeSuccessMemory,
  nextIntermediaryStreak,
  shouldLogIntermediary,
  realtimeSnippet,
  hasRealtimeZstdContentSize,
  encodeRealtimeBody,
  isRealtimeZstdAvailable,
  RT_BACKOFF_BASE_MS,
  RT_BACKOFF_MAX_MS,
  RT_DISABLE_MS,
  RT_SHUTDOWN_FLUSH_MS,
  normalizeGitRoot,
  normalizeForKey,
  repoKey,
  ownerHash,
  SHUTDOWN_PATH,
  DEFAULT_PORT,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_MAX_BODY_BYTES,
  RECEIVER_LOG_MAX_BYTES,
  METRIC_CONTAINERS,
  SESSION_ID_ATTR,
  SWEEP_INTERVAL_MS,
  SWEEP_QUIET_MS,
  // shared mode (hook 2.30.0+)
  computeHelloProof,
  computeAuthMac,
  parseAuthHeader,
  createNonceStore,
  pruneRegistry,
  isAllowedUploader,
  normalizeSignals,
  validateRegisterPayload,
  // hook 4.1.0 keyless registry; pinned by otel-shared-routing.algo.test.js
  normalizeRealtime,
  toPersistedEntry,
  isValidKeyPath,
  deriveKeyPath,
  collectLogs,
  collectMetrics,
  collectSpans,
  withHookVersion,
  routeRecord,
  parseReposFile,
  // pending spool; exported as the test seam of the otel-shared-routing table test
  addPending,
  takePending,
  pendingSpool,
  PENDING_NO_SESSION_KEY,
  SESSION_STATUS_PATH,
  HELLO_PATH,
  REGISTER_PATH,
  AUTH_HEADER,
  EXIT_USAGE,
  SHARED_IDLE_TIMEOUT_MS,
  REGISTER_CONTRACT,
  CAPABILITIES,
  NONCE_TTL_MS,
  NONCE_MAX,
  REGISTRY_TTL_MS,
  REGISTRY_PERSIST_DEBOUNCE_MS,
  PENDING_TTL_MS,
  PENDING_MAX_RECORDS,
  FORWARD_QUEUE_MAX_REQUESTS,
  FORWARD_QUEUE_MAX_BYTES,
  FORWARD_BACKOFF_MIN_MS,
  FORWARD_BACKOFF_MAX_MS,
  resolveForwardBackoffMinMs,
  FORWARD_MAX_ATTEMPTS,
  FORWARD_DEGRADED_WINDOW_MS,
  REPO_ATTR_KEY,
  forwardHeaders,
  forwardHealth,
  parseForwardConfig,
  forwardBackoffMs,
  // upload job queue (hook 3.0.0+); twins of upload-queue.js, pinned by upload-job-queue.algo.test.js
  parseJobName,
  buildJobName,
  isHeartbeatFresh,
  isClaimStale,
  backoffMs,
  JOB_EXIT,
  // blocked OTEL chunks (FR-3); twin of otel-blocked.js, pinned by otel-blocked-chunks.algo.test.js
  dueBlockedPaths,
  hasPendingChunks,
  OTEL_BLOCKED_FILE,
  BLOCKED_PER_RUN,
  // failed/ re-queue (hook 3.0.0+, receiver only)
  isRequeueableFailure,
  requeueFailedJobs,
  FAILED_REQUEUE_MIN_GAP_MS,
  FAILED_REQUEUE_INTERVAL_MS,
  UPLOAD_DIR,
  QUEUE_DIR,
  FAILED_DIR,
  HEARTBEAT_FILE,
  UPLOADER_LOCK_FILE,
  UPLOAD_QUEUE_CAPABILITY,
  UPLOAD_CONTRACT,
  JOB_SCHEMA,
  HEARTBEAT_STALE_MS,
  JOB_RUN_TIMEOUT_MS,
  SUPPORTED_UPLOAD_CONTRACTS,
  HEARTBEAT_INTERVAL_MS,
  QUEUE_POLL_MS,
  JOB_MAX_CRASHES,
  BUSY_RETRY_MS,
  MAX_PARALLEL_JOBS
};
