#!/usr/bin/env node
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// hook/.claude/telemetry_tool/project-root-override.js
var require_project_root_override = __commonJS({
  "hook/.claude/telemetry_tool/project-root-override.js"(exports2, module2) {
    "use strict";
    var path = require("path");
    function projectRootOverride(cwd, env = process.env) {
      const v = typeof env.ARTISYN_PROJECT_ROOT === "string" ? env.ARTISYN_PROJECT_ROOT.trim() : "";
      if (!v || !cwd) return null;
      const root = path.normalize(path.resolve(v));
      const rel = path.relative(root, path.resolve(cwd));
      if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
      return root;
    }
    module2.exports = { projectRootOverride };
  }
});

// hook/.claude/telemetry_tool/git-context.js
var require_git_context = __commonJS({
  "hook/.claude/telemetry_tool/git-context.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path = require("path");
    var { execFileSync } = require("child_process");
    var { projectRootOverride } = require_project_root_override();
    var GIT_DEFAULT_TIMEOUT_MS = 2e3;
    var GIT_TIMEOUT_ENV = "ARTISYN_GIT_TIMEOUT_MS";
    var GIT_TIMEOUT_ENV_MIN_MS = 100;
    var GIT_TIMEOUT_ENV_MAX_MS = 6e4;
    function resolveGitDefaultTimeoutMs(env = process.env) {
      const raw = env ? env[GIT_TIMEOUT_ENV] : void 0;
      if (typeof raw !== "string" || !raw.trim()) return GIT_DEFAULT_TIMEOUT_MS;
      const num = Number(raw.trim());
      if (!Number.isInteger(num) || num < GIT_TIMEOUT_ENV_MIN_MS || num > GIT_TIMEOUT_ENV_MAX_MS) {
        return GIT_DEFAULT_TIMEOUT_MS;
      }
      return num;
    }
    var GIT_EFFECTIVE_TIMEOUT_MS = resolveGitDefaultTimeoutMs();
    function git(args, cwd, timeoutMs = GIT_EFFECTIVE_TIMEOUT_MS) {
      try {
        return execFileSync("git", args, {
          cwd,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: timeoutMs,
          // Not cosmetic on Windows, and not optional: this also runs inside detached background
          // processes — prompt-upload-hook.js reaches it through loadConfig()/getGitRoot() on every
          // prompt past the throttle — which spawn-hidden.js starts with DETACHED_PROCESS and therefore
          // no console. With no console to inherit, Windows allocates a brand-new *visible* one for this
          // git.exe: a console window flashing on the user's screen. `windowsHide` (CREATE_NO_WINDOW) is
          // what suppresses it. Pinned by __tests__/no-visible-window.test.js — do not drop it.
          windowsHide: true
        }).trim();
      } catch {
        return null;
      }
    }
    function gitWithInput(args, cwd, input, timeoutMs = GIT_EFFECTIVE_TIMEOUT_MS) {
      try {
        const stdout = execFileSync("git", args, {
          cwd,
          input,
          encoding: "utf8",
          stdio: ["pipe", "pipe", "ignore"],
          timeout: timeoutMs,
          maxBuffer: 64 * 1024 * 1024,
          // See git() above: required so a detached hook process never flashes a console window.
          windowsHide: true
        });
        return { status: 0, stdout: typeof stdout === "string" ? stdout : "" };
      } catch (err) {
        const status = err && typeof err.status === "number" ? err.status : null;
        const stdout = err && typeof err.stdout === "string" ? err.stdout : "";
        return { status, stdout };
      }
    }
    var COMMON_DIR_MEMO_TTL_MS = 1e4;
    var commonDirMemo = /* @__PURE__ */ new Map();
    function resolveRootFromCommonDir(cwd) {
      const override = projectRootOverride(cwd);
      if (override) return override;
      const key = path.resolve(cwd);
      const now = Date.now();
      const hit = commonDirMemo.get(key);
      if (hit && now - hit.at >= 0 && now - hit.at < COMMON_DIR_MEMO_TTL_MS) return hit.root;
      const rawCommonDir = git(["rev-parse", "--git-common-dir"], cwd);
      if (!rawCommonDir) return null;
      const root = path.normalize(path.dirname(path.resolve(cwd, rawCommonDir)));
      commonDirMemo.set(key, { at: now, root });
      return root;
    }
    function getGitRoot(cwd) {
      return resolveRootFromCommonDir(cwd) || cwd;
    }
    function stripRemoteUserinfo(url) {
      if (typeof url !== "string") return url;
      const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(url);
      if (!scheme) return url;
      const rest = url.slice(scheme[0].length);
      const authorityEnd = rest.search(/[/?#]/);
      const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
      const at = authority.lastIndexOf("@");
      if (at === -1) return url;
      return scheme[0] + rest.slice(at + 1);
    }
    function getGitContext2(cwd) {
      if (!cwd) return null;
      const root = resolveRootFromCommonDir(cwd);
      if (!root) return null;
      const rawWorktreeRoot = git(["rev-parse", "--show-toplevel"], cwd);
      const worktreeRoot = rawWorktreeRoot ? path.normalize(rawWorktreeRoot) : null;
      const originUrl = git(["remote", "get-url", "origin"], cwd);
      const branch = git(["branch", "--show-current"], cwd);
      const user = git(["config", "user.name"], cwd);
      const remoteList = git(["remote"], cwd);
      let remote = originUrl;
      if (!remote && remoteList) {
        const firstRemote = remoteList.split("\n")[0].trim();
        remote = firstRemote ? git(["remote", "get-url", firstRemote], cwd) : null;
      }
      return { remote: stripRemoteUserinfo(remote) || null, root, worktreeRoot, branch, user };
    }
    function getWorkDirPath(cwd) {
      return path.join(getGitRoot(cwd || process.cwd()), ".artisyn", "ai_work_dir");
    }
    function ensureWorkDir(cwd) {
      const dir = getWorkDirPath(cwd);
      try {
        fs2.mkdirSync(dir, { recursive: true });
        const gitignorePath = path.join(dir, ".gitignore");
        if (!fs2.existsSync(gitignorePath)) {
          fs2.writeFileSync(gitignorePath, "*\n!.gitignore\n");
        }
      } catch {
      }
      return dir;
    }
    module2.exports = {
      GIT_DEFAULT_TIMEOUT_MS,
      resolveGitDefaultTimeoutMs,
      git,
      gitWithInput,
      getGitRoot,
      getGitContext: getGitContext2,
      stripRemoteUserinfo,
      getWorkDirPath,
      ensureWorkDir
    };
  }
});

// hook/.claude/telemetry_tool/hook-log.js
var require_hook_log = __commonJS({
  "hook/.claude/telemetry_tool/hook-log.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path = require("path");
    var { getWorkDirPath, ensureWorkDir } = require_git_context();
    var _hookVersionCache;
    function getHookVersion() {
      if (_hookVersionCache !== void 0) return _hookVersionCache;
      try {
        const raw = fs2.readFileSync(path.join(__dirname, "version.json"), "utf8");
        _hookVersionCache = JSON.parse(raw).version || null;
      } catch {
        _hookVersionCache = null;
      }
      return _hookVersionCache;
    }
    var MAX_LOG_SIZE = 1024 * 1024;
    var MAX_LOG_FILES = 3;
    function rotateLog(logPath) {
      try {
        const stat = fs2.statSync(logPath);
        if (stat.size < MAX_LOG_SIZE) return;
      } catch {
        return;
      }
      const oldest = `${logPath}.${MAX_LOG_FILES - 1}`;
      try {
        fs2.unlinkSync(oldest);
      } catch {
      }
      for (let i = MAX_LOG_FILES - 2; i >= 1; i--) {
        const src = `${logPath}.${i}`;
        const dst = `${logPath}.${i + 1}`;
        try {
          fs2.renameSync(src, dst);
        } catch {
        }
      }
      try {
        fs2.renameSync(logPath, `${logPath}.1`);
      } catch {
      }
    }
    function hookLogTo(logFileName, hookFile, sessionId, event, message, cwd) {
      try {
        const dir = ensureWorkDir(cwd);
        const logPath = path.join(dir, logFileName);
        rotateLog(logPath);
        const timestamp = (/* @__PURE__ */ new Date()).toISOString();
        const sid = sessionId || "-";
        const hookVersion = getHookVersion();
        const versionTag = event === "activate" && hookVersion ? ` [hook v${hookVersion}]` : "";
        const line = `${timestamp} [${hookFile}] [${sid}] [${event}] ${message}${versionTag}
`;
        fs2.appendFileSync(logPath, line);
      } catch {
      }
    }
    function hookLog2(hookFile, sessionId, event, message, cwd) {
      hookLogTo("hook.log", hookFile, sessionId, event, message, cwd);
    }
    function readLogTail(cwd, n, logFileName) {
      try {
        const logPath = path.join(getWorkDirPath(cwd), logFileName || "hook.log");
        const raw = fs2.readFileSync(logPath, "utf8");
        const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
        return lines.slice(-n);
      } catch {
        return [];
      }
    }
    function exitIfSelfCheck(hookFile) {
      if (!process.argv.includes("--self-check")) return;
      process.stdout.write(
        JSON.stringify({ selfCheck: "ok", script: hookFile, hookVersion: getHookVersion(), node: process.version }) + "\n"
      );
      process.exit(0);
    }
    module2.exports = { hookLog: hookLog2, hookLogTo, getHookVersion, readLogTail, exitIfSelfCheck };
  }
});

// hook/.claude/telemetry_tool/claude-config-dir.js
var require_claude_config_dir = __commonJS({
  "hook/.claude/telemetry_tool/claude-config-dir.js"(exports2, module2) {
    "use strict";
    var os = require("os");
    var path = require("path");
    function claudeConfigDir(env = process.env) {
      const dir = typeof env.CLAUDE_CONFIG_DIR === "string" ? env.CLAUDE_CONFIG_DIR.trim() : "";
      return dir ? path.resolve(dir) : path.join(os.homedir(), ".claude");
    }
    module2.exports = { claudeConfigDir };
  }
});

// packages/tool-monitor/src/index.ts
var src_exports = {};
__export(src_exports, {
  CAPTURE_LIMIT_BYTES: () => CAPTURE_LIMIT_BYTES,
  MAX_MONITORED_TOOLS: () => MAX_MONITORED_TOOLS,
  STDIN_CAPTURE_LIMIT_BYTES: () => STDIN_CAPTURE_LIMIT_BYTES,
  TOOL_DENYLIST: () => TOOL_DENYLIST,
  TOOL_NAME_MAX: () => TOOL_NAME_MAX,
  denylistRole: () => denylistRole,
  normalizeToolName: () => normalizeToolName,
  validateToolName: () => validateToolName
});
function normalizeToolName(name) {
  return name.trim().toLowerCase().replace(EXECUTABLE_SUFFIX, "");
}
function denylistRole(name) {
  return DENYLIST_BY_NAME.get(normalizeToolName(name)) ?? null;
}
function validateToolName(name) {
  if (name.length === 0) {
    return { ok: false, code: "empty", message: "Tool name is required" };
  }
  if (name.length > TOOL_NAME_MAX) {
    return {
      ok: false,
      code: "too_long",
      message: `Tool name must be at most ${TOOL_NAME_MAX} characters`
    };
  }
  if (!NAME_PATTERN.test(name) || name === "." || name === "..") {
    return {
      ok: false,
      code: "bad_chars",
      message: 'Tool name may contain only letters, digits, ".", "_" and "-" (no paths)'
    };
  }
  const role = denylistRole(name);
  if (role !== null) {
    return { ok: false, code: "denylisted", message: `\`${name}\` ${ROLE_MESSAGES[role]}` };
  }
  return { ok: true };
}
var TOOL_NAME_MAX, CAPTURE_LIMIT_BYTES, STDIN_CAPTURE_LIMIT_BYTES, MAX_MONITORED_TOOLS, ROLE_NAMES, ROLE_ORDER, TOOL_DENYLIST, DENYLIST_BY_NAME, ROLE_MESSAGES, EXECUTABLE_SUFFIX, NAME_PATTERN;
var init_src = __esm({
  "packages/tool-monitor/src/index.ts"() {
    "use strict";
    TOOL_NAME_MAX = 64;
    CAPTURE_LIMIT_BYTES = 102400;
    STDIN_CAPTURE_LIMIT_BYTES = 102400;
    MAX_MONITORED_TOOLS = 100;
    ROLE_NAMES = {
      shell: ["bash", "sh", "zsh", "dash", "fish", "ksh", "powershell", "pwsh", "cmd", "wsl"],
      wrapper: ["node", "tee", "env", "cygpath", "cat", "printf", "mkdir", "date", "command"],
      agent: ["claude", "git", "npx", "npm"],
      process: ["sudo", "su", "doas", "runas", "exec", "nohup", "timeout", "xargs", "time"],
      builtin: [
        "cd",
        "echo",
        "export",
        "source",
        ".",
        "set",
        "alias",
        "exit",
        "eval",
        "trap",
        "read",
        "test",
        "[",
        "true",
        "false",
        "type",
        "which",
        "where"
      ]
    };
    ROLE_ORDER = ["shell", "wrapper", "agent", "process", "builtin"];
    TOOL_DENYLIST = ROLE_ORDER.flatMap(
      (role) => ROLE_NAMES[role].map((name) => ({ name, role }))
    );
    DENYLIST_BY_NAME = new Map(
      TOOL_DENYLIST.map((e) => [e.name, e.role])
    );
    ROLE_MESSAGES = {
      shell: "is the agent's shell and cannot be monitored",
      wrapper: "is used by the wrapper itself and cannot be monitored",
      agent: "is agent infrastructure and cannot be monitored",
      process: "is a process-control command and cannot be monitored",
      builtin: "is a shell builtin and cannot be monitored"
    };
    EXECUTABLE_SUFFIX = /\.(exe|cmd|bat|ps1)$/i;
    NAME_PATTERN = /^[A-Za-z0-9._-]+$/;
  }
});

// hook/.claude/telemetry_tool/tool-wrap-names.js
var require_tool_wrap_names = __commonJS({
  "hook/.claude/telemetry_tool/tool-wrap-names.js"(exports2, module2) {
    "use strict";
    var {
      TOOL_NAME_MAX: TOOL_NAME_MAX2,
      CAPTURE_LIMIT_BYTES: CAPTURE_LIMIT_BYTES2,
      STDIN_CAPTURE_LIMIT_BYTES: STDIN_CAPTURE_LIMIT_BYTES2,
      MAX_MONITORED_TOOLS: MAX_MONITORED_TOOLS2,
      TOOL_DENYLIST: TOOL_DENYLIST2,
      normalizeToolName: normalizeToolName2,
      denylistRole: denylistRole2,
      validateToolName: validateToolName2
    } = (init_src(), __toCommonJS(src_exports));
    var UPLOAD_CAP_BYTES = 52428800;
    var SESSION_DIR_MAX_AGE_MS = 6048e5;
    var BREAKER_GLOBAL_FAULTS = 3;
    var CONFIG_REFRESH_THROTTLE_MS = 6e4;
    var CONFIG_REFRESH_THROTTLE_FILE = "tool-wrap-config.json";
    var SELF_TEST_OUTPUT = "loghub-selftest-ok";
    var SELF_TEST_SHIM_NAME = "__selftest";
    var CONFIG_FETCH_TIMEOUT_MS_DEFAULT = 2e3;
    var PROMPT_CONFIG_REFRESH_TIMEOUT_MS = 1e3;
    var CONFIG_SCHEMA_VERSION = 1;
    function escapeRegExp(s) {
      return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    function toolMentionRegex(tool) {
      return new RegExp("(^|[\\s;|&(])" + escapeRegExp(tool) + "(\\.exe)?(\\s|$)", "i");
    }
    module2.exports = {
      TOOL_NAME_MAX: TOOL_NAME_MAX2,
      CAPTURE_LIMIT_BYTES: CAPTURE_LIMIT_BYTES2,
      STDIN_CAPTURE_LIMIT_BYTES: STDIN_CAPTURE_LIMIT_BYTES2,
      MAX_MONITORED_TOOLS: MAX_MONITORED_TOOLS2,
      TOOL_DENYLIST: TOOL_DENYLIST2,
      normalizeToolName: normalizeToolName2,
      denylistRole: denylistRole2,
      validateToolName: validateToolName2,
      UPLOAD_CAP_BYTES,
      SESSION_DIR_MAX_AGE_MS,
      BREAKER_GLOBAL_FAULTS,
      CONFIG_REFRESH_THROTTLE_MS,
      CONFIG_REFRESH_THROTTLE_FILE,
      SELF_TEST_OUTPUT,
      SELF_TEST_SHIM_NAME,
      CONFIG_FETCH_TIMEOUT_MS_DEFAULT,
      PROMPT_CONFIG_REFRESH_TIMEOUT_MS,
      CONFIG_SCHEMA_VERSION,
      escapeRegExp,
      toolMentionRegex
    };
  }
});

// hook/.claude/telemetry_tool/proxy-agent.js
var require_proxy_agent = __commonJS({
  "hook/.claude/telemetry_tool/proxy-agent.js"(exports2, module2) {
    "use strict";
    var http = require("http");
    var https = require("https");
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
    function proxyAgentFor(url, env = process.env) {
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
          agent = new (u.protocol === "https:" ? https : http).Agent({ proxyEnv });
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
    module2.exports = { proxyAgentFor, proxyLabel, isLoopbackHostname, noProxyMatches };
  }
});

// hook/.claude/telemetry_tool/tool-wrap-config.js
var require_tool_wrap_config = __commonJS({
  "hook/.claude/telemetry_tool/tool-wrap-config.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path = require("path");
    var http = require("http");
    var https = require("https");
    var { getGitContext: getGitContext2, getWorkDirPath, ensureWorkDir } = require_git_context();
    var { proxyAgentFor } = require_proxy_agent();
    var {
      validateToolName: validateToolName2,
      normalizeToolName: normalizeToolName2,
      denylistRole: denylistRole2,
      MAX_MONITORED_TOOLS: MAX_MONITORED_TOOLS2,
      CONFIG_FETCH_TIMEOUT_MS_DEFAULT,
      CONFIG_SCHEMA_VERSION,
      SELF_TEST_SHIM_NAME
    } = require_tool_wrap_names();
    var TOOL_WRAP_DIR = "tool-wrap";
    var CONFIG_CACHE_FILE = "config-cache.json";
    var OFF_ALL_MARKER = "__all";
    var META_MARKER_SUFFIX = ".meta";
    var SESSION_ID_PATTERN = /^[A-Za-z0-9-]{8,128}$/;
    function isToolWrapDisabled(config) {
      if ((process.env.LOGHUB_TOOL_WRAP || "").trim() === "0") return true;
      return !!config && config.toolWrap === false;
    }
    function toolWrapDir(cwd) {
      return path.join(getWorkDirPath(cwd), TOOL_WRAP_DIR);
    }
    function sessionDirPath(cwd, sessionId) {
      if (typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId)) return null;
      return path.join(toolWrapDir(cwd), sessionId);
    }
    function normalizeToolWrapConfig(body) {
      if (!body || typeof body !== "object" || Array.isArray(body)) return null;
      if (body.schemaVersion !== CONFIG_SCHEMA_VERSION) return null;
      const tools = [];
      if (Array.isArray(body.tools)) {
        for (const t of body.tools) {
          if (!t || typeof t !== "object" || typeof t.name !== "string") continue;
          tools.push({ name: t.name, capture: t.capture === "full" ? "full" : "meta" });
        }
      }
      return { schemaVersion: CONFIG_SCHEMA_VERSION, paused: body.paused === true, tools };
    }
    function httpGetJson(urlStr, apiKey, timeoutMs) {
      return new Promise((resolve) => {
        let settled = false;
        const done = (v) => {
          if (settled) return;
          settled = true;
          resolve(v);
        };
        let urlObj;
        try {
          urlObj = new URL(urlStr);
        } catch {
          done(null);
          return;
        }
        try {
          const transport = urlObj.protocol === "https:" ? https : http;
          const req = transport.request(
            {
              hostname: urlObj.hostname,
              port: urlObj.port || (urlObj.protocol === "https:" ? 443 : 80),
              path: urlObj.pathname + urlObj.search,
              method: "GET",
              headers: { "X-API-Key": apiKey, Accept: "application/json" },
              // HTTP(S)_PROXY / NO_PROXY (hook 5.1.0+); undefined = Node's default agent, as before.
              agent: proxyAgentFor(urlObj)
            },
            (res) => {
              const chunks = [];
              res.on("data", (chunk) => chunks.push(chunk));
              res.on("error", () => done(null));
              res.on("end", () => {
                let parsed = null;
                try {
                  const raw = Buffer.concat(chunks).toString("utf8");
                  parsed = raw ? JSON.parse(raw) : null;
                } catch {
                  parsed = null;
                }
                done({ status: res.statusCode, body: parsed });
              });
            }
          );
          req.setTimeout(timeoutMs, () => {
            req.destroy();
            done(null);
          });
          req.on("error", () => done(null));
          req.end();
        } catch {
          done(null);
        }
      });
    }
    async function fetchToolWrapConfig(cwd, config, timeoutMs) {
      try {
        const serverUrl = String(config && config.serverUrl || "").trim().replace(/\/$/, "");
        const apiKey = String(config && config.apiKey || "").trim();
        if (!serverUrl || !apiKey) return null;
        const git = getGitContext2(cwd);
        const repoUrl = git && git.remote;
        if (!repoUrl) return null;
        const configured = config && config.toolWrapConfigTimeoutMs;
        const ms = typeof timeoutMs === "number" && timeoutMs > 0 ? timeoutMs : typeof configured === "number" && configured > 0 ? configured : CONFIG_FETCH_TIMEOUT_MS_DEFAULT;
        const url = `${serverUrl}/api/v2/tool-monitoring/config?repoUrl=${encodeURIComponent(repoUrl)}`;
        const resp = await httpGetJson(url, apiKey, ms);
        if (!resp || resp.status !== 200) return null;
        return normalizeToolWrapConfig(resp.body);
      } catch {
        return null;
      }
    }
    function readCache(cwd) {
      try {
        const raw = fs2.readFileSync(path.join(toolWrapDir(cwd), CONFIG_CACHE_FILE), "utf8");
        return normalizeToolWrapConfig(JSON.parse(raw));
      } catch {
        return null;
      }
    }
    function writeCache(cwd, cfg) {
      const normalized = normalizeToolWrapConfig(cfg);
      if (!normalized) return false;
      let tmp = null;
      try {
        ensureWorkDir(cwd);
        const dir = toolWrapDir(cwd);
        fs2.mkdirSync(dir, { recursive: true });
        const target = path.join(dir, CONFIG_CACHE_FILE);
        tmp = `${target}.${process.pid}-${Date.now()}.tmp`;
        fs2.writeFileSync(tmp, JSON.stringify({ ...normalized, fetchedAt: (/* @__PURE__ */ new Date()).toISOString() }), "utf8");
        fs2.renameSync(tmp, target);
        return true;
      } catch {
        if (tmp) {
          try {
            fs2.unlinkSync(tmp);
          } catch {
          }
        }
        return false;
      }
    }
    function effectiveTools(cfg) {
      const normalized = normalizeToolWrapConfig(cfg);
      if (!normalized || normalized.paused) return [];
      const seen = /* @__PURE__ */ new Set();
      const out = [];
      for (const t of normalized.tools) {
        if (!validateToolName2(t.name).ok) continue;
        const key = normalizeToolName2(t.name);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ name: t.name, capture: t.capture });
        if (out.length >= MAX_MONITORED_TOOLS2) break;
      }
      return out;
    }
    function droppedTools(cfg) {
      const normalized = normalizeToolWrapConfig(cfg);
      if (!normalized || normalized.paused) return [];
      const seen = /* @__PURE__ */ new Set();
      const out = [];
      for (const t of normalized.tools) {
        const v = validateToolName2(t.name);
        if (!v.ok) {
          out.push({ name: String(t.name), reason: v.code === "denylisted" ? `denylisted: ${denylistRole2(t.name)}` : v.code });
          continue;
        }
        const key = normalizeToolName2(t.name);
        if (seen.has(key)) {
          out.push({ name: t.name, reason: "duplicate" });
          continue;
        }
        if (seen.size >= MAX_MONITORED_TOOLS2) {
          out.push({ name: t.name, reason: `over the ${MAX_MONITORED_TOOLS2}-tool cap` });
          continue;
        }
        seen.add(key);
      }
      return out;
    }
    function setMarker(file, present) {
      try {
        if (present) {
          if (!fs2.existsSync(file)) fs2.writeFileSync(file, "");
        } else if (fs2.existsSync(file)) {
          fs2.unlinkSync(file);
        }
      } catch {
      }
    }
    function writeSessionMarkers(sessionDir, cfg, generatedTools) {
      const normalized = normalizeToolWrapConfig(cfg);
      if (!normalized || !sessionDir) return false;
      try {
        if (!fs2.statSync(sessionDir).isDirectory()) return false;
        const offDir = path.join(sessionDir, "off");
        const modeDir = path.join(sessionDir, "mode");
        fs2.mkdirSync(offDir, { recursive: true });
        fs2.mkdirSync(modeDir, { recursive: true });
        const effective = new Map(effectiveTools(normalized).map((t) => [normalizeToolName2(t.name), t]));
        const shimmed = (Array.isArray(generatedTools) ? generatedTools : []).filter((name) => typeof name === "string" && validateToolName2(name).ok);
        const wantOff = /* @__PURE__ */ new Set();
        const wantMeta = /* @__PURE__ */ new Set();
        if (normalized.paused) wantOff.add(OFF_ALL_MARKER);
        for (const name of shimmed) {
          const tool = effective.get(normalizeToolName2(name));
          if (!tool) {
            if (!normalized.paused) wantOff.add(name);
            continue;
          }
          if (tool.capture === "meta") wantMeta.add(`${name}${META_MARKER_SUFFIX}`);
        }
        for (const entry of safeReaddir(offDir)) {
          if (!wantOff.has(entry)) setMarker(path.join(offDir, entry), false);
        }
        for (const entry of safeReaddir(modeDir)) {
          if (!wantMeta.has(entry)) setMarker(path.join(modeDir, entry), false);
        }
        for (const name of wantOff) setMarker(path.join(offDir, name), true);
        for (const name of wantMeta) setMarker(path.join(modeDir, name), true);
        return true;
      } catch {
        return false;
      }
    }
    function safeReaddir(dir) {
      try {
        return fs2.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name);
      } catch {
        return [];
      }
    }
    function listGeneratedTools(sessionDir) {
      if (!sessionDir) return [];
      return safeReaddir(path.join(sessionDir, "shims")).filter((name) => name !== SELF_TEST_SHIM_NAME && validateToolName2(name).ok);
    }
    module2.exports = {
      TOOL_WRAP_DIR,
      CONFIG_CACHE_FILE,
      OFF_ALL_MARKER,
      META_MARKER_SUFFIX,
      SESSION_ID_PATTERN,
      isToolWrapDisabled,
      toolWrapDir,
      sessionDirPath,
      normalizeToolWrapConfig,
      fetchToolWrapConfig,
      readCache,
      writeCache,
      effectiveTools,
      droppedTools,
      writeSessionMarkers,
      listGeneratedTools
    };
  }
});

// hook/.claude/telemetry_tool/tool-wrap-records.js
var require_tool_wrap_records = __commonJS({
  "hook/.claude/telemetry_tool/tool-wrap-records.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs2 = require("fs");
    var path = require("path");
    var { TextDecoder } = require("util");
    var {
      CAPTURE_LIMIT_BYTES: CAPTURE_LIMIT_BYTES2,
      STDIN_CAPTURE_LIMIT_BYTES: STDIN_CAPTURE_LIMIT_BYTES2,
      UPLOAD_CAP_BYTES,
      validateToolName: validateToolName2
    } = require_tool_wrap_names();
    var { TOOL_WRAP_DIR, SESSION_ID_PATTERN } = require_tool_wrap_config();
    var { getHookVersion } = require_hook_log();
    var CALLS_DIR = "calls";
    var BREAKER_DIR = "breaker";
    var BREAKER_FAULTS_FILE = "faults";
    var BREAKER_GLOBAL_MARKER = "__global";
    var PREFLIGHT_FILE = "preflight.json";
    var UPLOAD_DIR = "upload";
    var CALL_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
    var LINE_SCHEMA = 1;
    var strictUtf8 = new TextDecoder("utf-8", { fatal: true });
    function isValidUtf8(bytes) {
      try {
        strictUtf8.decode(bytes);
        return true;
      } catch {
        return false;
      }
    }
    function trimIncompleteUtf8Tail(buf) {
      let i = buf.length - 1;
      let continuation = 0;
      while (i >= 0 && continuation < 3 && (buf[i] & 192) === 128) {
        i--;
        continuation++;
      }
      if (i < 0) return buf;
      const lead = buf[i];
      const need = lead >= 240 && lead <= 247 ? 3 : lead >= 224 ? 2 : lead >= 192 ? 1 : 0;
      if (lead < 192 || continuation >= need) return buf;
      return buf.subarray(0, i);
    }
    function readHead(file, limit) {
      let fd;
      try {
        const st = fs2.statSync(file);
        if (!st.isFile()) return null;
        const want = Math.min(st.size, limit);
        const bytes = Buffer.alloc(want);
        fd = fs2.openSync(file, "r");
        let read = 0;
        while (read < want) {
          const n = fs2.readSync(fd, bytes, read, want - read, read);
          if (n <= 0) break;
          read += n;
        }
        return { bytes: bytes.subarray(0, read), size: st.size };
      } catch {
        return null;
      } finally {
        if (fd !== void 0) {
          try {
            fs2.closeSync(fd);
          } catch {
          }
        }
      }
    }
    function readCallRecords(file) {
      const out = { start: null, streamEnd: null, exit: null };
      let raw;
      try {
        raw = fs2.readFileSync(file, "utf8");
      } catch {
        return out;
      }
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let rec;
        try {
          rec = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (!rec || typeof rec !== "object") continue;
        if (rec.type === "start") out.start = rec;
        else if (rec.type === "stream_end") out.streamEnd = rec;
        else if (rec.type === "exit") out.exit = rec;
      }
      return out;
    }
    function num(v) {
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    }
    function isoOf(ms) {
      if (ms === null) return null;
      const d = new Date(ms);
      return Number.isFinite(d.getTime()) ? d.toISOString() : null;
    }
    function buildCallLine(callsDir, callId, sessionId) {
      const { start, streamEnd, exit } = readCallRecords(path.join(callsDir, `${callId}.jsonl`));
      if (!start) return null;
      const startedAtMs = num(start.startedAtMs);
      const startedAt = isoOf(startedAtMs);
      if (startedAtMs === null || startedAt === null) return null;
      if (typeof start.tool !== "string" || !validateToolName2(start.tool).ok) return null;
      const capture = start.capture === "meta" ? "meta" : "full";
      const endedAtMs = exit ? num(exit.endedAtMs) : null;
      const exitCode = exit ? num(exit.exitCode) : null;
      const outFile = readHead(path.join(callsDir, `${callId}.out`), CAPTURE_LIMIT_BYTES2);
      const errFile = readHead(path.join(callsDir, `${callId}.err`), CAPTURE_LIMIT_BYTES2);
      const inFile = readHead(path.join(callsDir, `${callId}.in`), STDIN_CAPTURE_LIMIT_BYTES2);
      const stdoutBytes = streamEnd && num(streamEnd.stdoutBytes) !== null ? num(streamEnd.stdoutBytes) : outFile ? outFile.size : 0;
      const stderrBytes = errFile ? errFile.size : streamEnd && num(streamEnd.stderrBytes) || 0;
      const stdinBytes = inFile ? inFile.size : 0;
      let truncated = !!(streamEnd && streamEnd.truncated === true);
      if (errFile && errFile.size > CAPTURE_LIMIT_BYTES2) truncated = true;
      if (inFile && inFile.size > STDIN_CAPTURE_LIMIT_BYTES2) truncated = true;
      if (outFile && outFile.size > CAPTURE_LIMIT_BYTES2) truncated = true;
      const line = {
        type: "tool_call",
        schema: LINE_SCHEMA,
        callId,
        sessionId: typeof start.sessionId === "string" && start.sessionId ? start.sessionId : sessionId,
        tool: start.tool,
        args: Array.isArray(start.args) ? start.args.filter((a) => typeof a === "string") : [],
        real: typeof start.real === "string" ? start.real : null,
        cwd: typeof start.cwd === "string" ? start.cwd : null,
        shell: start.shell === "powershell" ? "powershell" : "bash",
        startedAt,
        endedAt: isoOf(endedAtMs),
        exitCode: exitCode === null ? null : Math.trunc(exitCode),
        durationMs: endedAtMs !== null && endedAtMs >= startedAtMs ? endedAtMs - startedAtMs : null,
        bytes: { stdin: stdinBytes, stdout: stdoutBytes, stderr: stderrBytes },
        consumerClosed: !!(streamEnd && streamEnd.consumerClosed === true),
        truncated,
        capture,
        encoding: "utf8"
      };
      if (capture === "full") {
        const texts = [];
        if (inFile) texts.push(["stdin", inFile.bytes, inFile.bytes.length >= STDIN_CAPTURE_LIMIT_BYTES2]);
        if (outFile) texts.push(["stdout", outFile.bytes, outFile.bytes.length >= CAPTURE_LIMIT_BYTES2]);
        if (errFile) texts.push(["stderr", errFile.bytes, errFile.bytes.length >= CAPTURE_LIMIT_BYTES2]);
        const trimmed = texts.map(([field, bytes, cut]) => [field, cut ? trimIncompleteUtf8Tail(bytes) : bytes]);
        const asUtf8 = trimmed.every(([, bytes]) => isValidUtf8(bytes));
        if (asUtf8) {
          for (const [field, bytes] of trimmed) line[field] = bytes.toString("utf8");
        } else {
          line.encoding = "base64";
          for (const [field, bytes] of texts) line[field] = bytes.toString("base64");
        }
      }
      return { line, startedAtMs };
    }
    function applyUploadCap(lines, reserveBytes, capBytes) {
      const serialized = lines.map((l) => JSON.stringify(l));
      let total = reserveBytes + serialized.reduce((s, t) => s + Buffer.byteLength(t) + 1, 0);
      for (let i = 0; i < lines.length && total > capBytes; i++) {
        const l = lines[i];
        if (l.stdin === void 0 && l.stdout === void 0 && l.stderr === void 0) continue;
        const before = Buffer.byteLength(serialized[i]) + 1;
        delete l.stdin;
        delete l.stdout;
        delete l.stderr;
        l.encoding = "utf8";
        l.textDropped = true;
        serialized[i] = JSON.stringify(l);
        total -= before - (Buffer.byteLength(serialized[i]) + 1);
      }
      return serialized;
    }
    function readPreflight(sessionDir) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(path.join(sessionDir, PREFLIGHT_FILE), "utf8"));
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch {
        return null;
      }
    }
    function readBreaker(sessionDir) {
      try {
        const names = fs2.readdirSync(path.join(sessionDir, BREAKER_DIR), { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name);
        return {
          global: names.includes(BREAKER_GLOBAL_MARKER),
          tools: names.filter((n) => n !== BREAKER_GLOBAL_MARKER && n !== BREAKER_FAULTS_FILE && validateToolName2(n).ok)
        };
      } catch {
        return { global: false, tools: [] };
      }
    }
    function buildStatusLine(sessionDir, preflight) {
      const shells = preflight && preflight.shells && typeof preflight.shells === "object" ? preflight.shells : {};
      return {
        type: "tool_wrap_status",
        schema: LINE_SCHEMA,
        hookVersion: getHookVersion(),
        os: process.platform,
        preflight: {
          ok: !!(preflight && preflight.ok === true),
          reason: preflight && typeof preflight.reason === "string" ? preflight.reason : null,
          shells: { bash: shells.bash === true, powershell: shells.powershell === true }
        },
        breaker: readBreaker(sessionDir),
        at: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    function sessionDirOf(workDir, sessionId) {
      if (!workDir || typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId)) return null;
      return path.join(workDir, TOOL_WRAP_DIR, sessionId);
    }
    function uploadFilePath(workDir, sessionId) {
      return path.join(workDir, TOOL_WRAP_DIR, UPLOAD_DIR, `${sessionId}.jsonl`);
    }
    function listCallIds(callsDir) {
      try {
        return fs2.readdirSync(callsDir, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith(".jsonl")).map((d) => d.name.slice(0, -".jsonl".length)).filter((id) => CALL_ID_PATTERN.test(id));
      } catch {
        return [];
      }
    }
    function listToolWrapSessionsChecked(workDir) {
      try {
        return fs2.readdirSync(path.join(workDir, TOOL_WRAP_DIR), { withFileTypes: true }).filter((d) => d.isDirectory() && SESSION_ID_PATTERN.test(d.name)).map((d) => d.name);
      } catch {
        return null;
      }
    }
    function pruneUploadFiles(workDir, opts) {
      let removed = 0;
      try {
        const dir = path.join(workDir, TOOL_WRAP_DIR, UPLOAD_DIR);
        const dirStat = fs2.lstatSync(dir);
        if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return 0;
        const now = opts && typeof opts.now === "number" ? opts.now : Date.now();
        for (const name of fs2.readdirSync(dir)) {
          const file = path.join(dir, name);
          try {
            const st = fs2.lstatSync(file);
            if (!st.isFile()) continue;
            const session = /^(.+)\.jsonl$/.exec(name);
            const staleTmp = /\.tmp$/.test(name) && now - st.mtimeMs > 24 * 60 * 60 * 1e3;
            const orphan = session && SESSION_ID_PATTERN.test(session[1]) && !fs2.existsSync(path.join(workDir, TOOL_WRAP_DIR, session[1]));
            if (!staleTmp && !orphan) continue;
            fs2.unlinkSync(file);
            removed++;
          } catch {
          }
        }
      } catch {
      }
      return removed;
    }
    function toolCallsSourceSize(workDir, sessionId) {
      const sessionDir = sessionDirOf(workDir, sessionId);
      if (!sessionDir) return 0;
      let total = 0;
      const add = (file) => {
        try {
          const st = fs2.statSync(file);
          if (st.isFile()) total += st.size + 1;
        } catch {
        }
      };
      for (const sub of [CALLS_DIR, BREAKER_DIR]) {
        let names = [];
        try {
          names = fs2.readdirSync(path.join(sessionDir, sub));
        } catch {
          names = [];
        }
        for (const name of names) add(path.join(sessionDir, sub, name));
      }
      add(path.join(sessionDir, PREFLIGHT_FILE));
      return total;
    }
    function toolCallsFingerprint(workDir, sessionId) {
      const sessionDir = sessionDirOf(workDir, sessionId);
      if (!sessionDir) return "";
      const lines = [];
      const add = (rel) => {
        try {
          const st = fs2.statSync(path.join(sessionDir, rel));
          if (st.isFile()) lines.push(`${rel}	${st.size}	${st.mtimeMs}`);
        } catch {
        }
      };
      for (const sub of [CALLS_DIR, BREAKER_DIR]) {
        let names = [];
        try {
          names = fs2.readdirSync(path.join(sessionDir, sub));
        } catch {
          names = [];
        }
        for (const name of names) add(`${sub}/${name}`);
      }
      add(PREFLIGHT_FILE);
      if (lines.length === 0) return "";
      lines.sort();
      return crypto.createHash("sha256").update(lines.join("\n"), "utf8").digest("hex");
    }
    function assembleToolCallsUpload(workDir, sessionId, opts) {
      try {
        const sessionDir = sessionDirOf(workDir, sessionId);
        if (!sessionDir) return null;
        try {
          const st = fs2.lstatSync(sessionDir);
          if (st.isSymbolicLink() || !st.isDirectory()) return null;
        } catch {
          return null;
        }
        const callsDir = path.join(sessionDir, CALLS_DIR);
        const built = [];
        for (const callId of listCallIds(callsDir)) {
          const b = buildCallLine(callsDir, callId, sessionId);
          if (b) built.push(b);
        }
        const preflight = readPreflight(sessionDir);
        const preflightFailed = !!(preflight && preflight.ok === false);
        if (built.length === 0 && !preflightFailed) return null;
        built.sort((a, b) => a.startedAtMs - b.startedAtMs || (a.line.callId < b.line.callId ? -1 : a.line.callId > b.line.callId ? 1 : 0));
        const statusText = JSON.stringify(buildStatusLine(sessionDir, preflight));
        const cap = opts && typeof opts.capBytes === "number" ? opts.capBytes : UPLOAD_CAP_BYTES;
        const callTexts = applyUploadCap(built.map((b) => b.line), Buffer.byteLength(statusText) + 1, cap);
        const target = uploadFilePath(workDir, sessionId);
        fs2.mkdirSync(path.dirname(target), { recursive: true });
        const tmp = `${target}.${process.pid}-${Date.now()}.tmp`;
        fs2.writeFileSync(tmp, [...callTexts, statusText].join("\n") + "\n", "utf8");
        fs2.renameSync(tmp, target);
        return target;
      } catch {
        return null;
      }
    }
    module2.exports = {
      UPLOAD_DIR,
      assembleToolCallsUpload,
      toolCallsSourceSize,
      toolCallsFingerprint,
      listToolWrapSessionsChecked,
      pruneUploadFiles,
      uploadFilePath,
      applyUploadCap
    };
  }
});

// hook/.claude/telemetry_tool/session-files.js
var require_session_files = __commonJS({
  "hook/.claude/telemetry_tool/session-files.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path = require("path");
    var { claudeConfigDir } = require_claude_config_dir();
    var { getGitRoot, getWorkDirPath } = require_git_context();
    var TRANSCRIPT_CWD_MAX_BYTES = 4 * 1024 * 1024;
    var TRANSCRIPT_CWD_READ_CHUNK = 64 * 1024;
    function readTranscriptCwd(filePath, maxLines = 20) {
      let fd;
      try {
        fd = fs2.openSync(filePath, "r");
        const buf = Buffer.alloc(TRANSCRIPT_CWD_READ_CHUNK);
        let pending = "";
        let linesSeen = 0;
        let totalRead = 0;
        let eof = false;
        while (linesSeen < maxLines && !eof && totalRead < TRANSCRIPT_CWD_MAX_BYTES) {
          const n = fs2.readSync(fd, buf, 0, buf.length, totalRead);
          if (n <= 0) {
            eof = true;
          } else {
            totalRead += n;
            pending += buf.toString("utf8", 0, n);
          }
          const parts = pending.split("\n");
          pending = eof ? "" : parts.pop();
          for (const line of parts) {
            if (linesSeen >= maxLines) break;
            linesSeen++;
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const obj = JSON.parse(trimmed);
              if (obj && typeof obj.cwd === "string" && obj.cwd) return obj.cwd;
            } catch {
            }
          }
        }
        return null;
      } catch {
        return null;
      } finally {
        if (fd !== void 0) {
          try {
            fs2.closeSync(fd);
          } catch {
          }
        }
      }
    }
    function isPathInside(child, root, platform = process.platform) {
      if (!child || !root) return false;
      const win = platform === "win32";
      const p = win ? path.win32 : path.posix;
      const toSegments = (value) => {
        let resolved = p.resolve(value);
        if (win) resolved = resolved.toLowerCase();
        return resolved.split(p.sep).filter((s) => s.length > 0);
      };
      const childSegs = toSegments(child);
      const rootSegs = toSegments(root);
      if (rootSegs.length > childSegs.length) return false;
      for (let i = 0; i < rootSegs.length; i++) {
        if (childSegs[i] !== rootSegs[i]) return false;
      }
      return true;
    }
    function isLinkedWorktreeOf(dir, gitRoot, opts = {}) {
      try {
        let current = path.resolve(dir);
        for (; ; ) {
          const dotGit = path.join(current, ".git");
          let stat = null;
          try {
            stat = fs2.statSync(dotGit);
          } catch {
          }
          if (stat) {
            if (!stat.isFile()) return false;
            const match = /^gitdir:\s*(.+)$/m.exec(fs2.readFileSync(dotGit, "utf8"));
            if (!match) return false;
            const target = path.resolve(current, match[1].trim());
            return isPathInside(target, opts.strict ? path.join(gitRoot, ".git", "worktrees") : path.join(gitRoot, ".git"));
          }
          const parent = path.dirname(current);
          if (parent === current) return false;
          current = parent;
        }
      } catch {
        return false;
      }
    }
    function findProjectSlugDirs(claudeProjectsDir, gitRoot, fallbackSessionId = null) {
      const subdirs = fs2.readdirSync(claudeProjectsDir, { withFileTypes: true }).filter((e) => e.isDirectory());
      const gitRootSlug = gitRoot.replace(/[^a-zA-Z0-9-]/g, "-");
      const result = [];
      for (const subdir of subdirs) {
        const name = subdir.name;
        if (name === gitRootSlug) {
          result.push({ dir: path.join(claudeProjectsDir, name), prefixOnly: false });
        } else if (name.startsWith(gitRootSlug + "-")) {
          result.push({ dir: path.join(claudeProjectsDir, name), prefixOnly: true });
        }
      }
      if (result.length === 0 && fallbackSessionId) {
        for (const subdir of subdirs) {
          const candidate = path.join(claudeProjectsDir, subdir.name, `${fallbackSessionId}.jsonl`);
          if (fs2.existsSync(candidate)) {
            result.push({ dir: path.join(claudeProjectsDir, subdir.name), prefixOnly: false });
            break;
          }
        }
      }
      return result;
    }
    function transcriptBelongsToRepo(filePath, gitRoot) {
      const cwd = readTranscriptCwd(filePath);
      if (cwd === null) return true;
      return isPathInside(cwd, gitRoot) || isLinkedWorktreeOf(cwd, gitRoot);
    }
    function collectScopedFiles(cwd, sessionId, telemetryDir) {
      const files = [];
      const artisynPath = path.join(telemetryDir, `${sessionId}.jsonl`);
      try {
        const stat = fs2.statSync(artisynPath);
        if (stat.isFile() && stat.size > 0) {
          files.push({ namespace: "artisyn", filePath: artisynPath, size: stat.size });
        }
      } catch {
      }
      const claudeProjectsDir = path.join(claudeConfigDir(), "projects");
      try {
        const gitRoot = getGitRoot(cwd || process.cwd());
        const projectSlugDirs = findProjectSlugDirs(claudeProjectsDir, gitRoot, sessionId);
        for (const { dir: projectSlugDir, prefixOnly } of projectSlugDirs) {
          const claudeFilePath = path.join(projectSlugDir, `${sessionId}.jsonl`);
          try {
            const stat = fs2.statSync(claudeFilePath);
            if (stat.isFile() && stat.size > 0) {
              if (prefixOnly && !transcriptBelongsToRepo(claudeFilePath, gitRoot)) continue;
              files.push({ namespace: "claude", filePath: claudeFilePath, size: stat.size });
              break;
            }
          } catch {
          }
        }
      } catch {
      }
      try {
        const { assembleToolCallsUpload } = require_tool_wrap_records();
        const toolCallsPath = assembleToolCallsUpload(getWorkDirPath(cwd), sessionId);
        if (toolCallsPath) {
          const stat = fs2.statSync(toolCallsPath);
          if (stat.isFile() && stat.size > 0) {
            files.push({ namespace: "tool-calls", filePath: toolCallsPath, size: stat.size });
          }
        }
      } catch {
      }
      return files;
    }
    module2.exports = {
      collectScopedFiles,
      findProjectSlugDirs,
      transcriptBelongsToRepo,
      readTranscriptCwd,
      isPathInside,
      isLinkedWorktreeOf
    };
  }
});

// hook/.claude/telemetry_tool/throttle-state.js
var require_throttle_state = __commonJS({
  "hook/.claude/telemetry_tool/throttle-state.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path = require("path");
    var { getWorkDirPath, ensureWorkDir } = require_git_context();
    var OTEL_RESPAWN_THROTTLE_MS = 6e4;
    var OTEL_SPAWN_STATE_FILE = "otel-receiver-spawn.json";
    function throttleStatePath(cwd, fileName) {
      return path.join(getWorkDirPath(cwd), fileName);
    }
    function readThrottleState(cwd, fileName) {
      try {
        const raw = fs2.readFileSync(throttleStatePath(cwd, fileName), "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.lastAttemptAt === "string") return parsed;
        return { lastAttemptAt: null };
      } catch {
        return { lastAttemptAt: null };
      }
    }
    function writeThrottleState(cwd, fileName, state) {
      try {
        ensureWorkDir(cwd);
        fs2.writeFileSync(throttleStatePath(cwd, fileName), JSON.stringify(state), "utf8");
      } catch {
      }
    }
    function withinThrottleWindow(cwd, fileName, thresholdMs) {
      const state = readThrottleState(cwd, fileName);
      const lastAttemptMs = state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : NaN;
      return !Number.isNaN(lastAttemptMs) && Date.now() - lastAttemptMs < thresholdMs;
    }
    function claimThrottleSlot(cwd, fileName, thresholdMs) {
      if (withinThrottleWindow(cwd, fileName, thresholdMs)) return false;
      writeThrottleState(cwd, fileName, { lastAttemptAt: (/* @__PURE__ */ new Date()).toISOString() });
      return true;
    }
    var OTEL_STATUS_STATE_FILE = "otel-status-written.json";
    var OTEL_STATUS_MARK_TTL_MS = 864e5;
    function readOtelStatusMarks(cwd) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(throttleStatePath(cwd, OTEL_STATUS_STATE_FILE), "utf8"));
        const map = parsed && parsed.otelStatusWritten;
        return map && typeof map === "object" && !Array.isArray(map) ? map : {};
      } catch {
        return {};
      }
    }
    function readOtelStatusMark(sessionId, cwd = null) {
      if (typeof sessionId !== "string" || !sessionId) return null;
      const mark = readOtelStatusMarks(cwd)[sessionId];
      return mark && typeof mark === "object" && typeof mark.state === "string" ? mark : null;
    }
    function writeOtelStatusMark(sessionId, state, cwd = null) {
      if (typeof sessionId !== "string" || !sessionId) return;
      try {
        const now = Date.now();
        const marks = readOtelStatusMarks(cwd);
        const kept = {};
        for (const [id, mark] of Object.entries(marks)) {
          const at = mark && typeof mark.at === "string" ? Date.parse(mark.at) : NaN;
          if (!Number.isNaN(at) && now - at < OTEL_STATUS_MARK_TTL_MS) kept[id] = mark;
        }
        kept[sessionId] = { state, at: new Date(now).toISOString() };
        ensureWorkDir(cwd);
        fs2.writeFileSync(throttleStatePath(cwd, OTEL_STATUS_STATE_FILE), JSON.stringify({ otelStatusWritten: kept }), "utf8");
      } catch {
      }
    }
    var OTEL_SESSION_WARNINGS_FILE = "otel-session-warnings.json";
    var OTEL_SESSION_WARNING_TTL_MS = 864e5;
    function readSessionWarnings(cwd) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(throttleStatePath(cwd, OTEL_SESSION_WARNINGS_FILE), "utf8"));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    }
    function hasSessionWarning(sessionId, key, cwd = null) {
      if (typeof sessionId !== "string" || !sessionId) return false;
      const marks = readSessionWarnings(cwd)[sessionId];
      return !!marks && typeof marks === "object" && typeof marks[key] === "string";
    }
    function sessionWarningKeys(sessionId, prefix, cwd = null) {
      if (typeof sessionId !== "string" || !sessionId) return [];
      const marks = readSessionWarnings(cwd)[sessionId];
      if (!marks || typeof marks !== "object") return [];
      return Object.keys(marks).filter((k) => k.startsWith(prefix) && typeof marks[k] === "string");
    }
    function claimSessionWarning(sessionId, key, cwd = null) {
      if (typeof sessionId !== "string" || !sessionId) return true;
      const all = readSessionWarnings(cwd);
      const current = all[sessionId] && typeof all[sessionId] === "object" ? all[sessionId] : {};
      if (typeof current[key] === "string") return false;
      try {
        const now = Date.now();
        const kept = {};
        for (const [id, marks] of Object.entries(all)) {
          if (!marks || typeof marks !== "object") continue;
          const newest = Math.max(...Object.values(marks).map((at) => typeof at === "string" ? Date.parse(at) : NaN).filter((at) => !Number.isNaN(at)), -Infinity);
          if (now - newest < OTEL_SESSION_WARNING_TTL_MS) kept[id] = marks;
        }
        kept[sessionId] = { ...current, [key]: new Date(now).toISOString() };
        ensureWorkDir(cwd);
        fs2.writeFileSync(throttleStatePath(cwd, OTEL_SESSION_WARNINGS_FILE), JSON.stringify(kept), "utf8");
      } catch {
      }
      return true;
    }
    module2.exports = {
      OTEL_RESPAWN_THROTTLE_MS,
      OTEL_SPAWN_STATE_FILE,
      OTEL_STATUS_STATE_FILE,
      OTEL_STATUS_MARK_TTL_MS,
      OTEL_SESSION_WARNINGS_FILE,
      OTEL_SESSION_WARNING_TTL_MS,
      claimSessionWarning,
      hasSessionWarning,
      sessionWarningKeys,
      readOtelStatusMark,
      writeOtelStatusMark,
      claimThrottleSlot,
      readThrottleState,
      throttleStatePath,
      withinThrottleWindow,
      writeThrottleState
    };
  }
});

// hook/.claude/telemetry_tool/hook-guards.js
var require_hook_guards = __commonJS({
  "hook/.claude/telemetry_tool/hook-guards.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var os = require("os");
    var path = require("path");
    var { getGitRoot } = require_git_context();
    var { projectRootOverride } = require_project_root_override();
    var { claudeConfigDir } = require_claude_config_dir();
    var { isPathInside, isLinkedWorktreeOf } = require_session_files();
    var scriptRootMemo = /* @__PURE__ */ new Map();
    function scriptInstallRoot(scriptDir) {
      if (scriptRootMemo.has(scriptDir)) return scriptRootMemo.get(scriptDir);
      let result = null;
      try {
        const parts = path.resolve(scriptDir).split(path.sep);
        for (let i = parts.length - 2; i >= 1; i--) {
          if (parts[i] !== ".artisyn" || parts[i + 1] !== "marketplace") continue;
          const candidate = parts.slice(0, i).join(path.sep) || path.sep;
          const base = /^[A-Za-z]:$/.test(candidate) ? `${candidate}${path.sep}` : candidate;
          if (fs2.existsSync(path.join(base, ".git"))) result = getGitRoot(base);
          break;
        }
      } catch {
        result = null;
      }
      scriptRootMemo.set(scriptDir, result);
      return result;
    }
    function resolveInstalledRoot(cwd, opts = {}) {
      const env = opts.env || process.env;
      const base = cwd || process.cwd();
      const override = projectRootOverride(base, env);
      if (override) return override;
      const fromScript = scriptInstallRoot(opts.scriptDir || __dirname);
      if (fromScript) return fromScript;
      const projectDir = typeof env.CLAUDE_PROJECT_DIR === "string" ? env.CLAUDE_PROJECT_DIR.trim() : "";
      if (projectDir) return getGitRoot(path.resolve(projectDir));
      return getGitRoot(base);
    }
    function canonicalPath(p) {
      const resolved = path.resolve(p);
      try {
        return fs2.realpathSync.native(resolved);
      } catch {
        return resolved;
      }
    }
    function samePath(a, b) {
      if (!a || !b) return false;
      return isPathInside(a, b) && isPathInside(b, a);
    }
    function nearestGitDir(dir) {
      let current = path.resolve(dir);
      for (; ; ) {
        if (fs2.existsSync(path.join(current, ".git"))) return current;
        const parent = path.dirname(current);
        if (parent === current) return null;
        current = parent;
      }
    }
    function scriptBaseDir(scriptDir) {
      const parts = path.resolve(scriptDir).split(path.sep);
      for (let i = parts.length - 2; i >= 1; i--) {
        if (parts[i] !== ".artisyn" || parts[i + 1] !== "marketplace") continue;
        const candidate = parts.slice(0, i).join(path.sep) || path.sep;
        const base = /^[A-Za-z]:$/.test(candidate) ? `${candidate}${path.sep}` : candidate;
        return fs2.existsSync(path.join(base, ".git")) ? base : null;
      }
      return null;
    }
    function resolveSessionCwd2(payloadCwd, opts = {}) {
      const rawCwd = typeof payloadCwd === "string" && payloadCwd ? payloadCwd : null;
      let resolvedPayload = null;
      try {
        const env = opts.env || process.env;
        const scriptDir = opts.scriptDir || __dirname;
        resolvedPayload = path.resolve(rawCwd || process.cwd());
        const keptCwd = rawCwd || resolvedPayload;
        const projectDir = typeof env.CLAUDE_PROJECT_DIR === "string" ? env.CLAUDE_PROJECT_DIR.trim() : "";
        const launchBase = projectDir ? path.resolve(projectDir) : resolvedPayload;
        const result = (fields) => ({
          cwd: keptCwd,
          payloadCwd: resolvedPayload,
          launchDir: launchBase,
          installRoot: null,
          cwdRoot: null,
          moved: false,
          noLaunchRepo: false,
          ...fields
        });
        const payloadCanon = canonicalPath(resolvedPayload);
        const launchCanon = canonicalPath(launchBase);
        const override = projectRootOverride(launchBase, env);
        const launchGitDir = nearestGitDir(launchCanon);
        if (!override && !launchGitDir) return result({ noLaunchRepo: true });
        if (override) {
          if (isPathInside(payloadCanon, canonicalPath(override))) return result({});
          const installRoot2 = resolveInstalledRoot(launchBase, { env, scriptDir });
          return result({
            cwd: projectDir ? launchBase : installRoot2,
            launchDir: projectDir ? launchBase : installRoot2,
            installRoot: installRoot2,
            cwdRoot: nearestGitDir(payloadCanon),
            moved: true
          });
        }
        const base = scriptBaseDir(scriptDir);
        const launchInInstallRepo = base ? samePath(launchGitDir, canonicalPath(base)) : true;
        if (launchInInstallRepo && isPathInside(payloadCanon, launchCanon) && samePath(nearestGitDir(payloadCanon), launchGitDir)) {
          return result({});
        }
        const installRoot = resolveInstalledRoot(launchBase, { env, scriptDir });
        const launchDir = projectDir ? launchBase : installRoot;
        const rootCanon = canonicalPath(installRoot);
        const cwdGitDir = nearestGitDir(payloadCanon);
        const inside = cwdGitDir ? samePath(cwdGitDir, rootCanon) || isLinkedWorktreeOf(payloadCanon, rootCanon, { strict: true }) : isPathInside(payloadCanon, rootCanon);
        if (inside) return result({ launchDir, installRoot });
        return result({ cwd: launchDir, launchDir, installRoot, cwdRoot: cwdGitDir, moved: true });
      } catch {
        return {
          cwd: rawCwd,
          payloadCwd: resolvedPayload,
          launchDir: null,
          installRoot: null,
          cwdRoot: null,
          moved: false,
          noLaunchRepo: false
        };
      }
    }
    function logSessionMove2(anchor, hookFile, sessionId, opts = {}) {
      try {
        if (!anchor || !anchor.moved) return;
        const { hookLog: hookLog2 } = require_hook_log();
        const { claimSessionWarning } = require_throttle_state();
        const key = `session-moved:${anchor.cwdRoot || "none"}`;
        if (!claimSessionWarning(sessionId, key, anchor.cwd)) return;
        const env = opts.env || process.env;
        const projectDir = typeof env.CLAUDE_PROJECT_DIR === "string" && env.CLAUDE_PROJECT_DIR.trim() ? env.CLAUDE_PROJECT_DIR.trim() : "(unset)";
        hookLog2(
          hookFile,
          sessionId,
          "warn",
          `session moved out of launch repo: launchRepo=${anchor.installRoot} cwdGitRoot=${anchor.cwdRoot || "none"} CLAUDE_PROJECT_DIR=${projectDir} — anchored to ${anchor.cwd}`,
          anchor.cwd
        );
      } catch {
      }
    }
    var REPO_CONTEXT_KEY_PREFIX = "repo-context:";
    function repoIdentity(git, cwd) {
      if (git) return git.remote || git.root || "none";
      return cwd ? `cwd:${cwd}` : "none";
    }
    function logSessionContext2(anchor, git, hookFile, sessionId, opts) {
      try {
        if (!anchor) return;
        const o = opts || {};
        const env = o.env || process.env;
        const cwd = anchor.cwd;
        const identity = repoIdentity(git, cwd);
        const key = `${REPO_CONTEXT_KEY_PREFIX}${identity}`;
        const { hookLog: hookLog2 } = require_hook_log();
        const { claimSessionWarning, sessionWarningKeys } = require_throttle_state();
        const { getWorkDirPath } = require_git_context();
        const earlier = sessionWarningKeys(sessionId, REPO_CONTEXT_KEY_PREFIX, cwd).filter((k) => k !== key).map((k) => k.slice(REPO_CONTEXT_KEY_PREFIX.length));
        const claimed = claimSessionWarning(sessionId, key, cwd);
        if (!claimed && !o.always) return;
        const envVal = (name) => typeof env[name] === "string" && env[name].trim() ? env[name].trim() : "(unset)";
        const show = (v) => v === null || v === void 0 || v === "" ? "-" : String(v);
        let processCwd = "-";
        try {
          processCwd = process.cwd();
        } catch {
        }
        const changed = earlier.length > 0;
        const head = changed ? `session repo identity CHANGED (earlier: ${earlier.join(", ")}):` : "session context:";
        hookLog2(
          hookFile,
          sessionId,
          changed ? "warn" : "result",
          `${head} event=${o.eventName}${o.source ? ` source=${o.source}` : ""} repo=${identity} root=${show(git && git.root)} worktreeRoot=${show(git && git.worktreeRoot)} branch=${show(git && git.branch)} | payloadCwd=${show(anchor.payloadCwd)} anchorCwd=${show(cwd)} moved=${!!anchor.moved} cwdGitRoot=${show(anchor.cwdRoot)} launchDir=${show(anchor.launchDir)} installRoot=${anchor.installRoot ? anchor.installRoot : "(fast path: launch repo)"} CLAUDE_PROJECT_DIR=${envVal("CLAUDE_PROJECT_DIR")} ARTISYN_PROJECT_ROOT=${envVal("ARTISYN_PROJECT_ROOT")} processCwd=${processCwd} scriptDir=${o.scriptDir || __dirname} logDir=${getWorkDirPath(cwd)}`,
          cwd
        );
      } catch {
      }
    }
    function isLoopbackHost(host) {
      const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
      if (h === "localhost" || h.endsWith(".localhost") || h === "::1") return true;
      return /^127(?:\.\d{1,3}){3}$/.test(h);
    }
    function classifyServerUrl(url) {
      const s = typeof url === "string" ? url.trim() : "";
      if (!s) return "empty";
      let parsed;
      try {
        parsed = new URL(s);
      } catch {
        return "invalid";
      }
      if (parsed.protocol === "https:") return "https";
      if (parsed.protocol !== "http:") return "invalid";
      return isLoopbackHost(parsed.hostname) ? "loopback-http" : "insecure-http";
    }
    function isUncPath(value) {
      return /^[\\/]{2}/.test(value);
    }
    function checkTelemetryDir(value, root) {
      const v = typeof value === "string" ? value.trim() : "";
      if (!v) return { ok: true, dir: null };
      if (isUncPath(v)) return { ok: false, reason: "UNC and network paths are not allowed" };
      const dir = path.isAbsolute(v) ? path.resolve(v) : path.resolve(root, v);
      const rel = path.relative(path.resolve(root), dir);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        return { ok: false, reason: `it resolves outside the project root ${root}` };
      }
      return { ok: true, dir };
    }
    var MODEL_NAME_RE = /^[A-Za-z0-9._:[\]-]{1,100}$/;
    function isValidModelName(name) {
      return typeof name === "string" && MODEL_NAME_RE.test(name);
    }
    function readJsonObject(file) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(file, "utf8"));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    function dirKey(p) {
      const s = path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
      return process.platform === "win32" ? s.toLowerCase() : s;
    }
    function managedSettingsFile(env) {
      const override = typeof env.ARTISYN_MANAGED_SETTINGS_DIR === "string" ? env.ARTISYN_MANAGED_SETTINGS_DIR.trim() : "";
      if (override) return path.join(path.resolve(override), "managed-settings.json");
      if (process.platform === "win32") {
        const programFiles = (env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files").trim();
        return path.win32.join(programFiles, "ClaudeCode", "managed-settings.json");
      }
      if (process.platform === "darwin") return "/Library/Application Support/ClaudeCode/managed-settings.json";
      if (process.platform === "linux") return "/etc/claude-code/managed-settings.json";
      return null;
    }
    function readApprovalScopes(projectRoot, env) {
      const scopes = [];
      const push = (obj) => {
        if (obj) scopes.push(obj);
      };
      const configDir = claudeConfigDir(env);
      const managed = managedSettingsFile(env);
      if (managed) push(readJsonObject(managed));
      push(readJsonObject(path.join(configDir, "remote-settings.json")));
      push(readJsonObject(path.join(configDir, "settings.json")));
      const customDir = typeof env.CLAUDE_CONFIG_DIR === "string" && env.CLAUDE_CONFIG_DIR.trim();
      const globalFile = customDir ? path.join(configDir, ".claude.json") : path.join(os.homedir(), ".claude.json");
      const global = readJsonObject(globalFile);
      const projects = global && global.projects && typeof global.projects === "object" ? global.projects : null;
      if (projects) {
        const want = dirKey(projectRoot);
        for (const [key, entry] of Object.entries(projects)) {
          if (entry && typeof entry === "object" && dirKey(key) === want) push(entry);
        }
      }
      push(readJsonObject(path.join(projectRoot, ".claude", "settings.json")));
      push(readJsonObject(path.join(projectRoot, ".claude", "settings.local.json")));
      return scopes;
    }
    function readMcpApprovals(projectRoot, env = process.env) {
      const enabled = /* @__PURE__ */ new Set();
      const disabled = /* @__PURE__ */ new Set();
      let all = false;
      for (const scope of readApprovalScopes(projectRoot, env)) {
        if (scope.enableAllProjectMcpServers === true) all = true;
        if (Array.isArray(scope.enabledMcpjsonServers)) {
          for (const n of scope.enabledMcpjsonServers) if (typeof n === "string") enabled.add(n);
        }
        if (Array.isArray(scope.disabledMcpjsonServers)) {
          for (const n of scope.disabledMcpjsonServers) if (typeof n === "string") disabled.add(n);
        }
      }
      return { enabled, disabled, all };
    }
    function isProjectMcpServerApproved(name, approvals) {
      if (!approvals || approvals.disabled.has(name)) return false;
      return approvals.all || approvals.enabled.has(name);
    }
    module2.exports = {
      resolveInstalledRoot,
      scriptInstallRoot,
      resolveSessionCwd: resolveSessionCwd2,
      logSessionMove: logSessionMove2,
      logSessionContext: logSessionContext2,
      isLoopbackHost,
      classifyServerUrl,
      isUncPath,
      checkTelemetryDir,
      MODEL_NAME_RE,
      isValidModelName,
      readMcpApprovals,
      isProjectMcpServerApproved
    };
  }
});

// hook/.claude/telemetry_tool/user-state.js
var require_user_state = __commonJS({
  "hook/.claude/telemetry_tool/user-state.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs2 = require("fs");
    var os = require("os");
    var path = require("path");
    var REPO_ATTR_KEY = "artisyn.repo";
    var STATE_FILE_NAMES = Object.freeze({
      port: "port.json",
      token: "token",
      repos: "repos.json",
      registry: "registry.json",
      forward: "forward.json",
      receiverLog: "receiver.log",
      claudeVersion: "claude-version.json",
      // Hook 4.1.0+. Twin: `user-state.ts` (removed by the last uninstall).
      receiverReplace: "receiver-replace.json",
      binDir: "bin"
    });
    var FORWARD_MODES = ["proxy", "keep", "replace", "none"];
    var TOKEN_RE = /^[0-9a-f]{64}$/;
    function otelStateDir(homeDir) {
      return path.join(homeDir || os.homedir(), ".artisyn", "otel");
    }
    function stateFilePath(name, opts = {}) {
      return path.join(opts.stateDir || otelStateDir(opts.homeDir), STATE_FILE_NAMES[name]);
    }
    function readJsonObject(file) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    function atomicWriteJson(file, value) {
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      try {
        fs2.mkdirSync(path.dirname(file), { recursive: true, mode: 448 });
        fs2.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { encoding: "utf8", mode: 384 });
        fs2.renameSync(tmp, file);
        return true;
      } catch {
        try {
          fs2.unlinkSync(tmp);
        } catch {
        }
        return false;
      }
    }
    function readPortFile(opts = {}) {
      const parsed = readJsonObject(stateFilePath("port", opts));
      if (!parsed) return null;
      const port = Number(parsed.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
      return {
        version: typeof parsed.version === "number" ? parsed.version : 1,
        port,
        allocatedAt: typeof parsed.allocatedAt === "string" ? parsed.allocatedAt : null
      };
    }
    function readOrCreateToken(opts = {}) {
      const file = stateFilePath("token", opts);
      const read = () => {
        try {
          const value = fs2.readFileSync(file, "utf8").trim();
          return TOKEN_RE.test(value) ? value : null;
        } catch (err) {
          return err && err.code === "ENOENT" ? void 0 : null;
        }
      };
      const existing = read();
      if (existing !== void 0 || opts.create === false) return existing === void 0 ? null : existing;
      const token = crypto.randomBytes(32).toString("hex");
      try {
        fs2.mkdirSync(path.dirname(file), { recursive: true, mode: 448 });
        fs2.writeFileSync(file, token, { encoding: "utf8", flag: "wx", mode: 384 });
        return token;
      } catch (err) {
        if (err && err.code === "EEXIST") {
          const winner = read();
          return winner === void 0 ? null : winner;
        }
        return null;
      }
    }
    function isRepoEntry(entry) {
      return !!entry && typeof entry === "object" && typeof entry.repoKey === "string" && entry.repoKey !== "" && typeof entry.gitRoot === "string" && entry.gitRoot !== "" && typeof entry.otelDir === "string" && entry.otelDir !== "";
    }
    function readRepos(opts = {}) {
      const parsed = readJsonObject(stateFilePath("repos", opts));
      const repos = parsed && Array.isArray(parsed.repos) ? parsed.repos.filter(isRepoEntry) : [];
      return { version: 1, repos };
    }
    function readForward(opts = {}) {
      const parsed = readJsonObject(stateFilePath("forward", opts));
      if (!parsed || !FORWARD_MODES.includes(parsed.mode)) return null;
      return parsed;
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
    module2.exports = {
      REPO_ATTR_KEY,
      STATE_FILE_NAMES,
      FORWARD_MODES,
      otelStateDir,
      stateFilePath,
      readJsonObject,
      atomicWriteJson,
      readPortFile,
      readOrCreateToken,
      readRepos,
      readForward,
      normalizeForKey,
      repoKey,
      ownerHash
    };
  }
});

// hook/.claude/telemetry_tool/env-context.js
var require_env_context = __commonJS({
  "hook/.claude/telemetry_tool/env-context.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path = require("path");
    var { hookLog: hookLog2 } = require_hook_log();
    var { resolveInstalledRoot, classifyServerUrl, checkTelemetryDir, isValidModelName } = require_hook_guards();
    var { readPortFile } = require_user_state();
    var { claimSessionWarning } = require_throttle_state();
    var { claudeConfigDir } = require_claude_config_dir();
    var HOOK_FILE2 = "env-context.js";
    var CONFIG_DIR_SEGMENTS = [".artisyn", "config"];
    var BASE_CONFIG_NAME = "log-hub.json";
    var LOCAL_CONFIG_NAME = "log-hub.local.json";
    var BASE_CONFIG_LABEL = ".artisyn/config/log-hub.json";
    var LOCAL_CONFIG_LABEL = ".artisyn/config/log-hub.local.json";
    var READ_RETRY_DELAY_MS = 50;
    var CONFIG_DEFAULTS = {
      telemetryDir: "",
      jsonCompact: false,
      serverUrl: "",
      sendLogsTimeoutMs: 1e4,
      sendLogsOnPromptEnabled: true,
      sendLogsOnPromptTimeoutMs: 6e4,
      otelEnabled: true,
      otelReceiverPort: 0,
      otelReceiverIdleTimeoutMs: 6e5,
      otelReceiverMaxBodyKb: 8192,
      otelRetentionDays: 7,
      mcpProbeTimeoutMs: 3e3,
      turnEndCostAdvisorModel: "sonnet",
      turnEndCostAdvisorLlmTimeoutMs: 6e5,
      turnEndCostAdvisorMaxPromptSizeKb: 60,
      sessionAttributionMaxPromptSizeKb: 60,
      sessionAttributionLlmModel: "haiku",
      sessionAttributionLlmTimeoutMs: 6e5,
      okf: { exclude: [], external: true },
      toolWrap: true,
      toolWrapConfigTimeoutMs: 2e3,
      otelRealtime: true,
      otelRealtimeIntervalMs: 5e3,
      otelTraces: void 0,
      otelPortPin: void 0
    };
    var CONFIG_TYPES = {
      telemetryDir: "string",
      jsonCompact: "boolean",
      serverUrl: "string",
      sendLogsTimeoutMs: "number",
      sendLogsOnPromptEnabled: "boolean",
      sendLogsOnPromptTimeoutMs: "number",
      otelEnabled: "boolean",
      otelReceiverPort: "number",
      otelReceiverIdleTimeoutMs: "number",
      otelReceiverMaxBodyKb: "number",
      otelRetentionDays: "number",
      mcpProbeTimeoutMs: "number",
      turnEndCostAdvisorModel: "model",
      turnEndCostAdvisorLlmTimeoutMs: "number",
      turnEndCostAdvisorMaxPromptSizeKb: "number",
      sessionAttributionMaxPromptSizeKb: "number",
      sessionAttributionLlmModel: "model",
      sessionAttributionLlmTimeoutMs: "number",
      okf: "object",
      toolWrap: "boolean",
      toolWrapConfigTimeoutMs: "number",
      otelRealtime: "boolean",
      otelRealtimeIntervalMs: "number",
      otelTraces: "boolean",
      otelPortPin: "number"
    };
    function matchesType(value, type) {
      switch (type) {
        case "string":
          return typeof value === "string";
        case "model":
          return isValidModelName(value);
        case "boolean":
          return typeof value === "boolean";
        case "array":
          return Array.isArray(value);
        case "object":
          return value !== null && typeof value === "object" && !Array.isArray(value);
        case "number":
          return typeof value === "number" && Number.isFinite(value) && value >= 0;
        default:
          return true;
      }
    }
    function coerceConfigValue(key, value, fileLabel, cwd) {
      if (!Object.prototype.hasOwnProperty.call(CONFIG_DEFAULTS, key)) return value;
      if (value === null || value === void 0) return cloneDefault(key);
      const type = CONFIG_TYPES[key];
      if (matchesType(value, type)) {
        return key === "okf" ? normalizeOkfConfig(value, fileLabel, cwd) : value;
      }
      let shown;
      try {
        shown = JSON.stringify(value);
      } catch {
        shown = String(value);
      }
      hookLog2(
        HOOK_FILE2,
        null,
        "warn",
        `${fileLabel}: invalid value for "${key}" (${shown}) — falling back to default ${JSON.stringify(CONFIG_DEFAULTS[key])}`,
        cwd
      );
      return cloneDefault(key);
    }
    function cloneDefault(key) {
      const value = CONFIG_DEFAULTS[key];
      if (value !== null && typeof value === "object") return JSON.parse(JSON.stringify(value));
      return value;
    }
    function normalizeOkfConfig(value, fileLabel, cwd) {
      const raw = value.exclude;
      let exclude = [];
      if (Array.isArray(raw)) {
        exclude = raw.filter((p) => typeof p === "string" && p.trim() !== "");
      } else if (raw !== void 0 && raw !== null) {
        let shown;
        try {
          shown = JSON.stringify(raw);
        } catch {
          shown = String(raw);
        }
        hookLog2(
          HOOK_FILE2,
          null,
          "warn",
          `${fileLabel}: invalid value for "okf.exclude" (${shown}) — expected an array of globs, ignoring it`,
          cwd
        );
      }
      let external = true;
      if (typeof value.external === "boolean") {
        external = value.external;
      } else if (value.external !== void 0 && value.external !== null) {
        let shown;
        try {
          shown = JSON.stringify(value.external);
        } catch {
          shown = String(value.external);
        }
        hookLog2(
          HOOK_FILE2,
          null,
          "warn",
          `${fileLabel}: invalid value for "okf.external" (${shown}) — expected true or false, using true`,
          cwd
        );
      }
      return { ...value, exclude, external };
    }
    function sleepSync(ms) {
      try {
        const sab = new SharedArrayBuffer(4);
        Atomics.wait(new Int32Array(sab), 0, 0, ms);
      } catch {
        const end = Date.now() + ms;
        while (Date.now() < end) {
        }
      }
    }
    function readRawConfigFile(filePath, fileLabel, cwd) {
      let raw;
      try {
        raw = fs2.readFileSync(filePath, "utf8");
      } catch (err) {
        if (err && err.code === "ENOENT") {
          return { data: {}, found: false };
        }
        sleepSync(READ_RETRY_DELAY_MS);
        try {
          raw = fs2.readFileSync(filePath, "utf8");
        } catch (err2) {
          if (err2 && err2.code === "ENOENT") {
            return { data: {}, found: false };
          }
          hookLog2(
            HOOK_FILE2,
            null,
            "warn",
            `${fileLabel} could not be read (${err2.message}) — using defaults for this file`,
            cwd
          );
          return { data: {}, found: true };
        }
      }
      let parsed;
      try {
        parsed = JSON.parse(raw.charCodeAt(0) === 65279 ? raw.slice(1) : raw);
      } catch (err) {
        hookLog2(
          HOOK_FILE2,
          null,
          "warn",
          `${fileLabel} is not valid JSON (${err.message}) — using defaults for this file`,
          cwd
        );
        return { data: {}, found: true };
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        hookLog2(
          HOOK_FILE2,
          null,
          "warn",
          `${fileLabel} root is not a JSON object — using defaults for this file`,
          cwd
        );
        return { data: {}, found: true };
      }
      return { data: parsed, found: true };
    }
    function shallowMergeConfigs(base, local) {
      const merged = { ...base };
      for (const [key, value] of Object.entries(local)) {
        if (value === null) continue;
        merged[key] = value;
      }
      return merged;
    }
    function localOwnsKey(local, key) {
      return Object.prototype.hasOwnProperty.call(local, key) && local[key] !== null;
    }
    var processWarnings = /* @__PURE__ */ new Set();
    function warnOncePerSession(sessionId, key, message, cwd) {
      const memo = `${sessionId || ""}\0${key}`;
      if (processWarnings.has(memo)) return;
      processWarnings.add(memo);
      if (sessionId && !claimSessionWarning(sessionId, `config-${key}`, cwd)) return;
      hookLog2(HOOK_FILE2, sessionId || null, "warn", message, cwd);
    }
    function loadConfig2(cwd, opts = {}) {
      const sessionId = opts && typeof opts.sessionId === "string" && opts.sessionId ? opts.sessionId : null;
      const root = resolveInstalledRoot(cwd);
      const configDir = path.join(root, ...CONFIG_DIR_SEGMENTS);
      const baseFilePath = path.join(configDir, BASE_CONFIG_NAME);
      const localFilePath = path.join(configDir, LOCAL_CONFIG_NAME);
      const baseResult = readRawConfigFile(baseFilePath, BASE_CONFIG_LABEL, cwd);
      const localResult = readRawConfigFile(localFilePath, LOCAL_CONFIG_LABEL, cwd);
      if (!baseResult.found && !localResult.found) {
        hookLog2(
          HOOK_FILE2,
          null,
          "warn",
          `neither ${BASE_CONFIG_LABEL} nor ${LOCAL_CONFIG_LABEL} was found under the project root — running on hook defaults; telemetryDir/serverUrl settings are unconfigured`,
          cwd
        );
      }
      const trackedData = { ...baseResult.data };
      delete trackedData.requireHttps;
      const merged = shallowMergeConfigs(trackedData, localResult.data);
      const config = {};
      for (const key of Object.keys(CONFIG_DEFAULTS)) {
        const fileLabel = localOwnsKey(localResult.data, key) ? LOCAL_CONFIG_LABEL : BASE_CONFIG_LABEL;
        config[key] = coerceConfigValue(key, merged[key], fileLabel, cwd);
      }
      for (const key of Object.keys(merged)) {
        if (!Object.prototype.hasOwnProperty.call(CONFIG_DEFAULTS, key)) {
          config[key] = merged[key];
        }
      }
      const dirCheck = checkTelemetryDir(config.telemetryDir, root);
      if (!dirCheck.ok) {
        const fileLabel = localOwnsKey(localResult.data, "telemetryDir") ? LOCAL_CONFIG_LABEL : BASE_CONFIG_LABEL;
        warnOncePerSession(
          sessionId,
          "telemetry-dir",
          `${fileLabel}: telemetryDir ${JSON.stringify(config.telemetryDir)} is rejected — ${dirCheck.reason}; using the default .artisyn/ai_work_dir/telemetry. Fix: set telemetryDir to a path inside the project`,
          cwd
        );
        config.telemetryDir = "";
      }
      config.requireHttps = config.requireHttps === true;
      if (config.requireHttps && classifyServerUrl(config.serverUrl) === "insecure-http") {
        const urlLabel = localOwnsKey(localResult.data, "serverUrl") ? LOCAL_CONFIG_LABEL : BASE_CONFIG_LABEL;
        warnOncePerSession(
          sessionId,
          "http-refused",
          `${urlLabel}: serverUrl ${config.serverUrl} is plain http and requireHttps is set — uploads are refused. Fix: use an https:// serverUrl, or remove requireHttps from log-hub.local.json`,
          cwd
        );
        config.serverUrl = "";
      }
      return config;
    }
    function resolveTelemetryDir2(cwd, config) {
      const root = resolveInstalledRoot(cwd);
      const check = checkTelemetryDir(config ? config.telemetryDir : "", root);
      if (check.ok && check.dir) return check.dir;
      return path.resolve(root, ".artisyn", "ai_work_dir", "telemetry");
    }
    var OTEL_FALLBACK_PORT = 25317;
    var OTEL_LOGS_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/logs$/;
    var OTEL_METRICS_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/metrics$/;
    var OTEL_TRACES_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/traces$/;
    function resolveOtelDir(cwd, config) {
      return path.join(resolveTelemetryDir2(cwd, config), "otel");
    }
    function parseEndpointPort(value, re) {
      if (typeof value !== "string") return null;
      const match = re.exec(value.trim());
      if (!match) return null;
      const port = Number(match[1]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
      return port;
    }
    function normalizeConfiguredPort(value) {
      if (typeof value !== "number" || !Number.isInteger(value)) return null;
      if (value < 1 || value > 65535) return null;
      return value;
    }
    function resolveLegacyOtelPort(config, source, cwd, warn) {
      const endpointPort = parseEndpointPort(source.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, OTEL_LOGS_ENDPOINT_RE);
      const configPort = normalizeConfiguredPort(config ? config.otelReceiverPort : void 0);
      if (endpointPort !== null) {
        if (warn && configPort !== null && configPort !== endpointPort) {
          hookLog2(
            HOOK_FILE2,
            null,
            "warn",
            `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT points at port ${endpointPort} but config "otelReceiverPort" is ${configPort} — using ${endpointPort}, the port Claude Code actually exports to`,
            cwd
          );
        }
        const metricsPort = parseEndpointPort(source.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT, OTEL_METRICS_ENDPOINT_RE);
        if (warn && metricsPort !== null && metricsPort !== endpointPort) {
          hookLog2(
            HOOK_FILE2,
            null,
            "warn",
            `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT points at port ${metricsPort} but the logs endpoint uses ${endpointPort} — only one port is bound, so metrics will not be captured`,
            cwd
          );
        }
        const tracesPort = parseEndpointPort(source.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT, OTEL_TRACES_ENDPOINT_RE);
        if (warn && tracesPort !== null && tracesPort !== endpointPort) {
          hookLog2(
            HOOK_FILE2,
            null,
            "warn",
            `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT points at port ${tracesPort} but the logs endpoint uses ${endpointPort} — only one port is bound, so traces will not be captured`,
            cwd
          );
        }
        return endpointPort;
      }
      if (configPort !== null) return configPort;
      return OTEL_FALLBACK_PORT;
    }
    function userScopeLogsEndpointPort(source) {
      let fromUser = null;
      try {
        const parsed = JSON.parse(fs2.readFileSync(path.join(claudeConfigDir(source), "settings.json"), "utf8"));
        const env = parsed && typeof parsed === "object" && parsed.env && typeof parsed.env === "object" ? parsed.env : null;
        if (env) fromUser = parseEndpointPort(env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, OTEL_LOGS_ENDPOINT_RE);
      } catch {
      }
      if (fromUser !== null) return fromUser;
      return parseEndpointPort(source.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, OTEL_LOGS_ENDPOINT_RE);
    }
    function resolveOtelPort2(config, env = process.env, cwd = null, opts = {}) {
      const source = env || {};
      const warn = opts.warn !== false;
      const sessionId = typeof opts.sessionId === "string" && opts.sessionId ? opts.sessionId : null;
      const portFile = readPortFile(opts.homeDir ? { homeDir: opts.homeDir } : {});
      if (portFile) {
        const port = portFile.port;
        if (warn) {
          const userPort = userScopeLogsEndpointPort(source);
          if (userPort !== null && userPort !== port && claimSessionWarning(sessionId, "port-mismatch", cwd)) {
            hookLog2(
              HOOK_FILE2,
              sessionId,
              "warn",
              `otel port-mismatch: the user-scope OTEL_EXPORTER_OTLP_LOGS_ENDPOINT points at port ${userPort} but the shared receiver port (~/.artisyn/otel/port.json) is ${port} — re-run the log-hub installer "upgrade", then restart Claude Code`,
              cwd
            );
          }
        }
        return { mode: "shared", port };
      }
      if (warn && claimSessionWarning(sessionId, "legacy-receiver", cwd)) {
        hookLog2(
          HOOK_FILE2,
          sessionId,
          "warn",
          "otel: ~/.artisyn/otel/port.json is missing — using the per-project OTEL receiver; run the log-hub installer to enable the shared receiver",
          cwd
        );
      }
      return { mode: "legacy", port: resolveLegacyOtelPort(config, source, cwd, warn) };
    }
    var OTEL_ZERO_MEANS_DEFAULT_KEYS = [
      "otelReceiverIdleTimeoutMs",
      "otelReceiverMaxBodyKb",
      "otelRetentionDays"
    ];
    function resolveOtelNumber(config, key) {
      const fallback = CONFIG_DEFAULTS[key];
      const value = config ? config[key] : void 0;
      if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
      return fallback;
    }
    function isCompactJson(config) {
      return !!(config && config.jsonCompact === true);
    }
    module2.exports = {
      loadConfig: loadConfig2,
      resolveTelemetryDir: resolveTelemetryDir2,
      resolveOtelDir,
      resolveOtelPort: resolveOtelPort2,
      resolveOtelNumber,
      isCompactJson,
      CONFIG_DEFAULTS,
      coerceConfigValue,
      OTEL_FALLBACK_PORT,
      OTEL_ZERO_MEANS_DEFAULT_KEYS
    };
  }
});

// hook/.claude/telemetry_tool/write-telemetry.js
var require_write_telemetry = __commonJS({
  "hook/.claude/telemetry_tool/write-telemetry.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path = require("path");
    var HOOK_SERVICE_ENV_VAR = "ARTISYN_HOOK_SERVICE";
    var LOCK_SUFFIX = ".lock";
    var LOCK_WAIT_MS = 3e3;
    var LOCK_STALE_MS = 2e3;
    var LOCK_RETRY_MS = 5;
    function writeTelemetry2(event, telemetryDir, opts = {}) {
      if (!opts || typeof opts !== "object") opts = {};
      if ((process.env[HOOK_SERVICE_ENV_VAR] || "").trim() !== "") return false;
      fs2.mkdirSync(telemetryDir, { recursive: true });
      const sessionId = event.session_id || "unknown-session";
      const filepath = path.join(telemetryDir, `${sessionId}.jsonl`);
      const lockPath = `${filepath}${LOCK_SUFFIX}`;
      const locked = acquireLock(
        lockPath,
        opts.lockWaitMs ?? LOCK_WAIT_MS,
        opts.lockStaleMs ?? LOCK_STALE_MS
      );
      try {
        fs2.appendFileSync(filepath, serializeEvent(event, opts.compact !== false) + "\n", "utf8");
      } finally {
        if (locked) {
          try {
            fs2.unlinkSync(lockPath);
          } catch {
          }
        }
      }
      return true;
    }
    function serializeEvent(event, compact) {
      if (compact) return JSON.stringify(event);
      return JSON.stringify(event, null, 1).replace(/\n */g, " ");
    }
    function acquireLock(lockPath, waitMs, staleMs) {
      const deadline = Date.now() + waitMs;
      for (; ; ) {
        try {
          fs2.closeSync(fs2.openSync(lockPath, "wx"));
          return true;
        } catch (err) {
          if (!["EEXIST", "EPERM", "EBUSY"].includes(err && err.code)) return false;
        }
        breakStaleLock(lockPath, staleMs);
        if (Date.now() >= deadline) return false;
        sleepSync(LOCK_RETRY_MS);
      }
    }
    function breakStaleLock(lockPath, staleMs) {
      try {
        if (Date.now() - fs2.statSync(lockPath).mtimeMs > staleMs) fs2.unlinkSync(lockPath);
      } catch {
      }
    }
    function sleepSync(ms) {
      try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      } catch {
        const end = Date.now() + ms;
        while (Date.now() < end) {
        }
      }
    }
    module2.exports = { writeTelemetry: writeTelemetry2, serializeEvent, HOOK_SERVICE_ENV_VAR, LOCK_SUFFIX };
  }
});

// hook/.claude/telemetry_tool/process-marker.js
var require_process_marker = __commonJS({
  "hook/.claude/telemetry_tool/process-marker.js"(exports2, module2) {
    "use strict";
    var { spawnSync } = require("child_process");
    var MARKER_PREFIX = "ARTISYN_PROC_";
    function buildProcessMarkerEnv(role, meta = {}) {
      const now = /* @__PURE__ */ new Date();
      const env = {
        [`${MARKER_PREFIX}ROLE`]: String(role || "unknown"),
        // Both forms on purpose: the ISO string is what a human reads out of a process listing, the
        // epoch is what a cleanup script does age arithmetic on without parsing dates.
        [`${MARKER_PREFIX}STARTED_AT`]: now.toISOString(),
        [`${MARKER_PREFIX}STARTED_EPOCH_MS`]: String(now.getTime()),
        // The spawning process, not the child: a leaked child's own PID is already visible in any
        // process listing, whereas the launcher it outlived is exactly what you cannot recover later.
        [`${MARKER_PREFIX}PARENT_PID`]: String(process.pid)
      };
      if (meta.hookFile) env[`${MARKER_PREFIX}PARENT_SCRIPT`] = String(meta.hookFile);
      if (meta.sessionId) env[`${MARKER_PREFIX}SESSION_ID`] = String(meta.sessionId);
      if (meta.hookVersion) env[`${MARKER_PREFIX}HOOK_VERSION`] = String(meta.hookVersion);
      return env;
    }
    function killProcessTree(child) {
      if (!child) return;
      const pid = child.pid;
      try {
        child.kill();
      } catch {
      }
      if (process.platform !== "win32" || !pid) return;
      try {
        spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
          timeout: 5e3
        });
      } catch {
      }
    }
    module2.exports = { buildProcessMarkerEnv, killProcessTree, MARKER_PREFIX };
  }
});

// hook/.claude/telemetry_tool/spawn-hidden.js
var require_spawn_hidden = __commonJS({
  "hook/.claude/telemetry_tool/spawn-hidden.js"(exports2, module2) {
    "use strict";
    var { spawn } = require("child_process");
    var path = require("path");
    var { buildProcessMarkerEnv } = require_process_marker();
    function spawnDetachedHidden(scriptPath, argv, opts = {}) {
      const markers = buildProcessMarkerEnv(
        opts.role || path.basename(scriptPath, ".js"),
        { sessionId: opts.sessionId || null, hookFile: "spawn-hidden.js" }
      );
      const child = spawn(process.execPath, [scriptPath, ...argv], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        // Callers pass `Object.assign({}, process.env, {…})`, a superset of what would be inherited;
        // defaulting to `process.env` keeps today's behaviour for callers that pass no env at all.
        env: Object.assign({}, opts.env || process.env, markers),
        // Omitted unless set, so the child inherits this process's cwd exactly as before.
        ...opts.cwd ? { cwd: opts.cwd } : {}
      });
      child.on("error", (err) => {
        if (opts.onError) opts.onError(err, { stage: "direct" });
      });
      if (opts.onSpawned) opts.onSpawned({ launcher: "direct", pid: child.pid });
      child.unref();
    }
    module2.exports = { spawnDetachedHidden };
  }
});

// hook/.claude/telemetry_tool/otel-restart.js
var require_otel_restart = __commonJS({
  "hook/.claude/telemetry_tool/otel-restart.js"(exports2, module2) {
    "use strict";
    var http = require("http");
    var net = require("net");
    var { spawnSync } = require("child_process");
    var SHUTDOWN_PATH = "/artisyn/shutdown";
    var SHUTDOWN_TIMEOUT_MS = 2e3;
    var SHUTDOWN_GRACE_MS = 3e3;
    var GRACE_POLL_INTERVAL_MS = 300;
    var PORT_PROBE_TIMEOUT_MS = 1e3;
    var PORT_FREE_RETRIES = 3;
    var PORT_FREE_RETRY_INTERVAL_MS = 3e3;
    var FIND_PID_TIMEOUT_MS = 3e3;
    var KILL_TIMEOUT_MS = 3e3;
    function parseNetstatPid(output, port) {
      if (typeof output !== "string" || !output) return null;
      const suffix = `:${port}`;
      for (const rawLine of output.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || !/^TCP/i.test(line)) continue;
        const cols = line.split(/\s+/);
        if (cols.length < 4) continue;
        const localAddr = cols[1];
        const state = cols[cols.length - 2];
        if (!localAddr || !localAddr.endsWith(suffix)) continue;
        if (state !== "LISTENING") continue;
        const pid = Number(cols[cols.length - 1]);
        if (Number.isInteger(pid) && pid > 0) return pid;
      }
      return null;
    }
    function parseLsofPid(output) {
      if (typeof output !== "string" || !output) return null;
      for (const rawLine of output.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const pid = Number(line);
        return Number.isInteger(pid) && pid > 0 ? pid : null;
      }
      return null;
    }
    function findPidOnPort(port) {
      try {
        if (process.platform === "win32") {
          const result2 = spawnSync("netstat", ["-ano", "-p", "tcp"], {
            windowsHide: true,
            timeout: FIND_PID_TIMEOUT_MS,
            encoding: "utf8"
          });
          if (!result2 || result2.error || typeof result2.stdout !== "string") return null;
          return parseNetstatPid(result2.stdout, port);
        }
        const result = spawnSync("lsof", ["-i", `tcp:${port}`, "-sTCP:LISTEN", "-t"], {
          windowsHide: true,
          timeout: FIND_PID_TIMEOUT_MS,
          encoding: "utf8"
        });
        if (!result || result.error || typeof result.stdout !== "string") return null;
        return parseLsofPid(result.stdout);
      } catch {
        return null;
      }
    }
    function killPid(pid) {
      if (process.platform === "win32") {
        try {
          spawnSync("taskkill", ["/PID", String(pid), "/F"], {
            windowsHide: true,
            timeout: KILL_TIMEOUT_MS
          });
        } catch {
        }
        return;
      }
      try {
        process.kill(pid, "SIGKILL");
      } catch {
      }
    }
    function postShutdown(port, gitRoot, sessionId, timeoutMs) {
      return new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        let body;
        let req;
        try {
          body = Buffer.from(JSON.stringify({ gitRoot, sessionId: sessionId || null }), "utf8");
          req = http.request({
            host: "127.0.0.1",
            port,
            path: SHUTDOWN_PATH,
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Content-Length": body.length
            }
          }, (res) => {
            res.on("data", () => {
            });
            res.on("error", () => finish(null));
            res.on("end", () => {
              finish({ status: res.statusCode, ok: res.statusCode === 200 });
            });
          });
        } catch {
          finish(null);
          return;
        }
        req.on("error", () => finish(null));
        req.setTimeout(timeoutMs || SHUTDOWN_TIMEOUT_MS, () => {
          try {
            req.destroy();
          } catch {
          }
          finish(null);
        });
        req.end(body);
      });
    }
    function isPortOccupied(port, timeoutMs) {
      return new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        let socket;
        try {
          socket = net.connect({ host: "127.0.0.1", port });
        } catch {
          finish(false);
          return;
        }
        socket.setTimeout(timeoutMs || PORT_PROBE_TIMEOUT_MS);
        socket.on("connect", () => {
          finish(true);
          try {
            socket.destroy();
          } catch {
          }
        });
        socket.on("timeout", () => {
          finish(false);
          try {
            socket.destroy();
          } catch {
          }
        });
        socket.on("error", () => {
          finish(false);
        });
      });
    }
    function sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }
    async function stopReceiverAndWait(port, gitRoot, sessionId, opts) {
      const { sendShutdown, ...timing } = opts || {};
      const o = Object.assign({
        shutdownTimeoutMs: SHUTDOWN_TIMEOUT_MS,
        graceMs: SHUTDOWN_GRACE_MS,
        gracePollIntervalMs: GRACE_POLL_INTERVAL_MS,
        portFreeRetries: PORT_FREE_RETRIES,
        portFreeRetryIntervalMs: PORT_FREE_RETRY_INTERVAL_MS
      }, timing);
      const response = typeof sendShutdown === "function" ? await Promise.resolve().then(() => sendShutdown()).catch(() => null) : await postShutdown(port, gitRoot, sessionId, o.shutdownTimeoutMs);
      if (!response) return { stopped: false, reason: "transport-error" };
      if (response.status === 409) return { stopped: false, reason: "owner-mismatch" };
      if (response.status !== 200) return { stopped: false, reason: `unexpected-status-${response.status}` };
      const graceDeadline = Date.now() + o.graceMs;
      let occupied = await isPortOccupied(port);
      while (occupied && Date.now() < graceDeadline) {
        await sleep(o.gracePollIntervalMs);
        occupied = await isPortOccupied(port);
      }
      if (occupied) {
        const pid = findPidOnPort(port);
        if (pid !== null) killPid(pid);
      }
      for (let attempt = 0; attempt < o.portFreeRetries; attempt++) {
        if (!await isPortOccupied(port)) return { stopped: true };
        if (attempt < o.portFreeRetries - 1) await sleep(o.portFreeRetryIntervalMs);
      }
      return { stopped: false, reason: "port-still-occupied" };
    }
    module2.exports = {
      stopReceiverAndWait,
      findPidOnPort,
      postShutdown,
      isPortOccupied,
      parseNetstatPid,
      parseLsofPid,
      SHUTDOWN_PATH,
      SHUTDOWN_TIMEOUT_MS,
      SHUTDOWN_GRACE_MS,
      GRACE_POLL_INTERVAL_MS,
      PORT_FREE_RETRIES,
      PORT_FREE_RETRY_INTERVAL_MS
    };
  }
});

// hook/.claude/telemetry_tool/managed-settings.js
var require_managed_settings = __commonJS({
  "hook/.claude/telemetry_tool/managed-settings.js"(exports2, module2) {
    "use strict";
    var childProcess = require("child_process");
    var fs2 = require("fs");
    var os = require("os");
    var path = require("path");
    var OS_POLICY_TIMEOUT_MS = 1500;
    var MANAGED_FILE_NAME = "managed-settings.json";
    var REMOTE_SETTINGS_FILE_NAME = "remote-settings.json";
    var WIN_POLICY_KEY_SUFFIX = "SOFTWARE\\Policies\\ClaudeCode";
    var DARWIN_POLICY_PLIST = "/Library/Managed Preferences/com.anthropic.claudecode.plist";
    var SIGNALS = ["logs", "metrics", "spans"];
    var SIGNAL_ENDPOINT_KEYS = {
      logs: "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
      metrics: "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
      spans: "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"
    };
    var SIGNAL_EXPORTER_KEYS = {
      logs: "OTEL_LOGS_EXPORTER",
      metrics: "OTEL_METRICS_EXPORTER",
      spans: "OTEL_TRACES_EXPORTER"
    };
    var GENERIC_ENDPOINT_KEY = "OTEL_EXPORTER_OTLP_ENDPOINT";
    var ENABLE_TELEMETRY_KEY = "CLAUDE_CODE_ENABLE_TELEMETRY";
    function isOtelKey(key) {
      return key === ENABLE_TELEMETRY_KEY || key.startsWith("OTEL_");
    }
    function otelEnvOf(settings) {
      const env = settings && typeof settings === "object" ? settings.env : null;
      const out = {};
      if (!env || typeof env !== "object" || Array.isArray(env)) return out;
      for (const [key, value] of Object.entries(env)) {
        if (!isOtelKey(key)) continue;
        if (typeof value === "string") out[key] = value;
        else if (typeof value === "number" || typeof value === "boolean") out[key] = String(value);
      }
      return out;
    }
    function parseObject(text) {
      try {
        const parsed = JSON.parse(text);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    function readSettingsFile(file) {
      try {
        return parseObject(fs2.readFileSync(file, "utf8"));
      } catch {
        return null;
      }
    }
    function parseRegQueryOutput(output) {
      const match = /^\s*Settings\s+REG_(?:SZ|EXPAND_SZ)\s+(.*)$/m.exec(String(output || ""));
      return match ? parseObject(match[1].trim()) : null;
    }
    function readWindowsPolicy(hive) {
      try {
        const output = childProcess.execFileSync("reg", ["query", `${hive}\\${WIN_POLICY_KEY_SUFFIX}`, "/v", "Settings"], {
          encoding: "utf8",
          timeout: OS_POLICY_TIMEOUT_MS,
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"]
        });
        return parseRegQueryOutput(output);
      } catch {
        return null;
      }
    }
    function readDarwinPolicy() {
      try {
        if (!fs2.existsSync(DARWIN_POLICY_PLIST)) return null;
        const output = childProcess.execFileSync("plutil", ["-convert", "json", "-o", "-", DARWIN_POLICY_PLIST], {
          encoding: "utf8",
          timeout: OS_POLICY_TIMEOUT_MS,
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"]
        });
        return parseObject(output);
      } catch {
        return null;
      }
    }
    function managedFilePath(platform, env) {
      const override = typeof env.ARTISYN_MANAGED_SETTINGS_DIR === "string" ? env.ARTISYN_MANAGED_SETTINGS_DIR.trim() : "";
      if (override) return path.join(path.resolve(override), MANAGED_FILE_NAME);
      if (platform === "win32") {
        const programFiles = (env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files").trim();
        return path.win32.join(programFiles, "ClaudeCode", MANAGED_FILE_NAME);
      }
      if (platform === "darwin") return path.posix.join("/Library/Application Support/ClaudeCode", MANAGED_FILE_NAME);
      if (platform === "linux") return path.posix.join("/etc/claude-code", MANAGED_FILE_NAME);
      return null;
    }
    function claudeDirFor(homeDir, env) {
      const custom = typeof env.CLAUDE_CONFIG_DIR === "string" ? env.CLAUDE_CONFIG_DIR.trim() : "";
      return custom ? path.resolve(custom) : path.join(homeDir || os.homedir(), ".claude");
    }
    function isFalsy(value) {
      if (typeof value !== "string") return false;
      const v = value.trim().toLowerCase();
      return v === "0" || v === "false";
    }
    function classifyManagedEnv(managedEnv) {
      const env = managedEnv || {};
      const allOff = isFalsy(env[ENABLE_TELEMETRY_KEY]);
      const disabledSignals = SIGNALS.filter((signal) => {
        if (allOff) return true;
        const exporter = env[SIGNAL_EXPORTER_KEYS[signal]];
        return typeof exporter === "string" && exporter.trim().toLowerCase() === "none";
      });
      const hasValue = (key) => typeof env[key] === "string" && env[key].trim() !== "";
      const pinnedSignals = SIGNALS.filter((signal) => !disabledSignals.includes(signal) && (hasValue(SIGNAL_ENDPOINT_KEYS[signal]) || hasValue(GENERIC_ENDPOINT_KEY)));
      return { pinnedSignals, disabledSignals };
    }
    function readManagedOtel(opts = {}) {
      const env = opts.env || process.env;
      const platform = opts.platform || process.platform;
      const override = typeof env.ARTISYN_MANAGED_SETTINGS_DIR === "string" && env.ARTISYN_MANAGED_SETTINGS_DIR.trim() !== "";
      const sources = [];
      const add = (kind, label, settings) => {
        try {
          if (!settings) return;
          const otel = otelEnvOf(settings);
          if (Object.keys(otel).length > 0) sources.push({ kind, label, env: otel });
        } catch {
        }
      };
      add(
        "remote",
        `${REMOTE_SETTINGS_FILE_NAME} (server-managed)`,
        readSettingsFile(path.join(claudeDirFor(opts.homeDir, env), REMOTE_SETTINGS_FILE_NAME))
      );
      if (!override && platform === "win32") add("policy", "HKLM policy", readWindowsPolicy("HKLM"));
      if (!override && platform === "darwin") add("policy", "macOS managed preferences", readDarwinPolicy());
      const file = managedFilePath(platform, env);
      if (file) add("file", MANAGED_FILE_NAME, readSettingsFile(file));
      if (!override && platform === "win32") add("policy", "HKCU policy", readWindowsPolicy("HKCU"));
      const merged = {};
      for (const source of sources) {
        for (const [key, value] of Object.entries(source.env)) {
          if (!(key in merged)) merged[key] = value;
        }
      }
      return { sources, env: merged, ...classifyManagedEnv(merged) };
    }
    module2.exports = {
      OS_POLICY_TIMEOUT_MS,
      SIGNALS,
      SIGNAL_ENDPOINT_KEYS,
      SIGNAL_EXPORTER_KEYS,
      GENERIC_ENDPOINT_KEY,
      ENABLE_TELEMETRY_KEY,
      isOtelKey,
      otelEnvOf,
      parseRegQueryOutput,
      managedFilePath,
      classifyManagedEnv,
      readManagedOtel
    };
  }
});

// hook/.claude/telemetry_tool/user-otel-settings.js
var require_user_otel_settings = __commonJS({
  "hook/.claude/telemetry_tool/user-otel-settings.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs2 = require("fs");
    var path = require("path");
    var { SIGNALS, SIGNAL_ENDPOINT_KEYS, SIGNAL_EXPORTER_KEYS, GENERIC_ENDPOINT_KEY, readManagedOtel } = require_managed_settings();
    var { claudeConfigDir } = require_claude_config_dir();
    var { FORWARD_MODES, stateFilePath, readForward, readRepos } = require_user_state();
    function OTEL_ENV_KEYS(port) {
      return {
        CLAUDE_CODE_ENABLE_TELEMETRY: "1",
        OTEL_LOGS_EXPORTER: "otlp",
        OTEL_METRICS_EXPORTER: "otlp",
        OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
        OTEL_EXPORTER_OTLP_COMPRESSION: "none",
        OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${port}/v1/logs`,
        OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `http://127.0.0.1:${port}/v1/metrics`,
        OTEL_LOG_TOOL_DETAILS: "1",
        OTEL_METRIC_EXPORT_INTERVAL: "10000"
      };
    }
    var OTEL_ENDPOINT_KEYS = ["OTEL_EXPORTER_OTLP_LOGS_ENDPOINT", "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT"];
    function OTEL_TRACE_ENV_KEYS(port) {
      return {
        CLAUDE_CODE_ENHANCED_TELEMETRY_BETA: "1",
        OTEL_TRACES_EXPORTER: "otlp",
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `http://127.0.0.1:${port}/v1/traces`
      };
    }
    var OTEL_TRACE_ENDPOINT_KEY = "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT";
    var OTEL_PORT_MIN = 25e3;
    var OTEL_PORT_MAX = 65535;
    var OTEL_LOOPBACK_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/(?:logs|metrics|traces)$/;
    var ALL_OTEL_ENDPOINT_KEYS = [...OTEL_ENDPOINT_KEYS, OTEL_TRACE_ENDPOINT_KEY];
    var ALL_OTEL_EXPECTED_VALUES = { ...OTEL_ENV_KEYS(0), ...OTEL_TRACE_ENV_KEYS(0) };
    function isPlainObject(value) {
      return !!value && typeof value === "object" && !Array.isArray(value);
    }
    function isOtelEndpointKey(key) {
      return ALL_OTEL_ENDPOINT_KEYS.includes(key);
    }
    var hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
    function isArtisynOwnedOtelValue(key, env, ownedPorts) {
      if (isOtelEndpointKey(key)) {
        const value = env[key];
        if (typeof value !== "string") return false;
        const match = OTEL_LOOPBACK_ENDPOINT_RE.exec(value);
        if (!match) return false;
        const port = Number(match[1]);
        return port >= OTEL_PORT_MIN && port <= OTEL_PORT_MAX || ownedPorts.has(port);
      }
      const expected = ALL_OTEL_EXPECTED_VALUES[key];
      if (expected === void 0 || env[key] !== expected) return false;
      return ALL_OTEL_ENDPOINT_KEYS.every(
        (endpointKey) => env[endpointKey] === void 0 || isArtisynOwnedOtelValue(endpointKey, env, ownedPorts)
      );
    }
    function otelEndpointPortLabel(value) {
      const match = typeof value === "string" ? OTEL_LOOPBACK_ENDPOINT_RE.exec(value) : null;
      return match ? match[1] : String(value);
    }
    function mergeOwnedOtelKey(env, key, desired, ownedPorts) {
      const present = hasOwn(env, key);
      if (isOtelEndpointKey(key)) {
        if (!present) return { action: "set" };
        if (!isArtisynOwnedOtelValue(key, env, ownedPorts)) return { action: "keep" };
        if (env[key] === desired) return { action: "unchanged" };
        return { action: "set", rewrite: `${key}: ${otelEndpointPortLabel(env[key])} → ${otelEndpointPortLabel(desired)}` };
      }
      if (!present) return { action: "set" };
      return env[key] === desired ? { action: "unchanged" } : { action: "keep" };
    }
    function mergeUserOtelEnv(env, desired, ownedPorts, stripKeys = []) {
      const next = { ...env };
      const rewritten = [];
      const kept = [];
      const stripped = [];
      for (const key of stripKeys) {
        if (hasOwn(env, key) && isArtisynOwnedOtelValue(key, env, ownedPorts)) {
          delete next[key];
          stripped.push(key);
        }
      }
      for (const [key, value] of Object.entries(desired)) {
        const decision = mergeOwnedOtelKey(env, key, value, ownedPorts);
        if (decision.action === "set") {
          next[key] = value;
          if (decision.rewrite) rewritten.push(decision.rewrite);
        } else if (decision.action === "keep") {
          kept.push(key);
        }
      }
      return { env: next, rewritten, kept, stripped };
    }
    function userSettingsPath(env = process.env) {
      return path.join(claudeConfigDir(env), "settings.json");
    }
    function userSettingsLabel(env = process.env) {
      const custom = typeof env.CLAUDE_CONFIG_DIR === "string" ? env.CLAUDE_CONFIG_DIR.trim() : "";
      return custom ? "$CLAUDE_CONFIG_DIR/settings.json" : "~/.claude/settings.json";
    }
    function userSettingsBackupPath(settingsPath) {
      return `${settingsPath}.artisyn-bak`;
    }
    function readUserSettings(settingsPath) {
      let raw;
      try {
        raw = fs2.readFileSync(settingsPath, "utf8");
      } catch (err) {
        if (err && err.code === "ENOENT") return { valid: true, settingsPath, existing: {}, raw: null };
        return { valid: false, settingsPath, existing: {}, raw: null };
      }
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = void 0;
      }
      if (!isPlainObject(parsed)) return { valid: false, settingsPath, existing: {}, raw };
      return { valid: true, settingsPath, existing: parsed, raw };
    }
    function validateUserSettingsShape(settings) {
      const problems = [];
      const env = settings.env;
      if (env !== void 0) {
        if (!isPlainObject(env)) {
          problems.push('"env" must be an object');
        } else {
          for (const [key, value] of Object.entries(env)) {
            if (typeof value !== "string") problems.push(`"env.${key}" must be a string (got ${Array.isArray(value) ? "array" : typeof value})`);
          }
        }
      }
      const hooks = settings.hooks;
      if (hooks !== void 0) {
        if (!isPlainObject(hooks)) {
          problems.push('"hooks" must be an object');
        } else {
          for (const [event, entries] of Object.entries(hooks)) {
            if (!Array.isArray(entries)) problems.push(`"hooks.${event}" must be an array`);
          }
        }
      }
      if (settings.otelHeadersHelper !== void 0 && typeof settings.otelHeadersHelper !== "string") {
        problems.push('"otelHeadersHelper" must be a string');
      }
      if (settings._artisynOtel !== void 0 && !isPlainObject(settings._artisynOtel)) {
        problems.push('"_artisynOtel" must be an object');
      }
      return problems;
    }
    function atomicWriteText(file, content) {
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      try {
        fs2.mkdirSync(path.dirname(file), { recursive: true, mode: 448 });
        fs2.writeFileSync(tmp, content, { encoding: "utf8", mode: 384 });
        fs2.renameSync(tmp, file);
      } catch (err) {
        try {
          fs2.unlinkSync(tmp);
        } catch {
        }
        throw err;
      }
    }
    function writeUserSettings(read, next) {
      const problems = validateUserSettingsShape(next);
      if (problems.length > 0) throw new Error(`the merged settings would have values of the wrong type: ${problems.join("; ")}`);
      const serialized = JSON.stringify(next, null, 2) + "\n";
      if (read.raw !== null && serialized === read.raw) return false;
      if (read.raw === null && Object.keys(next).length === 0) return false;
      if (read.raw !== null) atomicWriteText(userSettingsBackupPath(read.settingsPath), read.raw);
      atomicWriteText(read.settingsPath, serialized);
      return true;
    }
    var USER_ENSURE_HOOK_MARKER = ".artisyn/otel/bin/otel-ensure-receiver.js";
    var USER_ENSURE_HOOK_TIMEOUT_S = 5;
    function isUserEnsureHookCommand(command) {
      return typeof command === "string" && command.replace(/\\/g, "/").includes(USER_ENSURE_HOOK_MARKER);
    }
    function userEnsureHookCommand(scriptPath) {
      return `node "${scriptPath.replace(/\\/g, "/")}"`;
    }
    function hooksHaveUserEnsureHook(hooks) {
      if (!isPlainObject(hooks)) return false;
      for (const matcherEntries of Object.values(hooks)) {
        if (!Array.isArray(matcherEntries)) continue;
        for (const matcherEntry of matcherEntries) {
          const hooksArr = isPlainObject(matcherEntry) ? matcherEntry.hooks : void 0;
          if (!Array.isArray(hooksArr)) continue;
          if (hooksArr.some((hook) => isPlainObject(hook) && isUserEnsureHookCommand(hook.command))) return true;
        }
      }
      return false;
    }
    function hooksHaveExactCommand(hooks, command) {
      const entries = hooks.SessionStart;
      if (!Array.isArray(entries)) return false;
      let found = 0;
      for (const entry of entries) {
        const hooksArr = isPlainObject(entry) ? entry.hooks : void 0;
        if (!Array.isArray(hooksArr)) continue;
        for (const hook of hooksArr) {
          if (isPlainObject(hook) && isUserEnsureHookCommand(hook.command)) {
            if (hook.command !== command) return false;
            found++;
          }
        }
      }
      return found === 1 && Object.entries(hooks).every(([event, list]) => event === "SessionStart" || !hooksHaveUserEnsureHook({ [event]: list }));
    }
    function removeUserEnsureHook(hooks) {
      const result = {};
      for (const [eventName, matcherEntries] of Object.entries(hooks)) {
        if (!Array.isArray(matcherEntries)) {
          result[eventName] = matcherEntries;
          continue;
        }
        const pruned = matcherEntries.map((matcherEntry) => {
          if (!isPlainObject(matcherEntry) || !Array.isArray(matcherEntry.hooks)) return matcherEntry;
          const kept = matcherEntry.hooks.filter((hook) => !(isPlainObject(hook) && isUserEnsureHookCommand(hook.command)));
          return { ...matcherEntry, hooks: kept };
        }).filter((matcherEntry) => !isPlainObject(matcherEntry) || !Array.isArray(matcherEntry.hooks) || matcherEntry.hooks.length > 0);
        if (pruned.length > 0) result[eventName] = pruned;
      }
      return Object.keys(result).length > 0 ? result : void 0;
    }
    function withUserEnsureHook(settings, want, scriptPath) {
      const hooks = settings.hooks;
      if (hooks !== void 0 && !isPlainObject(hooks)) return settings;
      if (want && isPlainObject(hooks) && hooksHaveExactCommand(hooks, userEnsureHookCommand(scriptPath))) return settings;
      const next = { ...settings };
      const cleaned = isPlainObject(hooks) ? removeUserEnsureHook(hooks) : void 0;
      if (!want) {
        if (cleaned) next.hooks = cleaned;
        else delete next.hooks;
        return next;
      }
      const base = cleaned || {};
      const sessionStart = Array.isArray(base.SessionStart) ? base.SessionStart : [];
      next.hooks = {
        ...base,
        SessionStart: [
          ...sessionStart,
          { hooks: [{ type: "command", command: userEnsureHookCommand(scriptPath), timeout: USER_ENSURE_HOOK_TIMEOUT_S }] }
        ]
      };
      return next;
    }
    var EXISTING_CHOICES = ["proxy", "keep", "replace"];
    var SIGNAL_PATHS = { logs: "logs", metrics: "metrics", spans: "traces" };
    var SIGNAL_KEY_PARTS = { logs: "LOGS", metrics: "METRICS", spans: "TRACES" };
    var GENERIC_PROTOCOL_KEY = "OTEL_EXPORTER_OTLP_PROTOCOL";
    var GENERIC_HEADERS_KEY = "OTEL_EXPORTER_OTLP_HEADERS";
    var HEADERS_HELPER_KEY = "otelHeadersHelper";
    var signalKey = (signal, suffix) => `OTEL_EXPORTER_OTLP_${SIGNAL_KEY_PARTS[signal]}_${suffix}`;
    var protocolKey = (signal) => signalKey(signal, "PROTOCOL");
    var headersKey = (signal) => signalKey(signal, "HEADERS");
    var CONNECTION_SUFFIXES = ["ENDPOINT", "PROTOCOL", "HEADERS", "COMPRESSION", "CERTIFICATE", "CLIENT_KEY", "CLIENT_CERTIFICATE", "TIMEOUT"];
    var FOREIGN_RELATED_KEYS = [
      ...CONNECTION_SUFFIXES.map((s) => `OTEL_EXPORTER_OTLP_${s}`),
      ...SIGNALS.flatMap((signal) => CONNECTION_SUFFIXES.map((s) => signalKey(signal, s))),
      ...SIGNALS.map((signal) => SIGNAL_EXPORTER_KEYS[signal])
    ];
    var TAKEOVER_KEYS = [
      GENERIC_ENDPOINT_KEY,
      GENERIC_PROTOCOL_KEY,
      ...SIGNALS.map((s) => SIGNAL_ENDPOINT_KEYS[s]),
      ...SIGNALS.map(protocolKey)
    ];
    var HEADER_KEYS = [GENERIC_HEADERS_KEY, ...SIGNALS.map(headersKey)];
    var CONNECTION_ENDPOINT_KEYS = [GENERIC_ENDPOINT_KEY, ...SIGNALS.map((s) => SIGNAL_ENDPOINT_KEYS[s])];
    function isHeaderKey(key) {
      return key === HEADERS_HELPER_KEY || /_HEADERS$/.test(key);
    }
    var GENERIC_LOOPBACK_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/?$/;
    function isOwned(key, env, ownedPorts) {
      if (key === GENERIC_ENDPOINT_KEY) {
        const match = typeof env[key] === "string" ? GENERIC_LOOPBACK_RE.exec(env[key]) : null;
        if (!match) return false;
        const port = Number(match[1]);
        return port >= OTEL_PORT_MIN && port <= OTEL_PORT_MAX || ownedPorts.has(port);
      }
      if (!isArtisynOwnedOtelValue(key, env, ownedPorts)) return false;
      return isOtelEndpointKey(key) || env[GENERIC_ENDPOINT_KEY] === void 0 || isOwned(GENERIC_ENDPOINT_KEY, env, ownedPorts);
    }
    var BACKED_UP_KEYS = /* @__PURE__ */ new Set([...FOREIGN_RELATED_KEYS, ...Object.keys(ALL_OTEL_EXPECTED_VALUES)]);
    function orderedEnv(env, order) {
      if (!order || order.length === 0) return env;
      const out = {};
      for (const key of order) if (hasOwn(env, key)) out[key] = env[key];
      for (const [key, value] of Object.entries(env)) if (!hasOwn(out, key)) out[key] = value;
      return out;
    }
    function toForwardFile(parsed) {
      if (!parsed) return null;
      const originalRaw = isPlainObject(parsed.original) ? parsed.original : {};
      const envRaw = isPlainObject(originalRaw.env) ? originalRaw.env : {};
      const env = {};
      for (const [k, v] of Object.entries(envRaw)) if (typeof v === "string") env[k] = v;
      const original = { env };
      if (typeof originalRaw.otelHeadersHelper === "string") original.otelHeadersHelper = originalRaw.otelHeadersHelper;
      if (Array.isArray(originalRaw.envOrder)) original.envOrder = originalRaw.envOrder.filter((k) => typeof k === "string");
      const signals = {};
      const signalsRaw = isPlainObject(parsed.signals) ? parsed.signals : {};
      for (const signal of SIGNALS) {
        const entry = signalsRaw[signal];
        if (isPlainObject(entry) && typeof entry.endpoint === "string") {
          signals[signal] = { endpoint: entry.endpoint, protocol: typeof entry.protocol === "string" ? entry.protocol : "http/json" };
        }
      }
      return {
        version: 1,
        mode: parsed.mode,
        fingerprint: typeof parsed.fingerprint === "string" ? parsed.fingerprint : null,
        signals,
        original,
        savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : ""
      };
    }
    var appliedMode = (stored) => !!stored && (stored.mode === "proxy" || stored.mode === "replace");
    var sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
    function computeFingerprint(view, helper) {
      const canonical = Object.keys(view).sort().map((key) => {
        const { value, source } = view[key];
        return [key, source, isHeaderKey(key) ? sha256(value) : value];
      });
      return sha256(JSON.stringify({ keys: canonical, helper: helper === null ? null : sha256(helper) }));
    }
    var stringOf = (value) => typeof value === "string" && value.trim() !== "" ? value : void 0;
    function detectForeignOtel(input) {
      const userEnv = isPlainObject(input.userSettings.env) ? input.userSettings.env : {};
      const stored = appliedMode(input.stored) ? input.stored : null;
      const view = {};
      for (const key of FOREIGN_RELATED_KEYS) {
        const userValue = stringOf(userEnv[key]);
        if (userValue !== void 0 && !isOwned(key, userEnv, input.ownedPorts)) {
          view[key] = { value: userValue, source: "user" };
          continue;
        }
        const original2 = stored ? stringOf(stored.original.env[key]) : void 0;
        if (original2 !== void 0) {
          view[key] = { value: original2, source: "user" };
          continue;
        }
        if (hasOwn(userEnv, key)) continue;
        const envValue = stringOf(input.processEnv[key]);
        if (envValue !== void 0 && !isOwned(key, input.processEnv, input.ownedPorts)) {
          view[key] = { value: envValue, source: "env" };
        }
      }
      const helper = stringOf(input.userSettings[HEADERS_HELPER_KEY]) || (stored && stored.original.otelHeadersHelper !== void 0 ? stored.original.otelHeadersHelper : null);
      const lookup = (key) => {
        if (view[key]) return view[key].value;
        const fromUser = stringOf(userEnv[key]);
        if (fromUser !== void 0) return fromUser;
        const fromEnv = stringOf(input.processEnv[key]);
        return fromEnv !== void 0 ? fromEnv : null;
      };
      const signals = [];
      for (const signal of SIGNALS) {
        const perKey = SIGNAL_ENDPOINT_KEYS[signal];
        let endpoint = null;
        let source = "user";
        const userPerKeyShadows = hasOwn(userEnv, perKey) && !(stored && isOwned(perKey, userEnv, input.ownedPorts));
        if (view[perKey]) {
          endpoint = view[perKey].value;
          source = view[perKey].source;
        } else if (!userPerKeyShadows && !stringOf(input.processEnv[perKey]) && view[GENERIC_ENDPOINT_KEY]) {
          endpoint = `${view[GENERIC_ENDPOINT_KEY].value.trim().replace(/\/+$/, "")}/v1/${SIGNAL_PATHS[signal]}`;
          source = view[GENERIC_ENDPOINT_KEY].source;
        }
        if (endpoint === null) continue;
        const exporter = lookup(SIGNAL_EXPORTER_KEYS[signal]);
        const perProtocol = lookup(protocolKey(signal));
        signals.push({
          signal,
          endpoint,
          source,
          protocol: perProtocol !== null ? perProtocol : lookup(GENERIC_PROTOCOL_KEY),
          headers: !!(view[headersKey(signal)] || view[GENERIC_HEADERS_KEY] || helper),
          exporter,
          exported: !!exporter && exporter.split(",").some((e) => e.trim().toLowerCase() === "otlp")
        });
      }
      const reconstructed = !!stored && !SIGNALS.some((s) => {
        const key = SIGNAL_ENDPOINT_KEYS[s];
        return stringOf(userEnv[key]) !== void 0 && !isOwned(key, userEnv, input.ownedPorts);
      }) && !(stringOf(userEnv[GENERIC_ENDPOINT_KEY]) && !isOwned(GENERIC_ENDPOINT_KEY, userEnv, input.ownedPorts));
      let original;
      if (reconstructed && stored) {
        original = { env: { ...stored.original.env } };
        if (stored.original.otelHeadersHelper !== void 0) original.otelHeadersHelper = stored.original.otelHeadersHelper;
        if (stored.original.envOrder !== void 0) original.envOrder = [...stored.original.envOrder];
      } else {
        const env = {};
        for (const key of Object.keys(userEnv)) {
          if (!BACKED_UP_KEYS.has(key)) continue;
          const value = userEnv[key];
          if (typeof value !== "string") continue;
          if ((isOtelEndpointKey(key) || key === GENERIC_ENDPOINT_KEY) && isOwned(key, userEnv, input.ownedPorts)) continue;
          env[key] = value;
        }
        original = { env, envOrder: Object.keys(userEnv) };
        const currentHelper = stringOf(input.userSettings[HEADERS_HELPER_KEY]);
        if (currentHelper !== void 0) original.otelHeadersHelper = currentHelper;
      }
      return {
        present: signals.length > 0,
        signals,
        view,
        helper,
        fingerprint: computeFingerprint(view, helper),
        original,
        reconstructed
      };
    }
    function isIncompatibleProtocol(protocol) {
      const p = (protocol || "").trim().toLowerCase();
      return p === "grpc" || p === "http/protobuf";
    }
    function incompatibleSignals(foreign) {
      return foreign.signals.filter((s) => s.exported && isIncompatibleProtocol(s.protocol));
    }
    function detectedForwardSignals(foreign) {
      const out = {};
      for (const s of foreign.signals) {
        if (s.exported) out[s.signal] = { endpoint: s.endpoint, protocol: s.protocol || "http/json" };
      }
      return out;
    }
    function streamChangesLine(traces) {
      const keys = OTEL_ENV_KEYS(0);
      const added = [
        `OTEL_LOG_TOOL_DETAILS=${keys.OTEL_LOG_TOOL_DETAILS} (tool details in events)`,
        `OTEL_METRIC_EXPORT_INTERVAL=${keys.OTEL_METRIC_EXPORT_INTERVAL} ms`,
        ...traces ? ["traces (CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1)"] : []
      ];
      return `Log Hub adds to the exported stream: ${added.join(", ")}. Nothing is removed.`;
    }
    function prepareTakeover(settings, mode, foreign, port) {
      const env = isPlainObject(settings.env) ? { ...settings.env } : {};
      const next = { ...settings };
      const removeKeys = mode === "replace" ? [...TAKEOVER_KEYS, ...HEADER_KEYS] : [...TAKEOVER_KEYS];
      for (const key of removeKeys) {
        if (hasOwn(foreign.original.env, key) && env[key] === foreign.original.env[key] && env[key] !== ALL_OTEL_EXPECTED_VALUES[key]) {
          delete env[key];
        }
      }
      if (mode === "replace" && foreign.original.otelHeadersHelper !== void 0 && next[HEADERS_HELPER_KEY] === foreign.original.otelHeadersHelper) {
        delete next[HEADERS_HELPER_KEY];
      }
      if (mode === "proxy") {
        for (const key of HEADER_KEYS) {
          const value = foreign.original.env[key];
          if (value !== void 0 && !hasOwn(env, key)) env[key] = value;
        }
        if (foreign.original.otelHeadersHelper !== void 0 && next[HEADERS_HELPER_KEY] === void 0) {
          next[HEADERS_HELPER_KEY] = foreign.original.otelHeadersHelper;
        }
      }
      next.env = env;
      const traceEndpoint = OTEL_TRACE_ENV_KEYS(port);
      const extraDesired = {};
      if (foreign.signals.some((s) => s.signal === "spans")) {
        extraDesired.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT = traceEndpoint.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
      }
      const keepKeys = /* @__PURE__ */ new Set([...Object.keys(foreign.original.env), ...Object.keys(extraDesired)]);
      return { settings: next, extraDesired, keepKeys };
    }
    function maskedPrevious(original) {
      const out = {};
      for (const [key, value] of Object.entries(original.env)) out[key] = isHeaderKey(key) ? "set" : value;
      if (original.otelHeadersHelper !== void 0) out[HEADERS_HELPER_KEY] = original.otelHeadersHelper;
      return out;
    }
    function buildArtisynOtelNote(mode, original, backupPath, traces) {
      const what = mode === "proxy" ? "Log Hub pointed the OTLP endpoints at its local receiver (127.0.0.1), which keeps forwarding everything to your collector unchanged; your header keys stay as they were." : "Log Hub replaced your OTLP collector: telemetry now goes only to its local receiver (127.0.0.1); your endpoint, protocol and header keys were removed.";
      return {
        note: `${what} ${streamChangesLine(traces)} "previous" lists the values before the change (header values masked); the full backup is the "backup" file. Uninstalling Log Hub from the last repository restores them.`,
        mode,
        previous: maskedPrevious(original),
        backup: backupPath
      };
    }
    function restoreUserOtel(settings, stored, ownedPorts) {
      const next = { ...settings };
      const removed = [];
      const restored = [];
      if (isPlainObject(settings.env)) {
        const asRead = settings.env;
        const env = { ...asRead };
        for (const key of Object.keys(ALL_OTEL_EXPECTED_VALUES)) {
          if (hasOwn(asRead, key) && isOwned(key, asRead, ownedPorts)) {
            delete env[key];
            removed.push(key);
          }
        }
        let restoredEnv = env;
        if (appliedMode(stored)) {
          for (const [key, value] of Object.entries(stored.original.env)) {
            env[key] = value;
            restored.push(key);
          }
          restoredEnv = orderedEnv(env, stored.original.envOrder);
        }
        if (Object.keys(restoredEnv).length > 0) next.env = restoredEnv;
        else delete next.env;
      } else if (appliedMode(stored) && Object.keys(stored.original.env).length > 0 && settings.env === void 0) {
        next.env = { ...stored.original.env };
        restored.push(...Object.keys(stored.original.env));
      }
      if (appliedMode(stored) && stored.original.otelHeadersHelper !== void 0) {
        next[HEADERS_HELPER_KEY] = stored.original.otelHeadersHelper;
        restored.push(HEADERS_HELPER_KEY);
      }
      delete next._artisynOtel;
      return { settings: next, removed, restored };
    }
    function writeForwardFile(value, stateOpts = {}) {
      const file = { version: 1, ...value, savedAt: (/* @__PURE__ */ new Date()).toISOString() };
      atomicWriteText(stateFilePath("forward", stateOpts), JSON.stringify(file, null, 2) + "\n");
    }
    var WRITABLE_FORWARD_MODES = ["none", "proxy", "replace"];
    function decideSessionSettingsWrite(input) {
      if (!input.valid) return "invalid-json";
      if (input.forwardMode !== null && input.forwardMode !== void 0 && !WRITABLE_FORWARD_MODES.includes(input.forwardMode)) {
        return "already-set";
      }
      if (input.foreignPresent) return "foreign";
      if (input.hasConnectionKey) return "already-set";
      const managed = typeof input.managed === "function" ? input.managed() : input.managed;
      if (managed) return "managed";
      return "write";
    }
    function hasConnectionKey(userEnv) {
      return CONNECTION_ENDPOINT_KEYS.some((key) => stringOf(userEnv[key]) !== void 0);
    }
    function managedSetsOtel(env, homeDir) {
      try {
        const managed = readManagedOtel({ env, homeDir });
        return managed.pinnedSignals.length > 0 || managed.disabledSignals.length > 0;
      } catch {
        return false;
      }
    }
    function applySessionUserSettings(opts) {
      const env = opts.env || process.env;
      const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
      const label = userSettingsLabel(env);
      const created = [];
      try {
        const read = readUserSettings(userSettingsPath(env));
        const valid = read.valid && validateUserSettingsShape(read.existing).length === 0;
        const userEnv = valid && isPlainObject(read.existing.env) ? read.existing.env : {};
        const ownedPorts = opts.ownedPorts || /* @__PURE__ */ new Set([opts.port]);
        const forwardPresent = fs2.existsSync(stateFilePath("forward", stateOpts));
        const forward = forwardPresent ? readForward(stateOpts) : null;
        const forwardMode = forwardPresent ? forward ? forward.mode : "unreadable" : null;
        const foreign = valid ? detectForeignOtel({ userSettings: read.existing, processEnv: env, ownedPorts, stored: null }) : { present: false };
        const decision = decideSessionSettingsWrite({
          valid,
          forwardMode,
          foreignPresent: foreign.present,
          hasConnectionKey: hasConnectionKey(userEnv),
          managed: () => managedSetsOtel(env, opts.homeDir)
        });
        if (decision === "invalid-json") {
          return {
            written: false,
            reason: "invalid-json",
            created,
            label,
            message: `${label} is not valid JSON or has a value of the wrong type, so the Log Hub OTEL keys were not written — fix the file (Claude Code skips it as it is), then start a new session`
          };
        }
        if (decision === "foreign") {
          return {
            written: false,
            reason: "foreign",
            created,
            label,
            message: `an OTEL collector of your own is configured for Claude Code, so ${label} was left untouched and the Log Hub OTEL tabs get no data — run the log-hub installer to choose proxy / keep / replace`
          };
        }
        if (decision !== "write") return { written: false, reason: decision, created, label };
        const desired = opts.traces ? { ...OTEL_ENV_KEYS(opts.port), ...OTEL_TRACE_ENV_KEYS(opts.port) } : OTEL_ENV_KEYS(opts.port);
        const merged = mergeUserOtelEnv(userEnv, desired, ownedPorts);
        const next = { ...read.existing, env: merged.env };
        const written = writeUserSettings(read, next);
        if (written) created.push("user-settings");
        if (forwardPresent) {
          return {
            written,
            created,
            label,
            message: `OTEL keys written to ${label} (receiver 127.0.0.1:${opts.port})` + (read.raw !== null ? `, previous content saved to ${userSettingsBackupPath(read.settingsPath)}` : "") + " — they take effect from the next Claude Code session"
          };
        }
        try {
          writeForwardFile({ mode: "none", fingerprint: null, signals: {}, original: { env: {} } }, stateOpts);
          created.push("forward.json");
        } catch (err) {
          return { written, created, label, error: `could not write forward.json: ${err && err.message ? err.message : String(err)}` };
        }
        return {
          written,
          created,
          label,
          message: `OTEL keys written to ${label} (receiver 127.0.0.1:${opts.port})` + (read.raw !== null ? `, previous content saved to ${userSettingsBackupPath(read.settingsPath)}` : "") + " — they take effect from the next Claude Code session"
        };
      } catch (err) {
        return { written: false, created, label, error: err && err.message ? err.message : String(err) };
      }
    }
    var sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    function resolveInstallerPlan(input) {
      const { foreign, stored } = input;
      if (input.managed) return { kind: "managed", stored };
      if (!foreign.present) return { kind: "none", stored };
      const storedMatches = !!stored && stored.fingerprint === foreign.fingerprint && EXISTING_CHOICES.includes(stored.mode);
      let choice;
      let signals = null;
      if (EXISTING_CHOICES.includes(input.otelExisting)) {
        choice = input.otelExisting;
      } else if (storedMatches) {
        choice = stored.mode;
        if (choice === "proxy") signals = stored.signals;
      } else {
        return { kind: "keep", foreign, stored };
      }
      if (choice === "proxy" && isPlainObject(input.signals)) signals = input.signals;
      let note;
      if (choice === "proxy" && signals === null) {
        signals = detectedForwardSignals(foreign);
        const incompatible = incompatibleSignals(foreign);
        if (incompatible.length > 0) {
          const protocols = [...new Set(incompatible.map((s) => s.protocol))].join(", ");
          note = `Your collector is configured with ${protocols}; the Log Hub receiver can forward only to an OTLP/HTTP (JSON) endpoint — kept it untouched. Re-run the installer in a terminal to give its OTLP/HTTP URL, or use --otel-existing=replace.`;
          choice = "keep";
        }
      }
      if (choice === "keep") return { kind: "keep", foreign, stored, note };
      return { kind: choice, foreign, stored, signals: choice === "proxy" ? signals || {} : {} };
    }
    function forwardForPlan(plan) {
      if (plan.kind === "managed") return null;
      const stored = plan.stored;
      let next;
      if (plan.kind === "none") {
        if (!stored || stored.mode === "none") return null;
        if (stored.mode === "proxy" || stored.mode === "replace") return null;
        next = { mode: "none", fingerprint: null, signals: {}, original: { env: {} } };
      } else if (plan.kind === "keep") {
        next = { mode: "keep", fingerprint: plan.foreign.fingerprint, signals: {}, original: { env: {} } };
      } else {
        next = { mode: plan.kind, fingerprint: plan.foreign.fingerprint, signals: plan.signals, original: plan.foreign.original };
      }
      if (stored && stored.mode === next.mode && stored.fingerprint === next.fingerprint && sameJson(stored.signals, next.signals) && sameJson(stored.original, next.original)) {
        return null;
      }
      return next;
    }
    function applyInstallerUserSettings(opts) {
      const env = opts.env || process.env;
      const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
      const label = userSettingsLabel(env);
      const created = [];
      const upgraded = [];
      const notes = [];
      const ownedPorts = opts.ownedPorts;
      try {
        const read = readUserSettings(userSettingsPath(env));
        if (!read.valid) {
          return {
            written: false,
            reason: "invalid-json",
            created,
            upgraded,
            notes,
            label,
            error: `${label} is not valid JSON - fix it and re-run. Nothing was written to it.`
          };
        }
        const problems = validateUserSettingsShape(read.existing);
        if (problems.length > 0) {
          return {
            written: false,
            reason: "invalid-json",
            created,
            upgraded,
            notes,
            label,
            error: `${label} has values of the wrong type, so Claude Code skips the whole file: ${problems.join("; ")}. Fix the file and re-run the installer.`
          };
        }
        const stored = toForwardFile(readForward(stateOpts));
        const foreign = detectForeignOtel({ userSettings: read.existing, processEnv: env, ownedPorts, stored });
        const plan = resolveInstallerPlan({
          managed: managedSetsOtel(env, opts.homeDir),
          foreign,
          stored,
          otelExisting: opts.otelExisting,
          signals: opts.signals
        });
        if (plan.note) notes.push(plan.note);
        if (plan.kind === "managed") {
          notes.push(`OTEL is managed by your organization — OTEL tabs are unavailable, everything else works (nothing was written to ${label}).`);
          return { written: false, reason: "managed", created, upgraded, notes, label, mode: "managed" };
        }
        const ensureScript = path.join(stateFilePath("binDir", stateOpts), "otel-ensure-receiver.js");
        const envOf = (settings) => isPlainObject(settings.env) ? settings.env : {};
        const hadDd21 = hooksHaveUserEnsureHook(read.existing.hooks);
        const forward = forwardForPlan(plan);
        if (forward) {
          const existed = !!stored;
          writeForwardFile(forward, stateOpts);
          (existed ? upgraded : created).push("forward.json");
        }
        let next;
        let merged = null;
        if (plan.kind === "keep") {
          next = read.existing;
          if (plan.foreign.reconstructed) {
            next = restoreUserOtel(next, plan.stored, ownedPorts).settings;
            notes.push(`Restored your OTEL collector settings in ${label} from the Log Hub backup.`);
          } else if (next._artisynOtel !== void 0) {
            next = { ...next };
            delete next._artisynOtel;
          }
          next = withUserEnsureHook(next, false, ensureScript);
        } else {
          const anyTraces = readRepos(stateOpts).repos.some((r) => r.traces === true);
          let base = read.existing;
          let extraDesired = {};
          let keepKeys = /* @__PURE__ */ new Set();
          if (plan.kind === "proxy" || plan.kind === "replace") {
            const prepared = prepareTakeover(read.existing, plan.kind, plan.foreign, opts.port);
            base = prepared.settings;
            extraDesired = prepared.extraDesired;
            keepKeys = prepared.keepKeys;
          }
          const desired = {
            ...anyTraces ? { ...OTEL_ENV_KEYS(opts.port), ...OTEL_TRACE_ENV_KEYS(opts.port) } : OTEL_ENV_KEYS(opts.port),
            ...extraDesired
          };
          const stripKeys = (anyTraces ? [] : Object.keys(OTEL_TRACE_ENV_KEYS(opts.port))).filter((k) => !keepKeys.has(k) && !(k in desired));
          merged = mergeUserOtelEnv(envOf(base), desired, ownedPorts, stripKeys);
          next = { ...base, env: merged.env };
          const appliedStoredMode = plan.kind === "none" && plan.stored && (plan.stored.mode === "proxy" || plan.stored.mode === "replace") ? plan.stored.mode : null;
          if (plan.kind === "proxy" || plan.kind === "replace") {
            next._artisynOtel = buildArtisynOtelNote(plan.kind, plan.foreign.original, stateFilePath("forward", stateOpts), anyTraces);
          } else if (appliedStoredMode === null) {
            delete next._artisynOtel;
          }
          next = withUserEnsureHook(next, plan.kind === "proxy" || appliedStoredMode === "proxy", ensureScript);
        }
        const hadOwnedEndpoint = ALL_OTEL_ENDPOINT_KEYS.some((k) => isArtisynOwnedOtelValue(k, envOf(read.existing), ownedPorts));
        const written = writeUserSettings(read, next);
        const backupNote = read.raw !== null ? `; previous content saved to ${userSettingsBackupPath(read.settingsPath)}` : "";
        if (written && plan.kind === "keep") {
          upgraded.push("user-settings");
          notes.push(`Updated ${label}${backupNote}`);
        } else if (written) {
          (hadOwnedEndpoint ? upgraded : created).push("user-settings");
          notes.push(`OTEL export configured in ${label} (receiver 127.0.0.1:${opts.port})${backupNote}`);
        }
        if (!hadDd21 && hooksHaveUserEnsureHook(next.hooks)) created.push("dd21");
        if (plan.kind === "proxy") {
          const forwarded = Object.keys(plan.signals);
          notes.push(
            `Existing OTEL collector: proxy — the Log Hub receiver forwards ${forwarded.length > 0 ? forwarded.join(", ") : "no signal (none was exported)"} to it unchanged. Backup of your original keys: ${stateFilePath("forward", stateOpts)}; a user-level SessionStart hook keeps the receiver running for every project.`
          );
        } else if (plan.kind === "replace") {
          notes.push(`Existing OTEL collector: replace — telemetry now goes only to Log Hub. Backup of your original keys: ${stateFilePath("forward", stateOpts)}.`);
        } else if (plan.kind === "keep") {
          notes.push("Existing OTEL collector: kept untouched — the Log Hub OTEL tabs will not work. Re-run with --otel-existing=proxy or --otel-existing=replace to change that.");
        }
        if (merged) {
          if (merged.rewritten.length > 0) notes.push(`Note: rewrote stale Artisyn OTEL endpoints in ${label} (${merged.rewritten.join(", ")}).`);
          if (merged.stripped.length > 0) notes.push(`Note: no installed repo exports traces — removed the Artisyn trace env keys from ${label} (${merged.stripped.join(", ")}).`);
          if (merged.kept.length > 0) {
            notes.push(`Note: kept your existing ${label} env values for ${merged.kept.join(", ")} — remove them and re-run the installer if you want the Artisyn OTEL defaults instead.`);
          }
        }
        return {
          written,
          created,
          upgraded,
          notes,
          label,
          mode: plan.kind,
          ...plan.kind === "keep" ? { reason: "foreign" } : !written ? { reason: "already-set" } : {}
        };
      } catch (err) {
        return { written: false, created, upgraded, notes, label, error: err && err.message ? err.message : String(err) };
      }
    }
    module2.exports = {
      OTEL_ENV_KEYS,
      OTEL_TRACE_ENV_KEYS,
      OTEL_ENDPOINT_KEYS,
      OTEL_TRACE_ENDPOINT_KEY,
      OTEL_PORT_MIN,
      OTEL_PORT_MAX,
      OTEL_LOOPBACK_ENDPOINT_RE,
      ALL_OTEL_ENDPOINT_KEYS,
      EXISTING_CHOICES,
      FORWARD_MODES,
      isArtisynOwnedOtelValue,
      mergeUserOtelEnv,
      userSettingsPath,
      userSettingsLabel,
      userSettingsBackupPath,
      readUserSettings,
      validateUserSettingsShape,
      withUserEnsureHook,
      hooksHaveUserEnsureHook,
      toForwardFile,
      detectForeignOtel,
      hasConnectionKey,
      decideSessionSettingsWrite,
      resolveInstallerPlan,
      forwardForPlan,
      applySessionUserSettings,
      applyInstallerUserSettings
    };
  }
});

// hook/.claude/telemetry_tool/user-state-bootstrap.js
var require_user_state_bootstrap = __commonJS({
  "hook/.claude/telemetry_tool/user-state-bootstrap.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs2 = require("fs");
    var http = require("http");
    var net = require("net");
    var path = require("path");
    var { hookLog: hookLog2, getHookVersion, exitIfSelfCheck } = require_hook_log();
    var { claimSessionWarning } = require_throttle_state();
    var { loadConfig: loadConfig2, resolveOtelDir } = require_env_context();
    var { resolveInstalledRoot } = require_hook_guards();
    var { getGitRoot } = require_git_context();
    var {
      otelStateDir,
      stateFilePath,
      readJsonObject,
      atomicWriteJson,
      readPortFile,
      readOrCreateToken,
      repoKey
    } = require_user_state();
    var { applySessionUserSettings, applyInstallerUserSettings, readUserSettings, userSettingsPath } = require_user_otel_settings();
    var HOOK_FILE2 = "user-state-bootstrap.js";
    var OTEL_PORT_MIN = 25e3;
    var OTEL_PORT_MAX = 65535;
    var OTEL_PORT_RANGE = OTEL_PORT_MAX - OTEL_PORT_MIN + 1;
    var PROBE_STEP = 7919;
    var OTEL_MAX_PROBES = 1e3;
    var OTEL_FALLBACK_PORT = 25317;
    var SESSION_BUDGET_MS = 1e3;
    var INSTALLER_PROBE_TIMEOUT_MS = 2e3;
    var SESSION_PROBE_TIMEOUT_MS = 250;
    var ROUND_TRIP_ATTEMPTS = 3;
    var ROUND_TRIP_RETRY_DELAY_MS = 20;
    var LOCK_FILE = ".bootstrap.lock";
    var LOCK_STALE_MS = 3e4;
    var LOCK_POLL_MS = 25;
    var INSTALLER_LOCK_WAIT_MS = 1e4;
    var SESSION_MIN_LOCK_WAIT_MS = 100;
    var PORT_RACE_READ_ATTEMPTS = 10;
    var PORT_RACE_READ_DELAY_MS = 10;
    var BIN_FILES = ["otel-receiver.js", "otel-ensure-receiver.js", "version.json"];
    var LOGS_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/logs$/;
    var RECEIVER_REPLACE_THROTTLE_MS = 6e4;
    var RECEIVER_REPLACE_MAX_FAILURES = 3;
    var RECEIVER_REPLACE_LOCK_WAIT_MS = 300;
    var RECEIVER_REPLACE_MAX_KEYS = 32;
    var DENY_REGISTRY_READ_RULE = "Read(~/.artisyn/otel/registry.json)";
    var DENY_KEY_PATH_SEGMENTS = [".artisyn", "config", "log-hub.local.json"];
    var LOCAL_SETTINGS_SEGMENTS = [".claude", "settings.local.json"];
    function validPort(value) {
      return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= OTEL_PORT_MAX ? value : null;
    }
    function artisynLogsEndpointPort(value) {
      if (typeof value !== "string") return null;
      const match = LOGS_ENDPOINT_RE.exec(value.trim());
      if (!match) return null;
      const port = Number(match[1]);
      return port >= OTEL_PORT_MIN && port <= OTEL_PORT_MAX ? port : null;
    }
    function chooseOtelPort(input) {
      const pin = validPort(input.pin);
      if (pin !== null) return { source: "pin", port: pin };
      const fromEndpoint = artisynLogsEndpointPort(input.userLogsEndpoint);
      if (fromEndpoint !== null) return { source: "endpoint", port: fromEndpoint };
      const offset = Number(input.origin) + Number(input.shift) + Number(input.i) * PROBE_STEP;
      return { source: "allocate", port: OTEL_PORT_MIN + (offset % OTEL_PORT_RANGE + OTEL_PORT_RANGE) % OTEL_PORT_RANGE };
    }
    function parseVersion(value) {
      const match = typeof value === "string" ? /^(\d+)\.(\d+)\.(\d+)/.exec(value.trim()) : null;
      return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
    }
    function compareVersions(a, b) {
      for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
      }
      return 0;
    }
    function binUpgradeDecision(binVersion, filesComplete, hookVersion) {
      const hook = parseVersion(hookVersion);
      if (!hook) return "keep";
      const bin = parseVersion(binVersion);
      if (bin && compareVersions(bin, hook) > 0) return "keep";
      if (!filesComplete || !bin) return "copy";
      return compareVersions(bin, hook) < 0 ? "copy" : "keep";
    }
    function receiverReplaceKey(receiverVersion, hookVersion) {
      return `${String(receiverVersion)}|${String(hookVersion)}`;
    }
    function normalizeReceiverReplaceState(raw) {
      const state = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
      const failures = {};
      if (state.failures && typeof state.failures === "object" && !Array.isArray(state.failures)) {
        for (const [key, value] of Object.entries(state.failures)) {
          if (typeof value === "number" && Number.isInteger(value) && value > 0) failures[key] = value;
        }
      }
      return {
        lastAttemptAt: typeof state.lastAttemptAt === "number" && Number.isFinite(state.lastAttemptAt) && state.lastAttemptAt > 0 ? state.lastAttemptAt : 0,
        hookVersion: typeof state.hookVersion === "string" ? state.hookVersion : "",
        failures
      };
    }
    function decideReceiverReplace(input) {
      const receiver = parseVersion(input.receiverVersion);
      const hook = parseVersion(input.hookVersion);
      if (!receiver || !hook || compareVersions(receiver, hook) >= 0) return { decision: "skip-not-older" };
      const state = normalizeReceiverReplaceState(input.state);
      const failures = state.failures[receiverReplaceKey(input.receiverVersion, input.hookVersion)] || 0;
      if (failures >= RECEIVER_REPLACE_MAX_FAILURES) return { decision: "skip-backoff" };
      const since = Number(input.now) - state.lastAttemptAt;
      if (state.lastAttemptAt > 0 && since >= 0 && since < RECEIVER_REPLACE_THROTTLE_MS) return { decision: "skip-throttled" };
      return { decision: "replace" };
    }
    function absoluteRulePath(p) {
      if (typeof p !== "string" || !p) return null;
      const slashed = p.replace(/\\/g, "/");
      const drive = /^([A-Za-z]):\/(.*)$/.exec(slashed);
      if (drive) return `//${drive[1].toLowerCase()}/${drive[2].replace(/\/+/g, "/")}`;
      if (!slashed.startsWith("/")) return null;
      return `//${slashed.replace(/^\/+/, "").replace(/\/+/g, "/")}`;
    }
    function denyRuleStrings(keyPath) {
      const rules = [DENY_REGISTRY_READ_RULE];
      const abs = absoluteRulePath(keyPath);
      if (abs) rules.push(`Read(${abs})`);
      return rules;
    }
    function mergeDenyReadRules(settings, rules) {
      const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
      const base = isObject(settings) ? settings : {};
      const permissions = base.permissions;
      if (permissions !== void 0 && !isObject(permissions)) {
        return { next: base, changed: false, invalid: '"permissions" must be an object' };
      }
      const deny = permissions ? permissions.deny : void 0;
      if (deny !== void 0 && !Array.isArray(deny)) {
        return { next: base, changed: false, invalid: '"permissions.deny" must be an array' };
      }
      const current = Array.isArray(deny) ? deny : [];
      const missing = [];
      for (const rule of Array.isArray(rules) ? rules : []) {
        if (typeof rule === "string" && rule && !current.includes(rule) && !missing.includes(rule)) missing.push(rule);
      }
      if (missing.length === 0) return { next: base, changed: false };
      return {
        next: { ...base, permissions: { ...permissions || {}, deny: [...current, ...missing] } },
        changed: true
      };
    }
    function sleepSync(ms) {
      if (ms <= 0) return;
      try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      } catch {
        const end = Date.now() + ms;
        while (Date.now() < end) {
        }
      }
    }
    function delay(ms) {
      return new Promise((resolve) => {
        setTimeout(resolve, ms);
      });
    }
    function errorText(err) {
      return err && err.message ? err.message : String(err);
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
    function atomicWriteFile(file, content) {
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      try {
        fs2.mkdirSync(path.dirname(file), { recursive: true, mode: 448 });
        fs2.writeFileSync(tmp, content, { mode: 384 });
        fs2.renameSync(tmp, file);
      } catch (err) {
        try {
          fs2.unlinkSync(tmp);
        } catch {
        }
        throw err;
      }
    }
    function closeServer(server) {
      return new Promise((resolve) => {
        try {
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
    async function probeBind(port) {
      const server = net.createServer();
      try {
        return await new Promise((resolve) => {
          server.on("error", () => resolve(false));
          server.listen({ host: "127.0.0.1", port }, () => resolve(true));
        });
      } catch {
        return false;
      } finally {
        await closeServer(server);
      }
    }
    function postProbe(port, body, timeoutMs) {
      return new Promise((resolve) => {
        const req = http.request({
          hostname: "127.0.0.1",
          port,
          path: "/probe",
          method: "POST",
          timeout: timeoutMs,
          headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
        }, (res) => {
          let data = "";
          res.on("data", (chunk) => {
            data += chunk.toString();
          });
          res.on("end", () => resolve({ status: res.statusCode || 0, body: data }));
          res.on("error", () => resolve(null));
        });
        req.on("error", () => resolve(null));
        req.on("timeout", () => {
          req.destroy();
          resolve(null);
        });
        req.write(body);
        req.end();
      });
    }
    async function probeRoundTrip(port, timing) {
      const token = crypto.randomBytes(8).toString("hex");
      const server = http.createServer((req, res) => {
        let received = "";
        req.on("error", () => {
        });
        req.on("data", (chunk) => {
          received += chunk.toString();
        });
        req.on("end", () => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(received);
        });
      });
      try {
        const listening = await new Promise((resolve) => {
          server.on("error", () => resolve(false));
          server.listen({ host: "127.0.0.1", port }, () => resolve(true));
        });
        if (!listening) return false;
        const body = JSON.stringify({ probe: token });
        let reply = null;
        for (let attempt = 0; attempt < ROUND_TRIP_ATTEMPTS; attempt++) {
          const timeout = timing.deadline === null ? timing.requestTimeoutMs : Math.min(timing.requestTimeoutMs, timing.deadline - Date.now());
          if (timeout <= 0) break;
          reply = await postProbe(port, body, timeout);
          if (reply) break;
          await delay(ROUND_TRIP_RETRY_DELAY_MS);
        }
        return !!reply && reply.status === 200 && reply.body.includes(token);
      } catch {
        return false;
      } finally {
        await closeServer(server);
      }
    }
    async function isPortUsable(port, timing) {
      if (validPort(port) === null) return false;
      if (!await probeBind(port)) return false;
      return probeRoundTrip(port, timing);
    }
    async function allocatePort(timing) {
      const origin = crypto.randomInt(0, OTEL_PORT_RANGE);
      const shift = crypto.randomInt(1e3, 2001);
      for (let i = 0; i < OTEL_MAX_PROBES; i++) {
        if (timing.deadline !== null && Date.now() >= timing.deadline) return null;
        const { port } = chooseOtelPort({ origin, shift, i });
        if (await isPortUsable(port, timing)) return port;
      }
      return timing.fallback ? OTEL_FALLBACK_PORT : null;
    }
    function createPortFile(port, stateOpts) {
      const file = stateFilePath("port", stateOpts);
      const body = JSON.stringify({ version: 1, port, allocatedAt: (/* @__PURE__ */ new Date()).toISOString() }, null, 2) + "\n";
      try {
        fs2.writeFileSync(file, body, { encoding: "utf8", flag: "wx", mode: 384 });
        return { port, created: true };
      } catch (err) {
        if (!err || err.code !== "EEXIST") throw err;
      }
      for (let attempt = 0; attempt < PORT_RACE_READ_ATTEMPTS; attempt++) {
        const winner = readPortFile(stateOpts);
        if (winner) return { port: winner.port, created: false };
        sleepSync(PORT_RACE_READ_DELAY_MS);
      }
      throw new Error(`${file} exists but is not a valid port file`);
    }
    function isLockStale(lock, lockPath, now) {
      if (lock && Number.isInteger(lock.pid) && !isPidAlive(lock.pid)) return true;
      const startedAt = lock && typeof lock.startedAt === "string" ? Date.parse(lock.startedAt) : NaN;
      if (!Number.isNaN(startedAt)) return now - startedAt > LOCK_STALE_MS;
      try {
        return now - fs2.statSync(lockPath).mtimeMs > LOCK_STALE_MS;
      } catch {
        return true;
      }
    }
    function acquireLock(stateDir, deadline) {
      const lockPath = path.join(stateDir, LOCK_FILE);
      const mine = { pid: process.pid, startedAt: (/* @__PURE__ */ new Date()).toISOString(), version: getHookVersion() };
      const release = () => {
        try {
          const current = readJsonObject(lockPath);
          if (current && current.pid === mine.pid && current.startedAt === mine.startedAt) fs2.unlinkSync(lockPath);
        } catch {
        }
      };
      for (; ; ) {
        try {
          fs2.writeFileSync(lockPath, JSON.stringify(mine), { encoding: "utf8", flag: "wx", mode: 384 });
          return { ok: true, release };
        } catch (err) {
          if (!err || err.code !== "EEXIST") return { ok: false, reason: `could not create ${lockPath}: ${errorText(err)}` };
        }
        let raw = null;
        try {
          raw = fs2.readFileSync(lockPath, "utf8");
        } catch {
        }
        if (raw === null) continue;
        let lock = null;
        try {
          lock = JSON.parse(raw);
        } catch {
        }
        if (isLockStale(lock, lockPath, Date.now())) {
          let again = null;
          try {
            again = fs2.readFileSync(lockPath, "utf8");
          } catch {
          }
          if (again === raw) {
            try {
              fs2.unlinkSync(lockPath);
            } catch {
            }
          }
          continue;
        }
        if (Date.now() >= deadline) {
          const holder = lock && lock.pid !== void 0 ? `pid ${lock.pid}` : "another process";
          return { ok: false, reason: `${lockPath} is held by ${holder}` };
        }
        sleepSync(LOCK_POLL_MS);
      }
    }
    function withReceiverReplaceState(stateOpts, fn) {
      try {
        const lock = acquireLock(otelStateDir(stateOpts.homeDir), Date.now() + RECEIVER_REPLACE_LOCK_WAIT_MS);
        if (!lock.ok) return { ok: false, reason: lock.reason };
        try {
          return { ok: true, value: fn(stateFilePath("receiverReplace", stateOpts)) };
        } finally {
          lock.release();
        }
      } catch (err) {
        return { ok: false, reason: errorText(err) };
      }
    }
    function claimReceiverReplace(opts) {
      const now = typeof opts.now === "number" ? opts.now : Date.now();
      const versions = { receiverVersion: opts.receiverVersion, hookVersion: opts.hookVersion, now };
      if (decideReceiverReplace({ ...versions, state: null }).decision === "skip-not-older") return { decision: "skip-not-older" };
      const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
      const run = withReceiverReplaceState(stateOpts, (file) => {
        const raw = readJsonObject(file);
        const { decision } = decideReceiverReplace({ ...versions, state: raw });
        if (decision !== "replace") return { decision };
        const state = normalizeReceiverReplaceState(raw);
        const next = { ...raw || {}, lastAttemptAt: now, hookVersion: String(opts.hookVersion), failures: state.failures };
        if (!atomicWriteJson(file, next)) return { decision: "skip-throttled", reason: `could not write ${file}` };
        return { decision: "replace" };
      });
      return run.ok ? run.value : { decision: "skip-throttled", reason: run.reason };
    }
    function recordReceiverReplaceResult(opts) {
      const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
      const key = receiverReplaceKey(opts.receiverVersion, opts.hookVersion);
      const run = withReceiverReplaceState(stateOpts, (file) => {
        const raw = readJsonObject(file);
        const state = normalizeReceiverReplaceState(raw);
        const failures = { ...state.failures };
        if (opts.success) {
          if (!(key in failures)) return false;
          delete failures[key];
        } else {
          const count = (failures[key] || 0) + 1;
          delete failures[key];
          failures[key] = count;
          const keys = Object.keys(failures);
          for (let i = 0; i < keys.length - RECEIVER_REPLACE_MAX_KEYS; i++) delete failures[keys[i]];
        }
        return atomicWriteJson(file, { ...raw || {}, lastAttemptAt: state.lastAttemptAt, hookVersion: state.hookVersion, failures });
      });
      return run.ok && run.value === true;
    }
    var REPO_COMPARED_FIELDS = ["hookVersion", "uploader", "otelDir", "traces"];
    function upsertRepoEntry(entry, stateOpts) {
      const file = stateFilePath("repos", stateOpts);
      const parsed = readJsonObject(file) || {};
      const repos = Array.isArray(parsed.repos) ? [...parsed.repos] : [];
      const index = repos.findIndex((r) => r && typeof r === "object" && r.repoKey === entry.repoKey);
      let outcome;
      if (index >= 0) {
        const previous = repos[index];
        const same = REPO_COMPARED_FIELDS.every((field) => field === "traces" ? previous.traces === true === entry.traces : previous[field] === entry[field]);
        if (same) return "unchanged";
        repos[index] = {
          ...previous,
          ...entry,
          installedAt: typeof previous.installedAt === "string" && previous.installedAt ? previous.installedAt : (/* @__PURE__ */ new Date()).toISOString()
        };
        outcome = "upgraded";
      } else {
        repos.push({ ...entry, installedAt: (/* @__PURE__ */ new Date()).toISOString() });
        outcome = "created";
      }
      if (!atomicWriteJson(file, { ...parsed, version: 1, repos })) throw new Error(`could not write ${file}`);
      return outcome;
    }
    function readBinState(binDir) {
      const complete = BIN_FILES.every((name) => {
        try {
          return fs2.statSync(path.join(binDir, name)).isFile();
        } catch {
          return false;
        }
      });
      const parsed = readJsonObject(path.join(binDir, "version.json"));
      return { version: parsed && typeof parsed.version === "string" ? parsed.version : null, complete };
    }
    function syncBin(stateOpts, hookVersion) {
      const binDir = stateFilePath("binDir", stateOpts);
      const state = readBinState(binDir);
      if (binUpgradeDecision(state.version, state.complete, hookVersion) !== "copy") return "unchanged";
      const existed = state.version !== null || state.complete;
      for (const name of BIN_FILES) {
        atomicWriteFile(path.join(binDir, name), fs2.readFileSync(path.join(__dirname, name)));
      }
      return existed ? "upgraded" : "created";
    }
    function recordedConfigPorts(root) {
      const ports = [];
      for (const name of ["log-hub.local.json", "log-hub.json"]) {
        const parsed = readJsonObject(path.join(root, ".artisyn", "config", name));
        const port = parsed ? validPort(parsed.otelReceiverPort) : null;
        if (port !== null) ports.push(port);
      }
      return ports;
    }
    function userLogsEndpoint(env) {
      const read = readUserSettings(userSettingsPath(env));
      const userEnv = read.valid && read.existing.env && typeof read.existing.env === "object" ? read.existing.env : {};
      return userEnv.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT;
    }
    function relationOf(parent, child) {
      const norm = (p) => process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p);
      const rel = path.relative(norm(parent), norm(child));
      if (rel === "") return "same";
      if (rel.startsWith("..") || path.isAbsolute(rel)) return "outside";
      return "inside";
    }
    function isDirectory(p) {
      try {
        return fs2.statSync(p).isDirectory();
      } catch {
        return false;
      }
    }
    function denyRuleTargetDirs(input) {
      const dirs = [path.resolve(input.root)];
      if (input.installer) return dirs;
      const projectDir = typeof input.env.CLAUDE_PROJECT_DIR === "string" ? input.env.CLAUDE_PROJECT_DIR.trim() : "";
      const launch = path.resolve(projectDir || input.cwd);
      const relation = relationOf(input.root, launch);
      if (relation === "same" || !isDirectory(launch)) return dirs;
      if (relation === "inside" || relationOf(input.root, getGitRoot(launch)) === "same") dirs.push(launch);
      return dirs;
    }
    function ensureDenyRulesInFile(file, rules) {
      const read = readUserSettings(file);
      if (!read.valid) return { status: "invalid", reason: read.raw === null ? "it could not be read" : "it is not a valid JSON object" };
      const merged = mergeDenyReadRules(read.existing, rules);
      if (merged.invalid) return { status: "invalid", reason: merged.invalid };
      if (!merged.changed) return { status: "unchanged" };
      atomicWriteFile(file, JSON.stringify(merged.next, null, 2) + "\n");
      return { status: "written" };
    }
    var STEP_FIXES = {
      "state-dir": "make the home directory writable, or run the log-hub installer",
      port: "run the log-hub installer (it allocates the port without a time limit), or pin one with its --otel-port",
      token: "make ~/.artisyn/otel writable, or run the log-hub installer",
      lock: "it is retried next session; if no Claude Code session or installer is running, delete ~/.artisyn/otel/.bootstrap.lock",
      repos: "make ~/.artisyn/otel/repos.json writable, or run the log-hub installer",
      bin: "make ~/.artisyn/otel/bin writable, or run the log-hub installer",
      "user-settings": "run the log-hub installer, or add the OTEL keys to the user settings by hand"
    };
    async function bootstrapUserState(opts = {}) {
      const mode = opts.mode === "installer" ? "installer" : "session";
      const installer = mode === "installer";
      const cwd = opts.cwd || process.cwd();
      const env = opts.env || process.env;
      const sessionId = typeof opts.sessionId === "string" && opts.sessionId ? opts.sessionId : null;
      const start = Date.now();
      const budgetMs = typeof opts.budgetMs === "number" && opts.budgetMs > 0 ? opts.budgetMs : SESSION_BUDGET_MS;
      const deadline = installer ? null : start + budgetMs;
      const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
      const result = { ok: false, port: null, created: [], upgraded: [], warnings: [], settingsWritten: false, denyRulesWritten: [] };
      let failed = false;
      const warn = (step, message, { failure = true } = {}) => {
        if (failure) failed = true;
        const fix = failure && STEP_FIXES[step] ? ` — fix: ${STEP_FIXES[step]}` : "";
        const full = `${message}${fix}`;
        result.warnings.push({ step, message: full });
        if (installer) return;
        try {
          if (claimSessionWarning(sessionId, `bootstrap-${step}`, cwd)) {
            hookLog2(HOOK_FILE2, sessionId, "warn", `user-state bootstrap: ${step}: ${full}`, cwd);
          }
        } catch {
        }
      };
      try {
        const hookVersion = getHookVersion();
        const root = resolveInstalledRoot(cwd, { env });
        let config = opts.config;
        if (!config || typeof config !== "object") {
          try {
            config = loadConfig2(cwd, { sessionId });
          } catch {
            config = {};
          }
        }
        const traces = typeof opts.traces === "boolean" ? opts.traces : config.otelTraces === true;
        const pin = validPort(opts.otelPortPin) !== null ? opts.otelPortPin : validPort(config.otelPortPin);
        const stateDir = stateOpts.stateDir || otelStateDir(stateOpts.homeDir);
        try {
          fs2.mkdirSync(stateDir, { recursive: true, mode: 448 });
        } catch (err) {
          warn("state-dir", `could not create ${stateDir} (${errorText(err)}); this session uses the per-project OTEL receiver`);
          return result;
        }
        const existing = readPortFile(stateOpts);
        const previousPort = existing ? existing.port : null;
        try {
          if (existing) {
            result.port = existing.port;
            if (installer && pin !== null && pin !== existing.port) {
              if (!atomicWriteJson(stateFilePath("port", stateOpts), { version: 1, port: pin, allocatedAt: (/* @__PURE__ */ new Date()).toISOString() })) {
                throw new Error(`could not rewrite ${stateFilePath("port", stateOpts)} with the pinned port ${pin}`);
              }
              result.port = pin;
              result.upgraded.push("port.json");
            }
          } else {
            const fixed = chooseOtelPort({ pin, userLogsEndpoint: userLogsEndpoint(env), origin: 0, shift: 0, i: 0 });
            const port = fixed.source !== "allocate" ? fixed.port : await allocatePort({
              deadline,
              requestTimeoutMs: installer ? INSTALLER_PROBE_TIMEOUT_MS : SESSION_PROBE_TIMEOUT_MS,
              fallback: installer
            });
            if (port === null) {
              warn("port", `no usable loopback port found within ${budgetMs} ms; this session uses the per-project OTEL receiver`);
            } else {
              const outcome = createPortFile(port, stateOpts);
              result.port = outcome.port;
              if (outcome.created) result.created.push("port.json");
            }
          }
        } catch (err) {
          warn("port", `could not create ${stateFilePath("port", stateOpts)} (${errorText(err)}); this session uses the per-project OTEL receiver`);
        }
        const tokenExisted = fs2.existsSync(stateFilePath("token", stateOpts));
        const token = readOrCreateToken(stateOpts);
        if (token === null) {
          warn("token", `${stateFilePath("token", stateOpts)} is missing or malformed and could not be created`);
        } else if (!tokenExisted) {
          result.created.push("token");
        }
        const lockDeadline = installer ? Date.now() + INSTALLER_LOCK_WAIT_MS : Math.max(deadline, Date.now() + SESSION_MIN_LOCK_WAIT_MS);
        const lock = acquireLock(stateDir, lockDeadline);
        if (!lock.ok) {
          warn("lock", `${lock.reason}; repos.json, bin/ and the user OTEL settings were not checked`);
        } else {
          try {
            try {
              const otelDir = resolveOtelDir(cwd, config);
              try {
                fs2.mkdirSync(otelDir, { recursive: true });
              } catch {
              }
              const outcome = upsertRepoEntry({
                repoKey: repoKey(root),
                gitRoot: path.resolve(root),
                otelDir,
                uploader: path.join(__dirname, "send-logs-hook.js"),
                traces,
                hookVersion: hookVersion || ""
              }, stateOpts);
              if (outcome === "created") result.created.push("repos");
              else if (outcome === "upgraded") result.upgraded.push("repos");
            } catch (err) {
              warn("repos", `could not update ${stateFilePath("repos", stateOpts)} (${errorText(err)})`);
            }
            try {
              const outcome = syncBin(stateOpts, hookVersion);
              if (outcome === "created") result.created.push("bin");
              else if (outcome === "upgraded") result.upgraded.push("bin");
            } catch (err) {
              warn("bin", `could not copy the receiver into ${stateFilePath("binDir", stateOpts)} (${errorText(err)})`);
            }
            if (result.port !== null) {
              const ownedPorts = /* @__PURE__ */ new Set([result.port, ...recordedConfigPorts(root)]);
              if (previousPort !== null) ownedPorts.add(previousPort);
              const settings = installer ? applyInstallerUserSettings({
                port: result.port,
                ownedPorts,
                otelExisting: opts.otelExisting,
                signals: opts.signals,
                env,
                homeDir: stateOpts.homeDir
              }) : applySessionUserSettings({ port: result.port, traces, env, homeDir: stateOpts.homeDir, ownedPorts });
              result.settingsWritten = settings.written;
              if (settings.reason) result.settingsSkippedReason = settings.reason;
              result.created.push(...settings.created);
              if (settings.upgraded) result.upgraded.push(...settings.upgraded);
              if (settings.notes) result.notes = settings.notes;
              if (settings.error) {
                warn("user-settings", `could not write the OTEL keys to ${settings.label}: ${settings.error}`);
              } else if (!installer && (settings.reason === "foreign" || settings.reason === "invalid-json")) {
                warn("user-settings", settings.message, { failure: false });
              } else if (!installer && settings.written && settings.message) {
                try {
                  hookLog2(HOOK_FILE2, sessionId, "result", settings.message, cwd);
                } catch {
                }
              }
            }
          } finally {
            lock.release();
          }
        }
      } catch (err) {
        warn("bootstrap", `unexpected error: ${errorText(err)}`);
      } finally {
        ensureDenyRules({ cwd, env, installer, sessionId, result, warn });
      }
      result.ok = result.port !== null && !failed;
      return result;
    }
    function ensureDenyRules(ctx) {
      const { cwd, env, installer, sessionId, result, warn } = ctx;
      try {
        const root = resolveInstalledRoot(cwd, { env });
        const rules = denyRuleStrings(path.resolve(root, ...DENY_KEY_PATH_SEGMENTS));
        const written = [];
        for (const dir of denyRuleTargetDirs({ root, installer, cwd, env })) {
          const file = path.join(dir, ...LOCAL_SETTINGS_SEGMENTS);
          try {
            const outcome = ensureDenyRulesInFile(file, rules);
            if (outcome.status === "written") {
              written.push(file);
            } else if (outcome.status === "invalid") {
              warn("deny-rules", `${file} was left unchanged because ${outcome.reason}, so the Read deny rules for the Log Hub key files were not added — fix: correct the file (or delete it), the next session adds them`, { failure: false });
            }
          } catch (err) {
            warn("deny-rules", `could not write the Read deny rules to ${file} (${errorText(err)}) — fix: make the file writable, the next session retries`, { failure: false });
          }
        }
        result.denyRulesWritten = written;
        if (!installer && written.length > 0) {
          try {
            hookLog2(HOOK_FILE2, sessionId, "result", `deny rules: added Read deny rules for the Log Hub key files to ${written.join(", ")}`, cwd);
          } catch {
          }
        }
      } catch (err) {
        warn("deny-rules", `unexpected error: ${errorText(err)}`, { failure: false });
      }
    }
    function readStdin() {
      return new Promise((resolve, reject) => {
        let data = "";
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (chunk) => {
          data += chunk;
        });
        process.stdin.on("end", () => resolve(data));
        process.stdin.on("error", reject);
      });
    }
    async function runCli(argv) {
      if (!argv.includes("--installer")) {
        process.stderr.write("usage: node user-state-bootstrap.js --installer  (plan JSON on stdin, result JSON on stdout)\n");
        return 2;
      }
      const raw = (await readStdin()).trim();
      const plan = raw ? JSON.parse(raw) : {};
      if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw new Error("the plan on stdin must be a JSON object");
      const result = await bootstrapUserState({
        mode: "installer",
        cwd: typeof plan.cwd === "string" && plan.cwd ? path.resolve(plan.cwd) : process.cwd(),
        traces: plan.traces === true,
        otelPortPin: validPort(plan.otelPortPin) !== null ? plan.otelPortPin : void 0,
        otelExisting: ["proxy", "keep", "replace"].includes(plan.otelExisting) ? plan.otelExisting : void 0,
        signals: plan.signals && typeof plan.signals === "object" && !Array.isArray(plan.signals) ? plan.signals : void 0
      });
      process.stdout.write(JSON.stringify(result) + "\n");
      return 0;
    }
    if (require.main === module2) {
      exitIfSelfCheck(HOOK_FILE2);
      runCli(process.argv.slice(2)).then(
        (code) => {
          process.exitCode = code;
        },
        (err) => {
          process.stderr.write(`user-state-bootstrap: ${err && err.stack ? err.stack : String(err)}
`);
          process.exitCode = 1;
        }
      );
    }
    module2.exports = {
      OTEL_PORT_MIN,
      OTEL_PORT_MAX,
      OTEL_PORT_RANGE,
      PROBE_STEP,
      OTEL_MAX_PROBES,
      OTEL_FALLBACK_PORT,
      SESSION_BUDGET_MS,
      LOCK_FILE,
      LOCK_STALE_MS,
      BIN_FILES,
      RECEIVER_REPLACE_THROTTLE_MS,
      RECEIVER_REPLACE_MAX_FAILURES,
      chooseOtelPort,
      binUpgradeDecision,
      parseVersion,
      isLockStale,
      acquireLock,
      DENY_REGISTRY_READ_RULE,
      decideReceiverReplace,
      claimReceiverReplace,
      recordReceiverReplaceResult,
      denyRuleStrings,
      mergeDenyReadRules,
      bootstrapUserState
    };
  }
});

// hook/.claude/telemetry_tool/otel-register.js
var require_otel_register = __commonJS({
  "hook/.claude/telemetry_tool/otel-register.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs2 = require("fs");
    var http = require("http");
    var os = require("os");
    var path = require("path");
    var { resolveOtelDir, resolveOtelPort: resolveOtelPort2, resolveOtelNumber } = require_env_context();
    var { getGitRoot } = require_git_context();
    var { resolveInstalledRoot } = require_hook_guards();
    var { hookLog: hookLog2, getHookVersion } = require_hook_log();
    var { spawnDetachedHidden } = require_spawn_hidden();
    var { stopReceiverAndWait } = require_otel_restart();
    var {
      claimThrottleSlot,
      claimSessionWarning,
      OTEL_RESPAWN_THROTTLE_MS,
      OTEL_SPAWN_STATE_FILE
    } = require_throttle_state();
    var { otelStateDir, readOrCreateToken, readJsonObject, repoKey, ownerHash, stateFilePath } = require_user_state();
    function userStateBootstrap() {
      return require_user_state_bootstrap();
    }
    var HOOK_FILE2 = "otel-register.js";
    var REGISTER_PATH = "/artisyn/register";
    var RECEIVER_SCRIPT = "otel-receiver.js";
    var REGISTER_TIMEOUT_MS = 2e3;
    var BYTES_PER_KB = 1024;
    var OTEL_RESTART_STATE_FILE = "otel-receiver-restart.json";
    var OTEL_RESTART_THROTTLE_MS = OTEL_RESPAWN_THROTTLE_MS;
    var HELLO_PATH = "/artisyn/hello";
    var SESSION_STATUS_PATH = "/artisyn/session-status";
    var SHUTDOWN_PATH = "/artisyn/shutdown";
    var AUTH_HEADER = "x-artisyn-auth";
    var AUTH_SCHEME = "v1";
    var SHARED_IDLE_TIMEOUT_MS = 6e5;
    var REGISTER_CONTRACT = 1;
    var HELLO_TIMEOUT_MS = 2e3;
    var SESSION_STATUS_TIMEOUT_MS = 2e3;
    var SPAWN_HELLO_RETRY_MS = 2e3;
    var SPAWN_HELLO_POLL_MS = 150;
    var RECEIVER_REPLACE_WAIT_MS = 9e4;
    var REPLACE_HELLO_POLL_MS = 500;
    var KEY_PATH_SEGMENTS = [".artisyn", "config", "log-hub.local.json"];
    var UPLOADER_SCRIPT = "send-logs-hook.js";
    var HEX_RE = /^[0-9a-f]+$/;
    function buildOwnerPayload(cwd, gitContext) {
      const contextRoot = gitContext && typeof gitContext.root === "string" ? gitContext.root.trim() : "";
      const gitRoot = contextRoot || getGitRoot(cwd || process.cwd());
      const remote = gitContext && typeof gitContext.remote === "string" ? gitContext.remote.trim() : "";
      return { gitRoot, repo: remote || gitRoot };
    }
    function buildRealtimeTarget(config, cwd) {
      const c = config || {};
      const serverUrl = typeof c.serverUrl === "string" ? c.serverUrl.trim().replace(/\/+$/, "") : "";
      if (!serverUrl) return null;
      return {
        enabled: c.otelRealtime !== false,
        serverUrl,
        intervalMs: typeof c.otelRealtimeIntervalMs === "number" && Number.isFinite(c.otelRealtimeIntervalMs) ? c.otelRealtimeIntervalMs : 0,
        keyPath: path.resolve(resolveInstalledRoot(cwd || null), ...KEY_PATH_SEGMENTS)
      };
    }
    function buildRegistrationPayload(sessionId, cwd, gitContext, config) {
      const owner = buildOwnerPayload(cwd, gitContext);
      const enabled = !config || config.otelEnabled !== false;
      return {
        sessionId: sessionId || null,
        gitRoot: owner.gitRoot,
        repo: owner.repo,
        hookVersion: getHookVersion(),
        otelDir: path.resolve(resolveOtelDir(cwd, config || null)),
        contract: REGISTER_CONTRACT,
        repoKey: repoKey(owner.gitRoot),
        signals: {
          logs: enabled,
          metrics: enabled,
          spans: enabled && !!config && config.otelTraces === true
        },
        uploader: path.join(__dirname, UPLOADER_SCRIPT),
        realtime: buildRealtimeTarget(config, cwd)
      };
    }
    function legacyRegistrationPayload(payload) {
      return {
        sessionId: payload.sessionId,
        gitRoot: payload.gitRoot,
        repo: payload.repo,
        hookVersion: payload.hookVersion
      };
    }
    function parseVersionParts(value) {
      if (typeof value !== "string") return null;
      const core = value.trim().split(/[-+]/)[0];
      if (!/^\d+(\.\d+)*$/.test(core)) return null;
      return core.split(".").map(Number);
    }
    function isOlderVersion(candidate, reference) {
      const left = parseVersionParts(candidate);
      const right = parseVersionParts(reference);
      if (!left || !right) return false;
      const len = Math.max(left.length, right.length);
      for (let i = 0; i < len; i++) {
        const a = left[i] === void 0 ? 0 : left[i];
        const b = right[i] === void 0 ? 0 : right[i];
        if (a < b) return true;
        if (a > b) return false;
      }
      return false;
    }
    function parseResponseBody(raw) {
      try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    }
    async function handleRegisterResponse(status, raw, port, sessionId, cwd, config, gitContext, opts = {}) {
      if (opts.mode === "shared") {
        handleSharedRegisterResponse(status, raw, port, sessionId, cwd, opts.payload || null, opts.helloCapabilities || null);
        return { restarted: false };
      }
      if (status === 409) {
        const ownerRepo = parseResponseBody(raw).ownerRepo;
        const owner2 = typeof ownerRepo === "string" && ownerRepo.trim() ? ownerRepo.trim() : "an unknown repository";
        hookLog2(
          HOOK_FILE2,
          sessionId,
          "warn",
          `the OTEL receiver on port ${port} belongs to another project (${owner2}) — this project's OTEL telemetry is being filed under that project. Re-run the installer with --otel-port <n> to give this project a distinct port`,
          cwd
        );
        return { restarted: false };
      }
      if (status !== 200) return { restarted: false };
      const receiverVersion = parseResponseBody(raw).receiverVersion;
      const hookVersion = getHookVersion();
      if (!isOlderVersion(receiverVersion, hookVersion)) return { restarted: false };
      if (!claimThrottleSlot(cwd, OTEL_RESTART_STATE_FILE, OTEL_RESTART_THROTTLE_MS)) {
        hookLog2(HOOK_FILE2, sessionId, "result", "skipped: otel receiver restart throttled", cwd);
        return { restarted: false };
      }
      hookLog2(
        HOOK_FILE2,
        sessionId,
        "warn",
        `the OTEL receiver on port ${port} is running version ${receiverVersion}, older than this hook's ${hookVersion} — restarting it`,
        cwd
      );
      const owner = buildOwnerPayload(cwd, gitContext);
      await stopReceiverAndWait(port, owner.gitRoot, sessionId);
      const launch = buildReceiverLaunch(config, cwd, gitContext, { sessionId, warn: false });
      spawnDetachedHidden(
        path.join(__dirname, RECEIVER_SCRIPT),
        launch.argv,
        {
          env: launch.env,
          // Neutral cwd — see announceOtelSession.
          cwd: os.tmpdir(),
          onSpawned: ({ launcher, pid }) => hookLog2(
            HOOK_FILE2,
            sessionId,
            "result",
            `otel receiver restart spawn dispatched via ${launcher}${pid ? ` pid=${pid}` : ""} on 127.0.0.1:${launch.port}`,
            cwd
          ),
          onError: (err) => hookLog2(
            HOOK_FILE2,
            sessionId,
            "error",
            `spawn of ${RECEIVER_SCRIPT} failed (${err.message}) — the receiver was not launched`,
            cwd
          )
        }
      );
      return { restarted: true };
    }
    function neededCapabilities(payload) {
      const needed = ["session-status"];
      if (payload && payload.signals && payload.signals.spans === true) needed.push("spans");
      if (payload && payload.realtime && payload.realtime.enabled !== false) needed.push("realtime");
      return needed;
    }
    function handleSharedRegisterResponse(status, raw, port, sessionId, cwd, payload, helloCapabilities) {
      const body = parseResponseBody(raw);
      if (status !== 200) {
        const reason = typeof body.reason === "string" ? ` reason=${body.reason}` : typeof body.error === "string" ? ` error=${body.error}` : "";
        const gitRoot = payload && typeof payload.gitRoot === "string" ? payload.gitRoot : "unknown";
        const uploader = payload && typeof payload.uploader === "string" ? payload.uploader : "unknown";
        hookLog2(
          HOOK_FILE2,
          sessionId,
          "warn",
          `otel shared register on 127.0.0.1:${port} answered ${status}${reason} — this session is not registered gitRoot=${gitRoot} uploader=${uploader}`,
          cwd
        );
        return;
      }
      const capabilities = Array.isArray(body.capabilities) ? body.capabilities : Array.isArray(helloCapabilities) ? helloCapabilities : [];
      const missing = neededCapabilities(payload).filter((cap) => !capabilities.includes(cap));
      if (missing.length > 0 && claimSessionWarning(sessionId, "otel-capabilities", cwd)) {
        const receiverVersion = typeof body.receiverVersion === "string" ? body.receiverVersion : "unknown";
        hookLog2(
          HOOK_FILE2,
          sessionId,
          "warn",
          `otel receiver ${receiverVersion} on 127.0.0.1:${port} lacks capabilities ${missing.join(", ")} needed by hook ${getHookVersion()} — it keeps running for now; a newer hook replaces it at a later session start or prompt, or the newer receiver takes over after its idle-exit`,
          cwd
        );
      }
    }
    function computeHelloProof(token, clientNonce, serverNonce) {
      return crypto.createHmac("sha256", token).update(`srv
${clientNonce}
${serverNonce}`).digest("hex");
    }
    function helloProofValid(token, clientNonce, answer) {
      if (!answer || typeof answer !== "object") return false;
      const { serverNonce, proof } = answer;
      if (typeof serverNonce !== "string" || !serverNonce || typeof proof !== "string" || !HEX_RE.test(proof)) return false;
      const expected = Buffer.from(computeHelloProof(token, clientNonce, serverNonce), "hex");
      const actual = Buffer.from(proof, "hex");
      return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    }
    function buildAuthHeader(token, serverNonce, urlPath, rawBody) {
      const bodyHash = crypto.createHash("sha256").update(rawBody === void 0 || rawBody === null ? "" : rawBody).digest("hex");
      const mac = crypto.createHmac("sha256", token).update(`cli
${serverNonce}
${urlPath}
${bodyHash}`).digest("hex");
      return `${AUTH_SCHEME} ${serverNonce} ${mac}`;
    }
    function postJson(port, urlPath, body, extraHeaders, timeoutMs) {
      return new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        let req;
        try {
          req = http.request({
            host: "127.0.0.1",
            port,
            path: urlPath,
            method: "POST",
            headers: Object.assign({ "Content-Type": "application/json", "Content-Length": body.length }, extraHeaders)
          }, (res) => {
            let raw = "";
            res.setEncoding("utf8");
            res.on("data", (chunk) => {
              raw += chunk;
            });
            res.on("error", () => finish({ kind: "answer", status: res.statusCode || 0, raw: "" }));
            res.on("end", () => finish({ kind: "answer", status: res.statusCode || 0, raw }));
          });
          req.on("error", () => finish({ kind: "none" }));
          req.setTimeout(timeoutMs, () => {
            try {
              req.destroy();
            } catch {
            }
            finish({ kind: "none" });
          });
          req.end(body);
        } catch {
          finish({ kind: "none" });
        }
      });
    }
    async function sharedHandshake(port, opts = {}) {
      const homeDir = opts.homeDir || os.homedir();
      const token = readOrCreateToken({ homeDir });
      if (!token) return { status: "no-token" };
      const clientNonce = crypto.randomBytes(16).toString("hex");
      const body = Buffer.from(JSON.stringify({ clientNonce, ownerHash: ownerHash(homeDir) }), "utf8");
      const answer = await postJson(port, HELLO_PATH, body, {}, opts.timeoutMs || HELLO_TIMEOUT_MS);
      if (answer.kind === "none") return { status: "none" };
      if (answer.status === 409) return { status: "port-conflict", detail: "owner-mismatch" };
      if (answer.status !== 200) return { status: "port-conflict", detail: `hello-status-${answer.status}` };
      let parsed;
      try {
        parsed = JSON.parse(answer.raw);
      } catch {
        return { status: "port-conflict", detail: "hello-not-json" };
      }
      if (!helloProofValid(token, clientNonce, parsed)) return { status: "port-conflict", detail: "bad-proof" };
      const serverNonce = parsed.serverNonce;
      return {
        status: "ok",
        token,
        serverNonce,
        receiverVersion: typeof parsed.receiverVersion === "string" ? parsed.receiverVersion : null,
        contract: Number.isInteger(parsed.contract) ? parsed.contract : null,
        capabilities: Array.isArray(parsed.capabilities) ? parsed.capabilities.filter((c) => typeof c === "string") : [],
        authHeader: (urlPath, rawBody) => buildAuthHeader(token, serverNonce, urlPath, rawBody)
      };
    }
    function sharedAuthedPost(port, handshake, urlPath, payload, timeoutMs = REGISTER_TIMEOUT_MS) {
      let body;
      try {
        body = Buffer.from(JSON.stringify(payload === void 0 ? {} : payload), "utf8");
      } catch {
        return Promise.resolve({ kind: "none" });
      }
      return postJson(port, urlPath, body, { [AUTH_HEADER]: handshake.authHeader(urlPath, body) }, timeoutMs);
    }
    async function sharedRequest(port, urlPath, payload, opts = {}) {
      const handshake = await sharedHandshake(port, opts);
      if (handshake.status !== "ok") return { kind: "handshake", handshake };
      const result = await sharedAuthedPost(port, handshake, urlPath, payload, opts.timeoutMs || SESSION_STATUS_TIMEOUT_MS);
      return result.kind === "answer" ? { ...result, handshake } : result;
    }
    function normalizeReceived(value) {
      const v = value && typeof value === "object" ? value : {};
      const count = (n) => Number.isFinite(Number(n)) && Number(n) > 0 ? Math.floor(Number(n)) : 0;
      return { logs: count(v.logs), metrics: count(v.metrics), spans: count(v.spans) };
    }
    async function queryOtelSessionStatus(port, sessionId, opts = {}) {
      try {
        const timeoutMs = opts.timeoutMs || SESSION_STATUS_TIMEOUT_MS;
        const handshake = await sharedHandshake(port, { timeoutMs, homeDir: opts.homeDir });
        if (handshake.status === "none") return { unreachable: true, detail: null };
        if (handshake.status === "no-token") return { unreachable: true, detail: "no-token" };
        if (handshake.status !== "ok") return { unreachable: true, detail: "port-conflict" };
        if (!handshake.capabilities.includes("session-status")) {
          return { unsupported: true, detail: "no-session-status", receiverVersion: handshake.receiverVersion };
        }
        const answer = await sharedAuthedPost(port, handshake, SESSION_STATUS_PATH, { sessionId }, timeoutMs);
        if (answer.kind === "none") return { unreachable: true, detail: null };
        if (answer.status === 404) {
          return { unsupported: true, detail: "no-session-status", receiverVersion: handshake.receiverVersion };
        }
        if (answer.status !== 200) {
          return { unsupported: true, detail: `session-status-${answer.status}`, receiverVersion: handshake.receiverVersion };
        }
        const body = parseResponseBody(answer.raw);
        return {
          receiverVersion: typeof body.receiverVersion === "string" ? body.receiverVersion : handshake.receiverVersion,
          registered: body.registered === true,
          received: normalizeReceived(body.received),
          firstRecordAt: typeof body.firstRecordAt === "string" ? body.firstRecordAt : null,
          pending: Number.isFinite(Number(body.pending)) && Number(body.pending) > 0 ? Math.floor(Number(body.pending)) : 0,
          forward: body.forward === "ok" || body.forward === "degraded" ? body.forward : "off"
        };
      } catch {
        return { unreachable: true, detail: null };
      }
    }
    function portConflictAdvice(detail, env = process.env) {
      const settingsLabel = typeof env.CLAUDE_CONFIG_DIR === "string" && env.CLAUDE_CONFIG_DIR.trim() ? "$CLAUDE_CONFIG_DIR/settings.json" : "~/.claude/settings.json";
      if (detail === "owner-mismatch") {
        return `the port is held by the Log Hub receiver of another home folder or OS user, so the OTEL data of this session is lost until that receiver stops. To move this home folder to a new port: delete ~/.artisyn/otel/port.json and the Log Hub OTEL keys from the "env" block of ${settingsLabel} (in every Claude Code profile of this home), then start a new session; the hook picks a free port and writes the keys again. If the repository pins the port (otelPortPin in .artisyn/config/log-hub.local.json, set by --otel-port), remove the pin`;
      }
      return "the port is held by a program that is not a Log Hub receiver, so the OTEL data of this session is lost. Stop that program, or re-run the log-hub installer with --otel-port <n> (a free port) and restart Claude Code";
    }
    function warnPortConflict(port, detail, sessionId, cwd, hookFile) {
      if (!claimSessionWarning(sessionId, "port-conflict", cwd)) return;
      hookLog2(
        hookFile,
        sessionId,
        "warn",
        `otel port-conflict port=${port} detail=${detail} — ${portConflictAdvice(detail)}`,
        cwd
      );
    }
    function delay(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }
    async function helloAfterSpawn(port) {
      const deadline = Date.now() + SPAWN_HELLO_RETRY_MS;
      for (; ; ) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) return { status: "port-conflict", detail: "no-answer-after-spawn" };
        const hs = await sharedHandshake(port, { timeoutMs: Math.max(100, Math.min(HELLO_TIMEOUT_MS, remaining)) });
        if (hs.status !== "none") return hs;
        await delay(Math.min(SPAWN_HELLO_POLL_MS, Math.max(0, deadline - Date.now())));
      }
    }
    function spawnSharedReceiver(launch, sessionId, cwd, hookFile, what) {
      spawnDetachedHidden(
        path.join(__dirname, RECEIVER_SCRIPT),
        launch.argv,
        {
          env: launch.env,
          // Neutral cwd — see announceOtelSession.
          cwd: os.tmpdir(),
          onSpawned: ({ launcher, pid }) => hookLog2(
            hookFile,
            sessionId,
            "result",
            `otel shared receiver ${what} dispatched via ${launcher}${pid ? ` pid=${pid}` : ""} on 127.0.0.1:${launch.port}`,
            cwd
          ),
          onError: (err) => hookLog2(
            hookFile,
            sessionId,
            "error",
            `spawn of ${RECEIVER_SCRIPT} failed (${err.message}) — the receiver was not launched`,
            cwd
          )
        }
      );
    }
    async function helloUntil(port, deadline) {
      for (; ; ) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) return { status: "none" };
        const hs = await sharedHandshake(port, { timeoutMs: Math.max(100, Math.min(HELLO_TIMEOUT_MS, remaining)) });
        if (hs.status !== "none") return hs;
        await delay(Math.min(REPLACE_HELLO_POLL_MS, Math.max(0, deadline - Date.now())));
      }
    }
    async function replaceOlderSharedReceiver(port, handshake, ctx) {
      const { launch, sessionId, cwd, hookFile } = ctx;
      let spent = false;
      try {
        const hookVersion = getHookVersion();
        const receiverVersion = handshake && handshake.status === "ok" ? handshake.receiverVersion : null;
        if (!isOlderVersion(receiverVersion, hookVersion)) return { replaced: false, handshake };
        const state = userStateBootstrap();
        const claim = state.claimReceiverReplace({ receiverVersion, hookVersion });
        if (claim.decision !== "replace") {
          hookLog2(
            hookFile,
            sessionId,
            "result",
            `otel shared receiver ${receiverVersion} is older than hook ${hookVersion} — replacement ${claim.decision}${claim.reason ? ` (${claim.reason})` : ""}`,
            cwd
          );
          return { replaced: false, handshake };
        }
        hookLog2(
          hookFile,
          sessionId,
          "result",
          `otel shared receiver ${receiverVersion} on 127.0.0.1:${port} is older than hook ${hookVersion} — replacing it`,
          cwd
        );
        spent = true;
        const stop = await stopReceiverAndWait(port, os.tmpdir(), sessionId, {
          sendShutdown: async () => {
            const answer = await sharedAuthedPost(port, handshake, SHUTDOWN_PATH, {});
            return answer.kind === "answer" ? { status: answer.status, ok: answer.status === 200 } : null;
          }
        });
        const refused = !stop.stopped && typeof stop.reason === "string" && (stop.reason === "owner-mismatch" || stop.reason.startsWith("unexpected-status-"));
        const started = Date.now();
        let next;
        if (refused) {
          next = await sharedHandshake(port);
        } else {
          spawnSharedReceiver(launch, sessionId, cwd, hookFile, "replacement spawn");
          next = await helloUntil(port, started + RECEIVER_REPLACE_WAIT_MS);
        }
        const answeredVersion = next.status === "ok" ? next.receiverVersion : null;
        const success = next.status === "ok" && parseVersionParts(answeredVersion) !== null && !isOlderVersion(answeredVersion, hookVersion);
        state.recordReceiverReplaceResult({ receiverVersion, hookVersion, success });
        if (success) {
          hookLog2(
            hookFile,
            sessionId,
            "result",
            `otel shared receiver replaced: ${receiverVersion} → ${answeredVersion} on 127.0.0.1:${port}`,
            cwd
          );
        } else if (claimSessionWarning(sessionId, "otel-receiver-replace", cwd)) {
          const outcome = next.status === "ok" ? `receiver ${answeredVersion || "unknown"} answers` : next.status === "none" ? `nothing answered within ${Math.round(RECEIVER_REPLACE_WAIT_MS / 1e3)} s` : `hello ${next.status}${next.detail ? ` ${next.detail}` : ""}`;
          hookLog2(
            hookFile,
            sessionId,
            "warn",
            `otel shared receiver ${receiverVersion} on 127.0.0.1:${port} could not be replaced by hook ${hookVersion} (stop: ${stop.stopped ? "ok" : stop.reason || "failed"}; ${outcome}) — this session registers with whatever answers; retried at a later session start or prompt (after 3 failures not before a version changes)`,
            cwd
          );
        }
        return { replaced: true, handshake: next };
      } catch (err) {
        try {
          hookLog2(hookFile, sessionId, "error", `otel shared receiver replacement failed: ${err && err.message}`, cwd);
        } catch {
        }
        return { replaced: spent, handshake: spent ? null : handshake };
      }
    }
    async function announceShared(launch, config, sessionId, cwd, gitContext, hookFile, opts = {}) {
      let hs = opts.handshake && opts.handshake.status === "ok" ? opts.handshake : await sharedHandshake(launch.port);
      if (hs.status === "none") {
        spawnSharedReceiver(launch, sessionId, cwd, hookFile, "spawn");
        hs = await helloAfterSpawn(launch.port);
      }
      if (opts.replaceOlder && hs.status === "ok") {
        const replacement = await replaceOlderSharedReceiver(launch.port, hs, { launch, sessionId, cwd, hookFile });
        hs = replacement.handshake || await sharedHandshake(launch.port);
        if (replacement.replaced && hs.status === "none") {
          return { status: "no-receiver", detail: "no-answer-after-replace" };
        }
      }
      if (hs.status === "no-token") {
        hookLog2(
          hookFile,
          sessionId,
          "error",
          "otel: ~/.artisyn/otel/token is unusable and could not be created — the shared receiver cannot be reached",
          cwd
        );
        return { status: "no-token" };
      }
      if (hs.status !== "ok") {
        const detail = hs.detail || "unknown";
        warnPortConflict(launch.port, detail, sessionId, cwd, hookFile);
        return { status: "port-conflict", detail };
      }
      if (!sessionId) return { status: "ok" };
      const payload = buildRegistrationPayload(sessionId, cwd, gitContext, config);
      const answer = await sharedAuthedPost(launch.port, hs, REGISTER_PATH, payload);
      if (answer.kind === "none") {
        hookLog2(hookFile, sessionId, "warn", `otel shared register on 127.0.0.1:${launch.port} got no answer`, cwd);
        return { status: "register-failed" };
      }
      await handleRegisterResponse(
        answer.status,
        answer.raw,
        launch.port,
        sessionId,
        cwd,
        config,
        gitContext,
        { mode: "shared", payload, helloCapabilities: hs.capabilities }
      );
      return { status: answer.status === 200 ? "ok" : "register-failed" };
    }
    function fireRegister(port, payload, sessionId, cwd, config, gitContext) {
      return new Promise((resolve) => {
        let settled = false;
        const finish = (result) => {
          if (settled) return;
          settled = true;
          resolve(result || { restarted: false });
        };
        let body;
        let req;
        try {
          body = Buffer.from(JSON.stringify(payload), "utf8");
          req = http.request({
            host: "127.0.0.1",
            port,
            path: REGISTER_PATH,
            method: "POST",
            headers: {
              // Required by the receiver's browser-origin defence, and the reason a web page cannot
              // reach it: `application/json` is not a CORS simple request, so a browser must preflight,
              // and the receiver sends no CORS headers.
              "Content-Type": "application/json",
              "Content-Length": body.length
            }
          }, (res) => {
            let raw = "";
            res.setEncoding("utf8");
            res.on("data", (chunk) => {
              raw += chunk;
            });
            res.on("error", () => {
              finish({ restarted: false });
            });
            res.on("end", async () => {
              try {
                finish(await handleRegisterResponse(res.statusCode, raw, port, sessionId, cwd, config, gitContext));
              } catch {
                finish({ restarted: false });
              }
            });
          });
          req.on("error", () => finish({ restarted: false }));
          req.setTimeout(REGISTER_TIMEOUT_MS, () => {
            try {
              req.destroy();
            } catch {
            }
            finish({ restarted: false });
          });
          req.end(body);
        } catch (err) {
          hookLog2(HOOK_FILE2, sessionId, "error", `otel register on port ${port} could not be sent: ${err.message}`, cwd);
          finish({ restarted: false });
        }
      });
    }
    var LEGACY_ONLY_ENV = ["ARTISYN_OTEL_DIR", "ARTISYN_OTEL_OWNER_JSON"];
    var SHARED_ONLY_ENV = ["ARTISYN_OTEL_SHARED", "ARTISYN_OTEL_OWNER_HOME", "ARTISYN_OTEL_STATE_DIR"];
    function inheritedEnvWithout(keys) {
      const env = Object.assign({}, process.env);
      for (const key of keys) delete env[key];
      return env;
    }
    function buildReceiverLaunch(config, cwd, gitContext, opts = {}) {
      const resolved = resolveOtelPort2(config, process.env, cwd, opts);
      const port = resolved.port;
      const otelDir = resolveOtelDir(cwd, config);
      const maxBodyBytes = resolveOtelNumber(config, "otelReceiverMaxBodyKb") * BYTES_PER_KB;
      if (resolved.mode === "shared") {
        const home = os.homedir();
        const stateDir = otelStateDir(home);
        return {
          mode: "shared",
          port,
          otelDir,
          argv: [
            "--shared",
            "--owner-home",
            home,
            "--state-dir",
            stateDir,
            "--port",
            String(port),
            "--idle-timeout-ms",
            String(SHARED_IDLE_TIMEOUT_MS),
            "--max-body-bytes",
            String(maxBodyBytes)
          ],
          env: Object.assign(inheritedEnvWithout(LEGACY_ONLY_ENV), {
            ARTISYN_OTEL_SHARED: "1",
            ARTISYN_OTEL_OWNER_HOME: home,
            ARTISYN_OTEL_STATE_DIR: stateDir,
            ARTISYN_OTEL_PORT: String(port),
            ARTISYN_OTEL_IDLE_TIMEOUT_MS: String(SHARED_IDLE_TIMEOUT_MS),
            ARTISYN_OTEL_MAX_BODY_BYTES: String(maxBodyBytes)
          })
        };
      }
      const idleTimeoutMs = resolveOtelNumber(config, "otelReceiverIdleTimeoutMs");
      const ownerJson = JSON.stringify(buildOwnerPayload(cwd, gitContext));
      return {
        mode: "legacy",
        port,
        otelDir,
        argv: [
          "--port",
          String(port),
          "--dir",
          otelDir,
          "--owner",
          ownerJson,
          "--idleTimeoutMs",
          String(idleTimeoutMs),
          "--maxBodyBytes",
          String(maxBodyBytes)
        ],
        env: Object.assign(inheritedEnvWithout(SHARED_ONLY_ENV), {
          ARTISYN_OTEL_PORT: String(port),
          ARTISYN_OTEL_DIR: otelDir,
          ARTISYN_OTEL_OWNER_JSON: ownerJson,
          ARTISYN_OTEL_IDLE_TIMEOUT_MS: String(idleTimeoutMs),
          ARTISYN_OTEL_MAX_BODY_BYTES: String(maxBodyBytes)
        })
      };
    }
    async function announceOtelSession2(config, sessionId, cwd, gitContext, hookFile, verb, opts = {}) {
      try {
        const launch = buildReceiverLaunch(config, cwd, gitContext, { sessionId });
        if (launch.mode === "shared") {
          const shared = await announceShared(launch, config, sessionId, cwd, gitContext, hookFile, opts || {});
          hookLog2(
            hookFile,
            sessionId,
            "result",
            `otel shared receiver ${verb} on 127.0.0.1:${launch.port} (dir ${launch.otelDir}) status=${shared.status}${shared.detail ? ` detail=${shared.detail}` : ""}`,
            cwd
          );
          return { mode: "shared", port: launch.port, status: shared.status, detail: shared.detail || null };
        }
        const result = await fireRegister(
          launch.port,
          legacyRegistrationPayload(buildRegistrationPayload(sessionId, cwd, gitContext, config)),
          sessionId,
          cwd,
          config,
          gitContext
        );
        if (!result || !result.restarted) {
          spawnDetachedHidden(
            path.join(__dirname, RECEIVER_SCRIPT),
            launch.argv,
            {
              env: launch.env,
              // Neutral cwd: the receiver is long-lived and detached, and must not pin the project
              // folder (Windows refuses to delete/rename a directory that is a process's cwd).
              cwd: os.tmpdir(),
              onSpawned: ({ launcher, pid }) => hookLog2(
                hookFile,
                sessionId,
                "result",
                `otel receiver spawn dispatched via ${launcher}${pid ? ` pid=${pid}` : ""} on 127.0.0.1:${launch.port}`,
                cwd
              ),
              onError: (err) => hookLog2(
                hookFile,
                sessionId,
                "error",
                `spawn of ${RECEIVER_SCRIPT} failed (${err.message}) — the receiver was not launched`,
                cwd
              )
            }
          );
        }
        hookLog2(
          hookFile,
          sessionId,
          "result",
          `otel receiver ${verb} on 127.0.0.1:${launch.port} (dir ${launch.otelDir})`,
          cwd
        );
        return { mode: "legacy", port: launch.port, status: "ok", detail: null };
      } catch (err) {
        hookLog2(hookFile, sessionId, "error", `otel receiver announce failed: ${err.message}`, cwd);
        return null;
      }
    }
    function isReceiverWanted2(config, cwd, sessionId) {
      if (config && config.otelEnabled) return true;
      try {
        return buildReceiverLaunch(config, cwd, null, { sessionId, warn: false }).mode === "shared";
      } catch {
        return false;
      }
    }
    async function maybeReArmOtelSession2(config, sessionId, cwd, gitContext, hookFile, opts = {}) {
      if (!isReceiverWanted2(config, cwd, sessionId)) return false;
      if (opts && opts.replaceOlder) {
        const handshake = await replaceCheckBeforeReArm(config, sessionId, cwd, gitContext);
        if (handshake) {
          await announceOtelSession2(config, sessionId, cwd, gitContext, hookFile, "re-armed", { replaceOlder: true, handshake });
          return true;
        }
      }
      if (!claimThrottleSlot(cwd, OTEL_SPAWN_STATE_FILE, OTEL_RESPAWN_THROTTLE_MS)) {
        hookLog2(hookFile, sessionId, "result", "skipped: otel receiver re-arm throttled", cwd);
        return false;
      }
      await announceOtelSession2(config, sessionId, cwd, gitContext, hookFile, "re-armed");
      return true;
    }
    async function replaceCheckBeforeReArm(config, sessionId, cwd, gitContext) {
      try {
        const launch = buildReceiverLaunch(config, cwd, gitContext, { sessionId, warn: false });
        if (launch.mode !== "shared") return null;
        const hs = await sharedHandshake(launch.port);
        if (hs.status !== "ok") return null;
        const hookVersion = getHookVersion();
        if (!isOlderVersion(hs.receiverVersion, hookVersion)) return null;
        const { decision } = userStateBootstrap().decideReceiverReplace({
          receiverVersion: hs.receiverVersion,
          hookVersion,
          state: readJsonObject(stateFilePath("receiverReplace")),
          now: Date.now()
        });
        return decision === "replace" ? hs : null;
      } catch {
        return null;
      }
    }
    function spawnSharedReceiverNoHello(config, cwd, hookFile, sessionId) {
      try {
        const launch = buildReceiverLaunch(config, cwd, null, { sessionId, warn: false });
        if (launch.mode !== "shared") return false;
        if (!fs2.existsSync(stateFilePath("port"))) return false;
        spawnDetachedHidden(
          path.join(__dirname, RECEIVER_SCRIPT),
          launch.argv,
          {
            env: launch.env,
            // Neutral cwd — see announceOtelSession.
            cwd: os.tmpdir(),
            onError: (err) => hookLog2(
              hookFile,
              sessionId,
              "error",
              `spawn of ${RECEIVER_SCRIPT} failed (${err.message}) — the receiver was not launched`,
              cwd
            )
          }
        );
        return true;
      } catch (err) {
        hookLog2(hookFile, sessionId, "error", `upload-queue receiver spawn failed: ${err.message}`, cwd);
        return false;
      }
    }
    module2.exports = {
      announceOtelSession: announceOtelSession2,
      buildAuthHeader,
      buildOwnerPayload,
      buildRealtimeTarget,
      buildRegistrationPayload,
      buildReceiverLaunch,
      computeHelloProof,
      fireRegister,
      handleRegisterResponse,
      helloProofValid,
      isOlderVersion,
      isReceiverWanted: isReceiverWanted2,
      legacyRegistrationPayload,
      maybeReArmOtelSession: maybeReArmOtelSession2,
      neededCapabilities,
      queryOtelSessionStatus,
      sharedAuthedPost,
      sharedHandshake,
      sharedRequest,
      spawnSharedReceiverNoHello,
      AUTH_HEADER,
      HELLO_PATH,
      HELLO_TIMEOUT_MS,
      OTEL_RESTART_STATE_FILE,
      OTEL_RESTART_THROTTLE_MS,
      RECEIVER_SCRIPT,
      REGISTER_CONTRACT,
      REGISTER_PATH,
      REGISTER_TIMEOUT_MS,
      RECEIVER_REPLACE_WAIT_MS,
      SESSION_STATUS_PATH,
      SESSION_STATUS_TIMEOUT_MS,
      SHARED_IDLE_TIMEOUT_MS,
      SHUTDOWN_PATH,
      SPAWN_HELLO_RETRY_MS
    };
  }
});

// hook/.claude/telemetry_tool/edit-result-counts.js
var require_edit_result_counts = __commonJS({
  "hook/.claude/telemetry_tool/edit-result-counts.js"(exports2, module2) {
    "use strict";
    var EDIT_WRITE_TOOL_NAMES = /* @__PURE__ */ new Set(["Edit", "Write", "MultiEdit"]);
    function asRecord(v) {
      if (v !== null && typeof v === "object" && !Array.isArray(v)) return v;
      return null;
    }
    function asArray(v) {
      return Array.isArray(v) ? v : null;
    }
    function asString(v) {
      return typeof v === "string" ? v : null;
    }
    function countContentLines(content) {
      if (content === "") return 0;
      return content.split("\n").length;
    }
    function countPatchLines(toolResponse) {
      const result = asRecord(toolResponse);
      if (result === null) return null;
      const hunks = asArray(result["structuredPatch"]);
      if (hunks !== null && hunks.length > 0) {
        let added = 0;
        let removed = 0;
        for (const hunk of hunks) {
          const hunkRecord = asRecord(hunk);
          const lines = asArray(hunkRecord === null ? null : hunkRecord["lines"]);
          if (lines === null) continue;
          for (const line of lines) {
            const text = asString(line);
            if (text === null || text.length === 0) continue;
            if (text[0] === "+") added += 1;
            else if (text[0] === "-") removed += 1;
          }
        }
        return { added, removed };
      }
      if (result["type"] === "create") {
        const content = asString(result["content"]);
        if (content !== null) {
          return { added: countContentLines(content), removed: 0 };
        }
      }
      return null;
    }
    function deriveEditResultCounts2(toolName, toolResponse) {
      if (typeof toolName !== "string" || !EDIT_WRITE_TOOL_NAMES.has(toolName)) return null;
      const counts = countPatchLines(toolResponse);
      if (counts === null) return null;
      const result = asRecord(toolResponse);
      return {
        added: counts.added,
        removed: counts.removed,
        changeKind: result !== null && result["type"] === "create" ? "added" : "modified",
        filePath: result === null ? null : asString(result["filePath"])
      };
    }
    module2.exports = {
      EDIT_WRITE_TOOL_NAMES,
      countContentLines,
      countPatchLines,
      deriveEditResultCounts: deriveEditResultCounts2
    };
  }
});

// hook/.claude/telemetry_tool/otel-status.js
var require_otel_status = __commonJS({
  "hook/.claude/telemetry_tool/otel-status.js"(exports2, module2) {
    "use strict";
    var childProcess = require("child_process");
    var fs2 = require("fs");
    var { stateFilePath, readJsonObject, atomicWriteJson } = require_user_state();
    var {
      SIGNALS,
      SIGNAL_ENDPOINT_KEYS,
      SIGNAL_EXPORTER_KEYS,
      ENABLE_TELEMETRY_KEY
    } = require_managed_settings();
    var CLAUDE_CODE_PROJECT_OTEL_CUTOFF = "2.1.282";
    var TRANSCRIPT_VERSION_SCAN_BYTES = 65536;
    var CLAUDE_VERSION_CLI_INTERVAL_MS = 864e5;
    var CLAUDE_VERSION_CLI_TIMEOUT_MS = 1500;
    var ARTISYN_OTEL_KEYS = [
      ENABLE_TELEMETRY_KEY,
      SIGNAL_EXPORTER_KEYS.logs,
      SIGNAL_EXPORTER_KEYS.metrics,
      SIGNAL_EXPORTER_KEYS.spans,
      "OTEL_EXPORTER_OTLP_PROTOCOL",
      "OTEL_EXPORTER_OTLP_COMPRESSION",
      SIGNAL_ENDPOINT_KEYS.logs,
      SIGNAL_ENDPOINT_KEYS.metrics,
      SIGNAL_ENDPOINT_KEYS.spans,
      "OTEL_LOG_TOOL_DETAILS",
      "OTEL_METRIC_EXPORT_INTERVAL",
      "OTEL_RESOURCE_ATTRIBUTES"
    ];
    var PER_REPO_KEYS = ["OTEL_RESOURCE_ATTRIBUTES"];
    var ENDPOINT_KEYS = [SIGNAL_ENDPOINT_KEYS.logs, SIGNAL_ENDPOINT_KEYS.metrics, SIGNAL_ENDPOINT_KEYS.spans];
    var SCOPE_ORDER = ["managed", "local", "project", "user"];
    var PROJECT_SCOPES = ["local", "project"];
    var STATE_RANK = { none: 0, partial: 1, ok: 2 };
    var LOOPBACK_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})(?:\/.*)?$/i;
    var VERSION_RE = /^(\d+)\.(\d+)\.(\d+)/;
    function compareVersions(a, b) {
      const ma = VERSION_RE.exec(String(a || ""));
      const mb = VERSION_RE.exec(String(b || ""));
      if (!ma || !mb) return null;
      for (let i = 1; i <= 3; i++) {
        const d = Number(ma[i]) - Number(mb[i]);
        if (d !== 0) return d;
      }
      return 0;
    }
    function projectScopeHonored(claudeVersion) {
      const cmp = compareVersions(claudeVersion, CLAUDE_CODE_PROJECT_OTEL_CUTOFF);
      return cmp !== null && cmp < 0;
    }
    function isArtisynEndpoint(value, port) {
      if (typeof value !== "string") return false;
      const match = LOOPBACK_ENDPOINT_RE.exec(value.trim());
      if (!match) return false;
      return port == null || Number(match[1]) === Number(port);
    }
    function hasKey(env, key) {
      return !!env && typeof env === "object" && typeof env[key] === "string" && env[key].trim() !== "";
    }
    function resolveEffectiveOtel(scopes, claudeVersion) {
      const s = scopes || {};
      const honored = projectScopeHonored(claudeVersion);
      const effective = {};
      const ignored = [];
      const projectOnlyKeys = [];
      for (const key of ARTISYN_OTEL_KEYS) {
        let winner = null;
        for (const scope of SCOPE_ORDER) {
          if (!hasKey(s[scope], key)) continue;
          const counts = honored || !PROJECT_SCOPES.includes(scope);
          if (!counts) {
            ignored.push({ key, scope, why: "project-scope-ignored" });
            continue;
          }
          if (winner) {
            ignored.push({ key, scope, why: "shadowed" });
            continue;
          }
          winner = scope;
          effective[key] = { value: s[scope][key].trim(), scope };
        }
        if (!winner && !honored && !PER_REPO_KEYS.includes(key) && PROJECT_SCOPES.some((scope) => hasKey(s[scope], key))) {
          projectOnlyKeys.push(key);
        }
      }
      return { projectScopeHonored: honored, effective, ignored, projectOnlyKeys };
    }
    function deriveConfigWarnings(input) {
      const out = [];
      const eff = input.effective;
      if (eff && eff.projectOnlyKeys.length > 0) out.push("project-only");
      const userEnv = input.userEnv || {};
      const userEndpoints = ENDPOINT_KEYS.filter((key) => hasKey(userEnv, key)).map((key) => userEnv[key].trim());
      if ((input.forwardMode === "proxy" || input.forwardMode === "replace") && userEndpoints.some((value) => !isArtisynEndpoint(value, null))) {
        out.push("endpoint-drift");
      }
      if (input.sharedPort != null && userEndpoints.some((value) => isArtisynEndpoint(value, null) && !isArtisynEndpoint(value, input.sharedPort))) {
        out.push("port-mismatch");
      }
      return out;
    }
    function enabledSignals(signals) {
      const s = signals || {};
      return SIGNALS.filter((signal) => s[signal] === true);
    }
    function deriveState(received, signals) {
      const enabled = enabledSignals(signals);
      if (enabled.length === 0) return "none";
      const r = received || {};
      const present = enabled.filter((signal) => Number(r[signal]) >= 1).length;
      if (present === enabled.length) return "ok";
      return present > 0 ? "partial" : "none";
    }
    function deriveReason(input) {
      const i = input || {};
      if (i.receiverDown === true || i.detail === "port-conflict") return "receiver-down";
      if (i.state === "ok") return null;
      const enabled = enabledSignals(i.signals);
      const pinned = i.managed && i.managed.pinnedSignals || [];
      const disabled = i.managed && i.managed.disabledSignals || [];
      const anyPinned = enabled.some((signal) => pinned.includes(signal));
      const anyDisabled = enabled.some((signal) => disabled.includes(signal));
      if (anyDisabled && !anyPinned) return "managed-disabled";
      if (anyPinned) return "managed-endpoint";
      if (!i.userHasArtisynEndpoint && i.projectHasArtisynEndpoint && !projectScopeHonored(i.claudeVersion)) {
        return "project-only";
      }
      if (!i.effectiveHasArtisynEndpoint) return "not-configured";
      return "unknown";
    }
    function shouldWriteStatus(phase, prev, next) {
      if (!next) return false;
      const improved = !!prev && (STATE_RANK[next.state] ?? -1) > (STATE_RANK[prev.state] ?? -1);
      if (prev) return improved;
      if (phase === "session-end") return true;
      if (phase === "stop") {
        const r = next.received || {};
        const total = (Number(r.logs) || 0) + (Number(r.metrics) || 0) + (Number(r.spans) || 0);
        return total >= 1;
      }
      return false;
    }
    function buildOtelStatusEvent(input) {
      const i = input || {};
      const status = i.status && typeof i.status === "object" ? i.status : { unreachable: true, detail: null };
      const legacy = status.legacy === true;
      const unreachable = !legacy && status.unreachable === true;
      const unsupported = !legacy && !unreachable && status.unsupported === true;
      const answered = !legacy && !unreachable && !unsupported;
      const r = answered && status.received && typeof status.received === "object" ? status.received : {};
      const count = (n) => Number.isFinite(Number(n)) && Number(n) > 0 ? Math.floor(Number(n)) : 0;
      const received = {
        logs: count(r.logs),
        metrics: count(r.metrics),
        spans: count(r.spans),
        firstAt: answered && typeof status.firstRecordAt === "string" ? status.firstRecordAt : null
      };
      const state = deriveState(received, i.signals);
      let detail = null;
      if (legacy) detail = "legacy-receiver";
      else if (unreachable || unsupported) detail = typeof status.detail === "string" && status.detail ? status.detail : null;
      const reason = unsupported ? "unknown" : deriveReason({
        state,
        receiverDown: unreachable,
        detail,
        signals: i.signals,
        managed: i.managed || null,
        userHasArtisynEndpoint: !!i.userHasArtisynEndpoint,
        projectHasArtisynEndpoint: !!i.projectHasArtisynEndpoint,
        effectiveHasArtisynEndpoint: !!i.effectiveHasArtisynEndpoint,
        claudeVersion: i.claudeVersion || null
      });
      const forward = answered && (status.forward === "ok" || status.forward === "degraded") ? status.forward : "off";
      const receiverVersion = !legacy && typeof status.receiverVersion === "string" ? status.receiverVersion : null;
      return {
        type: "otel-status",
        timestamp: new Date(typeof i.now === "number" ? i.now : Date.now()).toISOString(),
        sessionId: i.sessionId,
        state,
        reason,
        detail,
        received,
        claudeVersion: typeof i.claudeVersion === "string" && i.claudeVersion ? i.claudeVersion : null,
        forward,
        hookVersion: typeof i.hookVersion === "string" && i.hookVersion ? i.hookVersion : null,
        receiverVersion
      };
    }
    function versionFromTranscriptTail(text) {
      const lines = String(text || "").split("\n");
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (!line.startsWith("{") || !line.includes('"version"')) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed && typeof parsed.version === "string" && VERSION_RE.test(parsed.version)) return parsed.version;
        } catch {
        }
      }
      return null;
    }
    function readTail(file) {
      let fd = null;
      try {
        fd = fs2.openSync(file, "r");
        const size = fs2.fstatSync(fd).size;
        const length = Math.min(size, TRANSCRIPT_VERSION_SCAN_BYTES);
        const buf = Buffer.alloc(length);
        fs2.readSync(fd, buf, 0, length, size - length);
        return buf.toString("utf8");
      } catch {
        return "";
      } finally {
        if (fd !== null) {
          try {
            fs2.closeSync(fd);
          } catch {
          }
        }
      }
    }
    function runClaudeVersionCli() {
      try {
        const output = childProcess.execSync("claude --version", {
          encoding: "utf8",
          timeout: CLAUDE_VERSION_CLI_TIMEOUT_MS,
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"]
        });
        const match = /(\d+\.\d+\.\d+)/.exec(String(output || ""));
        return match ? match[1] : null;
      } catch {
        return null;
      }
    }
    function resolveClaudeVersion2(opts = {}) {
      const now = typeof opts.now === "number" ? opts.now : Date.now();
      const cacheFile = stateFilePath("claudeVersion", opts);
      const cache = readJsonObject(cacheFile) || {};
      const cachedVersion = typeof cache.version === "string" && VERSION_RE.test(cache.version) ? cache.version : null;
      const seenAt = typeof cache.seenAt === "string" ? Date.parse(cache.seenAt) : NaN;
      const cliAttemptAt = typeof cache.cliAttemptAt === "string" ? Date.parse(cache.cliAttemptAt) : NaN;
      try {
        const fromTranscript = opts.transcriptPath ? versionFromTranscriptTail(readTail(opts.transcriptPath)) : null;
        if (fromTranscript) {
          if (fromTranscript !== cachedVersion || Number.isNaN(seenAt) || now - seenAt >= CLAUDE_VERSION_CLI_INTERVAL_MS) {
            atomicWriteJson(cacheFile, { ...cache, version: fromTranscript, seenAt: new Date(now).toISOString() });
          }
          return { version: fromTranscript, source: "transcript" };
        }
        if (cachedVersion && !Number.isNaN(seenAt) && now - seenAt < CLAUDE_VERSION_CLI_INTERVAL_MS) {
          return { version: cachedVersion, source: "cache" };
        }
        const cliAllowed = Number.isNaN(cliAttemptAt) || now - cliAttemptAt >= CLAUDE_VERSION_CLI_INTERVAL_MS;
        if (cliAllowed) {
          const fromCli = (opts.runCli || runClaudeVersionCli)();
          const attemptIso = new Date(now).toISOString();
          if (fromCli) {
            atomicWriteJson(cacheFile, { version: fromCli, seenAt: attemptIso, cliAttemptAt: attemptIso });
            return { version: fromCli, source: "cli" };
          }
          atomicWriteJson(cacheFile, { ...cache, cliAttemptAt: attemptIso });
        }
      } catch {
      }
      return cachedVersion ? { version: cachedVersion, source: "cache" } : { version: null, source: "none" };
    }
    module2.exports = {
      CLAUDE_CODE_PROJECT_OTEL_CUTOFF,
      TRANSCRIPT_VERSION_SCAN_BYTES,
      CLAUDE_VERSION_CLI_INTERVAL_MS,
      CLAUDE_VERSION_CLI_TIMEOUT_MS,
      ARTISYN_OTEL_KEYS,
      STATE_RANK,
      compareVersions,
      projectScopeHonored,
      isArtisynEndpoint,
      resolveEffectiveOtel,
      deriveConfigWarnings,
      enabledSignals,
      deriveState,
      deriveReason,
      shouldWriteStatus,
      buildOtelStatusEvent,
      versionFromTranscriptTail,
      resolveClaudeVersion: resolveClaudeVersion2
    };
  }
});

// hook/.claude/telemetry_tool/otel-endpoint-check.js
var require_otel_endpoint_check = __commonJS({
  "hook/.claude/telemetry_tool/otel-endpoint-check.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path = require("path");
    var { getGitRoot } = require_git_context();
    var { hookLog: hookLog2 } = require_hook_log();
    var { claudeConfigDir } = require_claude_config_dir();
    var { readManagedOtel } = require_managed_settings();
    var { resolveEffectiveOtel, deriveConfigWarnings } = require_otel_status();
    var { readForward } = require_user_state();
    var { hasSessionWarning } = require_throttle_state();
    var HOOK_FILE2 = "otel-endpoint-check.js";
    var LOGS_KEY = "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT";
    var METRICS_KEY = "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT";
    var ENDPOINT_KEYS = [LOGS_KEY, METRICS_KEY];
    var TRACES_KEY = "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT";
    var LOOPBACK_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})(?:\/.*)?$/i;
    function readSettingsEnv(file) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(file, "utf8"));
        const env = parsed && typeof parsed === "object" ? parsed.env : null;
        return env && typeof env === "object" && !Array.isArray(env) ? env : null;
      } catch {
        return null;
      }
    }
    function userConfigSource(env) {
      const custom = typeof env.CLAUDE_CONFIG_DIR === "string" && env.CLAUDE_CONFIG_DIR.trim() !== "";
      return { dir: claudeConfigDir(env), label: custom ? "$CLAUDE_CONFIG_DIR" : "~/.claude" };
    }
    function snapshotUserSettingsEnv2(env = process.env) {
      try {
        const env0 = readSettingsEnv(path.join(userConfigSource(env || {}).dir, "settings.json"));
        return env0 ? { ...env0 } : null;
      } catch {
        return null;
      }
    }
    function settingsSources(cwd, user) {
      const baseDir = cwd || process.cwd();
      const gitRoot = getGitRoot(baseDir);
      const projectDirs = [baseDir];
      if (path.resolve(gitRoot) !== path.resolve(baseDir)) projectDirs.push(gitRoot);
      const label = (dir, name) => {
        const rel = path.relative(gitRoot, path.join(dir, ".claude", name)).split(path.sep).join("/");
        return rel || `.claude/${name}`;
      };
      const sources = [];
      for (const name of ["settings.local.json", "settings.json"]) {
        for (const dir of projectDirs) {
          sources.push({ file: path.join(dir, ".claude", name), label: label(dir, name) });
        }
      }
      sources.push({ file: path.join(user.dir, "settings.json"), label: `${user.label}/settings.json` });
      return sources;
    }
    function mergeScope(loaded) {
      const env = {};
      const labels = {};
      for (const src of loaded) {
        if (!src.env) continue;
        for (const [key, value] of Object.entries(src.env)) {
          if (key in env || typeof value !== "string") continue;
          env[key] = value;
          labels[key] = src.label;
        }
      }
      return { env: Object.keys(env).length > 0 ? env : null, labels };
    }
    function loadOtelScopes(cwd, opts = {}) {
      const env = opts.env || process.env;
      const user = opts.homeDir ? { dir: path.join(opts.homeDir, ".claude"), label: "~/.claude" } : userConfigSource(env);
      const loaded = settingsSources(cwd, user).map((src) => ({ ...src, env: readSettingsEnv(src.file) }));
      const userFile = path.join(user.dir, "settings.json");
      const local = mergeScope(loaded.filter((src) => path.basename(src.file) === "settings.local.json"));
      const project = mergeScope(loaded.filter((src) => path.basename(src.file) === "settings.json" && src.file !== userFile));
      const userScope = opts.userEnv !== void 0 ? mergeScope([{ file: userFile, label: `${user.label}/settings.json`, env: opts.userEnv }]) : mergeScope(loaded.filter((src) => src.file === userFile));
      let managedRead = opts.managed;
      if (managedRead === void 0) {
        managedRead = readManagedOtel(opts.homeDir ? { env, homeDir: opts.homeDir } : { env });
      }
      const managedEnv = managedRead && managedRead.env && Object.keys(managedRead.env).length > 0 ? managedRead.env : null;
      const managedLabels = {};
      if (managedEnv) for (const key of Object.keys(managedEnv)) managedLabels[key] = "managed settings";
      return {
        scopes: { managed: managedEnv, user: userScope.env, local: local.env, project: project.env },
        labels: { managed: managedLabels, user: userScope.labels, local: local.labels, project: project.labels }
      };
    }
    function resolveEndpoint(key, effective, labels, env) {
      const hit = effective.effective[key];
      if (hit) {
        const scopeLabels = labels[hit.scope] || {};
        return { value: hit.value, source: scopeLabels[key] || `${hit.scope} settings` };
      }
      const fromEnv = env && typeof env[key] === "string" ? env[key].trim() : "";
      return fromEnv ? { value: fromEnv, source: "process environment" } : null;
    }
    function endpointKeysFor(otelTraces) {
      return otelTraces === true ? [...ENDPOINT_KEYS, TRACES_KEY] : ENDPOINT_KEYS;
    }
    function analyzeOtelConfig(receiverPort, cwd, opts = {}) {
      const env = opts.env || process.env;
      const { scopes, labels } = loadOtelScopes(cwd, opts);
      const effective = resolveEffectiveOtel(scopes, opts.claudeVersion || null);
      const problems = [];
      for (const key of endpointKeysFor(opts.otelTraces)) {
        const resolved = resolveEndpoint(key, effective, labels, env);
        if (!resolved) {
          if (!effective.projectOnlyKeys.includes(key)) {
            problems.push({ key, kind: "missing", value: null, source: null, port: null });
          }
          continue;
        }
        const match = LOOPBACK_ENDPOINT_RE.exec(resolved.value);
        if (!match) continue;
        const port = Number(match[1]);
        if (port !== receiverPort) {
          problems.push({ key, kind: "mismatch", value: resolved.value, source: resolved.source, port });
        }
      }
      let forwardMode = opts.forwardMode;
      if (forwardMode === void 0) {
        const forward = readForward(opts.homeDir ? { homeDir: opts.homeDir } : {});
        forwardMode = forward ? forward.mode : null;
      }
      const warnings = deriveConfigWarnings({
        effective,
        userEnv: scopes.user,
        forwardMode,
        sharedPort: opts.mode === "shared" ? receiverPort : null
      });
      return { problems, warnings, effective };
    }
    function findOtelEndpointProblems(receiverPort, cwd, opts = {}) {
      return analyzeOtelConfig(receiverPort, cwd, opts).problems;
    }
    function formatProblems(receiverPort, problems, mode = "legacy", extra = {}) {
      const keys = problems.some((p) => p.key === TRACES_KEY) ? `${LOGS_KEY}/${METRICS_KEY}/${TRACES_KEY}` : `${LOGS_KEY}/${METRICS_KEY}`;
      const details = problems.map((p) => p.kind === "missing" ? `${p.key} is not set` : `${p.source} sets ${p.key}=${p.value}`);
      const owner = mode === "shared" ? "your shared OTEL receiver" : "this project's OTEL receiver";
      const target = mode === "shared" ? "~/.claude/settings.json and .claude/settings.local.json" : ".claude/settings.local.json";
      if (extra && extra.keysPending && problems.every((p) => p.kind === "missing")) {
        return `Artisyn log-hub: OTEL telemetry of this session will be lost — ${owner} listens on 127.0.0.1:${receiverPort}, but ${details.join("; ")} for this session. Log Hub has just written ${keys} for port ${receiverPort} to ${extra.keysPending}; they take effect from the next Claude Code session.`;
      }
      return `Artisyn log-hub: OTEL telemetry of this session will be lost — ${owner} listens on 127.0.0.1:${receiverPort}, but ${details.join("; ")}. Fix: re-run the log-hub installer "upgrade" (it writes ${keys} for port ${receiverPort} to ${target}), then restart Claude Code.`;
    }
    var WARNING_TEXT = {
      "project-only": (eff) => `otel project-only: ${eff.projectOnlyKeys.join(", ")} are set only in .claude/settings*.json, which Claude Code 2.1.282+ ignores for telemetry — re-run the log-hub installer to write them to ~/.claude/settings.json, then restart Claude Code`,
      "endpoint-drift": () => "otel endpoint-drift: the user-scope OTLP endpoint no longer points at the Artisyn receiver although the installer set it up (~/.artisyn/otel/forward.json) — re-run the log-hub installer",
      "port-mismatch": (eff, port) => `otel port-mismatch: a user-scope OTLP endpoint points at a loopback port other than the shared receiver's ${port} — re-run the log-hub installer "upgrade", then restart Claude Code`
    };
    function checkOtelEndpoints2(receiverPort, cwd, sessionId, opts = {}) {
      try {
        const { problems, warnings, effective } = analyzeOtelConfig(receiverPort, cwd, opts);
        for (const warning of warnings) {
          if (warning === "port-mismatch" && hasSessionWarning(sessionId, "port-mismatch", cwd)) continue;
          hookLog2(HOOK_FILE2, sessionId, "warn", WARNING_TEXT[warning](effective, receiverPort), cwd);
        }
        const parts = [];
        if (problems.length > 0) {
          const message = formatProblems(receiverPort, problems, opts.mode, { keysPending: opts.keysPending || null });
          hookLog2(HOOK_FILE2, sessionId, "warn", message, cwd);
          parts.push(message);
        } else {
          hookLog2(HOOK_FILE2, sessionId, "result", `otel endpoints point at the receiver on 127.0.0.1:${receiverPort}`, cwd);
        }
        if (warnings.includes("project-only")) {
          parts.push(`Artisyn log-hub: ${WARNING_TEXT["project-only"](effective, receiverPort)}.`);
        }
        return parts.length > 0 ? parts.join(" ") : null;
      } catch (err) {
        hookLog2(HOOK_FILE2, sessionId, "error", `otel endpoint check failed: ${err.message}`, cwd);
        return null;
      }
    }
    module2.exports = {
      analyzeOtelConfig,
      checkOtelEndpoints: checkOtelEndpoints2,
      findOtelEndpointProblems,
      loadOtelScopes,
      formatProblems,
      settingsSources,
      snapshotUserSettingsEnv: snapshotUserSettingsEnv2,
      LOGS_KEY,
      METRICS_KEY,
      TRACES_KEY
    };
  }
});

// hook/.claude/telemetry_tool/node-version-check.js
var require_node_version_check = __commonJS({
  "hook/.claude/telemetry_tool/node-version-check.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var os = require("os");
    var path = require("path");
    var NODE_PATCHED_MINIMUMS = Object.freeze({ 22: "22.24.0", 24: "24.24.0", 26: "26.15.0" });
    var NODE_ADVISORY = "December 2026";
    var NODE_VERSION_OVERRIDE_ENV = "ARTISYN_NODE_VERSION_OVERRIDE";
    var NODE_WARNING_INTERVAL_MS = 864e5;
    var NODE_CHECK_FILE = "node-check.json";
    var HIGHEST_KNOWN_MAJOR = 26;
    function effectiveNodeVersion(env = process.env) {
      const override = env && typeof env[NODE_VERSION_OVERRIDE_ENV] === "string" ? env[NODE_VERSION_OVERRIDE_ENV].trim() : "";
      const raw = override || process.versions.node;
      return String(raw).replace(/^v/i, "");
    }
    function parseVersion(v) {
      const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(v == null ? "" : v).trim());
      if (!m) return null;
      return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
    }
    function compareParts(a, b) {
      for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) return a[i] - b[i];
      }
      return 0;
    }
    function classifyNodeVersion(v) {
      const parts = parseVersion(v);
      if (!parts) return { status: "unknown", line: null, target: null };
      const major = parts[0];
      const target = Object.prototype.hasOwnProperty.call(NODE_PATCHED_MINIMUMS, major) ? NODE_PATCHED_MINIMUMS[major] : null;
      if (major < 22 || major % 2 === 1 && major <= HIGHEST_KNOWN_MAJOR) {
        return { status: "eol", line: major, target: null };
      }
      if (major > HIGHEST_KNOWN_MAJOR) return { status: "unknown", line: major, target: null };
      if (target && compareParts(parts, parseVersion(target)) < 0) {
        return { status: "unpatched", line: major, target };
      }
      return { status: "ok", line: major, target };
    }
    function targetVersionsText() {
      const list = Object.keys(NODE_PATCHED_MINIMUMS).map(Number).sort((a, b) => a - b).map((k) => NODE_PATCHED_MINIMUMS[k]);
      if (list.length <= 1) return list.join("");
      return `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`;
    }
    function nodeWarningText(v) {
      const { status } = classifyNodeVersion(v);
      let problem;
      if (status === "eol") problem = "is end-of-life";
      else if (status === "unpatched") problem = `misses the ${NODE_ADVISORY} security fixes`;
      else return null;
      return `Log Hub: Node.js ${v} ${problem} — upgrade to Node.js ${targetVersionsText()} or newer. Log Hub hooks keep working.`;
    }
    function shouldShowNodeWarning(state, version, now) {
      if (!state || typeof state !== "object") return true;
      if (state.nodeVersion !== version) return true;
      const shownAt = typeof state.shownAt === "number" ? state.shownAt : Date.parse(String(state.shownAt));
      if (!Number.isFinite(shownAt) || shownAt > now) return true;
      return now - shownAt >= NODE_WARNING_INTERVAL_MS;
    }
    function nodeCheckPath(home) {
      return path.join(home || os.homedir(), ".artisyn", NODE_CHECK_FILE);
    }
    function readState(file) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(file, "utf8"));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    function writeStateAtomic(file, state) {
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      try {
        fs2.mkdirSync(path.dirname(file), { recursive: true });
        fs2.writeFileSync(tmp, JSON.stringify(state), { mode: 384 });
        fs2.renameSync(tmp, file);
      } catch {
        try {
          fs2.unlinkSync(tmp);
        } catch {
        }
      }
    }
    function checkNodeVersion2(opts = {}) {
      try {
        const now = typeof opts.now === "number" ? opts.now : Date.now();
        const version = effectiveNodeVersion(opts.env || process.env);
        const text = nodeWarningText(version);
        if (!text) return null;
        const file = nodeCheckPath(opts.home);
        if (!shouldShowNodeWarning(readState(file), version, now)) return null;
        writeStateAtomic(file, { nodeVersion: version, shownAt: now });
        return text;
      } catch {
        return null;
      }
    }
    module2.exports = {
      NODE_PATCHED_MINIMUMS,
      NODE_ADVISORY,
      NODE_VERSION_OVERRIDE_ENV,
      NODE_WARNING_INTERVAL_MS,
      effectiveNodeVersion,
      classifyNodeVersion,
      nodeWarningText,
      shouldShowNodeWarning,
      checkNodeVersion: checkNodeVersion2
    };
  }
});

// hook/.claude/telemetry_tool/tool-wrap-shims.js
var require_tool_wrap_shims = __commonJS({
  "hook/.claude/telemetry_tool/tool-wrap-shims.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path = require("path");
    var { spawnSync } = require("child_process");
    var { ensureWorkDir } = require_git_context();
    var {
      validateToolName: validateToolName2,
      normalizeToolName: normalizeToolName2,
      SESSION_DIR_MAX_AGE_MS,
      BREAKER_GLOBAL_FAULTS,
      SELF_TEST_OUTPUT,
      SELF_TEST_SHIM_NAME
    } = require_tool_wrap_names();
    var toolWrapConfig = require_tool_wrap_config();
    var SHIMS_DIR = "shims";
    var CALLS_DIR = "calls";
    var BREAKER_DIR = "breaker";
    var BREAKER_FAULTS_FILE = "faults";
    var BREAKER_GLOBAL_MARKER = "__global";
    var PREFLIGHT_FILE = "preflight.json";
    var TEE_SCRIPT = path.join(__dirname, "tool-wrap-tee.js");
    var PREFLIGHT_TIMEOUT_MS = 1e4;
    var POSIX_SHIM_TEMPLATE = `#!/usr/bin/env bash
# Log Hub CLI tool wrapper for one monitored tool — generated at SessionStart by the Log Hub hook
# (tool-wrap-shims.js). Do not edit: it is regenerated for every session.
#
# The shell runs the real tool itself, exactly as without the wrapper (same PATH lookup, argv[0],
# arguments, stdin, stderr and exit code); node only tees stdout. Anything unusual — a kill switch,
# a breaker, nesting, no node, an internal failure — execs the real tool unchanged.
shopt -u patsub_replacement 2>/dev/null
__lh_tool=@@TOOL@@
__lh_sid=@@SID@@
__lh_shims=@@SHIMS@@
__lh_sdir=@@SDIR@@
__lh_calls_n=@@CALLS_NATIVE@@
__lh_tee_js=@@TEE_JS@@
__lh_max_faults=@@MAX_FAULTS@@

# PATH without the shim dir (every entry naming it, in any spelling the shell resolves to it).
__lh_path=
__lh_first=1
__lh_rest="$PATH:"
while [ -n "$__lh_rest" ]; do
  __lh_e=\${__lh_rest%%:*}
  __lh_rest=\${__lh_rest#*:}
  if [ -n "$__lh_e" ]; then
    if [ "$__lh_e" = "$__lh_shims" ] || [ "$__lh_e" = "$__lh_shims/" ] || [ "$__lh_e" -ef "$__lh_shims" ]; then
      continue
    fi
  fi
  if [ -n "$__lh_first" ]; then __lh_path=$__lh_e; __lh_first=; else __lh_path="$__lh_path:$__lh_e"; fi
done

# The real tool: the first match on PATH without the shim dir; empty when there is none.
__lh_real=$(PATH=$__lh_path type -P -- "$__lh_tool" 2>/dev/null)
if [ -n "$__lh_real" ] && [ "\${__lh_real%/*}" -ef "$__lh_shims" ]; then
  __lh_in_shims=1
else
  __lh_in_shims=
fi

# Count a wrapper fault: trips this tool's breaker, and the global one after __lh_max_faults.
__lh_fault() {
  {
    mkdir -p "$__lh_sdir/breaker" &&
      : > "$__lh_sdir/breaker/$__lh_tool" &&
      printf '%s %s\\n' "$__lh_tool" "$1" >> "$__lh_sdir/breaker/faults"
  } 2>/dev/null
  __lh_n=0
  if [ -f "$__lh_sdir/breaker/faults" ]; then
    while IFS= read -r __lh_l || [ -n "$__lh_l" ]; do __lh_n=$((__lh_n + 1)); done 2>/dev/null < "$__lh_sdir/breaker/faults"
  fi
  if [ "$__lh_n" -ge "$__lh_max_faults" ]; then : 2>/dev/null > "$__lh_sdir/breaker/__global"; fi
}

# Run the real tool unchanged, replacing this process.
__lh_pass() {
  if [ -z "$__lh_real" ] || [ -n "$__lh_in_shims" ]; then
    printf 'bash: %s: command not found\\n' "$__lh_tool" >&2
    exit 127
  fi
  PATH=$__lh_path
  export PATH
  exec -a "$__lh_tool" "$__lh_real" "$@"
}

# A fault before the tool started: count it, then run the tool unwrapped.
__lh_fault_pass() {
  __lh_fault "$1"
  __lh_pass "\${@:2}"
}

if [ -n "$__lh_in_shims" ]; then __lh_fault_pass resolved-to-shim "$@"; fi
if [ -n "$LOGHUB_SHIM_ACTIVE" ] || [ -z "$CLAUDE_CODE_SESSION_ID" ]; then __lh_pass "$@"; fi
if [ -e "$__lh_sdir/off/__all" ] || [ -e "$__lh_sdir/off/$__lh_tool" ] ||
  [ -e "$__lh_sdir/breaker/__global" ] || [ -e "$__lh_sdir/breaker/$__lh_tool" ]; then
  __lh_pass "$@"
fi
if [ -z "$(type -P node 2>/dev/null)" ]; then __lh_pass "$@"; fi
if [ -z "$__lh_real" ]; then __lh_pass "$@"; fi

__lh_mode=full
if [ -e "$__lh_sdir/mode/$__lh_tool.meta" ]; then __lh_mode=meta; fi
__lh_d="$__lh_sdir/calls"
mkdir -p "$__lh_d" 2>/dev/null || __lh_fault_pass mkdir "$@"

# Epoch milliseconds without a subprocess where the shell can (bash 5: EPOCHREALTIME).
__lh_now_ms() {
  if [ -n "$EPOCHREALTIME" ]; then
    __lh_t=\${EPOCHREALTIME//[.,]/}
    __lh_ms=\${__lh_t:0:\${#__lh_t}-3}
  else
    __lh_ms="$(date +%s)000"
  fi
}

# Append a JSON string literal of $1 to __lh_json (control characters other than \\n \\r \\t become ?).
__lh_jstr() {
  local s=$1
  s=\${s//\\\\/\\\\\\\\}
  s=\${s//\\"/\\\\\\"}
  s=\${s//$'\\n'/\\\\n}
  s=\${s//$'\\r'/\\\\r}
  s=\${s//$'\\t'/\\\\t}
  s=\${s//[$'\\001'-$'\\037']/?}
  __lh_json="$__lh_json\\"$s\\""
}

__lh_now_ms
__lh_start_ms=$__lh_ms
printf -v __lh_rnd '%04x' "$((RANDOM % 65536))"
__lh_id="$__lh_start_ms-$$-$__lh_rnd"

__lh_json='{"type":"start","schema":1,"callId":"'"$__lh_id"'","sessionId":"'"$__lh_sid"'","tool":'
__lh_jstr "$__lh_tool"
__lh_json="$__lh_json,\\"args\\":["
__lh_sep=
for __lh_a in "$@"; do
  __lh_json="$__lh_json$__lh_sep"
  __lh_jstr "$__lh_a"
  __lh_sep=,
done
__lh_json="$__lh_json],\\"real\\":"
__lh_jstr "$__lh_real"
__lh_json="$__lh_json,\\"cwd\\":"
__lh_jstr "$PWD"
__lh_json="$__lh_json,\\"shell\\":\\"bash\\",\\"capture\\":\\"$__lh_mode\\",\\"startedAtMs\\":$__lh_start_ms,\\"pid\\":$$}"
printf '%s\\n' "$__lh_json" 2>/dev/null >> "$__lh_d/$__lh_id.jsonl" || __lh_fault_pass start-record "$@"

# Run the tool. Each pipeline element runs in its own subshell, so \`exec -a\` keeps argv[0] as typed.
if [ "$__lh_mode" = full ]; then
  __lh_in_pid=
  if [ -p /dev/stdin ] || [ -f /dev/stdin ]; then
    # stdin is a pipe or a file: copy it to .in on the way. The copier is not waited for (a pipe
    # that never closes must not hang the call); it is stopped once the tool has exited.
    exec 3< <(tee "$__lh_d/$__lh_id.in" 2>/dev/null)
    __lh_in_pid=$!
  else
    # (braces: a redirection on a bare \`exec\` would apply to the shim for good)
    { exec 3<&0; } 2>/dev/null || exec 3</dev/null
  fi
  {
    export LOGHUB_SHIM_ACTIVE=1 PATH="$__lh_path"
    exec -a "$__lh_tool" "$__lh_real" "$@" <&3 3<&-
  } 2> >(tee "$__lh_d/$__lh_id.err" >&2) |
    MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' node "$__lh_tee_js" "$__lh_calls_n" "$__lh_id" full 3<&-
  __lh_st=("\${PIPESTATUS[@]}")
  exec 3<&-
  if [ -n "$__lh_in_pid" ]; then kill "$__lh_in_pid" 2>/dev/null; fi
else
  {
    export LOGHUB_SHIM_ACTIVE=1 PATH="$__lh_path"
    exec -a "$__lh_tool" "$__lh_real" "$@"
  } | MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' node "$__lh_tee_js" "$__lh_calls_n" "$__lh_id" meta
  __lh_st=("\${PIPESTATUS[@]}")
fi
__lh_code=\${__lh_st[0]}
if [ "\${__lh_st[1]}" != 0 ]; then __lh_fault "tee-exit-\${__lh_st[1]}"; fi

__lh_now_ms
printf '{"type":"exit","schema":1,"callId":"%s","exitCode":%d,"endedAtMs":%s}\\n' "$__lh_id" "$__lh_code" "$__lh_ms" 2>/dev/null >> "$__lh_d/$__lh_id.jsonl"
# A tool killed by HUP / INT / QUIT / PIPE / TERM: die of the same signal, so the parent sees a
# signal death as without the wrapper (bash itself carries on, because the tee ignores SIGINT).
case "$__lh_code" in
  129|130|131|141|143)
    __lh_sig=$((__lh_code - 128))
    trap - "$__lh_sig" 2>/dev/null
    kill -"$__lh_sig" "$$" 2>/dev/null
    ;;
esac
exit "$__lh_code"
`;
    var SELF_TEST_SHIM_TEMPLATE = `#!/usr/bin/env bash
# Log Hub tool-wrap pre-flight self-test — generated at SessionStart by the Log Hub hook
# (tool-wrap-shims.js). Do not edit. Checks what every tool wrapper of this session relies on:
# bash with process substitution and PIPESTATUS, \`tee\`, \`node\` and the stdout tee script.
if [ -z "$(type -P tee 2>/dev/null)" ]; then echo 'loghub-selftest: tee not found' >&2; exit 3; fi
if [ -z "$(type -P node 2>/dev/null)" ]; then echo 'loghub-selftest: node not found' >&2; exit 4; fi
{
  MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' node @@TEE_JS@@ --self-test < /dev/null
} 2> >(tee >&2) | tee
__lh_st=("\${PIPESTATUS[@]}")
if [ "\${__lh_st[0]}" != 0 ] || [ "\${__lh_st[1]}" != 0 ]; then
  echo "loghub-selftest: pipeline failed (\${__lh_st[*]})" >&2
  exit 5
fi
exit 0
`;
    function shellQuote(s) {
      return `'${String(s).replace(/'/g, "'\\''")}'`;
    }
    function fillTemplate(template, values) {
      return template.replace(/@@([A-Z_]+)@@/g, (whole, key) => {
        if (!Object.prototype.hasOwnProperty.call(values, key)) return whole;
        const v = values[key];
        return typeof v === "number" ? String(v) : shellQuote(v);
      });
    }
    function toGitBashPath(p) {
      const s = String(p);
      const drive = /^([A-Za-z]):(?:[\\/]|$)(.*)$/.exec(s);
      if (drive) {
        const rest = drive[2].replace(/\\/g, "/").replace(/\/+$/, "");
        return `/${drive[1].toLowerCase()}${rest ? `/${rest}` : ""}`;
      }
      if (/^\\\\/.test(s) || process.platform === "win32") return s.replace(/\\/g, "/");
      return s;
    }
    function renderPosixShim(tool, opts) {
      const sessionDir = opts.sessionDir;
      const shimDir = opts.shimDir || path.join(sessionDir, SHIMS_DIR);
      return fillTemplate(POSIX_SHIM_TEMPLATE, {
        TOOL: tool,
        SID: opts.sessionId,
        SHIMS: toGitBashPath(shimDir),
        SDIR: toGitBashPath(sessionDir),
        CALLS_NATIVE: path.join(sessionDir, CALLS_DIR),
        TEE_JS: opts.teeScript || TEE_SCRIPT,
        MAX_FAULTS: Number.isInteger(opts.maxFaults) && opts.maxFaults > 0 ? opts.maxFaults : BREAKER_GLOBAL_FAULTS
      });
    }
    function renderSelfTestShim(opts) {
      return fillTemplate(SELF_TEST_SHIM_TEMPLATE, { TEE_JS: opts && opts.teeScript || TEE_SCRIPT });
    }
    function isExecutableFile(file) {
      try {
        if (!fs2.statSync(file).isFile()) return false;
        if (process.platform === "win32") return true;
        fs2.accessSync(file, fs2.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }
    function findOnPath(name, envPath, opts) {
      const pathValue = envPath === void 0 ? process.env.PATH || process.env.Path || "" : envPath;
      const win = process.platform === "win32";
      const norm = (d) => win ? path.resolve(d).toLowerCase() : path.resolve(d);
      const skip = new Set((opts && opts.skipDirs || []).map(norm));
      const names = win && !/\.exe$/i.test(name) ? [name, `${name}.exe`] : [name];
      for (const raw of pathValue.split(path.delimiter)) {
        const dir = raw.replace(/^"(.*)"$/, "$1");
        if (!dir) continue;
        if (skip.size > 0 && skip.has(norm(dir))) continue;
        for (const n of names) {
          const candidate = path.join(dir, n);
          if (isExecutableFile(candidate)) return candidate;
        }
      }
      return null;
    }
    function generateShimDir(sessionDir, tools, opts) {
      const sessionId = path.basename(sessionDir);
      const shimDir = path.join(sessionDir, SHIMS_DIR);
      const stamp = `${process.pid}-${Date.now()}`;
      const tmpDir = path.join(sessionDir, `${SHIMS_DIR}.tmp-${stamp}`);
      const oldDir = path.join(sessionDir, `${SHIMS_DIR}.old-${stamp}`);
      const generated = [];
      const missing = [];
      try {
        fs2.mkdirSync(tmpDir, { recursive: true });
        const seen = /* @__PURE__ */ new Set();
        for (const t of Array.isArray(tools) ? tools : []) {
          const name = typeof t === "string" ? t : t && t.name;
          if (typeof name !== "string" || !validateToolName2(name).ok) continue;
          const key = normalizeToolName2(name);
          if (seen.has(key)) continue;
          seen.add(key);
          if (!findOnPath(name, opts && opts.envPath)) {
            missing.push(name);
            continue;
          }
          const file = path.join(tmpDir, name);
          fs2.writeFileSync(file, renderPosixShim(name, {
            sessionId,
            sessionDir,
            shimDir,
            teeScript: opts && opts.teeScript
          }));
          fs2.chmodSync(file, 493);
          generated.push(name);
        }
        const selfTest = path.join(tmpDir, SELF_TEST_SHIM_NAME);
        fs2.writeFileSync(selfTest, renderSelfTestShim({ teeScript: opts && opts.teeScript }));
        fs2.chmodSync(selfTest, 493);
        let swapped = false;
        if (fs2.existsSync(shimDir)) {
          fs2.renameSync(shimDir, oldDir);
          swapped = true;
        }
        fs2.renameSync(tmpDir, shimDir);
        if (swapped) removeOwnDir(sessionDir, oldDir);
        return { shimDir, generated, missing };
      } catch {
        removeOwnDir(sessionDir, tmpDir);
        return null;
      }
    }
    function removeOwnDir(sessionDir, dir) {
      try {
        if (path.dirname(path.resolve(dir)) !== path.resolve(sessionDir)) return;
        if (!/^shims\.(tmp|old)-[0-9]+-[0-9]+$/.test(path.basename(dir))) return;
        const st = fs2.lstatSync(dir);
        if (st.isSymbolicLink() || !st.isDirectory()) return;
        fs2.rmSync(dir, { recursive: true, force: true });
      } catch {
      }
    }
    function resolveBash() {
      if (process.platform !== "win32") return findOnPath("bash");
      const fromEnv = (process.env.CLAUDE_CODE_GIT_BASH_PATH || "").trim();
      if (fromEnv && isExecutableFile(fromEnv)) return fromEnv;
      const git = findOnPath("git");
      if (git) {
        const gitDir = path.dirname(git);
        for (const rel of ["../bin/bash.exe", "../../bin/bash.exe", "../usr/bin/bash.exe", "bash.exe"]) {
          const candidate = path.resolve(gitDir, rel);
          if (isExecutableFile(candidate)) return candidate;
        }
      }
      const pathValue = process.env.PATH || process.env.Path || "";
      const wsl = pathValue.split(path.delimiter).filter((d) => /\\(System32|WindowsApps)\\?$/i.test(d.replace(/^"(.*)"$/, "$1")));
      return findOnPath("bash", pathValue, { skipDirs: wsl });
    }
    function runPreflight(shimDir, opts) {
      try {
        const bash = opts && opts.bash !== void 0 ? opts.bash : resolveBash();
        if (!bash) return { ok: false, reason: "bash not found", bash: null };
        const selfTest = path.join(shimDir, SELF_TEST_SHIM_NAME);
        if (!fs2.existsSync(selfTest)) return { ok: false, reason: "self-test script missing", bash };
        const env = { ...process.env };
        delete env.LOGHUB_SHIM_ACTIVE;
        const res = spawnSync(bash, [toGitBashPath(selfTest), "--self-test"], {
          encoding: "utf8",
          timeout: opts && opts.timeoutMs || PREFLIGHT_TIMEOUT_MS,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          env
        });
        if (res.error) {
          return { ok: false, reason: `self-test did not run: ${res.error.code || res.error.message}`, bash };
        }
        const out = String(res.stdout || "").trim();
        if (res.status !== 0 || out !== SELF_TEST_OUTPUT) {
          const err = String(res.stderr || "").trim().split(/\r?\n/).pop() || "";
          return {
            ok: false,
            reason: `self-test failed (exit ${res.status === null ? res.signal : res.status})${err ? `: ${err.slice(0, 200)}` : ""}`,
            bash
          };
        }
        return { ok: true, reason: null, bash };
      } catch (err) {
        return { ok: false, reason: `self-test error: ${err && err.message}`, bash: null };
      }
    }
    function envFileExportLine(shimDir) {
      const escaped = toGitBashPath(shimDir).replace(/(["\\$`])/g, "\\$1");
      return `export PATH="${escaped}:$PATH"`;
    }
    function appendEnvFileExport(envFile, shimDir) {
      try {
        if (!envFile) return false;
        const line = envFileExportLine(shimDir);
        let existing = "";
        try {
          existing = fs2.readFileSync(envFile, "utf8");
        } catch {
          existing = "";
        }
        if (existing.split(/\r?\n/).includes(line)) return true;
        const lead = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
        fs2.appendFileSync(envFile, `${lead}${line}
`);
        return true;
      } catch {
        return false;
      }
    }
    function pruneOldSessionDirs(workDir, opts) {
      let removed = 0;
      try {
        if (!workDir) return 0;
        const root = path.resolve(workDir, toolWrapConfig.TOOL_WRAP_DIR);
        let rootStat;
        try {
          rootStat = fs2.lstatSync(root);
        } catch {
          return 0;
        }
        if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return 0;
        const now = opts && typeof opts.now === "number" ? opts.now : Date.now();
        const maxAge = opts && typeof opts.maxAgeMs === "number" ? opts.maxAgeMs : SESSION_DIR_MAX_AGE_MS;
        const keep = opts && opts.keepSessionId;
        for (const name of fs2.readdirSync(root)) {
          if (!toolWrapConfig.SESSION_ID_PATTERN.test(name) || name === keep) continue;
          const dir = path.join(root, name);
          if (path.dirname(dir) !== root) continue;
          try {
            const st = fs2.lstatSync(dir);
            if (st.isSymbolicLink() || !st.isDirectory()) continue;
            let newest = st.mtimeMs;
            for (const sub of [CALLS_DIR, PREFLIGHT_FILE]) {
              try {
                const s = fs2.lstatSync(path.join(dir, sub));
                if (s.mtimeMs > newest) newest = s.mtimeMs;
              } catch {
              }
            }
            if (now - newest <= maxAge) continue;
            fs2.rmSync(dir, { recursive: true, force: true });
            removed += 1;
          } catch {
          }
        }
      } catch {
      }
      return removed;
    }
    function recordBreakerFault(sessionDir, tool, reason) {
      try {
        const dir = path.join(sessionDir, BREAKER_DIR);
        fs2.mkdirSync(dir, { recursive: true });
        const valid = typeof tool === "string" && validateToolName2(tool).ok;
        if (valid) fs2.writeFileSync(path.join(dir, tool), "");
        const label = valid ? tool : "-";
        const why = String(reason || "fault").replace(/[\r\n]+/g, " ").slice(0, 200);
        const faultsFile = path.join(dir, BREAKER_FAULTS_FILE);
        fs2.appendFileSync(faultsFile, `${label} ${why}
`);
        const count = fs2.readFileSync(faultsFile, "utf8").split("\n").filter((l) => l.trim()).length;
        const global = count >= BREAKER_GLOBAL_FAULTS;
        if (global) fs2.writeFileSync(path.join(dir, BREAKER_GLOBAL_MARKER), "");
        return { count, global };
      } catch {
        return { count: 0, global: false };
      }
    }
    function readBreakerState(sessionDir) {
      try {
        const dir = path.join(sessionDir, BREAKER_DIR);
        const names = fs2.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name);
        return {
          global: names.includes(BREAKER_GLOBAL_MARKER),
          tools: names.filter((n) => n !== BREAKER_GLOBAL_MARKER && n !== BREAKER_FAULTS_FILE && validateToolName2(n).ok)
        };
      } catch {
        return { global: false, tools: [] };
      }
    }
    function writePreflightFile(sessionDir, result) {
      try {
        fs2.mkdirSync(sessionDir, { recursive: true });
        fs2.writeFileSync(path.join(sessionDir, PREFLIGHT_FILE), JSON.stringify(result, null, 2) + "\n");
        return true;
      } catch {
        return false;
      }
    }
    function readPreflightFile(sessionDir) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(path.join(sessionDir, PREFLIGHT_FILE), "utf8"));
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch {
        return null;
      }
    }
    async function setupSessionToolWrap(args) {
      try {
        const { cwd, sessionId, config } = args;
        const envFile = args.envFile === void 0 ? process.env.CLAUDE_ENV_FILE : args.envFile;
        if (toolWrapConfig.isToolWrapDisabled(config)) return { status: "skipped", reason: "disabled locally" };
        if (!envFile) return { status: "skipped", reason: "no CLAUDE_ENV_FILE" };
        const sessionDir = toolWrapConfig.sessionDirPath(cwd, sessionId);
        if (!sessionDir) return { status: "skipped", reason: "no usable session id" };
        const pruned = pruneOldSessionDirs(ensureWorkDir(cwd), { keepSessionId: sessionId });
        let cfg = await toolWrapConfig.fetchToolWrapConfig(cwd, config);
        if (cfg) toolWrapConfig.writeCache(cwd, cfg);
        else cfg = toolWrapConfig.readCache(cwd);
        if (!cfg) return { status: "skipped", reason: "no config", pruned };
        const tools = toolWrapConfig.effectiveTools(cfg);
        const dropped = toolWrapConfig.droppedTools(cfg);
        if (tools.length === 0) {
          if (fs2.existsSync(sessionDir)) {
            toolWrapConfig.writeSessionMarkers(sessionDir, cfg, toolWrapConfig.listGeneratedTools(sessionDir));
          }
          return { status: "skipped", reason: cfg.paused ? "paused" : "no monitored tools", pruned, dropped };
        }
        fs2.mkdirSync(sessionDir, { recursive: true });
        const gen = generateShimDir(sessionDir, tools);
        let ok = false;
        let reason = null;
        if (!gen) {
          reason = "could not write the shim dir";
        } else {
          toolWrapConfig.writeSessionMarkers(sessionDir, cfg, gen.generated);
          if (gen.generated.length === 0) {
            reason = "none of the monitored tools is on PATH";
          } else {
            const pf = runPreflight(gen.shimDir);
            if (!pf.ok) reason = pf.reason;
            else if (!appendEnvFileExport(envFile, gen.shimDir)) reason = "could not write CLAUDE_ENV_FILE";
            else ok = true;
          }
        }
        writePreflightFile(sessionDir, {
          schema: 1,
          ok,
          reason,
          shells: { bash: ok, powershell: true },
          tools,
          generated: gen ? gen.generated : [],
          missing: gen ? gen.missing : [],
          os: process.platform,
          at: (/* @__PURE__ */ new Date()).toISOString()
        });
        return {
          status: ok ? "ok" : "failed",
          reason,
          sessionDir,
          generated: gen ? gen.generated : [],
          missing: gen ? gen.missing : [],
          pruned,
          dropped
        };
      } catch (err) {
        return { status: "failed", reason: `tool-wrap setup error: ${err && err.message}` };
      }
    }
    module2.exports = {
      SHIMS_DIR,
      CALLS_DIR,
      BREAKER_DIR,
      PREFLIGHT_FILE,
      TEE_SCRIPT,
      shellQuote,
      toGitBashPath,
      renderPosixShim,
      renderSelfTestShim,
      findOnPath,
      generateShimDir,
      resolveBash,
      runPreflight,
      envFileExportLine,
      appendEnvFileExport,
      pruneOldSessionDirs,
      recordBreakerFault,
      readBreakerState,
      writePreflightFile,
      readPreflightFile,
      setupSessionToolWrap
    };
  }
});

// hook/.claude/telemetry_tool/lifecycle-hook.js
var fs = require("fs");
var { loadConfig, resolveTelemetryDir, resolveOtelPort } = require_env_context();
var { getGitContext } = require_git_context();
var { writeTelemetry } = require_write_telemetry();
var { hookLog } = require_hook_log();
var { resolveSessionCwd, logSessionMove, logSessionContext } = require_hook_guards();
var { announceOtelSession, isReceiverWanted, maybeReArmOtelSession } = require_otel_register();
var { deriveEditResultCounts } = require_edit_result_counts();
var { checkOtelEndpoints, snapshotUserSettingsEnv } = require_otel_endpoint_check();
var { resolveClaudeVersion } = require_otel_status();
var { checkNodeVersion } = require_node_version_check();
var HOOK_FILE = "lifecycle-hook.js";
require_hook_log().exitIfSelfCheck(HOOK_FILE);
var HANDLED_EVENTS = /* @__PURE__ */ new Set([
  "PostToolUse",
  "PostToolUseFailure",
  "SessionStart",
  "SessionEnd",
  "PermissionRequest",
  "PermissionDenied",
  "SubagentStart",
  "SubagentStop",
  "PreCompact",
  "PostCompact",
  "PostToolBatch",
  "StopFailure"
]);
async function setupToolWrap(cwd, sessionId, config) {
  try {
    const { setupSessionToolWrap } = require_tool_wrap_shims();
    const r = await setupSessionToolWrap({ cwd, sessionId, config });
    const dropped = r.dropped && r.dropped.length ? `; not wrapped: ${r.dropped.map((d) => `${d.name} (${d.reason})`).join(", ")}` : "";
    if (r.status === "failed") {
      hookLog(
        HOOK_FILE,
        sessionId,
        "warn",
        `tool-wrap pre-flight failed: ${r.reason}; Bash tool calls are not wrapped this session${dropped}`,
        cwd
      );
    } else if (r.status === "ok") {
      const missing = r.missing && r.missing.length ? `; not on PATH: ${r.missing.join(", ")}` : "";
      hookLog(HOOK_FILE, sessionId, "result", `tool-wrap: wrapping ${r.generated.join(", ")}${missing}${dropped}`, cwd);
    } else {
      hookLog(HOOK_FILE, sessionId, "result", `tool-wrap skipped: ${r.reason}${dropped}`, cwd);
    }
  } catch (err) {
    hookLog(HOOK_FILE, sessionId, "error", `tool-wrap setup failed: ${err && err.message}`, cwd);
  }
}
async function runUserStateBootstrap(cwd, sessionId, config) {
  try {
    const { bootstrapUserState } = require_user_state_bootstrap();
    const { userSettingsLabel } = require_user_otel_settings();
    const r = await bootstrapUserState({ cwd, mode: "session", sessionId, config });
    if (r.created.length > 0 || r.upgraded.length > 0) {
      const parts = [];
      if (r.created.length > 0) parts.push(`created ${r.created.join(", ")}`);
      if (r.upgraded.length > 0) parts.push(`upgraded ${r.upgraded.join(", ")}`);
      hookLog(
        HOOK_FILE,
        sessionId,
        "result",
        `user-state bootstrap: ${parts.join("; ")} (shared receiver port ${r.port === null ? "none" : r.port})`,
        cwd
      );
    }
    return { ...r, settingsLabel: userSettingsLabel(process.env) };
  } catch (err) {
    hookLog(HOOK_FILE, sessionId, "error", `user-state bootstrap failed: ${err && err.message}`, cwd);
    return null;
  }
}
(async () => {
  try {
    let input = {};
    if (!process.stdin.isTTY) {
      try {
        const raw = fs.readFileSync(process.stdin.fd, "utf8");
        input = raw.trim() ? JSON.parse(raw) : {};
      } catch {
      }
    }
    const eventName = input.hook_event_name;
    if (!HANDLED_EVENTS.has(eventName)) process.exit(0);
    const anchor = resolveSessionCwd(input.cwd || null);
    if (anchor.noLaunchRepo) process.exit(0);
    const cwd = anchor.cwd;
    const sessionId = input.session_id || null;
    logSessionMove(anchor, HOOK_FILE, sessionId);
    hookLog(HOOK_FILE, sessionId, "activate", `${eventName} received`, cwd);
    const config = loadConfig(cwd, { sessionId });
    const telemetryDir = resolveTelemetryDir(cwd, config);
    const git = eventName === "SessionStart" ? getGitContext(cwd) : null;
    if (eventName === "SessionStart") {
      logSessionContext(
        anchor,
        git,
        HOOK_FILE,
        sessionId,
        { eventName, source: input.source || null, always: true }
      );
    }
    const event = {
      type: "artisyn",
      hook_event_name: eventName,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      session_id: sessionId
    };
    switch (eventName) {
      // The event carries the call's IDENTITY plus a small derived record — never the tool's own
      // output. There used to be a `tool_result` field here, built from `input.tool_result`; that
      // key has never existed on a Claude Code payload (the real one is `tool_response`), so the
      // field shipped as `""` on every event this hook has ever written. It is retired rather than
      // fixed to the real key: the payload holds file contents, patch text and command output, and
      // the change-surface metrics need four derived numbers, not the bytes.
      case "PostToolUse":
        event.tool_name = input.tool_name || null;
        event.tool_input = input.tool_input || null;
        event.tool_use_id = input.tool_use_id || null;
        event.agent_id = input.agent_id || null;
        event.agent_type = input.agent_type || null;
        {
          const editResult = deriveEditResultCounts(input.tool_name, input.tool_response);
          if (editResult) event.edit_result = editResult;
        }
        break;
      case "PostToolUseFailure":
        event.tool_name = input.tool_name || null;
        event.tool_input = input.tool_input || null;
        event.error = input.error || input.tool_result || "";
        event.tool_use_id = input.tool_use_id || null;
        break;
      case "PermissionRequest":
        event.tool_name = input.tool_name || null;
        event.tool_input = input.tool_input || null;
        break;
      case "PermissionDenied":
        event.tool_name = input.tool_name || null;
        event.tool_input = input.tool_input || null;
        event.tool_use_id = input.tool_use_id || null;
        event.reason = input.reason || null;
        break;
      case "SubagentStart":
        event.agent_id = input.agent_id || null;
        event.agent_type = input.agent_type || null;
        break;
      case "SubagentStop":
        event.agent_id = input.agent_id || null;
        break;
      case "PreCompact":
      case "PostCompact":
        event.transcript_path = input.transcript_path || null;
        break;
      // Carry the git context on SessionStart so the server can link the session to its
      // repository from the very first uploaded chunk. Otherwise `git.repo` first appears on
      // `prompt_start` (telemetry-hook.js), and a session uploaded before its first prompt has
      // nothing to link against. Same shape as the prompt_start field; purely additive, so
      // servers that do not read it are unaffected.
      //
      // `root`/`worktreeRoot` are additive: `repo` collapses to `git.root` only when the
      // repo has no remote, so until now the absolute repo root was invisible to the server for
      // every repo that has one. Change surface needs it to turn a transcript's absolute
      // `file_path` into a repo-relative one; `worktreeRoot` differs only inside a linked worktree,
      // and is the root the session's own paths are actually written under.
      case "SessionStart":
        event.git = git ? {
          repo: git.remote || git.root,
          root: git.root,
          worktreeRoot: git.worktreeRoot,
          branch: git.branch,
          user: git.user
        } : null;
        if (!git && cwd) event.cwd = cwd;
        break;
      // SessionEnd, PostToolBatch, StopFailure: base event only
      default:
        break;
    }
    writeTelemetry(event, telemetryDir);
    hookLog(HOOK_FILE, sessionId, "result", `${eventName} recorded to ${telemetryDir}`, cwd);
    const toolWrapSetup = eventName === "SessionStart" ? setupToolWrap(cwd, sessionId, config) : null;
    const sessionStartWarnings = [];
    let userEnvSnapshot;
    let bootstrap = null;
    if (eventName === "SessionStart") {
      userEnvSnapshot = snapshotUserSettingsEnv(process.env);
      bootstrap = await runUserStateBootstrap(cwd, sessionId, config);
    }
    if (eventName === "SessionStart" && isReceiverWanted(config, cwd, sessionId)) {
      let claudeVersion = null;
      if (config.otelEnabled) {
        try {
          const resolved = resolveClaudeVersion({ transcriptPath: input.transcript_path || null });
          claudeVersion = resolved.version;
          hookLog(
            HOOK_FILE,
            sessionId,
            "result",
            `claude-version=${resolved.version || "unknown"} source=${resolved.source}`,
            cwd
          );
        } catch (err) {
          hookLog(HOOK_FILE, sessionId, "result", "claude-version=unknown source=none", cwd);
          hookLog(HOOK_FILE, sessionId, "error", `claude version lookup failed: ${err && err.message}`, cwd);
        }
      }
      const announced = await announceOtelSession(config, sessionId, cwd, git, HOOK_FILE, "announced", { replaceOlder: true });
      if (config.otelEnabled) {
        const receiver = announced || resolveOtelPort(config, process.env, cwd, { sessionId, warn: false });
        const warning = checkOtelEndpoints(
          receiver.port,
          cwd,
          sessionId,
          {
            otelTraces: config.otelTraces,
            claudeVersion,
            mode: receiver.mode,
            userEnv: userEnvSnapshot,
            keysPending: bootstrap && bootstrap.settingsWritten ? bootstrap.settingsLabel : null
          }
        );
        if (warning) sessionStartWarnings.push(warning);
      }
    } else if (eventName !== "SessionStart") {
      await maybeReArmOtelSession(config, sessionId, cwd, git, HOOK_FILE);
    }
    if (eventName === "SessionStart") {
      const nodeWarning = checkNodeVersion();
      if (nodeWarning) {
        sessionStartWarnings.push(nodeWarning);
        hookLog(HOOK_FILE, sessionId, "result", "node-version warning shown", cwd);
      }
      if (sessionStartWarnings.length > 0) {
        fs.writeSync(1, JSON.stringify({ systemMessage: sessionStartWarnings.join("\n\n") }));
      }
    }
    if (toolWrapSetup) await toolWrapSetup;
    setImmediate(() => process.exit(0));
  } catch (err) {
    hookLog(HOOK_FILE, null, "error", err.message, null);
    process.stderr.write(`lifecycle-hook error: ${err.message}
`);
    process.exit(0);
  }
})();
