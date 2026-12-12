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
    var path2 = require("path");
    function projectRootOverride(cwd, env = process.env) {
      const v = typeof env.ARTISYN_PROJECT_ROOT === "string" ? env.ARTISYN_PROJECT_ROOT.trim() : "";
      if (!v || !cwd) return null;
      const root = path2.normalize(path2.resolve(v));
      const rel = path2.relative(root, path2.resolve(cwd));
      if (rel.startsWith("..") || path2.isAbsolute(rel)) return null;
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
    var path2 = require("path");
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
      const key = path2.resolve(cwd);
      const now = Date.now();
      const hit = commonDirMemo.get(key);
      if (hit && now - hit.at >= 0 && now - hit.at < COMMON_DIR_MEMO_TTL_MS) return hit.root;
      const rawCommonDir = git(["rev-parse", "--git-common-dir"], cwd);
      if (!rawCommonDir) return null;
      const root = path2.normalize(path2.dirname(path2.resolve(cwd, rawCommonDir)));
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
    function getGitContext(cwd) {
      if (!cwd) return null;
      const root = resolveRootFromCommonDir(cwd);
      if (!root) return null;
      const rawWorktreeRoot = git(["rev-parse", "--show-toplevel"], cwd);
      const worktreeRoot = rawWorktreeRoot ? path2.normalize(rawWorktreeRoot) : null;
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
    function getWorkDirPath2(cwd) {
      return path2.join(getGitRoot(cwd || process.cwd()), ".artisyn", "ai_work_dir");
    }
    function ensureWorkDir(cwd) {
      const dir = getWorkDirPath2(cwd);
      try {
        fs2.mkdirSync(dir, { recursive: true });
        const gitignorePath = path2.join(dir, ".gitignore");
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
      getGitContext,
      stripRemoteUserinfo,
      getWorkDirPath: getWorkDirPath2,
      ensureWorkDir
    };
  }
});

// hook/.claude/telemetry_tool/hook-log.js
var require_hook_log = __commonJS({
  "hook/.claude/telemetry_tool/hook-log.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path2 = require("path");
    var { getWorkDirPath: getWorkDirPath2, ensureWorkDir } = require_git_context();
    var _hookVersionCache;
    function getHookVersion() {
      if (_hookVersionCache !== void 0) return _hookVersionCache;
      try {
        const raw = fs2.readFileSync(path2.join(__dirname, "version.json"), "utf8");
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
        const logPath = path2.join(dir, logFileName);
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
        const logPath = path2.join(getWorkDirPath2(cwd), logFileName || "hook.log");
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
    var path2 = require("path");
    function claudeConfigDir(env = process.env) {
      const dir = typeof env.CLAUDE_CONFIG_DIR === "string" ? env.CLAUDE_CONFIG_DIR.trim() : "";
      return dir ? path2.resolve(dir) : path2.join(os.homedir(), ".claude");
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
    var path2 = require("path");
    var http = require("http");
    var https = require("https");
    var { getGitContext, getWorkDirPath: getWorkDirPath2, ensureWorkDir } = require_git_context();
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
      return path2.join(getWorkDirPath2(cwd), TOOL_WRAP_DIR);
    }
    function sessionDirPath(cwd, sessionId) {
      if (typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId)) return null;
      return path2.join(toolWrapDir(cwd), sessionId);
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
        const git = getGitContext(cwd);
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
        const raw = fs2.readFileSync(path2.join(toolWrapDir(cwd), CONFIG_CACHE_FILE), "utf8");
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
        const target = path2.join(dir, CONFIG_CACHE_FILE);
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
        const offDir = path2.join(sessionDir, "off");
        const modeDir = path2.join(sessionDir, "mode");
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
          if (!wantOff.has(entry)) setMarker(path2.join(offDir, entry), false);
        }
        for (const entry of safeReaddir(modeDir)) {
          if (!wantMeta.has(entry)) setMarker(path2.join(modeDir, entry), false);
        }
        for (const name of wantOff) setMarker(path2.join(offDir, name), true);
        for (const name of wantMeta) setMarker(path2.join(modeDir, name), true);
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
      return safeReaddir(path2.join(sessionDir, "shims")).filter((name) => name !== SELF_TEST_SHIM_NAME && validateToolName2(name).ok);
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
    var path2 = require("path");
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
      const { start, streamEnd, exit } = readCallRecords(path2.join(callsDir, `${callId}.jsonl`));
      if (!start) return null;
      const startedAtMs = num(start.startedAtMs);
      const startedAt = isoOf(startedAtMs);
      if (startedAtMs === null || startedAt === null) return null;
      if (typeof start.tool !== "string" || !validateToolName2(start.tool).ok) return null;
      const capture = start.capture === "meta" ? "meta" : "full";
      const endedAtMs = exit ? num(exit.endedAtMs) : null;
      const exitCode = exit ? num(exit.exitCode) : null;
      const outFile = readHead(path2.join(callsDir, `${callId}.out`), CAPTURE_LIMIT_BYTES2);
      const errFile = readHead(path2.join(callsDir, `${callId}.err`), CAPTURE_LIMIT_BYTES2);
      const inFile = readHead(path2.join(callsDir, `${callId}.in`), STDIN_CAPTURE_LIMIT_BYTES2);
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
        const parsed = JSON.parse(fs2.readFileSync(path2.join(sessionDir, PREFLIGHT_FILE), "utf8"));
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch {
        return null;
      }
    }
    function readBreaker(sessionDir) {
      try {
        const names = fs2.readdirSync(path2.join(sessionDir, BREAKER_DIR), { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name);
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
      return path2.join(workDir, TOOL_WRAP_DIR, sessionId);
    }
    function uploadFilePath(workDir, sessionId) {
      return path2.join(workDir, TOOL_WRAP_DIR, UPLOAD_DIR, `${sessionId}.jsonl`);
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
        return fs2.readdirSync(path2.join(workDir, TOOL_WRAP_DIR), { withFileTypes: true }).filter((d) => d.isDirectory() && SESSION_ID_PATTERN.test(d.name)).map((d) => d.name);
      } catch {
        return null;
      }
    }
    function pruneUploadFiles(workDir, opts) {
      let removed = 0;
      try {
        const dir = path2.join(workDir, TOOL_WRAP_DIR, UPLOAD_DIR);
        const dirStat = fs2.lstatSync(dir);
        if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return 0;
        const now = opts && typeof opts.now === "number" ? opts.now : Date.now();
        for (const name of fs2.readdirSync(dir)) {
          const file = path2.join(dir, name);
          try {
            const st = fs2.lstatSync(file);
            if (!st.isFile()) continue;
            const session = /^(.+)\.jsonl$/.exec(name);
            const staleTmp = /\.tmp$/.test(name) && now - st.mtimeMs > 24 * 60 * 60 * 1e3;
            const orphan = session && SESSION_ID_PATTERN.test(session[1]) && !fs2.existsSync(path2.join(workDir, TOOL_WRAP_DIR, session[1]));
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
          names = fs2.readdirSync(path2.join(sessionDir, sub));
        } catch {
          names = [];
        }
        for (const name of names) add(path2.join(sessionDir, sub, name));
      }
      add(path2.join(sessionDir, PREFLIGHT_FILE));
      return total;
    }
    function toolCallsFingerprint(workDir, sessionId) {
      const sessionDir = sessionDirOf(workDir, sessionId);
      if (!sessionDir) return "";
      const lines = [];
      const add = (rel) => {
        try {
          const st = fs2.statSync(path2.join(sessionDir, rel));
          if (st.isFile()) lines.push(`${rel}	${st.size}	${st.mtimeMs}`);
        } catch {
        }
      };
      for (const sub of [CALLS_DIR, BREAKER_DIR]) {
        let names = [];
        try {
          names = fs2.readdirSync(path2.join(sessionDir, sub));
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
        const callsDir = path2.join(sessionDir, CALLS_DIR);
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
        fs2.mkdirSync(path2.dirname(target), { recursive: true });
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
    var path2 = require("path");
    var { claudeConfigDir } = require_claude_config_dir();
    var { getGitRoot, getWorkDirPath: getWorkDirPath2 } = require_git_context();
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
      const p = win ? path2.win32 : path2.posix;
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
        let current = path2.resolve(dir);
        for (; ; ) {
          const dotGit = path2.join(current, ".git");
          let stat = null;
          try {
            stat = fs2.statSync(dotGit);
          } catch {
          }
          if (stat) {
            if (!stat.isFile()) return false;
            const match = /^gitdir:\s*(.+)$/m.exec(fs2.readFileSync(dotGit, "utf8"));
            if (!match) return false;
            const target = path2.resolve(current, match[1].trim());
            return isPathInside(target, opts.strict ? path2.join(gitRoot, ".git", "worktrees") : path2.join(gitRoot, ".git"));
          }
          const parent = path2.dirname(current);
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
          result.push({ dir: path2.join(claudeProjectsDir, name), prefixOnly: false });
        } else if (name.startsWith(gitRootSlug + "-")) {
          result.push({ dir: path2.join(claudeProjectsDir, name), prefixOnly: true });
        }
      }
      if (result.length === 0 && fallbackSessionId) {
        for (const subdir of subdirs) {
          const candidate = path2.join(claudeProjectsDir, subdir.name, `${fallbackSessionId}.jsonl`);
          if (fs2.existsSync(candidate)) {
            result.push({ dir: path2.join(claudeProjectsDir, subdir.name), prefixOnly: false });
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
    function collectScopedFiles2(cwd, sessionId, telemetryDir) {
      const files = [];
      const artisynPath = path2.join(telemetryDir, `${sessionId}.jsonl`);
      try {
        const stat = fs2.statSync(artisynPath);
        if (stat.isFile() && stat.size > 0) {
          files.push({ namespace: "artisyn", filePath: artisynPath, size: stat.size });
        }
      } catch {
      }
      const claudeProjectsDir = path2.join(claudeConfigDir(), "projects");
      try {
        const gitRoot = getGitRoot(cwd || process.cwd());
        const projectSlugDirs = findProjectSlugDirs(claudeProjectsDir, gitRoot, sessionId);
        for (const { dir: projectSlugDir, prefixOnly } of projectSlugDirs) {
          const claudeFilePath = path2.join(projectSlugDir, `${sessionId}.jsonl`);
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
        const toolCallsPath = assembleToolCallsUpload(getWorkDirPath2(cwd), sessionId);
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
      collectScopedFiles: collectScopedFiles2,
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
    var path2 = require("path");
    var { getWorkDirPath: getWorkDirPath2, ensureWorkDir } = require_git_context();
    var OTEL_RESPAWN_THROTTLE_MS = 6e4;
    var OTEL_SPAWN_STATE_FILE = "otel-receiver-spawn.json";
    function throttleStatePath(cwd, fileName) {
      return path2.join(getWorkDirPath2(cwd), fileName);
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
    var path2 = require("path");
    var { getGitRoot } = require_git_context();
    var { projectRootOverride } = require_project_root_override();
    var { claudeConfigDir } = require_claude_config_dir();
    var { isPathInside, isLinkedWorktreeOf } = require_session_files();
    var scriptRootMemo = /* @__PURE__ */ new Map();
    function scriptInstallRoot(scriptDir) {
      if (scriptRootMemo.has(scriptDir)) return scriptRootMemo.get(scriptDir);
      let result = null;
      try {
        const parts = path2.resolve(scriptDir).split(path2.sep);
        for (let i = parts.length - 2; i >= 1; i--) {
          if (parts[i] !== ".artisyn" || parts[i + 1] !== "marketplace") continue;
          const candidate = parts.slice(0, i).join(path2.sep) || path2.sep;
          const base = /^[A-Za-z]:$/.test(candidate) ? `${candidate}${path2.sep}` : candidate;
          if (fs2.existsSync(path2.join(base, ".git"))) result = getGitRoot(base);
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
      if (projectDir) return getGitRoot(path2.resolve(projectDir));
      return getGitRoot(base);
    }
    function canonicalPath(p) {
      const resolved = path2.resolve(p);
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
      let current = path2.resolve(dir);
      for (; ; ) {
        if (fs2.existsSync(path2.join(current, ".git"))) return current;
        const parent = path2.dirname(current);
        if (parent === current) return null;
        current = parent;
      }
    }
    function scriptBaseDir(scriptDir) {
      const parts = path2.resolve(scriptDir).split(path2.sep);
      for (let i = parts.length - 2; i >= 1; i--) {
        if (parts[i] !== ".artisyn" || parts[i + 1] !== "marketplace") continue;
        const candidate = parts.slice(0, i).join(path2.sep) || path2.sep;
        const base = /^[A-Za-z]:$/.test(candidate) ? `${candidate}${path2.sep}` : candidate;
        return fs2.existsSync(path2.join(base, ".git")) ? base : null;
      }
      return null;
    }
    function resolveSessionCwd(payloadCwd, opts = {}) {
      const rawCwd = typeof payloadCwd === "string" && payloadCwd ? payloadCwd : null;
      let resolvedPayload = null;
      try {
        const env = opts.env || process.env;
        const scriptDir = opts.scriptDir || __dirname;
        resolvedPayload = path2.resolve(rawCwd || process.cwd());
        const keptCwd = rawCwd || resolvedPayload;
        const projectDir = typeof env.CLAUDE_PROJECT_DIR === "string" ? env.CLAUDE_PROJECT_DIR.trim() : "";
        const launchBase = projectDir ? path2.resolve(projectDir) : resolvedPayload;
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
    function logSessionMove(anchor, hookFile, sessionId, opts = {}) {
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
    function logSessionContext(anchor, git, hookFile, sessionId, opts) {
      try {
        if (!anchor) return;
        const o = opts || {};
        const env = o.env || process.env;
        const cwd = anchor.cwd;
        const identity = repoIdentity(git, cwd);
        const key = `${REPO_CONTEXT_KEY_PREFIX}${identity}`;
        const { hookLog: hookLog2 } = require_hook_log();
        const { claimSessionWarning, sessionWarningKeys } = require_throttle_state();
        const { getWorkDirPath: getWorkDirPath2 } = require_git_context();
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
          `${head} event=${o.eventName}${o.source ? ` source=${o.source}` : ""} repo=${identity} root=${show(git && git.root)} worktreeRoot=${show(git && git.worktreeRoot)} branch=${show(git && git.branch)} | payloadCwd=${show(anchor.payloadCwd)} anchorCwd=${show(cwd)} moved=${!!anchor.moved} cwdGitRoot=${show(anchor.cwdRoot)} launchDir=${show(anchor.launchDir)} installRoot=${anchor.installRoot ? anchor.installRoot : "(fast path: launch repo)"} CLAUDE_PROJECT_DIR=${envVal("CLAUDE_PROJECT_DIR")} ARTISYN_PROJECT_ROOT=${envVal("ARTISYN_PROJECT_ROOT")} processCwd=${processCwd} scriptDir=${o.scriptDir || __dirname} logDir=${getWorkDirPath2(cwd)}`,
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
      const dir = path2.isAbsolute(v) ? path2.resolve(v) : path2.resolve(root, v);
      const rel = path2.relative(path2.resolve(root), dir);
      if (rel.startsWith("..") || path2.isAbsolute(rel)) {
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
      const s = path2.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
      return process.platform === "win32" ? s.toLowerCase() : s;
    }
    function managedSettingsFile(env) {
      const override = typeof env.ARTISYN_MANAGED_SETTINGS_DIR === "string" ? env.ARTISYN_MANAGED_SETTINGS_DIR.trim() : "";
      if (override) return path2.join(path2.resolve(override), "managed-settings.json");
      if (process.platform === "win32") {
        const programFiles = (env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files").trim();
        return path2.win32.join(programFiles, "ClaudeCode", "managed-settings.json");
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
      push(readJsonObject(path2.join(configDir, "remote-settings.json")));
      push(readJsonObject(path2.join(configDir, "settings.json")));
      const customDir = typeof env.CLAUDE_CONFIG_DIR === "string" && env.CLAUDE_CONFIG_DIR.trim();
      const globalFile = customDir ? path2.join(configDir, ".claude.json") : path2.join(os.homedir(), ".claude.json");
      const global = readJsonObject(globalFile);
      const projects = global && global.projects && typeof global.projects === "object" ? global.projects : null;
      if (projects) {
        const want = dirKey(projectRoot);
        for (const [key, entry] of Object.entries(projects)) {
          if (entry && typeof entry === "object" && dirKey(key) === want) push(entry);
        }
      }
      push(readJsonObject(path2.join(projectRoot, ".claude", "settings.json")));
      push(readJsonObject(path2.join(projectRoot, ".claude", "settings.local.json")));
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
      resolveSessionCwd,
      logSessionMove,
      logSessionContext,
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
    var path2 = require("path");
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
      return path2.join(homeDir || os.homedir(), ".artisyn", "otel");
    }
    function stateFilePath(name, opts = {}) {
      return path2.join(opts.stateDir || otelStateDir(opts.homeDir), STATE_FILE_NAMES[name]);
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
        fs2.mkdirSync(path2.dirname(file), { recursive: true, mode: 448 });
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
        fs2.mkdirSync(path2.dirname(file), { recursive: true, mode: 448 });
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
      const impl = platform === "win32" ? path2.win32 : path2.posix;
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
    var path2 = require("path");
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
      const configDir = path2.join(root, ...CONFIG_DIR_SEGMENTS);
      const baseFilePath = path2.join(configDir, BASE_CONFIG_NAME);
      const localFilePath = path2.join(configDir, LOCAL_CONFIG_NAME);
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
      return path2.resolve(root, ".artisyn", "ai_work_dir", "telemetry");
    }
    var OTEL_FALLBACK_PORT = 25317;
    var OTEL_LOGS_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/logs$/;
    var OTEL_METRICS_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/metrics$/;
    var OTEL_TRACES_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/traces$/;
    function resolveOtelDir(cwd, config) {
      return path2.join(resolveTelemetryDir2(cwd, config), "otel");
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
        const parsed = JSON.parse(fs2.readFileSync(path2.join(claudeConfigDir(source), "settings.json"), "utf8"));
        const env = parsed && typeof parsed === "object" && parsed.env && typeof parsed.env === "object" ? parsed.env : null;
        if (env) fromUser = parseEndpointPort(env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, OTEL_LOGS_ENDPOINT_RE);
      } catch {
      }
      if (fromUser !== null) return fromUser;
      return parseEndpointPort(source.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, OTEL_LOGS_ENDPOINT_RE);
    }
    function resolveOtelPort(config, env = process.env, cwd = null, opts = {}) {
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
      resolveOtelPort,
      resolveOtelNumber,
      isCompactJson,
      CONFIG_DEFAULTS,
      coerceConfigValue,
      OTEL_FALLBACK_PORT,
      OTEL_ZERO_MEANS_DEFAULT_KEYS
    };
  }
});

// hook/.claude/telemetry_tool/upload-skip.js
var require_upload_skip = __commonJS({
  "hook/.claude/telemetry_tool/upload-skip.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs2 = require("fs");
    var path2 = require("path");
    var MANIFEST_V1_NAME = ".claude-logs.sent";
    var MANIFEST_V2_NAME = ".claude-logs.sent.v2";
    var MANIFEST_V2_VERSION = 2;
    var SHA256_HEX_RE = /^[0-9a-f]{64}$/;
    function isNonNegativeInteger(n) {
      return typeof n === "number" && Number.isInteger(n) && n >= 0;
    }
    function isValidAppendFields(bytes, lines, sha256) {
      return isNonNegativeInteger(bytes) && isNonNegativeInteger(lines) && typeof sha256 === "string" && SHA256_HEX_RE.test(sha256);
    }
    function appendStateOf(entry) {
      if (!entry || !isValidAppendFields(entry.appendBytes, entry.appendLines, entry.appendSha256)) return null;
      return { bytes: entry.appendBytes, lines: entry.appendLines, sha256: entry.appendSha256 };
    }
    function paramsSha256(params) {
      const p = params || {};
      const list = [
        p.type || "",
        p.sessionId || "",
        p.parentSessionId || "",
        p.workflowRunId || "",
        p.agentDescription || "",
        p.workflowPhase || ""
      ];
      return crypto.createHash("sha256").update(JSON.stringify(list), "utf8").digest("hex");
    }
    function decideUploadSkip(input) {
      const send = { skip: false, adopt: false };
      if (!input || input.isCurrentArtisyn) return send;
      const { oldSize, v2, statSize, statMtimeMs } = input;
      if (typeof oldSize !== "number" || oldSize !== statSize) return send;
      if (!v2) return { skip: true, adopt: true };
      if (v2.size !== statSize) return send;
      if (v2.mtimeMs !== statMtimeMs) return send;
      if (v2.paramsSha256 !== input.paramsSha256) return send;
      if (input.fp !== void 0 && v2.fp !== input.fp) return send;
      return { skip: true, adopt: false };
    }
    function canResumePending(entry, totalSize, sha256) {
      if (!entry || typeof entry !== "object") return false;
      if (typeof entry.sha256 !== "string" || entry.sha256 === "" || entry.sha256 !== sha256) return false;
      if (entry.totalSize !== totalSize) return false;
      if (typeof entry.nextChunkIndex !== "number" || typeof entry.totalChunks !== "number") return false;
      return entry.nextChunkIndex < entry.totalChunks;
    }
    function isValidEntry(e) {
      if (!e || typeof e !== "object") return false;
      const o = (
        /** @type {Record<string, unknown>} */
        e
      );
      return typeof o.size === "number" && Number.isFinite(o.size) && typeof o.mtimeMs === "number" && Number.isFinite(o.mtimeMs) && typeof o.paramsSha256 === "string" && (o.fp === void 0 || typeof o.fp === "string");
    }
    function readManifestV2(manifestPath) {
      const map = /* @__PURE__ */ new Map();
      let parsed;
      try {
        parsed = JSON.parse(fs2.readFileSync(manifestPath, "utf8"));
      } catch {
        return map;
      }
      if (!parsed || parsed.version !== MANIFEST_V2_VERSION || !parsed.entries || typeof parsed.entries !== "object") {
        return map;
      }
      for (const [key, entry] of Object.entries(parsed.entries)) {
        if (!key || !isValidEntry(entry)) continue;
        const clean = { size: entry.size, mtimeMs: entry.mtimeMs, paramsSha256: entry.paramsSha256 };
        if (typeof entry.fp === "string") clean.fp = entry.fp;
        if (isValidAppendFields(entry.appendBytes, entry.appendLines, entry.appendSha256)) {
          clean.appendBytes = entry.appendBytes;
          clean.appendLines = entry.appendLines;
          clean.appendSha256 = entry.appendSha256;
        }
        map.set(key, clean);
      }
      return map;
    }
    function writeManifestV2(manifestPath, map) {
      const entries = {};
      for (const [key, entry] of map) {
        const out = { size: entry.size, mtimeMs: entry.mtimeMs, paramsSha256: entry.paramsSha256 };
        if (typeof entry.fp === "string") out.fp = entry.fp;
        if (isValidAppendFields(entry.appendBytes, entry.appendLines, entry.appendSha256)) {
          out.appendBytes = entry.appendBytes;
          out.appendLines = entry.appendLines;
          out.appendSha256 = entry.appendSha256;
        }
        entries[key] = out;
      }
      const content = JSON.stringify({ version: MANIFEST_V2_VERSION, entries });
      const tmpPath = `${manifestPath}.tmp`;
      try {
        fs2.mkdirSync(path2.dirname(manifestPath), { recursive: true });
        fs2.writeFileSync(tmpPath, content, "utf8");
        fs2.renameSync(tmpPath, manifestPath);
      } catch (err) {
        try {
          fs2.unlinkSync(tmpPath);
        } catch {
        }
        throw err;
      }
    }
    function readManifestV1(manifestPath) {
      const map = /* @__PURE__ */ new Map();
      try {
        const lines = fs2.readFileSync(manifestPath, "utf8").split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const spaceIdx = trimmed.lastIndexOf(" ");
          if (spaceIdx === -1) continue;
          const key = trimmed.slice(0, spaceIdx);
          const size = parseInt(trimmed.slice(spaceIdx + 1), 10);
          if (!key || isNaN(size)) continue;
          map.set(key, size);
        }
      } catch {
      }
      return map;
    }
    function writeManifestV1(manifestPath, map) {
      const tmpPath = `${manifestPath}.tmp`;
      try {
        fs2.mkdirSync(path2.dirname(manifestPath), { recursive: true });
        let content = "";
        for (const [key, size] of map) content += `${key} ${size}
`;
        fs2.writeFileSync(tmpPath, content, "utf8");
        fs2.renameSync(tmpPath, manifestPath);
      } catch (err) {
        try {
          fs2.unlinkSync(tmpPath);
        } catch {
        }
        throw err;
      }
    }
    function recordScopedClaudeUpload2(telemetryDir, sessionId, readSize, preReadMtimeMs, appendState) {
      const key = `claude/${sessionId}.jsonl`;
      const v1Path = path2.join(telemetryDir, MANIFEST_V1_NAME);
      const v2Path = path2.join(telemetryDir, MANIFEST_V2_NAME);
      const v1 = readManifestV1(v1Path);
      const v2 = readManifestV2(v2Path);
      v1.set(key, readSize);
      const entry = {
        size: readSize,
        mtimeMs: preReadMtimeMs,
        paramsSha256: paramsSha256({ type: "claude", sessionId })
      };
      if (appendState && isValidAppendFields(appendState.bytes, appendState.lines, appendState.sha256)) {
        entry.appendBytes = appendState.bytes;
        entry.appendLines = appendState.lines;
        entry.appendSha256 = appendState.sha256;
      }
      v2.set(key, entry);
      writeManifestV1(v1Path, v1);
      writeManifestV2(v2Path, v2);
    }
    function failedUploadManifestKeys(keys, failed) {
      if (!failed || typeof failed.sessionId !== "string" || typeof failed.type !== "string") return [];
      const { sessionId, type } = failed;
      if (!sessionId || !type) return [];
      const out = [];
      for (const key of keys) {
        const slash = key.indexOf("/");
        if (slash <= 0 || key.slice(0, slash) !== type) continue;
        const last = key.slice(key.lastIndexOf("/") + 1);
        const id = last.endsWith(".jsonl") ? last.slice(0, -".jsonl".length) : last;
        if (id === sessionId) out.push(key);
      }
      return out;
    }
    function forgetFailedUploadsInMaps(v1, v2, failedUploads, keepKey) {
      const removed = /* @__PURE__ */ new Set();
      if (!Array.isArray(failedUploads)) return [];
      for (const failed of failedUploads) {
        const keys = /* @__PURE__ */ new Set([...failedUploadManifestKeys(v1.keys(), failed), ...failedUploadManifestKeys(v2.keys(), failed)]);
        for (const key of keys) {
          if (keepKey && key === keepKey) continue;
          if (v1.delete(key)) removed.add(key);
          if (v2.delete(key)) removed.add(key);
        }
      }
      return Array.from(removed);
    }
    function forgetFailedUploads2(telemetryDir, failedUploads, keepKey) {
      if (!Array.isArray(failedUploads) || failedUploads.length === 0) return [];
      const v1Path = path2.join(telemetryDir, MANIFEST_V1_NAME);
      const v2Path = path2.join(telemetryDir, MANIFEST_V2_NAME);
      const v1 = readManifestV1(v1Path);
      const v2 = readManifestV2(v2Path);
      const removed = forgetFailedUploadsInMaps(v1, v2, failedUploads, keepKey);
      if (removed.length > 0) {
        writeManifestV1(v1Path, v1);
        writeManifestV2(v2Path, v2);
      }
      return removed;
    }
    module2.exports = {
      MANIFEST_V1_NAME,
      MANIFEST_V2_NAME,
      decideUploadSkip,
      canResumePending,
      paramsSha256,
      isValidAppendFields,
      appendStateOf,
      readManifestV1,
      writeManifestV1,
      readManifestV2,
      writeManifestV2,
      recordScopedClaudeUpload: recordScopedClaudeUpload2,
      failedUploadManifestKeys,
      forgetFailedUploadsInMaps,
      forgetFailedUploads: forgetFailedUploads2
    };
  }
});

// hook/.claude/telemetry_tool/upload-logs.js
var require_upload_logs = __commonJS({
  "hook/.claude/telemetry_tool/upload-logs.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var os = require("os");
    var path2 = require("path");
    var https = require("https");
    var http = require("http");
    var crypto = require("crypto");
    var zlib = require("zlib");
    var { hookLog: hookLog2 } = require_hook_log();
    var { canResumePending } = require_upload_skip();
    var { proxyAgentFor, proxyLabel } = require_proxy_agent();
    var HOOK_FILE2 = "upload-logs.js";
    var CHUNK_SIZE_BYTES2 = 900 * 1024;
    var UPLOAD_RESPONSE_READ_CAP = 65536;
    function bodyContentSha256(body) {
      const text = Buffer.isBuffer(body) ? body.toString("utf8") : String(body);
      return crypto.createHash("sha256").update(text, "utf8").digest("hex");
    }
    function parseUploadFeedback(parsed) {
      const out = {};
      if (!parsed || typeof parsed !== "object") return out;
      if (Array.isArray(parsed.failedUploads)) {
        const list = parsed.failedUploads.filter((f) => f && typeof f === "object" && typeof f.sessionId === "string" && f.sessionId && typeof f.type === "string" && f.type).map((f) => ({ sessionId: f.sessionId, type: f.type }));
        if (list.length > 0) out.failedUploads = list;
      }
      if (parsed.sessionDeleted === true) out.sessionDeleted = true;
      return out;
    }
    var GZIP_DEFAULT_RATIO = 8;
    var GZIP_SAFETY_MARGIN = 0.8;
    var GZIP_SHRINK_FACTOR = 0.5;
    var GZIP_MAX_RECOMPRESS = 4;
    var GZIP_MAX_SLICE_BYTES = 16 * 1024 * 1024;
    var GZIP_REGROW_FRACTION = 0.5;
    var GZIP_RATIO_MIN = 1;
    var GZIP_RATIO_MAX = 100;
    var GZIP_STAT_FILE = "gzip-stat.json";
    var GZIP_MIN_WIRE_BUDGET = 128 * 1024;
    var GZIP_MAX_BUDGET_RETRIES = 2;
    var ENCODING_MAX_RESTARTS = 2;
    var UPLOAD_CONNECT_TIMEOUT_MS = 3e3;
    var UNREACHABLE_ERROR_CODES = Object.freeze([
      "ECONNREFUSED",
      "ENOTFOUND",
      "EAI_AGAIN",
      "EHOSTUNREACH",
      "ENETUNREACH",
      "ECONNTIMEOUT"
    ]);
    function isUnreachableError(code) {
      return typeof code === "string" && UNREACHABLE_ERROR_CODES.includes(code);
    }
    function formatServerOrigin2(serverUrl) {
      const raw = typeof serverUrl === "string" ? serverUrl.trim() : "";
      if (!raw) return "(unset)";
      try {
        return new URL(raw).origin;
      } catch {
        return raw.slice(0, 100);
      }
    }
    function isLoopbackServerUrl(serverUrl) {
      const raw = typeof serverUrl === "string" ? serverUrl.trim() : "";
      if (!raw) return false;
      let hostname;
      try {
        hostname = new URL(raw).hostname.toLowerCase();
      } catch {
        return false;
      }
      const host = hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
      if (host === "localhost" || host.endsWith(".localhost")) return true;
      if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
      return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
    }
    function alignSliceBoundary(body, start, targetEnd) {
      if (targetEnd >= body.length) return body.length;
      for (let i = targetEnd - 1; i >= start; i--) {
        if (body[i] === 10) return i + 1;
      }
      let end = targetEnd;
      while (end > start + 1 && (body[end] & 192) === 128) end--;
      return end;
    }
    function readGzipRatio(telemetryDir, encoding) {
      try {
        const raw = fs2.readFileSync(path2.join(telemetryDir, GZIP_STAT_FILE), "utf8");
        const parsed = JSON.parse(raw);
        const holder = encoding === "zstd" ? parsed && parsed.zstd : parsed;
        const ratio = holder && typeof holder.ratio === "number" ? holder.ratio : NaN;
        if (Number.isFinite(ratio) && ratio >= GZIP_RATIO_MIN && ratio <= GZIP_RATIO_MAX) {
          return ratio;
        }
      } catch {
      }
      return GZIP_DEFAULT_RATIO;
    }
    function writeGzipRatio(telemetryDir, ratio, sessionId, cwd, encoding) {
      if (!Number.isFinite(ratio) || ratio < GZIP_RATIO_MIN || ratio > GZIP_RATIO_MAX) return;
      const prev = readJsonStateFile(telemetryDir, GZIP_STAT_FILE) || {};
      const updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      const next = {};
      if (typeof prev.ratio === "number") {
        next.ratio = prev.ratio;
        next.updatedAt = prev.updatedAt;
      }
      if (prev.zstd && typeof prev.zstd === "object" && typeof prev.zstd.ratio === "number") {
        next.zstd = { ratio: prev.zstd.ratio, updatedAt: prev.zstd.updatedAt };
      }
      if (encoding === "zstd") {
        next.zstd = { ratio, updatedAt };
      } else {
        next.ratio = ratio;
        next.updatedAt = updatedAt;
      }
      if (!writeJsonStateFileAtomic(telemetryDir, GZIP_STAT_FILE, next)) {
        hookLog2(HOOK_FILE2, sessionId || null, "warn", `failed to write ${GZIP_STAT_FILE}`, cwd || null);
      }
    }
    var gzipUnsupported = false;
    var V2_VALIDATION_MESSAGES = [
      "Missing sessionId query parameter",
      "Missing type query parameter",
      "Request body must not be empty",
      "Incomplete chunked-upload parameters",
      "chunkIndex and totalChunks must be non-negative integers",
      "chunkIndex/totalChunks out of range",
      "Missing totalSize on first chunk",
      "Unknown uploadId",
      "totalChunks mismatch for uploadId",
      // `POST /api/v2/logs/append` (2026-11-24-traffic-optimization).
      "Append is supported only for claude and claude-subagent logs",
      "Missing startLine query parameter",
      "startLine must be a non-negative integer",
      // `server/src/logs/upload-metadata.ts` (each message continues with what was expected).
      "Invalid type query parameter",
      "Invalid sessionId query parameter",
      "Invalid uploadId query parameter"
    ];
    function isGzipUnsupported() {
      return gzipUnsupported;
    }
    function resetGzipSupport() {
      gzipUnsupported = false;
    }
    var RAW_ERROR_BODY_CAP = 65536;
    var UPLOAD_STATUS_SET = Object.freeze([400, 401, 403, 415]);
    var ENCODING_COMPACTNESS = Object.freeze({ zstd: 2, gzip: 1, identity: 0 });
    var ZSTD_LEVEL = 3;
    var SERVER_ENCODINGS_TTL_MS = 24 * 36e5;
    var ZSTD_REFUSE_MS = 24 * 36e5;
    var SERVER_ENCODINGS_REFRESH_MS = 36e5;
    var SERVER_ENCODINGS_FILE = "server-encodings.json";
    var ACCEPT_ENCODING_HEADER = "x-loghub-accept-encoding";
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
    function logHubMessage(bodyText) {
      try {
        const parsed = JSON.parse(typeof bodyText === "string" ? bodyText : "");
        return parsed && typeof parsed.message === "string" ? parsed.message : "";
      } catch {
        return "";
      }
    }
    function classifyEncodingAnswer(sentEncoding, status, bodyText, statusSet) {
      const enc = sentEncoding === "gzip" || sentEncoding === "zstd" ? sentEncoding : "identity";
      const logHub = isLogHubError(status, bodyText);
      const out = { retry: null, logHub, intermediary: false, encodingRefusal: false };
      if (typeof status !== "number" || status >= 200 && status < 300) return out;
      const set = Array.isArray(statusSet) ? statusSet : [];
      if (status === 415 && enc !== "identity") {
        out.retry = "next";
        out.encodingRefusal = true;
        out.intermediary = !logHub && set.includes(415);
        return out;
      }
      if (logHub) {
        if (status === 400 && enc !== "identity" && logHubMessage(bodyText) === `Malformed ${enc} request body`) {
          out.retry = "next";
          out.encodingRefusal = true;
        }
        return out;
      }
      if (set.includes(status)) {
        out.retry = "next";
        out.intermediary = true;
      }
      return out;
    }
    function encodingRetry(sentEncoding, status, bodyText, statusSet) {
      return classifyEncodingAnswer(sentEncoding, status, bodyText, statusSet).retry;
    }
    function encodingLadder(input) {
      if (input.loopback) return ["identity"];
      const ladder = input.zstdAdvertised && input.zstdAvailable && !input.zstdRefused ? ["zstd"] : [];
      if (input.gzipUnsupported) ladder.push("identity", "gzip");
      else ladder.push("gzip", "identity");
      return ladder;
    }
    function nextLadderEncoding(ladder, current, tried) {
      const done = new Set(tried);
      done.add(current);
      const at = ladder.indexOf(current);
      for (let i = at + 1; i < ladder.length && at >= 0; i++) {
        if (!done.has(ladder[i])) return ladder[i];
      }
      if (current === "identity" && ladder.includes("gzip") && !done.has("gzip")) return "gzip";
      return null;
    }
    function chunkedEncodingStep(from, to) {
      return (ENCODING_COMPACTNESS[to] || 0) < (ENCODING_COMPACTNESS[from] || 0) ? "restart" : "slice";
    }
    function isBlockedLadder(steps) {
      if (!Array.isArray(steps) || steps.length === 0) return false;
      return steps.every((s) => s.intermediary || s.encodingRefusal) && steps.some((s) => s.intermediary);
    }
    function ladderSuccessMemory(intermediaryRefused, successEncoding) {
      const refused = new Set(intermediaryRefused);
      return {
        refuseZstd: successEncoding === "gzip" && refused.has("zstd"),
        latchGzip: successEncoding === "identity" && refused.has("gzip")
      };
    }
    function parseAcceptEncodingHeader(value) {
      const raw = Array.isArray(value) ? value.join(",") : value;
      if (typeof raw !== "string") return null;
      const list = raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      return list.length > 0 ? list : null;
    }
    function nextServerEncodingsEntry(prev, answer, now) {
      if (!answer || !(answer.ok || answer.logHub)) return prev;
      const encodings = parseAcceptEncodingHeader(answer.acceptEncoding) || ["gzip"];
      const next = { encodings, seenAt: now };
      if (prev && typeof prev.zstdRefusedUntil === "number" && prev.zstdRefusedUntil > now) {
        next.zstdRefusedUntil = prev.zstdRefusedUntil;
      }
      if (prev && sameServerEncodings(prev, next) && now - prev.seenAt < SERVER_ENCODINGS_REFRESH_MS) return prev;
      return next;
    }
    function sameServerEncodings(a, b) {
      return JSON.stringify(a.encodings) === JSON.stringify(b.encodings) && (a.zstdRefusedUntil || 0) === (b.zstdRefusedUntil || 0);
    }
    function withZstdRefused(prev, now) {
      const base = prev || { encodings: ["gzip"], seenAt: 0 };
      return { encodings: base.encodings, seenAt: base.seenAt, zstdRefusedUntil: now + ZSTD_REFUSE_MS };
    }
    function serverEncodingsView(entry, now) {
      if (!entry) return { zstdAdvertised: false, zstdRefused: false };
      const fresh = typeof entry.seenAt === "number" && now - entry.seenAt < SERVER_ENCODINGS_TTL_MS && now >= entry.seenAt;
      const zstdRefused = typeof entry.zstdRefusedUntil === "number" && entry.zstdRefusedUntil > now;
      return { zstdAdvertised: fresh && Array.isArray(entry.encodings) && entry.encodings.includes("zstd"), zstdRefused };
    }
    function hasZstdFrameContentSize(buf) {
      if (!Buffer.isBuffer(buf) || buf.length < 5) return false;
      if (buf[0] !== 40 || buf[1] !== 181 || buf[2] !== 47 || buf[3] !== 253) return false;
      return buf[4] >> 6 !== 0 || (buf[4] & 32) !== 0;
    }
    function zstdCompressWithSize(buf) {
      if (typeof zlib.zstdCompressSync !== "function") return null;
      try {
        const c = zlib.constants;
        const params = {};
        if (typeof c.ZSTD_c_compressionLevel === "number") params[c.ZSTD_c_compressionLevel] = ZSTD_LEVEL;
        if (typeof c.ZSTD_c_contentSizeFlag === "number") params[c.ZSTD_c_contentSizeFlag] = 1;
        const out = zlib.zstdCompressSync(buf, { params, pledgedSrcSize: buf.length });
        return hasZstdFrameContentSize(out) ? out : null;
      } catch {
        return null;
      }
    }
    var zstdAvailableCache = null;
    function isZstdAvailable() {
      if (zstdAvailableCache === null) {
        zstdAvailableCache = zstdCompressWithSize(Buffer.from('{"probe":true}\n', "utf8")) !== null;
      }
      return zstdAvailableCache;
    }
    function encodeBody(encoding, buf) {
      if (encoding === "zstd") {
        const z = zstdCompressWithSize(buf);
        if (z) return { body: z, encoding: "zstd" };
        return { body: zlib.gzipSync(buf), encoding: "gzip" };
      }
      if (encoding === "gzip") return { body: zlib.gzipSync(buf), encoding: "gzip" };
      return { body: buf, encoding: "identity" };
    }
    function encodingName(enc) {
      return enc === "identity" ? "plain" : enc;
    }
    function serverStateKey(serverUrl) {
      return String(serverUrl || "").trim().replace(/\/+$/, "");
    }
    function readJsonStateFile(telemetryDir, fileName) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(path2.join(telemetryDir, fileName), "utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      } catch {
      }
      return null;
    }
    function writeJsonStateFileAtomic(telemetryDir, fileName, value) {
      const filePath = path2.join(telemetryDir, fileName);
      const tmpPath = `${filePath}.${process.pid}.tmp`;
      try {
        fs2.mkdirSync(telemetryDir, { recursive: true });
        fs2.writeFileSync(tmpPath, JSON.stringify(value), "utf8");
        fs2.renameSync(tmpPath, filePath);
        return true;
      } catch {
        try {
          fs2.unlinkSync(tmpPath);
        } catch {
        }
        return false;
      }
    }
    var serverEncodingsMemory = /* @__PURE__ */ new Map();
    function normalizeServerEncodingsEntry(e) {
      if (!e || typeof e !== "object" || !Array.isArray(e.encodings) || typeof e.seenAt !== "number") return null;
      const out = { encodings: e.encodings.filter((x) => typeof x === "string"), seenAt: e.seenAt };
      if (typeof e.zstdRefusedUntil === "number" && Number.isFinite(e.zstdRefusedUntil)) out.zstdRefusedUntil = e.zstdRefusedUntil;
      return out;
    }
    function loadServerEncodings(telemetryDir, serverUrl) {
      const key = serverStateKey(serverUrl);
      const mem = serverEncodingsMemory.get(key) || null;
      if (!telemetryDir) return mem;
      const file = readJsonStateFile(telemetryDir, SERVER_ENCODINGS_FILE);
      const fromFile = file && file.v === 1 && file.servers && typeof file.servers === "object" ? normalizeServerEncodingsEntry(file.servers[key]) : null;
      if (mem && (!fromFile || mem.seenAt > fromFile.seenAt || (mem.zstdRefusedUntil || 0) > (fromFile.zstdRefusedUntil || 0))) return mem;
      return fromFile;
    }
    function storeServerEncodings(telemetryDir, serverUrl, prev, next, now) {
      if (!next || next === prev) return;
      const key = serverStateKey(serverUrl);
      serverEncodingsMemory.set(key, next);
      if (!telemetryDir) return;
      const file = readJsonStateFile(telemetryDir, SERVER_ENCODINGS_FILE);
      const servers = {};
      if (file && file.v === 1 && file.servers && typeof file.servers === "object") {
        for (const [k, v] of Object.entries(file.servers)) {
          const e = normalizeServerEncodingsEntry(v);
          if (!e) continue;
          const live = now - e.seenAt < SERVER_ENCODINGS_TTL_MS || (e.zstdRefusedUntil || 0) > now;
          if (live) servers[k] = e;
        }
      }
      servers[key] = next;
      writeJsonStateFileAtomic(telemetryDir, SERVER_ENCODINGS_FILE, { v: 1, servers });
    }
    function observeUploadAnswer(serverUrl, telemetryDir, result, now) {
      if (!result) return;
      const prev = loadServerEncodings(telemetryDir, serverUrl);
      const next = nextServerEncodingsEntry(prev, {
        ok: result.success === true,
        logHub: result.logHubError === true,
        acceptEncoding: result.acceptEncoding
      }, now);
      storeServerEncodings(telemetryDir, serverUrl, prev, next, now);
    }
    function refuseZstdFor(serverUrl, telemetryDir, now) {
      const prev = loadServerEncodings(telemetryDir, serverUrl);
      storeServerEncodings(telemetryDir, serverUrl, prev, withZstdRefused(prev, now), now);
    }
    function uploadEncodingLadder(serverUrl, telemetryDir, now) {
      const view = serverEncodingsView(loadServerEncodings(telemetryDir, serverUrl), now === void 0 ? Date.now() : now);
      return encodingLadder({
        loopback: isLoopbackServerUrl(serverUrl),
        gzipUnsupported,
        zstdAdvertised: view.zstdAdvertised,
        zstdAvailable: isZstdAvailable(),
        zstdRefused: view.zstdRefused
      });
    }
    function applyEncodingRefusal(serverUrl, telemetryDir, sentEncoding, cls, now) {
      const effects = refusalEffects(sentEncoding, cls);
      if (effects.latchGzip) gzipUnsupported = true;
      if (effects.refuseZstd) refuseZstdFor(serverUrl, telemetryDir, now);
    }
    function refusalEffects(sentEncoding, cls) {
      const refusal = !!(cls && cls.encodingRefusal);
      return { latchGzip: refusal && sentEncoding === "gzip", refuseZstd: refusal && sentEncoding === "zstd" };
    }
    function slicesFitLadder(slices, ladder) {
      return Array.isArray(slices) && slices.every((sl) => ladder.includes(sl.enc));
    }
    function applyLadderSuccess(serverUrl, telemetryDir, intermediaryRefused, successEncoding, now) {
      if (intermediaryRefused.size === 0) return;
      const memory = ladderSuccessMemory(intermediaryRefused, successEncoding);
      if (memory.refuseZstd) refuseZstdFor(serverUrl, telemetryDir, now);
      if (memory.latchGzip) gzipUnsupported = true;
    }
    async function sendOnLadder(ctx) {
      const ladder = uploadEncodingLadder(ctx.serverUrl, ctx.telemetryDir);
      const tried = /* @__PURE__ */ new Set();
      const steps = [];
      const intermediaryRefused = /* @__PURE__ */ new Set();
      let current = ladder[0];
      let requests = 0;
      let wireBytes = 0;
      for (; ; ) {
        const encoded = encodeBody(current, ctx.body);
        current = encoded.encoding;
        tried.add(current);
        const result = await ctx.send(encoded.body, current);
        requests++;
        wireBytes += encoded.body.length;
        const now = Date.now();
        observeUploadAnswer(ctx.serverUrl, ctx.telemetryDir, result, now);
        if (result.success) {
          applyLadderSuccess(ctx.serverUrl, ctx.telemetryDir, intermediaryRefused, current, now);
          return { result, encoding: current, requests, wireBytes, steps: steps.length, blockedByIntermediary: false };
        }
        const cls = classifyEncodingAnswer(current, result.statusCode, result.errorBody || "", UPLOAD_STATUS_SET);
        applyEncodingRefusal(ctx.serverUrl, ctx.telemetryDir, current, cls, now);
        if (cls.retry !== "next") {
          return { result, encoding: current, requests, wireBytes, steps: steps.length, blockedByIntermediary: false };
        }
        steps.push(cls);
        if (cls.intermediary) intermediaryRefused.add(current);
        const next = nextLadderEncoding(ladder, current, tried);
        if (!next) {
          const blocked = isBlockedLadder(steps);
          hookLog2(
            HOOK_FILE2,
            ctx.hookSessionId,
            "warn",
            `${ctx.label}: refused in every encoding (${[...tried].map(encodingName).join(", ")})${blocked ? " — blocked by an intermediary" : ""}`,
            ctx.cwd
          );
          return { result, encoding: current, requests, wireBytes, steps: steps.length, blockedByIntermediary: blocked };
        }
        hookLog2(
          HOOK_FILE2,
          ctx.hookSessionId,
          "warn",
          `${ctx.label}: HTTP ${result.statusCode} to a ${encodingName(current)} body from ${cls.intermediary ? "an intermediary" : "Log Hub"} — resending ${encodingName(next)}`,
          ctx.cwd
        );
        current = next;
      }
    }
    function clampGzipRatio(ratio) {
      if (!Number.isFinite(ratio)) return GZIP_DEFAULT_RATIO;
      return Math.min(GZIP_RATIO_MAX, Math.max(GZIP_RATIO_MIN, ratio));
    }
    function planCompressedSlices(body, startRatio, wireBudget, encoding) {
      const planEncoding = encoding === "zstd" ? "zstd" : "gzip";
      const budget = Number.isFinite(wireBudget) && wireBudget >= 1 ? Math.floor(wireBudget) : CHUNK_SIZE_BYTES2;
      let ratio = Number.isFinite(startRatio) && startRatio >= GZIP_RATIO_MIN && startRatio <= GZIP_RATIO_MAX ? startRatio : GZIP_DEFAULT_RATIO;
      let observedRatio = null;
      const slices = [];
      const total = body.length;
      let s = 0;
      while (s < total) {
        const remaining = total - s;
        let target = Math.min(
          Math.round(budget * ratio * GZIP_SAFETY_MARGIN),
          GZIP_MAX_SLICE_BYTES,
          remaining
        );
        if (target < 1) target = 1;
        let placed = false;
        for (let attempt = 0; attempt <= GZIP_MAX_RECOMPRESS; attempt++) {
          const e = alignSliceBoundary(body, s, s + target);
          const encoded = encodeBody(planEncoding, body.subarray(s, e));
          const compressedLength = encoded.body.length;
          if (compressedLength <= budget) {
            slices.push({ s, e, enc: encoded.encoding });
            observedRatio = (e - s) / compressedLength;
            if (compressedLength < budget * GZIP_REGROW_FRACTION) {
              ratio = clampGzipRatio(observedRatio);
            }
            s = e;
            placed = true;
            break;
          }
          target = Math.max(1, Math.floor(target * GZIP_SHRINK_FACTOR));
        }
        if (!placed) {
          const e = alignSliceBoundary(body, s, s + Math.min(CHUNK_SIZE_BYTES2, budget));
          slices.push({ s, e, enc: "identity" });
          s = e;
        }
      }
      return { slices, ratio: clampGzipRatio(observedRatio === null ? ratio : observedRatio) };
    }
    function planIdentitySlices(body, sliceSize) {
      const size = Number.isFinite(sliceSize) && sliceSize >= 1 ? Math.floor(sliceSize) : CHUNK_SIZE_BYTES2;
      const slices = [];
      const total = body.length;
      let s = 0;
      while (s < total) {
        const e = alignSliceBoundary(body, s, s + size);
        slices.push({ s, e, enc: "identity" });
        s = e;
      }
      return slices;
    }
    function uploadFile(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, hookSessionId, cwd, parentSessionId, workflowRunId, chunkMeta, bodyEncoding, snapshotQuery, agentMeta, contentSha256, appendStartLine) {
      const sentEncoding = bodyEncoding === "gzip" || bodyEncoding === "zstd" ? bodyEncoding : null;
      const declaredSha256 = contentSha256 === void 0 && !chunkMeta && sentEncoding === null ? bodyContentSha256(body) : contentSha256;
      const isAppend = typeof appendStartLine === "number";
      return new Promise((resolve) => {
        const routePath = isAppend ? "/api/v2/logs/append" : "/api/v2/logs";
        let urlStr = `${serverUrl}${routePath}?type=${encodeURIComponent(namespace)}&sessionId=${encodeURIComponent(sessionId)}`;
        if (isAppend) {
          urlStr += `&startLine=${encodeURIComponent(appendStartLine)}`;
        }
        if (parentSessionId) {
          urlStr += `&parentSessionId=${encodeURIComponent(parentSessionId)}`;
        }
        if (workflowRunId) {
          urlStr += `&workflowRunId=${encodeURIComponent(workflowRunId)}`;
        }
        if (chunkMeta) {
          if (chunkMeta.uploadId !== void 0 && chunkMeta.uploadId !== null) {
            urlStr += `&uploadId=${encodeURIComponent(chunkMeta.uploadId)}`;
          }
          if (chunkMeta.chunkIndex !== void 0 && chunkMeta.chunkIndex !== null) {
            urlStr += `&chunkIndex=${encodeURIComponent(chunkMeta.chunkIndex)}`;
          }
          if (chunkMeta.totalChunks !== void 0 && chunkMeta.totalChunks !== null) {
            urlStr += `&totalChunks=${encodeURIComponent(chunkMeta.totalChunks)}`;
          }
          if (chunkMeta.totalSize !== void 0 && chunkMeta.totalSize !== null) {
            urlStr += `&totalSize=${encodeURIComponent(chunkMeta.totalSize)}`;
          }
        }
        if (snapshotQuery && snapshotQuery.snapshotId) {
          urlStr += `&snapshotId=${encodeURIComponent(snapshotQuery.snapshotId)}`;
          if (snapshotQuery.snapshotFull) {
            urlStr += "&snapshotFull=1";
          }
        }
        if (snapshotQuery && snapshotQuery.okfSnapshotId) {
          urlStr += `&okfSnapshotId=${encodeURIComponent(snapshotQuery.okfSnapshotId)}`;
          if (snapshotQuery.okfSnapshotFull) {
            urlStr += "&okfSnapshotFull=1";
          }
        }
        if (agentMeta && agentMeta.agentDescription) {
          urlStr += `&agentDescription=${encodeURIComponent(agentMeta.agentDescription)}`;
        }
        if (agentMeta && agentMeta.workflowPhase) {
          urlStr += `&workflowPhase=${encodeURIComponent(agentMeta.workflowPhase)}`;
        }
        if (typeof declaredSha256 === "string" && declaredSha256) {
          urlStr += `&contentSha256=${encodeURIComponent(declaredSha256)}`;
        }
        urlStr += "&uploadFeedback=1";
        let urlObj;
        try {
          urlObj = new URL(urlStr);
        } catch (err) {
          const msg = `invalid SERVER_URL (target=${formatServerOrigin2(serverUrl)}): ${err.message}`;
          process.stderr.write(`upload-logs: ${msg}
`);
          hookLog2(HOOK_FILE2, hookSessionId, "error", msg, cwd);
          resolve({ success: false, reason: msg });
          return;
        }
        const bodyBytes = Buffer.byteLength(body);
        const bodyMb = (bodyBytes / 1024 / 1024).toFixed(1);
        const viaProxy = proxyLabel(urlObj);
        const reqCtx = `size=${bodyMb}MB timeout=${timeoutMs}ms target=${urlObj.origin}${viaProxy ? ` via=${viaProxy}` : ""}`;
        const transport = urlObj.protocol === "https:" ? https : http;
        const options = {
          hostname: urlObj.hostname,
          port: urlObj.port || (urlObj.protocol === "https:" ? 443 : 80),
          path: urlObj.pathname + urlObj.search,
          method: "POST",
          headers: {
            "Content-Type": "application/x-ndjson",
            "X-API-Key": apiKey,
            "Content-Length": bodyBytes
          },
          // HTTP(S)_PROXY / NO_PROXY (hook 5.1.0+); undefined = Node's default agent, as before.
          agent: proxyAgentFor(urlObj)
        };
        if (sentEncoding) {
          options.headers["Content-Encoding"] = sentEncoding;
        }
        let connectTimer = null;
        const clearConnectTimer = () => {
          if (connectTimer) {
            clearTimeout(connectTimer);
            connectTimer = null;
          }
        };
        const req = transport.request(options, (res) => {
          clearConnectTimer();
          const acceptHeader = res.headers ? res.headers[ACCEPT_ENCODING_HEADER] : void 0;
          const acceptEncoding = typeof acceptHeader === "string" ? acceptHeader : null;
          if (res.statusCode === 201) {
            const okChunks = [];
            let okReceived = 0;
            res.on("data", (chunk) => {
              if (okReceived < UPLOAD_RESPONSE_READ_CAP) {
                okChunks.push(chunk);
                okReceived += chunk.length;
              }
            });
            res.on("end", () => {
              let warnings = [];
              let complete;
              let unknownSnapshotId;
              let unknownOkfSnapshotId;
              let feedback = {};
              try {
                const parsed = JSON.parse(Buffer.concat(okChunks).toString("utf8"));
                feedback = parseUploadFeedback(parsed);
                warnings = parsed && Array.isArray(parsed.warnings) ? parsed.warnings : [];
                if (parsed && typeof parsed.complete === "boolean") {
                  complete = parsed.complete;
                }
                if (parsed && typeof parsed.unknownSnapshotId === "string") {
                  unknownSnapshotId = parsed.unknownSnapshotId;
                }
                if (parsed && typeof parsed.unknownOkfSnapshotId === "string") {
                  unknownOkfSnapshotId = parsed.unknownOkfSnapshotId;
                }
              } catch {
                warnings = [];
              }
              const result = { success: true, reason: null, warnings, sentEncoding, acceptEncoding };
              if (complete !== void 0) result.complete = complete;
              if (unknownSnapshotId !== void 0) result.unknownSnapshotId = unknownSnapshotId;
              if (unknownOkfSnapshotId !== void 0) result.unknownOkfSnapshotId = unknownOkfSnapshotId;
              if (feedback.failedUploads) result.failedUploads = feedback.failedUploads;
              if (feedback.sessionDeleted) result.sessionDeleted = true;
              resolve(result);
            });
            return;
          }
          const chunks = [];
          let received = 0;
          res.on("data", (chunk) => {
            if (received < RAW_ERROR_BODY_CAP) {
              chunks.push(chunk);
              received += chunk.length;
            }
          });
          res.on("end", () => {
            const errorBody = Buffer.concat(chunks).subarray(0, RAW_ERROR_BODY_CAP).toString("utf8");
            const snippet = errorBody.replace(/\s+/g, " ").trim().slice(0, 500);
            let hint = "";
            if (res.statusCode === 413) {
              hint = " — payload exceeds the server's request body limit; this session file is too large to upload in one request";
            } else if (res.statusCode === 400 && bodyBytes > CHUNK_SIZE_BYTES2 / 2) {
              hint = " — large payload rejected; check server body-size limit and reverse-proxy/client_max_body_size settings";
            }
            const msg = `upload failed for ${namespace}/${sessionId}: HTTP ${res.statusCode} (${reqCtx})${snippet ? ` response=${snippet}` : ""}${hint}`;
            process.stderr.write(`upload-logs: ${msg}
`);
            hookLog2(HOOK_FILE2, hookSessionId, "error", msg, cwd);
            resolve({
              success: false,
              reason: `HTTP ${res.statusCode}${hint}`,
              statusCode: res.statusCode,
              snippet,
              errorBody,
              logHubError: isLogHubError(res.statusCode, errorBody),
              acceptEncoding,
              sentEncoding
            });
          });
        });
        req.setTimeout(timeoutMs, () => {
          clearConnectTimer();
          const msg = `upload timeout for ${namespace}/${sessionId} (${reqCtx}) — the file did not finish uploading before sendLogsTimeoutMs elapsed; for large sessions raise sendLogsTimeoutMs in .artisyn/config/log-hub.local.json`;
          process.stderr.write(`upload-logs: ${msg}
`);
          hookLog2(HOOK_FILE2, hookSessionId, "error", msg, cwd);
          req.destroy();
          resolve({
            success: false,
            reason: `timeout after ${timeoutMs}ms (size=${bodyMb}MB)`,
            statusCode: null,
            snippet: "",
            sentEncoding
          });
        });
        connectTimer = setTimeout(() => {
          connectTimer = null;
          const err = new Error(`connect timeout after ${UPLOAD_CONNECT_TIMEOUT_MS}ms`);
          err.code = "ECONNTIMEOUT";
          req.destroy(err);
        }, UPLOAD_CONNECT_TIMEOUT_MS);
        req.on("socket", (socket) => {
          if (!socket.connecting) {
            clearConnectTimer();
            return;
          }
          socket.once(urlObj.protocol === "https:" ? "secureConnect" : "connect", clearConnectTimer);
        });
        req.on("error", (err) => {
          clearConnectTimer();
          const unreachable = isUnreachableError(err && err.code);
          const largePayloadHint = !unreachable && bodyBytes > CHUNK_SIZE_BYTES2 / 2 ? " — connection was interrupted mid-upload of a large payload; may indicate a server/proxy body-size or timeout limit" : "";
          const msg = `network error for ${namespace}/${sessionId}: ${err.message} (code=${err.code || "unknown"}, ${reqCtx})${largePayloadHint}`;
          process.stderr.write(`upload-logs: ${msg}
`);
          hookLog2(HOOK_FILE2, hookSessionId, "error", msg, cwd);
          const result = {
            success: false,
            reason: `network error: ${err.message}${largePayloadHint}`,
            statusCode: null,
            snippet: "",
            sentEncoding
          };
          if (unreachable) {
            result.unreachable = true;
            result.errorCode = err.code;
          }
          resolve(result);
        });
        req.write(body);
        req.end();
      });
    }
    function isPlainObject(value) {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    function isNonNegativeInt2(value) {
      return Number.isInteger(value) && value >= 0;
    }
    function readPendingUploads(pendingPath) {
      const map = /* @__PURE__ */ new Map();
      let parsed;
      try {
        parsed = JSON.parse(fs2.readFileSync(pendingPath, "utf8"));
      } catch {
        return map;
      }
      if (!isPlainObject(parsed) || parsed.version !== 2 || !isPlainObject(parsed.entries)) return map;
      for (const [key, entry] of Object.entries(parsed.entries)) {
        if (!key || !isPlainObject(entry)) continue;
        const { uploadId, totalSize, totalChunks, nextChunkIndex, slices, sha256 } = entry;
        if (typeof uploadId !== "string" || !uploadId) continue;
        if (!isNonNegativeInt2(totalSize) || !isNonNegativeInt2(totalChunks) || !isNonNegativeInt2(nextChunkIndex)) continue;
        if (!Array.isArray(slices) || slices.length === 0 || slices.length !== totalChunks) continue;
        if (!slices.every((sl) => isPlainObject(sl) && isNonNegativeInt2(sl.s) && isNonNegativeInt2(sl.e))) continue;
        if (slices[0].s !== 0 || slices[slices.length - 1].e !== totalSize) continue;
        let contiguous = true;
        for (let i = 0; i < slices.length - 1; i++) {
          if (slices[i].e !== slices[i + 1].s) {
            contiguous = false;
            break;
          }
        }
        if (!contiguous) continue;
        const normalized = slices.map((sl) => ({ s: sl.s, e: sl.e, enc: normalizeSliceEncoding(sl.enc) }));
        const hash = normalized.some((sl) => sl.enc === "zstd") ? entry.sha256z : sha256;
        map.set(key, {
          uploadId,
          totalSize,
          totalChunks,
          nextChunkIndex,
          slices: normalized,
          ...typeof hash === "string" && hash ? { sha256: hash } : {}
        });
      }
      return map;
    }
    function normalizeSliceEncoding(enc) {
      return enc === "gzip" || enc === "zstd" ? enc : "identity";
    }
    function writePendingUploads(telemetryDir, pendingPath, map, sessionId, cwd) {
      try {
        fs2.mkdirSync(telemetryDir, { recursive: true });
        const entries = {};
        for (const [key, rec] of map) {
          const slices = (Array.isArray(rec.slices) ? rec.slices : []).map((sl) => ({
            s: sl.s,
            e: sl.e,
            enc: normalizeSliceEncoding(sl.enc)
          }));
          const hashKey = slices.some((sl) => sl.enc === "zstd") ? "sha256z" : "sha256";
          entries[key] = {
            uploadId: rec.uploadId,
            totalSize: rec.totalSize,
            totalChunks: rec.totalChunks,
            nextChunkIndex: rec.nextChunkIndex,
            ...typeof rec.sha256 === "string" && rec.sha256 ? { [hashKey]: rec.sha256 } : {},
            slices
          };
        }
        fs2.writeFileSync(pendingPath, `${JSON.stringify({ version: 2, entries }, null, 2)}
`, "utf8");
      } catch (err) {
        const msg = `failed to write pending-uploads file: ${err.message}`;
        process.stderr.write(`upload-logs: ${msg}
`);
        hookLog2(HOOK_FILE2, sessionId || null, "error", msg, cwd || null);
      }
    }
    async function uploadFileChunked2(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, hookSessionId, cwd, parentSessionId, workflowRunId, telemetryDir, manifestKey, snapshotQuery, agentMeta) {
      const totalSize = Buffer.byteLength(body);
      const bodySha256 = bodyContentSha256(body);
      const failedUploads = [];
      const withFeedback = (out) => {
        if (failedUploads.length > 0) out.failedUploads = failedUploads;
        return out;
      };
      const pendingPath = path2.join(telemetryDir, ".claude-logs.pending");
      const pending = readPendingUploads(pendingPath);
      const loopback = isLoopbackServerUrl(serverUrl);
      const ladder = uploadEncodingLadder(serverUrl, telemetryDir);
      let planEncoding = ladder[0];
      let wireBudget = CHUNK_SIZE_BYTES2;
      let budgetRetries = 0;
      let encodingRestarts = 0;
      const abandoned = /* @__PURE__ */ new Set();
      const steps = [];
      const intermediaryRefused = /* @__PURE__ */ new Set();
      const sliceTried = /* @__PURE__ */ new Map();
      let sliceOverride = null;
      let wireBytes = 0;
      let requests = 0;
      let fallback = gzipUnsupported && !loopback;
      const makePlan = () => {
        if (planEncoding === "identity") return planIdentitySlices(body, wireBudget);
        const { slices: planned, ratio } = planCompressedSlices(body, readGzipRatio(telemetryDir, planEncoding), wireBudget, planEncoding);
        if (planned.some((sl) => sl.enc === planEncoding)) {
          writeGzipRatio(telemetryDir, ratio, hookSessionId, cwd, planEncoding);
        }
        return planned;
      };
      const existing = pending.get(manifestKey);
      const resumable = canResumePending(existing, totalSize, bodySha256);
      const inLadder = !!existing && slicesFitLadder(existing.slices, ladder);
      const resumed = resumable && inLadder;
      if (resumed) {
        const compressed = existing.slices.find((sl) => sl.enc !== "identity");
        planEncoding = compressed ? compressed.enc : "identity";
      }
      let slices = resumed ? existing.slices : makePlan();
      let totalChunks = resumed ? existing.totalChunks : slices.length;
      let uploadId = resumed ? existing.uploadId : crypto.randomUUID();
      let chunkIndex = resumed ? existing.nextChunkIndex : 0;
      const startChunkIndex = chunkIndex;
      let allowRestart = resumed;
      if (existing && !resumed && typeof existing.uploadId === "string") {
        const why = existing.totalSize !== totalSize ? `file changed (${existing.totalSize} → ${totalSize} B)` : existing.sha256 !== bodySha256 ? "file content changed" : resumable && !inLadder ? `slice encodings not in the current ladder (${ladder.join(" → ")})` : "pending record not resumable";
        hookLog2(
          HOOK_FILE2,
          hookSessionId,
          "warn",
          `${manifestKey}: chunked upload ${existing.uploadId} abandoned at chunk ${existing.nextChunkIndex}/${existing.totalChunks}: ${why} — its server row stays partially_uploaded until the TTL sweep`,
          cwd
        );
      }
      hookLog2(
        HOOK_FILE2,
        hookSessionId,
        "result",
        resumed ? `${manifestKey}: chunked upload ${uploadId} resumed at chunk ${chunkIndex}/${totalChunks} (${totalSize} B)` : `${manifestKey}: chunked upload ${uploadId} started: ${totalChunks} chunks, ${totalSize} B`,
        cwd
      );
      const restartFresh = (why) => {
        hookLog2(HOOK_FILE2, hookSessionId, "warn", `${manifestKey}: chunked upload ${uploadId} restarted under a new uploadId: ${why}`, cwd);
        pending.delete(manifestKey);
        writePendingUploads(telemetryDir, pendingPath, pending, hookSessionId, cwd);
        uploadId = crypto.randomUUID();
        chunkIndex = 0;
        allowRestart = false;
        sliceOverride = null;
      };
      while (chunkIndex < totalChunks) {
        const slice = slices[chunkIndex];
        const plainSlice = body.subarray(slice.s, slice.e);
        const wantedEnc = sliceOverride && sliceOverride.index === chunkIndex ? sliceOverride.enc : slice.enc;
        const encoded = encodeBody(wantedEnc, plainSlice);
        const sentEnc = encoded.encoding;
        const chunkBody = encoded.body;
        const rangeKey = `${slice.s}:${slice.e}`;
        if (!sliceTried.has(rangeKey)) sliceTried.set(rangeKey, /* @__PURE__ */ new Set());
        sliceTried.get(rangeKey).add(sentEnc);
        const chunkMeta = { uploadId, chunkIndex, totalChunks };
        if (chunkIndex === 0) chunkMeta.totalSize = totalSize;
        const result = await uploadFile(
          serverUrl,
          apiKey,
          namespace,
          sessionId,
          chunkBody,
          timeoutMs,
          hookSessionId,
          cwd,
          parentSessionId,
          workflowRunId,
          chunkMeta,
          sentEnc === "identity" ? null : sentEnc,
          snapshotQuery,
          agentMeta,
          chunkIndex === 0 ? bodySha256 : null
        );
        requests++;
        wireBytes += chunkBody.length;
        if (Array.isArray(result.failedUploads)) failedUploads.push(...result.failedUploads);
        const answeredAt = Date.now();
        observeUploadAnswer(serverUrl, telemetryDir, result, answeredAt);
        if (!result.success) {
          const cls = classifyEncodingAnswer(sentEnc, result.statusCode, result.errorBody || "", UPLOAD_STATUS_SET);
          applyEncodingRefusal(serverUrl, telemetryDir, sentEnc, cls, answeredAt);
          if (allowRestart && chunkIndex === startChunkIndex && result.statusCode === 400 && cls.retry === null) {
            restartFresh(`resumed chunk ${chunkIndex} answered HTTP 400`);
            continue;
          }
          if (result.statusCode === 413 && budgetRetries < GZIP_MAX_BUDGET_RETRIES && wireBudget > GZIP_MIN_WIRE_BUDGET) {
            budgetRetries++;
            wireBudget = Math.max(GZIP_MIN_WIRE_BUDGET, Math.floor(wireBudget / 2));
            restartFresh(`chunk ${chunkIndex} answered HTTP 413, wire budget halved to ${wireBudget} B`);
            slices = makePlan();
            totalChunks = slices.length;
            continue;
          }
          let exhausted = false;
          if (cls.retry === "next") {
            steps.push(cls);
            if (cls.intermediary) intermediaryRefused.add(sentEnc);
            const tried = new Set(sliceTried.get(rangeKey));
            if (sentEnc !== "identity") for (const e of abandoned) tried.add(e);
            const next = nextLadderEncoding(ladder, sentEnc, tried);
            const step = next ? chunkedEncodingStep(sentEnc, next) : null;
            const who = cls.intermediary ? "an intermediary" : "Log Hub";
            if (step === "restart" && encodingRestarts < ENCODING_MAX_RESTARTS) {
              encodingRestarts++;
              fallback = true;
              abandoned.add(sentEnc);
              planEncoding = next;
              restartFresh(`chunk ${chunkIndex}: HTTP ${result.statusCode} to a ${encodingName(sentEnc)} slice from ${who}, re-sending ${encodingName(next)}`);
              slices = makePlan();
              totalChunks = slices.length;
              continue;
            }
            if (step === "slice") {
              fallback = true;
              hookLog2(
                HOOK_FILE2,
                hookSessionId,
                "warn",
                `${manifestKey}: chunk ${chunkIndex}/${totalChunks} of ${uploadId}: HTTP ${result.statusCode} to a ${encodingName(sentEnc)} slice from ${who} — resending it ${encodingName(next)}`,
                cwd
              );
              sliceOverride = { index: chunkIndex, enc: next };
              continue;
            }
            exhausted = true;
          }
          const failed = {
            success: false,
            reason: result.reason,
            wireBytes,
            plainBytes: totalSize,
            requests,
            fallback
          };
          if (exhausted && isBlockedLadder(steps)) failed.blockedByIntermediary = true;
          if (typeof result.snippet === "string" && result.snippet) failed.snippet = result.snippet;
          if (result.statusCode !== void 0) failed.statusCode = result.statusCode;
          if (result.unreachable === true) {
            failed.unreachable = true;
            failed.errorCode = result.errorCode;
          }
          const status = typeof result.statusCode === "number" ? `HTTP ${result.statusCode}` : "no response";
          hookLog2(
            HOOK_FILE2,
            hookSessionId,
            "fail",
            `${manifestKey}: chunked upload ${uploadId} stopped at chunk ${chunkIndex}/${totalChunks} (${status}): ${result.reason}` + (failed.blockedByIntermediary ? " — blocked by an intermediary in every encoding" : "") + (chunkIndex > 0 ? " — the next run resumes it only if the file is unchanged" : ""),
            cwd
          );
          return withFeedback(failed);
        }
        if (slice.enc !== sentEnc) slices[chunkIndex] = { s: slice.s, e: slice.e, enc: sentEnc };
        sliceOverride = null;
        if (intermediaryRefused.size > 0) {
          const memory = ladderSuccessMemory(intermediaryRefused, sentEnc);
          applyLadderSuccess(serverUrl, telemetryDir, intermediaryRefused, sentEnc, answeredAt);
          if (memory.refuseZstd) intermediaryRefused.delete("zstd");
          if (memory.latchGzip) intermediaryRefused.delete("gzip");
        }
        if (result.complete) {
          pending.delete(manifestKey);
          writePendingUploads(telemetryDir, pendingPath, pending, hookSessionId, cwd);
          hookLog2(HOOK_FILE2, hookSessionId, "result", `${manifestKey}: chunked upload ${uploadId} complete at chunk ${chunkIndex + 1}/${totalChunks}`, cwd);
          const final = {
            success: true,
            reason: null,
            warnings: result.warnings || [],
            wireBytes,
            plainBytes: totalSize,
            requests,
            fallback
          };
          if (result.unknownSnapshotId !== void 0) final.unknownSnapshotId = result.unknownSnapshotId;
          if (result.unknownOkfSnapshotId !== void 0) final.unknownOkfSnapshotId = result.unknownOkfSnapshotId;
          if (result.sessionDeleted === true) final.sessionDeleted = true;
          return withFeedback(final);
        }
        pending.set(manifestKey, {
          uploadId,
          totalSize,
          totalChunks,
          nextChunkIndex: chunkIndex + 1,
          slices,
          sha256: bodySha256
        });
        writePendingUploads(telemetryDir, pendingPath, pending, hookSessionId, cwd);
        chunkIndex++;
      }
      return withFeedback({
        success: false,
        reason: "chunked upload did not receive a final completion response",
        wireBytes,
        plainBytes: totalSize,
        requests,
        fallback
      });
    }
    async function uploadFileMaybeCompressed2(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, hookSessionId, cwd, parentSessionId, workflowRunId, snapshotQuery, agentMeta, telemetryDir) {
      const plain = Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8");
      const plainBytes = plain.length;
      const loopback = isLoopbackServerUrl(serverUrl);
      const contentSha256 = bodyContentSha256(plain);
      const sent = await sendOnLadder({
        serverUrl,
        telemetryDir,
        body: plain,
        label: `${namespace}/${sessionId}`,
        hookSessionId,
        cwd,
        // Same body, same URL, same query params — only the encoding changes between steps.
        send: (wire, enc) => uploadFile(
          serverUrl,
          apiKey,
          namespace,
          sessionId,
          wire,
          timeoutMs,
          hookSessionId,
          cwd,
          parentSessionId,
          workflowRunId,
          null,
          enc === "identity" ? null : enc,
          snapshotQuery,
          agentMeta,
          contentSha256
        )
      });
      const fallback = sent.steps > 0 || gzipUnsupported && !loopback;
      const out = {
        ...sent.result,
        wireBytes: sent.wireBytes,
        plainBytes,
        requests: sent.requests,
        fallback,
        wireEncoding: sent.encoding
      };
      if (sent.blockedByIntermediary) out.blockedByIntermediary = true;
      return out;
    }
    var LOCK_FILE_NAME = ".upload.lock";
    var UPLOAD_LOCK_UNREADABLE_GRACE_MS = 2e3;
    function isPidAlive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch (err) {
        return !(err && err.code === "ESRCH");
      }
    }
    function readUploadLockRecord(lockPath) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(lockPath, "utf8"));
        if (!parsed || typeof parsed !== "object") return null;
        return {
          startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : null,
          pid: Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : null,
          host: typeof parsed.host === "string" ? parsed.host : null
        };
      } catch {
        return null;
      }
    }
    function tryCreateUploadLock(lockPath) {
      let fd;
      try {
        fd = fs2.openSync(lockPath, "wx");
      } catch (err) {
        const code = err && err.code;
        return code === "EEXIST" || code === "EPERM" || code === "EBUSY" ? "exists" : "error";
      }
      try {
        fs2.writeSync(fd, JSON.stringify({ startedAt: (/* @__PURE__ */ new Date()).toISOString(), pid: process.pid, host: os.hostname() }));
      } catch {
      } finally {
        try {
          fs2.closeSync(fd);
        } catch {
        }
      }
      return "acquired";
    }
    function isUploadLockStale(lockPath, staleWindowMs) {
      const record = readUploadLockRecord(lockPath);
      if (record) {
        if (record.pid && record.host === os.hostname() && !isPidAlive(record.pid)) return true;
        const age = record.startedAt ? Date.now() - Date.parse(record.startedAt) : NaN;
        if (!isNaN(age)) return age >= staleWindowMs;
      }
      try {
        return Date.now() - fs2.statSync(lockPath).mtimeMs >= UPLOAD_LOCK_UNREADABLE_GRACE_MS;
      } catch {
        return true;
      }
    }
    function acquireUploadLock2(telemetryDir, staleWindowMs) {
      const lockPath = path2.join(telemetryDir, LOCK_FILE_NAME);
      try {
        fs2.mkdirSync(telemetryDir, { recursive: true });
      } catch {
      }
      let outcome = tryCreateUploadLock(lockPath);
      if (outcome === "exists" && isUploadLockStale(lockPath, staleWindowMs)) {
        try {
          fs2.unlinkSync(lockPath);
        } catch {
        }
        outcome = tryCreateUploadLock(lockPath);
      }
      if (outcome === "exists") return { acquired: false };
      return { acquired: true };
    }
    async function acquireUploadLockWithWait(telemetryDir, staleWindowMs, maxWaitMs, pollIntervalMs) {
      const startedAt = Date.now();
      const poll = pollIntervalMs > 0 ? pollIntervalMs : 250;
      for (; ; ) {
        if (acquireUploadLock2(telemetryDir, staleWindowMs).acquired) {
          return { acquired: true, waitedMs: Date.now() - startedAt };
        }
        const elapsed = Date.now() - startedAt;
        if (elapsed + poll > maxWaitMs) {
          return { acquired: false, waitedMs: elapsed };
        }
        await new Promise((resolve) => setTimeout(resolve, poll));
      }
    }
    function describeUploadLockHolder2(telemetryDir) {
      const lockPath = path2.join(telemetryDir, LOCK_FILE_NAME);
      if (!fs2.existsSync(lockPath)) return "";
      const record = readUploadLockRecord(lockPath);
      if (!record) return "holder unknown (record unreadable)";
      const parts = [`pid=${record.pid || "?"}`];
      if (record.host && record.host !== os.hostname()) parts.push(`host=${record.host}`);
      const age = record.startedAt ? Date.now() - Date.parse(record.startedAt) : NaN;
      parts.push(isNaN(age) ? "age=?" : `age=${Math.round(age / 1e3)}s`);
      return `holder ${parts.join(" ")}`;
    }
    function releaseUploadLock2(telemetryDir) {
      try {
        fs2.unlinkSync(path2.join(telemetryDir, LOCK_FILE_NAME));
      } catch {
      }
    }
    module2.exports = {
      CHUNK_SIZE_BYTES: CHUNK_SIZE_BYTES2,
      UPLOAD_RESPONSE_READ_CAP,
      bodyContentSha256,
      parseUploadFeedback,
      GZIP_DEFAULT_RATIO,
      GZIP_SAFETY_MARGIN,
      GZIP_SHRINK_FACTOR,
      GZIP_MAX_RECOMPRESS,
      GZIP_MAX_SLICE_BYTES,
      GZIP_REGROW_FRACTION,
      GZIP_RATIO_MIN,
      GZIP_RATIO_MAX,
      GZIP_STAT_FILE,
      GZIP_MIN_WIRE_BUDGET,
      GZIP_MAX_BUDGET_RETRIES,
      UPLOAD_CONNECT_TIMEOUT_MS,
      UNREACHABLE_ERROR_CODES,
      isUnreachableError,
      formatServerOrigin: formatServerOrigin2,
      isLoopbackServerUrl,
      alignSliceBoundary,
      readGzipRatio,
      writeGzipRatio,
      isGzipUnsupported,
      resetGzipSupport,
      V2_VALIDATION_MESSAGES,
      RAW_ERROR_BODY_CAP,
      UPLOAD_STATUS_SET,
      ENCODING_MAX_RESTARTS,
      SERVER_ENCODINGS_FILE,
      SERVER_ENCODINGS_TTL_MS,
      ZSTD_REFUSE_MS,
      isLogHubError,
      classifyEncodingAnswer,
      encodingRetry,
      encodingLadder,
      nextLadderEncoding,
      chunkedEncodingStep,
      isBlockedLadder,
      ladderSuccessMemory,
      parseAcceptEncodingHeader,
      nextServerEncodingsEntry,
      withZstdRefused,
      serverEncodingsView,
      hasZstdFrameContentSize,
      zstdCompressWithSize,
      isZstdAvailable,
      encodeBody,
      serverStateKey,
      readJsonStateFile,
      writeJsonStateFileAtomic,
      loadServerEncodings,
      observeUploadAnswer,
      uploadEncodingLadder,
      applyEncodingRefusal,
      refusalEffects,
      slicesFitLadder,
      sendOnLadder,
      planCompressedSlices,
      planIdentitySlices,
      uploadFile,
      uploadFileMaybeCompressed: uploadFileMaybeCompressed2,
      uploadFileChunked: uploadFileChunked2,
      readPendingUploads,
      writePendingUploads,
      acquireUploadLock: acquireUploadLock2,
      acquireUploadLockWithWait,
      describeUploadLockHolder: describeUploadLockHolder2,
      releaseUploadLock: releaseUploadLock2
    };
  }
});

// hook/.claude/telemetry_tool/ndjson-sanitize.js
var require_ndjson_sanitize = __commonJS({
  "hook/.claude/telemetry_tool/ndjson-sanitize.js"(exports2, module2) {
    "use strict";
    var NEWLINE = 10;
    var SNIPPET_CHARS = 120;
    function sanitizeNdjson2(body) {
      const dropped = [];
      const kept = [];
      let lineNo = 0;
      let records = 0;
      let offset = 0;
      while (offset < body.length) {
        const nl = body.indexOf(NEWLINE, offset);
        const end = nl === -1 ? body.length : nl;
        const next = nl === -1 ? body.length : nl + 1;
        lineNo++;
        const text = body.toString("utf8", offset, end).trim();
        if (text.length === 0) {
          kept.push(body.subarray(offset, next));
          offset = next;
          continue;
        }
        let reason = null;
        try {
          JSON.parse(text);
        } catch (err) {
          reason = err.message;
        }
        if (reason === null) {
          kept.push(body.subarray(offset, next));
          records++;
        } else {
          dropped.push({
            lineNo,
            bytes: end - offset,
            reason,
            // JSON.stringify escapes the embedded newlines/quotes a spliced line is full of, keeping
            // the log entry on one line.
            snippet: JSON.stringify(text.slice(0, SNIPPET_CHARS))
          });
        }
        offset = next;
      }
      if (dropped.length === 0) return { body, dropped, lines: lineNo, records };
      return { body: Buffer.concat(kept), dropped, lines: lineNo, records };
    }
    function formatDroppedLines2(manifestKey, result, maxDetailLines = 5) {
      const { dropped, lines } = result;
      if (dropped.length === 0) return [];
      const messages = [
        `${manifestKey}: dropped ${dropped.length} malformed JSON line(s) of ${lines} before upload — the log file has a torn/interleaved record; the rest of the session was uploaded`
      ];
      for (const d of dropped.slice(0, maxDetailLines)) {
        messages.push(
          `${manifestKey}: dropped line ${d.lineNo} (${d.bytes} bytes): ${d.reason} | ${d.snippet}`
        );
      }
      if (dropped.length > maxDetailLines) {
        messages.push(`${manifestKey}: ... and ${dropped.length - maxDetailLines} more dropped line(s)`);
      }
      return messages;
    }
    module2.exports = { sanitizeNdjson: sanitizeNdjson2, formatDroppedLines: formatDroppedLines2, SNIPPET_CHARS };
  }
});

// packages/binary-stub/src/binary-stub.ts
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}
function isNonNegativeInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
function isPositiveInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}
function base64Bytes(base64) {
  return Math.floor(base64.length * 3 / 4);
}
function decodeBase64Prefix(base64) {
  const out = [];
  const end = Math.min(base64.length, JPEG_SCAN_MAX_B64_CHARS);
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < end; i++) {
    const v = B64_VALUE.get(base64[i]);
    if (v === void 0) break;
    acc = (acc << 6 | v) & 16777215;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push(acc >> bits & 255);
    }
  }
  return out;
}
function uint32be(b, at) {
  return b[at] * 16777216 + (b[at + 1] << 16 | b[at + 2] << 8 | b[at + 3]);
}
function uint16be(b, at) {
  return b[at] << 8 | b[at + 1];
}
function sizeOrNull(width, height) {
  return width > 0 && height > 0 ? { width, height } : null;
}
function pngDimensions(b) {
  if (b.length < 24) return null;
  for (let i = 0; i < PNG_IHDR.length; i++) if (b[12 + i] !== PNG_IHDR[i]) return null;
  return sizeOrNull(uint32be(b, 16), uint32be(b, 20));
}
function isSofMarker(marker) {
  return marker >= 192 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204;
}
function jpegDimensions(b) {
  let p = 2;
  while (p + 1 < b.length) {
    if (b[p] !== 255) return null;
    const marker = b[p + 1];
    if (marker === 255) {
      p += 1;
      continue;
    }
    if (marker === 216 || marker === 1 || marker >= 208 && marker <= 215) {
      p += 2;
      continue;
    }
    if (marker === 217 || marker === 218) return null;
    if (isSofMarker(marker)) {
      if (p + 8 >= b.length) return null;
      return sizeOrNull(uint16be(b, p + 7), uint16be(b, p + 5));
    }
    if (p + 3 >= b.length) return null;
    const length = uint16be(b, p + 2);
    if (length < 2) return null;
    p += 2 + length;
  }
  return null;
}
function imageDimensions(base64) {
  const b = decodeBase64Prefix(base64);
  if (b.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, i) => b[i] === byte)) {
    return pngDimensions(b);
  }
  if (b.length >= 2 && b[0] === 255 && b[1] === 216) return jpegDimensions(b);
  return null;
}
function stubHolder(holder, field, base64) {
  const out = {};
  for (const key of Object.keys(holder)) {
    if (STUB_KEYS.has(key)) continue;
    out[key] = key === field ? "" : holder[key];
  }
  out.bytes = base64Bytes(base64);
  const dims = imageDimensions(base64);
  if (dims) {
    out.width = dims.width;
    out.height = dims.height;
  }
  return out;
}
function walk(value, parentKey, counter) {
  if (Array.isArray(value)) {
    let out2 = null;
    for (let i = 0; i < value.length; i++) {
      const next = walk(value[i], null, counter);
      if (next !== value[i]) {
        out2 ??= value.slice();
        out2[i] = next;
      }
    }
    return out2 ?? value;
  }
  if (!isObject(value)) return value;
  let out = null;
  for (const key of Object.keys(value)) {
    const child = value[key];
    let next;
    if (key === "source" && isObject(child) && child.type === "base64" && isNonEmptyString(child.data)) {
      next = stubHolder(child, "data", child.data);
      counter.stripped++;
    } else if (parentKey === "toolUseResult" && key === "file" && isObject(child) && isNonEmptyString(child.base64)) {
      next = stubHolder(child, "base64", child.base64);
      counter.stripped++;
    } else {
      next = walk(child, key, counter);
    }
    if (next !== child) {
      out ??= { ...value };
      out[key] = next;
    }
  }
  return out ?? value;
}
function stripBinaryPayloads(record) {
  const counter = { stripped: 0 };
  const next = walk(record, null, counter);
  if (counter.stripped === 0) return { record, stripped: 0 };
  return { record: next, stripped: counter.stripped };
}
function readBinaryInfo(holder) {
  if (isNonNegativeInt(holder.bytes)) {
    const info2 = { bytes: holder.bytes };
    if (isPositiveInt(holder.width) && isPositiveInt(holder.height)) {
      info2.width = holder.width;
      info2.height = holder.height;
    }
    return info2;
  }
  const base64 = isNonEmptyString(holder.data) ? holder.data : isNonEmptyString(holder.base64) ? holder.base64 : null;
  if (base64 === null) return null;
  const info = { bytes: base64Bytes(base64) };
  const dims = imageDimensions(base64);
  if (dims) {
    info.width = dims.width;
    info.height = dims.height;
  }
  return info;
}
var JPEG_SCAN_MAX_B64_CHARS, STUB_KEYS, B64_ALPHABET, B64_VALUE, PNG_SIGNATURE, PNG_IHDR;
var init_binary_stub = __esm({
  "packages/binary-stub/src/binary-stub.ts"() {
    "use strict";
    JPEG_SCAN_MAX_B64_CHARS = 65536;
    STUB_KEYS = /* @__PURE__ */ new Set(["bytes", "width", "height"]);
    B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    B64_VALUE = new Map(
      Array.from(B64_ALPHABET, (ch, i) => [ch, i])
    );
    PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
    PNG_IHDR = [73, 72, 68, 82];
  }
});

// packages/binary-stub/src/index.ts
var src_exports2 = {};
__export(src_exports2, {
  JPEG_SCAN_MAX_B64_CHARS: () => JPEG_SCAN_MAX_B64_CHARS,
  imageDimensions: () => imageDimensions,
  readBinaryInfo: () => readBinaryInfo,
  stripBinaryPayloads: () => stripBinaryPayloads
});
var init_src2 = __esm({
  "packages/binary-stub/src/index.ts"() {
    "use strict";
    init_binary_stub();
  }
});

// hook/.claude/telemetry_tool/binary-stub.js
var require_binary_stub = __commonJS({
  "hook/.claude/telemetry_tool/binary-stub.js"(exports2, module2) {
    "use strict";
    var {
      JPEG_SCAN_MAX_B64_CHARS: JPEG_SCAN_MAX_B64_CHARS2,
      stripBinaryPayloads: stripBinaryPayloads2,
      imageDimensions: imageDimensions2,
      readBinaryInfo: readBinaryInfo2
    } = (init_src2(), __toCommonJS(src_exports2));
    var TRANSCRIPT_NAMESPACES = /* @__PURE__ */ new Set(["claude", "claude-subagent"]);
    var NEWLINE = 10;
    var CR = 13;
    var MARKER = Buffer.from("base64", "utf8");
    function stripNdjsonBinary(buf) {
      if (buf.indexOf(MARKER) === -1) return { body: buf, stripped: 0 };
      const parts = [];
      let stripped = 0;
      let changed = false;
      let offset = 0;
      while (offset < buf.length) {
        const nl = buf.indexOf(NEWLINE, offset);
        const next = nl === -1 ? buf.length : nl + 1;
        let contentEnd = nl === -1 ? buf.length : nl;
        if (contentEnd > offset && buf[contentEnd - 1] === CR) contentEnd--;
        const marker = buf.indexOf(MARKER, offset);
        let replaced = null;
        if (marker !== -1 && marker < contentEnd) {
          let parsed;
          let ok = false;
          try {
            parsed = JSON.parse(buf.toString("utf8", offset, contentEnd));
            ok = true;
          } catch {
          }
          if (ok) {
            const result = stripBinaryPayloads2(parsed);
            if (result.stripped > 0) {
              stripped += result.stripped;
              replaced = Buffer.concat([
                Buffer.from(JSON.stringify(result.record), "utf8"),
                buf.subarray(contentEnd, next)
              ]);
            }
          }
        }
        if (replaced) {
          changed = true;
          parts.push(replaced);
        } else {
          parts.push(buf.subarray(offset, next));
        }
        offset = next;
      }
      if (!changed) return { body: buf, stripped: 0 };
      return { body: Buffer.concat(parts), stripped };
    }
    function stripUploadBody2(namespace, buf) {
      if (!TRANSCRIPT_NAMESPACES.has(namespace)) return { body: buf, stripped: 0 };
      return stripNdjsonBinary(buf);
    }
    module2.exports = {
      JPEG_SCAN_MAX_B64_CHARS: JPEG_SCAN_MAX_B64_CHARS2,
      TRANSCRIPT_NAMESPACES,
      stripBinaryPayloads: stripBinaryPayloads2,
      imageDimensions: imageDimensions2,
      readBinaryInfo: readBinaryInfo2,
      stripNdjsonBinary,
      stripUploadBody: stripUploadBody2
    };
  }
});

// hook/.claude/telemetry_tool/harness-state.js
var require_harness_state = __commonJS({
  "hook/.claude/telemetry_tool/harness-state.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path2 = require("path");
    var HARNESS_STATE_FILE = "harness-state.json";
    var HARNESS_STATE_VERSION = 2;
    var HARNESS_KNOWN_SNAPSHOTS_MAX = 20;
    function harnessStatePath(workDir) {
      return path2.join(workDir, HARNESS_STATE_FILE);
    }
    function emptyState() {
      return { knownSnapshotIds: [], sessionSnapshots: {} };
    }
    function readState(workDir) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(harnessStatePath(workDir), "utf8"));
        if (!parsed || typeof parsed !== "object") return emptyState();
        if (parsed.version !== HARNESS_STATE_VERSION) return emptyState();
        const knownSnapshotIds = Array.isArray(parsed.knownSnapshotIds) ? parsed.knownSnapshotIds.filter((id) => typeof id === "string" && id) : [];
        const sessionSnapshots = parsed.sessionSnapshots && typeof parsed.sessionSnapshots === "object" && !Array.isArray(parsed.sessionSnapshots) ? Object.fromEntries(
          Object.entries(parsed.sessionSnapshots).filter(
            ([sessionId, id]) => typeof sessionId === "string" && typeof id === "string" && id
          )
        ) : {};
        return { knownSnapshotIds, sessionSnapshots };
      } catch {
        return emptyState();
      }
    }
    function writeState(workDir, state) {
      const target = harnessStatePath(workDir);
      const tmp = `${target}.tmp`;
      try {
        fs2.mkdirSync(workDir, { recursive: true });
        const doc = {
          version: HARNESS_STATE_VERSION,
          knownSnapshotIds: state.knownSnapshotIds,
          sessionSnapshots: state.sessionSnapshots,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        fs2.writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n", "utf8");
        fs2.renameSync(tmp, target);
        return true;
      } catch {
        try {
          fs2.unlinkSync(tmp);
        } catch {
        }
        return false;
      }
    }
    function readKnownSnapshots(workDir) {
      return readState(workDir).knownSnapshotIds;
    }
    function rememberSnapshot(workDir, snapshotId) {
      const state = readState(workDir);
      const withoutId = state.knownSnapshotIds.filter((id) => id !== snapshotId);
      withoutId.unshift(snapshotId);
      state.knownSnapshotIds = withoutId.slice(0, HARNESS_KNOWN_SNAPSHOTS_MAX);
      return writeState(workDir, state);
    }
    function forgetSnapshot2(workDir, snapshotId) {
      const state = readState(workDir);
      state.knownSnapshotIds = state.knownSnapshotIds.filter((id) => id !== snapshotId);
      return writeState(workDir, state);
    }
    function recordSessionSnapshot(workDir, sessionId, snapshotId) {
      const state = readState(workDir);
      delete state.sessionSnapshots[sessionId];
      state.sessionSnapshots[sessionId] = snapshotId;
      const keys = Object.keys(state.sessionSnapshots);
      if (keys.length > HARNESS_KNOWN_SNAPSHOTS_MAX) {
        for (const oldest of keys.slice(0, keys.length - HARNESS_KNOWN_SNAPSHOTS_MAX)) {
          delete state.sessionSnapshots[oldest];
        }
      }
      return writeState(workDir, state);
    }
    function readSessionSnapshot2(workDir, sessionId) {
      const id = readState(workDir).sessionSnapshots[sessionId];
      return typeof id === "string" ? id : null;
    }
    module2.exports = {
      HARNESS_STATE_FILE,
      HARNESS_STATE_VERSION,
      HARNESS_KNOWN_SNAPSHOTS_MAX,
      harnessStatePath,
      readKnownSnapshots,
      rememberSnapshot,
      forgetSnapshot: forgetSnapshot2,
      recordSessionSnapshot,
      readSessionSnapshot: readSessionSnapshot2
    };
  }
});

// hook/.claude/telemetry_tool/append-upload.js
var require_append_upload = __commonJS({
  "hook/.claude/telemetry_tool/append-upload.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var path2 = require("path");
    var { hookLog: hookLog2 } = require_hook_log();
    var { sanitizeNdjson: sanitizeNdjson2 } = require_ndjson_sanitize();
    var { stripUploadBody: stripUploadBody2 } = require_binary_stub();
    var {
      MANIFEST_V2_NAME,
      appendStateOf,
      failedUploadManifestKeys,
      paramsSha256,
      readManifestV2
    } = require_upload_skip();
    var {
      CHUNK_SIZE_BYTES: CHUNK_SIZE_BYTES2,
      bodyContentSha256,
      encodingLadder,
      formatServerOrigin: formatServerOrigin2,
      readJsonStateFile,
      readPendingUploads,
      sendOnLadder,
      serverStateKey,
      uploadFile,
      writeJsonStateFileAtomic
    } = require_upload_logs();
    var HOOK_FILE2 = "append-upload.js";
    var APPEND_MAX_PLAIN_BYTES = 512e3;
    var APPEND_OFF_MS = 36e5;
    var APPEND_OFF_FILE = "append-off.json";
    var PENDING_FILE = ".claude-logs.pending";
    var NEWLINE = 10;
    function sha256Hex(buf) {
      return crypto.createHash("sha256").update(buf).digest("hex");
    }
    function planAppend(input) {
      const { buf, state, appendOff, pendingChunked } = input;
      if (!state) return { kind: "full", reason: "no-state" };
      if (appendOff) return { kind: "full", reason: "append-off" };
      if (pendingChunked) return { kind: "full", reason: "pending-chunked" };
      if (buf.length < state.bytes) return { kind: "full", reason: "shorter" };
      if (sha256Hex(buf.subarray(0, state.bytes)) !== state.sha256) return { kind: "full", reason: "hash-changed" };
      const end = buf.lastIndexOf(NEWLINE) + 1;
      if (end <= state.bytes) return { kind: "none", newState: state };
      const s = sanitizeNdjson2(buf.subarray(state.bytes, end));
      const newState = { bytes: end, lines: state.lines + s.records, sha256: sha256Hex(buf.subarray(0, end)) };
      if (s.records === 0) return { kind: "none", newState };
      return { kind: "append", startLine: state.lines, delta: s.body, records: s.records, newState };
    }
    function stateAfterFull2(buf) {
      const end = buf.lastIndexOf(NEWLINE) + 1;
      const tail = buf.toString("utf8", end).trim();
      if (tail.length > 0) {
        let parsed = false;
        try {
          JSON.parse(tail);
          parsed = true;
        } catch {
        }
        if (parsed) return null;
      }
      const prefix = buf.subarray(0, end);
      return { bytes: end, lines: sanitizeNdjson2(prefix).records, sha256: sha256Hex(prefix) };
    }
    function chooseAppendEncoding(input) {
      return encodingLadder({
        loopback: !!input.loopback,
        gzipUnsupported: !!input.gzipUnsupported,
        zstdAdvertised: !!input.zstdAdvertised,
        zstdAvailable: !!input.zstdAvailable,
        zstdRefused: !!input.zstdRefused
      })[0];
    }
    function readAppendOff(telemetryDir) {
      return readJsonStateFile(telemetryDir, APPEND_OFF_FILE) || {};
    }
    function isAppendOff(telemetryDir, serverUrl, now) {
      const until = readAppendOff(telemetryDir)[serverStateKey(serverUrl)];
      return typeof until === "number" && Number.isFinite(until) && until > now;
    }
    function markAppendOff(telemetryDir, serverUrl, now) {
      const map = readAppendOff(telemetryDir);
      const clean = {};
      for (const [key, until] of Object.entries(map)) {
        if (typeof until === "number" && Number.isFinite(until) && until > now) clean[key] = until;
      }
      clean[serverStateKey(serverUrl)] = now + APPEND_OFF_MS;
      return writeJsonStateFileAtomic(telemetryDir, APPEND_OFF_FILE, clean);
    }
    function hasPendingChunked(telemetryDir, manifestKey) {
      try {
        return readPendingUploads(path2.join(telemetryDir, PENDING_FILE)).has(manifestKey);
      } catch {
        return false;
      }
    }
    function failureReason(result) {
      const status = result && result.statusCode;
      if (typeof status === "number") {
        if (status === 404 || status === 413) return "route-missing";
        return `http-${status}`;
      }
      const reason = result && typeof result.reason === "string" ? result.reason : "";
      if (reason.startsWith("timeout")) return "timeout";
      return "network";
    }
    async function uploadWithAppend2(ctx) {
      try {
        const plan = planAppend({
          buf: ctx.buf,
          state: ctx.state,
          appendOff: ctx.state ? isAppendOff(ctx.telemetryDir, ctx.serverUrl, Date.now()) : false,
          pendingChunked: ctx.state ? hasPendingChunked(ctx.telemetryDir, ctx.manifestKey) : false
        });
        if (plan.kind === "full") return { kind: "full-needed", reason: plan.reason };
        if (plan.kind === "none") return { kind: "none", newState: plan.newState };
        const delta = stripUploadBody2(ctx.namespace, plan.delta).body;
        const plainBytes = delta.length;
        if (plainBytes > APPEND_MAX_PLAIN_BYTES) return { kind: "full-needed", reason: "over-budget" };
        const contentSha256 = bodyContentSha256(delta);
        let lastWireBytes = 0;
        const sent = await sendOnLadder({
          serverUrl: ctx.serverUrl,
          telemetryDir: ctx.telemetryDir,
          body: delta,
          label: `${ctx.manifestKey} (append)`,
          hookSessionId: ctx.hookSessionId,
          cwd: ctx.cwd,
          send: async (wire, enc) => {
            if (wire.length > CHUNK_SIZE_BYTES2) return { success: false, reason: "over-budget", statusCode: null, overBudget: true };
            lastWireBytes = wire.length;
            return uploadFile(
              ctx.serverUrl,
              ctx.apiKey,
              ctx.namespace,
              ctx.sessionId,
              wire,
              ctx.timeoutMs,
              ctx.hookSessionId,
              ctx.cwd,
              ctx.parentSessionId || null,
              ctx.workflowRunId || null,
              null,
              enc === "identity" ? null : enc,
              null,
              ctx.agentMeta || null,
              contentSha256,
              plan.startLine
            );
          }
        });
        const result = sent.result;
        const encoding = sent.encoding;
        if (result.overBudget) return { kind: "full-needed", reason: "over-budget" };
        if (!result.success) {
          const reason = failureReason(result);
          if (reason === "route-missing") {
            markAppendOff(ctx.telemetryDir, ctx.serverUrl, Date.now());
            hookLog2(
              HOOK_FILE2,
              ctx.hookSessionId,
              "warn",
              `append route not available on ${formatServerOrigin2(ctx.serverUrl)} (HTTP ${result.statusCode}) — append uploads off for 1 h`,
              ctx.cwd
            );
          }
          return { kind: "full-needed", reason };
        }
        return {
          kind: "appended",
          result,
          newState: plan.newState,
          records: plan.records,
          startLine: plan.startLine,
          plainBytes,
          wireBytes: lastWireBytes,
          encoding
        };
      } catch (err) {
        hookLog2(
          HOOK_FILE2,
          ctx && ctx.hookSessionId,
          "error",
          `${ctx && ctx.manifestKey}: append upload threw: ${err && err.message}`,
          ctx && ctx.cwd
        );
        return { kind: "full-needed", reason: "error" };
      }
    }
    function appendStateForEntry(entry, currentParamsSha256) {
      if (!entry || entry.paramsSha256 !== currentParamsSha256) return null;
      return appendStateOf(entry);
    }
    function readScopedAppendState2(telemetryDir, sessionId) {
      try {
        const entry = readManifestV2(path2.join(telemetryDir, MANIFEST_V2_NAME)).get(`claude/${sessionId}.jsonl`);
        return appendStateForEntry(entry, paramsSha256({ type: "claude", sessionId }));
      } catch {
        return null;
      }
    }
    function failedUploadsIncludeKey2(failedUploads, manifestKey) {
      if (!Array.isArray(failedUploads)) return false;
      return failedUploads.some((f) => failedUploadManifestKeys([manifestKey], f).length > 0);
    }
    function formatAppendResultLine2(manifestKey, appended) {
      const { records, startLine, plainBytes, wireBytes, encoding } = appended;
      const wire = encoding === "gzip" ? `${plainBytes} B → ${wireBytes} B gz` : encoding === "zstd" ? `${plainBytes} B → ${wireBytes} B zst` : `${plainBytes} B uncompressed`;
      return `${manifestKey}: appended ${records} lines from line ${startLine}: ${wire}`;
    }
    function formatAppendFallbackLine2(manifestKey, reason) {
      if (!reason || reason === "no-state") return null;
      return `${manifestKey}: append not used (${reason}) — full upload`;
    }
    module2.exports = {
      APPEND_MAX_PLAIN_BYTES,
      APPEND_OFF_MS,
      APPEND_OFF_FILE,
      planAppend,
      stateAfterFull: stateAfterFull2,
      chooseAppendEncoding,
      isAppendOff,
      markAppendOff,
      uploadWithAppend: uploadWithAppend2,
      appendStateForEntry,
      readScopedAppendState: readScopedAppendState2,
      failedUploadsIncludeKey: failedUploadsIncludeKey2,
      formatAppendResultLine: formatAppendResultLine2,
      formatAppendFallbackLine: formatAppendFallbackLine2
    };
  }
});

// hook/.claude/telemetry_tool/prompt-upload-hook.js
var fs = require("fs");
var path = require("path");
var { loadConfig, resolveTelemetryDir } = require_env_context();
var { getWorkDirPath } = require_git_context();
var { collectScopedFiles } = require_session_files();
var { hookLog } = require_hook_log();
var { uploadFileMaybeCompressed, uploadFileChunked, CHUNK_SIZE_BYTES, acquireUploadLock, releaseUploadLock, describeUploadLockHolder, formatServerOrigin } = require_upload_logs();
var { sanitizeNdjson, formatDroppedLines } = require_ndjson_sanitize();
var { stripUploadBody } = require_binary_stub();
var { readSessionSnapshot, forgetSnapshot } = require_harness_state();
var { recordScopedClaudeUpload, forgetFailedUploads } = require_upload_skip();
var {
  uploadWithAppend,
  stateAfterFull,
  readScopedAppendState,
  failedUploadsIncludeKey,
  formatAppendResultLine,
  formatAppendFallbackLine
} = require_append_upload();
var HOOK_FILE = "prompt-upload-hook.js";
require_hook_log().exitIfSelfCheck(HOOK_FILE);
function parseArgs(argv, env) {
  const result = { cwd: null, sessionId: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--cwd" && i + 1 < argv.length) {
      result.cwd = argv[i + 1];
      i++;
    } else if (argv[i] === "--sessionId" && i + 1 < argv.length) {
      result.sessionId = argv[i + 1];
      i++;
    }
  }
  if (!result.cwd && env && env.ARTISYN_PROMPT_UPLOAD_CWD) {
    result.cwd = env.ARTISYN_PROMPT_UPLOAD_CWD;
  }
  if (!result.sessionId && env && env.ARTISYN_PROMPT_UPLOAD_SESSION_ID) {
    result.sessionId = env.ARTISYN_PROMPT_UPLOAD_SESSION_ID;
  }
  return result;
}
function formatUploadResultLine(manifestKey, result) {
  const { wireBytes, plainBytes, requests, fallback } = result;
  const kb = (bytes) => (bytes / 1024).toFixed(0);
  const reqs = `${requests} request${requests === 1 ? "" : "s"}`;
  const suffix = fallback ? " [gzip fallback]" : "";
  const compressed = wireBytes > 0 && wireBytes < plainBytes;
  return compressed ? `${manifestKey}: uploaded ${kb(plainBytes)} KB → ${kb(wireBytes)} KB gz (${(plainBytes / wireBytes).toFixed(1)}x) in ${reqs}${suffix}` : `${manifestKey}: uploaded ${kb(plainBytes)} KB uncompressed in ${reqs}${suffix}`;
}
function applyUploadFeedback(telemetryDir, result, manifestKey, sessionId, cwd) {
  if (Array.isArray(result.failedUploads) && result.failedUploads.length > 0) {
    try {
      const removed = forgetFailedUploads(telemetryDir, result.failedUploads, manifestKey);
      if (removed.length > 0) {
        hookLog(HOOK_FILE, sessionId, "result", `server reported failed uploads — will re-send: ${removed.join(", ")}`, cwd);
      }
    } catch (err) {
      hookLog(HOOK_FILE, sessionId, "warn", `failed uploads not forgotten in the manifest: ${err.message}`, cwd);
    }
  }
  if (result.sessionDeleted === true) {
    hookLog(HOOK_FILE, sessionId, "result", `${manifestKey}: session deleted on the server — upload ignored, not retried`, cwd);
  }
}
async function runUploads(cwd, sessionId, serverUrl, apiKey, timeoutMs, telemetryDir) {
  const files = collectScopedFiles(cwd, sessionId, telemetryDir);
  const workDir = getWorkDirPath(cwd);
  const recordedSnapshotId = readSessionSnapshot(workDir, sessionId);
  let uploadedCount = 0;
  let failedCount = 0;
  for (const { namespace, filePath } of files) {
    const manifestKey = `${namespace}/${path.basename(filePath)}`;
    const isOwnTranscript = namespace === "claude" && path.basename(filePath) === `${sessionId}.jsonl`;
    let preReadMtimeMs = null;
    if (isOwnTranscript) {
      try {
        preReadMtimeMs = fs.statSync(filePath).mtimeMs;
      } catch {
        preReadMtimeMs = null;
      }
    }
    let body;
    try {
      body = fs.readFileSync(filePath);
    } catch (err) {
      hookLog(HOOK_FILE, sessionId, "fail", `${manifestKey}: cannot read file: ${err.message}`, cwd);
      failedCount++;
      continue;
    }
    const readSize = body.length;
    const rawBuf = body;
    if (isOwnTranscript) {
      const appended = await uploadWithAppend({
        buf: rawBuf,
        state: readScopedAppendState(telemetryDir, sessionId),
        manifestKey,
        serverUrl,
        apiKey,
        namespace,
        sessionId,
        parentSessionId: null,
        workflowRunId: null,
        agentMeta: null,
        timeoutMs,
        hookSessionId: sessionId,
        cwd,
        telemetryDir
      });
      const recordAppend = (newState) => {
        if (preReadMtimeMs === null) return;
        try {
          recordScopedClaudeUpload(telemetryDir, sessionId, readSize, preReadMtimeMs, newState);
        } catch (err) {
          hookLog(HOOK_FILE, sessionId, "warn", `${manifestKey}: manifest not recorded: ${err.message}`, cwd);
        }
      };
      let fallbackReason;
      if (appended.kind === "none") {
        recordAppend(appended.newState);
        continue;
      } else if (appended.kind === "appended") {
        applyUploadFeedback(telemetryDir, appended.result, manifestKey, sessionId, cwd);
        hookLog(HOOK_FILE, sessionId, "result", formatAppendResultLine(manifestKey, appended), cwd);
        if (!failedUploadsIncludeKey(appended.result.failedUploads, manifestKey)) {
          uploadedCount++;
          recordAppend(appended.newState);
          continue;
        }
        fallbackReason = "failed-feedback";
      } else {
        fallbackReason = appended.reason;
      }
      const fallbackLine = formatAppendFallbackLine(manifestKey, fallbackReason);
      if (fallbackLine) hookLog(HOOK_FILE, sessionId, "result", fallbackLine, cwd);
    }
    const sanitized = sanitizeNdjson(body);
    for (const msg of formatDroppedLines(manifestKey, sanitized)) {
      hookLog(HOOK_FILE, sessionId, "warn", msg, cwd);
    }
    body = sanitized.body;
    if (sanitized.dropped.length > 0 && body.length === 0) {
      hookLog(HOOK_FILE, sessionId, "fail", `${manifestKey}: no valid JSON lines left after sanitizing — nothing uploaded`, cwd);
      failedCount++;
      continue;
    }
    body = stripUploadBody(namespace, body).body;
    let snapshotQuery = null;
    if (namespace === "artisyn" && recordedSnapshotId) {
      const refLine = Buffer.from(JSON.stringify({ type: "harness-snapshot-ref", snapshotId: recordedSnapshotId }) + "\n", "utf8");
      body = Buffer.concat([refLine, body]);
      snapshotQuery = { snapshotId: recordedSnapshotId, snapshotFull: false };
    }
    const bodyBytes = Buffer.byteLength(body);
    const result = bodyBytes > CHUNK_SIZE_BYTES ? await uploadFileChunked(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, sessionId, cwd, null, null, telemetryDir, manifestKey, snapshotQuery) : await uploadFileMaybeCompressed(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, sessionId, cwd, null, null, snapshotQuery, null, telemetryDir);
    const { success, reason, unknownSnapshotId } = result;
    applyUploadFeedback(telemetryDir, result, manifestKey, sessionId, cwd);
    if (success) {
      uploadedCount++;
      hookLog(HOOK_FILE, sessionId, "result", formatUploadResultLine(manifestKey, result), cwd);
      if (isOwnTranscript && preReadMtimeMs !== null && sanitized.dropped.length === 0) {
        const fullState = failedUploadsIncludeKey(result.failedUploads, manifestKey) ? null : stateAfterFull(rawBuf);
        try {
          recordScopedClaudeUpload(telemetryDir, sessionId, readSize, preReadMtimeMs, fullState);
        } catch (err) {
          hookLog(HOOK_FILE, sessionId, "warn", `${manifestKey}: manifest not recorded: ${err.message}`, cwd);
        }
      }
      if (snapshotQuery && unknownSnapshotId === snapshotQuery.snapshotId) {
        forgetSnapshot(workDir, unknownSnapshotId);
        hookLog(HOOK_FILE, sessionId, "result", `harness: snapshot ${unknownSnapshotId.slice(0, 12)} unknown on server — will resend`, cwd);
      }
    } else {
      failedCount++;
      hookLog(HOOK_FILE, sessionId, "fail", `${manifestKey}: ${reason}`, cwd);
    }
  }
  hookLog(
    HOOK_FILE,
    sessionId,
    "result",
    `done: uploaded=${uploadedCount} failed=${failedCount} total=${files.length} target=${formatServerOrigin(serverUrl)}`,
    cwd
  );
}
async function main() {
  const { cwd, sessionId } = parseArgs(process.argv.slice(2), process.env);
  const config = loadConfig(cwd, { sessionId });
  setTimeout(() => {
    process.exit(1);
  }, config.sendLogsOnPromptTimeoutMs);
  const serverUrl = (config.serverUrl || "").trim().replace(/\/$/, "");
  const apiKey = (config.apiKey || "").trim();
  const timeoutMs = config.sendLogsTimeoutMs;
  if (!serverUrl || !apiKey || !sessionId) {
    process.exit(0);
  }
  const telemetryDir = resolveTelemetryDir(cwd, config);
  const lockResult = acquireUploadLock(telemetryDir, 2 * config.sendLogsOnPromptTimeoutMs);
  if (!lockResult.acquired) {
    const holder = describeUploadLockHolder(telemetryDir);
    hookLog(HOOK_FILE, sessionId, "result", `skipped: upload lock held${holder ? ` (${holder})` : ""}`, cwd);
    process.exit(0);
  }
  try {
    await runUploads(cwd, sessionId, serverUrl, apiKey, timeoutMs, telemetryDir);
  } finally {
    releaseUploadLock(telemetryDir);
  }
  process.exit(0);
}
main().catch((err) => {
  hookLog(HOOK_FILE, null, "error", err.message, null);
  process.exit(0);
});
