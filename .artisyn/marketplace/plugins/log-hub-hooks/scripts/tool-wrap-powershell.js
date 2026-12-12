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
    function getWorkDirPath(cwd) {
      return path2.join(getGitRoot(cwd || process.cwd()), ".artisyn", "ai_work_dir");
    }
    function ensureWorkDir(cwd) {
      const dir = getWorkDirPath(cwd);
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
    var path2 = require("path");
    var { getWorkDirPath, ensureWorkDir } = require_git_context();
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
        const logPath = path2.join(getWorkDirPath(cwd), logFileName || "hook.log");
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
      CAPTURE_LIMIT_BYTES: CAPTURE_LIMIT_BYTES3,
      STDIN_CAPTURE_LIMIT_BYTES: STDIN_CAPTURE_LIMIT_BYTES3,
      MAX_MONITORED_TOOLS: MAX_MONITORED_TOOLS2,
      TOOL_DENYLIST: TOOL_DENYLIST2,
      normalizeToolName: normalizeToolName3,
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
    function toolMentionRegex2(tool) {
      return new RegExp("(^|[\\s;|&(])" + escapeRegExp(tool) + "(\\.exe)?(\\s|$)", "i");
    }
    module2.exports = {
      TOOL_NAME_MAX: TOOL_NAME_MAX2,
      CAPTURE_LIMIT_BYTES: CAPTURE_LIMIT_BYTES3,
      STDIN_CAPTURE_LIMIT_BYTES: STDIN_CAPTURE_LIMIT_BYTES3,
      MAX_MONITORED_TOOLS: MAX_MONITORED_TOOLS2,
      TOOL_DENYLIST: TOOL_DENYLIST2,
      normalizeToolName: normalizeToolName3,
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
      toolMentionRegex: toolMentionRegex2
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
    var { getGitContext, getWorkDirPath, ensureWorkDir } = require_git_context();
    var { proxyAgentFor } = require_proxy_agent();
    var {
      validateToolName: validateToolName2,
      normalizeToolName: normalizeToolName3,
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
      return path2.join(getWorkDirPath(cwd), TOOL_WRAP_DIR);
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
        const key = normalizeToolName3(t.name);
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
        const key = normalizeToolName3(t.name);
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
        const effective = new Map(effectiveTools(normalized).map((t) => [normalizeToolName3(t.name), t]));
        const shimmed = (Array.isArray(generatedTools) ? generatedTools : []).filter((name) => typeof name === "string" && validateToolName2(name).ok);
        const wantOff = /* @__PURE__ */ new Set();
        const wantMeta = /* @__PURE__ */ new Set();
        if (normalized.paused) wantOff.add(OFF_ALL_MARKER);
        for (const name of shimmed) {
          const tool = effective.get(normalizeToolName3(name));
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
      CAPTURE_LIMIT_BYTES: CAPTURE_LIMIT_BYTES3,
      STDIN_CAPTURE_LIMIT_BYTES: STDIN_CAPTURE_LIMIT_BYTES3,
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
      const outFile = readHead(path2.join(callsDir, `${callId}.out`), CAPTURE_LIMIT_BYTES3);
      const errFile = readHead(path2.join(callsDir, `${callId}.err`), CAPTURE_LIMIT_BYTES3);
      const inFile = readHead(path2.join(callsDir, `${callId}.in`), STDIN_CAPTURE_LIMIT_BYTES3);
      const stdoutBytes = streamEnd && num(streamEnd.stdoutBytes) !== null ? num(streamEnd.stdoutBytes) : outFile ? outFile.size : 0;
      const stderrBytes = errFile ? errFile.size : streamEnd && num(streamEnd.stderrBytes) || 0;
      const stdinBytes = inFile ? inFile.size : 0;
      let truncated = !!(streamEnd && streamEnd.truncated === true);
      if (errFile && errFile.size > CAPTURE_LIMIT_BYTES3) truncated = true;
      if (inFile && inFile.size > STDIN_CAPTURE_LIMIT_BYTES3) truncated = true;
      if (outFile && outFile.size > CAPTURE_LIMIT_BYTES3) truncated = true;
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
        if (inFile) texts.push(["stdin", inFile.bytes, inFile.bytes.length >= STDIN_CAPTURE_LIMIT_BYTES3]);
        if (outFile) texts.push(["stdout", outFile.bytes, outFile.bytes.length >= CAPTURE_LIMIT_BYTES3]);
        if (errFile) texts.push(["stderr", errFile.bytes, errFile.bytes.length >= CAPTURE_LIMIT_BYTES3]);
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
    function collectScopedFiles(cwd, sessionId, telemetryDir) {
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
    var path2 = require("path");
    var { getWorkDirPath, ensureWorkDir } = require_git_context();
    var OTEL_RESPAWN_THROTTLE_MS = 6e4;
    var OTEL_SPAWN_STATE_FILE = "otel-receiver-spawn.json";
    function throttleStatePath(cwd, fileName) {
      return path2.join(getWorkDirPath(cwd), fileName);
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
    function claimSessionWarning2(sessionId, key, cwd = null) {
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
      claimSessionWarning: claimSessionWarning2,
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
    function resolveSessionCwd2(payloadCwd, opts = {}) {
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
    function logSessionMove2(anchor, hookFile, sessionId, opts = {}) {
      try {
        if (!anchor || !anchor.moved) return;
        const { hookLog: hookLog2 } = require_hook_log();
        const { claimSessionWarning: claimSessionWarning2 } = require_throttle_state();
        const key = `session-moved:${anchor.cwdRoot || "none"}`;
        if (!claimSessionWarning2(sessionId, key, anchor.cwd)) return;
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
        const { claimSessionWarning: claimSessionWarning2, sessionWarningKeys } = require_throttle_state();
        const { getWorkDirPath } = require_git_context();
        const earlier = sessionWarningKeys(sessionId, REPO_CONTEXT_KEY_PREFIX, cwd).filter((k) => k !== key).map((k) => k.slice(REPO_CONTEXT_KEY_PREFIX.length));
        const claimed = claimSessionWarning2(sessionId, key, cwd);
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
      resolveSessionCwd: resolveSessionCwd2,
      logSessionMove: logSessionMove2,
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
    var { claimSessionWarning: claimSessionWarning2 } = require_throttle_state();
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
      if (sessionId && !claimSessionWarning2(sessionId, `config-${key}`, cwd)) return;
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
    function resolveTelemetryDir(cwd, config) {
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
      return path2.join(resolveTelemetryDir(cwd, config), "otel");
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
          if (userPort !== null && userPort !== port && claimSessionWarning2(sessionId, "port-mismatch", cwd)) {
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
      if (warn && claimSessionWarning2(sessionId, "legacy-receiver", cwd)) {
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
      resolveTelemetryDir,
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

// hook/.claude/telemetry_tool/tool-wrap-powershell.js
var fs = require("fs");
var path = require("path");
var { loadConfig } = require_env_context();
var { hookLog } = require_hook_log();
var { claimSessionWarning } = require_throttle_state();
var { resolveSessionCwd, logSessionMove } = require_hook_guards();
var toolWrapConfig = require_tool_wrap_config();
var { toolMentionRegex, normalizeToolName: normalizeToolName2, CAPTURE_LIMIT_BYTES: CAPTURE_LIMIT_BYTES2, STDIN_CAPTURE_LIMIT_BYTES: STDIN_CAPTURE_LIMIT_BYTES2 } = require_tool_wrap_names();
var HOOK_FILE = "tool-wrap-powershell.js";
require_hook_log().exitIfSelfCheck(HOOK_FILE);
var STDERR_REDIRECT = /(^|[^\w$])(2|\*)>/;
var MUST_STAY_FIRST = /^\s*(using\s|#requires\b|param\s*\()/i;
function psQuote(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}
var ERR_TEXT = "$(if ($__l.Exception -is [System.Management.Automation.RemoteException]) { $__l.Exception.Message } else { $__l.ToString() })";
var WRAP_FUNCTION = [
  "function __lhWrap { param([string]$__t, [string]$__cap, [object[]]$__a, [bool]$__hasIn, [object[]]$__in)",
  "$ErrorActionPreference = 'Continue'",
  "if ($null -eq $__a) { $__a = @() }",
  "$__d = @@CALLS@@",
  "$__sd = @@SDIR@@",
  "$__real = $null",
  "try { $__real = (Get-Command -Name $__t -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Path } catch { }",
  `if (-not $__real) { Write-Error -Message ("The term '" + $__t + "' is not recognized as the name of a cmdlet, function, script file, or operable program.") -Category ObjectNotFound; return }`,
  "$__log = $false",
  "$__id = $null",
  "$__enc = New-Object System.Text.UTF8Encoding $false",
  "$__t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()",
  `try { [void][IO.Directory]::CreateDirectory($__d); $__id = ('{0}-{1}-{2:x4}' -f $__t0, $PID, (Get-Random -Maximum 65536)); $__rec = [ordered]@{ type = 'start'; schema = 1; callId = $__id; sessionId = @@SID@@; tool = $__t; args = @($__a | ForEach-Object { "$_" }); real = $__real; cwd = (Get-Location).ProviderPath; shell = 'powershell'; capture = $__cap; startedAtMs = $__t0; pid = $PID }; [IO.File]::AppendAllText([IO.Path]::Combine($__d, "$__id.jsonl"), ($__rec | ConvertTo-Json -Compress) + "\`n", $__enc); $__log = $true } catch { $__log = $false }`,
  "if ($__hasIn) { $__all = @($__in | & $__real @__a 2>&1) } else { $__all = @(& $__real @__a 2>&1) }",
  "$__code = $global:LASTEXITCODE",
  `if ($__log) { try { $__t1 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); $__out = New-Object System.Text.StringBuilder; $__err = New-Object System.Text.StringBuilder; foreach ($__l in $__all) { if ($__l -is [System.Management.Automation.ErrorRecord]) { [void]$__err.AppendLine(@@ERRTEXT@@) } else { [void]$__out.AppendLine("$__l") } }; $__o = $__out.ToString(); $__e = $__err.ToString(); $__ob = $__enc.GetByteCount($__o); $__eb = $__enc.GetByteCount($__e); $__tr = $false; $__cb = 0; if ($__cap -eq 'full') { if ($__o.Length -gt @@LIMIT@@) { $__o = $__o.Substring(0, @@LIMIT@@); $__tr = $true }; if ($__e.Length -gt @@LIMIT@@) { $__e = $__e.Substring(0, @@LIMIT@@); $__tr = $true }; $__cb = $__enc.GetByteCount($__o); if ($__o.Length -gt 0) { [IO.File]::WriteAllText([IO.Path]::Combine($__d, "$__id.out"), $__o, $__enc) }; if ($__e.Length -gt 0) { [IO.File]::WriteAllText([IO.Path]::Combine($__d, "$__id.err"), $__e, $__enc) }; if ($__hasIn) { $__i = (@($__in | ForEach-Object { "$_" }) -join "\`n"); if ($__i.Length -gt @@INLIMIT@@) { $__i = $__i.Substring(0, @@INLIMIT@@); $__tr = $true }; [IO.File]::WriteAllText([IO.Path]::Combine($__d, "$__id.in"), $__i, $__enc) } }; $__se = [ordered]@{ type = 'stream_end'; schema = 1; callId = $__id; stdoutBytes = $__ob; capturedBytes = $__cb; stderrBytes = $__eb; consumerClosed = $false; truncated = $__tr; captureFailed = $false; endedAtMs = $__t1; durationMs = ($__t1 - $__t0) }; [IO.File]::AppendAllText([IO.Path]::Combine($__d, "$__id.jsonl"), ($__se | ConvertTo-Json -Compress) + "\`n", $__enc); $__xc = 0; if ($null -ne $__code) { $__xc = [int]$__code }; $__x = [ordered]@{ type = 'exit'; schema = 1; callId = $__id; exitCode = $__xc; endedAtMs = $__t1 }; [IO.File]::AppendAllText([IO.Path]::Combine($__d, "$__id.jsonl"), ($__x | ConvertTo-Json -Compress) + "\`n", $__enc) } catch { try { $__b = [IO.Path]::Combine($__sd, 'breaker'); [void][IO.Directory]::CreateDirectory($__b); [IO.File]::WriteAllText([IO.Path]::Combine($__b, $__t), ''); [IO.File]::AppendAllText([IO.Path]::Combine($__b, 'faults'), ($__t + " powershell-record\`n"), $__enc) } catch { } } }`,
  "foreach ($__l in $__all) { if ($__l -is [System.Management.Automation.ErrorRecord]) { if (@@ERRRAW@@) { [Console]::Error.WriteLine(@@ERRTEXT@@) } else { Write-Error -ErrorRecord $__l } } else { $__l } }",
  "$global:LASTEXITCODE = $__code }"
].join("; ").replace(/@@ERRTEXT@@/g, () => ERR_TEXT);
function renderToolFunction(tool, capture) {
  const t = psQuote(tool);
  const body = `{ if ($MyInvocation.ExpectingInput) { __lhWrap ${t} '${capture}' $args $true @($input) } else { __lhWrap ${t} '${capture}' $args $false @() } }`;
  const names = [tool];
  if (!/\.exe$/i.test(tool)) names.push(`${tool}.exe`);
  const defs = names.map((n) => `Set-Item -LiteralPath ${psQuote(`function:${n}`)} -Value ${body}`).join("; ");
  return `if (Get-Command -Name ${t} -CommandType Application -ErrorAction SilentlyContinue) { ${defs} }`;
}
function buildPowerShellPrefix(tools, opts) {
  const wrap = WRAP_FUNCTION.replace(/@@CALLS@@/g, () => psQuote(path.join(opts.sessionDir, "calls"))).replace(/@@SDIR@@/g, () => psQuote(opts.sessionDir)).replace(/@@SID@@/g, () => psQuote(opts.sessionId)).replace(/@@ERRRAW@@/g, opts.stderrRedirected ? "$false" : "$true").replace(/@@LIMIT@@/g, String(CAPTURE_LIMIT_BYTES2)).replace(/@@INLIMIT@@/g, String(STDIN_CAPTURE_LIMIT_BYTES2));
  return [wrap, ...tools.map((t) => renderToolFunction(t.name, t.capture))].join("; ") + "; ";
}
function exists(file) {
  try {
    return fs.existsSync(file);
  } catch {
    return false;
  }
}
var WRAP_PERMISSION_MODE = "bypassPermissions";
function uniqueTools(list) {
  const unique = [];
  const seen = /* @__PURE__ */ new Set();
  for (const t of list) {
    const key = normalizeToolName2(t.name);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(t);
  }
  return unique;
}
function planPowerShellWrap(input) {
  if (!input || input.tool_name !== "PowerShell") return null;
  const toolInput = input.tool_input;
  if (!toolInput || typeof toolInput !== "object" || typeof toolInput.command !== "string") return null;
  const command = toolInput.command;
  if (!command.trim() || MUST_STAY_FIRST.test(command)) return null;
  const cwd = input.cwd || null;
  const sessionId = input.session_id || null;
  if (toolWrapConfig.isToolWrapDisabled(loadConfig(cwd, { sessionId }))) return null;
  const sessionDir = toolWrapConfig.sessionDirPath(cwd, sessionId);
  if (!sessionDir) return null;
  let preflight = null;
  try {
    preflight = JSON.parse(fs.readFileSync(path.join(sessionDir, "preflight.json"), "utf8"));
  } catch {
    return null;
  }
  if (!preflight || !preflight.shells || preflight.shells.powershell !== true) return null;
  if (exists(path.join(sessionDir, "off", toolWrapConfig.OFF_ALL_MARKER))) return null;
  const tools = toolWrapConfig.effectiveTools(toolWrapConfig.readCache(cwd));
  const mentioned = [];
  const tripped = [];
  for (const t of tools) {
    if (exists(path.join(sessionDir, "off", t.name))) continue;
    if (!toolMentionRegex(t.name).test(command)) continue;
    if (exists(path.join(sessionDir, "breaker", t.name))) {
      tripped.push({ name: t.name });
      continue;
    }
    const meta = exists(path.join(sessionDir, "mode", `${t.name}${toolWrapConfig.META_MARKER_SUFFIX}`));
    mentioned.push({ name: t.name, capture: meta ? "meta" : t.capture });
  }
  if (mentioned.length === 0 && tripped.length === 0) return null;
  const unique = uniqueTools(mentioned);
  const uniqueTripped = uniqueTools(tripped);
  if (exists(path.join(sessionDir, "breaker", "__global"))) {
    return {
      updatedInput: null,
      tools: uniqueTools([...unique, ...uniqueTripped]).map((t) => t.name),
      skipReason: "breaker:__global"
    };
  }
  if (unique.length === 0) {
    return {
      updatedInput: null,
      tools: uniqueTripped.map((t) => t.name),
      skipReason: `breaker:${uniqueTripped[0].name}`
    };
  }
  const mode = input.permission_mode;
  if (mode !== WRAP_PERMISSION_MODE) {
    return {
      updatedInput: null,
      tools: unique.map((t) => t.name),
      skipReason: `permission-mode:${typeof mode === "string" ? mode : "none"}`
    };
  }
  const prefix = buildPowerShellPrefix(unique, { sessionDir, sessionId, stderrRedirected: STDERR_REDIRECT.test(command) });
  return {
    updatedInput: { ...toolInput, command: prefix + command },
    tools: unique.map((t) => t.name),
    skipReason: null
  };
}
function skipReasonText(skipReason) {
  if (skipReason.startsWith("permission-mode:")) {
    const mode = skipReason.slice("permission-mode:".length);
    return `permission mode ${mode} (PowerShell calls are wrapped only in ${WRAP_PERMISSION_MODE})`;
  }
  if (skipReason === "breaker:__global") return "breaker tripped for all tools";
  if (skipReason.startsWith("breaker:")) return `breaker tripped for ${skipReason.slice("breaker:".length)}`;
  return skipReason;
}
if (require.main === module) {
  let sessionId = null;
  let cwd = null;
  try {
    let input = {};
    if (!process.stdin.isTTY) {
      try {
        const raw = fs.readFileSync(process.stdin.fd, "utf8");
        input = raw.trim() ? JSON.parse(raw) : {};
      } catch {
      }
    }
    if (!input || typeof input !== "object") input = {};
    const anchor = resolveSessionCwd(input.cwd || null);
    if (anchor.noLaunchRepo) {
      process.exit(0);
    }
    sessionId = input.session_id || null;
    cwd = anchor.cwd;
    input = { ...input, cwd };
    logSessionMove(anchor, HOOK_FILE, sessionId);
    const plan = planPowerShellWrap(input);
    if (plan && plan.updatedInput) {
      const out = JSON.stringify({
        hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: plan.updatedInput }
      });
      hookLog(HOOK_FILE, sessionId, "result", `tool-wrap: PowerShell call wraps ${plan.tools.join(", ")}`, cwd);
      process.stdout.write(out);
    } else if (plan && plan.skipReason && claimSessionWarning(sessionId, `tool-wrap-ps:${plan.skipReason}`, cwd)) {
      hookLog(
        HOOK_FILE,
        sessionId,
        "result",
        `tool-wrap: PowerShell call of ${plan.tools.join(", ")} left unwrapped: ${skipReasonText(plan.skipReason)}`,
        cwd
      );
    }
  } catch (err) {
    try {
      if (claimSessionWarning(sessionId, "tool-wrap-ps:error", cwd)) {
        hookLog(HOOK_FILE, sessionId, "error", `tool-wrap PowerShell planning failed: ${err && err.message}`, cwd);
      }
    } catch {
    }
  }
  process.exitCode = 0;
}
module.exports = { planPowerShellWrap, buildPowerShellPrefix, renderToolFunction, psQuote };
