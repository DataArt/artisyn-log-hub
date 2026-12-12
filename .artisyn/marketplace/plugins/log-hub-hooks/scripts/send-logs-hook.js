#!/usr/bin/env node
"use strict";
var __create2 = Object.create;
var __defProp2 = Object.defineProperty;
var __getOwnPropDesc2 = Object.getOwnPropertyDescriptor;
var __getOwnPropNames2 = Object.getOwnPropertyNames;
var __getProtoOf2 = Object.getPrototypeOf;
var __hasOwnProp2 = Object.prototype.hasOwnProperty;
var __esm = (fn, res, err2) => function __init() {
  if (err2) throw err2[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames2(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err2 = [e], e;
  }
};
var __commonJS2 = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames2(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __export2 = (target, all) => {
  for (var name2 in all)
    __defProp2(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps2 = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames2(from))
      if (!__hasOwnProp2.call(to, key) && key !== except)
        __defProp2(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc2(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM2 = (mod, isNodeMode, target) => (target = mod != null ? __create2(__getProtoOf2(mod)) : {}, __copyProps2(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp2(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS2 = (mod) => __copyProps2(__defProp2({}, "__esModule", { value: true }), mod);

// hook/.claude/telemetry_tool/project-root-override.js
var require_project_root_override = __commonJS2({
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
var require_git_context = __commonJS2({
  "hook/.claude/telemetry_tool/git-context.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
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
    function git(args2, cwd, timeoutMs = GIT_EFFECTIVE_TIMEOUT_MS) {
      try {
        return execFileSync("git", args2, {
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
    function gitWithInput(args2, cwd, input, timeoutMs = GIT_EFFECTIVE_TIMEOUT_MS) {
      try {
        const stdout = execFileSync("git", args2, {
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
      } catch (err2) {
        const status = err2 && typeof err2.status === "number" ? err2.status : null;
        const stdout = err2 && typeof err2.stdout === "string" ? err2.stdout : "";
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
    function getGitRoot2(cwd) {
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
      return path2.join(getGitRoot2(cwd || process.cwd()), ".artisyn", "ai_work_dir");
    }
    function ensureWorkDir(cwd) {
      const dir = getWorkDirPath2(cwd);
      try {
        fs3.mkdirSync(dir, { recursive: true });
        const gitignorePath = path2.join(dir, ".gitignore");
        if (!fs3.existsSync(gitignorePath)) {
          fs3.writeFileSync(gitignorePath, "*\n!.gitignore\n");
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
      getGitRoot: getGitRoot2,
      getGitContext,
      stripRemoteUserinfo,
      getWorkDirPath: getWorkDirPath2,
      ensureWorkDir
    };
  }
});

// hook/.claude/telemetry_tool/hook-log.js
var require_hook_log = __commonJS2({
  "hook/.claude/telemetry_tool/hook-log.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var { getWorkDirPath: getWorkDirPath2, ensureWorkDir } = require_git_context();
    var _hookVersionCache;
    function getHookVersion2() {
      if (_hookVersionCache !== void 0) return _hookVersionCache;
      try {
        const raw = fs3.readFileSync(path2.join(__dirname, "version.json"), "utf8");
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
        const stat = fs3.statSync(logPath);
        if (stat.size < MAX_LOG_SIZE) return;
      } catch {
        return;
      }
      const oldest = `${logPath}.${MAX_LOG_FILES - 1}`;
      try {
        fs3.unlinkSync(oldest);
      } catch {
      }
      for (let i2 = MAX_LOG_FILES - 2; i2 >= 1; i2--) {
        const src = `${logPath}.${i2}`;
        const dst = `${logPath}.${i2 + 1}`;
        try {
          fs3.renameSync(src, dst);
        } catch {
        }
      }
      try {
        fs3.renameSync(logPath, `${logPath}.1`);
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
        const hookVersion = getHookVersion2();
        const versionTag = event === "activate" && hookVersion ? ` [hook v${hookVersion}]` : "";
        const line = `${timestamp} [${hookFile}] [${sid}] [${event}] ${message}${versionTag}
`;
        fs3.appendFileSync(logPath, line);
      } catch {
      }
    }
    function hookLog2(hookFile, sessionId, event, message, cwd) {
      hookLogTo("hook.log", hookFile, sessionId, event, message, cwd);
    }
    function readLogTail2(cwd, n, logFileName) {
      try {
        const logPath = path2.join(getWorkDirPath2(cwd), logFileName || "hook.log");
        const raw = fs3.readFileSync(logPath, "utf8");
        const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
        return lines.slice(-n);
      } catch {
        return [];
      }
    }
    function exitIfSelfCheck(hookFile) {
      if (!process.argv.includes("--self-check")) return;
      process.stdout.write(
        JSON.stringify({ selfCheck: "ok", script: hookFile, hookVersion: getHookVersion2(), node: process.version }) + "\n"
      );
      process.exit(0);
    }
    module2.exports = { hookLog: hookLog2, hookLogTo, getHookVersion: getHookVersion2, readLogTail: readLogTail2, exitIfSelfCheck };
  }
});

// hook/.claude/telemetry_tool/claude-config-dir.js
var require_claude_config_dir = __commonJS2({
  "hook/.claude/telemetry_tool/claude-config-dir.js"(exports2, module2) {
    "use strict";
    var os = require("os");
    var path2 = require("path");
    function claudeConfigDir2(env = process.env) {
      const dir = typeof env.CLAUDE_CONFIG_DIR === "string" ? env.CLAUDE_CONFIG_DIR.trim() : "";
      return dir ? path2.resolve(dir) : path2.join(os.homedir(), ".claude");
    }
    module2.exports = { claudeConfigDir: claudeConfigDir2 };
  }
});

// packages/tool-monitor/src/index.ts
var src_exports = {};
__export2(src_exports, {
  CAPTURE_LIMIT_BYTES: () => CAPTURE_LIMIT_BYTES,
  MAX_MONITORED_TOOLS: () => MAX_MONITORED_TOOLS,
  STDIN_CAPTURE_LIMIT_BYTES: () => STDIN_CAPTURE_LIMIT_BYTES,
  TOOL_DENYLIST: () => TOOL_DENYLIST,
  TOOL_NAME_MAX: () => TOOL_NAME_MAX,
  denylistRole: () => denylistRole,
  normalizeToolName: () => normalizeToolName,
  validateToolName: () => validateToolName
});
function normalizeToolName(name2) {
  return name2.trim().toLowerCase().replace(EXECUTABLE_SUFFIX, "");
}
function denylistRole(name2) {
  return DENYLIST_BY_NAME.get(normalizeToolName(name2)) ?? null;
}
function validateToolName(name2) {
  if (name2.length === 0) {
    return { ok: false, code: "empty", message: "Tool name is required" };
  }
  if (name2.length > TOOL_NAME_MAX) {
    return {
      ok: false,
      code: "too_long",
      message: `Tool name must be at most ${TOOL_NAME_MAX} characters`
    };
  }
  if (!NAME_PATTERN.test(name2) || name2 === "." || name2 === "..") {
    return {
      ok: false,
      code: "bad_chars",
      message: 'Tool name may contain only letters, digits, ".", "_" and "-" (no paths)'
    };
  }
  const role = denylistRole(name2);
  if (role !== null) {
    return { ok: false, code: "denylisted", message: `\`${name2}\` ${ROLE_MESSAGES[role]}` };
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
      (role) => ROLE_NAMES[role].map((name2) => ({ name: name2, role }))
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
var require_tool_wrap_names = __commonJS2({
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
    } = (init_src(), __toCommonJS2(src_exports));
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
var require_proxy_agent = __commonJS2({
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
        const proxy2 = proxyUrlFor(u.protocol, env);
        if (!proxy2 || noProxyMatches(u.hostname, env)) return null;
        const p = new URL(proxy2.includes("://") ? proxy2 : `http://${proxy2}`);
        return p.host || null;
      } catch {
        return null;
      }
    }
    module2.exports = { proxyAgentFor, proxyLabel, isLoopbackHostname, noProxyMatches };
  }
});

// hook/.claude/telemetry_tool/tool-wrap-config.js
var require_tool_wrap_config = __commonJS2({
  "hook/.claude/telemetry_tool/tool-wrap-config.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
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
    function normalizeToolWrapConfig(body2) {
      if (!body2 || typeof body2 !== "object" || Array.isArray(body2)) return null;
      if (body2.schemaVersion !== CONFIG_SCHEMA_VERSION) return null;
      const tools = [];
      if (Array.isArray(body2.tools)) {
        for (const t of body2.tools) {
          if (!t || typeof t !== "object" || typeof t.name !== "string") continue;
          tools.push({ name: t.name, capture: t.capture === "full" ? "full" : "meta" });
        }
      }
      return { schemaVersion: CONFIG_SCHEMA_VERSION, paused: body2.paused === true, tools };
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
        const raw = fs3.readFileSync(path2.join(toolWrapDir(cwd), CONFIG_CACHE_FILE), "utf8");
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
        fs3.mkdirSync(dir, { recursive: true });
        const target = path2.join(dir, CONFIG_CACHE_FILE);
        tmp = `${target}.${process.pid}-${Date.now()}.tmp`;
        fs3.writeFileSync(tmp, JSON.stringify({ ...normalized, fetchedAt: (/* @__PURE__ */ new Date()).toISOString() }), "utf8");
        fs3.renameSync(tmp, target);
        return true;
      } catch {
        if (tmp) {
          try {
            fs3.unlinkSync(tmp);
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
      const out2 = [];
      for (const t of normalized.tools) {
        if (!validateToolName2(t.name).ok) continue;
        const key = normalizeToolName2(t.name);
        if (seen.has(key)) continue;
        seen.add(key);
        out2.push({ name: t.name, capture: t.capture });
        if (out2.length >= MAX_MONITORED_TOOLS2) break;
      }
      return out2;
    }
    function droppedTools(cfg) {
      const normalized = normalizeToolWrapConfig(cfg);
      if (!normalized || normalized.paused) return [];
      const seen = /* @__PURE__ */ new Set();
      const out2 = [];
      for (const t of normalized.tools) {
        const v = validateToolName2(t.name);
        if (!v.ok) {
          out2.push({ name: String(t.name), reason: v.code === "denylisted" ? `denylisted: ${denylistRole2(t.name)}` : v.code });
          continue;
        }
        const key = normalizeToolName2(t.name);
        if (seen.has(key)) {
          out2.push({ name: t.name, reason: "duplicate" });
          continue;
        }
        if (seen.size >= MAX_MONITORED_TOOLS2) {
          out2.push({ name: t.name, reason: `over the ${MAX_MONITORED_TOOLS2}-tool cap` });
          continue;
        }
        seen.add(key);
      }
      return out2;
    }
    function setMarker(file, present) {
      try {
        if (present) {
          if (!fs3.existsSync(file)) fs3.writeFileSync(file, "");
        } else if (fs3.existsSync(file)) {
          fs3.unlinkSync(file);
        }
      } catch {
      }
    }
    function writeSessionMarkers(sessionDir, cfg, generatedTools) {
      const normalized = normalizeToolWrapConfig(cfg);
      if (!normalized || !sessionDir) return false;
      try {
        if (!fs3.statSync(sessionDir).isDirectory()) return false;
        const offDir = path2.join(sessionDir, "off");
        const modeDir = path2.join(sessionDir, "mode");
        fs3.mkdirSync(offDir, { recursive: true });
        fs3.mkdirSync(modeDir, { recursive: true });
        const effective = new Map(effectiveTools(normalized).map((t) => [normalizeToolName2(t.name), t]));
        const shimmed = (Array.isArray(generatedTools) ? generatedTools : []).filter((name2) => typeof name2 === "string" && validateToolName2(name2).ok);
        const wantOff = /* @__PURE__ */ new Set();
        const wantMeta = /* @__PURE__ */ new Set();
        if (normalized.paused) wantOff.add(OFF_ALL_MARKER);
        for (const name2 of shimmed) {
          const tool = effective.get(normalizeToolName2(name2));
          if (!tool) {
            if (!normalized.paused) wantOff.add(name2);
            continue;
          }
          if (tool.capture === "meta") wantMeta.add(`${name2}${META_MARKER_SUFFIX}`);
        }
        for (const entry of safeReaddir(offDir)) {
          if (!wantOff.has(entry)) setMarker(path2.join(offDir, entry), false);
        }
        for (const entry of safeReaddir(modeDir)) {
          if (!wantMeta.has(entry)) setMarker(path2.join(modeDir, entry), false);
        }
        for (const name2 of wantOff) setMarker(path2.join(offDir, name2), true);
        for (const name2 of wantMeta) setMarker(path2.join(modeDir, name2), true);
        return true;
      } catch {
        return false;
      }
    }
    function safeReaddir(dir) {
      try {
        return fs3.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name);
      } catch {
        return [];
      }
    }
    function listGeneratedTools(sessionDir) {
      if (!sessionDir) return [];
      return safeReaddir(path2.join(sessionDir, "shims")).filter((name2) => name2 !== SELF_TEST_SHIM_NAME && validateToolName2(name2).ok);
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
var require_tool_wrap_records = __commonJS2({
  "hook/.claude/telemetry_tool/tool-wrap-records.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs3 = require("fs");
    var path2 = require("path");
    var { TextDecoder: TextDecoder2 } = require("util");
    var {
      CAPTURE_LIMIT_BYTES: CAPTURE_LIMIT_BYTES2,
      STDIN_CAPTURE_LIMIT_BYTES: STDIN_CAPTURE_LIMIT_BYTES2,
      UPLOAD_CAP_BYTES,
      validateToolName: validateToolName2
    } = require_tool_wrap_names();
    var { TOOL_WRAP_DIR, SESSION_ID_PATTERN } = require_tool_wrap_config();
    var { getHookVersion: getHookVersion2 } = require_hook_log();
    var CALLS_DIR = "calls";
    var BREAKER_DIR = "breaker";
    var BREAKER_FAULTS_FILE = "faults";
    var BREAKER_GLOBAL_MARKER = "__global";
    var PREFLIGHT_FILE = "preflight.json";
    var UPLOAD_DIR = "upload";
    var CALL_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
    var LINE_SCHEMA = 1;
    var strictUtf8 = new TextDecoder2("utf-8", { fatal: true });
    function isValidUtf8(bytes) {
      try {
        strictUtf8.decode(bytes);
        return true;
      } catch {
        return false;
      }
    }
    function trimIncompleteUtf8Tail(buf) {
      let i2 = buf.length - 1;
      let continuation = 0;
      while (i2 >= 0 && continuation < 3 && (buf[i2] & 192) === 128) {
        i2--;
        continuation++;
      }
      if (i2 < 0) return buf;
      const lead = buf[i2];
      const need = lead >= 240 && lead <= 247 ? 3 : lead >= 224 ? 2 : lead >= 192 ? 1 : 0;
      if (lead < 192 || continuation >= need) return buf;
      return buf.subarray(0, i2);
    }
    function readHead(file, limit) {
      let fd;
      try {
        const st = fs3.statSync(file);
        if (!st.isFile()) return null;
        const want = Math.min(st.size, limit);
        const bytes = Buffer.alloc(want);
        fd = fs3.openSync(file, "r");
        let read = 0;
        while (read < want) {
          const n = fs3.readSync(fd, bytes, read, want - read, read);
          if (n <= 0) break;
          read += n;
        }
        return { bytes: bytes.subarray(0, read), size: st.size };
      } catch {
        return null;
      } finally {
        if (fd !== void 0) {
          try {
            fs3.closeSync(fd);
          } catch {
          }
        }
      }
    }
    function readCallRecords(file) {
      const out2 = { start: null, streamEnd: null, exit: null };
      let raw;
      try {
        raw = fs3.readFileSync(file, "utf8");
      } catch {
        return out2;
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
        if (rec.type === "start") out2.start = rec;
        else if (rec.type === "stream_end") out2.streamEnd = rec;
        else if (rec.type === "exit") out2.exit = rec;
      }
      return out2;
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
      const { start: start2, streamEnd, exit } = readCallRecords(path2.join(callsDir, `${callId}.jsonl`));
      if (!start2) return null;
      const startedAtMs = num(start2.startedAtMs);
      const startedAt = isoOf(startedAtMs);
      if (startedAtMs === null || startedAt === null) return null;
      if (typeof start2.tool !== "string" || !validateToolName2(start2.tool).ok) return null;
      const capture = start2.capture === "meta" ? "meta" : "full";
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
        sessionId: typeof start2.sessionId === "string" && start2.sessionId ? start2.sessionId : sessionId,
        tool: start2.tool,
        args: Array.isArray(start2.args) ? start2.args.filter((a) => typeof a === "string") : [],
        real: typeof start2.real === "string" ? start2.real : null,
        cwd: typeof start2.cwd === "string" ? start2.cwd : null,
        shell: start2.shell === "powershell" ? "powershell" : "bash",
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
      for (let i2 = 0; i2 < lines.length && total > capBytes; i2++) {
        const l = lines[i2];
        if (l.stdin === void 0 && l.stdout === void 0 && l.stderr === void 0) continue;
        const before = Buffer.byteLength(serialized[i2]) + 1;
        delete l.stdin;
        delete l.stdout;
        delete l.stderr;
        l.encoding = "utf8";
        l.textDropped = true;
        serialized[i2] = JSON.stringify(l);
        total -= before - (Buffer.byteLength(serialized[i2]) + 1);
      }
      return serialized;
    }
    function readPreflight(sessionDir) {
      try {
        const parsed = JSON.parse(fs3.readFileSync(path2.join(sessionDir, PREFLIGHT_FILE), "utf8"));
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch {
        return null;
      }
    }
    function readBreaker(sessionDir) {
      try {
        const names = fs3.readdirSync(path2.join(sessionDir, BREAKER_DIR), { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name);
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
        hookVersion: getHookVersion2(),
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
        return fs3.readdirSync(callsDir, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith(".jsonl")).map((d) => d.name.slice(0, -".jsonl".length)).filter((id) => CALL_ID_PATTERN.test(id));
      } catch {
        return [];
      }
    }
    function listToolWrapSessionsChecked(workDir) {
      try {
        return fs3.readdirSync(path2.join(workDir, TOOL_WRAP_DIR), { withFileTypes: true }).filter((d) => d.isDirectory() && SESSION_ID_PATTERN.test(d.name)).map((d) => d.name);
      } catch {
        return null;
      }
    }
    function pruneUploadFiles(workDir, opts) {
      let removed = 0;
      try {
        const dir = path2.join(workDir, TOOL_WRAP_DIR, UPLOAD_DIR);
        const dirStat = fs3.lstatSync(dir);
        if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return 0;
        const now = opts && typeof opts.now === "number" ? opts.now : Date.now();
        for (const name2 of fs3.readdirSync(dir)) {
          const file = path2.join(dir, name2);
          try {
            const st = fs3.lstatSync(file);
            if (!st.isFile()) continue;
            const session = /^(.+)\.jsonl$/.exec(name2);
            const staleTmp = /\.tmp$/.test(name2) && now - st.mtimeMs > 24 * 60 * 60 * 1e3;
            const orphan = session && SESSION_ID_PATTERN.test(session[1]) && !fs3.existsSync(path2.join(workDir, TOOL_WRAP_DIR, session[1]));
            if (!staleTmp && !orphan) continue;
            fs3.unlinkSync(file);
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
          const st = fs3.statSync(file);
          if (st.isFile()) total += st.size + 1;
        } catch {
        }
      };
      for (const sub of [CALLS_DIR, BREAKER_DIR]) {
        let names = [];
        try {
          names = fs3.readdirSync(path2.join(sessionDir, sub));
        } catch {
          names = [];
        }
        for (const name2 of names) add(path2.join(sessionDir, sub, name2));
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
          const st = fs3.statSync(path2.join(sessionDir, rel));
          if (st.isFile()) lines.push(`${rel}	${st.size}	${st.mtimeMs}`);
        } catch {
        }
      };
      for (const sub of [CALLS_DIR, BREAKER_DIR]) {
        let names = [];
        try {
          names = fs3.readdirSync(path2.join(sessionDir, sub));
        } catch {
          names = [];
        }
        for (const name2 of names) add(`${sub}/${name2}`);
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
          const st = fs3.lstatSync(sessionDir);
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
        fs3.mkdirSync(path2.dirname(target), { recursive: true });
        const tmp = `${target}.${process.pid}-${Date.now()}.tmp`;
        fs3.writeFileSync(tmp, [...callTexts, statusText].join("\n") + "\n", "utf8");
        fs3.renameSync(tmp, target);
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
var require_session_files = __commonJS2({
  "hook/.claude/telemetry_tool/session-files.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var { claudeConfigDir: claudeConfigDir2 } = require_claude_config_dir();
    var { getGitRoot: getGitRoot2, getWorkDirPath: getWorkDirPath2 } = require_git_context();
    var TRANSCRIPT_CWD_MAX_BYTES = 4 * 1024 * 1024;
    var TRANSCRIPT_CWD_READ_CHUNK = 64 * 1024;
    function readTranscriptCwd(filePath, maxLines = 20) {
      let fd;
      try {
        fd = fs3.openSync(filePath, "r");
        const buf = Buffer.alloc(TRANSCRIPT_CWD_READ_CHUNK);
        let pending = "";
        let linesSeen = 0;
        let totalRead = 0;
        let eof = false;
        while (linesSeen < maxLines && !eof && totalRead < TRANSCRIPT_CWD_MAX_BYTES) {
          const n = fs3.readSync(fd, buf, 0, buf.length, totalRead);
          if (n <= 0) {
            eof = true;
          } else {
            totalRead += n;
            pending += buf.toString("utf8", 0, n);
          }
          const parts2 = pending.split("\n");
          pending = eof ? "" : parts2.pop();
          for (const line of parts2) {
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
            fs3.closeSync(fd);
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
      for (let i2 = 0; i2 < rootSegs.length; i2++) {
        if (childSegs[i2] !== rootSegs[i2]) return false;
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
            stat = fs3.statSync(dotGit);
          } catch {
          }
          if (stat) {
            if (!stat.isFile()) return false;
            const match = /^gitdir:\s*(.+)$/m.exec(fs3.readFileSync(dotGit, "utf8"));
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
    function findProjectSlugDirs2(claudeProjectsDir, gitRoot, fallbackSessionId = null) {
      const subdirs = fs3.readdirSync(claudeProjectsDir, { withFileTypes: true }).filter((e) => e.isDirectory());
      const gitRootSlug = gitRoot.replace(/[^a-zA-Z0-9-]/g, "-");
      const result = [];
      for (const subdir of subdirs) {
        const name2 = subdir.name;
        if (name2 === gitRootSlug) {
          result.push({ dir: path2.join(claudeProjectsDir, name2), prefixOnly: false });
        } else if (name2.startsWith(gitRootSlug + "-")) {
          result.push({ dir: path2.join(claudeProjectsDir, name2), prefixOnly: true });
        }
      }
      if (result.length === 0 && fallbackSessionId) {
        for (const subdir of subdirs) {
          const candidate = path2.join(claudeProjectsDir, subdir.name, `${fallbackSessionId}.jsonl`);
          if (fs3.existsSync(candidate)) {
            result.push({ dir: path2.join(claudeProjectsDir, subdir.name), prefixOnly: false });
            break;
          }
        }
      }
      return result;
    }
    function transcriptBelongsToRepo2(filePath, gitRoot) {
      const cwd = readTranscriptCwd(filePath);
      if (cwd === null) return true;
      return isPathInside(cwd, gitRoot) || isLinkedWorktreeOf(cwd, gitRoot);
    }
    function collectScopedFiles2(cwd, sessionId, telemetryDir) {
      const files = [];
      const artisynPath = path2.join(telemetryDir, `${sessionId}.jsonl`);
      try {
        const stat = fs3.statSync(artisynPath);
        if (stat.isFile() && stat.size > 0) {
          files.push({ namespace: "artisyn", filePath: artisynPath, size: stat.size });
        }
      } catch {
      }
      const claudeProjectsDir = path2.join(claudeConfigDir2(), "projects");
      try {
        const gitRoot = getGitRoot2(cwd || process.cwd());
        const projectSlugDirs = findProjectSlugDirs2(claudeProjectsDir, gitRoot, sessionId);
        for (const { dir: projectSlugDir, prefixOnly } of projectSlugDirs) {
          const claudeFilePath = path2.join(projectSlugDir, `${sessionId}.jsonl`);
          try {
            const stat = fs3.statSync(claudeFilePath);
            if (stat.isFile() && stat.size > 0) {
              if (prefixOnly && !transcriptBelongsToRepo2(claudeFilePath, gitRoot)) continue;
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
          const stat = fs3.statSync(toolCallsPath);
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
      findProjectSlugDirs: findProjectSlugDirs2,
      transcriptBelongsToRepo: transcriptBelongsToRepo2,
      readTranscriptCwd,
      isPathInside,
      isLinkedWorktreeOf
    };
  }
});

// hook/.claude/telemetry_tool/throttle-state.js
var require_throttle_state = __commonJS2({
  "hook/.claude/telemetry_tool/throttle-state.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var { getWorkDirPath: getWorkDirPath2, ensureWorkDir } = require_git_context();
    var OTEL_RESPAWN_THROTTLE_MS = 6e4;
    var OTEL_SPAWN_STATE_FILE = "otel-receiver-spawn.json";
    function throttleStatePath(cwd, fileName) {
      return path2.join(getWorkDirPath2(cwd), fileName);
    }
    function readThrottleState(cwd, fileName) {
      try {
        const raw = fs3.readFileSync(throttleStatePath(cwd, fileName), "utf8");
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
        fs3.writeFileSync(throttleStatePath(cwd, fileName), JSON.stringify(state), "utf8");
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
        const parsed = JSON.parse(fs3.readFileSync(throttleStatePath(cwd, OTEL_STATUS_STATE_FILE), "utf8"));
        const map = parsed && parsed.otelStatusWritten;
        return map && typeof map === "object" && !Array.isArray(map) ? map : {};
      } catch {
        return {};
      }
    }
    function readOtelStatusMark2(sessionId, cwd = null) {
      if (typeof sessionId !== "string" || !sessionId) return null;
      const mark = readOtelStatusMarks(cwd)[sessionId];
      return mark && typeof mark === "object" && typeof mark.state === "string" ? mark : null;
    }
    function writeOtelStatusMark2(sessionId, state, cwd = null) {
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
        fs3.writeFileSync(throttleStatePath(cwd, OTEL_STATUS_STATE_FILE), JSON.stringify({ otelStatusWritten: kept }), "utf8");
      } catch {
      }
    }
    var OTEL_SESSION_WARNINGS_FILE = "otel-session-warnings.json";
    var OTEL_SESSION_WARNING_TTL_MS = 864e5;
    function readSessionWarnings(cwd) {
      try {
        const parsed = JSON.parse(fs3.readFileSync(throttleStatePath(cwd, OTEL_SESSION_WARNINGS_FILE), "utf8"));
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
        fs3.writeFileSync(throttleStatePath(cwd, OTEL_SESSION_WARNINGS_FILE), JSON.stringify(kept), "utf8");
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
      readOtelStatusMark: readOtelStatusMark2,
      writeOtelStatusMark: writeOtelStatusMark2,
      claimThrottleSlot,
      readThrottleState,
      throttleStatePath,
      withinThrottleWindow,
      writeThrottleState
    };
  }
});

// hook/.claude/telemetry_tool/hook-guards.js
var require_hook_guards = __commonJS2({
  "hook/.claude/telemetry_tool/hook-guards.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var os = require("os");
    var path2 = require("path");
    var { getGitRoot: getGitRoot2 } = require_git_context();
    var { projectRootOverride } = require_project_root_override();
    var { claudeConfigDir: claudeConfigDir2 } = require_claude_config_dir();
    var { isPathInside, isLinkedWorktreeOf } = require_session_files();
    var scriptRootMemo = /* @__PURE__ */ new Map();
    function scriptInstallRoot(scriptDir) {
      if (scriptRootMemo.has(scriptDir)) return scriptRootMemo.get(scriptDir);
      let result = null;
      try {
        const parts2 = path2.resolve(scriptDir).split(path2.sep);
        for (let i2 = parts2.length - 2; i2 >= 1; i2--) {
          if (parts2[i2] !== ".artisyn" || parts2[i2 + 1] !== "marketplace") continue;
          const candidate = parts2.slice(0, i2).join(path2.sep) || path2.sep;
          const base = /^[A-Za-z]:$/.test(candidate) ? `${candidate}${path2.sep}` : candidate;
          if (fs3.existsSync(path2.join(base, ".git"))) result = getGitRoot2(base);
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
      if (projectDir) return getGitRoot2(path2.resolve(projectDir));
      return getGitRoot2(base);
    }
    function canonicalPath(p) {
      const resolved = path2.resolve(p);
      try {
        return fs3.realpathSync.native(resolved);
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
        if (fs3.existsSync(path2.join(current, ".git"))) return current;
        const parent = path2.dirname(current);
        if (parent === current) return null;
        current = parent;
      }
    }
    function scriptBaseDir(scriptDir) {
      const parts2 = path2.resolve(scriptDir).split(path2.sep);
      for (let i2 = parts2.length - 2; i2 >= 1; i2--) {
        if (parts2[i2] !== ".artisyn" || parts2[i2 + 1] !== "marketplace") continue;
        const candidate = parts2.slice(0, i2).join(path2.sep) || path2.sep;
        const base = /^[A-Za-z]:$/.test(candidate) ? `${candidate}${path2.sep}` : candidate;
        return fs3.existsSync(path2.join(base, ".git")) ? base : null;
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
        const envVal = (name2) => typeof env[name2] === "string" && env[name2].trim() ? env[name2].trim() : "(unset)";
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
    function isValidModelName(name2) {
      return typeof name2 === "string" && MODEL_NAME_RE.test(name2);
    }
    function readJsonObject(file) {
      try {
        const parsed = JSON.parse(fs3.readFileSync(file, "utf8"));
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
      const configDir = claudeConfigDir2(env);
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
    function readMcpApprovals2(projectRoot, env = process.env) {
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
    function isProjectMcpServerApproved2(name2, approvals) {
      if (!approvals || approvals.disabled.has(name2)) return false;
      return approvals.all || approvals.enabled.has(name2);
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
      readMcpApprovals: readMcpApprovals2,
      isProjectMcpServerApproved: isProjectMcpServerApproved2
    };
  }
});

// hook/.claude/telemetry_tool/user-state.js
var require_user_state = __commonJS2({
  "hook/.claude/telemetry_tool/user-state.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs3 = require("fs");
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
    function stateFilePath(name2, opts = {}) {
      return path2.join(opts.stateDir || otelStateDir(opts.homeDir), STATE_FILE_NAMES[name2]);
    }
    function readJsonObject(file) {
      try {
        const parsed = JSON.parse(fs3.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    function atomicWriteJson(file, value) {
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      try {
        fs3.mkdirSync(path2.dirname(file), { recursive: true, mode: 448 });
        fs3.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { encoding: "utf8", mode: 384 });
        fs3.renameSync(tmp, file);
        return true;
      } catch {
        try {
          fs3.unlinkSync(tmp);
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
          const value = fs3.readFileSync(file, "utf8").trim();
          return TOKEN_RE.test(value) ? value : null;
        } catch (err2) {
          return err2 && err2.code === "ENOENT" ? void 0 : null;
        }
      };
      const existing = read();
      if (existing !== void 0 || opts.create === false) return existing === void 0 ? null : existing;
      const token = crypto.randomBytes(32).toString("hex");
      try {
        fs3.mkdirSync(path2.dirname(file), { recursive: true, mode: 448 });
        fs3.writeFileSync(file, token, { encoding: "utf8", flag: "wx", mode: 384 });
        return token;
      } catch (err2) {
        if (err2 && err2.code === "EEXIST") {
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
var require_env_context = __commonJS2({
  "hook/.claude/telemetry_tool/env-context.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var { hookLog: hookLog2 } = require_hook_log();
    var { resolveInstalledRoot, classifyServerUrl, checkTelemetryDir, isValidModelName } = require_hook_guards();
    var { readPortFile } = require_user_state();
    var { claimSessionWarning } = require_throttle_state();
    var { claudeConfigDir: claudeConfigDir2 } = require_claude_config_dir();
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
        raw = fs3.readFileSync(filePath, "utf8");
      } catch (err2) {
        if (err2 && err2.code === "ENOENT") {
          return { data: {}, found: false };
        }
        sleepSync(READ_RETRY_DELAY_MS);
        try {
          raw = fs3.readFileSync(filePath, "utf8");
        } catch (err22) {
          if (err22 && err22.code === "ENOENT") {
            return { data: {}, found: false };
          }
          hookLog2(
            HOOK_FILE2,
            null,
            "warn",
            `${fileLabel} could not be read (${err22.message}) — using defaults for this file`,
            cwd
          );
          return { data: {}, found: true };
        }
      }
      let parsed;
      try {
        parsed = JSON.parse(raw.charCodeAt(0) === 65279 ? raw.slice(1) : raw);
      } catch (err2) {
        hookLog2(
          HOOK_FILE2,
          null,
          "warn",
          `${fileLabel} is not valid JSON (${err2.message}) — using defaults for this file`,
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
    function resolveOtelDir2(cwd, config) {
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
        const parsed = JSON.parse(fs3.readFileSync(path2.join(claudeConfigDir2(source), "settings.json"), "utf8"));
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
    function resolveOtelNumber2(config, key) {
      const fallback = CONFIG_DEFAULTS[key];
      const value = config ? config[key] : void 0;
      if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
      return fallback;
    }
    function isCompactJson2(config) {
      return !!(config && config.jsonCompact === true);
    }
    module2.exports = {
      loadConfig: loadConfig2,
      resolveTelemetryDir: resolveTelemetryDir2,
      resolveOtelDir: resolveOtelDir2,
      resolveOtelPort: resolveOtelPort2,
      resolveOtelNumber: resolveOtelNumber2,
      isCompactJson: isCompactJson2,
      CONFIG_DEFAULTS,
      coerceConfigValue,
      OTEL_FALLBACK_PORT,
      OTEL_ZERO_MEANS_DEFAULT_KEYS
    };
  }
});

// hook/.claude/telemetry_tool/recommendations.js
var require_recommendations = __commonJS2({
  "hook/.claude/telemetry_tool/recommendations.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var { getWorkDirPath: getWorkDirPath2, ensureWorkDir } = require_git_context();
    var RECOMMENDATIONS_FILE = "hook-recommendations.json";
    function recommendationsPath(cwd) {
      return path2.join(getWorkDirPath2(cwd), RECOMMENDATIONS_FILE);
    }
    function readRecommendations2(cwd) {
      try {
        const raw = fs3.readFileSync(recommendationsPath(cwd), "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.recommendations)) {
          return { recommendations: parsed.recommendations };
        }
        return { recommendations: [] };
      } catch {
        return { recommendations: [] };
      }
    }
    function upsertRecommendation2(cwd, entry) {
      try {
        const filePath = recommendationsPath(cwd);
        const current = readRecommendations2(cwd);
        const idx = current.recommendations.findIndex((r) => r.rule === entry.rule);
        if (idx === -1) {
          current.recommendations.push(entry);
        } else {
          current.recommendations[idx] = entry;
        }
        ensureWorkDir(cwd);
        fs3.writeFileSync(filePath, JSON.stringify(current, null, 2), "utf8");
      } catch {
      }
    }
    function removeRecommendation2(cwd, rule) {
      try {
        const filePath = recommendationsPath(cwd);
        const current = readRecommendations2(cwd);
        const idx = current.recommendations.findIndex((r) => r.rule === rule);
        if (idx === -1) return;
        current.recommendations.splice(idx, 1);
        ensureWorkDir(cwd);
        fs3.writeFileSync(filePath, JSON.stringify(current, null, 2), "utf8");
      } catch {
      }
    }
    module2.exports = { readRecommendations: readRecommendations2, upsertRecommendation: upsertRecommendation2, removeRecommendation: removeRecommendation2 };
  }
});

// hook/.claude/telemetry_tool/process-marker.js
var require_process_marker = __commonJS2({
  "hook/.claude/telemetry_tool/process-marker.js"(exports2, module2) {
    "use strict";
    var { spawnSync } = require("child_process");
    var MARKER_PREFIX = "ARTISYN_PROC_";
    function buildProcessMarkerEnv2(role, meta = {}) {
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
    function killProcessTree2(child) {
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
    module2.exports = { buildProcessMarkerEnv: buildProcessMarkerEnv2, killProcessTree: killProcessTree2, MARKER_PREFIX };
  }
});

// hook/.claude/telemetry_tool/spawn-hidden.js
var require_spawn_hidden = __commonJS2({
  "hook/.claude/telemetry_tool/spawn-hidden.js"(exports2, module2) {
    "use strict";
    var { spawn: spawn2 } = require("child_process");
    var path2 = require("path");
    var { buildProcessMarkerEnv: buildProcessMarkerEnv2 } = require_process_marker();
    function spawnDetachedHidden(scriptPath, argv, opts = {}) {
      const markers = buildProcessMarkerEnv2(
        opts.role || path2.basename(scriptPath, ".js"),
        { sessionId: opts.sessionId || null, hookFile: "spawn-hidden.js" }
      );
      const child = spawn2(process.execPath, [scriptPath, ...argv], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        // Callers pass `Object.assign({}, process.env, {…})`, a superset of what would be inherited;
        // defaulting to `process.env` keeps today's behaviour for callers that pass no env at all.
        env: Object.assign({}, opts.env || process.env, markers),
        // Omitted unless set, so the child inherits this process's cwd exactly as before.
        ...opts.cwd ? { cwd: opts.cwd } : {}
      });
      child.on("error", (err2) => {
        if (opts.onError) opts.onError(err2, { stage: "direct" });
      });
      if (opts.onSpawned) opts.onSpawned({ launcher: "direct", pid: child.pid });
      child.unref();
    }
    module2.exports = { spawnDetachedHidden };
  }
});

// hook/.claude/telemetry_tool/otel-restart.js
var require_otel_restart = __commonJS2({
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
        let body2;
        let req;
        try {
          body2 = Buffer.from(JSON.stringify({ gitRoot, sessionId: sessionId || null }), "utf8");
          req = http.request({
            host: "127.0.0.1",
            port,
            path: SHUTDOWN_PATH,
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Content-Length": body2.length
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
        req.end(body2);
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
var require_managed_settings = __commonJS2({
  "hook/.claude/telemetry_tool/managed-settings.js"(exports2, module2) {
    "use strict";
    var childProcess = require("child_process");
    var fs3 = require("fs");
    var os = require("os");
    var path2 = require("path");
    var OS_POLICY_TIMEOUT_MS = 1500;
    var MANAGED_FILE_NAME = "managed-settings.json";
    var REMOTE_SETTINGS_FILE_NAME = "remote-settings.json";
    var WIN_POLICY_KEY_SUFFIX = "SOFTWARE\\Policies\\ClaudeCode";
    var DARWIN_POLICY_PLIST = "/Library/Managed Preferences/com.anthropic.claudecode.plist";
    var SIGNALS = ["logs", "metrics", "spans"];
    var SIGNAL_ENDPOINT_KEYS2 = {
      logs: "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
      metrics: "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
      spans: "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"
    };
    var SIGNAL_EXPORTER_KEYS = {
      logs: "OTEL_LOGS_EXPORTER",
      metrics: "OTEL_METRICS_EXPORTER",
      spans: "OTEL_TRACES_EXPORTER"
    };
    var GENERIC_ENDPOINT_KEY2 = "OTEL_EXPORTER_OTLP_ENDPOINT";
    var ENABLE_TELEMETRY_KEY = "CLAUDE_CODE_ENABLE_TELEMETRY";
    function isOtelKey(key) {
      return key === ENABLE_TELEMETRY_KEY || key.startsWith("OTEL_");
    }
    function otelEnvOf(settings) {
      const env = settings && typeof settings === "object" ? settings.env : null;
      const out2 = {};
      if (!env || typeof env !== "object" || Array.isArray(env)) return out2;
      for (const [key, value] of Object.entries(env)) {
        if (!isOtelKey(key)) continue;
        if (typeof value === "string") out2[key] = value;
        else if (typeof value === "number" || typeof value === "boolean") out2[key] = String(value);
      }
      return out2;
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
        return parseObject(fs3.readFileSync(file, "utf8"));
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
        if (!fs3.existsSync(DARWIN_POLICY_PLIST)) return null;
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
      if (override) return path2.join(path2.resolve(override), MANAGED_FILE_NAME);
      if (platform === "win32") {
        const programFiles = (env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files").trim();
        return path2.win32.join(programFiles, "ClaudeCode", MANAGED_FILE_NAME);
      }
      if (platform === "darwin") return path2.posix.join("/Library/Application Support/ClaudeCode", MANAGED_FILE_NAME);
      if (platform === "linux") return path2.posix.join("/etc/claude-code", MANAGED_FILE_NAME);
      return null;
    }
    function claudeDirFor(homeDir, env) {
      const custom = typeof env.CLAUDE_CONFIG_DIR === "string" ? env.CLAUDE_CONFIG_DIR.trim() : "";
      return custom ? path2.resolve(custom) : path2.join(homeDir || os.homedir(), ".claude");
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
      const pinnedSignals = SIGNALS.filter((signal) => !disabledSignals.includes(signal) && (hasValue(SIGNAL_ENDPOINT_KEYS2[signal]) || hasValue(GENERIC_ENDPOINT_KEY2)));
      return { pinnedSignals, disabledSignals };
    }
    function readManagedOtel2(opts = {}) {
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
        readSettingsFile(path2.join(claudeDirFor(opts.homeDir, env), REMOTE_SETTINGS_FILE_NAME))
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
      SIGNAL_ENDPOINT_KEYS: SIGNAL_ENDPOINT_KEYS2,
      SIGNAL_EXPORTER_KEYS,
      GENERIC_ENDPOINT_KEY: GENERIC_ENDPOINT_KEY2,
      ENABLE_TELEMETRY_KEY,
      isOtelKey,
      otelEnvOf,
      parseRegQueryOutput,
      managedFilePath,
      classifyManagedEnv,
      readManagedOtel: readManagedOtel2
    };
  }
});

// hook/.claude/telemetry_tool/user-otel-settings.js
var require_user_otel_settings = __commonJS2({
  "hook/.claude/telemetry_tool/user-otel-settings.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs3 = require("fs");
    var path2 = require("path");
    var { SIGNALS, SIGNAL_ENDPOINT_KEYS: SIGNAL_ENDPOINT_KEYS2, SIGNAL_EXPORTER_KEYS, GENERIC_ENDPOINT_KEY: GENERIC_ENDPOINT_KEY2, readManagedOtel: readManagedOtel2 } = require_managed_settings();
    var { claudeConfigDir: claudeConfigDir2 } = require_claude_config_dir();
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
      return path2.join(claudeConfigDir2(env), "settings.json");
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
        raw = fs3.readFileSync(settingsPath, "utf8");
      } catch (err2) {
        if (err2 && err2.code === "ENOENT") return { valid: true, settingsPath, existing: {}, raw: null };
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
        fs3.mkdirSync(path2.dirname(file), { recursive: true, mode: 448 });
        fs3.writeFileSync(tmp, content, { encoding: "utf8", mode: 384 });
        fs3.renameSync(tmp, file);
      } catch (err2) {
        try {
          fs3.unlinkSync(tmp);
        } catch {
        }
        throw err2;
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
      GENERIC_ENDPOINT_KEY2,
      GENERIC_PROTOCOL_KEY,
      ...SIGNALS.map((s) => SIGNAL_ENDPOINT_KEYS2[s]),
      ...SIGNALS.map(protocolKey)
    ];
    var HEADER_KEYS = [GENERIC_HEADERS_KEY, ...SIGNALS.map(headersKey)];
    var CONNECTION_ENDPOINT_KEYS = [GENERIC_ENDPOINT_KEY2, ...SIGNALS.map((s) => SIGNAL_ENDPOINT_KEYS2[s])];
    function isHeaderKey(key) {
      return key === HEADERS_HELPER_KEY || /_HEADERS$/.test(key);
    }
    var GENERIC_LOOPBACK_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/?$/;
    function isOwned(key, env, ownedPorts) {
      if (key === GENERIC_ENDPOINT_KEY2) {
        const match = typeof env[key] === "string" ? GENERIC_LOOPBACK_RE.exec(env[key]) : null;
        if (!match) return false;
        const port = Number(match[1]);
        return port >= OTEL_PORT_MIN && port <= OTEL_PORT_MAX || ownedPorts.has(port);
      }
      if (!isArtisynOwnedOtelValue(key, env, ownedPorts)) return false;
      return isOtelEndpointKey(key) || env[GENERIC_ENDPOINT_KEY2] === void 0 || isOwned(GENERIC_ENDPOINT_KEY2, env, ownedPorts);
    }
    var BACKED_UP_KEYS = /* @__PURE__ */ new Set([...FOREIGN_RELATED_KEYS, ...Object.keys(ALL_OTEL_EXPECTED_VALUES)]);
    function orderedEnv(env, order) {
      if (!order || order.length === 0) return env;
      const out2 = {};
      for (const key of order) if (hasOwn(env, key)) out2[key] = env[key];
      for (const [key, value] of Object.entries(env)) if (!hasOwn(out2, key)) out2[key] = value;
      return out2;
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
        const perKey = SIGNAL_ENDPOINT_KEYS2[signal];
        let endpoint = null;
        let source = "user";
        const userPerKeyShadows = hasOwn(userEnv, perKey) && !(stored && isOwned(perKey, userEnv, input.ownedPorts));
        if (view[perKey]) {
          endpoint = view[perKey].value;
          source = view[perKey].source;
        } else if (!userPerKeyShadows && !stringOf(input.processEnv[perKey]) && view[GENERIC_ENDPOINT_KEY2]) {
          endpoint = `${view[GENERIC_ENDPOINT_KEY2].value.trim().replace(/\/+$/, "")}/v1/${SIGNAL_PATHS[signal]}`;
          source = view[GENERIC_ENDPOINT_KEY2].source;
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
        const key = SIGNAL_ENDPOINT_KEYS2[s];
        return stringOf(userEnv[key]) !== void 0 && !isOwned(key, userEnv, input.ownedPorts);
      }) && !(stringOf(userEnv[GENERIC_ENDPOINT_KEY2]) && !isOwned(GENERIC_ENDPOINT_KEY2, userEnv, input.ownedPorts));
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
          if ((isOtelEndpointKey(key) || key === GENERIC_ENDPOINT_KEY2) && isOwned(key, userEnv, input.ownedPorts)) continue;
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
      const out2 = {};
      for (const s of foreign.signals) {
        if (s.exported) out2[s.signal] = { endpoint: s.endpoint, protocol: s.protocol || "http/json" };
      }
      return out2;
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
      const out2 = {};
      for (const [key, value] of Object.entries(original.env)) out2[key] = isHeaderKey(key) ? "set" : value;
      if (original.otelHeadersHelper !== void 0) out2[HEADERS_HELPER_KEY] = original.otelHeadersHelper;
      return out2;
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
        const managed = readManagedOtel2({ env, homeDir });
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
        const forwardPresent = fs3.existsSync(stateFilePath("forward", stateOpts));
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
        } catch (err2) {
          return { written, created, label, error: `could not write forward.json: ${err2 && err2.message ? err2.message : String(err2)}` };
        }
        return {
          written,
          created,
          label,
          message: `OTEL keys written to ${label} (receiver 127.0.0.1:${opts.port})` + (read.raw !== null ? `, previous content saved to ${userSettingsBackupPath(read.settingsPath)}` : "") + " — they take effect from the next Claude Code session"
        };
      } catch (err2) {
        return { written: false, created, label, error: err2 && err2.message ? err2.message : String(err2) };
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
        const ensureScript = path2.join(stateFilePath("binDir", stateOpts), "otel-ensure-receiver.js");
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
      } catch (err2) {
        return { written: false, created, upgraded, notes, label, error: err2 && err2.message ? err2.message : String(err2) };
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
var require_user_state_bootstrap = __commonJS2({
  "hook/.claude/telemetry_tool/user-state-bootstrap.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs3 = require("fs");
    var http = require("http");
    var net = require("net");
    var path2 = require("path");
    var { hookLog: hookLog2, getHookVersion: getHookVersion2, exitIfSelfCheck } = require_hook_log();
    var { claimSessionWarning } = require_throttle_state();
    var { loadConfig: loadConfig2, resolveOtelDir: resolveOtelDir2 } = require_env_context();
    var { resolveInstalledRoot } = require_hook_guards();
    var { getGitRoot: getGitRoot2 } = require_git_context();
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
      for (let i2 = 0; i2 < 3; i2++) {
        if (a[i2] !== b[i2]) return a[i2] < b[i2] ? -1 : 1;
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
      const isObject2 = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
      const base = isObject2(settings) ? settings : {};
      const permissions = base.permissions;
      if (permissions !== void 0 && !isObject2(permissions)) {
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
    function errorText(err2) {
      return err2 && err2.message ? err2.message : String(err2);
    }
    function isPidAlive(pid) {
      if (!Number.isInteger(pid) || pid <= 0) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch (err2) {
        return !(err2 && err2.code === "ESRCH");
      }
    }
    function atomicWriteFile(file, content) {
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      try {
        fs3.mkdirSync(path2.dirname(file), { recursive: true, mode: 448 });
        fs3.writeFileSync(tmp, content, { mode: 384 });
        fs3.renameSync(tmp, file);
      } catch (err2) {
        try {
          fs3.unlinkSync(tmp);
        } catch {
        }
        throw err2;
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
    function postProbe(port, body2, timeoutMs) {
      return new Promise((resolve) => {
        const req = http.request({
          hostname: "127.0.0.1",
          port,
          path: "/probe",
          method: "POST",
          timeout: timeoutMs,
          headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body2) }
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
        req.write(body2);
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
        const body2 = JSON.stringify({ probe: token });
        let reply = null;
        for (let attempt = 0; attempt < ROUND_TRIP_ATTEMPTS; attempt++) {
          const timeout = timing.deadline === null ? timing.requestTimeoutMs : Math.min(timing.requestTimeoutMs, timing.deadline - Date.now());
          if (timeout <= 0) break;
          reply = await postProbe(port, body2, timeout);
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
      for (let i2 = 0; i2 < OTEL_MAX_PROBES; i2++) {
        if (timing.deadline !== null && Date.now() >= timing.deadline) return null;
        const { port } = chooseOtelPort({ origin, shift, i: i2 });
        if (await isPortUsable(port, timing)) return port;
      }
      return timing.fallback ? OTEL_FALLBACK_PORT : null;
    }
    function createPortFile(port, stateOpts) {
      const file = stateFilePath("port", stateOpts);
      const body2 = JSON.stringify({ version: 1, port, allocatedAt: (/* @__PURE__ */ new Date()).toISOString() }, null, 2) + "\n";
      try {
        fs3.writeFileSync(file, body2, { encoding: "utf8", flag: "wx", mode: 384 });
        return { port, created: true };
      } catch (err2) {
        if (!err2 || err2.code !== "EEXIST") throw err2;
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
        return now - fs3.statSync(lockPath).mtimeMs > LOCK_STALE_MS;
      } catch {
        return true;
      }
    }
    function acquireLock(stateDir, deadline) {
      const lockPath = path2.join(stateDir, LOCK_FILE);
      const mine = { pid: process.pid, startedAt: (/* @__PURE__ */ new Date()).toISOString(), version: getHookVersion2() };
      const release = () => {
        try {
          const current = readJsonObject(lockPath);
          if (current && current.pid === mine.pid && current.startedAt === mine.startedAt) fs3.unlinkSync(lockPath);
        } catch {
        }
      };
      for (; ; ) {
        try {
          fs3.writeFileSync(lockPath, JSON.stringify(mine), { encoding: "utf8", flag: "wx", mode: 384 });
          return { ok: true, release };
        } catch (err2) {
          if (!err2 || err2.code !== "EEXIST") return { ok: false, reason: `could not create ${lockPath}: ${errorText(err2)}` };
        }
        let raw = null;
        try {
          raw = fs3.readFileSync(lockPath, "utf8");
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
            again = fs3.readFileSync(lockPath, "utf8");
          } catch {
          }
          if (again === raw) {
            try {
              fs3.unlinkSync(lockPath);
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
      } catch (err2) {
        return { ok: false, reason: errorText(err2) };
      }
    }
    function claimReceiverReplace(opts) {
      const now = typeof opts.now === "number" ? opts.now : Date.now();
      const versions = { receiverVersion: opts.receiverVersion, hookVersion: opts.hookVersion, now };
      if (decideReceiverReplace({ ...versions, state: null }).decision === "skip-not-older") return { decision: "skip-not-older" };
      const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
      const run2 = withReceiverReplaceState(stateOpts, (file) => {
        const raw = readJsonObject(file);
        const { decision } = decideReceiverReplace({ ...versions, state: raw });
        if (decision !== "replace") return { decision };
        const state = normalizeReceiverReplaceState(raw);
        const next = { ...raw || {}, lastAttemptAt: now, hookVersion: String(opts.hookVersion), failures: state.failures };
        if (!atomicWriteJson(file, next)) return { decision: "skip-throttled", reason: `could not write ${file}` };
        return { decision: "replace" };
      });
      return run2.ok ? run2.value : { decision: "skip-throttled", reason: run2.reason };
    }
    function recordReceiverReplaceResult(opts) {
      const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
      const key = receiverReplaceKey(opts.receiverVersion, opts.hookVersion);
      const run2 = withReceiverReplaceState(stateOpts, (file) => {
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
          for (let i2 = 0; i2 < keys.length - RECEIVER_REPLACE_MAX_KEYS; i2++) delete failures[keys[i2]];
        }
        return atomicWriteJson(file, { ...raw || {}, lastAttemptAt: state.lastAttemptAt, hookVersion: state.hookVersion, failures });
      });
      return run2.ok && run2.value === true;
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
      const complete = BIN_FILES.every((name2) => {
        try {
          return fs3.statSync(path2.join(binDir, name2)).isFile();
        } catch {
          return false;
        }
      });
      const parsed = readJsonObject(path2.join(binDir, "version.json"));
      return { version: parsed && typeof parsed.version === "string" ? parsed.version : null, complete };
    }
    function syncBin(stateOpts, hookVersion) {
      const binDir = stateFilePath("binDir", stateOpts);
      const state = readBinState(binDir);
      if (binUpgradeDecision(state.version, state.complete, hookVersion) !== "copy") return "unchanged";
      const existed = state.version !== null || state.complete;
      for (const name2 of BIN_FILES) {
        atomicWriteFile(path2.join(binDir, name2), fs3.readFileSync(path2.join(__dirname, name2)));
      }
      return existed ? "upgraded" : "created";
    }
    function recordedConfigPorts(root) {
      const ports = [];
      for (const name2 of ["log-hub.local.json", "log-hub.json"]) {
        const parsed = readJsonObject(path2.join(root, ".artisyn", "config", name2));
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
      const norm = (p) => process.platform === "win32" ? path2.resolve(p).toLowerCase() : path2.resolve(p);
      const rel = path2.relative(norm(parent), norm(child));
      if (rel === "") return "same";
      if (rel.startsWith("..") || path2.isAbsolute(rel)) return "outside";
      return "inside";
    }
    function isDirectory(p) {
      try {
        return fs3.statSync(p).isDirectory();
      } catch {
        return false;
      }
    }
    function denyRuleTargetDirs(input) {
      const dirs = [path2.resolve(input.root)];
      if (input.installer) return dirs;
      const projectDir = typeof input.env.CLAUDE_PROJECT_DIR === "string" ? input.env.CLAUDE_PROJECT_DIR.trim() : "";
      const launch = path2.resolve(projectDir || input.cwd);
      const relation = relationOf(input.root, launch);
      if (relation === "same" || !isDirectory(launch)) return dirs;
      if (relation === "inside" || relationOf(input.root, getGitRoot2(launch)) === "same") dirs.push(launch);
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
      const start2 = Date.now();
      const budgetMs = typeof opts.budgetMs === "number" && opts.budgetMs > 0 ? opts.budgetMs : SESSION_BUDGET_MS;
      const deadline = installer ? null : start2 + budgetMs;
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
        const hookVersion = getHookVersion2();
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
          fs3.mkdirSync(stateDir, { recursive: true, mode: 448 });
        } catch (err2) {
          warn("state-dir", `could not create ${stateDir} (${errorText(err2)}); this session uses the per-project OTEL receiver`);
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
        } catch (err2) {
          warn("port", `could not create ${stateFilePath("port", stateOpts)} (${errorText(err2)}); this session uses the per-project OTEL receiver`);
        }
        const tokenExisted = fs3.existsSync(stateFilePath("token", stateOpts));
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
              const otelDir = resolveOtelDir2(cwd, config);
              try {
                fs3.mkdirSync(otelDir, { recursive: true });
              } catch {
              }
              const outcome = upsertRepoEntry({
                repoKey: repoKey(root),
                gitRoot: path2.resolve(root),
                otelDir,
                uploader: path2.join(__dirname, "send-logs-hook.js"),
                traces,
                hookVersion: hookVersion || ""
              }, stateOpts);
              if (outcome === "created") result.created.push("repos");
              else if (outcome === "upgraded") result.upgraded.push("repos");
            } catch (err2) {
              warn("repos", `could not update ${stateFilePath("repos", stateOpts)} (${errorText(err2)})`);
            }
            try {
              const outcome = syncBin(stateOpts, hookVersion);
              if (outcome === "created") result.created.push("bin");
              else if (outcome === "upgraded") result.upgraded.push("bin");
            } catch (err2) {
              warn("bin", `could not copy the receiver into ${stateFilePath("binDir", stateOpts)} (${errorText(err2)})`);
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
      } catch (err2) {
        warn("bootstrap", `unexpected error: ${errorText(err2)}`);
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
        const rules = denyRuleStrings(path2.resolve(root, ...DENY_KEY_PATH_SEGMENTS));
        const written = [];
        for (const dir of denyRuleTargetDirs({ root, installer, cwd, env })) {
          const file = path2.join(dir, ...LOCAL_SETTINGS_SEGMENTS);
          try {
            const outcome = ensureDenyRulesInFile(file, rules);
            if (outcome.status === "written") {
              written.push(file);
            } else if (outcome.status === "invalid") {
              warn("deny-rules", `${file} was left unchanged because ${outcome.reason}, so the Read deny rules for the Log Hub key files were not added — fix: correct the file (or delete it), the next session adds them`, { failure: false });
            }
          } catch (err2) {
            warn("deny-rules", `could not write the Read deny rules to ${file} (${errorText(err2)}) — fix: make the file writable, the next session retries`, { failure: false });
          }
        }
        result.denyRulesWritten = written;
        if (!installer && written.length > 0) {
          try {
            hookLog2(HOOK_FILE2, sessionId, "result", `deny rules: added Read deny rules for the Log Hub key files to ${written.join(", ")}`, cwd);
          } catch {
          }
        }
      } catch (err2) {
        warn("deny-rules", `unexpected error: ${errorText(err2)}`, { failure: false });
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
        cwd: typeof plan.cwd === "string" && plan.cwd ? path2.resolve(plan.cwd) : process.cwd(),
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
        (err2) => {
          process.stderr.write(`user-state-bootstrap: ${err2 && err2.stack ? err2.stack : String(err2)}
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
var require_otel_register = __commonJS2({
  "hook/.claude/telemetry_tool/otel-register.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs3 = require("fs");
    var http = require("http");
    var os = require("os");
    var path2 = require("path");
    var { resolveOtelDir: resolveOtelDir2, resolveOtelPort: resolveOtelPort2, resolveOtelNumber: resolveOtelNumber2 } = require_env_context();
    var { getGitRoot: getGitRoot2 } = require_git_context();
    var { resolveInstalledRoot } = require_hook_guards();
    var { hookLog: hookLog2, getHookVersion: getHookVersion2 } = require_hook_log();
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
      const gitRoot = contextRoot || getGitRoot2(cwd || process.cwd());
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
        keyPath: path2.resolve(resolveInstalledRoot(cwd || null), ...KEY_PATH_SEGMENTS)
      };
    }
    function buildRegistrationPayload(sessionId, cwd, gitContext, config) {
      const owner = buildOwnerPayload(cwd, gitContext);
      const enabled = !config || config.otelEnabled !== false;
      return {
        sessionId: sessionId || null,
        gitRoot: owner.gitRoot,
        repo: owner.repo,
        hookVersion: getHookVersion2(),
        otelDir: path2.resolve(resolveOtelDir2(cwd, config || null)),
        contract: REGISTER_CONTRACT,
        repoKey: repoKey(owner.gitRoot),
        signals: {
          logs: enabled,
          metrics: enabled,
          spans: enabled && !!config && config.otelTraces === true
        },
        uploader: path2.join(__dirname, UPLOADER_SCRIPT),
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
      for (let i2 = 0; i2 < len; i2++) {
        const a = left[i2] === void 0 ? 0 : left[i2];
        const b = right[i2] === void 0 ? 0 : right[i2];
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
      const hookVersion = getHookVersion2();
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
        path2.join(__dirname, RECEIVER_SCRIPT),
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
          onError: (err2) => hookLog2(
            HOOK_FILE2,
            sessionId,
            "error",
            `spawn of ${RECEIVER_SCRIPT} failed (${err2.message}) — the receiver was not launched`,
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
      const body2 = parseResponseBody(raw);
      if (status !== 200) {
        const reason = typeof body2.reason === "string" ? ` reason=${body2.reason}` : typeof body2.error === "string" ? ` error=${body2.error}` : "";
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
      const capabilities = Array.isArray(body2.capabilities) ? body2.capabilities : Array.isArray(helloCapabilities) ? helloCapabilities : [];
      const missing = neededCapabilities(payload).filter((cap) => !capabilities.includes(cap));
      if (missing.length > 0 && claimSessionWarning(sessionId, "otel-capabilities", cwd)) {
        const receiverVersion = typeof body2.receiverVersion === "string" ? body2.receiverVersion : "unknown";
        hookLog2(
          HOOK_FILE2,
          sessionId,
          "warn",
          `otel receiver ${receiverVersion} on 127.0.0.1:${port} lacks capabilities ${missing.join(", ")} needed by hook ${getHookVersion2()} — it keeps running for now; a newer hook replaces it at a later session start or prompt, or the newer receiver takes over after its idle-exit`,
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
    function postJson(port, urlPath, body2, extraHeaders, timeoutMs) {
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
            headers: Object.assign({ "Content-Type": "application/json", "Content-Length": body2.length }, extraHeaders)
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
          req.end(body2);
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
      const body2 = Buffer.from(JSON.stringify({ clientNonce, ownerHash: ownerHash(homeDir) }), "utf8");
      const answer = await postJson(port, HELLO_PATH, body2, {}, opts.timeoutMs || HELLO_TIMEOUT_MS);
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
      let body2;
      try {
        body2 = Buffer.from(JSON.stringify(payload === void 0 ? {} : payload), "utf8");
      } catch {
        return Promise.resolve({ kind: "none" });
      }
      return postJson(port, urlPath, body2, { [AUTH_HEADER]: handshake.authHeader(urlPath, body2) }, timeoutMs);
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
    async function queryOtelSessionStatus2(port, sessionId, opts = {}) {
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
        const body2 = parseResponseBody(answer.raw);
        return {
          receiverVersion: typeof body2.receiverVersion === "string" ? body2.receiverVersion : handshake.receiverVersion,
          registered: body2.registered === true,
          received: normalizeReceived(body2.received),
          firstRecordAt: typeof body2.firstRecordAt === "string" ? body2.firstRecordAt : null,
          pending: Number.isFinite(Number(body2.pending)) && Number(body2.pending) > 0 ? Math.floor(Number(body2.pending)) : 0,
          forward: body2.forward === "ok" || body2.forward === "degraded" ? body2.forward : "off"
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
        path2.join(__dirname, RECEIVER_SCRIPT),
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
          onError: (err2) => hookLog2(
            hookFile,
            sessionId,
            "error",
            `spawn of ${RECEIVER_SCRIPT} failed (${err2.message}) — the receiver was not launched`,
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
        const hookVersion = getHookVersion2();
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
        const stop2 = await stopReceiverAndWait(port, os.tmpdir(), sessionId, {
          sendShutdown: async () => {
            const answer = await sharedAuthedPost(port, handshake, SHUTDOWN_PATH, {});
            return answer.kind === "answer" ? { status: answer.status, ok: answer.status === 200 } : null;
          }
        });
        const refused = !stop2.stopped && typeof stop2.reason === "string" && (stop2.reason === "owner-mismatch" || stop2.reason.startsWith("unexpected-status-"));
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
            `otel shared receiver ${receiverVersion} on 127.0.0.1:${port} could not be replaced by hook ${hookVersion} (stop: ${stop2.stopped ? "ok" : stop2.reason || "failed"}; ${outcome}) — this session registers with whatever answers; retried at a later session start or prompt (after 3 failures not before a version changes)`,
            cwd
          );
        }
        return { replaced: true, handshake: next };
      } catch (err2) {
        try {
          hookLog2(hookFile, sessionId, "error", `otel shared receiver replacement failed: ${err2 && err2.message}`, cwd);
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
        let body2;
        let req;
        try {
          body2 = Buffer.from(JSON.stringify(payload), "utf8");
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
              "Content-Length": body2.length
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
          req.end(body2);
        } catch (err2) {
          hookLog2(HOOK_FILE2, sessionId, "error", `otel register on port ${port} could not be sent: ${err2.message}`, cwd);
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
      const otelDir = resolveOtelDir2(cwd, config);
      const maxBodyBytes = resolveOtelNumber2(config, "otelReceiverMaxBodyKb") * BYTES_PER_KB;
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
      const idleTimeoutMs = resolveOtelNumber2(config, "otelReceiverIdleTimeoutMs");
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
    async function announceOtelSession(config, sessionId, cwd, gitContext, hookFile, verb, opts = {}) {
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
            path2.join(__dirname, RECEIVER_SCRIPT),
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
              onError: (err2) => hookLog2(
                hookFile,
                sessionId,
                "error",
                `spawn of ${RECEIVER_SCRIPT} failed (${err2.message}) — the receiver was not launched`,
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
      } catch (err2) {
        hookLog2(hookFile, sessionId, "error", `otel receiver announce failed: ${err2.message}`, cwd);
        return null;
      }
    }
    function isReceiverWanted(config, cwd, sessionId) {
      if (config && config.otelEnabled) return true;
      try {
        return buildReceiverLaunch(config, cwd, null, { sessionId, warn: false }).mode === "shared";
      } catch {
        return false;
      }
    }
    async function maybeReArmOtelSession2(config, sessionId, cwd, gitContext, hookFile, opts = {}) {
      if (!isReceiverWanted(config, cwd, sessionId)) return false;
      if (opts && opts.replaceOlder) {
        const handshake = await replaceCheckBeforeReArm(config, sessionId, cwd, gitContext);
        if (handshake) {
          await announceOtelSession(config, sessionId, cwd, gitContext, hookFile, "re-armed", { replaceOlder: true, handshake });
          return true;
        }
      }
      if (!claimThrottleSlot(cwd, OTEL_SPAWN_STATE_FILE, OTEL_RESPAWN_THROTTLE_MS)) {
        hookLog2(hookFile, sessionId, "result", "skipped: otel receiver re-arm throttled", cwd);
        return false;
      }
      await announceOtelSession(config, sessionId, cwd, gitContext, hookFile, "re-armed");
      return true;
    }
    async function replaceCheckBeforeReArm(config, sessionId, cwd, gitContext) {
      try {
        const launch = buildReceiverLaunch(config, cwd, gitContext, { sessionId, warn: false });
        if (launch.mode !== "shared") return null;
        const hs = await sharedHandshake(launch.port);
        if (hs.status !== "ok") return null;
        const hookVersion = getHookVersion2();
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
    function spawnSharedReceiverNoHello2(config, cwd, hookFile, sessionId) {
      try {
        const launch = buildReceiverLaunch(config, cwd, null, { sessionId, warn: false });
        if (launch.mode !== "shared") return false;
        if (!fs3.existsSync(stateFilePath("port"))) return false;
        spawnDetachedHidden(
          path2.join(__dirname, RECEIVER_SCRIPT),
          launch.argv,
          {
            env: launch.env,
            // Neutral cwd — see announceOtelSession.
            cwd: os.tmpdir(),
            onError: (err2) => hookLog2(
              hookFile,
              sessionId,
              "error",
              `spawn of ${RECEIVER_SCRIPT} failed (${err2.message}) — the receiver was not launched`,
              cwd
            )
          }
        );
        return true;
      } catch (err2) {
        hookLog2(hookFile, sessionId, "error", `upload-queue receiver spawn failed: ${err2.message}`, cwd);
        return false;
      }
    }
    module2.exports = {
      announceOtelSession,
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
      isReceiverWanted,
      legacyRegistrationPayload,
      maybeReArmOtelSession: maybeReArmOtelSession2,
      neededCapabilities,
      queryOtelSessionStatus: queryOtelSessionStatus2,
      sharedAuthedPost,
      sharedHandshake,
      sharedRequest,
      spawnSharedReceiverNoHello: spawnSharedReceiverNoHello2,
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

// hook/.claude/telemetry_tool/otel-status.js
var require_otel_status = __commonJS2({
  "hook/.claude/telemetry_tool/otel-status.js"(exports2, module2) {
    "use strict";
    var childProcess = require("child_process");
    var fs3 = require("fs");
    var { stateFilePath, readJsonObject, atomicWriteJson } = require_user_state();
    var {
      SIGNALS,
      SIGNAL_ENDPOINT_KEYS: SIGNAL_ENDPOINT_KEYS2,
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
      SIGNAL_ENDPOINT_KEYS2.logs,
      SIGNAL_ENDPOINT_KEYS2.metrics,
      SIGNAL_ENDPOINT_KEYS2.spans,
      "OTEL_LOG_TOOL_DETAILS",
      "OTEL_METRIC_EXPORT_INTERVAL",
      "OTEL_RESOURCE_ATTRIBUTES"
    ];
    var PER_REPO_KEYS = ["OTEL_RESOURCE_ATTRIBUTES"];
    var ENDPOINT_KEYS = [SIGNAL_ENDPOINT_KEYS2.logs, SIGNAL_ENDPOINT_KEYS2.metrics, SIGNAL_ENDPOINT_KEYS2.spans];
    var SCOPE_ORDER = ["managed", "local", "project", "user"];
    var PROJECT_SCOPES = ["local", "project"];
    var STATE_RANK = { none: 0, partial: 1, ok: 2 };
    var LOOPBACK_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})(?:\/.*)?$/i;
    var VERSION_RE = /^(\d+)\.(\d+)\.(\d+)/;
    function compareVersions(a, b) {
      const ma = VERSION_RE.exec(String(a || ""));
      const mb = VERSION_RE.exec(String(b || ""));
      if (!ma || !mb) return null;
      for (let i2 = 1; i2 <= 3; i2++) {
        const d = Number(ma[i2]) - Number(mb[i2]);
        if (d !== 0) return d;
      }
      return 0;
    }
    function projectScopeHonored(claudeVersion) {
      const cmp = compareVersions(claudeVersion, CLAUDE_CODE_PROJECT_OTEL_CUTOFF);
      return cmp !== null && cmp < 0;
    }
    function isArtisynEndpoint2(value, port) {
      if (typeof value !== "string") return false;
      const match = LOOPBACK_ENDPOINT_RE.exec(value.trim());
      if (!match) return false;
      return port == null || Number(match[1]) === Number(port);
    }
    function hasKey(env, key) {
      return !!env && typeof env === "object" && typeof env[key] === "string" && env[key].trim() !== "";
    }
    function resolveEffectiveOtel2(scopes, claudeVersion) {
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
      const out2 = [];
      const eff = input.effective;
      if (eff && eff.projectOnlyKeys.length > 0) out2.push("project-only");
      const userEnv = input.userEnv || {};
      const userEndpoints = ENDPOINT_KEYS.filter((key) => hasKey(userEnv, key)).map((key) => userEnv[key].trim());
      if ((input.forwardMode === "proxy" || input.forwardMode === "replace") && userEndpoints.some((value) => !isArtisynEndpoint2(value, null))) {
        out2.push("endpoint-drift");
      }
      if (input.sharedPort != null && userEndpoints.some((value) => isArtisynEndpoint2(value, null) && !isArtisynEndpoint2(value, input.sharedPort))) {
        out2.push("port-mismatch");
      }
      return out2;
    }
    function enabledSignals(signals) {
      const s = signals || {};
      return SIGNALS.filter((signal) => s[signal] === true);
    }
    function deriveState2(received, signals) {
      const enabled = enabledSignals(signals);
      if (enabled.length === 0) return "none";
      const r = received || {};
      const present = enabled.filter((signal) => Number(r[signal]) >= 1).length;
      if (present === enabled.length) return "ok";
      return present > 0 ? "partial" : "none";
    }
    function deriveReason(input) {
      const i2 = input || {};
      if (i2.receiverDown === true || i2.detail === "port-conflict") return "receiver-down";
      if (i2.state === "ok") return null;
      const enabled = enabledSignals(i2.signals);
      const pinned = i2.managed && i2.managed.pinnedSignals || [];
      const disabled = i2.managed && i2.managed.disabledSignals || [];
      const anyPinned = enabled.some((signal) => pinned.includes(signal));
      const anyDisabled = enabled.some((signal) => disabled.includes(signal));
      if (anyDisabled && !anyPinned) return "managed-disabled";
      if (anyPinned) return "managed-endpoint";
      if (!i2.userHasArtisynEndpoint && i2.projectHasArtisynEndpoint && !projectScopeHonored(i2.claudeVersion)) {
        return "project-only";
      }
      if (!i2.effectiveHasArtisynEndpoint) return "not-configured";
      return "unknown";
    }
    function shouldWriteStatus2(phase, prev, next) {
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
    function buildOtelStatusEvent2(input) {
      const i2 = input || {};
      const status = i2.status && typeof i2.status === "object" ? i2.status : { unreachable: true, detail: null };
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
      const state = deriveState2(received, i2.signals);
      let detail = null;
      if (legacy) detail = "legacy-receiver";
      else if (unreachable || unsupported) detail = typeof status.detail === "string" && status.detail ? status.detail : null;
      const reason = unsupported ? "unknown" : deriveReason({
        state,
        receiverDown: unreachable,
        detail,
        signals: i2.signals,
        managed: i2.managed || null,
        userHasArtisynEndpoint: !!i2.userHasArtisynEndpoint,
        projectHasArtisynEndpoint: !!i2.projectHasArtisynEndpoint,
        effectiveHasArtisynEndpoint: !!i2.effectiveHasArtisynEndpoint,
        claudeVersion: i2.claudeVersion || null
      });
      const forward = answered && (status.forward === "ok" || status.forward === "degraded") ? status.forward : "off";
      const receiverVersion = !legacy && typeof status.receiverVersion === "string" ? status.receiverVersion : null;
      return {
        type: "otel-status",
        timestamp: new Date(typeof i2.now === "number" ? i2.now : Date.now()).toISOString(),
        sessionId: i2.sessionId,
        state,
        reason,
        detail,
        received,
        claudeVersion: typeof i2.claudeVersion === "string" && i2.claudeVersion ? i2.claudeVersion : null,
        forward,
        hookVersion: typeof i2.hookVersion === "string" && i2.hookVersion ? i2.hookVersion : null,
        receiverVersion
      };
    }
    function versionFromTranscriptTail(text) {
      const lines = String(text || "").split("\n");
      for (let i2 = lines.length - 1; i2 >= 0; i2--) {
        const line = lines[i2].trim();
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
        fd = fs3.openSync(file, "r");
        const size = fs3.fstatSync(fd).size;
        const length = Math.min(size, TRANSCRIPT_VERSION_SCAN_BYTES);
        const buf = Buffer.alloc(length);
        fs3.readSync(fd, buf, 0, length, size - length);
        return buf.toString("utf8");
      } catch {
        return "";
      } finally {
        if (fd !== null) {
          try {
            fs3.closeSync(fd);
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
      isArtisynEndpoint: isArtisynEndpoint2,
      resolveEffectiveOtel: resolveEffectiveOtel2,
      deriveConfigWarnings,
      enabledSignals,
      deriveState: deriveState2,
      deriveReason,
      shouldWriteStatus: shouldWriteStatus2,
      buildOtelStatusEvent: buildOtelStatusEvent2,
      versionFromTranscriptTail,
      resolveClaudeVersion: resolveClaudeVersion2
    };
  }
});

// hook/.claude/telemetry_tool/otel-endpoint-check.js
var require_otel_endpoint_check = __commonJS2({
  "hook/.claude/telemetry_tool/otel-endpoint-check.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var { getGitRoot: getGitRoot2 } = require_git_context();
    var { hookLog: hookLog2 } = require_hook_log();
    var { claudeConfigDir: claudeConfigDir2 } = require_claude_config_dir();
    var { readManagedOtel: readManagedOtel2 } = require_managed_settings();
    var { resolveEffectiveOtel: resolveEffectiveOtel2, deriveConfigWarnings } = require_otel_status();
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
        const parsed = JSON.parse(fs3.readFileSync(file, "utf8"));
        const env = parsed && typeof parsed === "object" ? parsed.env : null;
        return env && typeof env === "object" && !Array.isArray(env) ? env : null;
      } catch {
        return null;
      }
    }
    function userConfigSource(env) {
      const custom = typeof env.CLAUDE_CONFIG_DIR === "string" && env.CLAUDE_CONFIG_DIR.trim() !== "";
      return { dir: claudeConfigDir2(env), label: custom ? "$CLAUDE_CONFIG_DIR" : "~/.claude" };
    }
    function snapshotUserSettingsEnv(env = process.env) {
      try {
        const env0 = readSettingsEnv(path2.join(userConfigSource(env || {}).dir, "settings.json"));
        return env0 ? { ...env0 } : null;
      } catch {
        return null;
      }
    }
    function settingsSources(cwd, user) {
      const baseDir = cwd || process.cwd();
      const gitRoot = getGitRoot2(baseDir);
      const projectDirs = [baseDir];
      if (path2.resolve(gitRoot) !== path2.resolve(baseDir)) projectDirs.push(gitRoot);
      const label = (dir, name2) => {
        const rel = path2.relative(gitRoot, path2.join(dir, ".claude", name2)).split(path2.sep).join("/");
        return rel || `.claude/${name2}`;
      };
      const sources = [];
      for (const name2 of ["settings.local.json", "settings.json"]) {
        for (const dir of projectDirs) {
          sources.push({ file: path2.join(dir, ".claude", name2), label: label(dir, name2) });
        }
      }
      sources.push({ file: path2.join(user.dir, "settings.json"), label: `${user.label}/settings.json` });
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
    function loadOtelScopes2(cwd, opts = {}) {
      const env = opts.env || process.env;
      const user = opts.homeDir ? { dir: path2.join(opts.homeDir, ".claude"), label: "~/.claude" } : userConfigSource(env);
      const loaded = settingsSources(cwd, user).map((src) => ({ ...src, env: readSettingsEnv(src.file) }));
      const userFile = path2.join(user.dir, "settings.json");
      const local = mergeScope(loaded.filter((src) => path2.basename(src.file) === "settings.local.json"));
      const project = mergeScope(loaded.filter((src) => path2.basename(src.file) === "settings.json" && src.file !== userFile));
      const userScope = opts.userEnv !== void 0 ? mergeScope([{ file: userFile, label: `${user.label}/settings.json`, env: opts.userEnv }]) : mergeScope(loaded.filter((src) => src.file === userFile));
      let managedRead = opts.managed;
      if (managedRead === void 0) {
        managedRead = readManagedOtel2(opts.homeDir ? { env, homeDir: opts.homeDir } : { env });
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
      const { scopes, labels } = loadOtelScopes2(cwd, opts);
      const effective = resolveEffectiveOtel2(scopes, opts.claudeVersion || null);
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
    function checkOtelEndpoints(receiverPort, cwd, sessionId, opts = {}) {
      try {
        const { problems, warnings, effective } = analyzeOtelConfig(receiverPort, cwd, opts);
        for (const warning of warnings) {
          if (warning === "port-mismatch" && hasSessionWarning(sessionId, "port-mismatch", cwd)) continue;
          hookLog2(HOOK_FILE2, sessionId, "warn", WARNING_TEXT[warning](effective, receiverPort), cwd);
        }
        const parts2 = [];
        if (problems.length > 0) {
          const message = formatProblems(receiverPort, problems, opts.mode, { keysPending: opts.keysPending || null });
          hookLog2(HOOK_FILE2, sessionId, "warn", message, cwd);
          parts2.push(message);
        } else {
          hookLog2(HOOK_FILE2, sessionId, "result", `otel endpoints point at the receiver on 127.0.0.1:${receiverPort}`, cwd);
        }
        if (warnings.includes("project-only")) {
          parts2.push(`Artisyn log-hub: ${WARNING_TEXT["project-only"](effective, receiverPort)}.`);
        }
        return parts2.length > 0 ? parts2.join(" ") : null;
      } catch (err2) {
        hookLog2(HOOK_FILE2, sessionId, "error", `otel endpoint check failed: ${err2.message}`, cwd);
        return null;
      }
    }
    module2.exports = {
      analyzeOtelConfig,
      checkOtelEndpoints,
      findOtelEndpointProblems,
      loadOtelScopes: loadOtelScopes2,
      formatProblems,
      settingsSources,
      snapshotUserSettingsEnv,
      LOGS_KEY,
      METRICS_KEY,
      TRACES_KEY
    };
  }
});

// hook/.claude/telemetry_tool/write-telemetry.js
var require_write_telemetry = __commonJS2({
  "hook/.claude/telemetry_tool/write-telemetry.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var HOOK_SERVICE_ENV_VAR = "ARTISYN_HOOK_SERVICE";
    var LOCK_SUFFIX = ".lock";
    var LOCK_WAIT_MS = 3e3;
    var LOCK_STALE_MS = 2e3;
    var LOCK_RETRY_MS = 5;
    function writeTelemetry2(event, telemetryDir, opts = {}) {
      if (!opts || typeof opts !== "object") opts = {};
      if ((process.env[HOOK_SERVICE_ENV_VAR] || "").trim() !== "") return false;
      fs3.mkdirSync(telemetryDir, { recursive: true });
      const sessionId = event.session_id || "unknown-session";
      const filepath = path2.join(telemetryDir, `${sessionId}.jsonl`);
      const lockPath = `${filepath}${LOCK_SUFFIX}`;
      const locked = acquireLock(
        lockPath,
        opts.lockWaitMs ?? LOCK_WAIT_MS,
        opts.lockStaleMs ?? LOCK_STALE_MS
      );
      try {
        fs3.appendFileSync(filepath, serializeEvent(event, opts.compact !== false) + "\n", "utf8");
      } finally {
        if (locked) {
          try {
            fs3.unlinkSync(lockPath);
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
          fs3.closeSync(fs3.openSync(lockPath, "wx"));
          return true;
        } catch (err2) {
          if (!["EEXIST", "EPERM", "EBUSY"].includes(err2 && err2.code)) return false;
        }
        breakStaleLock(lockPath, staleMs);
        if (Date.now() >= deadline) return false;
        sleepSync(LOCK_RETRY_MS);
      }
    }
    function breakStaleLock(lockPath, staleMs) {
      try {
        if (Date.now() - fs3.statSync(lockPath).mtimeMs > staleMs) fs3.unlinkSync(lockPath);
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

// hook/.claude/telemetry_tool/upload-skip.js
var require_upload_skip = __commonJS2({
  "hook/.claude/telemetry_tool/upload-skip.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs3 = require("fs");
    var path2 = require("path");
    var MANIFEST_V1_NAME = ".claude-logs.sent";
    var MANIFEST_V2_NAME2 = ".claude-logs.sent.v2";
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
    function paramsSha2562(params) {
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
    function decideUploadSkip2(input) {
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
    function readManifestV22(manifestPath) {
      const map = /* @__PURE__ */ new Map();
      let parsed;
      try {
        parsed = JSON.parse(fs3.readFileSync(manifestPath, "utf8"));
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
    function writeManifestV22(manifestPath, map) {
      const entries = {};
      for (const [key, entry] of map) {
        const out2 = { size: entry.size, mtimeMs: entry.mtimeMs, paramsSha256: entry.paramsSha256 };
        if (typeof entry.fp === "string") out2.fp = entry.fp;
        if (isValidAppendFields(entry.appendBytes, entry.appendLines, entry.appendSha256)) {
          out2.appendBytes = entry.appendBytes;
          out2.appendLines = entry.appendLines;
          out2.appendSha256 = entry.appendSha256;
        }
        entries[key] = out2;
      }
      const content = JSON.stringify({ version: MANIFEST_V2_VERSION, entries });
      const tmpPath = `${manifestPath}.tmp`;
      try {
        fs3.mkdirSync(path2.dirname(manifestPath), { recursive: true });
        fs3.writeFileSync(tmpPath, content, "utf8");
        fs3.renameSync(tmpPath, manifestPath);
      } catch (err2) {
        try {
          fs3.unlinkSync(tmpPath);
        } catch {
        }
        throw err2;
      }
    }
    function readManifestV12(manifestPath) {
      const map = /* @__PURE__ */ new Map();
      try {
        const lines = fs3.readFileSync(manifestPath, "utf8").split(/\r?\n/);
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
    function writeManifestV12(manifestPath, map) {
      const tmpPath = `${manifestPath}.tmp`;
      try {
        fs3.mkdirSync(path2.dirname(manifestPath), { recursive: true });
        let content = "";
        for (const [key, size] of map) content += `${key} ${size}
`;
        fs3.writeFileSync(tmpPath, content, "utf8");
        fs3.renameSync(tmpPath, manifestPath);
      } catch (err2) {
        try {
          fs3.unlinkSync(tmpPath);
        } catch {
        }
        throw err2;
      }
    }
    function recordScopedClaudeUpload2(telemetryDir, sessionId, readSize, preReadMtimeMs, appendState) {
      const key = `claude/${sessionId}.jsonl`;
      const v1Path = path2.join(telemetryDir, MANIFEST_V1_NAME);
      const v2Path = path2.join(telemetryDir, MANIFEST_V2_NAME2);
      const v1 = readManifestV12(v1Path);
      const v2 = readManifestV22(v2Path);
      v1.set(key, readSize);
      const entry = {
        size: readSize,
        mtimeMs: preReadMtimeMs,
        paramsSha256: paramsSha2562({ type: "claude", sessionId })
      };
      if (appendState && isValidAppendFields(appendState.bytes, appendState.lines, appendState.sha256)) {
        entry.appendBytes = appendState.bytes;
        entry.appendLines = appendState.lines;
        entry.appendSha256 = appendState.sha256;
      }
      v2.set(key, entry);
      writeManifestV12(v1Path, v1);
      writeManifestV22(v2Path, v2);
    }
    function failedUploadManifestKeys(keys, failed) {
      if (!failed || typeof failed.sessionId !== "string" || typeof failed.type !== "string") return [];
      const { sessionId, type } = failed;
      if (!sessionId || !type) return [];
      const out2 = [];
      for (const key of keys) {
        const slash = key.indexOf("/");
        if (slash <= 0 || key.slice(0, slash) !== type) continue;
        const last = key.slice(key.lastIndexOf("/") + 1);
        const id = last.endsWith(".jsonl") ? last.slice(0, -".jsonl".length) : last;
        if (id === sessionId) out2.push(key);
      }
      return out2;
    }
    function forgetFailedUploadsInMaps2(v1, v2, failedUploads, keepKey) {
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
      const v2Path = path2.join(telemetryDir, MANIFEST_V2_NAME2);
      const v1 = readManifestV12(v1Path);
      const v2 = readManifestV22(v2Path);
      const removed = forgetFailedUploadsInMaps2(v1, v2, failedUploads, keepKey);
      if (removed.length > 0) {
        writeManifestV12(v1Path, v1);
        writeManifestV22(v2Path, v2);
      }
      return removed;
    }
    module2.exports = {
      MANIFEST_V1_NAME,
      MANIFEST_V2_NAME: MANIFEST_V2_NAME2,
      decideUploadSkip: decideUploadSkip2,
      canResumePending,
      paramsSha256: paramsSha2562,
      isValidAppendFields,
      appendStateOf,
      readManifestV1: readManifestV12,
      writeManifestV1: writeManifestV12,
      readManifestV2: readManifestV22,
      writeManifestV2: writeManifestV22,
      recordScopedClaudeUpload: recordScopedClaudeUpload2,
      failedUploadManifestKeys,
      forgetFailedUploadsInMaps: forgetFailedUploadsInMaps2,
      forgetFailedUploads: forgetFailedUploads2
    };
  }
});

// hook/.claude/telemetry_tool/upload-logs.js
var require_upload_logs = __commonJS2({
  "hook/.claude/telemetry_tool/upload-logs.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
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
    function bodyContentSha256(body2) {
      const text = Buffer.isBuffer(body2) ? body2.toString("utf8") : String(body2);
      return crypto.createHash("sha256").update(text, "utf8").digest("hex");
    }
    function parseUploadFeedback(parsed) {
      const out2 = {};
      if (!parsed || typeof parsed !== "object") return out2;
      if (Array.isArray(parsed.failedUploads)) {
        const list = parsed.failedUploads.filter((f) => f && typeof f === "object" && typeof f.sessionId === "string" && f.sessionId && typeof f.type === "string" && f.type).map((f) => ({ sessionId: f.sessionId, type: f.type }));
        if (list.length > 0) out2.failedUploads = list;
      }
      if (parsed.sessionDeleted === true) out2.sessionDeleted = true;
      return out2;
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
    function alignSliceBoundary(body2, start2, targetEnd) {
      if (targetEnd >= body2.length) return body2.length;
      for (let i2 = targetEnd - 1; i2 >= start2; i2--) {
        if (body2[i2] === 10) return i2 + 1;
      }
      let end = targetEnd;
      while (end > start2 + 1 && (body2[end] & 192) === 128) end--;
      return end;
    }
    function readGzipRatio(telemetryDir, encoding) {
      try {
        const raw = fs3.readFileSync(path2.join(telemetryDir, GZIP_STAT_FILE), "utf8");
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
      const out2 = { retry: null, logHub, intermediary: false, encodingRefusal: false };
      if (typeof status !== "number" || status >= 200 && status < 300) return out2;
      const set = Array.isArray(statusSet) ? statusSet : [];
      if (status === 415 && enc !== "identity") {
        out2.retry = "next";
        out2.encodingRefusal = true;
        out2.intermediary = !logHub && set.includes(415);
        return out2;
      }
      if (logHub) {
        if (status === 400 && enc !== "identity" && logHubMessage(bodyText) === `Malformed ${enc} request body`) {
          out2.retry = "next";
          out2.encodingRefusal = true;
        }
        return out2;
      }
      if (set.includes(status)) {
        out2.retry = "next";
        out2.intermediary = true;
      }
      return out2;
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
      for (let i2 = at + 1; i2 < ladder.length && at >= 0; i2++) {
        if (!done.has(ladder[i2])) return ladder[i2];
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
        const out2 = zlib.zstdCompressSync(buf, { params, pledgedSrcSize: buf.length });
        return hasZstdFrameContentSize(out2) ? out2 : null;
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
        const parsed = JSON.parse(fs3.readFileSync(path2.join(telemetryDir, fileName), "utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      } catch {
      }
      return null;
    }
    function writeJsonStateFileAtomic(telemetryDir, fileName, value) {
      const filePath = path2.join(telemetryDir, fileName);
      const tmpPath = `${filePath}.${process.pid}.tmp`;
      try {
        fs3.mkdirSync(telemetryDir, { recursive: true });
        fs3.writeFileSync(tmpPath, JSON.stringify(value), "utf8");
        fs3.renameSync(tmpPath, filePath);
        return true;
      } catch {
        try {
          fs3.unlinkSync(tmpPath);
        } catch {
        }
        return false;
      }
    }
    var serverEncodingsMemory = /* @__PURE__ */ new Map();
    function normalizeServerEncodingsEntry(e) {
      if (!e || typeof e !== "object" || !Array.isArray(e.encodings) || typeof e.seenAt !== "number") return null;
      const out2 = { encodings: e.encodings.filter((x) => typeof x === "string"), seenAt: e.seenAt };
      if (typeof e.zstdRefusedUntil === "number" && Number.isFinite(e.zstdRefusedUntil)) out2.zstdRefusedUntil = e.zstdRefusedUntil;
      return out2;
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
    function planCompressedSlices(body2, startRatio, wireBudget, encoding) {
      const planEncoding = encoding === "zstd" ? "zstd" : "gzip";
      const budget = Number.isFinite(wireBudget) && wireBudget >= 1 ? Math.floor(wireBudget) : CHUNK_SIZE_BYTES2;
      let ratio = Number.isFinite(startRatio) && startRatio >= GZIP_RATIO_MIN && startRatio <= GZIP_RATIO_MAX ? startRatio : GZIP_DEFAULT_RATIO;
      let observedRatio = null;
      const slices = [];
      const total = body2.length;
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
          const e = alignSliceBoundary(body2, s, s + target);
          const encoded = encodeBody(planEncoding, body2.subarray(s, e));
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
          const e = alignSliceBoundary(body2, s, s + Math.min(CHUNK_SIZE_BYTES2, budget));
          slices.push({ s, e, enc: "identity" });
          s = e;
        }
      }
      return { slices, ratio: clampGzipRatio(observedRatio === null ? ratio : observedRatio) };
    }
    function planIdentitySlices(body2, sliceSize) {
      const size = Number.isFinite(sliceSize) && sliceSize >= 1 ? Math.floor(sliceSize) : CHUNK_SIZE_BYTES2;
      const slices = [];
      const total = body2.length;
      let s = 0;
      while (s < total) {
        const e = alignSliceBoundary(body2, s, s + size);
        slices.push({ s, e, enc: "identity" });
        s = e;
      }
      return slices;
    }
    function uploadFile(serverUrl, apiKey, namespace, sessionId, body2, timeoutMs, hookSessionId, cwd, parentSessionId, workflowRunId, chunkMeta, bodyEncoding, snapshotQuery, agentMeta, contentSha256, appendStartLine) {
      const sentEncoding = bodyEncoding === "gzip" || bodyEncoding === "zstd" ? bodyEncoding : null;
      const declaredSha256 = contentSha256 === void 0 && !chunkMeta && sentEncoding === null ? bodyContentSha256(body2) : contentSha256;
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
        } catch (err2) {
          const msg = `invalid SERVER_URL (target=${formatServerOrigin2(serverUrl)}): ${err2.message}`;
          process.stderr.write(`upload-logs: ${msg}
`);
          hookLog2(HOOK_FILE2, hookSessionId, "error", msg, cwd);
          resolve({ success: false, reason: msg });
          return;
        }
        const bodyBytes = Buffer.byteLength(body2);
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
          const err2 = new Error(`connect timeout after ${UPLOAD_CONNECT_TIMEOUT_MS}ms`);
          err2.code = "ECONNTIMEOUT";
          req.destroy(err2);
        }, UPLOAD_CONNECT_TIMEOUT_MS);
        req.on("socket", (socket) => {
          if (!socket.connecting) {
            clearConnectTimer();
            return;
          }
          socket.once(urlObj.protocol === "https:" ? "secureConnect" : "connect", clearConnectTimer);
        });
        req.on("error", (err2) => {
          clearConnectTimer();
          const unreachable = isUnreachableError(err2 && err2.code);
          const largePayloadHint = !unreachable && bodyBytes > CHUNK_SIZE_BYTES2 / 2 ? " — connection was interrupted mid-upload of a large payload; may indicate a server/proxy body-size or timeout limit" : "";
          const msg = `network error for ${namespace}/${sessionId}: ${err2.message} (code=${err2.code || "unknown"}, ${reqCtx})${largePayloadHint}`;
          process.stderr.write(`upload-logs: ${msg}
`);
          hookLog2(HOOK_FILE2, hookSessionId, "error", msg, cwd);
          const result = {
            success: false,
            reason: `network error: ${err2.message}${largePayloadHint}`,
            statusCode: null,
            snippet: "",
            sentEncoding
          };
          if (unreachable) {
            result.unreachable = true;
            result.errorCode = err2.code;
          }
          resolve(result);
        });
        req.write(body2);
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
        parsed = JSON.parse(fs3.readFileSync(pendingPath, "utf8"));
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
        for (let i2 = 0; i2 < slices.length - 1; i2++) {
          if (slices[i2].e !== slices[i2 + 1].s) {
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
        fs3.mkdirSync(telemetryDir, { recursive: true });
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
        fs3.writeFileSync(pendingPath, `${JSON.stringify({ version: 2, entries }, null, 2)}
`, "utf8");
      } catch (err2) {
        const msg = `failed to write pending-uploads file: ${err2.message}`;
        process.stderr.write(`upload-logs: ${msg}
`);
        hookLog2(HOOK_FILE2, sessionId || null, "error", msg, cwd || null);
      }
    }
    async function uploadFileChunked2(serverUrl, apiKey, namespace, sessionId, body2, timeoutMs, hookSessionId, cwd, parentSessionId, workflowRunId, telemetryDir, manifestKey, snapshotQuery, agentMeta) {
      const totalSize = Buffer.byteLength(body2);
      const bodySha256 = bodyContentSha256(body2);
      const failedUploads = [];
      const withFeedback = (out2) => {
        if (failedUploads.length > 0) out2.failedUploads = failedUploads;
        return out2;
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
        if (planEncoding === "identity") return planIdentitySlices(body2, wireBudget);
        const { slices: planned, ratio } = planCompressedSlices(body2, readGzipRatio(telemetryDir, planEncoding), wireBudget, planEncoding);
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
        const plainSlice = body2.subarray(slice.s, slice.e);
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
    async function uploadFileMaybeCompressed2(serverUrl, apiKey, namespace, sessionId, body2, timeoutMs, hookSessionId, cwd, parentSessionId, workflowRunId, snapshotQuery, agentMeta, telemetryDir) {
      const plain = Buffer.isBuffer(body2) ? body2 : Buffer.from(String(body2), "utf8");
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
      const out2 = {
        ...sent.result,
        wireBytes: sent.wireBytes,
        plainBytes,
        requests: sent.requests,
        fallback,
        wireEncoding: sent.encoding
      };
      if (sent.blockedByIntermediary) out2.blockedByIntermediary = true;
      return out2;
    }
    var LOCK_FILE_NAME = ".upload.lock";
    var UPLOAD_LOCK_UNREADABLE_GRACE_MS = 2e3;
    function isPidAlive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch (err2) {
        return !(err2 && err2.code === "ESRCH");
      }
    }
    function readUploadLockRecord(lockPath) {
      try {
        const parsed = JSON.parse(fs3.readFileSync(lockPath, "utf8"));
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
        fd = fs3.openSync(lockPath, "wx");
      } catch (err2) {
        const code = err2 && err2.code;
        return code === "EEXIST" || code === "EPERM" || code === "EBUSY" ? "exists" : "error";
      }
      try {
        fs3.writeSync(fd, JSON.stringify({ startedAt: (/* @__PURE__ */ new Date()).toISOString(), pid: process.pid, host: os.hostname() }));
      } catch {
      } finally {
        try {
          fs3.closeSync(fd);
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
        return Date.now() - fs3.statSync(lockPath).mtimeMs >= UPLOAD_LOCK_UNREADABLE_GRACE_MS;
      } catch {
        return true;
      }
    }
    function acquireUploadLock(telemetryDir, staleWindowMs) {
      const lockPath = path2.join(telemetryDir, LOCK_FILE_NAME);
      try {
        fs3.mkdirSync(telemetryDir, { recursive: true });
      } catch {
      }
      let outcome = tryCreateUploadLock(lockPath);
      if (outcome === "exists" && isUploadLockStale(lockPath, staleWindowMs)) {
        try {
          fs3.unlinkSync(lockPath);
        } catch {
        }
        outcome = tryCreateUploadLock(lockPath);
      }
      if (outcome === "exists") return { acquired: false };
      return { acquired: true };
    }
    async function acquireUploadLockWithWait2(telemetryDir, staleWindowMs, maxWaitMs, pollIntervalMs) {
      const startedAt = Date.now();
      const poll = pollIntervalMs > 0 ? pollIntervalMs : 250;
      for (; ; ) {
        if (acquireUploadLock(telemetryDir, staleWindowMs).acquired) {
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
      if (!fs3.existsSync(lockPath)) return "";
      const record = readUploadLockRecord(lockPath);
      if (!record) return "holder unknown (record unreadable)";
      const parts2 = [`pid=${record.pid || "?"}`];
      if (record.host && record.host !== os.hostname()) parts2.push(`host=${record.host}`);
      const age = record.startedAt ? Date.now() - Date.parse(record.startedAt) : NaN;
      parts2.push(isNaN(age) ? "age=?" : `age=${Math.round(age / 1e3)}s`);
      return `holder ${parts2.join(" ")}`;
    }
    function releaseUploadLock2(telemetryDir) {
      try {
        fs3.unlinkSync(path2.join(telemetryDir, LOCK_FILE_NAME));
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
      acquireUploadLock,
      acquireUploadLockWithWait: acquireUploadLockWithWait2,
      describeUploadLockHolder: describeUploadLockHolder2,
      releaseUploadLock: releaseUploadLock2
    };
  }
});

// hook/.claude/telemetry_tool/ndjson-sanitize.js
var require_ndjson_sanitize = __commonJS2({
  "hook/.claude/telemetry_tool/ndjson-sanitize.js"(exports2, module2) {
    "use strict";
    var NEWLINE = 10;
    var SNIPPET_CHARS = 120;
    function sanitizeNdjson2(body2) {
      const dropped = [];
      const kept = [];
      let lineNo = 0;
      let records = 0;
      let offset = 0;
      while (offset < body2.length) {
        const nl = body2.indexOf(NEWLINE, offset);
        const end = nl === -1 ? body2.length : nl;
        const next = nl === -1 ? body2.length : nl + 1;
        lineNo++;
        const text = body2.toString("utf8", offset, end).trim();
        if (text.length === 0) {
          kept.push(body2.subarray(offset, next));
          offset = next;
          continue;
        }
        let reason = null;
        try {
          JSON.parse(text);
        } catch (err2) {
          reason = err2.message;
        }
        if (reason === null) {
          kept.push(body2.subarray(offset, next));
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
      if (dropped.length === 0) return { body: body2, dropped, lines: lineNo, records };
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
  const out2 = [];
  const end = Math.min(base64.length, JPEG_SCAN_MAX_B64_CHARS);
  let acc = 0;
  let bits = 0;
  for (let i2 = 0; i2 < end; i2++) {
    const v = B64_VALUE.get(base64[i2]);
    if (v === void 0) break;
    acc = (acc << 6 | v) & 16777215;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out2.push(acc >> bits & 255);
    }
  }
  return out2;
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
  for (let i2 = 0; i2 < PNG_IHDR.length; i2++) if (b[12 + i2] !== PNG_IHDR[i2]) return null;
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
  if (b.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, i2) => b[i2] === byte)) {
    return pngDimensions(b);
  }
  if (b.length >= 2 && b[0] === 255 && b[1] === 216) return jpegDimensions(b);
  return null;
}
function stubHolder(holder, field, base64) {
  const out2 = {};
  for (const key of Object.keys(holder)) {
    if (STUB_KEYS.has(key)) continue;
    out2[key] = key === field ? "" : holder[key];
  }
  out2.bytes = base64Bytes(base64);
  const dims = imageDimensions(base64);
  if (dims) {
    out2.width = dims.width;
    out2.height = dims.height;
  }
  return out2;
}
function walk(value, parentKey, counter) {
  if (Array.isArray(value)) {
    let out3 = null;
    for (let i2 = 0; i2 < value.length; i2++) {
      const next = walk(value[i2], null, counter);
      if (next !== value[i2]) {
        out3 ??= value.slice();
        out3[i2] = next;
      }
    }
    return out3 ?? value;
  }
  if (!isObject(value)) return value;
  let out2 = null;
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
      out2 ??= { ...value };
      out2[key] = next;
    }
  }
  return out2 ?? value;
}
function stripBinaryPayloads(record) {
  const counter = { stripped: 0 };
  const next = walk(record, null, counter);
  if (counter.stripped === 0) return { record, stripped: 0 };
  return { record: next, stripped: counter.stripped };
}
function readBinaryInfo(holder) {
  if (isNonNegativeInt(holder.bytes)) {
    const info3 = { bytes: holder.bytes };
    if (isPositiveInt(holder.width) && isPositiveInt(holder.height)) {
      info3.width = holder.width;
      info3.height = holder.height;
    }
    return info3;
  }
  const base64 = isNonEmptyString(holder.data) ? holder.data : isNonEmptyString(holder.base64) ? holder.base64 : null;
  if (base64 === null) return null;
  const info2 = { bytes: base64Bytes(base64) };
  const dims = imageDimensions(base64);
  if (dims) {
    info2.width = dims.width;
    info2.height = dims.height;
  }
  return info2;
}
var JPEG_SCAN_MAX_B64_CHARS, STUB_KEYS, B64_ALPHABET, B64_VALUE, PNG_SIGNATURE, PNG_IHDR;
var init_binary_stub = __esm({
  "packages/binary-stub/src/binary-stub.ts"() {
    "use strict";
    JPEG_SCAN_MAX_B64_CHARS = 65536;
    STUB_KEYS = /* @__PURE__ */ new Set(["bytes", "width", "height"]);
    B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    B64_VALUE = new Map(
      Array.from(B64_ALPHABET, (ch, i2) => [ch, i2])
    );
    PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
    PNG_IHDR = [73, 72, 68, 82];
  }
});

// packages/binary-stub/src/index.ts
var src_exports2 = {};
__export2(src_exports2, {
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
var require_binary_stub = __commonJS2({
  "hook/.claude/telemetry_tool/binary-stub.js"(exports2, module2) {
    "use strict";
    var {
      JPEG_SCAN_MAX_B64_CHARS: JPEG_SCAN_MAX_B64_CHARS2,
      stripBinaryPayloads: stripBinaryPayloads2,
      imageDimensions: imageDimensions2,
      readBinaryInfo: readBinaryInfo2
    } = (init_src2(), __toCommonJS2(src_exports2));
    var TRANSCRIPT_NAMESPACES = /* @__PURE__ */ new Set(["claude", "claude-subagent"]);
    var NEWLINE = 10;
    var CR = 13;
    var MARKER = Buffer.from("base64", "utf8");
    function stripNdjsonBinary(buf) {
      if (buf.indexOf(MARKER) === -1) return { body: buf, stripped: 0 };
      const parts2 = [];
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
          parts2.push(replaced);
        } else {
          parts2.push(buf.subarray(offset, next));
        }
        offset = next;
      }
      if (!changed) return { body: buf, stripped: 0 };
      return { body: Buffer.concat(parts2), stripped };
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

// hook/.claude/telemetry_tool/otel-blocked.js
var require_otel_blocked = __commonJS2({
  "hook/.claude/telemetry_tool/otel-blocked.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var OTEL_BLOCKED_FILE = "otel-blocked.json";
    var OTEL_BLOCKED_SCHEMA = 1;
    var BLOCKED_BACKOFF_START_MS = 60 * 60 * 1e3;
    var BLOCKED_BACKOFF_CAP_MS = 24 * 60 * 60 * 1e3;
    var BLOCKED_PER_RUN = 20;
    var BLOCKED_RESPREAD_MIN_MS = 60 * 1e3;
    var BLOCKED_RESPREAD_MAX_MS = 24 * 60 * 60 * 1e3;
    var BLOCKED_GUARD_MAX_BYTES = 1024 * 1024 * 1024;
    var BLOCKED_GUARD_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1e3;
    var BLOCKED_SNIPPET_MAX = 200;
    var BLOCKED_REASON_MAX = 300;
    var BLOCKED_RECOMMENDATION2 = "otel-chunks-blocked";
    function blockedBackoffMs(attempts) {
      const k = Number.isFinite(attempts) && attempts >= 1 ? Math.floor(attempts) : 1;
      return Math.min(BLOCKED_BACKOFF_START_MS * 2 ** Math.min(k - 1, 30), BLOCKED_BACKOFF_CAP_MS);
    }
    function finiteOrNull(v) {
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    }
    function normalizeRecord(key, r) {
      if (!r || typeof r !== "object" || Array.isArray(r)) return null;
      return {
        path: key,
        reason: typeof r.reason === "string" ? r.reason : "",
        status: finiteOrNull(r.status),
        snippet: typeof r.snippet === "string" ? r.snippet : "",
        attempts: finiteOrNull(r.attempts) !== null && r.attempts >= 0 ? Math.floor(r.attempts) : 0,
        firstBlockedAt: finiteOrNull(r.firstBlockedAt),
        nextAttemptAt: finiteOrNull(r.nextAttemptAt),
        sizeBytes: finiteOrNull(r.sizeBytes) !== null && r.sizeBytes >= 0 ? r.sizeBytes : 0
      };
    }
    function normalizeBlockedFile(raw) {
      const out2 = { v: OTEL_BLOCKED_SCHEMA, hookVersion: null, serverUrl: null, records: {} };
      if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.v !== OTEL_BLOCKED_SCHEMA) return out2;
      if (typeof raw.hookVersion === "string") out2.hookVersion = raw.hookVersion;
      if (typeof raw.serverUrl === "string") out2.serverUrl = raw.serverUrl;
      const records = raw.records;
      if (!records || typeof records !== "object" || Array.isArray(records)) return out2;
      for (const [key, r] of Object.entries(records)) {
        const rec = normalizeRecord(key, r);
        if (rec) out2.records[key] = rec;
      }
      return out2;
    }
    function dueBlockedPaths(file, now, limit = BLOCKED_PER_RUN) {
      if (!file || typeof file !== "object" || file.v !== OTEL_BLOCKED_SCHEMA) return [];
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
    function respreadBlocked(file, ctx) {
      const random = typeof ctx.random === "function" ? ctx.random : Math.random;
      const changed = file.hookVersion !== (ctx.hookVersion || null) || file.serverUrl !== ctx.serverUrl;
      const out2 = { v: OTEL_BLOCKED_SCHEMA, hookVersion: ctx.hookVersion || null, serverUrl: ctx.serverUrl, records: {} };
      const keys = Object.keys(file.records).sort();
      for (const key of keys) {
        const rec = { ...file.records[key] };
        if (changed) {
          let r = Number(random());
          if (!Number.isFinite(r) || r < 0) r = 0;
          if (r >= 1) r = 0.999999;
          rec.attempts = 0;
          rec.nextAttemptAt = ctx.now + BLOCKED_RESPREAD_MIN_MS + Math.floor(r * (BLOCKED_RESPREAD_MAX_MS - BLOCKED_RESPREAD_MIN_MS));
        }
        out2.records[key] = rec;
      }
      return { file: out2, respread: changed && keys.length > 0 };
    }
    function recordBlockedAttempt(prev, attempt) {
      const attempts = (prev && Number.isFinite(prev.attempts) && prev.attempts >= 0 ? Math.floor(prev.attempts) : 0) + 1;
      const firstBlockedAt = prev && Number.isFinite(prev.firstBlockedAt) ? prev.firstBlockedAt : attempt.now;
      return {
        path: attempt.path,
        reason: String(attempt.reason || "").slice(0, BLOCKED_REASON_MAX),
        status: typeof attempt.status === "number" && Number.isFinite(attempt.status) ? attempt.status : null,
        snippet: oneLineSnippet(attempt.snippet),
        attempts,
        firstBlockedAt,
        nextAttemptAt: attempt.now + blockedBackoffMs(attempts),
        sizeBytes: typeof attempt.sizeBytes === "number" && attempt.sizeBytes >= 0 ? attempt.sizeBytes : 0
      };
    }
    function oneLineSnippet(s) {
      if (typeof s !== "string" || !s) return "";
      const escaped = s.replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
      return escaped.trim().slice(0, BLOCKED_SNIPPET_MAX);
    }
    function splitMissing(records, existing) {
      const set = existing instanceof Set ? existing : new Set(existing);
      const kept = [];
      const dropped = [];
      for (const key of Object.keys(records).sort()) (set.has(key) ? kept : dropped).push(key);
      return { kept, dropped };
    }
    function diskGuardVictims(records, now) {
      const list = Object.entries(records).map(([key, r]) => ({
        key,
        at: r && Number.isFinite(r.firstBlockedAt) ? r.firstBlockedAt : now,
        size: r && Number.isFinite(r.sizeBytes) && r.sizeBytes > 0 ? r.sizeBytes : 0
      }));
      list.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const victims = [];
      let total = list.reduce((s, x) => s + x.size, 0);
      for (const x of list) {
        const tooOld = now - x.at > BLOCKED_GUARD_MAX_AGE_MS;
        if (!tooOld && total <= BLOCKED_GUARD_MAX_BYTES) break;
        victims.push(x.key);
        total -= x.size;
      }
      return victims;
    }
    function formatMb(bytes) {
      return (bytes / 1024 / 1024).toFixed(1);
    }
    function formatBlockedSummary2(s) {
      let line = `blocked: ${s.count} chunks, ${formatMb(s.bytes)} MB, ${s.attempted} attempted`;
      if (s.deleted > 0) line += `, ${s.deleted} deleted (${formatMb(s.deletedBytes)} MB) — limit reached`;
      if (s.snippet) line += ` — last answer: ${s.snippet}`;
      return line;
    }
    function blockedRecommendationText2(s) {
      if (s.count <= 0 && s.deleted <= 0) return null;
      const parts2 = [];
      if (s.count > 0) {
        parts2.push(`${s.count} OTEL telemetry chunk${s.count === 1 ? "" : "s"} (${formatMb(s.bytes)} MB) ${s.count === 1 ? "is" : "are"} blocked by a proxy or WAF between this machine and Log Hub${s.target ? ` (${s.target})` : ""}; they are retried with a backoff of up to once a day. Ask your network admin to allow Log Hub uploads, see hook.log for the answer that blocked them`);
      }
      if (s.deleted > 0) {
        parts2.push(`${s.deleted} blocked chunk${s.deleted === 1 ? "" : "s"} (${formatMb(s.deletedBytes)} MB) deleted — limit reached (1 GB / 90 days of blocked chunks per repository)`);
      }
      return parts2.join("; ");
    }
    function readOtelBlocked(otelDir) {
      try {
        return normalizeBlockedFile(JSON.parse(fs3.readFileSync(path2.join(otelDir, OTEL_BLOCKED_FILE), "utf8")));
      } catch {
        return normalizeBlockedFile(null);
      }
    }
    function writeOtelBlocked(otelDir, file) {
      const target = path2.join(otelDir, OTEL_BLOCKED_FILE);
      const tmp = `${target}.${process.pid}.tmp`;
      try {
        fs3.writeFileSync(tmp, JSON.stringify(file), "utf8");
        fs3.renameSync(tmp, target);
        return true;
      } catch {
        try {
          fs3.unlinkSync(tmp);
        } catch {
        }
        return false;
      }
    }
    function chunkKey2(sessionId, name2) {
      return `${sessionId}/${name2}`;
    }
    function openBlockedRun2(opts) {
      const now = typeof opts.now === "number" ? opts.now : Date.now();
      const existedOnDisk = fs3.existsSync(path2.join(opts.otelDir, OTEL_BLOCKED_FILE));
      const loaded = readOtelBlocked(opts.otelDir);
      const fileByKey = new Map(opts.chunks.map((c) => [chunkKey2(c.sessionId, c.name), c.filePath]));
      const { dropped } = splitMissing(loaded.records, new Set(fileByKey.keys()));
      for (const key of dropped) delete loaded.records[key];
      const { file, respread } = respreadBlocked(loaded, {
        hookVersion: opts.hookVersion,
        serverUrl: opts.serverUrl,
        now,
        random: opts.random
      });
      const due = new Set(dueBlockedPaths(file, now, BLOCKED_PER_RUN));
      let dirty = respread || dropped.length > 0 || loaded.hookVersion !== file.hookVersion || loaded.serverUrl !== file.serverUrl;
      let attempted = 0;
      let snippet = "";
      return {
        respread,
        droppedMissing: dropped.length,
        /** @param {string} key */
        isRecorded: (key) => Object.prototype.hasOwnProperty.call(file.records, key),
        /** @param {string} key @returns {boolean} true when the chunk must not be attempted this run */
        skip: (key) => Object.prototype.hasOwnProperty.call(file.records, key) && !due.has(key),
        /**
         * @param {string} key
         * @param {{ success: boolean, blockedByIntermediary?: boolean, reason?: string|null,
         *   statusCode?: number|null, snippet?: string }} result
         * @param {number} sizeBytes
         * @returns {boolean} true when the chunk counts in the run's `blocked` bucket
         */
        onResult(key, result, sizeBytes) {
          const had = Object.prototype.hasOwnProperty.call(file.records, key);
          if (had) attempted++;
          if (result && result.success) {
            if (had) {
              delete file.records[key];
              dirty = true;
            }
            return false;
          }
          if (!result || result.blockedByIntermediary !== true) return false;
          file.records[key] = recordBlockedAttempt(had ? file.records[key] : null, {
            path: key,
            reason: result.reason,
            status: result.statusCode,
            snippet: result.snippet,
            sizeBytes,
            now: Date.now()
          });
          if (file.records[key].snippet) snippet = file.records[key].snippet;
          dirty = true;
          return true;
        },
        /**
         * @param {(level: string, message: string) => void} log
         * @returns {{ count: number, bytes: number, attempted: number, deleted: number,
         *   deletedBytes: number, snippet: string, keptPaths: Set<string>, active: boolean }}
         */
        finish(log) {
          let deleted = 0;
          let deletedBytes = 0;
          for (const key of diskGuardVictims(file.records, Date.now())) {
            const rec = file.records[key];
            const filePath = fileByKey.get(key);
            try {
              if (filePath) fs3.unlinkSync(filePath);
            } catch (err2) {
              if (!err2 || err2.code !== "ENOENT") {
                log("warn", `otel blocked: disk guard cannot delete ${key}: ${err2 && err2.message}`);
                continue;
              }
            }
            deleted++;
            deletedBytes += rec.sizeBytes;
            delete file.records[key];
            dirty = true;
            log("warn", `otel blocked: deleted ${key} (${formatMb(rec.sizeBytes)} MB, blocked since ${Number.isFinite(rec.firstBlockedAt) ? new Date(rec.firstBlockedAt).toISOString() : "unknown"}) — disk guard limit reached (1 GB / 90 days of blocked chunks)`);
          }
          const keys = Object.keys(file.records);
          if (dirty && (existedOnDisk || keys.length > 0)) writeOtelBlocked(opts.otelDir, file);
          const keptPaths = /* @__PURE__ */ new Set();
          let bytes = 0;
          for (const key of keys) {
            bytes += file.records[key].sizeBytes;
            const p = fileByKey.get(key);
            if (p) keptPaths.add(p);
            if (!snippet && file.records[key].snippet) snippet = file.records[key].snippet;
          }
          return {
            count: keys.length,
            bytes,
            attempted,
            deleted,
            deletedBytes,
            snippet,
            keptPaths,
            active: existedOnDisk || keys.length > 0 || deleted > 0
          };
        }
      };
    }
    module2.exports = {
      OTEL_BLOCKED_FILE,
      OTEL_BLOCKED_SCHEMA,
      BLOCKED_BACKOFF_START_MS,
      BLOCKED_BACKOFF_CAP_MS,
      BLOCKED_PER_RUN,
      BLOCKED_RESPREAD_MIN_MS,
      BLOCKED_RESPREAD_MAX_MS,
      BLOCKED_GUARD_MAX_BYTES,
      BLOCKED_GUARD_MAX_AGE_MS,
      BLOCKED_RECOMMENDATION: BLOCKED_RECOMMENDATION2,
      blockedBackoffMs,
      normalizeBlockedFile,
      dueBlockedPaths,
      respreadBlocked,
      recordBlockedAttempt,
      oneLineSnippet,
      splitMissing,
      diskGuardVictims,
      formatBlockedSummary: formatBlockedSummary2,
      blockedRecommendationText: blockedRecommendationText2,
      readOtelBlocked,
      writeOtelBlocked,
      chunkKey: chunkKey2,
      openBlockedRun: openBlockedRun2
    };
  }
});

// hook/.claude/telemetry_tool/append-upload.js
var require_append_upload = __commonJS2({
  "hook/.claude/telemetry_tool/append-upload.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var path2 = require("path");
    var { hookLog: hookLog2 } = require_hook_log();
    var { sanitizeNdjson: sanitizeNdjson2 } = require_ndjson_sanitize();
    var { stripUploadBody: stripUploadBody2 } = require_binary_stub();
    var {
      MANIFEST_V2_NAME: MANIFEST_V2_NAME2,
      appendStateOf,
      failedUploadManifestKeys,
      paramsSha256: paramsSha2562,
      readManifestV2: readManifestV22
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
      } catch (err2) {
        hookLog2(
          HOOK_FILE2,
          ctx && ctx.hookSessionId,
          "error",
          `${ctx && ctx.manifestKey}: append upload threw: ${err2 && err2.message}`,
          ctx && ctx.cwd
        );
        return { kind: "full-needed", reason: "error" };
      }
    }
    function appendStateForEntry2(entry, currentParamsSha256) {
      if (!entry || entry.paramsSha256 !== currentParamsSha256) return null;
      return appendStateOf(entry);
    }
    function readScopedAppendState2(telemetryDir, sessionId) {
      try {
        const entry = readManifestV22(path2.join(telemetryDir, MANIFEST_V2_NAME2)).get(`claude/${sessionId}.jsonl`);
        return appendStateForEntry2(entry, paramsSha2562({ type: "claude", sessionId }));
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
      appendStateForEntry: appendStateForEntry2,
      readScopedAppendState: readScopedAppendState2,
      failedUploadsIncludeKey: failedUploadsIncludeKey2,
      formatAppendResultLine: formatAppendResultLine2,
      formatAppendFallbackLine: formatAppendFallbackLine2
    };
  }
});

// hook/.claude/telemetry_tool/safe-spawn.js
var require_safe_spawn = __commonJS2({
  "hook/.claude/telemetry_tool/safe-spawn.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var MINIMAL_ENV_KEYS = ["PATH", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "PATHEXT", "ComSpec"];
    function minimalEnv2(env = process.env) {
      const out2 = {};
      const lower = new Map(Object.keys(env).map((k) => [k.toLowerCase(), k]));
      for (const key of MINIMAL_ENV_KEYS) {
        const actual = lower.get(key.toLowerCase());
        if (actual !== void 0 && typeof env[actual] === "string") out2[key] = env[actual];
      }
      return out2;
    }
    var CMD_UNSAFE_RE = /["%!\r\n\0]/;
    function quoteForCmd(value) {
      return `"${value}"`;
    }
    function resolveWindowsCommand(command, env) {
      const exts = String(env.PATHEXT || env.Pathext || ".COM;.EXE;.BAT;.CMD").split(";").map((e) => e.trim().toLowerCase()).filter(Boolean);
      const hasExt = path2.win32.extname(command) !== "";
      const candidatesFor = (base) => hasExt ? [base] : exts.map((e) => base + e);
      const isFile = (p) => {
        try {
          return fs3.statSync(p).isFile();
        } catch {
          return false;
        }
      };
      if (/[\\/]/.test(command) || path2.win32.isAbsolute(command)) {
        return candidatesFor(command).find(isFile) || null;
      }
      const dirs = String(env.PATH || env.Path || "").split(";").map((d) => d.trim().replace(/^"|"$/g, "")).filter(Boolean);
      for (const dir of dirs) {
        const hit = candidatesFor(path2.win32.join(dir, command)).find(isFile);
        if (hit) return hit;
      }
      return null;
    }
    function resolveSpawn2(command, args2, opts = {}) {
      const env = opts.env || process.env;
      const platform = opts.platform || process.platform;
      if (typeof command !== "string" || !command.trim()) return null;
      const argv = (Array.isArray(args2) ? args2 : []).map((a) => String(a));
      if (platform !== "win32") return { file: command, args: argv, options: {} };
      const resolved = resolveWindowsCommand(command.trim(), env);
      if (!resolved) return null;
      const ext = path2.win32.extname(resolved).toLowerCase();
      if (ext === ".exe" || ext === ".com") return { file: resolved, args: argv, options: {} };
      if (ext !== ".cmd" && ext !== ".bat") return null;
      if (CMD_UNSAFE_RE.test(resolved) || argv.some((a) => CMD_UNSAFE_RE.test(a))) return null;
      const commandLine = [quoteForCmd(resolved), ...argv.map(quoteForCmd)].join(" ");
      return {
        file: env.ComSpec || env.COMSPEC || "cmd.exe",
        args: ["/d", "/s", "/c", `"${commandLine}"`],
        options: { windowsVerbatimArguments: true }
      };
    }
    module2.exports = { MINIMAL_ENV_KEYS, minimalEnv: minimalEnv2, resolveSpawn: resolveSpawn2, resolveWindowsCommand };
  }
});

// hook/.claude/telemetry_tool/harness-state.js
var require_harness_state = __commonJS2({
  "hook/.claude/telemetry_tool/harness-state.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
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
        const parsed = JSON.parse(fs3.readFileSync(harnessStatePath(workDir), "utf8"));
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
        fs3.mkdirSync(workDir, { recursive: true });
        const doc = {
          version: HARNESS_STATE_VERSION,
          knownSnapshotIds: state.knownSnapshotIds,
          sessionSnapshots: state.sessionSnapshots,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        fs3.writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n", "utf8");
        fs3.renameSync(tmp, target);
        return true;
      } catch {
        try {
          fs3.unlinkSync(tmp);
        } catch {
        }
        return false;
      }
    }
    function readKnownSnapshots2(workDir) {
      return readState(workDir).knownSnapshotIds;
    }
    function rememberSnapshot2(workDir, snapshotId) {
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
    function recordSessionSnapshot2(workDir, sessionId, snapshotId) {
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
    function readSessionSnapshot(workDir, sessionId) {
      const id = readState(workDir).sessionSnapshots[sessionId];
      return typeof id === "string" ? id : null;
    }
    module2.exports = {
      HARNESS_STATE_FILE,
      HARNESS_STATE_VERSION,
      HARNESS_KNOWN_SNAPSHOTS_MAX,
      harnessStatePath,
      readKnownSnapshots: readKnownSnapshots2,
      rememberSnapshot: rememberSnapshot2,
      forgetSnapshot: forgetSnapshot2,
      recordSessionSnapshot: recordSessionSnapshot2,
      readSessionSnapshot
    };
  }
});

// hook/node_modules/js-yaml/lib/common.js
var require_common = __commonJS2({
  "hook/node_modules/js-yaml/lib/common.js"(exports2, module2) {
    "use strict";
    function isNothing(subject) {
      return typeof subject === "undefined" || subject === null;
    }
    function isObject2(subject) {
      return typeof subject === "object" && subject !== null;
    }
    function toArray(sequence) {
      if (Array.isArray(sequence)) return sequence;
      else if (isNothing(sequence)) return [];
      return [sequence];
    }
    function extend(target, source) {
      if (source) {
        const sourceKeys = Object.keys(source);
        for (let index = 0, length = sourceKeys.length; index < length; index += 1) {
          const key = sourceKeys[index];
          target[key] = source[key];
        }
      }
      return target;
    }
    function repeat(string, count) {
      let result = "";
      for (let cycle = 0; cycle < count; cycle += 1) {
        result += string;
      }
      return result;
    }
    function isNegativeZero(number) {
      return number === 0 && Number.NEGATIVE_INFINITY === 1 / number;
    }
    module2.exports.isNothing = isNothing;
    module2.exports.isObject = isObject2;
    module2.exports.toArray = toArray;
    module2.exports.repeat = repeat;
    module2.exports.isNegativeZero = isNegativeZero;
    module2.exports.extend = extend;
  }
});

// hook/node_modules/js-yaml/lib/exception.js
var require_exception = __commonJS2({
  "hook/node_modules/js-yaml/lib/exception.js"(exports2, module2) {
    "use strict";
    function formatError(exception, compact) {
      let where = "";
      const message = exception.reason || "(unknown reason)";
      if (!exception.mark) return message;
      if (exception.mark.name) {
        where += 'in "' + exception.mark.name + '" ';
      }
      where += "(" + (exception.mark.line + 1) + ":" + (exception.mark.column + 1) + ")";
      if (!compact && exception.mark.snippet) {
        where += "\n\n" + exception.mark.snippet;
      }
      return message + " " + where;
    }
    function YAMLException(reason, mark) {
      Error.call(this);
      this.name = "YAMLException";
      this.reason = reason;
      this.mark = mark;
      this.message = formatError(this, false);
      if (Error.captureStackTrace) {
        Error.captureStackTrace(this, this.constructor);
      } else {
        this.stack = new Error().stack || "";
      }
    }
    YAMLException.prototype = Object.create(Error.prototype);
    YAMLException.prototype.constructor = YAMLException;
    YAMLException.prototype.toString = function toString(compact) {
      return this.name + ": " + formatError(this, compact);
    };
    module2.exports = YAMLException;
  }
});

// hook/node_modules/js-yaml/lib/snippet.js
var require_snippet = __commonJS2({
  "hook/node_modules/js-yaml/lib/snippet.js"(exports2, module2) {
    "use strict";
    var common = require_common();
    function getLine(buffer, lineStart, lineEnd, position, maxLineLength) {
      let head = "";
      let tail = "";
      const maxHalfLength = Math.floor(maxLineLength / 2) - 1;
      if (position - lineStart > maxHalfLength) {
        head = " ... ";
        lineStart = position - maxHalfLength + head.length;
      }
      if (lineEnd - position > maxHalfLength) {
        tail = " ...";
        lineEnd = position + maxHalfLength - tail.length;
      }
      return {
        str: head + buffer.slice(lineStart, lineEnd).replace(/\t/g, "→") + tail,
        pos: position - lineStart + head.length
        // relative position
      };
    }
    function padStart(string, max) {
      return common.repeat(" ", max - string.length) + string;
    }
    function makeSnippet(mark, options) {
      options = Object.create(options || null);
      if (!mark.buffer) return null;
      if (!options.maxLength) options.maxLength = 79;
      if (typeof options.indent !== "number") options.indent = 1;
      if (typeof options.linesBefore !== "number") options.linesBefore = 3;
      if (typeof options.linesAfter !== "number") options.linesAfter = 2;
      const re = /\r?\n|\r|\0/g;
      const lineStarts = [0];
      const lineEnds = [];
      let match;
      let foundLineNo = -1;
      while (match = re.exec(mark.buffer)) {
        lineEnds.push(match.index);
        lineStarts.push(match.index + match[0].length);
        if (mark.position <= match.index && foundLineNo < 0) {
          foundLineNo = lineStarts.length - 2;
        }
      }
      if (foundLineNo < 0) foundLineNo = lineStarts.length - 1;
      let result = "";
      const lineNoLength = Math.min(mark.line + options.linesAfter, lineEnds.length).toString().length;
      const maxLineLength = options.maxLength - (options.indent + lineNoLength + 3);
      for (let i2 = 1; i2 <= options.linesBefore; i2++) {
        if (foundLineNo - i2 < 0) break;
        const line2 = getLine(
          mark.buffer,
          lineStarts[foundLineNo - i2],
          lineEnds[foundLineNo - i2],
          mark.position - (lineStarts[foundLineNo] - lineStarts[foundLineNo - i2]),
          maxLineLength
        );
        result = common.repeat(" ", options.indent) + padStart((mark.line - i2 + 1).toString(), lineNoLength) + " | " + line2.str + "\n" + result;
      }
      const line = getLine(mark.buffer, lineStarts[foundLineNo], lineEnds[foundLineNo], mark.position, maxLineLength);
      result += common.repeat(" ", options.indent) + padStart((mark.line + 1).toString(), lineNoLength) + " | " + line.str + "\n";
      result += common.repeat("-", options.indent + lineNoLength + 3 + line.pos) + "^\n";
      for (let i2 = 1; i2 <= options.linesAfter; i2++) {
        if (foundLineNo + i2 >= lineEnds.length) break;
        const line2 = getLine(
          mark.buffer,
          lineStarts[foundLineNo + i2],
          lineEnds[foundLineNo + i2],
          mark.position - (lineStarts[foundLineNo] - lineStarts[foundLineNo + i2]),
          maxLineLength
        );
        result += common.repeat(" ", options.indent) + padStart((mark.line + i2 + 1).toString(), lineNoLength) + " | " + line2.str + "\n";
      }
      return result.replace(/\n$/, "");
    }
    module2.exports = makeSnippet;
  }
});

// hook/node_modules/js-yaml/lib/type.js
var require_type = __commonJS2({
  "hook/node_modules/js-yaml/lib/type.js"(exports2, module2) {
    "use strict";
    var YAMLException = require_exception();
    var TYPE_CONSTRUCTOR_OPTIONS = [
      "kind",
      "multi",
      "resolve",
      "construct",
      "instanceOf",
      "predicate",
      "represent",
      "representName",
      "defaultStyle",
      "styleAliases"
    ];
    var YAML_NODE_KINDS = [
      "scalar",
      "sequence",
      "mapping"
    ];
    function compileStyleAliases(map) {
      const result = {};
      if (map !== null) {
        Object.keys(map).forEach(function(style) {
          map[style].forEach(function(alias) {
            result[String(alias)] = style;
          });
        });
      }
      return result;
    }
    function Type(tag, options) {
      options = options || {};
      Object.keys(options).forEach(function(name2) {
        if (TYPE_CONSTRUCTOR_OPTIONS.indexOf(name2) === -1) {
          throw new YAMLException('Unknown option "' + name2 + '" is met in definition of "' + tag + '" YAML type.');
        }
      });
      this.options = options;
      this.tag = tag;
      this.kind = options["kind"] || null;
      this.resolve = options["resolve"] || function() {
        return true;
      };
      this.construct = options["construct"] || function(data) {
        return data;
      };
      this.instanceOf = options["instanceOf"] || null;
      this.predicate = options["predicate"] || null;
      this.represent = options["represent"] || null;
      this.representName = options["representName"] || null;
      this.defaultStyle = options["defaultStyle"] || null;
      this.multi = options["multi"] || false;
      this.styleAliases = compileStyleAliases(options["styleAliases"] || null);
      if (YAML_NODE_KINDS.indexOf(this.kind) === -1) {
        throw new YAMLException('Unknown kind "' + this.kind + '" is specified for "' + tag + '" YAML type.');
      }
    }
    module2.exports = Type;
  }
});

// hook/node_modules/js-yaml/lib/schema.js
var require_schema = __commonJS2({
  "hook/node_modules/js-yaml/lib/schema.js"(exports2, module2) {
    "use strict";
    var YAMLException = require_exception();
    var Type = require_type();
    function compileList(schema, name2) {
      const result = [];
      schema[name2].forEach(function(currentType) {
        let newIndex = result.length;
        result.forEach(function(previousType, previousIndex) {
          if (previousType.tag === currentType.tag && previousType.kind === currentType.kind && previousType.multi === currentType.multi) {
            newIndex = previousIndex;
          }
        });
        result[newIndex] = currentType;
      });
      return result;
    }
    function compileMap() {
      const result = {
        scalar: {},
        sequence: {},
        mapping: {},
        fallback: {},
        multi: {
          scalar: [],
          sequence: [],
          mapping: [],
          fallback: []
        }
      };
      function collectType(type) {
        if (type.multi) {
          result.multi[type.kind].push(type);
          result.multi["fallback"].push(type);
        } else {
          result[type.kind][type.tag] = result["fallback"][type.tag] = type;
        }
      }
      for (let index = 0, length = arguments.length; index < length; index += 1) {
        arguments[index].forEach(collectType);
      }
      return result;
    }
    function Schema(definition) {
      return this.extend(definition);
    }
    Schema.prototype.extend = function extend(definition) {
      let implicit = [];
      let explicit = [];
      if (definition instanceof Type) {
        explicit.push(definition);
      } else if (Array.isArray(definition)) {
        explicit = explicit.concat(definition);
      } else if (definition && (Array.isArray(definition.implicit) || Array.isArray(definition.explicit))) {
        if (definition.implicit) implicit = implicit.concat(definition.implicit);
        if (definition.explicit) explicit = explicit.concat(definition.explicit);
      } else {
        throw new YAMLException("Schema.extend argument should be a Type, [ Type ], or a schema definition ({ implicit: [...], explicit: [...] })");
      }
      implicit.forEach(function(type) {
        if (!(type instanceof Type)) {
          throw new YAMLException("Specified list of YAML types (or a single Type object) contains a non-Type object.");
        }
        if (type.loadKind && type.loadKind !== "scalar") {
          throw new YAMLException("There is a non-scalar type in the implicit list of a schema. Implicit resolving of such types is not supported.");
        }
        if (type.multi) {
          throw new YAMLException("There is a multi type in the implicit list of a schema. Multi tags can only be listed as explicit.");
        }
      });
      explicit.forEach(function(type) {
        if (!(type instanceof Type)) {
          throw new YAMLException("Specified list of YAML types (or a single Type object) contains a non-Type object.");
        }
      });
      const result = Object.create(Schema.prototype);
      result.implicit = (this.implicit || []).concat(implicit);
      result.explicit = (this.explicit || []).concat(explicit);
      result.compiledImplicit = compileList(result, "implicit");
      result.compiledExplicit = compileList(result, "explicit");
      result.compiledTypeMap = compileMap(result.compiledImplicit, result.compiledExplicit);
      return result;
    };
    module2.exports = Schema;
  }
});

// hook/node_modules/js-yaml/lib/type/str.js
var require_str = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/str.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    module2.exports = new Type("tag:yaml.org,2002:str", {
      kind: "scalar",
      construct: function(data) {
        return data !== null ? data : "";
      }
    });
  }
});

// hook/node_modules/js-yaml/lib/type/seq.js
var require_seq = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/seq.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    module2.exports = new Type("tag:yaml.org,2002:seq", {
      kind: "sequence",
      construct: function(data) {
        return data !== null ? data : [];
      }
    });
  }
});

// hook/node_modules/js-yaml/lib/type/map.js
var require_map = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/map.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    module2.exports = new Type("tag:yaml.org,2002:map", {
      kind: "mapping",
      construct: function(data) {
        return data !== null ? data : {};
      }
    });
  }
});

// hook/node_modules/js-yaml/lib/schema/failsafe.js
var require_failsafe = __commonJS2({
  "hook/node_modules/js-yaml/lib/schema/failsafe.js"(exports2, module2) {
    "use strict";
    var Schema = require_schema();
    module2.exports = new Schema({
      explicit: [
        require_str(),
        require_seq(),
        require_map()
      ]
    });
  }
});

// hook/node_modules/js-yaml/lib/type/null.js
var require_null = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/null.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    function resolveYamlNull(data) {
      if (data === null) return true;
      const max = data.length;
      return max === 1 && data === "~" || max === 4 && (data === "null" || data === "Null" || data === "NULL");
    }
    function constructYamlNull() {
      return null;
    }
    function isNull(object) {
      return object === null;
    }
    module2.exports = new Type("tag:yaml.org,2002:null", {
      kind: "scalar",
      resolve: resolveYamlNull,
      construct: constructYamlNull,
      predicate: isNull,
      represent: {
        canonical: function() {
          return "~";
        },
        lowercase: function() {
          return "null";
        },
        uppercase: function() {
          return "NULL";
        },
        camelcase: function() {
          return "Null";
        },
        empty: function() {
          return "";
        }
      },
      defaultStyle: "lowercase"
    });
  }
});

// hook/node_modules/js-yaml/lib/type/bool.js
var require_bool = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/bool.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    function resolveYamlBoolean(data) {
      if (data === null) return false;
      const max = data.length;
      return max === 4 && (data === "true" || data === "True" || data === "TRUE") || max === 5 && (data === "false" || data === "False" || data === "FALSE");
    }
    function constructYamlBoolean(data) {
      return data === "true" || data === "True" || data === "TRUE";
    }
    function isBoolean(object) {
      return Object.prototype.toString.call(object) === "[object Boolean]";
    }
    module2.exports = new Type("tag:yaml.org,2002:bool", {
      kind: "scalar",
      resolve: resolveYamlBoolean,
      construct: constructYamlBoolean,
      predicate: isBoolean,
      represent: {
        lowercase: function(object) {
          return object ? "true" : "false";
        },
        uppercase: function(object) {
          return object ? "TRUE" : "FALSE";
        },
        camelcase: function(object) {
          return object ? "True" : "False";
        }
      },
      defaultStyle: "lowercase"
    });
  }
});

// hook/node_modules/js-yaml/lib/type/int.js
var require_int = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/int.js"(exports2, module2) {
    "use strict";
    var common = require_common();
    var Type = require_type();
    function isHexCode(c) {
      return c >= 48 && c <= 57 || c >= 65 && c <= 70 || c >= 97 && c <= 102;
    }
    function isOctCode(c) {
      return c >= 48 && c <= 55;
    }
    function isDecCode(c) {
      return c >= 48 && c <= 57;
    }
    function resolveYamlInteger(data) {
      if (data === null) return false;
      const max = data.length;
      let index = 0;
      let hasDigits = false;
      if (!max) return false;
      let ch = data[index];
      if (ch === "-" || ch === "+") {
        ch = data[++index];
      }
      if (ch === "0") {
        if (index + 1 === max) return true;
        ch = data[++index];
        if (ch === "b") {
          index++;
          for (; index < max; index++) {
            ch = data[index];
            if (ch !== "0" && ch !== "1") return false;
            hasDigits = true;
          }
          return hasDigits && isFinite(parseYamlInteger(data));
        }
        if (ch === "x") {
          index++;
          for (; index < max; index++) {
            if (!isHexCode(data.charCodeAt(index))) return false;
            hasDigits = true;
          }
          return hasDigits && isFinite(parseYamlInteger(data));
        }
        if (ch === "o") {
          index++;
          for (; index < max; index++) {
            if (!isOctCode(data.charCodeAt(index))) return false;
            hasDigits = true;
          }
          return hasDigits && isFinite(parseYamlInteger(data));
        }
      }
      for (; index < max; index++) {
        if (!isDecCode(data.charCodeAt(index))) {
          return false;
        }
        hasDigits = true;
      }
      if (!hasDigits) return false;
      return isFinite(parseYamlInteger(data));
    }
    function parseYamlInteger(data) {
      let value = data;
      let sign = 1;
      let ch = value[0];
      if (ch === "-" || ch === "+") {
        if (ch === "-") sign = -1;
        value = value.slice(1);
        ch = value[0];
      }
      if (value === "0") return 0;
      if (ch === "0") {
        if (value[1] === "b") return sign * parseInt(value.slice(2), 2);
        if (value[1] === "x") return sign * parseInt(value.slice(2), 16);
        if (value[1] === "o") return sign * parseInt(value.slice(2), 8);
      }
      return sign * parseInt(value, 10);
    }
    function constructYamlInteger(data) {
      return parseYamlInteger(data);
    }
    function isInteger(object) {
      return Object.prototype.toString.call(object) === "[object Number]" && (object % 1 === 0 && !common.isNegativeZero(object));
    }
    module2.exports = new Type("tag:yaml.org,2002:int", {
      kind: "scalar",
      resolve: resolveYamlInteger,
      construct: constructYamlInteger,
      predicate: isInteger,
      represent: {
        binary: function(obj) {
          return obj >= 0 ? "0b" + obj.toString(2) : "-0b" + obj.toString(2).slice(1);
        },
        octal: function(obj) {
          return obj >= 0 ? "0o" + obj.toString(8) : "-0o" + obj.toString(8).slice(1);
        },
        decimal: function(obj) {
          return obj.toString(10);
        },
        hexadecimal: function(obj) {
          return obj >= 0 ? "0x" + obj.toString(16).toUpperCase() : "-0x" + obj.toString(16).toUpperCase().slice(1);
        }
      },
      defaultStyle: "decimal",
      styleAliases: {
        binary: [2, "bin"],
        octal: [8, "oct"],
        decimal: [10, "dec"],
        hexadecimal: [16, "hex"]
      }
    });
  }
});

// hook/node_modules/js-yaml/lib/type/float.js
var require_float = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/float.js"(exports2, module2) {
    "use strict";
    var common = require_common();
    var Type = require_type();
    var YAML_FLOAT_PATTERN = new RegExp(
      // 2.5e4, 2.5 and integers
      "^(?:[-+]?(?:[0-9]+)(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?|\\.[0-9]+(?:[eE][-+]?[0-9]+)?|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$"
    );
    var YAML_FLOAT_SPECIAL_PATTERN = new RegExp(
      "^(?:[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$"
    );
    function resolveYamlFloat(data) {
      if (data === null) return false;
      if (!YAML_FLOAT_PATTERN.test(data)) {
        return false;
      }
      if (isFinite(parseFloat(data, 10))) {
        return true;
      }
      return YAML_FLOAT_SPECIAL_PATTERN.test(data);
    }
    function constructYamlFloat(data) {
      let value = data.toLowerCase();
      const sign = value[0] === "-" ? -1 : 1;
      if ("+-".indexOf(value[0]) >= 0) {
        value = value.slice(1);
      }
      if (value === ".inf") {
        return sign === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
      } else if (value === ".nan") {
        return NaN;
      }
      return sign * parseFloat(value, 10);
    }
    var SCIENTIFIC_WITHOUT_DOT = /^[-+]?[0-9]+e/;
    function representYamlFloat(object, style) {
      if (isNaN(object)) {
        switch (style) {
          case "lowercase":
            return ".nan";
          case "uppercase":
            return ".NAN";
          case "camelcase":
            return ".NaN";
        }
      } else if (Number.POSITIVE_INFINITY === object) {
        switch (style) {
          case "lowercase":
            return ".inf";
          case "uppercase":
            return ".INF";
          case "camelcase":
            return ".Inf";
        }
      } else if (Number.NEGATIVE_INFINITY === object) {
        switch (style) {
          case "lowercase":
            return "-.inf";
          case "uppercase":
            return "-.INF";
          case "camelcase":
            return "-.Inf";
        }
      } else if (common.isNegativeZero(object)) {
        return "-0.0";
      }
      const res = object.toString(10);
      return SCIENTIFIC_WITHOUT_DOT.test(res) ? res.replace("e", ".e") : res;
    }
    function isFloat(object) {
      return Object.prototype.toString.call(object) === "[object Number]" && (object % 1 !== 0 || common.isNegativeZero(object));
    }
    module2.exports = new Type("tag:yaml.org,2002:float", {
      kind: "scalar",
      resolve: resolveYamlFloat,
      construct: constructYamlFloat,
      predicate: isFloat,
      represent: representYamlFloat,
      defaultStyle: "lowercase"
    });
  }
});

// hook/node_modules/js-yaml/lib/schema/json.js
var require_json = __commonJS2({
  "hook/node_modules/js-yaml/lib/schema/json.js"(exports2, module2) {
    "use strict";
    module2.exports = require_failsafe().extend({
      implicit: [
        require_null(),
        require_bool(),
        require_int(),
        require_float()
      ]
    });
  }
});

// hook/node_modules/js-yaml/lib/schema/core.js
var require_core = __commonJS2({
  "hook/node_modules/js-yaml/lib/schema/core.js"(exports2, module2) {
    "use strict";
    module2.exports = require_json();
  }
});

// hook/node_modules/js-yaml/lib/type/timestamp.js
var require_timestamp = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/timestamp.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    var YAML_DATE_REGEXP = new RegExp(
      "^([0-9][0-9][0-9][0-9])-([0-9][0-9])-([0-9][0-9])$"
    );
    var YAML_TIMESTAMP_REGEXP = new RegExp(
      "^([0-9][0-9][0-9][0-9])-([0-9][0-9]?)-([0-9][0-9]?)(?:[Tt]|[ \\t]+)([0-9][0-9]?):([0-9][0-9]):([0-9][0-9])(?:\\.([0-9]*))?(?:[ \\t]*(Z|([-+])([0-9][0-9]?)(?::([0-9][0-9]))?))?$"
    );
    function resolveYamlTimestamp(data) {
      if (data === null) return false;
      if (YAML_DATE_REGEXP.exec(data) !== null) return true;
      if (YAML_TIMESTAMP_REGEXP.exec(data) !== null) return true;
      return false;
    }
    function constructYamlTimestamp(data) {
      let fraction = 0;
      let delta = null;
      let match = YAML_DATE_REGEXP.exec(data);
      if (match === null) match = YAML_TIMESTAMP_REGEXP.exec(data);
      if (match === null) throw new Error("Date resolve error");
      const year = +match[1];
      const month = +match[2] - 1;
      const day = +match[3];
      if (!match[4]) {
        return new Date(Date.UTC(year, month, day));
      }
      const hour = +match[4];
      const minute = +match[5];
      const second = +match[6];
      if (match[7]) {
        fraction = match[7].slice(0, 3);
        while (fraction.length < 3) {
          fraction += "0";
        }
        fraction = +fraction;
      }
      if (match[9]) {
        const tzHour = +match[10];
        const tzMinute = +(match[11] || 0);
        delta = (tzHour * 60 + tzMinute) * 6e4;
        if (match[9] === "-") delta = -delta;
      }
      const date = new Date(Date.UTC(year, month, day, hour, minute, second, fraction));
      if (delta) date.setTime(date.getTime() - delta);
      return date;
    }
    function representYamlTimestamp(object) {
      return object.toISOString();
    }
    module2.exports = new Type("tag:yaml.org,2002:timestamp", {
      kind: "scalar",
      resolve: resolveYamlTimestamp,
      construct: constructYamlTimestamp,
      instanceOf: Date,
      represent: representYamlTimestamp
    });
  }
});

// hook/node_modules/js-yaml/lib/type/merge.js
var require_merge = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/merge.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    function resolveYamlMerge(data) {
      return data === "<<" || data === null;
    }
    module2.exports = new Type("tag:yaml.org,2002:merge", {
      kind: "scalar",
      resolve: resolveYamlMerge
    });
  }
});

// hook/node_modules/js-yaml/lib/type/binary.js
var require_binary = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/binary.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    var BASE64_MAP = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=\n\r";
    function resolveYamlBinary(data) {
      if (data === null) return false;
      let bitlen = 0;
      const max = data.length;
      const map = BASE64_MAP;
      for (let idx = 0; idx < max; idx++) {
        const code = map.indexOf(data.charAt(idx));
        if (code > 64) continue;
        if (code < 0) return false;
        bitlen += 6;
      }
      return bitlen % 8 === 0;
    }
    function constructYamlBinary(data) {
      const input = data.replace(/[\r\n=]/g, "");
      const max = input.length;
      const map = BASE64_MAP;
      let bits = 0;
      const result = [];
      for (let idx = 0; idx < max; idx++) {
        if (idx % 4 === 0 && idx) {
          result.push(bits >> 16 & 255);
          result.push(bits >> 8 & 255);
          result.push(bits & 255);
        }
        bits = bits << 6 | map.indexOf(input.charAt(idx));
      }
      const tailbits = max % 4 * 6;
      if (tailbits === 0) {
        result.push(bits >> 16 & 255);
        result.push(bits >> 8 & 255);
        result.push(bits & 255);
      } else if (tailbits === 18) {
        result.push(bits >> 10 & 255);
        result.push(bits >> 2 & 255);
      } else if (tailbits === 12) {
        result.push(bits >> 4 & 255);
      }
      return new Uint8Array(result);
    }
    function representYamlBinary(object) {
      let result = "";
      let bits = 0;
      const max = object.length;
      const map = BASE64_MAP;
      for (let idx = 0; idx < max; idx++) {
        if (idx % 3 === 0 && idx) {
          result += map[bits >> 18 & 63];
          result += map[bits >> 12 & 63];
          result += map[bits >> 6 & 63];
          result += map[bits & 63];
        }
        bits = (bits << 8) + object[idx];
      }
      const tail = max % 3;
      if (tail === 0) {
        result += map[bits >> 18 & 63];
        result += map[bits >> 12 & 63];
        result += map[bits >> 6 & 63];
        result += map[bits & 63];
      } else if (tail === 2) {
        result += map[bits >> 10 & 63];
        result += map[bits >> 4 & 63];
        result += map[bits << 2 & 63];
        result += map[64];
      } else if (tail === 1) {
        result += map[bits >> 2 & 63];
        result += map[bits << 4 & 63];
        result += map[64];
        result += map[64];
      }
      return result;
    }
    function isBinary(obj) {
      return Object.prototype.toString.call(obj) === "[object Uint8Array]";
    }
    module2.exports = new Type("tag:yaml.org,2002:binary", {
      kind: "scalar",
      resolve: resolveYamlBinary,
      construct: constructYamlBinary,
      predicate: isBinary,
      represent: representYamlBinary
    });
  }
});

// hook/node_modules/js-yaml/lib/type/omap.js
var require_omap = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/omap.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    var _hasOwnProperty = Object.prototype.hasOwnProperty;
    var _toString = Object.prototype.toString;
    function resolveYamlOmap(data) {
      if (data === null) return true;
      const objectKeys = {};
      const object = data;
      for (let index = 0, length = object.length; index < length; index += 1) {
        const pair = object[index];
        let pairHasKey = false;
        if (_toString.call(pair) !== "[object Object]") return false;
        let pairKey;
        for (pairKey in pair) {
          if (_hasOwnProperty.call(pair, pairKey)) {
            if (!pairHasKey) pairHasKey = true;
            else return false;
          }
        }
        if (!pairHasKey) return false;
        if (_hasOwnProperty.call(objectKeys, pairKey)) return false;
        Object.defineProperty(objectKeys, pairKey, { value: true });
      }
      return true;
    }
    function constructYamlOmap(data) {
      return data !== null ? data : [];
    }
    module2.exports = new Type("tag:yaml.org,2002:omap", {
      kind: "sequence",
      resolve: resolveYamlOmap,
      construct: constructYamlOmap
    });
  }
});

// hook/node_modules/js-yaml/lib/type/pairs.js
var require_pairs = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/pairs.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    var _toString = Object.prototype.toString;
    function resolveYamlPairs(data) {
      if (data === null) return true;
      const object = data;
      const result = new Array(object.length);
      for (let index = 0, length = object.length; index < length; index += 1) {
        const pair = object[index];
        if (_toString.call(pair) !== "[object Object]") return false;
        const keys = Object.keys(pair);
        if (keys.length !== 1) return false;
        result[index] = [keys[0], pair[keys[0]]];
      }
      return true;
    }
    function constructYamlPairs(data) {
      if (data === null) return [];
      const object = data;
      const result = new Array(object.length);
      for (let index = 0, length = object.length; index < length; index += 1) {
        const pair = object[index];
        const keys = Object.keys(pair);
        result[index] = [keys[0], pair[keys[0]]];
      }
      return result;
    }
    module2.exports = new Type("tag:yaml.org,2002:pairs", {
      kind: "sequence",
      resolve: resolveYamlPairs,
      construct: constructYamlPairs
    });
  }
});

// hook/node_modules/js-yaml/lib/type/set.js
var require_set = __commonJS2({
  "hook/node_modules/js-yaml/lib/type/set.js"(exports2, module2) {
    "use strict";
    var Type = require_type();
    var _hasOwnProperty = Object.prototype.hasOwnProperty;
    function resolveYamlSet(data) {
      if (data === null) return true;
      const object = data;
      for (const key in object) {
        if (_hasOwnProperty.call(object, key)) {
          if (object[key] !== null) return false;
        }
      }
      return true;
    }
    function constructYamlSet(data) {
      return data !== null ? data : {};
    }
    module2.exports = new Type("tag:yaml.org,2002:set", {
      kind: "mapping",
      resolve: resolveYamlSet,
      construct: constructYamlSet
    });
  }
});

// hook/node_modules/js-yaml/lib/schema/default.js
var require_default = __commonJS2({
  "hook/node_modules/js-yaml/lib/schema/default.js"(exports2, module2) {
    "use strict";
    module2.exports = require_core().extend({
      implicit: [
        require_timestamp(),
        require_merge()
      ],
      explicit: [
        require_binary(),
        require_omap(),
        require_pairs(),
        require_set()
      ]
    });
  }
});

// hook/node_modules/js-yaml/lib/loader.js
var require_loader = __commonJS2({
  "hook/node_modules/js-yaml/lib/loader.js"(exports2, module2) {
    "use strict";
    var common = require_common();
    var YAMLException = require_exception();
    var makeSnippet = require_snippet();
    var DEFAULT_SCHEMA = require_default();
    var _hasOwnProperty = Object.prototype.hasOwnProperty;
    var CONTEXT_FLOW_IN = 1;
    var CONTEXT_FLOW_OUT = 2;
    var CONTEXT_BLOCK_IN = 3;
    var CONTEXT_BLOCK_OUT = 4;
    var CHOMPING_CLIP = 1;
    var CHOMPING_STRIP = 2;
    var CHOMPING_KEEP = 3;
    var PATTERN_NON_PRINTABLE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x84\x86-\x9F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/;
    var PATTERN_NON_ASCII_LINE_BREAKS = /[\x85\u2028\u2029]/;
    var PATTERN_FLOW_INDICATORS = /[,\[\]{}]/;
    var PATTERN_TAG_HANDLE = /^(?:!|!!|![0-9A-Za-z-]+!)$/;
    var PATTERN_TAG_URI = /^(?:!|[^,\[\]{}])(?:%[0-9a-f]{2}|[0-9a-z\-#;/?:@&=+$,_.!~*'()\[\]])*$/i;
    function _class(obj) {
      return Object.prototype.toString.call(obj);
    }
    function isEol(c) {
      return c === 10 || c === 13;
    }
    function isWhiteSpace(c) {
      return c === 9 || c === 32;
    }
    function isWsOrEol(c) {
      return c === 9 || c === 32 || c === 10 || c === 13;
    }
    function isFlowIndicator(c) {
      return c === 44 || c === 91 || c === 93 || c === 123 || c === 125;
    }
    function fromHexCode(c) {
      if (c >= 48 && c <= 57) {
        return c - 48;
      }
      const lc = c | 32;
      if (lc >= 97 && lc <= 102) {
        return lc - 97 + 10;
      }
      return -1;
    }
    function escapedHexLen(c) {
      if (c === 120) {
        return 2;
      }
      if (c === 117) {
        return 4;
      }
      if (c === 85) {
        return 8;
      }
      return 0;
    }
    function fromDecimalCode(c) {
      if (c >= 48 && c <= 57) {
        return c - 48;
      }
      return -1;
    }
    function simpleEscapeSequence(c) {
      switch (c) {
        case 48:
          return "\0";
        case 97:
          return "\x07";
        case 98:
          return "\b";
        case 116:
          return "	";
        case 9:
          return "	";
        case 110:
          return "\n";
        case 118:
          return "\v";
        case 102:
          return "\f";
        case 114:
          return "\r";
        case 101:
          return "\x1B";
        case 32:
          return " ";
        case 34:
          return '"';
        case 47:
          return "/";
        case 92:
          return "\\";
        case 78:
          return "";
        case 95:
          return " ";
        case 76:
          return "\u2028";
        case 80:
          return "\u2029";
        default:
          return "";
      }
    }
    function charFromCodepoint(c) {
      if (c <= 65535) {
        return String.fromCharCode(c);
      }
      return String.fromCharCode(
        (c - 65536 >> 10) + 55296,
        (c - 65536 & 1023) + 56320
      );
    }
    function setProperty(object, key, value) {
      if (key === "__proto__") {
        Object.defineProperty(object, key, {
          configurable: true,
          enumerable: true,
          writable: true,
          value
        });
      } else {
        object[key] = value;
      }
    }
    var simpleEscapeCheck = new Array(256);
    var simpleEscapeMap = new Array(256);
    for (let i2 = 0; i2 < 256; i2++) {
      simpleEscapeCheck[i2] = simpleEscapeSequence(i2) ? 1 : 0;
      simpleEscapeMap[i2] = simpleEscapeSequence(i2);
    }
    function State(input, options) {
      this.input = input;
      this.filename = options["filename"] || null;
      this.schema = options["schema"] || DEFAULT_SCHEMA;
      this.onWarning = options["onWarning"] || null;
      this.legacy = options["legacy"] || false;
      this.json = options["json"] || false;
      this.listener = options["listener"] || null;
      this.maxDepth = typeof options["maxDepth"] === "number" ? options["maxDepth"] : 100;
      this.maxTotalMergeKeys = typeof options["maxTotalMergeKeys"] === "number" ? options["maxTotalMergeKeys"] : 1e4;
      this.implicitTypes = this.schema.compiledImplicit;
      this.typeMap = this.schema.compiledTypeMap;
      this.length = input.length;
      this.position = 0;
      this.line = 0;
      this.lineStart = 0;
      this.lineIndent = 0;
      this.depth = 0;
      this.totalMergeKeys = 0;
      this.firstTabInLine = -1;
      this.documents = [];
      this.anchorMapTransactions = [];
    }
    function generateError(state, message) {
      const mark = {
        name: state.filename,
        buffer: state.input.slice(0, -1),
        // omit trailing \0
        position: state.position,
        line: state.line,
        column: state.position - state.lineStart
      };
      mark.snippet = makeSnippet(mark);
      return new YAMLException(message, mark);
    }
    function throwError(state, message) {
      throw generateError(state, message);
    }
    function throwWarning(state, message) {
      if (state.onWarning) {
        state.onWarning.call(null, generateError(state, message));
      }
    }
    function storeAnchor(state, name2, value) {
      const transactions = state.anchorMapTransactions;
      if (transactions.length !== 0) {
        const transaction = transactions[transactions.length - 1];
        if (!_hasOwnProperty.call(transaction, name2)) {
          transaction[name2] = {
            existed: _hasOwnProperty.call(state.anchorMap, name2),
            value: state.anchorMap[name2]
          };
        }
      }
      state.anchorMap[name2] = value;
    }
    function beginAnchorTransaction(state) {
      state.anchorMapTransactions.push(/* @__PURE__ */ Object.create(null));
    }
    function commitAnchorTransaction(state) {
      const transaction = state.anchorMapTransactions.pop();
      const transactions = state.anchorMapTransactions;
      if (transactions.length === 0) return;
      const parent = transactions[transactions.length - 1];
      const names = Object.keys(transaction);
      for (let index = 0, length = names.length; index < length; index += 1) {
        const name2 = names[index];
        if (!_hasOwnProperty.call(parent, name2)) {
          parent[name2] = transaction[name2];
        }
      }
    }
    function rollbackAnchorTransaction(state) {
      const transaction = state.anchorMapTransactions.pop();
      const names = Object.keys(transaction);
      for (let index = names.length - 1; index >= 0; index -= 1) {
        const entry = transaction[names[index]];
        if (entry.existed) {
          state.anchorMap[names[index]] = entry.value;
        } else {
          delete state.anchorMap[names[index]];
        }
      }
    }
    function snapshotState(state) {
      return {
        position: state.position,
        line: state.line,
        lineStart: state.lineStart,
        lineIndent: state.lineIndent,
        firstTabInLine: state.firstTabInLine,
        tag: state.tag,
        anchor: state.anchor,
        kind: state.kind,
        result: state.result
      };
    }
    function restoreState(state, snapshot) {
      state.position = snapshot.position;
      state.line = snapshot.line;
      state.lineStart = snapshot.lineStart;
      state.lineIndent = snapshot.lineIndent;
      state.firstTabInLine = snapshot.firstTabInLine;
      state.tag = snapshot.tag;
      state.anchor = snapshot.anchor;
      state.kind = snapshot.kind;
      state.result = snapshot.result;
    }
    var directiveHandlers = {
      YAML: function handleYamlDirective(state, name2, args2) {
        if (state.version !== null) {
          throwError(state, "duplication of %YAML directive");
        }
        if (args2.length !== 1) {
          throwError(state, "YAML directive accepts exactly one argument");
        }
        const match = /^([0-9]+)\.([0-9]+)$/.exec(args2[0]);
        if (match === null) {
          throwError(state, "ill-formed argument of the YAML directive");
        }
        const major = parseInt(match[1], 10);
        const minor = parseInt(match[2], 10);
        if (major !== 1) {
          throwError(state, "unacceptable YAML version of the document");
        }
        state.version = args2[0];
        state.checkLineBreaks = minor < 2;
        if (minor !== 1 && minor !== 2) {
          throwWarning(state, "unsupported YAML version of the document");
        }
      },
      TAG: function handleTagDirective(state, name2, args2) {
        let prefix;
        if (args2.length !== 2) {
          throwError(state, "TAG directive accepts exactly two arguments");
        }
        const handle2 = args2[0];
        prefix = args2[1];
        if (!PATTERN_TAG_HANDLE.test(handle2)) {
          throwError(state, "ill-formed tag handle (first argument) of the TAG directive");
        }
        if (_hasOwnProperty.call(state.tagMap, handle2)) {
          throwError(state, 'there is a previously declared suffix for "' + handle2 + '" tag handle');
        }
        if (!PATTERN_TAG_URI.test(prefix)) {
          throwError(state, "ill-formed tag prefix (second argument) of the TAG directive");
        }
        try {
          prefix = decodeURIComponent(prefix);
        } catch (err2) {
          throwError(state, "tag prefix is malformed: " + prefix);
        }
        state.tagMap[handle2] = prefix;
      }
    };
    function captureSegment(state, start2, end, checkJson) {
      if (start2 < end) {
        const _result = state.input.slice(start2, end);
        if (checkJson) {
          for (let _position = 0, _length = _result.length; _position < _length; _position += 1) {
            const _character = _result.charCodeAt(_position);
            if (!(_character === 9 || _character >= 32 && _character <= 1114111)) {
              throwError(state, "expected valid JSON character");
            }
          }
        } else if (PATTERN_NON_PRINTABLE.test(_result)) {
          throwError(state, "the stream contains non-printable characters");
        }
        state.result += _result;
      }
    }
    function chargeMergeWork(state) {
      state.totalMergeKeys++;
      if (state.maxTotalMergeKeys !== -1 && state.totalMergeKeys > state.maxTotalMergeKeys) {
        throwError(state, "merge keys exceeded maxTotalMergeKeys (" + state.maxTotalMergeKeys + ")");
      }
    }
    function mergeMappings(state, destination, source, overridableKeys) {
      if (!common.isObject(source)) {
        throwError(state, "cannot merge mappings; the provided source object is unacceptable");
      }
      chargeMergeWork(state);
      const sourceKeys = Object.keys(source);
      for (let index = 0, quantity = sourceKeys.length; index < quantity; index += 1) {
        const key = sourceKeys[index];
        chargeMergeWork(state);
        if (!_hasOwnProperty.call(destination, key)) {
          setProperty(destination, key, source[key]);
          overridableKeys[key] = true;
        }
      }
    }
    function storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, valueNode, startLine, startLineStart, startPos) {
      if (Array.isArray(keyNode)) {
        keyNode = Array.prototype.slice.call(keyNode);
        for (let index = 0, quantity = keyNode.length; index < quantity; index += 1) {
          if (Array.isArray(keyNode[index])) {
            throwError(state, "nested arrays are not supported inside keys");
          }
          if (typeof keyNode === "object" && _class(keyNode[index]) === "[object Object]") {
            keyNode[index] = "[object Object]";
          }
        }
      }
      if (typeof keyNode === "object" && _class(keyNode) === "[object Object]") {
        keyNode = "[object Object]";
      }
      keyNode = String(keyNode);
      if (_result === null) {
        _result = {};
      }
      if (keyTag === "tag:yaml.org,2002:merge") {
        if (Array.isArray(valueNode)) {
          if (valueNode.length > 100) {
            throwError(state, "abnormal merge sequence size");
          }
          for (let index = 0, quantity = valueNode.length; index < quantity; index += 1) {
            mergeMappings(state, _result, valueNode[index], overridableKeys);
          }
        } else {
          mergeMappings(state, _result, valueNode, overridableKeys);
        }
      } else {
        if (!state.json && !_hasOwnProperty.call(overridableKeys, keyNode) && _hasOwnProperty.call(_result, keyNode)) {
          state.line = startLine || state.line;
          state.lineStart = startLineStart || state.lineStart;
          state.position = startPos || state.position;
          throwError(state, "duplicated mapping key");
        }
        setProperty(_result, keyNode, valueNode);
        delete overridableKeys[keyNode];
      }
      return _result;
    }
    function readLineBreak(state) {
      const ch = state.input.charCodeAt(state.position);
      if (ch === 10) {
        state.position++;
      } else if (ch === 13) {
        state.position++;
        if (state.input.charCodeAt(state.position) === 10) {
          state.position++;
        }
      } else {
        throwError(state, "a line break is expected");
      }
      state.line += 1;
      state.lineStart = state.position;
      state.firstTabInLine = -1;
    }
    function skipSeparationSpace(state, allowComments, checkIndent) {
      let lineBreaks = 0;
      let ch = state.input.charCodeAt(state.position);
      while (ch !== 0) {
        while (isWhiteSpace(ch)) {
          if (ch === 9 && state.firstTabInLine === -1) {
            state.firstTabInLine = state.position;
          }
          ch = state.input.charCodeAt(++state.position);
        }
        if (allowComments && ch === 35) {
          do {
            ch = state.input.charCodeAt(++state.position);
          } while (ch !== 10 && ch !== 13 && ch !== 0);
        }
        if (isEol(ch)) {
          readLineBreak(state);
          ch = state.input.charCodeAt(state.position);
          lineBreaks++;
          state.lineIndent = 0;
          while (ch === 32) {
            state.lineIndent++;
            ch = state.input.charCodeAt(++state.position);
          }
        } else {
          break;
        }
      }
      if (checkIndent !== -1 && lineBreaks !== 0 && state.lineIndent < checkIndent) {
        throwWarning(state, "deficient indentation");
      }
      return lineBreaks;
    }
    function testDocumentSeparator(state) {
      let _position = state.position;
      let ch = state.input.charCodeAt(_position);
      if ((ch === 45 || ch === 46) && ch === state.input.charCodeAt(_position + 1) && ch === state.input.charCodeAt(_position + 2)) {
        _position += 3;
        ch = state.input.charCodeAt(_position);
        if (ch === 0 || isWsOrEol(ch)) {
          return true;
        }
      }
      return false;
    }
    function writeFoldedLines(state, count) {
      if (count === 1) {
        state.result += " ";
      } else if (count > 1) {
        state.result += common.repeat("\n", count - 1);
      }
    }
    function readPlainScalar(state, nodeIndent, withinFlowCollection) {
      let captureStart;
      let captureEnd;
      let hasPendingContent;
      let _line;
      let _lineStart;
      let _lineIndent;
      const _kind = state.kind;
      const _result = state.result;
      let ch = state.input.charCodeAt(state.position);
      if (isWsOrEol(ch) || isFlowIndicator(ch) || ch === 35 || ch === 38 || ch === 42 || ch === 33 || ch === 124 || ch === 62 || ch === 39 || ch === 34 || ch === 37 || ch === 64 || ch === 96) {
        return false;
      }
      if (ch === 63 || ch === 45) {
        const following = state.input.charCodeAt(state.position + 1);
        if (isWsOrEol(following) || withinFlowCollection && isFlowIndicator(following)) {
          return false;
        }
      }
      state.kind = "scalar";
      state.result = "";
      captureStart = captureEnd = state.position;
      hasPendingContent = false;
      while (ch !== 0) {
        if (ch === 58) {
          const following = state.input.charCodeAt(state.position + 1);
          if (isWsOrEol(following) || withinFlowCollection && isFlowIndicator(following)) {
            break;
          }
        } else if (ch === 35) {
          const preceding = state.input.charCodeAt(state.position - 1);
          if (isWsOrEol(preceding)) {
            break;
          }
        } else if (state.position === state.lineStart && testDocumentSeparator(state) || withinFlowCollection && isFlowIndicator(ch)) {
          break;
        } else if (isEol(ch)) {
          _line = state.line;
          _lineStart = state.lineStart;
          _lineIndent = state.lineIndent;
          skipSeparationSpace(state, false, -1);
          if (state.lineIndent >= nodeIndent) {
            hasPendingContent = true;
            ch = state.input.charCodeAt(state.position);
            continue;
          } else {
            state.position = captureEnd;
            state.line = _line;
            state.lineStart = _lineStart;
            state.lineIndent = _lineIndent;
            break;
          }
        }
        if (hasPendingContent) {
          captureSegment(state, captureStart, captureEnd, false);
          writeFoldedLines(state, state.line - _line);
          captureStart = captureEnd = state.position;
          hasPendingContent = false;
        }
        if (!isWhiteSpace(ch)) {
          captureEnd = state.position + 1;
        }
        ch = state.input.charCodeAt(++state.position);
      }
      captureSegment(state, captureStart, captureEnd, false);
      if (state.result) {
        return true;
      }
      state.kind = _kind;
      state.result = _result;
      return false;
    }
    function readSingleQuotedScalar(state, nodeIndent) {
      let captureStart;
      let captureEnd;
      let ch = state.input.charCodeAt(state.position);
      if (ch !== 39) {
        return false;
      }
      state.kind = "scalar";
      state.result = "";
      state.position++;
      captureStart = captureEnd = state.position;
      while ((ch = state.input.charCodeAt(state.position)) !== 0) {
        if (ch === 39) {
          captureSegment(state, captureStart, state.position, true);
          ch = state.input.charCodeAt(++state.position);
          if (ch === 39) {
            captureStart = state.position;
            state.position++;
            captureEnd = state.position;
          } else {
            return true;
          }
        } else if (isEol(ch)) {
          captureSegment(state, captureStart, captureEnd, true);
          writeFoldedLines(state, skipSeparationSpace(state, false, nodeIndent));
          captureStart = captureEnd = state.position;
        } else if (state.position === state.lineStart && testDocumentSeparator(state)) {
          throwError(state, "unexpected end of the document within a single quoted scalar");
        } else {
          state.position++;
          if (!isWhiteSpace(ch)) {
            captureEnd = state.position;
          }
        }
      }
      throwError(state, "unexpected end of the stream within a single quoted scalar");
    }
    function readDoubleQuotedScalar(state, nodeIndent) {
      let captureStart;
      let captureEnd;
      let tmp;
      let ch = state.input.charCodeAt(state.position);
      if (ch !== 34) {
        return false;
      }
      state.kind = "scalar";
      state.result = "";
      state.position++;
      captureStart = captureEnd = state.position;
      while ((ch = state.input.charCodeAt(state.position)) !== 0) {
        if (ch === 34) {
          captureSegment(state, captureStart, state.position, true);
          state.position++;
          return true;
        } else if (ch === 92) {
          captureSegment(state, captureStart, state.position, true);
          ch = state.input.charCodeAt(++state.position);
          if (isEol(ch)) {
            skipSeparationSpace(state, false, nodeIndent);
          } else if (ch < 256 && simpleEscapeCheck[ch]) {
            state.result += simpleEscapeMap[ch];
            state.position++;
          } else if ((tmp = escapedHexLen(ch)) > 0) {
            let hexLength = tmp;
            let hexResult = 0;
            for (; hexLength > 0; hexLength--) {
              ch = state.input.charCodeAt(++state.position);
              if ((tmp = fromHexCode(ch)) >= 0) {
                hexResult = (hexResult << 4) + tmp;
              } else {
                throwError(state, "expected hexadecimal character");
              }
            }
            state.result += charFromCodepoint(hexResult);
            state.position++;
          } else {
            throwError(state, "unknown escape sequence");
          }
          captureStart = captureEnd = state.position;
        } else if (isEol(ch)) {
          captureSegment(state, captureStart, captureEnd, true);
          writeFoldedLines(state, skipSeparationSpace(state, false, nodeIndent));
          captureStart = captureEnd = state.position;
        } else if (state.position === state.lineStart && testDocumentSeparator(state)) {
          throwError(state, "unexpected end of the document within a double quoted scalar");
        } else {
          state.position++;
          if (!isWhiteSpace(ch)) {
            captureEnd = state.position;
          }
        }
      }
      throwError(state, "unexpected end of the stream within a double quoted scalar");
    }
    function readFlowCollection(state, nodeIndent) {
      let readNext = true;
      let _line;
      let _lineStart;
      let _pos;
      const _tag = state.tag;
      let _result;
      const _anchor = state.anchor;
      let terminator;
      let isPair;
      let isExplicitPair;
      let isMapping;
      const overridableKeys = /* @__PURE__ */ Object.create(null);
      let keyNode;
      let keyTag;
      let valueNode;
      let ch = state.input.charCodeAt(state.position);
      if (ch === 91) {
        terminator = 93;
        isMapping = false;
        _result = [];
      } else if (ch === 123) {
        terminator = 125;
        isMapping = true;
        _result = {};
      } else {
        return false;
      }
      if (state.anchor !== null) {
        storeAnchor(state, state.anchor, _result);
      }
      ch = state.input.charCodeAt(++state.position);
      while (ch !== 0) {
        skipSeparationSpace(state, true, nodeIndent);
        ch = state.input.charCodeAt(state.position);
        if (ch === terminator) {
          state.position++;
          state.tag = _tag;
          state.anchor = _anchor;
          state.kind = isMapping ? "mapping" : "sequence";
          state.result = _result;
          return true;
        } else if (!readNext) {
          throwError(state, "missed comma between flow collection entries");
        } else if (ch === 44) {
          throwError(state, "expected the node content, but found ','");
        }
        keyTag = keyNode = valueNode = null;
        isPair = isExplicitPair = false;
        if (ch === 63) {
          const following = state.input.charCodeAt(state.position + 1);
          if (isWsOrEol(following)) {
            isPair = isExplicitPair = true;
            state.position++;
            skipSeparationSpace(state, true, nodeIndent);
          }
        }
        _line = state.line;
        _lineStart = state.lineStart;
        _pos = state.position;
        composeNode(state, nodeIndent, CONTEXT_FLOW_IN, false, true);
        keyTag = state.tag;
        keyNode = state.result;
        skipSeparationSpace(state, true, nodeIndent);
        ch = state.input.charCodeAt(state.position);
        if ((isExplicitPair || state.line === _line) && ch === 58) {
          isPair = true;
          ch = state.input.charCodeAt(++state.position);
          skipSeparationSpace(state, true, nodeIndent);
          composeNode(state, nodeIndent, CONTEXT_FLOW_IN, false, true);
          valueNode = state.result;
        }
        if (isMapping) {
          storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, valueNode, _line, _lineStart, _pos);
        } else if (isPair) {
          _result.push(storeMappingPair(state, null, overridableKeys, keyTag, keyNode, valueNode, _line, _lineStart, _pos));
        } else {
          _result.push(keyNode);
        }
        skipSeparationSpace(state, true, nodeIndent);
        ch = state.input.charCodeAt(state.position);
        if (ch === 44) {
          readNext = true;
          ch = state.input.charCodeAt(++state.position);
        } else {
          readNext = false;
        }
      }
      throwError(state, "unexpected end of the stream within a flow collection");
    }
    function readBlockScalar(state, nodeIndent) {
      let folding;
      let chomping = CHOMPING_CLIP;
      let didReadContent = false;
      let detectedIndent = false;
      let textIndent = nodeIndent;
      let emptyLines = 0;
      let atMoreIndented = false;
      let tmp;
      let ch = state.input.charCodeAt(state.position);
      if (ch === 124) {
        folding = false;
      } else if (ch === 62) {
        folding = true;
      } else {
        return false;
      }
      state.kind = "scalar";
      state.result = "";
      while (ch !== 0) {
        ch = state.input.charCodeAt(++state.position);
        if (ch === 43 || ch === 45) {
          if (CHOMPING_CLIP === chomping) {
            chomping = ch === 43 ? CHOMPING_KEEP : CHOMPING_STRIP;
          } else {
            throwError(state, "repeat of a chomping mode identifier");
          }
        } else if ((tmp = fromDecimalCode(ch)) >= 0) {
          if (tmp === 0) {
            throwError(state, "bad explicit indentation width of a block scalar; it cannot be less than one");
          } else if (!detectedIndent) {
            textIndent = nodeIndent + tmp - 1;
            detectedIndent = true;
          } else {
            throwError(state, "repeat of an indentation width identifier");
          }
        } else {
          break;
        }
      }
      if (isWhiteSpace(ch)) {
        do {
          ch = state.input.charCodeAt(++state.position);
        } while (isWhiteSpace(ch));
        if (ch === 35) {
          do {
            ch = state.input.charCodeAt(++state.position);
          } while (!isEol(ch) && ch !== 0);
        }
      }
      while (ch !== 0) {
        readLineBreak(state);
        state.lineIndent = 0;
        ch = state.input.charCodeAt(state.position);
        while ((!detectedIndent || state.lineIndent < textIndent) && ch === 32) {
          state.lineIndent++;
          ch = state.input.charCodeAt(++state.position);
        }
        if (!detectedIndent && state.lineIndent > textIndent) {
          textIndent = state.lineIndent;
        }
        if (isEol(ch)) {
          emptyLines++;
          continue;
        }
        if (!detectedIndent && textIndent === 0) {
          throwError(state, "missing indentation for block scalar");
        }
        if (state.lineIndent < textIndent) {
          if (chomping === CHOMPING_KEEP) {
            state.result += common.repeat("\n", didReadContent ? 1 + emptyLines : emptyLines);
          } else if (chomping === CHOMPING_CLIP) {
            if (didReadContent) {
              state.result += "\n";
            }
          }
          break;
        }
        if (folding) {
          if (isWhiteSpace(ch)) {
            atMoreIndented = true;
            state.result += common.repeat("\n", didReadContent ? 1 + emptyLines : emptyLines);
          } else if (atMoreIndented) {
            atMoreIndented = false;
            state.result += common.repeat("\n", emptyLines + 1);
          } else if (emptyLines === 0) {
            if (didReadContent) {
              state.result += " ";
            }
          } else {
            state.result += common.repeat("\n", emptyLines);
          }
        } else {
          state.result += common.repeat("\n", didReadContent ? 1 + emptyLines : emptyLines);
        }
        didReadContent = true;
        detectedIndent = true;
        emptyLines = 0;
        const captureStart = state.position;
        while (!isEol(ch) && ch !== 0) {
          ch = state.input.charCodeAt(++state.position);
        }
        captureSegment(state, captureStart, state.position, false);
      }
      return true;
    }
    function readBlockSequence(state, nodeIndent) {
      const _tag = state.tag;
      const _anchor = state.anchor;
      const _result = [];
      let detected = false;
      if (state.firstTabInLine !== -1) return false;
      if (state.anchor !== null) {
        storeAnchor(state, state.anchor, _result);
      }
      let ch = state.input.charCodeAt(state.position);
      while (ch !== 0) {
        if (state.firstTabInLine !== -1) {
          state.position = state.firstTabInLine;
          throwError(state, "tab characters must not be used in indentation");
        }
        if (ch !== 45) {
          break;
        }
        const following = state.input.charCodeAt(state.position + 1);
        if (!isWsOrEol(following)) {
          break;
        }
        detected = true;
        state.position++;
        if (skipSeparationSpace(state, true, -1)) {
          if (state.lineIndent <= nodeIndent) {
            _result.push(null);
            ch = state.input.charCodeAt(state.position);
            continue;
          }
        }
        const _line = state.line;
        composeNode(state, nodeIndent, CONTEXT_BLOCK_IN, false, true);
        _result.push(state.result);
        skipSeparationSpace(state, true, -1);
        ch = state.input.charCodeAt(state.position);
        if ((state.line === _line || state.lineIndent > nodeIndent) && ch !== 0) {
          throwError(state, "bad indentation of a sequence entry");
        } else if (state.lineIndent < nodeIndent) {
          break;
        }
      }
      if (detected) {
        state.tag = _tag;
        state.anchor = _anchor;
        state.kind = "sequence";
        state.result = _result;
        return true;
      }
      return false;
    }
    function readBlockMapping(state, nodeIndent, flowIndent) {
      let allowCompact;
      let _keyLine;
      let _keyLineStart;
      let _keyPos;
      const _tag = state.tag;
      const _anchor = state.anchor;
      const _result = {};
      const overridableKeys = /* @__PURE__ */ Object.create(null);
      let keyTag = null;
      let keyNode = null;
      let valueNode = null;
      let atExplicitKey = false;
      let detected = false;
      if (state.firstTabInLine !== -1) return false;
      if (state.anchor !== null) {
        storeAnchor(state, state.anchor, _result);
      }
      let ch = state.input.charCodeAt(state.position);
      while (ch !== 0) {
        if (!atExplicitKey && state.firstTabInLine !== -1) {
          state.position = state.firstTabInLine;
          throwError(state, "tab characters must not be used in indentation");
        }
        const following = state.input.charCodeAt(state.position + 1);
        const _line = state.line;
        if ((ch === 63 || ch === 58) && isWsOrEol(following)) {
          if (ch === 63) {
            if (atExplicitKey) {
              storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, null, _keyLine, _keyLineStart, _keyPos);
              keyTag = keyNode = valueNode = null;
            }
            detected = true;
            atExplicitKey = true;
            allowCompact = true;
          } else if (atExplicitKey) {
            atExplicitKey = false;
            allowCompact = true;
          } else {
            throwError(state, "incomplete explicit mapping pair; a key node is missed; or followed by a non-tabulated empty line");
          }
          state.position += 1;
          ch = following;
        } else {
          _keyLine = state.line;
          _keyLineStart = state.lineStart;
          _keyPos = state.position;
          if (!composeNode(state, flowIndent, CONTEXT_FLOW_OUT, false, true)) {
            break;
          }
          if (state.line === _line) {
            ch = state.input.charCodeAt(state.position);
            while (isWhiteSpace(ch)) {
              ch = state.input.charCodeAt(++state.position);
            }
            if (ch === 58) {
              ch = state.input.charCodeAt(++state.position);
              if (!isWsOrEol(ch)) {
                throwError(state, "a whitespace character is expected after the key-value separator within a block mapping");
              }
              if (atExplicitKey) {
                storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, null, _keyLine, _keyLineStart, _keyPos);
                keyTag = keyNode = valueNode = null;
              }
              detected = true;
              atExplicitKey = false;
              allowCompact = false;
              keyTag = state.tag;
              keyNode = state.result;
            } else if (detected) {
              throwError(state, "can not read an implicit mapping pair; a colon is missed");
            } else {
              state.tag = _tag;
              state.anchor = _anchor;
              return true;
            }
          } else if (detected) {
            throwError(state, "can not read a block mapping entry; a multiline key may not be an implicit key");
          } else {
            state.tag = _tag;
            state.anchor = _anchor;
            return true;
          }
        }
        if (state.line === _line || state.lineIndent > nodeIndent) {
          if (atExplicitKey) {
            _keyLine = state.line;
            _keyLineStart = state.lineStart;
            _keyPos = state.position;
          }
          if (composeNode(state, nodeIndent, CONTEXT_BLOCK_OUT, true, allowCompact)) {
            if (atExplicitKey) {
              keyNode = state.result;
            } else {
              valueNode = state.result;
            }
          }
          if (!atExplicitKey) {
            storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, valueNode, _keyLine, _keyLineStart, _keyPos);
            keyTag = keyNode = valueNode = null;
          }
          skipSeparationSpace(state, true, -1);
          ch = state.input.charCodeAt(state.position);
        }
        if ((state.line === _line || state.lineIndent > nodeIndent) && ch !== 0) {
          throwError(state, "bad indentation of a mapping entry");
        } else if (state.lineIndent < nodeIndent) {
          break;
        }
      }
      if (atExplicitKey) {
        storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, null, _keyLine, _keyLineStart, _keyPos);
      }
      if (detected) {
        state.tag = _tag;
        state.anchor = _anchor;
        state.kind = "mapping";
        state.result = _result;
      }
      return detected;
    }
    function readTagProperty(state) {
      let isVerbatim = false;
      let isNamed = false;
      let tagHandle;
      let tagName;
      let ch = state.input.charCodeAt(state.position);
      if (ch !== 33) return false;
      if (state.tag !== null) {
        throwError(state, "duplication of a tag property");
      }
      ch = state.input.charCodeAt(++state.position);
      if (ch === 60) {
        isVerbatim = true;
        ch = state.input.charCodeAt(++state.position);
      } else if (ch === 33) {
        isNamed = true;
        tagHandle = "!!";
        ch = state.input.charCodeAt(++state.position);
      } else {
        tagHandle = "!";
      }
      let _position = state.position;
      if (isVerbatim) {
        do {
          ch = state.input.charCodeAt(++state.position);
        } while (ch !== 0 && ch !== 62);
        if (state.position < state.length) {
          tagName = state.input.slice(_position, state.position);
          ch = state.input.charCodeAt(++state.position);
        } else {
          throwError(state, "unexpected end of the stream within a verbatim tag");
        }
      } else {
        while (ch !== 0 && !isWsOrEol(ch)) {
          if (ch === 33) {
            if (!isNamed) {
              tagHandle = state.input.slice(_position - 1, state.position + 1);
              if (!PATTERN_TAG_HANDLE.test(tagHandle)) {
                throwError(state, "named tag handle cannot contain such characters");
              }
              isNamed = true;
              _position = state.position + 1;
            } else {
              throwError(state, "tag suffix cannot contain exclamation marks");
            }
          }
          ch = state.input.charCodeAt(++state.position);
        }
        tagName = state.input.slice(_position, state.position);
        if (PATTERN_FLOW_INDICATORS.test(tagName)) {
          throwError(state, "tag suffix cannot contain flow indicator characters");
        }
      }
      if (tagName && !PATTERN_TAG_URI.test(tagName)) {
        throwError(state, "tag name cannot contain such characters: " + tagName);
      }
      try {
        tagName = decodeURIComponent(tagName);
      } catch (err2) {
        throwError(state, "tag name is malformed: " + tagName);
      }
      if (isVerbatim) {
        state.tag = tagName;
      } else if (_hasOwnProperty.call(state.tagMap, tagHandle)) {
        state.tag = state.tagMap[tagHandle] + tagName;
      } else if (tagHandle === "!") {
        state.tag = "!" + tagName;
      } else if (tagHandle === "!!") {
        state.tag = "tag:yaml.org,2002:" + tagName;
      } else {
        throwError(state, 'undeclared tag handle "' + tagHandle + '"');
      }
      return true;
    }
    function readAnchorProperty(state) {
      let ch = state.input.charCodeAt(state.position);
      if (ch !== 38) return false;
      if (state.anchor !== null) {
        throwError(state, "duplication of an anchor property");
      }
      ch = state.input.charCodeAt(++state.position);
      const _position = state.position;
      while (ch !== 0 && !isWsOrEol(ch) && !isFlowIndicator(ch)) {
        ch = state.input.charCodeAt(++state.position);
      }
      if (state.position === _position) {
        throwError(state, "name of an anchor node must contain at least one character");
      }
      state.anchor = state.input.slice(_position, state.position);
      return true;
    }
    function readAlias(state) {
      let ch = state.input.charCodeAt(state.position);
      if (ch !== 42) return false;
      ch = state.input.charCodeAt(++state.position);
      const _position = state.position;
      while (ch !== 0 && !isWsOrEol(ch) && !isFlowIndicator(ch)) {
        ch = state.input.charCodeAt(++state.position);
      }
      if (state.position === _position) {
        throwError(state, "name of an alias node must contain at least one character");
      }
      const alias = state.input.slice(_position, state.position);
      if (!_hasOwnProperty.call(state.anchorMap, alias)) {
        throwError(state, 'unidentified alias "' + alias + '"');
      }
      state.result = state.anchorMap[alias];
      skipSeparationSpace(state, true, -1);
      return true;
    }
    function tryReadBlockMappingFromProperty(state, propertyStart, nodeIndent, flowIndent) {
      const fallbackState = snapshotState(state);
      beginAnchorTransaction(state);
      restoreState(state, propertyStart);
      state.tag = null;
      state.anchor = null;
      state.kind = null;
      state.result = null;
      if (readBlockMapping(state, nodeIndent, flowIndent) && state.kind === "mapping") {
        commitAnchorTransaction(state);
        return true;
      }
      rollbackAnchorTransaction(state);
      restoreState(state, fallbackState);
      return false;
    }
    function composeNode(state, parentIndent, nodeContext, allowToSeek, allowCompact) {
      let allowBlockScalars;
      let allowBlockCollections;
      let indentStatus = 1;
      let atNewLine = false;
      let hasContent = false;
      let propertyStart = null;
      let type;
      let flowIndent;
      let blockIndent;
      if (state.depth >= state.maxDepth) {
        throwError(state, "nesting exceeded maxDepth (" + state.maxDepth + ")");
      }
      state.depth += 1;
      if (state.listener !== null) {
        state.listener("open", state);
      }
      state.tag = null;
      state.anchor = null;
      state.kind = null;
      state.result = null;
      const allowBlockStyles = allowBlockScalars = allowBlockCollections = CONTEXT_BLOCK_OUT === nodeContext || CONTEXT_BLOCK_IN === nodeContext;
      if (allowToSeek) {
        if (skipSeparationSpace(state, true, -1)) {
          atNewLine = true;
          if (state.lineIndent > parentIndent) {
            indentStatus = 1;
          } else if (state.lineIndent === parentIndent) {
            indentStatus = 0;
          } else if (state.lineIndent < parentIndent) {
            indentStatus = -1;
          }
        }
      }
      if (indentStatus === 1) {
        while (true) {
          const ch = state.input.charCodeAt(state.position);
          const propertyState = snapshotState(state);
          if (atNewLine && (ch === 33 && state.tag !== null || ch === 38 && state.anchor !== null)) {
            break;
          }
          if (!readTagProperty(state) && !readAnchorProperty(state)) {
            break;
          }
          if (propertyStart === null) {
            propertyStart = propertyState;
          }
          if (skipSeparationSpace(state, true, -1)) {
            atNewLine = true;
            allowBlockCollections = allowBlockStyles;
            if (state.lineIndent > parentIndent) {
              indentStatus = 1;
            } else if (state.lineIndent === parentIndent) {
              indentStatus = 0;
            } else if (state.lineIndent < parentIndent) {
              indentStatus = -1;
            }
          } else {
            allowBlockCollections = false;
          }
        }
      }
      if (allowBlockCollections) {
        allowBlockCollections = atNewLine || allowCompact;
      }
      if (indentStatus === 1 || CONTEXT_BLOCK_OUT === nodeContext) {
        if (CONTEXT_FLOW_IN === nodeContext || CONTEXT_FLOW_OUT === nodeContext) {
          flowIndent = parentIndent;
        } else {
          flowIndent = parentIndent + 1;
        }
        blockIndent = state.position - state.lineStart;
        if (indentStatus === 1) {
          if (allowBlockCollections && (readBlockSequence(state, blockIndent) || readBlockMapping(state, blockIndent, flowIndent)) || readFlowCollection(state, flowIndent)) {
            hasContent = true;
          } else {
            const ch = state.input.charCodeAt(state.position);
            if (propertyStart !== null && allowBlockStyles && !allowBlockCollections && ch !== 124 && ch !== 62 && tryReadBlockMappingFromProperty(
              state,
              propertyStart,
              propertyStart.position - propertyStart.lineStart,
              flowIndent
            )) {
              hasContent = true;
            } else if (allowBlockScalars && readBlockScalar(state, flowIndent) || readSingleQuotedScalar(state, flowIndent) || readDoubleQuotedScalar(state, flowIndent)) {
              hasContent = true;
            } else if (readAlias(state)) {
              hasContent = true;
              if (state.tag !== null || state.anchor !== null) {
                throwError(state, "alias node should not have any properties");
              }
            } else if (readPlainScalar(state, flowIndent, CONTEXT_FLOW_IN === nodeContext)) {
              hasContent = true;
              if (state.tag === null) {
                state.tag = "?";
              }
            }
            if (state.anchor !== null) {
              storeAnchor(state, state.anchor, state.result);
            }
          }
        } else if (indentStatus === 0) {
          hasContent = allowBlockCollections && readBlockSequence(state, blockIndent);
        }
      }
      if (state.tag === null) {
        if (state.anchor !== null) {
          storeAnchor(state, state.anchor, state.result);
        }
      } else if (state.tag === "?") {
        if (state.result !== null && state.kind !== "scalar") {
          throwError(state, 'unacceptable node kind for !<?> tag; it should be "scalar", not "' + state.kind + '"');
        }
        for (let typeIndex = 0, typeQuantity = state.implicitTypes.length; typeIndex < typeQuantity; typeIndex += 1) {
          type = state.implicitTypes[typeIndex];
          if (type.resolve(state.result)) {
            state.result = type.construct(state.result);
            state.tag = type.tag;
            if (state.anchor !== null) {
              storeAnchor(state, state.anchor, state.result);
            }
            break;
          }
        }
      } else if (state.tag !== "!") {
        if (_hasOwnProperty.call(state.typeMap[state.kind || "fallback"], state.tag)) {
          type = state.typeMap[state.kind || "fallback"][state.tag];
        } else {
          type = null;
          const typeList = state.typeMap.multi[state.kind || "fallback"];
          for (let typeIndex = 0, typeQuantity = typeList.length; typeIndex < typeQuantity; typeIndex += 1) {
            if (state.tag.slice(0, typeList[typeIndex].tag.length) === typeList[typeIndex].tag) {
              type = typeList[typeIndex];
              break;
            }
          }
        }
        if (!type) {
          throwError(state, "unknown tag !<" + state.tag + ">");
        }
        if (state.result !== null && type.kind !== state.kind) {
          throwError(state, "unacceptable node kind for !<" + state.tag + '> tag; it should be "' + type.kind + '", not "' + state.kind + '"');
        }
        if (!type.resolve(state.result, state.tag)) {
          throwError(state, "cannot resolve a node with !<" + state.tag + "> explicit tag");
        } else {
          state.result = type.construct(state.result, state.tag);
          if (state.anchor !== null) {
            storeAnchor(state, state.anchor, state.result);
          }
        }
      }
      if (state.listener !== null) {
        state.listener("close", state);
      }
      state.depth -= 1;
      return state.tag !== null || state.anchor !== null || hasContent;
    }
    function readDocument(state) {
      const documentStart = state.position;
      let hasDirectives = false;
      let ch;
      state.version = null;
      state.checkLineBreaks = state.legacy;
      state.tagMap = /* @__PURE__ */ Object.create(null);
      state.anchorMap = /* @__PURE__ */ Object.create(null);
      while ((ch = state.input.charCodeAt(state.position)) !== 0) {
        skipSeparationSpace(state, true, -1);
        ch = state.input.charCodeAt(state.position);
        if (state.lineIndent > 0 || ch !== 37) {
          break;
        }
        hasDirectives = true;
        ch = state.input.charCodeAt(++state.position);
        let _position = state.position;
        while (ch !== 0 && !isWsOrEol(ch)) {
          ch = state.input.charCodeAt(++state.position);
        }
        const directiveName = state.input.slice(_position, state.position);
        const directiveArgs = [];
        if (directiveName.length < 1) {
          throwError(state, "directive name must not be less than one character in length");
        }
        while (ch !== 0) {
          while (isWhiteSpace(ch)) {
            ch = state.input.charCodeAt(++state.position);
          }
          if (ch === 35) {
            do {
              ch = state.input.charCodeAt(++state.position);
            } while (ch !== 0 && !isEol(ch));
            break;
          }
          if (isEol(ch)) break;
          _position = state.position;
          while (ch !== 0 && !isWsOrEol(ch)) {
            ch = state.input.charCodeAt(++state.position);
          }
          directiveArgs.push(state.input.slice(_position, state.position));
        }
        if (ch !== 0) readLineBreak(state);
        if (_hasOwnProperty.call(directiveHandlers, directiveName)) {
          directiveHandlers[directiveName](state, directiveName, directiveArgs);
        } else {
          throwWarning(state, 'unknown document directive "' + directiveName + '"');
        }
      }
      skipSeparationSpace(state, true, -1);
      if (state.lineIndent === 0 && state.input.charCodeAt(state.position) === 45 && state.input.charCodeAt(state.position + 1) === 45 && state.input.charCodeAt(state.position + 2) === 45) {
        state.position += 3;
        skipSeparationSpace(state, true, -1);
      } else if (hasDirectives) {
        throwError(state, "directives end mark is expected");
      }
      composeNode(state, state.lineIndent - 1, CONTEXT_BLOCK_OUT, false, true);
      skipSeparationSpace(state, true, -1);
      if (state.checkLineBreaks && PATTERN_NON_ASCII_LINE_BREAKS.test(state.input.slice(documentStart, state.position))) {
        throwWarning(state, "non-ASCII line breaks are interpreted as content");
      }
      state.documents.push(state.result);
      if (state.position === state.lineStart && testDocumentSeparator(state)) {
        if (state.input.charCodeAt(state.position) === 46) {
          state.position += 3;
          skipSeparationSpace(state, true, -1);
        }
        return;
      }
      if (state.position < state.length - 1) {
        throwError(state, "end of the stream or a document separator is expected");
      }
    }
    function loadDocuments(input, options) {
      input = String(input);
      options = options || {};
      if (input.length !== 0) {
        if (input.charCodeAt(input.length - 1) !== 10 && input.charCodeAt(input.length - 1) !== 13) {
          input += "\n";
        }
        if (input.charCodeAt(0) === 65279) {
          input = input.slice(1);
        }
      }
      const state = new State(input, options);
      const nullpos = input.indexOf("\0");
      if (nullpos !== -1) {
        state.position = nullpos;
        throwError(state, "null byte is not allowed in input");
      }
      state.input += "\0";
      while (state.input.charCodeAt(state.position) === 32) {
        state.lineIndent += 1;
        state.position += 1;
      }
      while (state.position < state.length - 1) {
        readDocument(state);
      }
      return state.documents;
    }
    function loadAll(input, iterator, options) {
      if (iterator !== null && typeof iterator === "object" && typeof options === "undefined") {
        options = iterator;
        iterator = null;
      }
      const documents = loadDocuments(input, options);
      if (typeof iterator !== "function") {
        return documents;
      }
      for (let index = 0, length = documents.length; index < length; index += 1) {
        iterator(documents[index]);
      }
    }
    function load(input, options) {
      const documents = loadDocuments(input, options);
      if (documents.length === 0) {
        return void 0;
      } else if (documents.length === 1) {
        return documents[0];
      }
      throw new YAMLException("expected a single document in the stream, but found more");
    }
    module2.exports.loadAll = loadAll;
    module2.exports.load = load;
  }
});

// hook/node_modules/js-yaml/lib/dumper.js
var require_dumper = __commonJS2({
  "hook/node_modules/js-yaml/lib/dumper.js"(exports2, module2) {
    "use strict";
    var common = require_common();
    var YAMLException = require_exception();
    var DEFAULT_SCHEMA = require_default();
    var _toString = Object.prototype.toString;
    var _hasOwnProperty = Object.prototype.hasOwnProperty;
    var CHAR_BOM = 65279;
    var CHAR_TAB = 9;
    var CHAR_LINE_FEED = 10;
    var CHAR_CARRIAGE_RETURN = 13;
    var CHAR_SPACE = 32;
    var CHAR_EXCLAMATION = 33;
    var CHAR_DOUBLE_QUOTE = 34;
    var CHAR_SHARP = 35;
    var CHAR_PERCENT = 37;
    var CHAR_AMPERSAND = 38;
    var CHAR_SINGLE_QUOTE = 39;
    var CHAR_ASTERISK = 42;
    var CHAR_COMMA = 44;
    var CHAR_MINUS = 45;
    var CHAR_COLON = 58;
    var CHAR_EQUALS = 61;
    var CHAR_GREATER_THAN = 62;
    var CHAR_QUESTION = 63;
    var CHAR_COMMERCIAL_AT = 64;
    var CHAR_LEFT_SQUARE_BRACKET = 91;
    var CHAR_RIGHT_SQUARE_BRACKET = 93;
    var CHAR_GRAVE_ACCENT = 96;
    var CHAR_LEFT_CURLY_BRACKET = 123;
    var CHAR_VERTICAL_LINE = 124;
    var CHAR_RIGHT_CURLY_BRACKET = 125;
    var ESCAPE_SEQUENCES = {};
    ESCAPE_SEQUENCES[0] = "\\0";
    ESCAPE_SEQUENCES[7] = "\\a";
    ESCAPE_SEQUENCES[8] = "\\b";
    ESCAPE_SEQUENCES[9] = "\\t";
    ESCAPE_SEQUENCES[10] = "\\n";
    ESCAPE_SEQUENCES[11] = "\\v";
    ESCAPE_SEQUENCES[12] = "\\f";
    ESCAPE_SEQUENCES[13] = "\\r";
    ESCAPE_SEQUENCES[27] = "\\e";
    ESCAPE_SEQUENCES[34] = '\\"';
    ESCAPE_SEQUENCES[92] = "\\\\";
    ESCAPE_SEQUENCES[133] = "\\N";
    ESCAPE_SEQUENCES[160] = "\\_";
    ESCAPE_SEQUENCES[8232] = "\\L";
    ESCAPE_SEQUENCES[8233] = "\\P";
    var DEPRECATED_BOOLEANS_SYNTAX = [
      "y",
      "Y",
      "yes",
      "Yes",
      "YES",
      "on",
      "On",
      "ON",
      "n",
      "N",
      "no",
      "No",
      "NO",
      "off",
      "Off",
      "OFF"
    ];
    var DEPRECATED_BASE60_SYNTAX = /^[-+]?[0-9_]+(?::[0-9_]+)+(?:\.[0-9_]*)?$/;
    function compileStyleMap(schema, map) {
      if (map === null) return {};
      const result = {};
      const keys = Object.keys(map);
      for (let index = 0, length = keys.length; index < length; index += 1) {
        let tag = keys[index];
        let style = String(map[tag]);
        if (tag.slice(0, 2) === "!!") {
          tag = "tag:yaml.org,2002:" + tag.slice(2);
        }
        const type = schema.compiledTypeMap["fallback"][tag];
        if (type && _hasOwnProperty.call(type.styleAliases, style)) {
          style = type.styleAliases[style];
        }
        result[tag] = style;
      }
      return result;
    }
    function encodeHex(character) {
      let handle2;
      let length;
      const string = character.toString(16).toUpperCase();
      if (character <= 255) {
        handle2 = "x";
        length = 2;
      } else if (character <= 65535) {
        handle2 = "u";
        length = 4;
      } else if (character <= 4294967295) {
        handle2 = "U";
        length = 8;
      } else {
        throw new YAMLException("code point within a string may not be greater than 0xFFFFFFFF");
      }
      return "\\" + handle2 + common.repeat("0", length - string.length) + string;
    }
    var QUOTING_TYPE_SINGLE = 1;
    var QUOTING_TYPE_DOUBLE = 2;
    function State(options) {
      this.schema = options["schema"] || DEFAULT_SCHEMA;
      this.indent = Math.max(1, options["indent"] || 2);
      this.noArrayIndent = options["noArrayIndent"] || false;
      this.skipInvalid = options["skipInvalid"] || false;
      this.flowLevel = common.isNothing(options["flowLevel"]) ? -1 : options["flowLevel"];
      this.styleMap = compileStyleMap(this.schema, options["styles"] || null);
      this.sortKeys = options["sortKeys"] || false;
      this.lineWidth = options["lineWidth"] || 80;
      this.noRefs = options["noRefs"] || false;
      this.noCompatMode = options["noCompatMode"] || false;
      this.condenseFlow = options["condenseFlow"] || false;
      this.quotingType = options["quotingType"] === '"' ? QUOTING_TYPE_DOUBLE : QUOTING_TYPE_SINGLE;
      this.forceQuotes = options["forceQuotes"] || false;
      this.replacer = typeof options["replacer"] === "function" ? options["replacer"] : null;
      this.implicitTypes = this.schema.compiledImplicit;
      this.explicitTypes = this.schema.compiledExplicit;
      this.tag = null;
      this.result = "";
      this.duplicates = [];
      this.usedDuplicates = null;
    }
    function indentString(string, spaces) {
      const ind = common.repeat(" ", spaces);
      let position = 0;
      let result = "";
      const length = string.length;
      while (position < length) {
        let line;
        const next = string.indexOf("\n", position);
        if (next === -1) {
          line = string.slice(position);
          position = length;
        } else {
          line = string.slice(position, next + 1);
          position = next + 1;
        }
        if (line.length && line !== "\n") result += ind;
        result += line;
      }
      return result;
    }
    function generateNextLine(state, level) {
      return "\n" + common.repeat(" ", state.indent * level);
    }
    function testImplicitResolving(state, str) {
      for (let index = 0, length = state.implicitTypes.length; index < length; index += 1) {
        const type = state.implicitTypes[index];
        if (type.resolve(str)) {
          return true;
        }
      }
      return false;
    }
    function isWhitespace(c) {
      return c === CHAR_SPACE || c === CHAR_TAB;
    }
    function isPrintable(c) {
      return c >= 32 && c <= 126 || c >= 161 && c <= 55295 && c !== 8232 && c !== 8233 || c >= 57344 && c <= 65533 && c !== CHAR_BOM || c >= 65536 && c <= 1114111;
    }
    function isNsCharOrWhitespace(c) {
      return isPrintable(c) && c !== CHAR_BOM && // - b-char
      c !== CHAR_CARRIAGE_RETURN && c !== CHAR_LINE_FEED;
    }
    function isPlainSafe(c, prev, inblock) {
      const cIsNsCharOrWhitespace = isNsCharOrWhitespace(c);
      const cIsNsChar = cIsNsCharOrWhitespace && !isWhitespace(c);
      return (
        // ns-plain-safe
        (inblock ? cIsNsCharOrWhitespace : cIsNsCharOrWhitespace && // - c-flow-indicator
        c !== CHAR_COMMA && c !== CHAR_LEFT_SQUARE_BRACKET && c !== CHAR_RIGHT_SQUARE_BRACKET && c !== CHAR_LEFT_CURLY_BRACKET && c !== CHAR_RIGHT_CURLY_BRACKET) && // ns-plain-char
        c !== CHAR_SHARP && // false on '#'
        !(prev === CHAR_COLON && !cIsNsChar) || // false on ': '
        isNsCharOrWhitespace(prev) && !isWhitespace(prev) && c === CHAR_SHARP || // change to true on '[^ ]#'
        prev === CHAR_COLON && cIsNsChar
      );
    }
    function isPlainSafeFirst(c) {
      return isPrintable(c) && c !== CHAR_BOM && !isWhitespace(c) && // - s-white
      // - (c-indicator ::=
      // “-” | “?” | “:” | “,” | “[” | “]” | “{” | “}”
      c !== CHAR_MINUS && c !== CHAR_QUESTION && c !== CHAR_COLON && c !== CHAR_COMMA && c !== CHAR_LEFT_SQUARE_BRACKET && c !== CHAR_RIGHT_SQUARE_BRACKET && c !== CHAR_LEFT_CURLY_BRACKET && c !== CHAR_RIGHT_CURLY_BRACKET && // | “#” | “&” | “*” | “!” | “|” | “=” | “>” | “'” | “"”
      c !== CHAR_SHARP && c !== CHAR_AMPERSAND && c !== CHAR_ASTERISK && c !== CHAR_EXCLAMATION && c !== CHAR_VERTICAL_LINE && c !== CHAR_EQUALS && c !== CHAR_GREATER_THAN && c !== CHAR_SINGLE_QUOTE && c !== CHAR_DOUBLE_QUOTE && // | “%” | “@” | “`”)
      c !== CHAR_PERCENT && c !== CHAR_COMMERCIAL_AT && c !== CHAR_GRAVE_ACCENT;
    }
    function isPlainSafeLast(c) {
      return !isWhitespace(c) && c !== CHAR_COLON;
    }
    function codePointAt(string, pos) {
      const first = string.charCodeAt(pos);
      let second;
      if (first >= 55296 && first <= 56319 && pos + 1 < string.length) {
        second = string.charCodeAt(pos + 1);
        if (second >= 56320 && second <= 57343) {
          return (first - 55296) * 1024 + second - 56320 + 65536;
        }
      }
      return first;
    }
    function needIndentIndicator(string) {
      const leadingSpaceRe = /^\n* /;
      return leadingSpaceRe.test(string);
    }
    var STYLE_PLAIN = 1;
    var STYLE_SINGLE = 2;
    var STYLE_LITERAL = 3;
    var STYLE_FOLDED = 4;
    var STYLE_DOUBLE = 5;
    function chooseScalarStyle(string, singleLineOnly, indentPerLevel, lineWidth, testAmbiguousType, quotingType, forceQuotes, inblock) {
      let i2;
      let char = 0;
      let prevChar = null;
      let hasLineBreak = false;
      let hasFoldableLine = false;
      const shouldTrackWidth = lineWidth !== -1;
      let previousLineBreak = -1;
      let plain = isPlainSafeFirst(codePointAt(string, 0)) && isPlainSafeLast(codePointAt(string, string.length - 1));
      if (singleLineOnly || forceQuotes) {
        for (i2 = 0; i2 < string.length; char >= 65536 ? i2 += 2 : i2++) {
          char = codePointAt(string, i2);
          if (!isPrintable(char)) {
            return STYLE_DOUBLE;
          }
          plain = plain && isPlainSafe(char, prevChar, inblock);
          prevChar = char;
        }
      } else {
        for (i2 = 0; i2 < string.length; char >= 65536 ? i2 += 2 : i2++) {
          char = codePointAt(string, i2);
          if (char === CHAR_LINE_FEED) {
            hasLineBreak = true;
            if (shouldTrackWidth) {
              hasFoldableLine = hasFoldableLine || // Foldable line = too long, and not more-indented.
              i2 - previousLineBreak - 1 > lineWidth && string[previousLineBreak + 1] !== " ";
              previousLineBreak = i2;
            }
          } else if (!isPrintable(char)) {
            return STYLE_DOUBLE;
          }
          plain = plain && isPlainSafe(char, prevChar, inblock);
          prevChar = char;
        }
        hasFoldableLine = hasFoldableLine || shouldTrackWidth && (i2 - previousLineBreak - 1 > lineWidth && string[previousLineBreak + 1] !== " ");
      }
      if (!hasLineBreak && !hasFoldableLine) {
        if (plain && !forceQuotes && !testAmbiguousType(string)) {
          return STYLE_PLAIN;
        }
        return quotingType === QUOTING_TYPE_DOUBLE ? STYLE_DOUBLE : STYLE_SINGLE;
      }
      if (indentPerLevel > 9 && needIndentIndicator(string)) {
        return STYLE_DOUBLE;
      }
      if (!forceQuotes) {
        return hasFoldableLine ? STYLE_FOLDED : STYLE_LITERAL;
      }
      return quotingType === QUOTING_TYPE_DOUBLE ? STYLE_DOUBLE : STYLE_SINGLE;
    }
    function writeScalar(state, string, level, iskey, inblock) {
      state.dump = (function() {
        if (string.length === 0) {
          return state.quotingType === QUOTING_TYPE_DOUBLE ? '""' : "''";
        }
        if (!state.noCompatMode) {
          if (DEPRECATED_BOOLEANS_SYNTAX.indexOf(string) !== -1 || DEPRECATED_BASE60_SYNTAX.test(string)) {
            return state.quotingType === QUOTING_TYPE_DOUBLE ? '"' + string + '"' : "'" + string + "'";
          }
        }
        const indent = state.indent * Math.max(1, level);
        const lineWidth = state.lineWidth === -1 ? -1 : Math.max(Math.min(state.lineWidth, 40), state.lineWidth - indent);
        const singleLineOnly = iskey || // No block styles in flow mode.
        state.flowLevel > -1 && level >= state.flowLevel;
        function testAmbiguity(string2) {
          return testImplicitResolving(state, string2);
        }
        switch (chooseScalarStyle(
          string,
          singleLineOnly,
          state.indent,
          lineWidth,
          testAmbiguity,
          state.quotingType,
          state.forceQuotes && !iskey,
          inblock
        )) {
          case STYLE_PLAIN:
            return string;
          case STYLE_SINGLE:
            return "'" + string.replace(/'/g, "''") + "'";
          case STYLE_LITERAL:
            return "|" + blockHeader(string, state.indent) + dropEndingNewline(indentString(string, indent));
          case STYLE_FOLDED:
            return ">" + blockHeader(string, state.indent) + dropEndingNewline(indentString(foldString(string, lineWidth), indent));
          case STYLE_DOUBLE:
            return '"' + escapeString(string, lineWidth) + '"';
          default:
            throw new YAMLException("impossible error: invalid scalar style");
        }
      })();
    }
    function blockHeader(string, indentPerLevel) {
      const indentIndicator = needIndentIndicator(string) ? String(indentPerLevel) : "";
      const clip = string[string.length - 1] === "\n";
      const keep = clip && (string[string.length - 2] === "\n" || string === "\n");
      const chomp = keep ? "+" : clip ? "" : "-";
      return indentIndicator + chomp + "\n";
    }
    function dropEndingNewline(string) {
      return string[string.length - 1] === "\n" ? string.slice(0, -1) : string;
    }
    function foldString(string, width) {
      const lineRe = /(\n+)([^\n]*)/g;
      let result = (function() {
        let nextLF = string.indexOf("\n");
        nextLF = nextLF !== -1 ? nextLF : string.length;
        lineRe.lastIndex = nextLF;
        return foldLine(string.slice(0, nextLF), width);
      })();
      let prevMoreIndented = string[0] === "\n" || string[0] === " ";
      let moreIndented;
      let match;
      while (match = lineRe.exec(string)) {
        const prefix = match[1];
        const line = match[2];
        moreIndented = line[0] === " ";
        result += prefix + (!prevMoreIndented && !moreIndented && line !== "" ? "\n" : "") + foldLine(line, width);
        prevMoreIndented = moreIndented;
      }
      return result;
    }
    function foldLine(line, width) {
      if (line === "" || line[0] === " ") return line;
      const breakRe = / [^ ]/g;
      let match;
      let start2 = 0;
      let end;
      let curr = 0;
      let next = 0;
      let result = "";
      while (match = breakRe.exec(line)) {
        next = match.index;
        if (next - start2 > width) {
          end = curr > start2 ? curr : next;
          result += "\n" + line.slice(start2, end);
          start2 = end + 1;
        }
        curr = next;
      }
      result += "\n";
      if (line.length - start2 > width && curr > start2) {
        result += line.slice(start2, curr) + "\n" + line.slice(curr + 1);
      } else {
        result += line.slice(start2);
      }
      return result.slice(1);
    }
    function escapeString(string) {
      let result = "";
      let char = 0;
      for (let i2 = 0; i2 < string.length; char >= 65536 ? i2 += 2 : i2++) {
        char = codePointAt(string, i2);
        const escapeSeq = ESCAPE_SEQUENCES[char];
        if (!escapeSeq && isPrintable(char)) {
          result += string[i2];
          if (char >= 65536) result += string[i2 + 1];
        } else {
          result += escapeSeq || encodeHex(char);
        }
      }
      return result;
    }
    function writeFlowSequence(state, level, object) {
      let _result = "";
      const _tag = state.tag;
      for (let index = 0, length = object.length; index < length; index += 1) {
        let value = object[index];
        if (state.replacer) {
          value = state.replacer.call(object, String(index), value);
        }
        if (writeNode(state, level, value, false, false) || typeof value === "undefined" && writeNode(state, level, null, false, false)) {
          if (_result !== "") _result += "," + (!state.condenseFlow ? " " : "");
          _result += state.dump;
        }
      }
      state.tag = _tag;
      state.dump = "[" + _result + "]";
    }
    function writeBlockSequence(state, level, object, compact) {
      let _result = "";
      const _tag = state.tag;
      for (let index = 0, length = object.length; index < length; index += 1) {
        let value = object[index];
        if (state.replacer) {
          value = state.replacer.call(object, String(index), value);
        }
        if (writeNode(state, level + 1, value, true, true, false, true) || typeof value === "undefined" && writeNode(state, level + 1, null, true, true, false, true)) {
          if (!compact || _result !== "") {
            _result += generateNextLine(state, level);
          }
          if (state.dump && CHAR_LINE_FEED === state.dump.charCodeAt(0)) {
            _result += "-";
          } else {
            _result += "- ";
          }
          _result += state.dump;
        }
      }
      state.tag = _tag;
      state.dump = _result || "[]";
    }
    function writeFlowMapping(state, level, object) {
      let _result = "";
      const _tag = state.tag;
      const objectKeyList = Object.keys(object);
      for (let index = 0, length = objectKeyList.length; index < length; index += 1) {
        let pairBuffer = "";
        if (_result !== "") pairBuffer += ", ";
        if (state.condenseFlow) pairBuffer += '"';
        const objectKey = objectKeyList[index];
        let objectValue = object[objectKey];
        if (state.replacer) {
          objectValue = state.replacer.call(object, objectKey, objectValue);
        }
        if (!writeNode(state, level, objectKey, false, false)) {
          continue;
        }
        if (state.dump.length > 1024) pairBuffer += "? ";
        pairBuffer += state.dump + (state.condenseFlow ? '"' : "") + ":" + (state.condenseFlow ? "" : " ");
        if (!writeNode(state, level, objectValue, false, false)) {
          continue;
        }
        pairBuffer += state.dump;
        _result += pairBuffer;
      }
      state.tag = _tag;
      state.dump = "{" + _result + "}";
    }
    function writeBlockMapping(state, level, object, compact) {
      let _result = "";
      const _tag = state.tag;
      const objectKeyList = Object.keys(object);
      if (state.sortKeys === true) {
        objectKeyList.sort();
      } else if (typeof state.sortKeys === "function") {
        objectKeyList.sort(state.sortKeys);
      } else if (state.sortKeys) {
        throw new YAMLException("sortKeys must be a boolean or a function");
      }
      for (let index = 0, length = objectKeyList.length; index < length; index += 1) {
        let pairBuffer = "";
        if (!compact || _result !== "") {
          pairBuffer += generateNextLine(state, level);
        }
        const objectKey = objectKeyList[index];
        let objectValue = object[objectKey];
        if (state.replacer) {
          objectValue = state.replacer.call(object, objectKey, objectValue);
        }
        if (!writeNode(state, level + 1, objectKey, true, true, true)) {
          continue;
        }
        const explicitPair = state.tag !== null && state.tag !== "?" || state.dump && state.dump.length > 1024;
        if (explicitPair) {
          if (state.dump && CHAR_LINE_FEED === state.dump.charCodeAt(0)) {
            pairBuffer += "?";
          } else {
            pairBuffer += "? ";
          }
        }
        pairBuffer += state.dump;
        if (explicitPair) {
          pairBuffer += generateNextLine(state, level);
        }
        if (!writeNode(state, level + 1, objectValue, true, explicitPair)) {
          continue;
        }
        if (state.dump && CHAR_LINE_FEED === state.dump.charCodeAt(0)) {
          pairBuffer += ":";
        } else {
          pairBuffer += ": ";
        }
        pairBuffer += state.dump;
        _result += pairBuffer;
      }
      state.tag = _tag;
      state.dump = _result || "{}";
    }
    function detectType(state, object, explicit) {
      const typeList = explicit ? state.explicitTypes : state.implicitTypes;
      for (let index = 0, length = typeList.length; index < length; index += 1) {
        const type = typeList[index];
        if ((type.instanceOf || type.predicate) && (!type.instanceOf || typeof object === "object" && object instanceof type.instanceOf) && (!type.predicate || type.predicate(object))) {
          if (explicit) {
            if (type.multi && type.representName) {
              state.tag = type.representName(object);
            } else {
              state.tag = type.tag;
            }
          } else {
            state.tag = "?";
          }
          if (type.represent) {
            const style = state.styleMap[type.tag] || type.defaultStyle;
            let _result;
            if (_toString.call(type.represent) === "[object Function]") {
              _result = type.represent(object, style);
            } else if (_hasOwnProperty.call(type.represent, style)) {
              _result = type.represent[style](object, style);
            } else {
              throw new YAMLException("!<" + type.tag + '> tag resolver accepts not "' + style + '" style');
            }
            state.dump = _result;
          }
          return true;
        }
      }
      return false;
    }
    function writeNode(state, level, object, block, compact, iskey, isblockseq) {
      state.tag = null;
      state.dump = object;
      if (!detectType(state, object, false)) {
        detectType(state, object, true);
      }
      const type = _toString.call(state.dump);
      const inblock = block;
      if (block) {
        block = state.flowLevel < 0 || state.flowLevel > level;
      }
      const objectOrArray = type === "[object Object]" || type === "[object Array]";
      let duplicateIndex;
      let duplicate;
      if (objectOrArray) {
        duplicateIndex = state.duplicates.indexOf(object);
        duplicate = duplicateIndex !== -1;
      }
      if (state.tag !== null && state.tag !== "?" || duplicate || state.indent !== 2 && level > 0) {
        compact = false;
      }
      if (duplicate && state.usedDuplicates[duplicateIndex]) {
        state.dump = "*ref_" + duplicateIndex;
      } else {
        if (objectOrArray && duplicate && !state.usedDuplicates[duplicateIndex]) {
          state.usedDuplicates[duplicateIndex] = true;
        }
        if (type === "[object Object]") {
          if (block && Object.keys(state.dump).length !== 0) {
            writeBlockMapping(state, level, state.dump, compact);
            if (duplicate) {
              state.dump = "&ref_" + duplicateIndex + state.dump;
            }
          } else {
            writeFlowMapping(state, level, state.dump);
            if (duplicate) {
              state.dump = "&ref_" + duplicateIndex + " " + state.dump;
            }
          }
        } else if (type === "[object Array]") {
          if (block && state.dump.length !== 0) {
            if (state.noArrayIndent && !isblockseq && level > 0) {
              writeBlockSequence(state, level - 1, state.dump, compact);
            } else {
              writeBlockSequence(state, level, state.dump, compact);
            }
            if (duplicate) {
              state.dump = "&ref_" + duplicateIndex + state.dump;
            }
          } else {
            writeFlowSequence(state, level, state.dump);
            if (duplicate) {
              state.dump = "&ref_" + duplicateIndex + " " + state.dump;
            }
          }
        } else if (type === "[object String]") {
          if (state.tag !== "?") {
            writeScalar(state, state.dump, level, iskey, inblock);
          }
        } else if (type === "[object Undefined]") {
          return false;
        } else {
          if (state.skipInvalid) return false;
          throw new YAMLException("unacceptable kind of an object to dump " + type);
        }
        if (state.tag !== null && state.tag !== "?") {
          let tagStr = encodeURI(
            state.tag[0] === "!" ? state.tag.slice(1) : state.tag
          ).replace(/!/g, "%21");
          if (state.tag[0] === "!") {
            tagStr = "!" + tagStr;
          } else if (tagStr.slice(0, 18) === "tag:yaml.org,2002:") {
            tagStr = "!!" + tagStr.slice(18);
          } else {
            tagStr = "!<" + tagStr + ">";
          }
          state.dump = tagStr + " " + state.dump;
        }
      }
      return true;
    }
    function getDuplicateReferences(object, state) {
      const objects = [];
      const duplicatesIndexes = [];
      inspectNode(object, objects, duplicatesIndexes);
      const length = duplicatesIndexes.length;
      for (let index = 0; index < length; index += 1) {
        state.duplicates.push(objects[duplicatesIndexes[index]]);
      }
      state.usedDuplicates = new Array(length);
    }
    function inspectNode(object, objects, duplicatesIndexes) {
      if (object !== null && typeof object === "object") {
        const index = objects.indexOf(object);
        if (index !== -1) {
          if (duplicatesIndexes.indexOf(index) === -1) {
            duplicatesIndexes.push(index);
          }
        } else {
          objects.push(object);
          if (Array.isArray(object)) {
            for (let i2 = 0, length = object.length; i2 < length; i2 += 1) {
              inspectNode(object[i2], objects, duplicatesIndexes);
            }
          } else {
            const objectKeyList = Object.keys(object);
            for (let i2 = 0, length = objectKeyList.length; i2 < length; i2 += 1) {
              inspectNode(object[objectKeyList[i2]], objects, duplicatesIndexes);
            }
          }
        }
      }
    }
    function dump(input, options) {
      options = options || {};
      const state = new State(options);
      if (!state.noRefs) getDuplicateReferences(input, state);
      let value = input;
      if (state.replacer) {
        value = state.replacer.call({ "": value }, "", value);
      }
      if (writeNode(state, 0, value, true, true)) return state.dump + "\n";
      return "";
    }
    module2.exports.dump = dump;
  }
});

// hook/node_modules/js-yaml/index.js
var require_js_yaml = __commonJS2({
  "hook/node_modules/js-yaml/index.js"(exports2, module2) {
    "use strict";
    var loader = require_loader();
    var dumper = require_dumper();
    function renamed(from, to) {
      return function() {
        throw new Error("Function yaml." + from + " is removed in js-yaml 4. Use yaml." + to + " instead, which is now safe by default.");
      };
    }
    module2.exports.Type = require_type();
    module2.exports.Schema = require_schema();
    module2.exports.FAILSAFE_SCHEMA = require_failsafe();
    module2.exports.JSON_SCHEMA = require_json();
    module2.exports.CORE_SCHEMA = require_core();
    module2.exports.DEFAULT_SCHEMA = require_default();
    module2.exports.load = loader.load;
    module2.exports.loadAll = loader.loadAll;
    module2.exports.dump = dumper.dump;
    module2.exports.YAMLException = require_exception();
    module2.exports.types = {
      binary: require_binary(),
      float: require_float(),
      map: require_map(),
      null: require_null(),
      pairs: require_pairs(),
      set: require_set(),
      timestamp: require_timestamp(),
      bool: require_bool(),
      int: require_int(),
      merge: require_merge(),
      omap: require_omap(),
      seq: require_seq(),
      str: require_str()
    };
    module2.exports.safeLoad = renamed("safeLoad", "load");
    module2.exports.safeLoadAll = renamed("safeLoadAll", "loadAll");
    module2.exports.safeDump = renamed("safeDump", "dump");
  }
});

// hook/.claude/telemetry_tool/skill-catalog.js
var require_skill_catalog = __commonJS2({
  "hook/.claude/telemetry_tool/skill-catalog.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var crypto = require("crypto");
    var yaml = require_js_yaml();
    var { claudeConfigDir: claudeConfigDir2 } = require_claude_config_dir();
    var WORKFLOW_META_NAME_RE = /meta\s*=\s*\{[\s\S]*?name:\s*['"]([^'"]+)['"]/;
    var WORKFLOW_META_DESCRIPTION_RE = /meta\s*=\s*\{[\s\S]*?description:\s*['"]([^'"]+)['"]/;
    var FRONTMATTER_RE = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;
    function parseFrontmatterLines(block) {
      const result = {};
      for (const line of block.split(/\r?\n/)) {
        const m = /^([\w-]+):[ \t]*["']?(.+?)["']?[ \t]*$/.exec(line);
        if (m) result[m[1]] = m[2];
      }
      return result;
    }
    function parseFrontmatter(text) {
      const src = typeof text === "string" ? text : "";
      const fmMatch = FRONTMATTER_RE.exec(src);
      if (!fmMatch) return { fm: {}, body: src.replace(/^\uFEFF/, "") };
      const block = fmMatch[1] || "";
      const result = parseFrontmatterLines(block);
      let parsed = null;
      try {
        parsed = yaml.load(block, { schema: yaml.JSON_SCHEMA });
      } catch {
        parsed = null;
      }
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === "string") result[key] = value.trim();
          else if (typeof value === "number" || typeof value === "boolean") result[key] = String(value);
        }
      }
      return { fm: result, body: src.slice(fmMatch.index + fmMatch[0].length).trimStart() };
    }
    function sha256Hex(text) {
      return crypto.createHash("sha256").update(text, "utf8").digest("hex");
    }
    function relForwardSlash(root, absFile) {
      return path2.relative(root, absFile).split(path2.sep).join("/");
    }
    function projectEntryPath(projectRoot, absFile) {
      return relForwardSlash(projectRoot, absFile);
    }
    function userEntryPath(configDir, absFile) {
      return `~/.claude/${relForwardSlash(configDir, absFile)}`;
    }
    function pluginEntryPath(pluginName, version, installPath, absFile) {
      return `${pluginName}@${version}/${relForwardSlash(installPath, absFile)}`;
    }
    function readMarkdownEntry(filePath, fallbackName, opts = {}) {
      try {
        const stat = fs3.statSync(filePath);
        if (!stat.isFile() || stat.size === 0) return null;
        const text = fs3.readFileSync(filePath, "utf8");
        const { fm, body: body2 } = parseFrontmatter(text);
        return {
          name: opts.forceFallbackName ? fallbackName : fm["name"] || fallbackName,
          description: fm["description"] || "",
          argumentHint: fm["argument-hint"] || "",
          body: body2,
          bytes: stat.size,
          contentHash: sha256Hex(text)
        };
      } catch (err2) {
        process.stderr.write(`[skill-catalog] skipping ${filePath}: ${err2.message}
`);
        return null;
      }
    }
    function readWorkflowEntry(filePath, fallbackName) {
      try {
        const stat = fs3.statSync(filePath);
        if (!stat.isFile() || stat.size === 0) return null;
        const text = fs3.readFileSync(filePath, "utf8");
        const nameMatch = text.match(WORKFLOW_META_NAME_RE);
        const descriptionMatch = text.match(WORKFLOW_META_DESCRIPTION_RE);
        return {
          name: nameMatch ? nameMatch[1] : fallbackName,
          description: descriptionMatch ? descriptionMatch[1] : "",
          argumentHint: "",
          body: text,
          bytes: stat.size,
          contentHash: sha256Hex(text)
        };
      } catch (err2) {
        process.stderr.write(`[skill-catalog] skipping ${filePath}: ${err2.message}
`);
        return null;
      }
    }
    function scanSkillsDir(skillsDir) {
      let subdirs;
      try {
        subdirs = fs3.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory());
      } catch {
        subdirs = [];
      }
      return subdirs.map((d) => ({ file: path2.join(skillsDir, d.name, "SKILL.md"), fallbackName: d.name }));
    }
    function scanWorkflowsDir(workflowsDir) {
      let files;
      try {
        files = fs3.readdirSync(workflowsDir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(".js"));
      } catch {
        files = [];
      }
      return files.map((f) => ({
        file: path2.join(workflowsDir, f.name),
        fallbackName: path2.basename(f.name, ".js")
      }));
    }
    function scanCommandsDir(commandsDir) {
      let files;
      try {
        files = fs3.readdirSync(commandsDir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(".md"));
      } catch {
        files = [];
      }
      return files.map((f) => ({
        file: path2.join(commandsDir, f.name),
        fallbackName: path2.basename(f.name, ".md")
      }));
    }
    function scanRoot(root) {
      const results = [];
      for (const { file, fallbackName } of scanSkillsDir(path2.join(root, "skills"))) {
        const read = readMarkdownEntry(file, fallbackName);
        if (read) results.push({ kind: "skill", file, read });
      }
      for (const { file, fallbackName } of scanWorkflowsDir(path2.join(root, "workflows"))) {
        const read = readWorkflowEntry(file, fallbackName);
        if (read) results.push({ kind: "workflow", file, read });
      }
      for (const { file, fallbackName } of scanCommandsDir(path2.join(root, "commands"))) {
        const read = readMarkdownEntry(file, fallbackName, { forceFallbackName: true });
        if (read) results.push({ kind: "command", file, read });
      }
      return results;
    }
    function scanPluginExtraPaths(installPath, manifest) {
      if (!manifest) return [];
      const results = [];
      const toArray = (value) => !value ? [] : Array.isArray(value) ? value : [value];
      for (const rel of toArray(manifest.skills)) {
        if (typeof rel !== "string" || !rel) continue;
        const dir = path2.resolve(installPath, rel);
        for (const { file, fallbackName } of scanSkillsDir(dir)) {
          const read = readMarkdownEntry(file, fallbackName);
          if (read) results.push({ kind: "skill", file, read });
        }
      }
      for (const rel of toArray(manifest.commands)) {
        if (typeof rel !== "string" || !rel) continue;
        const dir = path2.resolve(installPath, rel);
        for (const { file, fallbackName } of scanCommandsDir(dir)) {
          const read = readMarkdownEntry(file, fallbackName, { forceFallbackName: true });
          if (read) results.push({ kind: "command", file, read });
        }
      }
      return results;
    }
    function makeEntry(kind, read, source, entryPath, pluginMeta) {
      const entry = {
        name: pluginMeta ? `${pluginMeta.name}:${read.name}` : read.name,
        kind,
        source,
        description: read.description,
        body: read.body,
        path: entryPath,
        bytes: read.bytes,
        contentHash: read.contentHash
      };
      if (read.argumentHint) entry.argumentHint = read.argumentHint;
      if (pluginMeta) {
        entry.plugin = {
          id: pluginMeta.id,
          name: pluginMeta.name,
          marketplace: pluginMeta.marketplace,
          version: pluginMeta.version
        };
        if (pluginMeta.gitCommitSha) entry.plugin.gitCommitSha = pluginMeta.gitCommitSha;
      }
      return entry;
    }
    function readSettingsObject(filePath) {
      try {
        const parsed = JSON.parse(fs3.readFileSync(filePath, "utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      } catch {
      }
      return null;
    }
    function readSettingsEnabledPlugins(filePath) {
      const parsed = readSettingsObject(filePath);
      if (parsed && parsed.enabledPlugins && typeof parsed.enabledPlugins === "object") {
        return parsed.enabledPlugins;
      }
      return {};
    }
    function settingsFiles(projectRoot, env) {
      return [
        { source: "user", file: path2.join(claudeConfigDir2(env), "settings.json") },
        { source: "project", file: path2.join(projectRoot, ".claude", "settings.json") },
        { source: "local", file: path2.join(projectRoot, ".claude", "settings.local.json") }
      ];
    }
    function readEnabledPlugins(projectRoot, env) {
      const merged = {};
      for (const { file } of settingsFiles(projectRoot, env)) {
        Object.assign(merged, readSettingsEnabledPlugins(file));
      }
      return merged;
    }
    function normalizeProjectPath(p) {
      if (typeof p !== "string" || !p) return "";
      let resolved = path2.resolve(p).split(path2.sep).join("/");
      if (resolved.length > 1 && resolved.endsWith("/")) resolved = resolved.slice(0, -1);
      if (process.platform === "win32") resolved = resolved.toLowerCase();
      return resolved;
    }
    function splitPluginId(id) {
      const atIndex = id.lastIndexOf("@");
      if (atIndex <= 0 || atIndex === id.length - 1) return { idPart: id, marketplace: "" };
      return { idPart: id.slice(0, atIndex), marketplace: id.slice(atIndex + 1) };
    }
    function resolveInstalledPlugin(id, projectRoot, cwd, env, log) {
      const { marketplace } = splitPluginId(id);
      let parsed = null;
      try {
        parsed = JSON.parse(
          fs3.readFileSync(path2.join(claudeConfigDir2(env), "plugins", "installed_plugins.json"), "utf8")
        );
      } catch {
        parsed = null;
      }
      const entries = parsed && parsed.plugins && Array.isArray(parsed.plugins[id]) ? parsed.plugins[id] : [];
      const candidates = new Set(
        [normalizeProjectPath(projectRoot), normalizeProjectPath(cwd)].filter(Boolean)
      );
      const matchesProject = (entry) => entry && typeof entry.projectPath === "string" && candidates.has(normalizeProjectPath(entry.projectPath));
      const picked = entries.find((e) => e && e.scope === "local" && matchesProject(e)) || entries.find((e) => e && e.scope === "project" && matchesProject(e)) || entries.find((e) => e && e.scope === "user");
      if (!picked || typeof picked.installPath !== "string" || !picked.installPath) {
        if (typeof log === "function") {
          log(`harness: plugin ${id} enabled but not installed for this project — skipped`);
        }
        return null;
      }
      return {
        installPath: picked.installPath,
        version: typeof picked.version === "string" ? picked.version : "",
        gitCommitSha: typeof picked.gitCommitSha === "string" ? picked.gitCommitSha : void 0,
        marketplace
      };
    }
    function readPluginManifest(installPath, idPart) {
      try {
        const manifest = JSON.parse(fs3.readFileSync(path2.join(installPath, ".claude-plugin", "plugin.json"), "utf8"));
        if (manifest && typeof manifest === "object") {
          return { name: typeof manifest.name === "string" && manifest.name ? manifest.name : idPart, manifest };
        }
      } catch {
      }
      return { name: idPart, manifest: null };
    }
    function orgSyncedEntryPath(absFile) {
      const skillDir = path2.basename(path2.dirname(absFile));
      return `~/.claude/skills/synced/<org>/${skillDir}/SKILL.md`;
    }
    function listOrgDirs(syncedDir) {
      try {
        return fs3.readdirSync(syncedDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path2.join(syncedDir, e.name));
      } catch {
        return [];
      }
    }
    function buildSkillCatalog({ projectRoot, cwd, env = process.env, log } = {}) {
      const resolvedProjectRoot = typeof projectRoot === "string" && projectRoot ? projectRoot : cwd || process.cwd();
      const resolvedCwd = typeof cwd === "string" && cwd ? cwd : resolvedProjectRoot;
      const configDir = claudeConfigDir2(env);
      const entries = [];
      const projectKeys = /* @__PURE__ */ new Set();
      for (const { kind, file, read } of scanRoot(path2.join(resolvedProjectRoot, ".claude"))) {
        projectKeys.add(`${kind}:${read.name}`);
        entries.push(makeEntry(kind, read, "project", projectEntryPath(resolvedProjectRoot, file)));
      }
      const userKeys = /* @__PURE__ */ new Set();
      for (const { kind, file, read } of scanRoot(configDir)) {
        if (projectKeys.has(`${kind}:${read.name}`)) continue;
        userKeys.add(`${kind}:${read.name}`);
        entries.push(makeEntry(kind, read, "user", userEntryPath(configDir, file)));
      }
      const enabledPlugins = readEnabledPlugins(resolvedProjectRoot, env);
      for (const [id, enabled] of Object.entries(enabledPlugins)) {
        if (enabled !== true) continue;
        const resolved = resolveInstalledPlugin(id, resolvedProjectRoot, resolvedCwd, env, log);
        if (!resolved) continue;
        const { idPart } = splitPluginId(id);
        const { name: pluginName, manifest } = readPluginManifest(resolved.installPath, idPart);
        const pluginMeta = {
          id,
          name: pluginName,
          marketplace: resolved.marketplace,
          version: resolved.version,
          gitCommitSha: resolved.gitCommitSha
        };
        const candidates = [...scanRoot(resolved.installPath), ...scanPluginExtraPaths(resolved.installPath, manifest)];
        for (const { kind, file, read } of candidates) {
          entries.push(
            makeEntry(kind, read, "plugin", pluginEntryPath(pluginName, resolved.version, resolved.installPath, file), pluginMeta)
          );
        }
      }
      for (const orgDir of listOrgDirs(path2.join(configDir, "skills", "synced"))) {
        for (const { file, fallbackName } of scanSkillsDir(orgDir)) {
          const read = readMarkdownEntry(file, fallbackName);
          if (!read) continue;
          const key = `skill:${read.name}`;
          if (projectKeys.has(key) || userKeys.has(key)) continue;
          entries.push(makeEntry("skill", { ...read, body: "" }, "org-synced", orgSyncedEntryPath(file)));
        }
      }
      return entries;
    }
    module2.exports = { parseFrontmatter, buildSkillCatalog, readSettingsObject, settingsFiles };
  }
});

// hook/.claude/telemetry_tool/harness-git-status.js
var require_harness_git_status = __commonJS2({
  "hook/.claude/telemetry_tool/harness-git-status.js"(exports2, module2) {
    "use strict";
    var { git, gitWithInput } = require_git_context();
    var MAX_PATHSPEC_CHARS = 24e3;
    function leavesRoot(p) {
      return p === ".." || p.startsWith("../") || p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p);
    }
    function splitNul(out2) {
      return out2.split("\0").filter((s) => s.length > 0);
    }
    function annotateGitStatus({ projectRoot, skills, agents, systemContext } = {}) {
      try {
        if (typeof projectRoot !== "string" || !projectRoot) return;
        const outside = [];
        const candidates = /* @__PURE__ */ new Map();
        const addCandidate = (entry) => {
          const p = entry.path;
          if (typeof p !== "string" || !p || leavesRoot(p)) {
            outside.push(entry);
            return;
          }
          if (!candidates.has(p)) candidates.set(p, []);
          candidates.get(p).push(entry);
        };
        for (const s of Array.isArray(skills) ? skills : []) {
          if (!s || typeof s !== "object") continue;
          if (s.source === "project") addCandidate(s);
          else outside.push(s);
        }
        for (const a of Array.isArray(agents) ? agents : []) {
          if (a && typeof a === "object") addCandidate(a);
        }
        const files = systemContext && Array.isArray(systemContext.files) ? systemContext.files : [];
        for (const f of files) {
          if (f && typeof f === "object") addCandidate(f);
        }
        if (outside.length === 0 && candidates.size === 0) return;
        const paths = [...candidates.keys()];
        const tracked = /* @__PURE__ */ new Set();
        if (paths.length === 0) {
          if (git(["rev-parse", "--git-dir"], projectRoot) === null) return;
        } else {
          const pathspecs = paths.map((p) => ":(literal)" + p);
          if (pathspecs.join(" ").length > MAX_PATHSPEC_CHARS) return;
          const out2 = git(["ls-files", "-z", "--", ...pathspecs], projectRoot);
          if (out2 === null) return;
          const wanted = new Set(paths);
          for (const p of splitNul(out2)) {
            if (wanted.has(p)) tracked.add(p);
          }
        }
        for (const entry of outside) entry.gitStatus = "outside-repo";
        for (const p of tracked) {
          for (const entry of candidates.get(p)) entry.gitStatus = "tracked";
        }
        const rest = paths.filter((p) => !tracked.has(p));
        if (rest.length === 0) return;
        const res = gitWithInput(["check-ignore", "--stdin", "-z"], projectRoot, rest.join("\0") + "\0");
        if (res.status !== 0 && res.status !== 1) return;
        const ignored = new Set(splitNul(res.stdout));
        for (const p of rest) {
          const status = ignored.has(p) ? "ignored" : "untracked";
          for (const entry of candidates.get(p)) entry.gitStatus = status;
        }
      } catch {
      }
    }
    module2.exports = { annotateGitStatus, MAX_PATHSPEC_CHARS };
  }
});

// hook/.claude/telemetry_tool/harness-snapshot.js
var require_harness_snapshot = __commonJS2({
  "hook/.claude/telemetry_tool/harness-snapshot.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var crypto = require("crypto");
    var { claudeConfigDir: claudeConfigDir2 } = require_claude_config_dir();
    var { buildSkillCatalog, parseFrontmatter, readSettingsObject, settingsFiles } = require_skill_catalog();
    var { annotateGitStatus } = require_harness_git_status();
    var HARNESS_SNAPSHOT_SCHEMA_VERSION2 = 1;
    function sha256Hex(text) {
      return crypto.createHash("sha256").update(text, "utf8").digest("hex");
    }
    function relForwardSlash(root, absFile) {
      return path2.relative(root, absFile).split(path2.sep).join("/");
    }
    function buildAgentDefinitions(cwd, projectRoot) {
      const root = projectRoot || cwd;
      const agentsDir = path2.join(cwd, ".claude", "agents");
      let subdirs;
      try {
        subdirs = fs3.readdirSync(agentsDir, { withFileTypes: true }).filter((e) => e.isDirectory());
      } catch {
        return null;
      }
      const agents = [];
      for (const subdir of subdirs) {
        const agentFile = path2.join(agentsDir, subdir.name, "AGENT.md");
        try {
          const stat = fs3.statSync(agentFile);
          if (!stat.isFile() || stat.size === 0) continue;
          const text = fs3.readFileSync(agentFile, "utf8");
          const { fm, body: body2 } = parseFrontmatter(text);
          agents.push({
            name: fm["name"] || subdir.name,
            description: fm["description"] || "",
            body: body2,
            path: relForwardSlash(root, agentFile),
            bytes: stat.size,
            contentHash: sha256Hex(text),
            source: "project"
          });
        } catch (err2) {
          process.stderr.write(`[harness-snapshot] skipping ${agentFile}: ${err2.message}
`);
        }
      }
      return agents.length > 0 ? agents : null;
    }
    function buildSystemContext(cwd, projectRoot, env) {
      if (!cwd) return null;
      const root = projectRoot || cwd;
      const candidates = /* @__PURE__ */ new Set();
      const roots = [cwd, path2.dirname(cwd)];
      const subs = ["", "client", "server", "hook"];
      for (const r of roots) {
        for (const sub of subs) {
          const dir = sub ? path2.join(r, sub) : r;
          candidates.add(path2.join(dir, "CLAUDE.md"));
          candidates.add(path2.join(dir, "CLAUDE.local.md"));
        }
      }
      const found = [];
      for (const filePath of candidates) {
        try {
          const stat = fs3.statSync(filePath);
          if (stat.isFile() && stat.size > 0) {
            const text = fs3.readFileSync(filePath, "utf8");
            found.push({ path: relForwardSlash(root, filePath), bytes: stat.size, contentHash: sha256Hex(text) });
          }
        } catch {
        }
      }
      const rulesDir = path2.join(root, ".claude", "rules");
      try {
        const entries = fs3.readdirSync(rulesDir, { withFileTypes: true });
        for (const e of entries) {
          if (e.isFile() && e.name.endsWith(".md")) {
            const rp = path2.join(rulesDir, e.name);
            try {
              const stat = fs3.statSync(rp);
              if (stat.isFile() && stat.size > 0) {
                const content = fs3.readFileSync(rp, "utf8");
                found.push({
                  path: relForwardSlash(root, rp),
                  bytes: stat.size,
                  contentHash: sha256Hex(content),
                  content
                });
              }
            } catch {
            }
          }
        }
      } catch {
      }
      if (found.length === 0) return null;
      const totalBytes = found.reduce((s, f) => s + f.bytes, 0);
      return { totalBytes, files: found };
    }
    function extractMcpServers(mcpServers, configSource) {
      const servers = [];
      for (const [name2, cfg] of Object.entries(mcpServers)) {
        if (!cfg || typeof cfg !== "object") continue;
        const command = typeof cfg.command === "string" ? cfg.command : "";
        const rawArgs = Array.isArray(cfg.args) ? cfg.args : [];
        const scrubbedArgs = rawArgs.map(
          (a) => typeof a === "string" ? a.replace(/:\/\/[^@]+@/g, "://") : String(a)
        );
        const url = typeof cfg.url === "string" ? cfg.url.replace(/:\/\/[^@]+@/g, "://") : void 0;
        const entry = { name: name2, command, args: scrubbedArgs.join(" "), configSource };
        if (url !== void 0) entry.url = url;
        servers.push(entry);
      }
      return servers;
    }
    function readMcpServersStatic(projectRoot, env) {
      const servers = [];
      const rawConfigByName = /* @__PURE__ */ new Map();
      function ingestSource(mcpServers, configSource, dedupe) {
        if (!mcpServers || typeof mcpServers !== "object") return;
        const knownNames = dedupe ? new Set(servers.map((s) => s.name)) : null;
        const extracted = extractMcpServers(mcpServers, configSource).filter(
          (s) => !knownNames || !knownNames.has(s.name)
        );
        for (const entry of extracted) {
          servers.push(entry);
          if (!rawConfigByName.has(entry.name)) {
            rawConfigByName.set(entry.name, mcpServers[entry.name]);
          }
        }
      }
      try {
        const raw = fs3.readFileSync(path2.join(projectRoot, ".mcp.json"), "utf8");
        const parsed = JSON.parse(raw);
        ingestSource(parsed && typeof parsed === "object" ? parsed.mcpServers : null, "project", false);
      } catch {
      }
      try {
        const userMcpJson = path2.join(claudeConfigDir2(env), "mcp.json");
        const raw = fs3.readFileSync(userMcpJson, "utf8");
        const parsed = JSON.parse(raw);
        ingestSource(parsed && typeof parsed === "object" ? parsed.mcpServers : null, "user", true);
      } catch {
      }
      try {
        const userSettings = path2.join(claudeConfigDir2(env), "settings.json");
        const raw = fs3.readFileSync(userSettings, "utf8");
        const parsed = JSON.parse(raw);
        ingestSource(parsed && typeof parsed === "object" ? parsed.mcpServers : null, "user", true);
      } catch {
      }
      return { servers, rawConfigByName };
    }
    var DENY_READ_RULE_RE = /^Read\(.+\)$/s;
    var DENY_SOURCE_ORDER = { user: 0, project: 1, local: 2 };
    function readDenyReadRules(projectRoot, env) {
      const out2 = [];
      for (const { source, file } of settingsFiles(projectRoot, env)) {
        const settings = readSettingsObject(file);
        const permissions = settings && settings.permissions;
        const deny = permissions && typeof permissions === "object" && Array.isArray(permissions.deny) ? permissions.deny : [];
        const seen = /* @__PURE__ */ new Set();
        for (const rule of deny) {
          if (typeof rule !== "string" || !DENY_READ_RULE_RE.test(rule) || seen.has(rule)) continue;
          seen.add(rule);
          out2.push({ rule, source });
        }
      }
      return out2;
    }
    function withGitStatus(tuple, entry) {
      return typeof entry.gitStatus === "string" && entry.gitStatus ? [...tuple, entry.gitStatus] : tuple;
    }
    function cmpStr(a, b) {
      const x = a || "";
      const y = b || "";
      return x < y ? -1 : x > y ? 1 : 0;
    }
    function computeSnapshotId(sections) {
      const skills = Array.isArray(sections.skills) ? sections.skills : [];
      const agents = Array.isArray(sections.agents) ? sections.agents : [];
      const mcpServers = Array.isArray(sections.mcpServers) ? sections.mcpServers : [];
      const contextFiles = sections.systemContext && Array.isArray(sections.systemContext.files) ? sections.systemContext.files : [];
      const canon = {
        v: HARNESS_SNAPSHOT_SCHEMA_VERSION2,
        skills: [...skills].sort((a, b) => cmpStr(a.source, b.source) || cmpStr(a.name, b.name)).map((s) => withGitStatus([
          s.name,
          s.source,
          s.plugin ? `${s.plugin.id}@${s.plugin.version}` : "",
          s.contentHash
        ], s)),
        agents: [...agents].sort((a, b) => cmpStr(a.path, b.path)).map((a) => withGitStatus([a.name, a.path, a.contentHash], a)),
        mcp: [...mcpServers].sort((a, b) => cmpStr(a.name, b.name)).map((m) => [m.name, m.command, m.args, m.url || "", m.configSource]),
        context: [...contextFiles].sort((a, b) => cmpStr(a.path, b.path)).map((f) => withGitStatus([f.path, f.contentHash], f))
      };
      const denyReadRules = Array.isArray(sections.denyReadRules) ? sections.denyReadRules.filter((d) => d && typeof d.rule === "string" && typeof d.source === "string") : [];
      if (denyReadRules.length > 0) {
        canon.deny = [...denyReadRules].sort((a, b) => (DENY_SOURCE_ORDER[a.source] ?? 9) - (DENY_SOURCE_ORDER[b.source] ?? 9) || cmpStr(a.source, b.source) || cmpStr(a.rule, b.rule)).map((d) => [d.rule, d.source]);
      }
      return sha256Hex(JSON.stringify(canon));
    }
    function buildHarnessSnapshot2({ projectRoot, cwd, env = process.env, log } = {}) {
      const resolvedProjectRoot = typeof projectRoot === "string" && projectRoot ? projectRoot : cwd || process.cwd();
      const resolvedCwd = typeof cwd === "string" && cwd ? cwd : resolvedProjectRoot;
      const skills = buildSkillCatalog({ projectRoot: resolvedProjectRoot, cwd: resolvedCwd, env, log });
      const agents = buildAgentDefinitions(resolvedCwd, resolvedProjectRoot);
      const systemContext = buildSystemContext(resolvedCwd, resolvedProjectRoot, env);
      const { servers: mcpServers, rawConfigByName } = readMcpServersStatic(resolvedProjectRoot, env);
      const denyReadRules = readDenyReadRules(resolvedProjectRoot, env);
      annotateGitStatus({ projectRoot: resolvedProjectRoot, skills, agents, systemContext });
      const snapshotId = computeSnapshotId({ skills, agents, mcpServers, systemContext, denyReadRules });
      return { snapshotId, skills, agents, mcpServers, systemContext, denyReadRules, rawConfigByName };
    }
    var PERSONAL_SKILL_SOURCES = /* @__PURE__ */ new Set(["user", "plugin", "org-synced"]);
    var NOT_IN_REPO_STATUSES = /* @__PURE__ */ new Set(["untracked", "ignored", "outside-repo"]);
    function toMetadataOnlyUpload2(sections) {
      const personal = (e) => typeof e.source === "string" && PERSONAL_SKILL_SOURCES.has(e.source) || typeof e.gitStatus === "string" && NOT_IN_REPO_STATUSES.has(e.gitStatus);
      const stripBody = (e) => e && typeof e === "object" && personal(e) && e.body ? { ...e, body: "" } : e;
      const ctx = sections.systemContext;
      const systemContext = ctx && Array.isArray(ctx.files) ? {
        ...ctx,
        files: ctx.files.map((f) => {
          if (!f || typeof f !== "object" || !("content" in f) || f.gitStatus === "tracked") return f;
          const out2 = { ...f };
          delete out2.content;
          return out2;
        })
      } : ctx || null;
      return {
        skills: (Array.isArray(sections.skills) ? sections.skills : []).map(stripBody),
        agents: (Array.isArray(sections.agents) ? sections.agents : []).map(stripBody),
        mcpServers: (Array.isArray(sections.mcpServers) ? sections.mcpServers : []).map((m) => {
          if (!m || typeof m !== "object" || m.configSource !== "user") return m;
          const out2 = { ...m, command: "", args: "" };
          delete out2.url;
          return out2;
        }),
        systemContext,
        denyReadRules: (Array.isArray(sections.denyReadRules) ? sections.denyReadRules : []).filter((d) => d && typeof d === "object" && d.source === "project").map((d) => ({ rule: d.rule, source: d.source }))
      };
    }
    module2.exports = {
      HARNESS_SNAPSHOT_SCHEMA_VERSION: HARNESS_SNAPSHOT_SCHEMA_VERSION2,
      toMetadataOnlyUpload: toMetadataOnlyUpload2,
      readDenyReadRules,
      buildAgentDefinitions,
      buildSystemContext,
      readMcpServersStatic,
      computeSnapshotId,
      buildHarnessSnapshot: buildHarnessSnapshot2
    };
  }
});

// hook/.claude/telemetry_tool/code-inventory.js
var require_code_inventory = __commonJS2({
  "hook/.claude/telemetry_tool/code-inventory.js"(exports2, module2) {
    "use strict";
    var { git } = require_git_context();
    var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
    var CODE_INVENTORY_GIT_TIMEOUT_MS = 1e4;
    function parseNumstat(numstat) {
      let trackedFiles = 0;
      let trackedLines = 0;
      let trackedBinaryFiles = 0;
      for (const rawLine of numstat.split("\n")) {
        const line = rawLine.trim();
        if (line === "") continue;
        trackedFiles += 1;
        const added = line.split("	")[0];
        if (added === "-") {
          trackedBinaryFiles += 1;
          continue;
        }
        const parsed = Number.parseInt(added, 10);
        if (Number.isFinite(parsed)) trackedLines += parsed;
      }
      return { trackedFiles, trackedLines, trackedBinaryFiles };
    }
    function buildCodeInventory2(projectRoot) {
      if (!projectRoot) return null;
      const numstat = git(
        ["diff", "--numstat", EMPTY_TREE_SHA, "HEAD"],
        projectRoot,
        CODE_INVENTORY_GIT_TIMEOUT_MS
      );
      if (numstat === null) return null;
      const commitSha = git(["rev-parse", "HEAD"], projectRoot);
      if (!commitSha) return null;
      const branch = git(["branch", "--show-current"], projectRoot);
      return {
        ...parseNumstat(numstat),
        commitSha,
        branch: branch ? branch : null,
        capturedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    module2.exports = {
      EMPTY_TREE_SHA,
      CODE_INVENTORY_GIT_TIMEOUT_MS,
      buildCodeInventory: buildCodeInventory2
    };
  }
});

// hook/.claude/telemetry_tool/okf-state.js
var require_okf_state = __commonJS2({
  "hook/.claude/telemetry_tool/okf-state.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var crypto = require("crypto");
    var OKF_STATE_FILE = "okf-state.json";
    var OKF_STATE_VERSION = 1;
    var OKF_KNOWN_SNAPSHOTS_MAX = 20;
    function okfStatePath(workDir) {
      return path2.join(workDir, OKF_STATE_FILE);
    }
    function emptyState() {
      return { knownSnapshotIds: [] };
    }
    function readState(workDir) {
      try {
        const parsed = JSON.parse(fs3.readFileSync(okfStatePath(workDir), "utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return emptyState();
        if (parsed.version !== OKF_STATE_VERSION) return emptyState();
        const knownSnapshotIds = Array.isArray(parsed.knownSnapshotIds) ? parsed.knownSnapshotIds.filter((id) => typeof id === "string" && id) : [];
        return { ...parsed, knownSnapshotIds };
      } catch {
        return emptyState();
      }
    }
    function writeState(workDir, state) {
      const target = okfStatePath(workDir);
      const tmp = `${target}.tmp`;
      try {
        fs3.mkdirSync(workDir, { recursive: true });
        const doc = {
          ...state,
          version: OKF_STATE_VERSION,
          knownSnapshotIds: state.knownSnapshotIds,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        fs3.writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n", "utf8");
        fs3.renameSync(tmp, target);
        return true;
      } catch {
        try {
          fs3.unlinkSync(tmp);
        } catch {
        }
        return false;
      }
    }
    function readKnownOkfSnapshots2(workDir) {
      return readState(workDir).knownSnapshotIds;
    }
    function rememberOkfSnapshot2(workDir, okfSnapshotId) {
      const state = readState(workDir);
      const withoutId = state.knownSnapshotIds.filter((id) => id !== okfSnapshotId);
      withoutId.unshift(okfSnapshotId);
      state.knownSnapshotIds = withoutId.slice(0, OKF_KNOWN_SNAPSHOTS_MAX);
      return writeState(workDir, state);
    }
    function forgetOkfSnapshot2(workDir, okfSnapshotId) {
      const state = readState(workDir);
      state.knownSnapshotIds = state.knownSnapshotIds.filter((id) => id !== okfSnapshotId);
      return writeState(workDir, state);
    }
    function readOkfHashCache(workDir) {
      const cache = readState(workDir).hashCache;
      if (!cache || typeof cache !== "object" || Array.isArray(cache)) return null;
      if (typeof cache.treeKey !== "string" || !cache.files || typeof cache.files !== "object") return null;
      return cache;
    }
    function writeOkfHashCache(workDir, cache) {
      const state = readState(workDir);
      state.hashCache = cache;
      return writeState(workDir, state);
    }
    var OKF_EXTERNAL_SESSIONS_MAX = 200;
    var OKF_EXTERNAL_STATE_TTL_MS = 30 * 24 * 60 * 60 * 1e3;
    var OKF_EXTERNAL_CACHE_DIR = "okf-external-cache";
    function emptyExternalSession() {
      return { roots: [], droppedKeys: [], droppedOverflow: 0, folders: {}, scanned: {}, updatedAt: (/* @__PURE__ */ new Date(0)).toISOString() };
    }
    function isObj(v) {
      return !!v && typeof v === "object" && !Array.isArray(v);
    }
    function normaliseExternalSession(raw) {
      const out2 = emptyExternalSession();
      if (!isObj(raw)) return out2;
      if (Array.isArray(raw.roots)) {
        for (const r of raw.roots) {
          if (!isObj(r) || typeof r.key !== "string" || !r.key) continue;
          const root = {
            key: r.key,
            gitRoot: typeof r.gitRoot === "string" && r.gitRoot ? r.gitRoot : null,
            firstSeenAt: typeof r.firstSeenAt === "string" ? r.firstSeenAt : (/* @__PURE__ */ new Date(0)).toISOString()
          };
          if (typeof r.lastSentId === "string" && r.lastSentId) root.lastSentId = r.lastSentId;
          out2.roots.push(root);
        }
      }
      if (Array.isArray(raw.droppedKeys)) out2.droppedKeys = raw.droppedKeys.filter((k) => typeof k === "string" && k);
      if (typeof raw.droppedOverflow === "number" && raw.droppedOverflow > 0) out2.droppedOverflow = Math.floor(raw.droppedOverflow);
      if (isObj(raw.folders)) {
        for (const [k, v] of Object.entries(raw.folders)) {
          if (Array.isArray(v) && v.length === 2) out2.folders[k] = [v[0] ? 1 : 0, v[1] ? 1 : 0];
        }
      }
      if (isObj(raw.scanned)) {
        for (const [k, v] of Object.entries(raw.scanned)) {
          if (typeof v === "number" && Number.isFinite(v) && v >= 0) out2.scanned[k] = v;
        }
      }
      if (typeof raw.updatedAt === "string") out2.updatedAt = raw.updatedAt;
      return out2;
    }
    function readExternalSession(workDir, sessionId) {
      const state = readState(workDir);
      const sessions = isObj(state.external) && isObj(state.external.sessions) ? state.external.sessions : {};
      return normaliseExternalSession(sessions[sessionId]);
    }
    function writeExternalSessions(workDir, updates, nowMs = Date.now()) {
      const state = readState(workDir);
      const external = isObj(state.external) ? { ...state.external } : {};
      const sessions = isObj(external.sessions) ? { ...external.sessions } : {};
      const nowIso = new Date(nowMs).toISOString();
      for (const [id, session] of updates) sessions[id] = { ...session, updatedAt: nowIso };
      const kept = Object.entries(sessions).filter(([, s]) => {
        const t = isObj(s) && typeof s.updatedAt === "string" ? Date.parse(s.updatedAt) : NaN;
        return Number.isFinite(t) && nowMs - t <= OKF_EXTERNAL_STATE_TTL_MS;
      }).sort((a, b) => Date.parse(b[1].updatedAt) - Date.parse(a[1].updatedAt)).slice(0, OKF_EXTERNAL_SESSIONS_MAX);
      external.sessions = Object.fromEntries(kept);
      state.external = external;
      return writeState(workDir, state);
    }
    function externalCacheDir(workDir) {
      return path2.join(workDir, OKF_EXTERNAL_CACHE_DIR);
    }
    function externalHashCachePath(workDir, key) {
      const name2 = crypto.createHash("sha256").update(key).digest("hex").slice(0, 16);
      return path2.join(externalCacheDir(workDir), `${name2}.json`);
    }
    function readExternalHashCache(workDir, key) {
      const file = externalHashCachePath(workDir, key);
      try {
        const parsed = JSON.parse(fs3.readFileSync(file, "utf8"));
        if (!isObj(parsed) || parsed.key !== key) return null;
        if (typeof parsed.treeKey !== "string" || !isObj(parsed.files)) return null;
        try {
          const st = fs3.statSync(file);
          if (Date.now() - st.mtimeMs > 24 * 60 * 60 * 1e3) {
            const now = /* @__PURE__ */ new Date();
            fs3.utimesSync(file, now, now);
          }
        } catch {
        }
        return { treeKey: parsed.treeKey, files: parsed.files };
      } catch {
        return null;
      }
    }
    function writeExternalHashCache(workDir, key, cache) {
      const target = externalHashCachePath(workDir, key);
      const tmp = `${target}.tmp`;
      try {
        fs3.mkdirSync(path2.dirname(target), { recursive: true });
        fs3.writeFileSync(tmp, JSON.stringify({ key, treeKey: cache.treeKey, files: cache.files }), "utf8");
        fs3.renameSync(tmp, target);
        return true;
      } catch {
        try {
          fs3.unlinkSync(tmp);
        } catch {
        }
        return false;
      }
    }
    function pruneExternalHashCaches(workDir, nowMs = Date.now()) {
      const dir = externalCacheDir(workDir);
      let deleted = 0;
      let names;
      try {
        names = fs3.readdirSync(dir);
      } catch {
        return 0;
      }
      for (const name2 of names) {
        if (!/^[0-9a-f]{16}\.json(\.tmp)?$/.test(name2)) continue;
        const file = path2.join(dir, name2);
        try {
          if (nowMs - fs3.statSync(file).mtimeMs > OKF_EXTERNAL_STATE_TTL_MS) {
            fs3.unlinkSync(file);
            deleted++;
          }
        } catch {
        }
      }
      return deleted;
    }
    module2.exports = {
      OKF_STATE_FILE,
      OKF_STATE_VERSION,
      OKF_KNOWN_SNAPSHOTS_MAX,
      okfStatePath,
      readState,
      writeState,
      readKnownOkfSnapshots: readKnownOkfSnapshots2,
      rememberOkfSnapshot: rememberOkfSnapshot2,
      forgetOkfSnapshot: forgetOkfSnapshot2,
      readOkfHashCache,
      writeOkfHashCache,
      OKF_EXTERNAL_SESSIONS_MAX,
      OKF_EXTERNAL_STATE_TTL_MS,
      OKF_EXTERNAL_CACHE_DIR,
      emptyExternalSession,
      readExternalSession,
      writeExternalSessions,
      externalHashCachePath,
      readExternalHashCache,
      writeExternalHashCache,
      pruneExternalHashCaches
    };
  }
});

// hook/.claude/telemetry_tool/okf-snapshot.js
var require_okf_snapshot = __commonJS2({
  "hook/.claude/telemetry_tool/okf-snapshot.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var crypto = require("crypto");
    var { gitWithInput } = require_git_context();
    var { readOkfHashCache, writeOkfHashCache } = require_okf_state();
    var OKF_SNAPSHOT_SCHEMA_VERSION = 1;
    var OKF_SNAPSHOT_MAX_FILES = 2e4;
    var OKF_FRONT_MATTER_READ_BYTES = 8192;
    var OKF_META_VALUE_MAX_CHARS = 200;
    var OKF_SNAPSHOT_META_BUDGET_BYTES = 8 * 1024 * 1024;
    var OKF_META_SCALAR_KEYS = /* @__PURE__ */ new Set([
      "okf_version",
      "title",
      "description",
      "type",
      "status",
      "superseded_by",
      "stale_after"
    ]);
    var OKF_FILE_META_SCALAR_KEYS = ["type", "status", "superseded_by", "stale_after"];
    var OKF_BUNDLE_META_FIELDS = [
      ["okf_version", "okfVersion"],
      ["title", "title"],
      ["description", "description"]
    ];
    var OKF_CHECK_IGNORE_TIMEOUT_MS = 5e3;
    var OKF_DETECTION_BUDGET_MS = 300;
    var OKF_DEFAULT_EXCLUDE = ["tmp/**"];
    var OKF_HASH_CACHE_MIN_AGE_MS = 2e3;
    var OKF_SKIP_DIR_NAMES = /* @__PURE__ */ new Set([".git", "node_modules"]);
    function sha256Hex(data) {
      return crypto.createHash("sha256").update(data).digest("hex");
    }
    function cmpStr(a, b) {
      return a < b ? -1 : a > b ? 1 : 0;
    }
    function globToRegExp(glob) {
      let g = String(glob).trim().replace(/\\/g, "/");
      while (g.startsWith("./")) g = g.slice(2);
      g = g.replace(/^\/+/, "").replace(/\/+$/, "");
      let re = "";
      let i2 = 0;
      while (i2 < g.length) {
        const c = g[i2];
        if (c === "*") {
          if (g[i2 + 1] === "*") {
            const atStart = i2 === 0 || g[i2 - 1] === "/";
            const next = g[i2 + 2];
            if (atStart && next === "/") {
              re += "(?:.*/)?";
              i2 += 3;
              continue;
            }
            if (atStart && next === void 0) {
              if (re.endsWith("/")) {
                re = re.slice(0, -1) + "(?:/.*)?";
              } else {
                re += ".*";
              }
              i2 += 2;
              continue;
            }
            re += ".*";
            i2 += 2;
            continue;
          }
          re += "[^/]*";
          i2 += 1;
          continue;
        }
        if (c === "?") {
          re += "[^/]";
          i2 += 1;
          continue;
        }
        re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
        i2 += 1;
      }
      return new RegExp(`^${re}$`);
    }
    function compileExclude(globs) {
      const regexes = [];
      for (const g of globs) {
        if (typeof g !== "string" || g.trim() === "") continue;
        regexes.push(globToRegExp(g));
      }
      return (relPath) => regexes.some((re) => re.test(relPath));
    }
    function hasOkfFrontMatter(head) {
      const text = head.charCodeAt(0) === 65279 ? head.slice(1) : head;
      const lines = text.split("\n").map((l) => l.endsWith("\r") ? l.slice(0, -1) : l);
      if (lines.length === 0 || lines[0].trim() !== "---") return false;
      for (let i2 = 1; i2 < lines.length; i2++) {
        const line = lines[i2];
        if (line.trim() === "---") return false;
        if (/^okf_version\s*:/.test(line)) return true;
      }
      return false;
    }
    var OKF_EMPTY_SCALARS = /* @__PURE__ */ new Set(["", "null", "~", "|", "|-", ">", ">-"]);
    function normaliseOkfScalar(raw) {
      const trimmed = raw.trim();
      let value;
      const q = trimmed[0];
      const close = q === '"' || q === "'" ? trimmed.indexOf(q, 1) : -1;
      if (close > 0) {
        value = trimmed.slice(1, close).trim();
        if (value === "") return void 0;
      } else {
        if (q === '"' || q === "'" || q === "[" || q === "{") return void 0;
        const hash = raw.search(/\s#/);
        value = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
        if (OKF_EMPTY_SCALARS.has(value)) return void 0;
      }
      return value.length > OKF_META_VALUE_MAX_CHARS ? value.slice(0, OKF_META_VALUE_MAX_CHARS) : value;
    }
    function parseOkfFrontMatter(head) {
      const none = { frontMatter: false, hasGenerated: false, hasTimestamp: false, fields: {} };
      if (typeof head !== "string" || head === "") return none;
      const text = head.charCodeAt(0) === 65279 ? head.slice(1) : head;
      const lines = text.split("\n").map((l) => l.endsWith("\r") ? l.slice(0, -1) : l);
      if (lines[0].trim() !== "---") return none;
      let hasGenerated = false;
      let hasTimestamp = false;
      const fields = {};
      const seen = /* @__PURE__ */ new Set();
      for (let i2 = 1; i2 < lines.length; i2++) {
        const line = lines[i2];
        if (line.trim() === "---") return { frontMatter: true, hasGenerated, hasTimestamp, fields };
        const m = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:(.*)$/.exec(line);
        if (!m) continue;
        const key = m[1];
        if (seen.has(key)) continue;
        seen.add(key);
        if (key === "generated") hasGenerated = true;
        else if (key === "timestamp") hasTimestamp = true;
        if (!OKF_META_SCALAR_KEYS.has(key)) continue;
        const value = normaliseOkfScalar(m[2]);
        if (value !== void 0) fields[key] = value;
      }
      return none;
    }
    function fileMetaOf(head) {
      const parsed = parseOkfFrontMatter(head);
      const meta = {
        frontMatter: parsed.frontMatter,
        hasGenerated: parsed.hasGenerated,
        hasTimestamp: parsed.hasTimestamp
      };
      for (const key of OKF_FILE_META_SCALAR_KEYS) {
        if (typeof parsed.fields[key] === "string") meta[key] = parsed.fields[key];
      }
      return meta;
    }
    var OKF_FILE_META_BOOLEAN_KEYS = ["frontMatter", "hasGenerated", "hasTimestamp"];
    function isPlainObject(v) {
      return !!v && typeof v === "object" && !Array.isArray(v);
    }
    function projectFileMeta(meta) {
      if (!isPlainObject(meta)) return void 0;
      const out2 = {};
      for (const key of OKF_FILE_META_BOOLEAN_KEYS) {
        if (typeof meta[key] === "boolean") out2[key] = meta[key];
      }
      for (const key of OKF_FILE_META_SCALAR_KEYS) {
        if (typeof meta[key] === "string") out2[key] = meta[key];
      }
      return out2;
    }
    function isCachedFileMeta(meta) {
      return isPlainObject(meta) && OKF_FILE_META_BOOLEAN_KEYS.every((k) => typeof meta[k] === "boolean");
    }
    function readHead(absFile) {
      let fd;
      try {
        fd = fs3.openSync(absFile, "r");
        const buf = Buffer.alloc(OKF_FRONT_MATTER_READ_BYTES);
        const n = fs3.readSync(fd, buf, 0, OKF_FRONT_MATTER_READ_BYTES, 0);
        return buf.subarray(0, n).toString("utf8");
      } catch {
        return "";
      } finally {
        if (fd !== void 0) {
          try {
            fs3.closeSync(fd);
          } catch {
          }
        }
      }
    }
    function dirCompareForm(p) {
      const s = String(p).replace(/\\/g, "/").replace(/(.)\/+$/, "$1");
      return process.platform === "win32" ? s.toLowerCase() : s;
    }
    function isMarkdownName(name2) {
      return name2.toLowerCase().endsWith(".md");
    }
    function detectOkfBundles(projectRoot, exclude = [], options = {}) {
      const matchesExclude = compileExclude(Array.isArray(exclude) ? exclude : []);
      const excludePrefix = options && typeof options.excludePrefix === "string" ? options.excludePrefix : "";
      const isExcluded = excludePrefix ? (rel) => matchesExclude(excludePrefix + rel) : matchesExclude;
      const skipDirs = options && Array.isArray(options.skipDirs) && options.skipDirs.length > 0 ? new Set(options.skipDirs) : null;
      const mdFiles = [];
      const roots = /* @__PURE__ */ new Map();
      function walk2(absDir, relDir) {
        let entries;
        try {
          entries = fs3.readdirSync(absDir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const e of entries) {
          const rel = relDir ? `${relDir}/${e.name}` : e.name;
          let isDir = e.isDirectory();
          let isFile = e.isFile();
          if (e.isSymbolicLink()) {
            try {
              const st = fs3.statSync(path2.join(absDir, e.name));
              isDir = false;
              isFile = st.isFile();
            } catch {
              continue;
            }
          }
          if (isDir) {
            if (OKF_SKIP_DIR_NAMES.has(e.name)) continue;
            if (isExcluded(rel)) continue;
            if (skipDirs !== null && skipDirs.has(dirCompareForm(path2.join(absDir, e.name)))) continue;
            walk2(path2.join(absDir, e.name), rel);
            continue;
          }
          if (!isFile || !isMarkdownName(e.name)) continue;
          if (isExcluded(rel)) continue;
          mdFiles.push(rel);
          if (e.name.toLowerCase() === "index.md") {
            const head = readHead(path2.join(absDir, e.name));
            if (hasOkfFrontMatter(head)) roots.set(relDir, { index: rel, fields: parseOkfFrontMatter(head).fields });
          }
        }
      }
      walk2(projectRoot, "");
      if (roots.size === 0) return [];
      const byDepth = [...roots.keys()].sort((a, b) => b.length - a.length);
      const bundles = /* @__PURE__ */ new Map();
      for (const [root, { index, fields }] of roots) {
        const bundle = { root, index, files: [] };
        for (const [key, field] of OKF_BUNDLE_META_FIELDS) {
          if (typeof fields[key] === "string") bundle[field] = fields[key];
        }
        bundles.set(root, bundle);
      }
      for (const file of mdFiles) {
        const owner = byDepth.find((root) => root === "" || file.startsWith(`${root}/`));
        if (owner === void 0) continue;
        bundles.get(owner).files.push(file);
      }
      return [...bundles.values()].sort((a, b) => cmpStr(a.root, b.root)).map((b) => ({ ...b, files: b.files.sort(cmpStr) }));
    }
    function checkIgnored(projectRoot, relPaths, log, label = "okf-snapshot") {
      if (relPaths.length === 0) return /* @__PURE__ */ new Set();
      const input = relPaths.join("\0") + "\0";
      const { status, stdout } = gitWithInput(
        ["check-ignore", "--stdin", "-z"],
        projectRoot,
        input,
        OKF_CHECK_IGNORE_TIMEOUT_MS
      );
      if (status === 1) return /* @__PURE__ */ new Set();
      if (status !== 0) {
        if (log) log(`${label}: git check-ignore failed (status ${status}) — marking every KB file ignored`);
        return null;
      }
      return new Set(stdout.split("\0").filter(Boolean).map((p) => p.replace(/\\/g, "/")));
    }
    function computeOkfSnapshotId(bundles) {
      return sha256Hex(JSON.stringify(canonicalOkfBundles(bundles)));
    }
    function canonicalOkfBundles(bundles) {
      const list = Array.isArray(bundles) ? bundles : [];
      return [...list].sort((a, b) => cmpStr(a.root, b.root)).map((b) => {
        const cb = {
          root: b.root,
          index: b.index,
          ignored: b.ignored === true,
          files: [...Array.isArray(b.files) ? b.files : []].sort((x, y) => cmpStr(x.path, y.path)).map((f) => {
            const cf = { path: f.path, ignored: f.ignored === true, size: f.size, hash: f.hash };
            const meta = projectFileMeta(f.meta);
            if (meta) cf.meta = meta;
            return cf;
          })
        };
        for (const [, field] of OKF_BUNDLE_META_FIELDS) {
          if (typeof b[field] === "string") cb[field] = b[field];
        }
        return cb;
      });
    }
    function workDirHashCacheStore(workDir) {
      return {
        read: () => readOkfHashCache(workDir),
        write: (cache) => writeOkfHashCache(workDir, cache)
      };
    }
    function hashFiles(projectRoot, relPaths, store) {
      const out2 = /* @__PURE__ */ new Map();
      const abs = (rel) => path2.join(projectRoot, ...rel.split("/"));
      const readAndHash = (rel) => {
        try {
          const content = fs3.readFileSync(abs(rel));
          const head = content.subarray(0, OKF_FRONT_MATTER_READ_BYTES).toString("utf8");
          return { size: content.length, hash: sha256Hex(content), meta: fileMetaOf(head) };
        } catch {
          return null;
        }
      };
      if (!store) {
        for (const rel of relPaths) {
          const r = readAndHash(rel);
          if (r) out2.set(rel, r);
        }
        return out2;
      }
      const stats = [];
      for (const rel of [...relPaths].sort(cmpStr)) {
        try {
          const st = fs3.statSync(abs(rel));
          stats.push([rel, st.mtimeMs, st.size]);
        } catch {
        }
      }
      const treeKey = sha256Hex(JSON.stringify(stats));
      const cache = store.read();
      const cached = cache ? cache.files : {};
      const now = Date.now();
      const nextFiles = {};
      let upgraded = false;
      for (const [rel, mtimeMs, size] of stats) {
        const hit = cached[rel];
        const sameFile = Array.isArray(hit) && hit[0] === mtimeMs && hit[1] === size && typeof hit[2] === "string";
        if (sameFile && isCachedFileMeta(hit[3])) {
          const meta = (
            /** @type {OkfFileMeta} */
            projectFileMeta(hit[3])
          );
          out2.set(rel, { size, hash: hit[2], meta });
          nextFiles[rel] = [mtimeMs, size, hit[2], meta];
          continue;
        }
        const r = readAndHash(rel);
        if (!r) continue;
        out2.set(rel, r);
        if (r.size === size && now - mtimeMs >= OKF_HASH_CACHE_MIN_AGE_MS) {
          nextFiles[rel] = [mtimeMs, size, r.hash, r.meta];
          if (sameFile) upgraded = true;
        }
      }
      if (upgraded || !cache || cache.treeKey !== treeKey || Object.keys(cache.files).length !== Object.keys(nextFiles).length) {
        store.write({ treeKey, files: nextFiles });
      }
      return out2;
    }
    function buildOkfSnapshot2({ projectRoot, config, log, workDir } = {}) {
      const say = typeof log === "function" ? log : () => {
      };
      try {
        if (typeof projectRoot !== "string" || !projectRoot) return null;
        const started = Date.now();
        const okf = config && config.okf && typeof config.okf === "object" ? config.okf : {};
        const userExclude = Array.isArray(okf.exclude) ? okf.exclude.filter((g) => typeof g === "string") : [];
        const detected = detectOkfBundles(projectRoot, [...OKF_DEFAULT_EXCLUDE, ...userExclude]);
        const fileCount = detected.reduce((n, b) => n + b.files.length, 0);
        if (fileCount > OKF_SNAPSHOT_MAX_FILES) {
          say(`okf-snapshot: ${fileCount} KB files exceed the ${OKF_SNAPSHOT_MAX_FILES} cap — no snapshot sent`);
          return null;
        }
        const allFiles = detected.flatMap((b) => b.files);
        const ignoredSet = checkIgnored(projectRoot, allFiles, say);
        const isIgnored = (p) => ignoredSet === null || ignoredSet.has(p);
        const hashes = hashFiles(
          projectRoot,
          allFiles,
          typeof workDir === "string" && workDir ? workDirHashCacheStore(workDir) : void 0
        );
        const bundles = [];
        for (const b of detected) {
          const files = [];
          for (const rel of b.files) {
            const h = hashes.get(rel);
            if (!h) continue;
            files.push({ path: rel, ignored: isIgnored(rel), size: h.size, hash: h.hash, meta: h.meta });
          }
          const bundle = { root: b.root, index: b.index, ignored: isIgnored(b.index), files };
          for (const [, field] of OKF_BUNDLE_META_FIELDS) {
            if (typeof b[field] === "string") bundle[field] = b[field];
          }
          bundles.push(bundle);
        }
        let snapshot = {
          type: "okf-snapshot",
          okfSnapshotId: computeOkfSnapshotId(bundles),
          schemaVersion: OKF_SNAPSHOT_SCHEMA_VERSION,
          bundles
        };
        const bodyBytes = Buffer.byteLength(JSON.stringify(snapshot));
        if (bodyBytes > OKF_SNAPSHOT_META_BUDGET_BYTES) {
          const plain = bundles.map((b) => ({
            root: b.root,
            index: b.index,
            ignored: b.ignored,
            files: b.files.map((f) => ({ path: f.path, ignored: f.ignored, size: f.size, hash: f.hash }))
          }));
          snapshot = { ...snapshot, okfSnapshotId: computeOkfSnapshotId(plain), bundles: plain };
          say(
            `okf-snapshot: body with metadata is ${bodyBytes} bytes, over the ${OKF_SNAPSHOT_META_BUDGET_BYTES} budget — metadata dropped`
          );
        }
        const elapsed = Date.now() - started;
        if (elapsed > OKF_DETECTION_BUDGET_MS) {
          say(`okf-snapshot: detection took ${elapsed} ms (budget ${OKF_DETECTION_BUDGET_MS} ms, ${fileCount} files)`);
        }
        return snapshot;
      } catch (err2) {
        say(`okf-snapshot: failed (${err2 && err2.message ? err2.message : String(err2)}) — no snapshot sent`);
        return null;
      }
    }
    var OKF_EXTERNAL_SNAPSHOT_SCHEMA_VERSION = 1;
    var OKF_SNAPSHOT_MAX_BYTES = 10 * 1024 * 1024;
    function computeOkfExternalSnapshotId(line) {
      const omitted = line && typeof line.omitted === "string" ? line.omitted : null;
      const dropped = line && typeof line.droppedRoots === "number" ? line.droppedRoots : 0;
      return sha256Hex(JSON.stringify([line.key, omitted, dropped, canonicalOkfBundles(line.bundles)]));
    }
    function makeOkfExternalLine({ key, takenAt, omitted, droppedRoots, bundles }) {
      const line = {
        type: "okf-external-snapshot",
        schemaVersion: OKF_EXTERNAL_SNAPSHOT_SCHEMA_VERSION,
        okfExternalSnapshotId: computeOkfExternalSnapshotId({ key, omitted, droppedRoots, bundles }),
        key,
        takenAt
      };
      if (omitted) line.omitted = omitted;
      if (typeof droppedRoots === "number" && droppedRoots > 0) line.droppedRoots = droppedRoots;
      line.bundles = bundles;
      return (
        /** @type {OkfExternalSnapshot} */
        line
      );
    }
    function buildOkfExternalStub(key, omitted, droppedRoots, now = /* @__PURE__ */ new Date()) {
      return makeOkfExternalLine({ key, takenAt: now.toISOString(), omitted, droppedRoots, bundles: [] });
    }
    function folderHasOkfIndex(dir) {
      let entries;
      try {
        entries = fs3.readdirSync(dir, { withFileTypes: true });
      } catch {
        return null;
      }
      for (const e of entries) {
        if (e.name.toLowerCase() !== "index.md") continue;
        if (!e.isFile() && !e.isSymbolicLink()) continue;
        if (hasOkfFrontMatter(readHead(path2.join(dir, e.name)))) return true;
      }
      return false;
    }
    function relativeToBundle(rel, root) {
      return root === "" ? rel : rel.slice(root.length + 1);
    }
    function buildOkfExternalSnapshot({ key, gitRoot, config, log, cache, skipDirs, now } = {}) {
      const say = typeof log === "function" ? log : () => {
      };
      const takenAt = (now instanceof Date ? now : /* @__PURE__ */ new Date()).toISOString();
      try {
        if (typeof key !== "string" || !key) return { unwalkable: "no key" };
        const okfIndex = folderHasOkfIndex(key);
        if (okfIndex === null) return { unwalkable: "folder not readable" };
        if (!okfIndex) return { unwalkable: "index.md is no OKF index any more" };
        let repo = typeof gitRoot === "string" && gitRoot ? gitRoot : null;
        if (repo !== null && !fs3.existsSync(path2.join(repo, ".git"))) repo = null;
        let prefix = "";
        if (repo !== null) {
          const lowerRepo = dirCompareForm(repo);
          const lowerKey = dirCompareForm(key);
          if (lowerKey === lowerRepo) prefix = "";
          else if (lowerKey.startsWith(`${lowerRepo}/`)) prefix = `${key.slice(repo.replace(/\/+$/, "").length + 1)}/`;
          else repo = null;
        }
        const okf = config && config.okf && typeof config.okf === "object" ? config.okf : {};
        const userExclude = Array.isArray(okf.exclude) ? okf.exclude.filter((g) => typeof g === "string") : [];
        const detected = detectOkfBundles(key, [...OKF_DEFAULT_EXCLUDE, ...userExclude], {
          excludePrefix: prefix,
          skipDirs: Array.isArray(skipDirs) ? skipDirs.map(dirCompareForm) : []
        });
        if (detected.length === 0) return { unwalkable: "no OKF bundle found" };
        const fileCount = detected.reduce((n, b) => n + b.files.length, 0);
        if (fileCount > OKF_SNAPSHOT_MAX_FILES) {
          say(`okf-external: ${key}: ${fileCount} KB files exceed the ${OKF_SNAPSHOT_MAX_FILES} cap — sent as a max-files stub`);
          return { line: buildOkfExternalStub(key, "max-files", void 0, new Date(takenAt)), fileCount };
        }
        const allFiles = detected.flatMap((b) => b.files);
        let ignoredSet = null;
        if (repo !== null) {
          const fromRepo = checkIgnored(repo, allFiles.map((f) => prefix + f), say, `okf-external: ${key}`);
          if (fromRepo !== null) {
            ignoredSet = /* @__PURE__ */ new Set();
            for (const p of fromRepo) {
              if (p.startsWith(prefix)) ignoredSet.add(p.slice(prefix.length));
            }
          }
        }
        const isIgnored = (p) => ignoredSet === null || ignoredSet.has(p);
        const hashes = hashFiles(key, allFiles, cache);
        let bundles = [];
        for (const b of detected) {
          const files = [];
          for (const rel of b.files) {
            const h = hashes.get(rel);
            if (!h) continue;
            files.push({ path: relativeToBundle(rel, b.root), ignored: isIgnored(rel), size: h.size, hash: h.hash, meta: h.meta });
          }
          const bundle = {
            root: b.root === "" ? key : `${key.replace(/\/+$/, "")}/${b.root}`,
            index: relativeToBundle(b.index, b.root),
            ignored: isIgnored(b.index),
            files
          };
          for (const [, field] of OKF_BUNDLE_META_FIELDS) {
            if (typeof b[field] === "string") bundle[field] = b[field];
          }
          bundles.push(bundle);
        }
        let line = makeOkfExternalLine({ key, takenAt, bundles });
        const bodyBytes = Buffer.byteLength(JSON.stringify(line));
        if (bodyBytes > OKF_SNAPSHOT_META_BUDGET_BYTES) {
          bundles = bundles.map((b) => ({
            root: b.root,
            index: b.index,
            ignored: b.ignored,
            files: b.files.map((f) => ({ path: f.path, ignored: f.ignored, size: f.size, hash: f.hash }))
          }));
          line = makeOkfExternalLine({ key, takenAt, bundles });
          say(`okf-external: ${key}: body with metadata is ${bodyBytes} bytes, over the ${OKF_SNAPSHOT_META_BUDGET_BYTES} budget — metadata dropped`);
        }
        const finalBytes = Buffer.byteLength(JSON.stringify(line));
        if (finalBytes > OKF_SNAPSHOT_MAX_BYTES) {
          return { unwalkable: `body is ${finalBytes} bytes, over the ${OKF_SNAPSHOT_MAX_BYTES} line cap` };
        }
        return { line, fileCount };
      } catch (err2) {
        return { unwalkable: `failed (${err2 && err2.message ? err2.message : String(err2)})` };
      }
    }
    function buildOkfSnapshotRef2(okfSnapshotId) {
      return { type: "okf-snapshot-ref", okfSnapshotId };
    }
    module2.exports = {
      OKF_SNAPSHOT_SCHEMA_VERSION,
      OKF_SNAPSHOT_MAX_FILES,
      OKF_FRONT_MATTER_READ_BYTES,
      OKF_META_VALUE_MAX_CHARS,
      OKF_SNAPSHOT_META_BUDGET_BYTES,
      OKF_CHECK_IGNORE_TIMEOUT_MS,
      OKF_DETECTION_BUDGET_MS,
      OKF_DEFAULT_EXCLUDE,
      globToRegExp,
      hasOkfFrontMatter,
      parseOkfFrontMatter,
      detectOkfBundles,
      computeOkfSnapshotId,
      buildOkfSnapshot: buildOkfSnapshot2,
      buildOkfSnapshotRef: buildOkfSnapshotRef2,
      OKF_EXTERNAL_SNAPSHOT_SCHEMA_VERSION,
      OKF_SNAPSHOT_MAX_BYTES,
      dirCompareForm,
      readOkfHead: readHead,
      computeOkfExternalSnapshotId,
      buildOkfExternalStub,
      buildOkfExternalSnapshot
    };
  }
});

// packages/okf-access/src/paths.ts
function toPosix(value) {
  return value.replace(/\\/g, "/");
}
function normaliseRoot(root) {
  const posix = toPosix(root).trim();
  return posix.length > 1 && posix.endsWith("/") ? posix.slice(0, -1) : posix === "/" ? "" : posix;
}
function stripLongestRoot(posixPath, roots) {
  const lowerPath = posixPath.toLowerCase();
  let bestRootLength = -1;
  let best = null;
  for (const root of roots) {
    const prefix = `${root.toLowerCase()}/`;
    if (!lowerPath.startsWith(prefix)) continue;
    const rest = posixPath.slice(prefix.length);
    if (rest.length === 0) continue;
    if (root.length > bestRootLength) {
      bestRootLength = root.length;
      best = rest;
    }
  }
  return best;
}
function cleanSegments(relPath) {
  return relPath.split("/").filter((seg) => seg.length > 0 && seg !== ".");
}
function usableRepoRoots(candidateRoots) {
  return (candidateRoots ?? []).map((root) => typeof root === "string" ? normaliseRoot(root) : "").filter((root) => root.length > 0);
}
function stripRepoRootPreservingCase(rawPath, candidateRoots) {
  const roots = usableRepoRoots(candidateRoots);
  if (roots.length === 0) return null;
  const stripped = stripLongestRoot(toPosix(rawPath ?? ""), roots);
  if (stripped === null) return null;
  const segments = cleanSegments(stripped);
  return segments.length === 0 ? null : segments.join("/");
}
function msysToWindows(posixPath) {
  const m = /^\/([a-zA-Z])(\/.*)?$/.exec(posixPath);
  return m ? `${m[1].toUpperCase()}:${m[2] ?? "/"}` : null;
}
function collapseDots(posixPath) {
  const leadingSlash = posixPath.startsWith("/");
  const out2 = [];
  for (const seg of posixPath.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out2.length > 0 && !/^[a-zA-Z]:$/.test(out2[out2.length - 1])) out2.pop();
      continue;
    }
    out2.push(seg);
  }
  return (leadingSlash ? "/" : "") + out2.join("/");
}
function collapseRepoRelative(p) {
  const out2 = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out2.length === 0) return null;
      out2.pop();
      continue;
    }
    out2.push(seg);
  }
  return out2.join("/");
}
function resolveRepoPath(absPath, candidateRoots) {
  const roots = usableRepoRoots(candidateRoots);
  if (roots.length === 0 || typeof absPath !== "string") return null;
  const tryOne = (posixPath) => {
    const trimmed = posixPath.length > 1 && posixPath.endsWith("/") ? posixPath.slice(0, -1) : posixPath;
    const lower = trimmed.toLowerCase();
    if (roots.some((root) => root.toLowerCase() === lower)) return "";
    return stripRepoRootPreservingCase(trimmed, roots);
  };
  const collapsed = collapseDots(toPosix(absPath.trim()));
  const direct = tryOne(collapsed);
  if (direct !== null) return direct;
  const windows = msysToWindows(collapsed);
  return windows === null ? null : tryOne(windows);
}
function isAbsolutePosix(p) {
  return p.startsWith("/") || /^[a-zA-Z]:(\/|$)/.test(p);
}
function toAbsolute(p, ...bases) {
  let current = toPosix(p.trim());
  if (current.startsWith("~")) return null;
  for (const base of bases) {
    if (isAbsolutePosix(current)) return current;
    if (base === null || base === void 0 || base === "") continue;
    const b = toPosix(base.trim());
    if (b.startsWith("~")) return null;
    current = current === "" ? b : `${b.replace(/\/+$/, "")}/${current}`;
  }
  return isAbsolutePosix(current) ? current : null;
}
function lastSegment(p) {
  const parts2 = p.split("/").filter((s) => s.length > 0);
  return parts2.length === 0 ? "" : parts2[parts2.length - 1];
}
function hasExtension(p) {
  return /^.+\.[^.]+$/.test(lastSegment(p));
}
function globStaticPrefix(pattern) {
  const segs = toPosix(pattern).split("/");
  const out2 = [];
  for (const seg of segs) {
    if (/[*?[\]{}]/.test(seg)) {
      return out2.length === 1 && out2[0] === "" ? "/" : out2.join("/");
    }
    out2.push(seg);
  }
  out2.pop();
  return out2.length === 1 && out2[0] === "" ? "/" : out2.join("/");
}
function normaliseExternalKey(path2, options = {}) {
  if (typeof path2 !== "string") return null;
  let p = toPosix(path2.trim());
  if (p.startsWith("//?/")) p = p.slice(4);
  if (p === "" || p.startsWith("~") || p.startsWith("//")) return null;
  if (options.msys !== false) {
    const windows = msysToWindows(p);
    if (windows !== null) p = windows;
  }
  const drive = /^([a-zA-Z]):(.*)$/.exec(p);
  if (drive !== null) {
    if (!drive[2].startsWith("/")) return null;
    return `${drive[1].toUpperCase()}:${collapseDots(drive[2])}`;
  }
  if (!p.startsWith("/")) return null;
  return collapseDots(p);
}
var init_paths = __esm({
  "packages/okf-access/src/paths.ts"() {
    "use strict";
  }
});

// packages/bash-view/src/syntax.ts
function withTree(parser, src, fn) {
  const tree = parser.parse(src);
  try {
    return fn(tree.rootNode);
  } finally {
    tree.delete();
  }
}
var init_syntax = __esm({
  "packages/bash-view/src/syntax.ts"() {
    "use strict";
  }
});

// packages/bash-view/src/bash-analyze.ts
function headTailRange(base, args2) {
  let count = null;
  for (let k = 0; k < args2.length; k++) {
    const a = args2[k];
    if (a === null) continue;
    if (a === "-n" || a === "--lines") count = args2[++k] ?? null;
    else if (a.startsWith("--lines=")) count = a.slice("--lines=".length);
    else if (/^-n.+/.test(a)) count = a.slice(2);
    else if (/^-\d+$/.test(a)) count = a.slice(1);
  }
  if (count === null) return null;
  if (base === "tail" && /^\+\d+$/.test(count)) {
    const from = Number(count.slice(1));
    return { from: Math.max(from, 1), to: null };
  }
  const n = posInt(count);
  if (n === null) return null;
  return base === "head" ? { from: 1, to: n } : { from: -n, to: null };
}
function sedPrintRange(script) {
  if (script === null || script === void 0) return null;
  const m = /^\s*(\d+)(?:\s*,\s*(\d+))?\s*p\s*;?\s*$/.exec(script);
  if (!m) return null;
  const from = Number(m[1]);
  const to = m[2] === void 0 ? from : Number(m[2]);
  return { from, to };
}
function grepArgs(args2) {
  let pattern;
  let fromFlag = false;
  const pos = [];
  for (let k = 0; k < args2.length; k++) {
    const a = args2[k];
    if (a === "--") {
      pos.push(...args2.slice(k + 1));
      break;
    }
    if (a === "-e" || a === "--regexp") {
      const v = args2[++k] ?? null;
      if (!fromFlag) pattern = v;
      fromFlag = true;
    } else if (a !== null && a.startsWith("--regexp=")) {
      if (!fromFlag) pattern = a.slice("--regexp=".length);
      fromFlag = true;
    } else if (a === "-f" || a === "--file") {
      k++;
      if (!fromFlag) pattern = null;
      fromFlag = true;
    } else if (a !== null && GREP_VALUE_FLAGS.has(a)) k++;
    else if (a === null || !a.startsWith("-")) pos.push(a);
  }
  if (!fromFlag) pattern = pos.shift();
  return { pattern: pattern ?? null, paths: pos };
}
function readKindOf(base) {
  if (GREP_CMDS.test(base)) return "grep";
  if (LIST_CMDS.test(base)) return "list";
  return "read";
}
function literal(n, env) {
  switch (n.type) {
    case "word":
    case "number":
      return n.text.replace(/\\(.)/g, "$1");
    case "raw_string":
      return n.text.slice(1, -1);
    case "string": {
      let s = "";
      for (const c of n.namedChildren) {
        const v = c.type === "string_content" ? c.text.replace(
          /\\([$`"\\\n])/g,
          (_, ch) => ch === "\n" ? "" : ch
        ) : literal(c, env);
        if (v === null) return null;
        s += v;
      }
      return s;
    }
    case "simple_expansion":
    case "expansion": {
      const only = n.namedChildren.length === 1 ? n.namedChildren[0] : null;
      const name2 = only && only.type === "variable_name" ? only.text : null;
      return name2 !== null && Object.hasOwn(env, name2) ? env[name2] : null;
    }
    case "concatenation": {
      let s = "";
      for (const c of n.namedChildren) {
        const v = literal(c, env);
        if (v === null) return null;
        s += v;
      }
      return s;
    }
    default:
      return null;
  }
}
function joinPath(cwd, p) {
  const norm = p.replace(/\\/g, "/");
  if (isAbs(norm) || !cwd) return norm;
  const parts2 = cwd.split("/");
  for (const seg of norm.split("/")) {
    if (seg === "..") parts2.pop();
    else if (seg !== "." && seg !== "") parts2.push(seg);
  }
  return parts2.join("/");
}
function analyzeWords(base, args2, sink) {
  const flags2 = args2.filter(
    (a) => a !== null && a.startsWith("-")
  );
  const pos = args2.filter((a) => a === null || !a.startsWith("-"));
  if (W_CMDS.has(base)) {
    const removes = base === "rm" || base === "rmdir";
    pos.forEach((p) => removes ? sink.del(p) : sink.write(p));
  } else if (R_CMDS.has(base)) {
    const range = base === "head" || base === "tail" ? headTailRange(base, args2) : null;
    pos.filter((p) => !(range && p !== null && /^\+\d+$/.test(p))).forEach((p) => sink.read(p, readKindOf(base), range ? { range } : {}));
  } else if (base === "grep" || base === "rg") {
    const g = grepArgs(args2);
    const meta = g.pattern !== null ? { pattern: g.pattern } : {};
    g.paths.forEach((p) => sink.read(p, "grep", meta));
  } else if (base === "git" && args2[0] === "grep" && grepArgs(args2.slice(1)).paths.length > 0) {
    const g = grepArgs(args2.slice(1));
    const meta = g.pattern !== null ? { pattern: g.pattern } : {};
    g.paths.forEach((p) => sink.read(p, "grep", meta));
  } else if (base === "sed") {
    const inPlace = flags2.some(
      (f) => /^-i/.test(f) || /^--in-place(=|$)/.test(f)
    );
    let scriptGiven = false;
    let exprScript;
    const files = [];
    for (let k = 0; k < args2.length; k++) {
      const a = args2[k];
      if (a === "-e" || a === "--expression") {
        scriptGiven = true;
        k++;
        if (exprScript === void 0) exprScript = args2[k] ?? null;
      } else if (a === "-f" || a === "--file") {
        scriptGiven = true;
        k++;
        sink.read(args2[k] ?? "");
      } else if (a !== null && a.startsWith("--expression=")) {
        scriptGiven = true;
        if (exprScript === void 0)
          exprScript = a.slice("--expression=".length);
      } else if (a !== null && a.startsWith("--file=")) {
        scriptGiven = true;
        sink.read(a.slice("--file=".length));
      } else if (a === null || !a.startsWith("-")) files.push(a);
    }
    const quiet = flags2.some(
      (f) => /^-[a-zA-Z]*n/.test(f) || f === "--quiet" || f === "--silent"
    );
    const range = quiet && !inPlace ? sedPrintRange(scriptGiven ? exprScript : files[0]) : null;
    files.slice(scriptGiven ? 0 : 1).forEach(
      (p) => inPlace ? sink.write(p) : sink.read(p, "read", range ? { range } : {})
    );
  } else if (base === "mv") {
    pos.forEach((p) => sink.write(p));
  } else if (base === "cp") {
    pos.slice(0, -1).forEach((p) => sink.read(p));
    sink.write(pos.at(-1) ?? "");
  } else if (!NOT_RUNS.has(base)) {
    const sub = args2[0] ?? "";
    const label = RUN_SCRIPT_TOOLS.test(base) && sub === "run" ? `${base} run ${args2[1] ?? "?"}` : SUBCOMMAND_TOOLS.test(base) && sub && !sub.startsWith("-") ? `${base} ${sub}` : base;
    sink.run(label);
  }
  if (SCRIPT_CMDS.test(base)) {
    const flagAt = args2.findIndex(
      (a) => a === "-e" || a === "-c" || a === "--eval"
    );
    if (flagAt >= 0) {
      const body2 = args2[flagAt + 1];
      sink.script(base, typeof body2 === "string" ? body2.split("\n").length : 1);
    }
  }
}
function relativeToWorkDir(root, p) {
  if (!root) return p;
  if (p === root) return ".";
  if (p.startsWith(root + "/")) return p.slice(root.length + 1);
  const up = root.split("/");
  const pp = p.split("/");
  let k = 0;
  while (k < up.length && k < pp.length && up[k] === pp[k]) k++;
  return k >= 2 && up.length - k <= 2 ? "../".repeat(up.length - k) + pp.slice(k).join("/") : p;
}
function analyzeBash(parser, src) {
  return withTree(parser, src, (rootNode) => analyzeTree(rootNode));
}
function analyzeTree(rootNode) {
  const found = { workDir: null };
  const written = [];
  const read = [];
  const readKind = /* @__PURE__ */ new Map();
  const readMeta = /* @__PURE__ */ new Map();
  const runs = [];
  const scripts = [];
  const noted = /* @__PURE__ */ new Set();
  let unresolved = 0;
  const removed = /* @__PURE__ */ new Set();
  const add = (list, st2, p, kind = "read", meta = {}) => {
    if (p === null) {
      unresolved++;
      return null;
    }
    if (p === "" || p === "-" || /^&?\d+$/.test(p)) return null;
    const full = joinPath(st2.cwd, p);
    if (full.startsWith("/dev/")) return null;
    if (!list.includes(full)) list.push(full);
    if (list === read && !readKind.has(full)) {
      readKind.set(full, kind);
      readMeta.set(full, meta);
    }
    return full;
  };
  const run2 = (label) => {
    if (!runs.includes(label)) runs.push(label);
  };
  const redirect = (r, st2) => {
    const op = r.children.find((c) => !c.isNamed && c.type !== "file_descriptor")?.type ?? "";
    const dest = r.childForFieldName("destination") ?? r.namedChildren.at(-1);
    if (!dest || dest.type === "file_descriptor") return;
    if (op === "<") add(read, st2, literal(dest, st2.env));
    else if (/^(>|>>|&>|&>>|>\||>&)$/.test(op))
      add(written, st2, literal(dest, st2.env));
  };
  const command = (n, st2, heredocs) => {
    const nameNode = n.childForFieldName("name");
    for (const c of n.namedChildren)
      if (c.type === "file_redirect") redirect(c, st2);
    if (!nameNode) return;
    const name2 = literal(nameNode.namedChildren[0] ?? nameNode, st2.env);
    if (name2 === null) {
      unresolved++;
      return;
    }
    const args2 = n.childrenForFieldName("argument").map((a) => literal(a, st2.env));
    const pos = args2.filter((a) => a === null || !a.startsWith("-"));
    const base = name2.replace(/^.*[\\/]/, "");
    if (base === "cd") {
      if (st2.inPipe) return;
      const target = pos[0];
      if (target === null || target === void 0 || target === "") {
        st2.cwd = null;
        return;
      }
      st2.cwd = joinPath(st2.cwd, target);
      if (found.workDir === null) found.workDir = st2.cwd;
      return;
    }
    const firstNote = SCRIPT_CMDS.test(base) && !noted.has(n.startIndex);
    if (firstNote) {
      noted.add(n.startIndex);
      for (const h of heredocs)
        scripts.push({ command: base, lines: h.split("\n").length - 1 });
    }
    analyzeWords(base, args2, {
      read: (p, kind, meta) => {
        add(read, st2, p, kind, meta);
      },
      write: (p) => {
        add(written, st2, p);
      },
      del: (p) => {
        const full = add(written, st2, p);
        if (full !== null) removed.add(full);
      },
      run: run2,
      script: (cmd, lines) => {
        if (firstNote) scripts.push({ command: cmd, lines });
      }
    });
  };
  const walk2 = (n, st2, heredocs = []) => {
    switch (n.type) {
      case "command":
        command(n, st2, heredocs);
        return;
      case "variable_assignment": {
        const name2 = n.childForFieldName("name")?.text;
        if (!name2) return;
        const val = n.childForFieldName("value");
        const v = val ? literal(val, st2.env) : "";
        if (v === null) delete st2.env[name2];
        else st2.env[name2] = v;
        return;
      }
      case "redirected_statement":
        redirected(n, st2);
        return;
      case "pipeline":
        for (const c of n.namedChildren)
          walk2(c, { ...st2, env: { ...st2.env }, inPipe: true }, heredocs);
        return;
      case "subshell":
        walkSeq(n.children, { ...st2, env: { ...st2.env } });
        return;
      case "for_statement": {
        const v = n.childForFieldName("variable")?.text;
        const values = n.childrenForFieldName("value").map((x) => literal(x, st2.env));
        const body2 = n.childForFieldName("body");
        if (!body2) return;
        const known = v && values.length && values.every((x) => x !== null && !/\s/.test(x)) ? values.slice(0, FOR_VALUES_MAX) : [null];
        for (const val of known) {
          if (v && val !== null) st2.env[v] = val;
          else if (v) delete st2.env[v];
          walkSeq(body2.children, st2);
        }
        if (v) delete st2.env[v];
        return;
      }
      case "command_substitution":
      case "process_substitution":
        return;
      default:
        walkSeq(n.children, st2);
    }
  };
  const pipeCopy = (st2) => ({
    ...st2,
    env: { ...st2.env },
    inPipe: true
  });
  const redirected = (n, st2) => {
    const redirects = [];
    let seqTail = null;
    let pipeTail = null;
    for (const c of n.namedChildren) {
      if (c.type === "file_redirect") redirects.push(c);
      if (c.type !== "heredoc_redirect") continue;
      for (const r of c.namedChildren) {
        if (r.type === "file_redirect") redirects.push(r);
        else if (r.type === "pipeline") pipeTail = r;
      }
      seqTail = c.childForFieldName("right") ?? seqTail;
    }
    const bodies = n.descendantsOfType("heredoc_body").map((b) => b.text);
    let last = n.childForFieldName("body");
    while (last?.type === "list") {
      const ops = last.namedChildren;
      for (const o of ops.slice(0, -1)) walk2(o, st2);
      last = ops.at(-1) ?? null;
    }
    const tailElements = [];
    const after = [];
    if (pipeTail) {
      const [first, ...more] = pipeTail.namedChildren;
      let head = first;
      while (head?.type === "list") {
        const ops = head.namedChildren;
        after.unshift(...ops.slice(1));
        head = ops[0];
      }
      if (head) tailElements.push(head);
      tailElements.push(...more);
    }
    const inPipe = pipeTail !== null || last?.type === "pipeline";
    let target = last;
    if (last?.type === "pipeline") {
      const els = last.namedChildren;
      for (const e of els.slice(0, -1)) walk2(e, pipeCopy(st2));
      target = els.at(-1) ?? null;
    }
    for (const r of redirects) redirect(r, st2);
    if (target) walk2(target, inPipe ? pipeCopy(st2) : st2, bodies);
    for (const e of tailElements) walk2(e, pipeCopy(st2), bodies);
    for (const a of after) walk2(a, st2);
    if (seqTail) walk2(seqTail, st2);
  };
  const walkSeq = (nodes, st2) => {
    for (const c of nodes) {
      if (!c.isNamed) continue;
      const bg = c.nextSibling?.type === "&";
      walk2(c, bg ? { ...st2, env: { ...st2.env } } : st2);
    }
  };
  const st = { cwd: null, env: {}, inPipe: false };
  if (!rootNode.hasError) walkSeq(rootNode.children, st);
  const root = found.workDir;
  const rel = (p) => relativeToWorkDir(root, p);
  const reads = read.filter((p) => !written.includes(p));
  return {
    workDir: root,
    changes: written.map(rel),
    reads: reads.map(rel),
    readAccess: reads.map((p) => ({
      path: rel(p),
      kind: readKind.get(p) ?? "read",
      ...readMeta.get(p)
    })),
    runs,
    inline: scripts.map(
      (s) => `inline ${s.command} script, ${s.lines} lines — not analysed`
    ),
    unresolved,
    deleted: written.filter((p) => removed.has(p)).map(rel)
  };
}
var W_CMDS, R_CMDS, SCRIPT_CMDS, NOT_RUNS, SUBCOMMAND_TOOLS, RUN_SCRIPT_TOOLS, FOR_VALUES_MAX, GREP_CMDS, LIST_CMDS, posInt, GREP_VALUE_FLAGS, isAbs;
var init_bash_analyze = __esm({
  "packages/bash-view/src/bash-analyze.ts"() {
    "use strict";
    init_syntax();
    W_CMDS = /* @__PURE__ */ new Set([
      "rm",
      "mkdir",
      "touch",
      "tee",
      "chmod",
      "rmdir",
      "truncate"
    ]);
    R_CMDS = /* @__PURE__ */ new Set([
      "cat",
      "head",
      "tail",
      "less",
      "wc",
      "cut",
      "ls",
      "stat",
      "diff",
      "sort",
      "uniq",
      "file",
      "nl",
      "tac",
      "md5sum",
      "sha256sum"
    ]);
    SCRIPT_CMDS = /^(python3?|node|bun|deno|bash|sh|zsh|pwsh|powershell|ruby|perl|psql|sqlite3|tsx|ts-node)$/;
    NOT_RUNS = /* @__PURE__ */ new Set([
      "echo",
      "printf",
      "true",
      "false",
      "sleep",
      "break",
      "continue",
      "exit",
      "set",
      "test",
      "seq",
      "read",
      "return",
      "shift",
      "wait",
      ":"
    ]);
    SUBCOMMAND_TOOLS = /^(npm|npx|pnpm|yarn|git|docker|bunx|gh|dotnet|mvn|gradle|cargo|go)$/;
    RUN_SCRIPT_TOOLS = /^(npm|pnpm|yarn|bun)$/;
    FOR_VALUES_MAX = 30;
    GREP_CMDS = /^(grep|rg|ag|egrep|fgrep)$/;
    LIST_CMDS = /^(ls|find|tree|dir)$/;
    posInt = (s) => s !== null && s !== void 0 && /^\d+$/.test(s) ? Number(s) : null;
    GREP_VALUE_FLAGS = /* @__PURE__ */ new Set([
      "-A",
      "-B",
      "-C",
      "-m",
      "--max-count",
      "-g",
      "--glob",
      "-t",
      "--type",
      "-T",
      "--type-not",
      "--include",
      "--exclude"
    ]);
    isAbs = (p) => /^([A-Za-z]:)?[\\/]/.test(p) || p.startsWith("~");
  }
});

// packages/bash-view/src/bash-format.ts
var init_bash_format = __esm({
  "packages/bash-view/src/bash-format.ts"() {
    "use strict";
    init_bash_analyze();
    init_syntax();
  }
});

// packages/bash-view/src/bash-highlight.ts
var init_bash_highlight = __esm({
  "packages/bash-view/src/bash-highlight.ts"() {
    "use strict";
  }
});

// packages/bash-view/src/display-paths.ts
var init_display_paths = __esm({
  "packages/bash-view/src/display-paths.ts"() {
    "use strict";
  }
});

// packages/bash-view/src/bash-view.ts
var init_bash_view = __esm({
  "packages/bash-view/src/bash-view.ts"() {
    "use strict";
    init_bash_analyze();
    init_bash_format();
    init_display_paths();
  }
});

// packages/bash-view/src/ps-mask.ts
function maskForParse(src) {
  let text = src;
  const used = [];
  for (const m of PS_MASKS) {
    text = text.replace(m.re, (match, first) => {
      const rep = m.to(match, typeof first === "string" ? first : "");
      if (rep.length !== match.length) return match;
      if (!used.includes(m.id)) used.push(m.id);
      return rep;
    });
  }
  return { text, used };
}
var PS_MASKS;
var init_ps_mask = __esm({
  "packages/bash-view/src/ps-mask.ts"() {
    "use strict";
    PS_MASKS = [
      // numeric multiplier after a digit: `$x/1MB`, `* 2GB` → zeros of the same length
      {
        id: "num-multiplier",
        re: /(?<=\d)(?:KB|MB|GB|TB|PB)\b/gi,
        to: (m) => "0".repeat(m.length)
      },
      // bare word starting with `@` that is not a splat (`npm ls @nestjs/core`, `@types/node@26`)
      { id: "at-word", re: /(?<=[\s,(])@(?=[\w.-]+[/@])/g, to: () => "_" },
      // bare word that starts with a variable and goes on with a path: `$HOME\.claude\x`, `$d/rows`
      {
        id: "var-path",
        re: /(?<=[\s,(=])\$(?=[\w:]+[\\/][^\s;|)]*)/g,
        to: () => "_"
      },
      // git revision suffix in a bare word: `HEAD^{tree}`
      {
        id: "caret-brace",
        re: /\^\{(\w*)\}/g,
        to: (_m, word) => "^_" + word + "_"
      },
      // bare word starting with `.` after a comma: `1, .vscode`
      { id: "comma-dot", re: /(?<=,\s*)\.(?=\w)/g, to: () => "_" },
      // PowerShell 7 `??` and `??=` → `-f` (a binary operator of the same length)
      { id: "null-coalesce", re: /\?\?(?==?)/g, to: () => "-f" },
      // PowerShell 7 `?.` / `?[` null-conditional member access after a name → a name character
      { id: "null-cond", re: /(?<=[\w}])\?(?=[.[])/g, to: () => "_" },
      // hashtable followed by `,` in command arguments: `Select-Object @{n='p';e={…}}, Length`
      { id: "hash-comma", re: /(?<=\})(\s*),/g, to: (_m, ws) => ws + " " },
      // bash-style `\"` inside "…" (ssh / wsl / docker arguments): PowerShell closes the string there
      // and glues the next word on; the grammar cannot glue → read it as an escaped quote
      { id: "bs-quote", re: /\\"/g, to: () => '`"' },
      // PowerShell 7 ternary `c ? a : b` → `c + a + b` (same length, still one expression)
      {
        id: "ternary",
        re: / \? ([^;\n?]*?) : /g,
        to: (_m, a) => " + " + a + " + "
      }
    ];
  }
});

// packages/bash-view/src/ps-split.ts
function topLevelSemicolons(src) {
  const semis = [];
  const n = src.length;
  let i2 = 0;
  const single = () => {
    i2++;
    while (i2 < n) {
      if (src[i2] === "'") {
        if (src[i2 + 1] === "'") {
          i2 += 2;
          continue;
        }
        i2++;
        return;
      }
      i2++;
    }
  };
  const double = () => {
    i2++;
    while (i2 < n) {
      const c = src[i2];
      if (c === "`") {
        i2 += 2;
        continue;
      }
      if (c === '"') {
        if (src[i2 + 1] === '"') {
          i2 += 2;
          continue;
        }
        i2++;
        return;
      }
      if (c === "$" && src[i2 + 1] === "(") {
        i2 += 2;
        code(")", false);
        continue;
      }
      i2++;
    }
  };
  const here = (q) => {
    const j = src.indexOf("\n" + q + "@", i2 + 2);
    i2 = j < 0 ? n : j + 3;
  };
  function code(stopAt, topLevel) {
    let depth = 0;
    while (i2 < n) {
      const c = src[i2];
      if (c === "`") {
        i2 += 2;
        continue;
      }
      if (c === "'") {
        single();
        continue;
      }
      if (c === '"') {
        double();
        continue;
      }
      if (c === "@" && (src[i2 + 1] === "'" || src[i2 + 1] === '"') && HERE_OPENER_TAIL.test(src.slice(i2 + 2))) {
        here(src[i2 + 1]);
        continue;
      }
      if (c === "<" && src[i2 + 1] === "#") {
        const j = src.indexOf("#>", i2 + 2);
        i2 = j < 0 ? n : j + 2;
        continue;
      }
      if (c === "#" && (i2 === 0 || COMMENT_START_PREV.test(src[i2 - 1]))) {
        const j = src.indexOf("\n", i2);
        i2 = j < 0 ? n : j;
        continue;
      }
      if (c === "(" || c === "{" || c === "[") {
        depth++;
        i2++;
        continue;
      }
      if (c === ")" || c === "}" || c === "]") {
        if (depth === 0 && stopAt === c) {
          i2++;
          return;
        }
        depth = Math.max(0, depth - 1);
        i2++;
        continue;
      }
      if (c === ";" && depth === 0 && topLevel) semis.push(i2);
      i2++;
    }
  }
  code(null, true);
  return semis;
}
function topLevelPieces(src) {
  const semis = topLevelSemicolons(src);
  if (!semis.length) return [];
  const bounds = [-1, ...semis, src.length];
  const pieces = [];
  for (let k = 0; k + 1 < bounds.length; k++) {
    const raw = src.slice(bounds[k] + 1, bounds[k + 1]);
    const piece = raw.trimStart().replace(/(?<!`)\s+$/, "");
    if (piece) pieces.push(piece);
  }
  return pieces;
}
var HERE_OPENER_TAIL, COMMENT_START_PREV;
var init_ps_split = __esm({
  "packages/bash-view/src/ps-split.ts"() {
    "use strict";
    HERE_OPENER_TAIL = /^[ \t]*\r?\n/;
    COMMENT_START_PREV = /[\s;|({]/;
  }
});

// packages/bash-view/src/ps-parse.ts
function withPsTree(parser, src, fn) {
  const plain = parser.parse(src);
  let masked = null;
  try {
    let tree = plain;
    if (plain.rootNode.hasError) {
      const { text, used } = maskForParse(src);
      if (used.length) {
        masked = parser.parse(text);
        if (!masked.rootNode.hasError) tree = masked;
      }
    }
    return fn(tree.rootNode, src);
  } finally {
    plain.delete();
    masked?.delete();
  }
}
var textOf;
var init_ps_parse = __esm({
  "packages/bash-view/src/ps-parse.ts"() {
    "use strict";
    init_ps_mask();
    textOf = (src, n) => src.slice(n.startIndex, n.endIndex);
  }
});

// packages/bash-view/src/ps-format.ts
var init_ps_format = __esm({
  "packages/bash-view/src/ps-format.ts"() {
    "use strict";
    init_bash_format();
    init_ps_split();
    init_ps_parse();
  }
});

// packages/bash-view/src/ps-analyze.ts
function unwrap(n0) {
  let n = n0;
  while (n.namedChildren.length === 1 && /_expression$|^pipeline(_chain)?$/.test(n.type))
    n = n.namedChildren[0];
  return n;
}
function literalArg(src, n0, env) {
  const n = unwrap(n0);
  const t = textOf(src, n);
  const subst = (s) => {
    let ok = true;
    const v = s.replace(
      /\$\{([^}]+)\}|\$([A-Za-z_]\w*)(?![:\w(])/g,
      (m, braced, bare) => {
        const k = (braced ?? bare ?? "").toLowerCase();
        if (Object.hasOwn(env, k)) return env[k];
        ok = false;
        return m;
      }
    );
    return ok && !/[$`]/.test(v.replace(/`([^\n])/g, "")) ? v.replace(/`(.)/g, "$1") : null;
  };
  switch (n.type) {
    case "generic_token":
      return t.startsWith("@") ? null : subst(t);
    case "string_literal": {
      const inner = n.namedChildren[0];
      return inner ? literalArg(src, inner, env) : null;
    }
    case "verbatim_string_characters":
      return t.slice(1, -1).replace(/''/g, "'");
    case "expandable_string_literal":
      return subst(t.slice(1, -1));
    case "variable":
      return /^\$null$/i.test(t) ? "$null" : subst(t);
    case "integer_literal":
    case "decimal_integer_literal":
      return t;
    default:
      return null;
  }
}
function resolveParam(spec, raw) {
  const p = raw.replace(/^-/, "").replace(/:$/, "").toLowerCase();
  const all = [
    .../* @__PURE__ */ new Set([
      ...spec.pos,
      ...spec.read ?? [],
      ...spec.write ?? [],
      ...spec.del ?? [],
      ...spec.values,
      ...spec.switches,
      ...COMMON_VALUE,
      ...COMMON_SWITCH
    ])
  ];
  const exact = all.find((x) => x.toLowerCase() === p);
  if (exact) return exact;
  const pref = all.filter((x) => x.toLowerCase().startsWith(p));
  return pref.length === 1 ? pref[0] : null;
}
function cmdletOf(base) {
  const alias = PS_ALIASES[base];
  if (alias !== void 0) return alias;
  return Object.keys(PS_CMDLETS).find((k) => k.toLowerCase() === base) ?? null;
}
function outerScriptBlocks(n) {
  const out2 = [];
  const visit = (x) => {
    for (const c of x.namedChildren) {
      if (c.type === "script_block") out2.push(c);
      else visit(c);
    }
  };
  visit(n);
  return out2;
}
function analyzeClean(parser, src, a) {
  return withPsTree(parser, src, (root, s) => {
    if (root.hasError) return false;
    a.walkRoot(root, s);
    return true;
  });
}
function analyzePowerShell(parser, src) {
  const a = new PsAnalyzer();
  if (!analyzeClean(parser, src, a)) {
    const pieces = topLevelPieces(src);
    if (!pieces.length) a.unresolved++;
    for (const piece of pieces)
      if (!analyzeClean(parser, piece, a)) a.unresolved++;
  }
  return a.result();
}
var PS_CMDLETS, PS_ALIASES, PS_NOT_RUNS, COMMON_VALUE, COMMON_SWITCH, ALWAYS_SWITCH, CD_NAMES, NOT_A_FILE, REDIRECT_TOKEN, HEAD_PARAMS, TAIL_PARAMS, posInt2, PsAnalyzer;
var init_ps_analyze = __esm({
  "packages/bash-view/src/ps-analyze.ts"() {
    "use strict";
    init_bash_analyze();
    init_ps_parse();
    init_ps_split();
    PS_CMDLETS = {
      "Get-Content": {
        pos: ["Path"],
        read: ["Path", "LiteralPath"],
        kind: "read",
        values: [
          "TotalCount",
          "Tail",
          "Head",
          "First",
          "Last",
          "Encoding",
          "Delimiter",
          "ReadCount",
          "Stream",
          "Filter",
          "Include",
          "Exclude"
        ],
        switches: ["Raw", "Wait", "AsByteStream", "Force"]
      },
      "Select-String": {
        pos: ["Pattern", "Path"],
        read: ["Path", "LiteralPath"],
        kind: "grep",
        values: ["Pattern", "Context", "Encoding", "Include", "Exclude", "Culture"],
        switches: [
          "SimpleMatch",
          "CaseSensitive",
          "NotMatch",
          "List",
          "AllMatches",
          "Quiet",
          "Raw",
          "NoEmphasis"
        ]
      },
      "Get-ChildItem": {
        pos: ["Path", "Filter"],
        read: ["Path", "LiteralPath"],
        kind: "list",
        values: ["Filter", "Include", "Exclude", "Depth", "Attributes"],
        switches: [
          "Recurse",
          "Force",
          "Name",
          "File",
          "Directory",
          "Hidden",
          "ReadOnly",
          "System",
          "FollowSymlink"
        ]
      },
      "Get-Item": {
        pos: ["Path"],
        read: ["Path", "LiteralPath"],
        kind: "list",
        values: ["Filter", "Include", "Exclude", "Stream"],
        switches: ["Force"]
      },
      "Test-Path": {
        pos: ["Path"],
        read: ["Path", "LiteralPath"],
        kind: "list",
        values: ["Filter", "Include", "Exclude", "PathType", "OlderThan", "NewerThan"],
        switches: ["IsValid"]
      },
      "Get-FileHash": {
        pos: ["Path"],
        read: ["Path", "LiteralPath"],
        kind: "read",
        values: ["Algorithm"],
        switches: []
      },
      "Set-Content": {
        pos: ["Path", "Value"],
        write: ["Path", "LiteralPath"],
        values: ["Value", "Encoding", "Filter", "Include", "Exclude", "Stream"],
        switches: ["NoNewline", "PassThru", "Force", "AsByteStream"]
      },
      "Add-Content": {
        pos: ["Path", "Value"],
        write: ["Path", "LiteralPath"],
        values: ["Value", "Encoding", "Filter", "Include", "Exclude", "Stream"],
        switches: ["NoNewline", "PassThru", "Force", "AsByteStream"]
      },
      "Clear-Content": {
        pos: ["Path"],
        write: ["Path", "LiteralPath"],
        values: ["Filter", "Include", "Exclude", "Stream"],
        switches: ["Force"]
      },
      "Out-File": {
        pos: ["FilePath", "Encoding"],
        write: ["FilePath", "LiteralPath"],
        values: ["Encoding", "Width", "InputObject"],
        switches: ["Append", "Force", "NoClobber", "NoNewline"]
      },
      "Tee-Object": {
        pos: ["FilePath"],
        write: ["FilePath", "LiteralPath"],
        values: ["Variable", "InputObject", "Encoding"],
        switches: ["Append"]
      },
      "New-Item": {
        pos: ["Path"],
        write: ["Path"],
        values: ["ItemType", "Name", "Value", "Target"],
        switches: ["Force"]
      },
      "Remove-Item": {
        pos: ["Path"],
        del: ["Path", "LiteralPath"],
        values: ["Filter", "Include", "Exclude", "Stream"],
        switches: ["Recurse", "Force"]
      },
      "Copy-Item": {
        pos: ["Path", "Destination"],
        read: ["Path", "LiteralPath"],
        write: ["Destination"],
        kind: "read",
        values: ["Filter", "Include", "Exclude", "ToSession", "FromSession"],
        switches: ["Recurse", "Force", "PassThru", "Container"]
      },
      "Move-Item": {
        pos: ["Path", "Destination"],
        write: ["Path", "LiteralPath", "Destination"],
        values: ["Filter", "Include", "Exclude"],
        switches: ["Force", "PassThru"]
      },
      "Rename-Item": {
        pos: ["Path", "NewName"],
        write: ["Path", "LiteralPath", "NewName"],
        values: [],
        switches: ["Force", "PassThru"]
      },
      "Expand-Archive": {
        pos: ["Path", "DestinationPath"],
        read: ["Path", "LiteralPath"],
        write: ["DestinationPath"],
        kind: "read",
        values: [],
        switches: ["Force", "PassThru"]
      },
      "Invoke-WebRequest": {
        pos: ["Uri"],
        write: ["OutFile"],
        values: [
          "Uri",
          "Method",
          "Body",
          "Headers",
          "ContentType",
          "TimeoutSec",
          "OutFile",
          "InFile",
          "UserAgent",
          "Proxy",
          "MaximumRedirection"
        ],
        switches: ["UseBasicParsing", "PassThru", "SkipCertificateCheck"],
        run: true
      }
    };
    PS_ALIASES = {
      gc: "Get-Content",
      cat: "Get-Content",
      type: "Get-Content",
      sls: "Select-String",
      gci: "Get-ChildItem",
      ls: "Get-ChildItem",
      dir: "Get-ChildItem",
      gi: "Get-Item",
      sc: "Set-Content",
      ac: "Add-Content",
      clc: "Clear-Content",
      tee: "Tee-Object",
      ni: "New-Item",
      mkdir: "New-Item",
      md: "New-Item",
      ri: "Remove-Item",
      rm: "Remove-Item",
      del: "Remove-Item",
      erase: "Remove-Item",
      rd: "Remove-Item",
      rmdir: "Remove-Item",
      cpi: "Copy-Item",
      cp: "Copy-Item",
      copy: "Copy-Item",
      mi: "Move-Item",
      mv: "Move-Item",
      move: "Move-Item",
      rni: "Rename-Item",
      ren: "Rename-Item",
      iwr: "Invoke-WebRequest",
      "invoke-restmethod": "Invoke-WebRequest",
      irm: "Invoke-WebRequest",
      curl: "Invoke-WebRequest",
      wget: "Invoke-WebRequest"
    };
    PS_NOT_RUNS = /* @__PURE__ */ new Set([
      "write-host",
      "write-output",
      "echo",
      "write-verbose",
      "write-warning",
      "write-error",
      "start-sleep",
      "sleep",
      "get-date",
      "out-null",
      "out-string",
      "out-host",
      "select-object",
      "select",
      "where-object",
      "where",
      "?",
      "foreach-object",
      "foreach",
      "%",
      "sort-object",
      "sort",
      "group-object",
      "measure-object",
      "format-table",
      "ft",
      "format-list",
      "fl",
      "format-wide",
      "convertto-json",
      "convertfrom-json",
      "join-path",
      "split-path",
      "resolve-path",
      "get-location",
      "pwd",
      "pop-location",
      "popd",
      "new-object",
      "get-command",
      "gcm",
      "exit",
      "return",
      "throw"
    ]);
    COMMON_VALUE = [
      "ErrorAction",
      "WarningAction",
      "InformationAction",
      "ErrorVariable",
      "WarningVariable",
      "InformationVariable",
      "OutVariable",
      "OutBuffer",
      "PipelineVariable",
      "Credential"
    ];
    COMMON_SWITCH = ["WhatIf", "Confirm", "Verbose", "Debug"];
    ALWAYS_SWITCH = /* @__PURE__ */ new Set([...COMMON_SWITCH, "Force"]);
    CD_NAMES = /* @__PURE__ */ new Set([
      "set-location",
      "cd",
      "sl",
      "chdir",
      "push-location",
      "pushd"
    ]);
    NOT_A_FILE = /^(\$null$|(env|hklm|hkcu|variable|function|alias|cert|wsman):)/i;
    REDIRECT_TOKEN = /^([0-9*]?>>?)(&[12])?(.*)$/;
    HEAD_PARAMS = ["TotalCount", "Head", "First"];
    TAIL_PARAMS = ["Tail", "Last"];
    posInt2 = (s) => s !== null && /^\d+$/.test(s) ? Number(s) : null;
    PsAnalyzer = class {
      src = "";
      cwd = null;
      workDir = null;
      env = {};
      written = [];
      read = [];
      readKind = /* @__PURE__ */ new Map();
      readMeta = /* @__PURE__ */ new Map();
      removed = /* @__PURE__ */ new Set();
      runs = [];
      scripts = [];
      unresolved = 0;
      /** Analyses one parsed tree of `src` (whole command, or one piece of it). */
      walkRoot(root, src) {
        this.src = src;
        this.walk(root, false);
      }
      txt(n) {
        return textOf(this.src, n);
      }
      lit(n) {
        return literalArg(this.src, n, this.env);
      }
      add(list, p, kind = "read", meta = {}) {
        if (p === null) {
          this.unresolved++;
          return;
        }
        if (p === "" || p === "-" || NOT_A_FILE.test(p) || /^&?\d+$/.test(p))
          return;
        const full = joinPath(this.cwd, p);
        if (list === "read") {
          if (!this.read.includes(full)) this.read.push(full);
          if (!this.readKind.has(full)) {
            this.readKind.set(full, kind);
            this.readMeta.set(full, meta);
          }
          return;
        }
        if (!this.written.includes(full)) this.written.push(full);
        if (list === "del") this.removed.add(full);
      }
      run(label) {
        if (!this.runs.includes(label)) this.runs.push(label);
      }
      walk(n, inPipe) {
        if (n.type === "ERROR") return;
        if (n.type === "command") {
          this.command(n, inPipe);
          for (const b of outerScriptBlocks(n)) this.walk(b, true);
          return;
        }
        if (n.type === "assignment_expression") {
          const val = n.childForFieldName("value");
          if (val) {
            const left = n.namedChildren[0];
            const m = left ? /^\$([A-Za-z_]\w*)$/.exec(this.txt(left).trim()) : null;
            if (m) {
              const key = m[1].toLowerCase();
              const v = this.lit(val);
              if (v === null) delete this.env[key];
              else this.env[key] = v;
            }
            this.walk(val, inPipe);
            return;
          }
        }
        const pipe = n.type === "pipeline_chain" && n.namedChildren.filter((x) => x.type === "command").length > 1;
        for (const c of n.namedChildren) this.walk(c, inPipe || pipe);
      }
      /** Command elements: `,`-joined arrays merged, `:`-attached values marked, separators dropped. */
      elements(c) {
        const els = [];
        let joinNext = false;
        let colonNext = false;
        for (const e of c.childForFieldName("command_elements")?.children ?? []) {
          if (e.type === "command_argument_sep") {
            if (this.txt(e).trim() === ":") colonNext = true;
            continue;
          }
          if (e.type === ",") {
            joinNext = true;
            continue;
          }
          const last = els.at(-1);
          if (joinNext && last) last.items = [...last.items ?? [last.node], e];
          else els.push({ node: e, items: null, colon: colonNext });
          joinNext = false;
          colonNext = false;
        }
        return els;
      }
      /** The literal values of one argument (each element of an array). */
      values(a) {
        if (!a) return [];
        if (a.items) return a.items.map((x) => this.lit(x));
        const u = unwrap(a.node);
        if (u.type === "array_literal_expression" && u.namedChildren.length > 1)
          return u.namedChildren.map((x) => this.lit(x));
        return [this.lit(a.node)];
      }
      command(c, inPipe) {
        const nameNode = c.childForFieldName("command_name");
        if (!nameNode) return;
        const inner = nameNode.namedChildren[0] ?? nameNode;
        const rawName = nameNode.type === "command_name" ? this.txt(nameNode) : inner.type === "command_name" ? this.txt(inner) : this.lit(inner);
        if (rawName === null) {
          this.unresolved++;
          return;
        }
        const file = rawName.replace(/^.*[\\/]/, "").toLowerCase();
        const base = file.replace(/\.(exe|cmd|bat|ps1)$/, "");
        const native = base !== file;
        const args2 = [];
        for (const a of this.elements(c)) {
          const e = a.node;
          if (e.type === "redirection") {
            const op = this.txt(e.namedChildren[0] ?? e);
            const dest = e.namedChildren.find(
              (x) => x.type === "redirected_file_name"
            );
            if (op.includes(">") && !/&[12]$/.test(op) && dest)
              this.add("write", this.lit(dest.namedChildren.at(-1) ?? dest));
            continue;
          }
          const m = e.type === "generic_token" && !a.items ? REDIRECT_TOKEN.exec(this.txt(e)) : null;
          if (m) {
            const target = m[3];
            if (!m[2] && target)
              this.add(
                "write",
                NOT_A_FILE.test(target) ? "$null" : /[$`(]/.test(target) ? null : target
              );
            continue;
          }
          args2.push(a);
        }
        if (!native && CD_NAMES.has(base)) {
          if (inPipe) return;
          const a = args2.find((x) => x.node.type !== "command_parameter");
          const v = a ? this.lit(a.node) : null;
          this.cwd = v === null || v === "" || v === "-" || v === "+" ? null : joinPath(this.cwd, v);
          if (this.workDir === null && this.cwd !== null) this.workDir = this.cwd;
          return;
        }
        const cmdlet = native ? null : cmdletOf(base);
        if (cmdlet !== null) {
          this.cmdlet(cmdlet, args2);
          return;
        }
        if (!native && PS_NOT_RUNS.has(base)) return;
        const words = [];
        for (const a of args2) {
          const vals = a.node.type === "command_parameter" && !a.items ? [this.txt(a.node)] : this.values(a);
          const prev = words.at(-1);
          if (a.colon && typeof prev === "string" && vals.length === 1) {
            const v = vals[0];
            words[words.length - 1] = v === null ? null : `${prev}:${v}`;
          } else words.push(...vals);
        }
        analyzeWords(base, words, {
          read: (p, kind, meta) => this.add("read", p, kind, meta),
          write: (p) => this.add("write", p),
          del: (p) => this.add("del", p),
          run: (label) => this.run(label),
          script: (command, lines) => this.scripts.push({ command, lines })
        });
      }
      cmdlet(name2, args2) {
        const spec = PS_CMDLETS[name2];
        const bound = /* @__PURE__ */ new Map();
        const pos = [];
        for (let i2 = 0; i2 < args2.length; i2++) {
          const a = args2[i2];
          if (a.node.type !== "command_parameter" || a.items) {
            pos.push(a);
            continue;
          }
          const raw = this.txt(a.node);
          const p = resolveParam(spec, raw);
          if (p === null) continue;
          if (spec.switches.includes(p) || ALWAYS_SWITCH.has(p)) {
            if (raw.endsWith(":") || args2[i2 + 1]?.colon) i2++;
            continue;
          }
          bound.set(p, args2[++i2] ?? null);
        }
        let k = 0;
        for (const p of spec.pos) {
          if (bound.has(p)) continue;
          if (k < pos.length) bound.set(p, pos[k++]);
        }
        const vals = (p) => this.values(bound.get(p));
        if (name2 === "Rename-Item") {
          const from = [...vals("Path"), ...vals("LiteralPath")][0] ?? null;
          const to = vals("NewName")[0] ?? null;
          this.add("write", from);
          this.add(
            "write",
            from === null || to === null ? null : from.replace(/[^\\/]*$/, "") + to
          );
          return;
        }
        let meta = {};
        if (name2 === "Get-Content") {
          const range = this.contentRange(vals);
          if (range) meta = { range };
        } else if (name2 === "Select-String") {
          const pattern = vals("Pattern")[0] ?? null;
          if (pattern !== null) meta = { pattern };
        }
        for (const p of spec.read ?? [])
          for (const v of vals(p)) this.add("read", v, spec.kind ?? "read", meta);
        for (const p of spec.write ?? []) for (const v of vals(p)) this.add("write", v);
        for (const p of spec.del ?? []) for (const v of vals(p)) this.add("del", v);
        if (spec.run) this.run(name2);
      }
      /** `Get-Content -TotalCount|-Head|-First N` → lines 1..N; `-Tail|-Last N` → the last N. */
      contentRange(vals) {
        for (const p of HEAD_PARAMS) {
          const n = posInt2(vals(p)[0] ?? null);
          if (n !== null) return { from: 1, to: n };
        }
        for (const p of TAIL_PARAMS) {
          const n = posInt2(vals(p)[0] ?? null);
          if (n !== null) return { from: -n, to: null };
        }
        return null;
      }
      result() {
        const root = this.workDir;
        const rel = (p) => relativeToWorkDir(root, p);
        const reads = this.read.filter((p) => !this.written.includes(p));
        return {
          workDir: root,
          changes: this.written.map(rel),
          reads: reads.map(rel),
          readAccess: reads.map((p) => ({
            path: rel(p),
            kind: this.readKind.get(p) ?? "read",
            ...this.readMeta.get(p)
          })),
          runs: this.runs,
          inline: this.scripts.map(
            (s) => `inline ${s.command} script, ${s.lines} lines — not analysed`
          ),
          unresolved: this.unresolved,
          deleted: this.written.filter((p) => this.removed.has(p)).map(rel)
        };
      }
    };
  }
});

// packages/bash-view/src/ps-wrap.ts
function stripLhWrap(parser, command) {
  if (!WRAP_START.test(command)) return command;
  return withPsTree(parser, command, (root, src) => {
    const list = root.namedChildren.find((c) => c.type === "statement_list");
    let end = -1;
    for (const s of list?.namedChildren ?? []) {
      if (s.type === "empty_statement") continue;
      const t = textOf(src, s);
      const isFn = s.type === "function_statement" && WRAP_START.test(t);
      const isIf = s.type === "if_statement" && WRAP_IF.test(t) && WRAP_SET.test(t);
      if (!isFn && !isIf) break;
      end = s.endIndex;
    }
    if (end < 0) return command;
    return src.slice(end).replace(/^\s*;\s*/, "");
  });
}
var WRAP_START, WRAP_IF, WRAP_SET;
var init_ps_wrap = __esm({
  "packages/bash-view/src/ps-wrap.ts"() {
    "use strict";
    init_ps_parse();
    WRAP_START = /^function\s+__lhWrap\b/;
    WRAP_IF = /^if\s*\(\s*Get-Command\s+-Name\s+'[^']+'\s+-CommandType\s+Application\b/;
    WRAP_SET = /Set-Item\s+-LiteralPath\s+'function:/;
  }
});

// packages/bash-view/src/ps-highlight.ts
var init_ps_highlight = __esm({
  "packages/bash-view/src/ps-highlight.ts"() {
    "use strict";
    init_bash_highlight();
    init_ps_mask();
  }
});

// packages/bash-view/src/ps-view.ts
var init_ps_view = __esm({
  "packages/bash-view/src/ps-view.ts"() {
    "use strict";
    init_bash_view();
    init_display_paths();
    init_ps_analyze();
    init_ps_format();
    init_ps_split();
    init_ps_wrap();
  }
});

// packages/bash-view/src/shell.ts
function shellOfTool(toolName) {
  if (toolName === "Bash") return "bash";
  if (toolName === "PowerShell") return "powershell";
  return null;
}
function analyzeShellCommand(parsers, toolName, command) {
  const shell = shellOfTool(toolName);
  if (shell === null || !command.trim()) return null;
  const parser = parsers[shell];
  if (!parser) return null;
  try {
    return shell === "powershell" ? analyzePowerShell(parser, stripLhWrap(parser, command)) : analyzeBash(parser, command);
  } catch {
    return null;
  }
}
var init_shell = __esm({
  "packages/bash-view/src/shell.ts"() {
    "use strict";
    init_bash_analyze();
    init_bash_view();
    init_ps_analyze();
    init_ps_view();
    init_ps_wrap();
  }
});

// packages/bash-view/src/index.ts
var init_src3 = __esm({
  "packages/bash-view/src/index.ts"() {
    "use strict";
    init_syntax();
    init_bash_analyze();
    init_bash_format();
    init_bash_highlight();
    init_bash_view();
    init_display_paths();
    init_ps_mask();
    init_ps_split();
    init_ps_parse();
    init_ps_format();
    init_ps_analyze();
    init_ps_wrap();
    init_ps_highlight();
    init_ps_view();
    init_shell();
  }
});

// packages/okf-access/src/extract.ts
function asString(v) {
  return typeof v === "string" ? v : null;
}
function asLineNumber(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;
}
function readRange(input) {
  const offset = asLineNumber(input["offset"]);
  const limit = asLineNumber(input["limit"]);
  if (offset === null && limit === null) return null;
  const from = offset ?? 1;
  return { from, to: limit ? from + limit - 1 : null };
}
function toolResultBytes(content) {
  if (typeof content === "string") return encoder.encode(content).length;
  if (!Array.isArray(content)) return 0;
  let total = 0;
  for (const item of content) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const b = item;
    if (b["type"] !== "text") continue;
    const text = asString(b["text"]);
    if (text !== null) total += encoder.encode(text).length;
  }
  return total;
}
function extractOkfAccessPaths(call, cwd, parsers) {
  const { name: name2, input } = call;
  const out2 = [];
  const push = (p, bases, op, folder, range = null, pattern = null) => {
    if (p === null) return;
    const absPath = toAbsolute(p, ...bases);
    if (absPath === null) return;
    const access = { absPath, op, folder };
    if (op === "read" && range !== null) {
      access.offset = range.from;
      if (range.to !== null) access.limit = range.to - range.from + 1;
    }
    if (op === "grep" && pattern !== null) access.pattern = pattern;
    out2.push(access);
  };
  switch (name2) {
    case "Read":
      push(asString(input["file_path"]), [cwd], "read", false, readRange(input));
      break;
    case "Edit":
    case "MultiEdit":
    case "Write":
      push(asString(input["file_path"]), [cwd], "write", false);
      break;
    case "NotebookEdit":
      push(asString(input["notebook_path"]), [cwd], "write", false);
      break;
    case "Grep": {
      const given = asString(input["path"]);
      const pattern = asString(input["pattern"]);
      const isFile = given !== null && !given.endsWith("/") && hasExtension(given);
      push(given ?? "", [cwd], "grep", !isFile, null, pattern);
      break;
    }
    case "Glob": {
      const base = asString(input["path"]);
      const pattern = asString(input["pattern"]) ?? "";
      push(globStaticPrefix(pattern), [base, cwd], "list", true);
      break;
    }
    case "Bash":
    case "PowerShell": {
      const command = asString(input["command"]);
      if (command === null) break;
      const analysis = analyzeShellCommand(parsers, name2, command);
      if (analysis === null) break;
      const bases = [analysis.workDir, cwd];
      for (const access of analysis.readAccess) {
        const named = !access.path.endsWith("/") && hasExtension(access.path);
        if (access.kind === "list" && named) continue;
        if (access.kind === "list") {
          push(access.path, bases, "list", true);
        } else if (access.kind === "grep" && !named) {
          push(access.path, bases, "grep", true, null, access.pattern ?? null);
        } else {
          push(
            access.path,
            bases,
            access.kind,
            false,
            access.range ?? null,
            access.pattern ?? null
          );
        }
      }
      for (const p of analysis.changes) push(p, bases, "write", false);
      break;
    }
    default:
      break;
  }
  return out2;
}
var encoder;
var init_extract = __esm({
  "packages/okf-access/src/extract.ts"() {
    "use strict";
    init_src3();
    init_paths();
    encoder = new TextEncoder();
  }
});

// packages/okf-access/src/index.ts
var src_exports3 = {};
__export2(src_exports3, {
  cleanSegments: () => cleanSegments,
  collapseDots: () => collapseDots,
  collapseRepoRelative: () => collapseRepoRelative,
  extractOkfAccessPaths: () => extractOkfAccessPaths,
  globStaticPrefix: () => globStaticPrefix,
  hasExtension: () => hasExtension,
  msysToWindows: () => msysToWindows,
  normaliseExternalKey: () => normaliseExternalKey,
  resolveRepoPath: () => resolveRepoPath,
  stripLongestRoot: () => stripLongestRoot,
  stripRepoRootPreservingCase: () => stripRepoRootPreservingCase,
  toAbsolute: () => toAbsolute,
  toPosix: () => toPosix,
  toolResultBytes: () => toolResultBytes,
  usableRepoRoots: () => usableRepoRoots
});
var init_src4 = __esm({
  "packages/okf-access/src/index.ts"() {
    "use strict";
    init_paths();
    init_extract();
  }
});

// hook/node_modules/web-tree-sitter/web-tree-sitter.cjs
var require_web_tree_sitter2 = __commonJS2({
  "hook/node_modules/web-tree-sitter/web-tree-sitter.cjs"(exports, module) {
    "use strict";
    var __create = Object.create;
    var __defProp = Object.defineProperty;
    var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
    var __getOwnPropNames = Object.getOwnPropertyNames;
    var __getProtoOf = Object.getPrototypeOf;
    var __hasOwnProp = Object.prototype.hasOwnProperty;
    var __name = (target, value) => __defProp(target, "name", { value, configurable: true });
    var __commonJS = (cb, mod) => function __require() {
      try {
        return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
      } catch (e) {
        throw mod = 0, e;
      }
    };
    var __export = (target, all) => {
      for (var name2 in all)
        __defProp(target, name2, { get: all[name2], enumerable: true });
    };
    var __copyProps = (to, from, except, desc) => {
      if (from && typeof from === "object" || typeof from === "function") {
        for (let key of __getOwnPropNames(from))
          if (!__hasOwnProp.call(to, key) && key !== except)
            __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
      }
      return to;
    };
    var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
      // If the importer is in node compatibility mode or this is not an ESM
      // file that has been converted to a CommonJS file using a Babel-
      // compatible transform (i.e. "__esModule" has not been set), then set
      // "default" to the CommonJS "module.exports" for node compatibility.
      isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
      mod
    ));
    var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
    var require_web_tree_sitter = __commonJS({
      "lib/web-tree-sitter.cjs"(exports, module) {
        "use strict";
        var Module = (() => {
          var _scriptName = typeof document != "undefined" ? document.currentScript?.src : void 0;
          return async function(moduleArg = {}) {
            var moduleRtn;
            var Module = moduleArg;
            var ENVIRONMENT_IS_WEB = typeof window == "object";
            var ENVIRONMENT_IS_WORKER = typeof WorkerGlobalScope != "undefined";
            var ENVIRONMENT_IS_NODE = typeof process == "object" && process.versions?.node && process.type != "renderer";
            Module.currentQueryProgressCallback = null;
            Module.currentProgressCallback = null;
            Module.currentLogCallback = null;
            Module.currentParseCallback = null;
            var arguments_ = [];
            var thisProgram = "./this.program";
            var quit_ = /* @__PURE__ */ __name((status, toThrow) => {
              throw toThrow;
            }, "quit_");
            if (typeof __filename != "undefined") {
              _scriptName = __filename;
            } else if (ENVIRONMENT_IS_WORKER) {
              _scriptName = self.location.href;
            }
            var scriptDirectory = "";
            function locateFile(path2) {
              if (Module["locateFile"]) {
                return Module["locateFile"](path2, scriptDirectory);
              }
              return scriptDirectory + path2;
            }
            __name(locateFile, "locateFile");
            var readAsync, readBinary;
            if (ENVIRONMENT_IS_NODE) {
              var fs = require("fs");
              scriptDirectory = __dirname + "/";
              readBinary = /* @__PURE__ */ __name((filename) => {
                filename = isFileURI(filename) ? new URL(filename) : filename;
                var ret = fs.readFileSync(filename);
                return ret;
              }, "readBinary");
              readAsync = /* @__PURE__ */ __name(async (filename, binary2 = true) => {
                filename = isFileURI(filename) ? new URL(filename) : filename;
                var ret = fs.readFileSync(filename, binary2 ? void 0 : "utf8");
                return ret;
              }, "readAsync");
              if (process.argv.length > 1) {
                thisProgram = process.argv[1].replace(/\\/g, "/");
              }
              arguments_ = process.argv.slice(2);
              quit_ = /* @__PURE__ */ __name((status, toThrow) => {
                process.exitCode = status;
                throw toThrow;
              }, "quit_");
            } else if (ENVIRONMENT_IS_WEB || ENVIRONMENT_IS_WORKER) {
              try {
                scriptDirectory = new URL(".", _scriptName).href;
              } catch {
              }
              {
                if (ENVIRONMENT_IS_WORKER) {
                  readBinary = /* @__PURE__ */ __name((url) => {
                    var xhr = new XMLHttpRequest();
                    xhr.open("GET", url, false);
                    xhr.responseType = "arraybuffer";
                    xhr.send(null);
                    return new Uint8Array(
                      /** @type{!ArrayBuffer} */
                      xhr.response
                    );
                  }, "readBinary");
                }
                readAsync = /* @__PURE__ */ __name(async (url) => {
                  if (isFileURI(url)) {
                    return new Promise((resolve, reject) => {
                      var xhr = new XMLHttpRequest();
                      xhr.open("GET", url, true);
                      xhr.responseType = "arraybuffer";
                      xhr.onload = () => {
                        if (xhr.status == 200 || xhr.status == 0 && xhr.response) {
                          resolve(xhr.response);
                          return;
                        }
                        reject(xhr.status);
                      };
                      xhr.onerror = reject;
                      xhr.send(null);
                    });
                  }
                  var response = await fetch(url, {
                    credentials: "same-origin"
                  });
                  if (response.ok) {
                    return response.arrayBuffer();
                  }
                  throw new Error(response.status + " : " + response.url);
                }, "readAsync");
              }
            } else {
            }
            var out = console.log.bind(console);
            var err = console.error.bind(console);
            var dynamicLibraries = [];
            var wasmBinary;
            var ABORT = false;
            var EXITSTATUS;
            var isFileURI = /* @__PURE__ */ __name((filename) => filename.startsWith("file://"), "isFileURI");
            var readyPromiseResolve, readyPromiseReject;
            var wasmMemory;
            var HEAP8, HEAPU8, HEAP16, HEAPU16, HEAP32, HEAPU32, HEAPF32, HEAPF64;
            var HEAP64, HEAPU64;
            var HEAP_DATA_VIEW;
            var runtimeInitialized = false;
            function updateMemoryViews() {
              var b = wasmMemory.buffer;
              Module["HEAP8"] = HEAP8 = new Int8Array(b);
              Module["HEAP16"] = HEAP16 = new Int16Array(b);
              Module["HEAPU8"] = HEAPU8 = new Uint8Array(b);
              Module["HEAPU16"] = HEAPU16 = new Uint16Array(b);
              Module["HEAP32"] = HEAP32 = new Int32Array(b);
              Module["HEAPU32"] = HEAPU32 = new Uint32Array(b);
              Module["HEAPF32"] = HEAPF32 = new Float32Array(b);
              Module["HEAPF64"] = HEAPF64 = new Float64Array(b);
              Module["HEAP64"] = HEAP64 = new BigInt64Array(b);
              Module["HEAPU64"] = HEAPU64 = new BigUint64Array(b);
              Module["HEAP_DATA_VIEW"] = HEAP_DATA_VIEW = new DataView(b);
              LE_HEAP_UPDATE();
            }
            __name(updateMemoryViews, "updateMemoryViews");
            function initMemory() {
              if (Module["wasmMemory"]) {
                wasmMemory = Module["wasmMemory"];
              } else {
                var INITIAL_MEMORY = Module["INITIAL_MEMORY"] || 33554432;
                wasmMemory = new WebAssembly.Memory({
                  "initial": INITIAL_MEMORY / 65536,
                  // In theory we should not need to emit the maximum if we want "unlimited"
                  // or 4GB of memory, but VMs error on that atm, see
                  // https://github.com/emscripten-core/emscripten/issues/14130
                  // And in the pthreads case we definitely need to emit a maximum. So
                  // always emit one.
                  "maximum": 32768
                });
              }
              updateMemoryViews();
            }
            __name(initMemory, "initMemory");
            var __RELOC_FUNCS__ = [];
            function preRun() {
              if (Module["preRun"]) {
                if (typeof Module["preRun"] == "function") Module["preRun"] = [Module["preRun"]];
                while (Module["preRun"].length) {
                  addOnPreRun(Module["preRun"].shift());
                }
              }
              callRuntimeCallbacks(onPreRuns);
            }
            __name(preRun, "preRun");
            function initRuntime() {
              runtimeInitialized = true;
              callRuntimeCallbacks(__RELOC_FUNCS__);
              wasmExports["__wasm_call_ctors"]();
              callRuntimeCallbacks(onPostCtors);
            }
            __name(initRuntime, "initRuntime");
            function preMain() {
            }
            __name(preMain, "preMain");
            function postRun() {
              if (Module["postRun"]) {
                if (typeof Module["postRun"] == "function") Module["postRun"] = [Module["postRun"]];
                while (Module["postRun"].length) {
                  addOnPostRun(Module["postRun"].shift());
                }
              }
              callRuntimeCallbacks(onPostRuns);
            }
            __name(postRun, "postRun");
            function abort(what) {
              Module["onAbort"]?.(what);
              what = "Aborted(" + what + ")";
              err(what);
              ABORT = true;
              what += ". Build with -sASSERTIONS for more info.";
              var e = new WebAssembly.RuntimeError(what);
              readyPromiseReject?.(e);
              throw e;
            }
            __name(abort, "abort");
            var wasmBinaryFile;
            function findWasmBinary() {
              return locateFile("web-tree-sitter.wasm");
            }
            __name(findWasmBinary, "findWasmBinary");
            function getBinarySync(file) {
              if (file == wasmBinaryFile && wasmBinary) {
                return new Uint8Array(wasmBinary);
              }
              if (readBinary) {
                return readBinary(file);
              }
              throw "both async and sync fetching of the wasm failed";
            }
            __name(getBinarySync, "getBinarySync");
            async function getWasmBinary(binaryFile) {
              if (!wasmBinary) {
                try {
                  var response = await readAsync(binaryFile);
                  return new Uint8Array(response);
                } catch {
                }
              }
              return getBinarySync(binaryFile);
            }
            __name(getWasmBinary, "getWasmBinary");
            async function instantiateArrayBuffer(binaryFile, imports) {
              try {
                var binary2 = await getWasmBinary(binaryFile);
                var instance2 = await WebAssembly.instantiate(binary2, imports);
                return instance2;
              } catch (reason) {
                err(`failed to asynchronously prepare wasm: ${reason}`);
                abort(reason);
              }
            }
            __name(instantiateArrayBuffer, "instantiateArrayBuffer");
            async function instantiateAsync(binary2, binaryFile, imports) {
              if (!binary2 && !isFileURI(binaryFile) && !ENVIRONMENT_IS_NODE) {
                try {
                  var response = fetch(binaryFile, {
                    credentials: "same-origin"
                  });
                  var instantiationResult = await WebAssembly.instantiateStreaming(response, imports);
                  return instantiationResult;
                } catch (reason) {
                  err(`wasm streaming compile failed: ${reason}`);
                  err("falling back to ArrayBuffer instantiation");
                }
              }
              return instantiateArrayBuffer(binaryFile, imports);
            }
            __name(instantiateAsync, "instantiateAsync");
            function getWasmImports() {
              return {
                "env": wasmImports,
                "wasi_snapshot_preview1": wasmImports,
                "GOT.mem": new Proxy(wasmImports, GOTHandler),
                "GOT.func": new Proxy(wasmImports, GOTHandler)
              };
            }
            __name(getWasmImports, "getWasmImports");
            async function createWasm() {
              function receiveInstance(instance2, module2) {
                wasmExports = instance2.exports;
                wasmExports = relocateExports(wasmExports, 1024);
                var metadata2 = getDylinkMetadata(module2);
                if (metadata2.neededDynlibs) {
                  dynamicLibraries = metadata2.neededDynlibs.concat(dynamicLibraries);
                }
                mergeLibSymbols(wasmExports, "main");
                LDSO.init();
                loadDylibs();
                __RELOC_FUNCS__.push(wasmExports["__wasm_apply_data_relocs"]);
                assignWasmExports(wasmExports);
                return wasmExports;
              }
              __name(receiveInstance, "receiveInstance");
              function receiveInstantiationResult(result2) {
                return receiveInstance(result2["instance"], result2["module"]);
              }
              __name(receiveInstantiationResult, "receiveInstantiationResult");
              var info2 = getWasmImports();
              if (Module["instantiateWasm"]) {
                return new Promise((resolve, reject) => {
                  Module["instantiateWasm"](info2, (mod, inst) => {
                    resolve(receiveInstance(mod, inst));
                  });
                });
              }
              wasmBinaryFile ??= findWasmBinary();
              var result = await instantiateAsync(wasmBinary, wasmBinaryFile, info2);
              var exports2 = receiveInstantiationResult(result);
              return exports2;
            }
            __name(createWasm, "createWasm");
            class ExitStatus {
              static {
                __name(this, "ExitStatus");
              }
              name = "ExitStatus";
              constructor(status) {
                this.message = `Program terminated with exit(${status})`;
                this.status = status;
              }
            }
            var GOT = {};
            var currentModuleWeakSymbols = /* @__PURE__ */ new Set([]);
            var GOTHandler = {
              get(obj, symName) {
                var rtn = GOT[symName];
                if (!rtn) {
                  rtn = GOT[symName] = new WebAssembly.Global({
                    "value": "i32",
                    "mutable": true
                  });
                }
                if (!currentModuleWeakSymbols.has(symName)) {
                  rtn.required = true;
                }
                return rtn;
              }
            };
            var LE_ATOMICS_NATIVE_BYTE_ORDER = [];
            var LE_HEAP_LOAD_F32 = /* @__PURE__ */ __name((byteOffset) => HEAP_DATA_VIEW.getFloat32(byteOffset, true), "LE_HEAP_LOAD_F32");
            var LE_HEAP_LOAD_F64 = /* @__PURE__ */ __name((byteOffset) => HEAP_DATA_VIEW.getFloat64(byteOffset, true), "LE_HEAP_LOAD_F64");
            var LE_HEAP_LOAD_I16 = /* @__PURE__ */ __name((byteOffset) => HEAP_DATA_VIEW.getInt16(byteOffset, true), "LE_HEAP_LOAD_I16");
            var LE_HEAP_LOAD_I32 = /* @__PURE__ */ __name((byteOffset) => HEAP_DATA_VIEW.getInt32(byteOffset, true), "LE_HEAP_LOAD_I32");
            var LE_HEAP_LOAD_I64 = /* @__PURE__ */ __name((byteOffset) => HEAP_DATA_VIEW.getBigInt64(byteOffset, true), "LE_HEAP_LOAD_I64");
            var LE_HEAP_LOAD_U32 = /* @__PURE__ */ __name((byteOffset) => HEAP_DATA_VIEW.getUint32(byteOffset, true), "LE_HEAP_LOAD_U32");
            var LE_HEAP_STORE_F32 = /* @__PURE__ */ __name((byteOffset, value) => HEAP_DATA_VIEW.setFloat32(byteOffset, value, true), "LE_HEAP_STORE_F32");
            var LE_HEAP_STORE_F64 = /* @__PURE__ */ __name((byteOffset, value) => HEAP_DATA_VIEW.setFloat64(byteOffset, value, true), "LE_HEAP_STORE_F64");
            var LE_HEAP_STORE_I16 = /* @__PURE__ */ __name((byteOffset, value) => HEAP_DATA_VIEW.setInt16(byteOffset, value, true), "LE_HEAP_STORE_I16");
            var LE_HEAP_STORE_I32 = /* @__PURE__ */ __name((byteOffset, value) => HEAP_DATA_VIEW.setInt32(byteOffset, value, true), "LE_HEAP_STORE_I32");
            var LE_HEAP_STORE_I64 = /* @__PURE__ */ __name((byteOffset, value) => HEAP_DATA_VIEW.setBigInt64(byteOffset, value, true), "LE_HEAP_STORE_I64");
            var LE_HEAP_STORE_U32 = /* @__PURE__ */ __name((byteOffset, value) => HEAP_DATA_VIEW.setUint32(byteOffset, value, true), "LE_HEAP_STORE_U32");
            var callRuntimeCallbacks = /* @__PURE__ */ __name((callbacks) => {
              while (callbacks.length > 0) {
                callbacks.shift()(Module);
              }
            }, "callRuntimeCallbacks");
            var onPostRuns = [];
            var addOnPostRun = /* @__PURE__ */ __name((cb) => onPostRuns.push(cb), "addOnPostRun");
            var onPreRuns = [];
            var addOnPreRun = /* @__PURE__ */ __name((cb) => onPreRuns.push(cb), "addOnPreRun");
            var UTF8Decoder = typeof TextDecoder != "undefined" ? new TextDecoder() : void 0;
            var findStringEnd = /* @__PURE__ */ __name((heapOrArray, idx, maxBytesToRead, ignoreNul) => {
              var maxIdx = idx + maxBytesToRead;
              if (ignoreNul) return maxIdx;
              while (heapOrArray[idx] && !(idx >= maxIdx)) ++idx;
              return idx;
            }, "findStringEnd");
            var UTF8ArrayToString = /* @__PURE__ */ __name((heapOrArray, idx = 0, maxBytesToRead, ignoreNul) => {
              var endPtr = findStringEnd(heapOrArray, idx, maxBytesToRead, ignoreNul);
              if (endPtr - idx > 16 && heapOrArray.buffer && UTF8Decoder) {
                return UTF8Decoder.decode(heapOrArray.subarray(idx, endPtr));
              }
              var str = "";
              while (idx < endPtr) {
                var u0 = heapOrArray[idx++];
                if (!(u0 & 128)) {
                  str += String.fromCharCode(u0);
                  continue;
                }
                var u1 = heapOrArray[idx++] & 63;
                if ((u0 & 224) == 192) {
                  str += String.fromCharCode((u0 & 31) << 6 | u1);
                  continue;
                }
                var u2 = heapOrArray[idx++] & 63;
                if ((u0 & 240) == 224) {
                  u0 = (u0 & 15) << 12 | u1 << 6 | u2;
                } else {
                  u0 = (u0 & 7) << 18 | u1 << 12 | u2 << 6 | heapOrArray[idx++] & 63;
                }
                if (u0 < 65536) {
                  str += String.fromCharCode(u0);
                } else {
                  var ch = u0 - 65536;
                  str += String.fromCharCode(55296 | ch >> 10, 56320 | ch & 1023);
                }
              }
              return str;
            }, "UTF8ArrayToString");
            var getDylinkMetadata = /* @__PURE__ */ __name((binary2) => {
              var offset = 0;
              var end = 0;
              function getU8() {
                return binary2[offset++];
              }
              __name(getU8, "getU8");
              function getLEB() {
                var ret = 0;
                var mul = 1;
                while (1) {
                  var byte = binary2[offset++];
                  ret += (byte & 127) * mul;
                  mul *= 128;
                  if (!(byte & 128)) break;
                }
                return ret;
              }
              __name(getLEB, "getLEB");
              function getString() {
                var len = getLEB();
                offset += len;
                return UTF8ArrayToString(binary2, offset - len, len);
              }
              __name(getString, "getString");
              function getStringList() {
                var count2 = getLEB();
                var rtn = [];
                while (count2--) rtn.push(getString());
                return rtn;
              }
              __name(getStringList, "getStringList");
              function failIf(condition, message) {
                if (condition) throw new Error(message);
              }
              __name(failIf, "failIf");
              if (binary2 instanceof WebAssembly.Module) {
                var dylinkSection = WebAssembly.Module.customSections(binary2, "dylink.0");
                failIf(dylinkSection.length === 0, "need dylink section");
                binary2 = new Uint8Array(dylinkSection[0]);
                end = binary2.length;
              } else {
                var int32View = new Uint32Array(new Uint8Array(binary2.subarray(0, 24)).buffer);
                var magicNumberFound = int32View[0] == 1836278016 || int32View[0] == 6386541;
                failIf(!magicNumberFound, "need to see wasm magic number");
                failIf(binary2[8] !== 0, "need the dylink section to be first");
                offset = 9;
                var section_size = getLEB();
                end = offset + section_size;
                var name2 = getString();
                failIf(name2 !== "dylink.0");
              }
              var customSection = {
                neededDynlibs: [],
                tlsExports: /* @__PURE__ */ new Set(),
                weakImports: /* @__PURE__ */ new Set(),
                runtimePaths: []
              };
              var WASM_DYLINK_MEM_INFO = 1;
              var WASM_DYLINK_NEEDED = 2;
              var WASM_DYLINK_EXPORT_INFO = 3;
              var WASM_DYLINK_IMPORT_INFO = 4;
              var WASM_DYLINK_RUNTIME_PATH = 5;
              var WASM_SYMBOL_TLS = 256;
              var WASM_SYMBOL_BINDING_MASK = 3;
              var WASM_SYMBOL_BINDING_WEAK = 1;
              while (offset < end) {
                var subsectionType = getU8();
                var subsectionSize = getLEB();
                if (subsectionType === WASM_DYLINK_MEM_INFO) {
                  customSection.memorySize = getLEB();
                  customSection.memoryAlign = getLEB();
                  customSection.tableSize = getLEB();
                  customSection.tableAlign = getLEB();
                } else if (subsectionType === WASM_DYLINK_NEEDED) {
                  customSection.neededDynlibs = getStringList();
                } else if (subsectionType === WASM_DYLINK_EXPORT_INFO) {
                  var count = getLEB();
                  while (count--) {
                    var symname = getString();
                    var flags2 = getLEB();
                    if (flags2 & WASM_SYMBOL_TLS) {
                      customSection.tlsExports.add(symname);
                    }
                  }
                } else if (subsectionType === WASM_DYLINK_IMPORT_INFO) {
                  var count = getLEB();
                  while (count--) {
                    var modname = getString();
                    var symname = getString();
                    var flags2 = getLEB();
                    if ((flags2 & WASM_SYMBOL_BINDING_MASK) == WASM_SYMBOL_BINDING_WEAK) {
                      customSection.weakImports.add(symname);
                    }
                  }
                } else if (subsectionType === WASM_DYLINK_RUNTIME_PATH) {
                  customSection.runtimePaths = getStringList();
                } else {
                  offset += subsectionSize;
                }
              }
              return customSection;
            }, "getDylinkMetadata");
            function getValue(ptr, type = "i8") {
              if (type.endsWith("*")) type = "*";
              switch (type) {
                case "i1":
                  return HEAP8[ptr];
                case "i8":
                  return HEAP8[ptr];
                case "i16":
                  return LE_HEAP_LOAD_I16((ptr >> 1) * 2);
                case "i32":
                  return LE_HEAP_LOAD_I32((ptr >> 2) * 4);
                case "i64":
                  return LE_HEAP_LOAD_I64((ptr >> 3) * 8);
                case "float":
                  return LE_HEAP_LOAD_F32((ptr >> 2) * 4);
                case "double":
                  return LE_HEAP_LOAD_F64((ptr >> 3) * 8);
                case "*":
                  return LE_HEAP_LOAD_U32((ptr >> 2) * 4);
                default:
                  abort(`invalid type for getValue: ${type}`);
              }
            }
            __name(getValue, "getValue");
            var newDSO = /* @__PURE__ */ __name((name2, handle2, syms) => {
              var dso = {
                refcount: Infinity,
                name: name2,
                exports: syms,
                global: true
              };
              LDSO.loadedLibsByName[name2] = dso;
              if (handle2 != void 0) {
                LDSO.loadedLibsByHandle[handle2] = dso;
              }
              return dso;
            }, "newDSO");
            var LDSO = {
              loadedLibsByName: {},
              loadedLibsByHandle: {},
              init() {
                newDSO("__main__", 0, wasmImports);
              }
            };
            var ___heap_base = 82240;
            var alignMemory = /* @__PURE__ */ __name((size, alignment) => Math.ceil(size / alignment) * alignment, "alignMemory");
            var getMemory = /* @__PURE__ */ __name((size) => {
              if (runtimeInitialized) {
                return _calloc(size, 1);
              }
              var ret = ___heap_base;
              var end = ret + alignMemory(size, 16);
              ___heap_base = end;
              GOT["__heap_base"].value = end;
              return ret;
            }, "getMemory");
            var isInternalSym = /* @__PURE__ */ __name((symName) => ["__cpp_exception", "__c_longjmp", "__wasm_apply_data_relocs", "__dso_handle", "__tls_size", "__tls_align", "__set_stack_limits", "_emscripten_tls_init", "__wasm_init_tls", "__wasm_call_ctors", "__start_em_asm", "__stop_em_asm", "__start_em_js", "__stop_em_js"].includes(symName) || symName.startsWith("__em_js__"), "isInternalSym");
            var uleb128EncodeWithLen = /* @__PURE__ */ __name((arr) => {
              const n = arr.length;
              return [n % 128 | 128, n >> 7, ...arr];
            }, "uleb128EncodeWithLen");
            var wasmTypeCodes = {
              "i": 127,
              // i32
              "p": 127,
              // i32
              "j": 126,
              // i64
              "f": 125,
              // f32
              "d": 124,
              // f64
              "e": 111
            };
            var generateTypePack = /* @__PURE__ */ __name((types) => uleb128EncodeWithLen(Array.from(types, (type) => {
              var code = wasmTypeCodes[type];
              return code;
            })), "generateTypePack");
            var convertJsFunctionToWasm = /* @__PURE__ */ __name((func2, sig) => {
              var bytes = Uint8Array.of(
                0,
                97,
                115,
                109,
                // magic ("\0asm")
                1,
                0,
                0,
                0,
                // version: 1
                1,
                ...uleb128EncodeWithLen([
                  1,
                  // count: 1
                  96,
                  // param types
                  ...generateTypePack(sig.slice(1)),
                  // return types (for now only supporting [] if `void` and single [T] otherwise)
                  ...generateTypePack(sig[0] === "v" ? "" : sig[0])
                ]),
                // The rest of the module is static
                2,
                7,
                // import section
                // (import "e" "f" (func 0 (type 0)))
                1,
                1,
                101,
                1,
                102,
                0,
                0,
                7,
                5,
                // export section
                // (export "f" (func 0 (type 0)))
                1,
                1,
                102,
                0,
                0
              );
              var module2 = new WebAssembly.Module(bytes);
              var instance2 = new WebAssembly.Instance(module2, {
                "e": {
                  "f": func2
                }
              });
              var wrappedFunc = instance2.exports["f"];
              return wrappedFunc;
            }, "convertJsFunctionToWasm");
            var wasmTableMirror = [];
            var wasmTable = new WebAssembly.Table({
              "initial": 31,
              "element": "anyfunc"
            });
            var getWasmTableEntry = /* @__PURE__ */ __name((funcPtr) => {
              var func2 = wasmTableMirror[funcPtr];
              if (!func2) {
                wasmTableMirror[funcPtr] = func2 = wasmTable.get(funcPtr);
              }
              return func2;
            }, "getWasmTableEntry");
            var updateTableMap = /* @__PURE__ */ __name((offset, count) => {
              if (functionsInTableMap) {
                for (var i2 = offset; i2 < offset + count; i2++) {
                  var item = getWasmTableEntry(i2);
                  if (item) {
                    functionsInTableMap.set(item, i2);
                  }
                }
              }
            }, "updateTableMap");
            var functionsInTableMap;
            var getFunctionAddress = /* @__PURE__ */ __name((func2) => {
              if (!functionsInTableMap) {
                functionsInTableMap = /* @__PURE__ */ new WeakMap();
                updateTableMap(0, wasmTable.length);
              }
              return functionsInTableMap.get(func2) || 0;
            }, "getFunctionAddress");
            var freeTableIndexes = [];
            var getEmptyTableSlot = /* @__PURE__ */ __name(() => {
              if (freeTableIndexes.length) {
                return freeTableIndexes.pop();
              }
              return wasmTable["grow"](1);
            }, "getEmptyTableSlot");
            var setWasmTableEntry = /* @__PURE__ */ __name((idx, func2) => {
              wasmTable.set(idx, func2);
              wasmTableMirror[idx] = wasmTable.get(idx);
            }, "setWasmTableEntry");
            var addFunction = /* @__PURE__ */ __name((func2, sig) => {
              var rtn = getFunctionAddress(func2);
              if (rtn) {
                return rtn;
              }
              var ret = getEmptyTableSlot();
              try {
                setWasmTableEntry(ret, func2);
              } catch (err2) {
                if (!(err2 instanceof TypeError)) {
                  throw err2;
                }
                var wrapped = convertJsFunctionToWasm(func2, sig);
                setWasmTableEntry(ret, wrapped);
              }
              functionsInTableMap.set(func2, ret);
              return ret;
            }, "addFunction");
            var updateGOT = /* @__PURE__ */ __name((exports2, replace) => {
              for (var symName in exports2) {
                if (isInternalSym(symName)) {
                  continue;
                }
                var value = exports2[symName];
                GOT[symName] ||= new WebAssembly.Global({
                  "value": "i32",
                  "mutable": true
                });
                if (replace || GOT[symName].value == 0) {
                  if (typeof value == "function") {
                    GOT[symName].value = addFunction(value);
                  } else if (typeof value == "number") {
                    GOT[symName].value = value;
                  } else {
                    err(`unhandled export type for '${symName}': ${typeof value}`);
                  }
                }
              }
            }, "updateGOT");
            var relocateExports = /* @__PURE__ */ __name((exports2, memoryBase2, replace) => {
              var relocated = {};
              for (var e in exports2) {
                var value = exports2[e];
                if (typeof value == "object") {
                  value = value.value;
                }
                if (typeof value == "number") {
                  value += memoryBase2;
                }
                relocated[e] = value;
              }
              updateGOT(relocated, replace);
              return relocated;
            }, "relocateExports");
            var isSymbolDefined = /* @__PURE__ */ __name((symName) => {
              var existing = wasmImports[symName];
              if (!existing || existing.stub) {
                return false;
              }
              return true;
            }, "isSymbolDefined");
            var dynCall = /* @__PURE__ */ __name((sig, ptr, args2 = [], promising = false) => {
              var func2 = getWasmTableEntry(ptr);
              var rtn = func2(...args2);
              function convert(rtn2) {
                return rtn2;
              }
              __name(convert, "convert");
              return convert(rtn);
            }, "dynCall");
            var stackSave = /* @__PURE__ */ __name(() => _emscripten_stack_get_current(), "stackSave");
            var stackRestore = /* @__PURE__ */ __name((val) => __emscripten_stack_restore(val), "stackRestore");
            var createInvokeFunction = /* @__PURE__ */ __name((sig) => (ptr, ...args2) => {
              var sp = stackSave();
              try {
                return dynCall(sig, ptr, args2);
              } catch (e) {
                stackRestore(sp);
                if (e !== e + 0) throw e;
                _setThrew(1, 0);
                if (sig[0] == "j") return 0n;
              }
            }, "createInvokeFunction");
            var resolveGlobalSymbol = /* @__PURE__ */ __name((symName, direct = false) => {
              var sym;
              if (isSymbolDefined(symName)) {
                sym = wasmImports[symName];
              } else if (symName.startsWith("invoke_")) {
                sym = wasmImports[symName] = createInvokeFunction(symName.split("_")[1]);
              }
              return {
                sym,
                name: symName
              };
            }, "resolveGlobalSymbol");
            var onPostCtors = [];
            var addOnPostCtor = /* @__PURE__ */ __name((cb) => onPostCtors.push(cb), "addOnPostCtor");
            var UTF8ToString = /* @__PURE__ */ __name((ptr, maxBytesToRead, ignoreNul) => ptr ? UTF8ArrayToString(HEAPU8, ptr, maxBytesToRead, ignoreNul) : "", "UTF8ToString");
            var loadWebAssemblyModule = /* @__PURE__ */ __name((binary, flags, libName, localScope, handle) => {
              var metadata = getDylinkMetadata(binary);
              function loadModule() {
                var memAlign = Math.pow(2, metadata.memoryAlign);
                var memoryBase = metadata.memorySize ? alignMemory(getMemory(metadata.memorySize + memAlign), memAlign) : 0;
                var tableBase = metadata.tableSize ? wasmTable.length : 0;
                if (handle) {
                  HEAP8[handle + 8] = 1;
                  LE_HEAP_STORE_U32((handle + 12 >> 2) * 4, memoryBase);
                  LE_HEAP_STORE_I32((handle + 16 >> 2) * 4, metadata.memorySize);
                  LE_HEAP_STORE_U32((handle + 20 >> 2) * 4, tableBase);
                  LE_HEAP_STORE_I32((handle + 24 >> 2) * 4, metadata.tableSize);
                }
                if (metadata.tableSize) {
                  wasmTable.grow(metadata.tableSize);
                }
                var moduleExports;
                function resolveSymbol(sym) {
                  var resolved = resolveGlobalSymbol(sym).sym;
                  if (!resolved && localScope) {
                    resolved = localScope[sym];
                  }
                  if (!resolved) {
                    resolved = moduleExports[sym];
                  }
                  return resolved;
                }
                __name(resolveSymbol, "resolveSymbol");
                var proxyHandler = {
                  get(stubs, prop) {
                    switch (prop) {
                      case "__memory_base":
                        return memoryBase;
                      case "__table_base":
                        return tableBase;
                    }
                    if (prop in wasmImports && !wasmImports[prop].stub) {
                      var res = wasmImports[prop];
                      return res;
                    }
                    if (!(prop in stubs)) {
                      var resolved;
                      stubs[prop] = (...args2) => {
                        resolved ||= resolveSymbol(prop);
                        return resolved(...args2);
                      };
                    }
                    return stubs[prop];
                  }
                };
                var proxy = new Proxy({}, proxyHandler);
                currentModuleWeakSymbols = metadata.weakImports;
                var info = {
                  "GOT.mem": new Proxy({}, GOTHandler),
                  "GOT.func": new Proxy({}, GOTHandler),
                  "env": proxy,
                  "wasi_snapshot_preview1": proxy
                };
                function postInstantiation(module, instance) {
                  updateTableMap(tableBase, metadata.tableSize);
                  moduleExports = relocateExports(instance.exports, memoryBase);
                  if (!flags.allowUndefined) {
                    reportUndefinedSymbols();
                  }
                  function addEmAsm(addr, body) {
                    var args = [];
                    var arity = 0;
                    for (; arity < 16; arity++) {
                      if (body.indexOf("$" + arity) != -1) {
                        args.push("$" + arity);
                      } else {
                        break;
                      }
                    }
                    args = args.join(",");
                    var func = `(${args}) => { ${body} };`;
                    ASM_CONSTS[start] = eval(func);
                  }
                  __name(addEmAsm, "addEmAsm");
                  if ("__start_em_asm" in moduleExports) {
                    var start = moduleExports["__start_em_asm"];
                    var stop = moduleExports["__stop_em_asm"];
                    while (start < stop) {
                      var jsString = UTF8ToString(start);
                      addEmAsm(start, jsString);
                      start = HEAPU8.indexOf(0, start) + 1;
                    }
                  }
                  function addEmJs(name, cSig, body) {
                    var jsArgs = [];
                    cSig = cSig.slice(1, -1);
                    if (cSig != "void") {
                      cSig = cSig.split(",");
                      for (var i in cSig) {
                        var jsArg = cSig[i].split(" ").pop();
                        jsArgs.push(jsArg.replace("*", ""));
                      }
                    }
                    var func = `(${jsArgs}) => ${body};`;
                    moduleExports[name] = eval(func);
                  }
                  __name(addEmJs, "addEmJs");
                  for (var name in moduleExports) {
                    if (name.startsWith("__em_js__")) {
                      var start = moduleExports[name];
                      var jsString = UTF8ToString(start);
                      var parts = jsString.split("<::>");
                      addEmJs(name.replace("__em_js__", ""), parts[0], parts[1]);
                      delete moduleExports[name];
                    }
                  }
                  var applyRelocs = moduleExports["__wasm_apply_data_relocs"];
                  if (applyRelocs) {
                    if (runtimeInitialized) {
                      applyRelocs();
                    } else {
                      __RELOC_FUNCS__.push(applyRelocs);
                    }
                  }
                  var init = moduleExports["__wasm_call_ctors"];
                  if (init) {
                    if (runtimeInitialized) {
                      init();
                    } else {
                      addOnPostCtor(init);
                    }
                  }
                  return moduleExports;
                }
                __name(postInstantiation, "postInstantiation");
                if (flags.loadAsync) {
                  return (async () => {
                    var instance2;
                    if (binary instanceof WebAssembly.Module) {
                      instance2 = new WebAssembly.Instance(binary, info);
                    } else {
                      ({ module: binary, instance: instance2 } = await WebAssembly.instantiate(binary, info));
                    }
                    return postInstantiation(binary, instance2);
                  })();
                }
                var module = binary instanceof WebAssembly.Module ? binary : new WebAssembly.Module(binary);
                var instance = new WebAssembly.Instance(module, info);
                return postInstantiation(module, instance);
              }
              __name(loadModule, "loadModule");
              flags = {
                ...flags,
                rpath: {
                  parentLibPath: libName,
                  paths: metadata.runtimePaths
                }
              };
              if (flags.loadAsync) {
                return metadata.neededDynlibs.reduce((chain, dynNeeded) => chain.then(() => loadDynamicLibrary(dynNeeded, flags, localScope)), Promise.resolve()).then(loadModule);
              }
              metadata.neededDynlibs.forEach((needed) => loadDynamicLibrary(needed, flags, localScope));
              return loadModule();
            }, "loadWebAssemblyModule");
            var mergeLibSymbols = /* @__PURE__ */ __name((exports2, libName2) => {
              for (var [sym, exp] of Object.entries(exports2)) {
                const setImport = /* @__PURE__ */ __name((target) => {
                  if (!isSymbolDefined(target)) {
                    wasmImports[target] = exp;
                  }
                }, "setImport");
                setImport(sym);
                const main_alias = "__main_argc_argv";
                if (sym == "main") {
                  setImport(main_alias);
                }
                if (sym == main_alias) {
                  setImport("main");
                }
              }
            }, "mergeLibSymbols");
            var asyncLoad = /* @__PURE__ */ __name(async (url) => {
              var arrayBuffer = await readAsync(url);
              return new Uint8Array(arrayBuffer);
            }, "asyncLoad");
            function loadDynamicLibrary(libName2, flags2 = {
              global: true,
              nodelete: true
            }, localScope2, handle2) {
              var dso = LDSO.loadedLibsByName[libName2];
              if (dso) {
                if (!flags2.global) {
                  if (localScope2) {
                    Object.assign(localScope2, dso.exports);
                  }
                } else if (!dso.global) {
                  dso.global = true;
                  mergeLibSymbols(dso.exports, libName2);
                }
                if (flags2.nodelete && dso.refcount !== Infinity) {
                  dso.refcount = Infinity;
                }
                dso.refcount++;
                if (handle2) {
                  LDSO.loadedLibsByHandle[handle2] = dso;
                }
                return flags2.loadAsync ? Promise.resolve(true) : true;
              }
              dso = newDSO(libName2, handle2, "loading");
              dso.refcount = flags2.nodelete ? Infinity : 1;
              dso.global = flags2.global;
              function loadLibData() {
                if (handle2) {
                  var data = LE_HEAP_LOAD_U32((handle2 + 28 >> 2) * 4);
                  var dataSize = LE_HEAP_LOAD_U32((handle2 + 32 >> 2) * 4);
                  if (data && dataSize) {
                    var libData = HEAP8.slice(data, data + dataSize);
                    return flags2.loadAsync ? Promise.resolve(libData) : libData;
                  }
                }
                var libFile = locateFile(libName2);
                if (flags2.loadAsync) {
                  return asyncLoad(libFile);
                }
                if (!readBinary) {
                  throw new Error(`${libFile}: file not found, and synchronous loading of external files is not available`);
                }
                return readBinary(libFile);
              }
              __name(loadLibData, "loadLibData");
              function getExports() {
                if (flags2.loadAsync) {
                  return loadLibData().then((libData) => loadWebAssemblyModule(libData, flags2, libName2, localScope2, handle2));
                }
                return loadWebAssemblyModule(loadLibData(), flags2, libName2, localScope2, handle2);
              }
              __name(getExports, "getExports");
              function moduleLoaded(exports2) {
                if (dso.global) {
                  mergeLibSymbols(exports2, libName2);
                } else if (localScope2) {
                  Object.assign(localScope2, exports2);
                }
                dso.exports = exports2;
              }
              __name(moduleLoaded, "moduleLoaded");
              if (flags2.loadAsync) {
                return getExports().then((exports2) => {
                  moduleLoaded(exports2);
                  return true;
                });
              }
              moduleLoaded(getExports());
              return true;
            }
            __name(loadDynamicLibrary, "loadDynamicLibrary");
            var reportUndefinedSymbols = /* @__PURE__ */ __name(() => {
              for (var [symName, entry] of Object.entries(GOT)) {
                if (entry.value == 0) {
                  var value = resolveGlobalSymbol(symName, true).sym;
                  if (!value && !entry.required) {
                    continue;
                  }
                  if (typeof value == "function") {
                    entry.value = addFunction(value, value.sig);
                  } else if (typeof value == "number") {
                    entry.value = value;
                  } else {
                    throw new Error(`bad export type for '${symName}': ${typeof value}`);
                  }
                }
              }
            }, "reportUndefinedSymbols");
            var runDependencies = 0;
            var dependenciesFulfilled = null;
            var removeRunDependency = /* @__PURE__ */ __name((id) => {
              runDependencies--;
              Module["monitorRunDependencies"]?.(runDependencies);
              if (runDependencies == 0) {
                if (dependenciesFulfilled) {
                  var callback = dependenciesFulfilled;
                  dependenciesFulfilled = null;
                  callback();
                }
              }
            }, "removeRunDependency");
            var addRunDependency = /* @__PURE__ */ __name((id) => {
              runDependencies++;
              Module["monitorRunDependencies"]?.(runDependencies);
            }, "addRunDependency");
            var loadDylibs = /* @__PURE__ */ __name(async () => {
              if (!dynamicLibraries.length) {
                reportUndefinedSymbols();
                return;
              }
              addRunDependency("loadDylibs");
              for (var lib of dynamicLibraries) {
                await loadDynamicLibrary(lib, {
                  loadAsync: true,
                  global: true,
                  nodelete: true,
                  allowUndefined: true
                });
              }
              reportUndefinedSymbols();
              removeRunDependency("loadDylibs");
            }, "loadDylibs");
            var noExitRuntime = true;
            function setValue(ptr, value, type = "i8") {
              if (type.endsWith("*")) type = "*";
              switch (type) {
                case "i1":
                  HEAP8[ptr] = value;
                  break;
                case "i8":
                  HEAP8[ptr] = value;
                  break;
                case "i16":
                  LE_HEAP_STORE_I16((ptr >> 1) * 2, value);
                  break;
                case "i32":
                  LE_HEAP_STORE_I32((ptr >> 2) * 4, value);
                  break;
                case "i64":
                  LE_HEAP_STORE_I64((ptr >> 3) * 8, BigInt(value));
                  break;
                case "float":
                  LE_HEAP_STORE_F32((ptr >> 2) * 4, value);
                  break;
                case "double":
                  LE_HEAP_STORE_F64((ptr >> 3) * 8, value);
                  break;
                case "*":
                  LE_HEAP_STORE_U32((ptr >> 2) * 4, value);
                  break;
                default:
                  abort(`invalid type for setValue: ${type}`);
              }
            }
            __name(setValue, "setValue");
            var ___memory_base = new WebAssembly.Global({
              "value": "i32",
              "mutable": false
            }, 1024);
            var ___stack_high = 82240;
            var ___stack_low = 16704;
            var ___stack_pointer = new WebAssembly.Global({
              "value": "i32",
              "mutable": true
            }, 82240);
            var ___table_base = new WebAssembly.Global({
              "value": "i32",
              "mutable": false
            }, 1);
            var __abort_js = /* @__PURE__ */ __name(() => abort(""), "__abort_js");
            __abort_js.sig = "v";
            var getHeapMax = /* @__PURE__ */ __name(() => (
              // Stay one Wasm page short of 4GB: while e.g. Chrome is able to allocate
              // full 4GB Wasm memories, the size will wrap back to 0 bytes in Wasm side
              // for any code that deals with heap sizes, which would require special
              // casing all heap size related code to treat 0 specially.
              2147483648
            ), "getHeapMax");
            var growMemory = /* @__PURE__ */ __name((size) => {
              var oldHeapSize = wasmMemory.buffer.byteLength;
              var pages = (size - oldHeapSize + 65535) / 65536 | 0;
              try {
                wasmMemory.grow(pages);
                updateMemoryViews();
                return 1;
              } catch (e) {
              }
            }, "growMemory");
            var _emscripten_resize_heap = /* @__PURE__ */ __name((requestedSize) => {
              var oldSize = HEAPU8.length;
              requestedSize >>>= 0;
              var maxHeapSize = getHeapMax();
              if (requestedSize > maxHeapSize) {
                return false;
              }
              for (var cutDown = 1; cutDown <= 4; cutDown *= 2) {
                var overGrownHeapSize = oldSize * (1 + 0.2 / cutDown);
                overGrownHeapSize = Math.min(overGrownHeapSize, requestedSize + 100663296);
                var newSize = Math.min(maxHeapSize, alignMemory(Math.max(requestedSize, overGrownHeapSize), 65536));
                var replacement = growMemory(newSize);
                if (replacement) {
                  return true;
                }
              }
              return false;
            }, "_emscripten_resize_heap");
            _emscripten_resize_heap.sig = "ip";
            var _fd_close = /* @__PURE__ */ __name((fd) => 52, "_fd_close");
            _fd_close.sig = "ii";
            var INT53_MAX = 9007199254740992;
            var INT53_MIN = -9007199254740992;
            var bigintToI53Checked = /* @__PURE__ */ __name((num) => num < INT53_MIN || num > INT53_MAX ? NaN : Number(num), "bigintToI53Checked");
            function _fd_seek(fd, offset, whence, newOffset) {
              offset = bigintToI53Checked(offset);
              return 70;
            }
            __name(_fd_seek, "_fd_seek");
            _fd_seek.sig = "iijip";
            var printCharBuffers = [null, [], []];
            var printChar = /* @__PURE__ */ __name((stream, curr) => {
              var buffer = printCharBuffers[stream];
              if (curr === 0 || curr === 10) {
                (stream === 1 ? out : err)(UTF8ArrayToString(buffer));
                buffer.length = 0;
              } else {
                buffer.push(curr);
              }
            }, "printChar");
            var _fd_write = /* @__PURE__ */ __name((fd, iov, iovcnt, pnum) => {
              var num = 0;
              for (var i2 = 0; i2 < iovcnt; i2++) {
                var ptr = LE_HEAP_LOAD_U32((iov >> 2) * 4);
                var len = LE_HEAP_LOAD_U32((iov + 4 >> 2) * 4);
                iov += 8;
                for (var j = 0; j < len; j++) {
                  printChar(fd, HEAPU8[ptr + j]);
                }
                num += len;
              }
              LE_HEAP_STORE_U32((pnum >> 2) * 4, num);
              return 0;
            }, "_fd_write");
            _fd_write.sig = "iippp";
            function _tree_sitter_log_callback(isLexMessage, messageAddress) {
              if (Module.currentLogCallback) {
                const message = UTF8ToString(messageAddress);
                Module.currentLogCallback(message, isLexMessage !== 0);
              }
            }
            __name(_tree_sitter_log_callback, "_tree_sitter_log_callback");
            function _tree_sitter_parse_callback(inputBufferAddress, index, row, column, lengthAddress) {
              const INPUT_BUFFER_SIZE = 10 * 1024;
              const string = Module.currentParseCallback(index, {
                row,
                column
              });
              if (typeof string === "string") {
                setValue(lengthAddress, string.length, "i32");
                stringToUTF16(string, inputBufferAddress, INPUT_BUFFER_SIZE);
              } else {
                setValue(lengthAddress, 0, "i32");
              }
            }
            __name(_tree_sitter_parse_callback, "_tree_sitter_parse_callback");
            function _tree_sitter_progress_callback(currentOffset, hasError) {
              if (Module.currentProgressCallback) {
                return Module.currentProgressCallback({
                  currentOffset,
                  hasError
                });
              }
              return false;
            }
            __name(_tree_sitter_progress_callback, "_tree_sitter_progress_callback");
            function _tree_sitter_query_progress_callback(currentOffset) {
              if (Module.currentQueryProgressCallback) {
                return Module.currentQueryProgressCallback({
                  currentOffset
                });
              }
              return false;
            }
            __name(_tree_sitter_query_progress_callback, "_tree_sitter_query_progress_callback");
            var runtimeKeepaliveCounter = 0;
            var keepRuntimeAlive = /* @__PURE__ */ __name(() => noExitRuntime || runtimeKeepaliveCounter > 0, "keepRuntimeAlive");
            var _proc_exit = /* @__PURE__ */ __name((code) => {
              EXITSTATUS = code;
              if (!keepRuntimeAlive()) {
                Module["onExit"]?.(code);
                ABORT = true;
              }
              quit_(code, new ExitStatus(code));
            }, "_proc_exit");
            _proc_exit.sig = "vi";
            var exitJS = /* @__PURE__ */ __name((status, implicit) => {
              EXITSTATUS = status;
              _proc_exit(status);
            }, "exitJS");
            var handleException = /* @__PURE__ */ __name((e) => {
              if (e instanceof ExitStatus || e == "unwind") {
                return EXITSTATUS;
              }
              quit_(1, e);
            }, "handleException");
            var lengthBytesUTF8 = /* @__PURE__ */ __name((str) => {
              var len = 0;
              for (var i2 = 0; i2 < str.length; ++i2) {
                var c = str.charCodeAt(i2);
                if (c <= 127) {
                  len++;
                } else if (c <= 2047) {
                  len += 2;
                } else if (c >= 55296 && c <= 57343) {
                  len += 4;
                  ++i2;
                } else {
                  len += 3;
                }
              }
              return len;
            }, "lengthBytesUTF8");
            var stringToUTF8Array = /* @__PURE__ */ __name((str, heap, outIdx, maxBytesToWrite) => {
              if (!(maxBytesToWrite > 0)) return 0;
              var startIdx = outIdx;
              var endIdx = outIdx + maxBytesToWrite - 1;
              for (var i2 = 0; i2 < str.length; ++i2) {
                var u = str.codePointAt(i2);
                if (u <= 127) {
                  if (outIdx >= endIdx) break;
                  heap[outIdx++] = u;
                } else if (u <= 2047) {
                  if (outIdx + 1 >= endIdx) break;
                  heap[outIdx++] = 192 | u >> 6;
                  heap[outIdx++] = 128 | u & 63;
                } else if (u <= 65535) {
                  if (outIdx + 2 >= endIdx) break;
                  heap[outIdx++] = 224 | u >> 12;
                  heap[outIdx++] = 128 | u >> 6 & 63;
                  heap[outIdx++] = 128 | u & 63;
                } else {
                  if (outIdx + 3 >= endIdx) break;
                  heap[outIdx++] = 240 | u >> 18;
                  heap[outIdx++] = 128 | u >> 12 & 63;
                  heap[outIdx++] = 128 | u >> 6 & 63;
                  heap[outIdx++] = 128 | u & 63;
                  i2++;
                }
              }
              heap[outIdx] = 0;
              return outIdx - startIdx;
            }, "stringToUTF8Array");
            var stringToUTF8 = /* @__PURE__ */ __name((str, outPtr, maxBytesToWrite) => stringToUTF8Array(str, HEAPU8, outPtr, maxBytesToWrite), "stringToUTF8");
            var stackAlloc = /* @__PURE__ */ __name((sz) => __emscripten_stack_alloc(sz), "stackAlloc");
            var stringToUTF8OnStack = /* @__PURE__ */ __name((str) => {
              var size = lengthBytesUTF8(str) + 1;
              var ret = stackAlloc(size);
              stringToUTF8(str, ret, size);
              return ret;
            }, "stringToUTF8OnStack");
            var AsciiToString = /* @__PURE__ */ __name((ptr) => {
              var str = "";
              while (1) {
                var ch = HEAPU8[ptr++];
                if (!ch) return str;
                str += String.fromCharCode(ch);
              }
            }, "AsciiToString");
            var stringToUTF16 = /* @__PURE__ */ __name((str, outPtr, maxBytesToWrite) => {
              maxBytesToWrite ??= 2147483647;
              if (maxBytesToWrite < 2) return 0;
              maxBytesToWrite -= 2;
              var startPtr = outPtr;
              var numCharsToWrite = maxBytesToWrite < str.length * 2 ? maxBytesToWrite / 2 : str.length;
              for (var i2 = 0; i2 < numCharsToWrite; ++i2) {
                var codeUnit = str.charCodeAt(i2);
                LE_HEAP_STORE_I16((outPtr >> 1) * 2, codeUnit);
                outPtr += 2;
              }
              LE_HEAP_STORE_I16((outPtr >> 1) * 2, 0);
              return outPtr - startPtr;
            }, "stringToUTF16");
            LE_ATOMICS_NATIVE_BYTE_ORDER = new Int8Array(new Int16Array([1]).buffer)[0] === 1 ? [
              /* little endian */
              ((x) => x),
              ((x) => x),
              void 0,
              ((x) => x)
            ] : [
              /* big endian */
              ((x) => x),
              ((x) => ((x & 65280) << 8 | (x & 255) << 24) >> 16),
              void 0,
              ((x) => x >> 24 & 255 | x >> 8 & 65280 | (x & 65280) << 8 | (x & 255) << 24)
            ];
            function LE_HEAP_UPDATE() {
              HEAPU16.unsigned = ((x) => x & 65535);
              HEAPU32.unsigned = ((x) => x >>> 0);
            }
            __name(LE_HEAP_UPDATE, "LE_HEAP_UPDATE");
            {
              initMemory();
              if (Module["noExitRuntime"]) noExitRuntime = Module["noExitRuntime"];
              if (Module["print"]) out = Module["print"];
              if (Module["printErr"]) err = Module["printErr"];
              if (Module["dynamicLibraries"]) dynamicLibraries = Module["dynamicLibraries"];
              if (Module["wasmBinary"]) wasmBinary = Module["wasmBinary"];
              if (Module["arguments"]) arguments_ = Module["arguments"];
              if (Module["thisProgram"]) thisProgram = Module["thisProgram"];
              if (Module["preInit"]) {
                if (typeof Module["preInit"] == "function") Module["preInit"] = [Module["preInit"]];
                while (Module["preInit"].length > 0) {
                  Module["preInit"].shift()();
                }
              }
            }
            Module["setValue"] = setValue;
            Module["getValue"] = getValue;
            Module["UTF8ToString"] = UTF8ToString;
            Module["stringToUTF8"] = stringToUTF8;
            Module["lengthBytesUTF8"] = lengthBytesUTF8;
            Module["AsciiToString"] = AsciiToString;
            Module["stringToUTF16"] = stringToUTF16;
            Module["loadWebAssemblyModule"] = loadWebAssemblyModule;
            Module["LE_HEAP_STORE_I64"] = LE_HEAP_STORE_I64;
            var ASM_CONSTS = {};
            var _malloc, _calloc, _realloc, _free, _ts_range_edit, _memcmp, _ts_language_symbol_count, _ts_language_state_count, _ts_language_abi_version, _ts_language_name, _ts_language_field_count, _ts_language_next_state, _ts_language_symbol_name, _ts_language_symbol_for_name, _strncmp, _ts_language_symbol_type, _ts_language_field_name_for_id, _ts_lookahead_iterator_new, _ts_lookahead_iterator_delete, _ts_lookahead_iterator_reset_state, _ts_lookahead_iterator_reset, _ts_lookahead_iterator_next, _ts_lookahead_iterator_current_symbol, _ts_point_edit, _ts_parser_delete, _ts_parser_reset, _ts_parser_set_language, _ts_parser_set_included_ranges, _ts_query_new, _ts_query_delete, _iswspace, _iswalnum, _ts_query_copy, _ts_query_pattern_count, _ts_query_capture_count, _ts_query_string_count, _ts_query_capture_name_for_id, _ts_query_capture_quantifier_for_id, _ts_query_string_value_for_id, _ts_query_predicates_for_pattern, _ts_query_start_byte_for_pattern, _ts_query_end_byte_for_pattern, _ts_query_is_pattern_rooted, _ts_query_is_pattern_non_local, _ts_query_is_pattern_guaranteed_at_step, _ts_query_disable_capture, _ts_query_disable_pattern, _ts_tree_copy, _ts_tree_delete, _ts_init, _ts_parser_new_wasm, _ts_parser_enable_logger_wasm, _ts_parser_parse_wasm, _ts_parser_included_ranges_wasm, _ts_language_type_is_named_wasm, _ts_language_type_is_visible_wasm, _ts_language_metadata_wasm, _ts_language_supertypes_wasm, _ts_language_subtypes_wasm, _ts_tree_root_node_wasm, _ts_tree_root_node_with_offset_wasm, _ts_tree_edit_wasm, _ts_tree_included_ranges_wasm, _ts_tree_get_changed_ranges_wasm, _ts_tree_cursor_new_wasm, _ts_tree_cursor_copy_wasm, _ts_tree_cursor_delete_wasm, _ts_tree_cursor_reset_wasm, _ts_tree_cursor_reset_to_wasm, _ts_tree_cursor_goto_first_child_wasm, _ts_tree_cursor_goto_last_child_wasm, _ts_tree_cursor_goto_first_child_for_index_wasm, _ts_tree_cursor_goto_first_child_for_position_wasm, _ts_tree_cursor_goto_next_sibling_wasm, _ts_tree_cursor_goto_previous_sibling_wasm, _ts_tree_cursor_goto_descendant_wasm, _ts_tree_cursor_goto_parent_wasm, _ts_tree_cursor_current_node_type_id_wasm, _ts_tree_cursor_current_node_state_id_wasm, _ts_tree_cursor_current_node_is_named_wasm, _ts_tree_cursor_current_node_is_missing_wasm, _ts_tree_cursor_current_node_id_wasm, _ts_tree_cursor_start_position_wasm, _ts_tree_cursor_end_position_wasm, _ts_tree_cursor_start_index_wasm, _ts_tree_cursor_end_index_wasm, _ts_tree_cursor_current_field_id_wasm, _ts_tree_cursor_current_depth_wasm, _ts_tree_cursor_current_descendant_index_wasm, _ts_tree_cursor_current_node_wasm, _ts_node_symbol_wasm, _ts_node_field_name_for_child_wasm, _ts_node_field_name_for_named_child_wasm, _ts_node_children_by_field_id_wasm, _ts_node_first_child_for_byte_wasm, _ts_node_first_named_child_for_byte_wasm, _ts_node_grammar_symbol_wasm, _ts_node_child_count_wasm, _ts_node_named_child_count_wasm, _ts_node_child_wasm, _ts_node_named_child_wasm, _ts_node_child_by_field_id_wasm, _ts_node_next_sibling_wasm, _ts_node_prev_sibling_wasm, _ts_node_next_named_sibling_wasm, _ts_node_prev_named_sibling_wasm, _ts_node_descendant_count_wasm, _ts_node_parent_wasm, _ts_node_child_with_descendant_wasm, _ts_node_descendant_for_index_wasm, _ts_node_named_descendant_for_index_wasm, _ts_node_descendant_for_position_wasm, _ts_node_named_descendant_for_position_wasm, _ts_node_start_point_wasm, _ts_node_end_point_wasm, _ts_node_start_index_wasm, _ts_node_end_index_wasm, _ts_node_to_string_wasm, _ts_node_children_wasm, _ts_node_named_children_wasm, _ts_node_descendants_of_type_wasm, _ts_node_is_named_wasm, _ts_node_has_changes_wasm, _ts_node_has_error_wasm, _ts_node_is_error_wasm, _ts_node_is_missing_wasm, _ts_node_is_extra_wasm, _ts_node_parse_state_wasm, _ts_node_next_parse_state_wasm, _ts_query_matches_wasm, _ts_query_captures_wasm, _memset, _memcpy, _memmove, _iswalpha, _iswblank, _iswdigit, _iswlower, _iswpunct, _iswupper, _iswxdigit, _memchr, _strlen, _strcmp, _strncat, _strncpy, _towlower, _towupper, _setThrew, __emscripten_stack_restore, __emscripten_stack_alloc, _emscripten_stack_get_current, ___wasm_apply_data_relocs;
            function assignWasmExports(wasmExports2) {
              Module["_malloc"] = _malloc = wasmExports2["malloc"];
              Module["_calloc"] = _calloc = wasmExports2["calloc"];
              Module["_realloc"] = _realloc = wasmExports2["realloc"];
              Module["_free"] = _free = wasmExports2["free"];
              Module["_ts_range_edit"] = _ts_range_edit = wasmExports2["ts_range_edit"];
              Module["_memcmp"] = _memcmp = wasmExports2["memcmp"];
              Module["_ts_language_symbol_count"] = _ts_language_symbol_count = wasmExports2["ts_language_symbol_count"];
              Module["_ts_language_state_count"] = _ts_language_state_count = wasmExports2["ts_language_state_count"];
              Module["_ts_language_abi_version"] = _ts_language_abi_version = wasmExports2["ts_language_abi_version"];
              Module["_ts_language_name"] = _ts_language_name = wasmExports2["ts_language_name"];
              Module["_ts_language_field_count"] = _ts_language_field_count = wasmExports2["ts_language_field_count"];
              Module["_ts_language_next_state"] = _ts_language_next_state = wasmExports2["ts_language_next_state"];
              Module["_ts_language_symbol_name"] = _ts_language_symbol_name = wasmExports2["ts_language_symbol_name"];
              Module["_ts_language_symbol_for_name"] = _ts_language_symbol_for_name = wasmExports2["ts_language_symbol_for_name"];
              Module["_strncmp"] = _strncmp = wasmExports2["strncmp"];
              Module["_ts_language_symbol_type"] = _ts_language_symbol_type = wasmExports2["ts_language_symbol_type"];
              Module["_ts_language_field_name_for_id"] = _ts_language_field_name_for_id = wasmExports2["ts_language_field_name_for_id"];
              Module["_ts_lookahead_iterator_new"] = _ts_lookahead_iterator_new = wasmExports2["ts_lookahead_iterator_new"];
              Module["_ts_lookahead_iterator_delete"] = _ts_lookahead_iterator_delete = wasmExports2["ts_lookahead_iterator_delete"];
              Module["_ts_lookahead_iterator_reset_state"] = _ts_lookahead_iterator_reset_state = wasmExports2["ts_lookahead_iterator_reset_state"];
              Module["_ts_lookahead_iterator_reset"] = _ts_lookahead_iterator_reset = wasmExports2["ts_lookahead_iterator_reset"];
              Module["_ts_lookahead_iterator_next"] = _ts_lookahead_iterator_next = wasmExports2["ts_lookahead_iterator_next"];
              Module["_ts_lookahead_iterator_current_symbol"] = _ts_lookahead_iterator_current_symbol = wasmExports2["ts_lookahead_iterator_current_symbol"];
              Module["_ts_point_edit"] = _ts_point_edit = wasmExports2["ts_point_edit"];
              Module["_ts_parser_delete"] = _ts_parser_delete = wasmExports2["ts_parser_delete"];
              Module["_ts_parser_reset"] = _ts_parser_reset = wasmExports2["ts_parser_reset"];
              Module["_ts_parser_set_language"] = _ts_parser_set_language = wasmExports2["ts_parser_set_language"];
              Module["_ts_parser_set_included_ranges"] = _ts_parser_set_included_ranges = wasmExports2["ts_parser_set_included_ranges"];
              Module["_ts_query_new"] = _ts_query_new = wasmExports2["ts_query_new"];
              Module["_ts_query_delete"] = _ts_query_delete = wasmExports2["ts_query_delete"];
              Module["_iswspace"] = _iswspace = wasmExports2["iswspace"];
              Module["_iswalnum"] = _iswalnum = wasmExports2["iswalnum"];
              Module["_ts_query_copy"] = _ts_query_copy = wasmExports2["ts_query_copy"];
              Module["_ts_query_pattern_count"] = _ts_query_pattern_count = wasmExports2["ts_query_pattern_count"];
              Module["_ts_query_capture_count"] = _ts_query_capture_count = wasmExports2["ts_query_capture_count"];
              Module["_ts_query_string_count"] = _ts_query_string_count = wasmExports2["ts_query_string_count"];
              Module["_ts_query_capture_name_for_id"] = _ts_query_capture_name_for_id = wasmExports2["ts_query_capture_name_for_id"];
              Module["_ts_query_capture_quantifier_for_id"] = _ts_query_capture_quantifier_for_id = wasmExports2["ts_query_capture_quantifier_for_id"];
              Module["_ts_query_string_value_for_id"] = _ts_query_string_value_for_id = wasmExports2["ts_query_string_value_for_id"];
              Module["_ts_query_predicates_for_pattern"] = _ts_query_predicates_for_pattern = wasmExports2["ts_query_predicates_for_pattern"];
              Module["_ts_query_start_byte_for_pattern"] = _ts_query_start_byte_for_pattern = wasmExports2["ts_query_start_byte_for_pattern"];
              Module["_ts_query_end_byte_for_pattern"] = _ts_query_end_byte_for_pattern = wasmExports2["ts_query_end_byte_for_pattern"];
              Module["_ts_query_is_pattern_rooted"] = _ts_query_is_pattern_rooted = wasmExports2["ts_query_is_pattern_rooted"];
              Module["_ts_query_is_pattern_non_local"] = _ts_query_is_pattern_non_local = wasmExports2["ts_query_is_pattern_non_local"];
              Module["_ts_query_is_pattern_guaranteed_at_step"] = _ts_query_is_pattern_guaranteed_at_step = wasmExports2["ts_query_is_pattern_guaranteed_at_step"];
              Module["_ts_query_disable_capture"] = _ts_query_disable_capture = wasmExports2["ts_query_disable_capture"];
              Module["_ts_query_disable_pattern"] = _ts_query_disable_pattern = wasmExports2["ts_query_disable_pattern"];
              Module["_ts_tree_copy"] = _ts_tree_copy = wasmExports2["ts_tree_copy"];
              Module["_ts_tree_delete"] = _ts_tree_delete = wasmExports2["ts_tree_delete"];
              Module["_ts_init"] = _ts_init = wasmExports2["ts_init"];
              Module["_ts_parser_new_wasm"] = _ts_parser_new_wasm = wasmExports2["ts_parser_new_wasm"];
              Module["_ts_parser_enable_logger_wasm"] = _ts_parser_enable_logger_wasm = wasmExports2["ts_parser_enable_logger_wasm"];
              Module["_ts_parser_parse_wasm"] = _ts_parser_parse_wasm = wasmExports2["ts_parser_parse_wasm"];
              Module["_ts_parser_included_ranges_wasm"] = _ts_parser_included_ranges_wasm = wasmExports2["ts_parser_included_ranges_wasm"];
              Module["_ts_language_type_is_named_wasm"] = _ts_language_type_is_named_wasm = wasmExports2["ts_language_type_is_named_wasm"];
              Module["_ts_language_type_is_visible_wasm"] = _ts_language_type_is_visible_wasm = wasmExports2["ts_language_type_is_visible_wasm"];
              Module["_ts_language_metadata_wasm"] = _ts_language_metadata_wasm = wasmExports2["ts_language_metadata_wasm"];
              Module["_ts_language_supertypes_wasm"] = _ts_language_supertypes_wasm = wasmExports2["ts_language_supertypes_wasm"];
              Module["_ts_language_subtypes_wasm"] = _ts_language_subtypes_wasm = wasmExports2["ts_language_subtypes_wasm"];
              Module["_ts_tree_root_node_wasm"] = _ts_tree_root_node_wasm = wasmExports2["ts_tree_root_node_wasm"];
              Module["_ts_tree_root_node_with_offset_wasm"] = _ts_tree_root_node_with_offset_wasm = wasmExports2["ts_tree_root_node_with_offset_wasm"];
              Module["_ts_tree_edit_wasm"] = _ts_tree_edit_wasm = wasmExports2["ts_tree_edit_wasm"];
              Module["_ts_tree_included_ranges_wasm"] = _ts_tree_included_ranges_wasm = wasmExports2["ts_tree_included_ranges_wasm"];
              Module["_ts_tree_get_changed_ranges_wasm"] = _ts_tree_get_changed_ranges_wasm = wasmExports2["ts_tree_get_changed_ranges_wasm"];
              Module["_ts_tree_cursor_new_wasm"] = _ts_tree_cursor_new_wasm = wasmExports2["ts_tree_cursor_new_wasm"];
              Module["_ts_tree_cursor_copy_wasm"] = _ts_tree_cursor_copy_wasm = wasmExports2["ts_tree_cursor_copy_wasm"];
              Module["_ts_tree_cursor_delete_wasm"] = _ts_tree_cursor_delete_wasm = wasmExports2["ts_tree_cursor_delete_wasm"];
              Module["_ts_tree_cursor_reset_wasm"] = _ts_tree_cursor_reset_wasm = wasmExports2["ts_tree_cursor_reset_wasm"];
              Module["_ts_tree_cursor_reset_to_wasm"] = _ts_tree_cursor_reset_to_wasm = wasmExports2["ts_tree_cursor_reset_to_wasm"];
              Module["_ts_tree_cursor_goto_first_child_wasm"] = _ts_tree_cursor_goto_first_child_wasm = wasmExports2["ts_tree_cursor_goto_first_child_wasm"];
              Module["_ts_tree_cursor_goto_last_child_wasm"] = _ts_tree_cursor_goto_last_child_wasm = wasmExports2["ts_tree_cursor_goto_last_child_wasm"];
              Module["_ts_tree_cursor_goto_first_child_for_index_wasm"] = _ts_tree_cursor_goto_first_child_for_index_wasm = wasmExports2["ts_tree_cursor_goto_first_child_for_index_wasm"];
              Module["_ts_tree_cursor_goto_first_child_for_position_wasm"] = _ts_tree_cursor_goto_first_child_for_position_wasm = wasmExports2["ts_tree_cursor_goto_first_child_for_position_wasm"];
              Module["_ts_tree_cursor_goto_next_sibling_wasm"] = _ts_tree_cursor_goto_next_sibling_wasm = wasmExports2["ts_tree_cursor_goto_next_sibling_wasm"];
              Module["_ts_tree_cursor_goto_previous_sibling_wasm"] = _ts_tree_cursor_goto_previous_sibling_wasm = wasmExports2["ts_tree_cursor_goto_previous_sibling_wasm"];
              Module["_ts_tree_cursor_goto_descendant_wasm"] = _ts_tree_cursor_goto_descendant_wasm = wasmExports2["ts_tree_cursor_goto_descendant_wasm"];
              Module["_ts_tree_cursor_goto_parent_wasm"] = _ts_tree_cursor_goto_parent_wasm = wasmExports2["ts_tree_cursor_goto_parent_wasm"];
              Module["_ts_tree_cursor_current_node_type_id_wasm"] = _ts_tree_cursor_current_node_type_id_wasm = wasmExports2["ts_tree_cursor_current_node_type_id_wasm"];
              Module["_ts_tree_cursor_current_node_state_id_wasm"] = _ts_tree_cursor_current_node_state_id_wasm = wasmExports2["ts_tree_cursor_current_node_state_id_wasm"];
              Module["_ts_tree_cursor_current_node_is_named_wasm"] = _ts_tree_cursor_current_node_is_named_wasm = wasmExports2["ts_tree_cursor_current_node_is_named_wasm"];
              Module["_ts_tree_cursor_current_node_is_missing_wasm"] = _ts_tree_cursor_current_node_is_missing_wasm = wasmExports2["ts_tree_cursor_current_node_is_missing_wasm"];
              Module["_ts_tree_cursor_current_node_id_wasm"] = _ts_tree_cursor_current_node_id_wasm = wasmExports2["ts_tree_cursor_current_node_id_wasm"];
              Module["_ts_tree_cursor_start_position_wasm"] = _ts_tree_cursor_start_position_wasm = wasmExports2["ts_tree_cursor_start_position_wasm"];
              Module["_ts_tree_cursor_end_position_wasm"] = _ts_tree_cursor_end_position_wasm = wasmExports2["ts_tree_cursor_end_position_wasm"];
              Module["_ts_tree_cursor_start_index_wasm"] = _ts_tree_cursor_start_index_wasm = wasmExports2["ts_tree_cursor_start_index_wasm"];
              Module["_ts_tree_cursor_end_index_wasm"] = _ts_tree_cursor_end_index_wasm = wasmExports2["ts_tree_cursor_end_index_wasm"];
              Module["_ts_tree_cursor_current_field_id_wasm"] = _ts_tree_cursor_current_field_id_wasm = wasmExports2["ts_tree_cursor_current_field_id_wasm"];
              Module["_ts_tree_cursor_current_depth_wasm"] = _ts_tree_cursor_current_depth_wasm = wasmExports2["ts_tree_cursor_current_depth_wasm"];
              Module["_ts_tree_cursor_current_descendant_index_wasm"] = _ts_tree_cursor_current_descendant_index_wasm = wasmExports2["ts_tree_cursor_current_descendant_index_wasm"];
              Module["_ts_tree_cursor_current_node_wasm"] = _ts_tree_cursor_current_node_wasm = wasmExports2["ts_tree_cursor_current_node_wasm"];
              Module["_ts_node_symbol_wasm"] = _ts_node_symbol_wasm = wasmExports2["ts_node_symbol_wasm"];
              Module["_ts_node_field_name_for_child_wasm"] = _ts_node_field_name_for_child_wasm = wasmExports2["ts_node_field_name_for_child_wasm"];
              Module["_ts_node_field_name_for_named_child_wasm"] = _ts_node_field_name_for_named_child_wasm = wasmExports2["ts_node_field_name_for_named_child_wasm"];
              Module["_ts_node_children_by_field_id_wasm"] = _ts_node_children_by_field_id_wasm = wasmExports2["ts_node_children_by_field_id_wasm"];
              Module["_ts_node_first_child_for_byte_wasm"] = _ts_node_first_child_for_byte_wasm = wasmExports2["ts_node_first_child_for_byte_wasm"];
              Module["_ts_node_first_named_child_for_byte_wasm"] = _ts_node_first_named_child_for_byte_wasm = wasmExports2["ts_node_first_named_child_for_byte_wasm"];
              Module["_ts_node_grammar_symbol_wasm"] = _ts_node_grammar_symbol_wasm = wasmExports2["ts_node_grammar_symbol_wasm"];
              Module["_ts_node_child_count_wasm"] = _ts_node_child_count_wasm = wasmExports2["ts_node_child_count_wasm"];
              Module["_ts_node_named_child_count_wasm"] = _ts_node_named_child_count_wasm = wasmExports2["ts_node_named_child_count_wasm"];
              Module["_ts_node_child_wasm"] = _ts_node_child_wasm = wasmExports2["ts_node_child_wasm"];
              Module["_ts_node_named_child_wasm"] = _ts_node_named_child_wasm = wasmExports2["ts_node_named_child_wasm"];
              Module["_ts_node_child_by_field_id_wasm"] = _ts_node_child_by_field_id_wasm = wasmExports2["ts_node_child_by_field_id_wasm"];
              Module["_ts_node_next_sibling_wasm"] = _ts_node_next_sibling_wasm = wasmExports2["ts_node_next_sibling_wasm"];
              Module["_ts_node_prev_sibling_wasm"] = _ts_node_prev_sibling_wasm = wasmExports2["ts_node_prev_sibling_wasm"];
              Module["_ts_node_next_named_sibling_wasm"] = _ts_node_next_named_sibling_wasm = wasmExports2["ts_node_next_named_sibling_wasm"];
              Module["_ts_node_prev_named_sibling_wasm"] = _ts_node_prev_named_sibling_wasm = wasmExports2["ts_node_prev_named_sibling_wasm"];
              Module["_ts_node_descendant_count_wasm"] = _ts_node_descendant_count_wasm = wasmExports2["ts_node_descendant_count_wasm"];
              Module["_ts_node_parent_wasm"] = _ts_node_parent_wasm = wasmExports2["ts_node_parent_wasm"];
              Module["_ts_node_child_with_descendant_wasm"] = _ts_node_child_with_descendant_wasm = wasmExports2["ts_node_child_with_descendant_wasm"];
              Module["_ts_node_descendant_for_index_wasm"] = _ts_node_descendant_for_index_wasm = wasmExports2["ts_node_descendant_for_index_wasm"];
              Module["_ts_node_named_descendant_for_index_wasm"] = _ts_node_named_descendant_for_index_wasm = wasmExports2["ts_node_named_descendant_for_index_wasm"];
              Module["_ts_node_descendant_for_position_wasm"] = _ts_node_descendant_for_position_wasm = wasmExports2["ts_node_descendant_for_position_wasm"];
              Module["_ts_node_named_descendant_for_position_wasm"] = _ts_node_named_descendant_for_position_wasm = wasmExports2["ts_node_named_descendant_for_position_wasm"];
              Module["_ts_node_start_point_wasm"] = _ts_node_start_point_wasm = wasmExports2["ts_node_start_point_wasm"];
              Module["_ts_node_end_point_wasm"] = _ts_node_end_point_wasm = wasmExports2["ts_node_end_point_wasm"];
              Module["_ts_node_start_index_wasm"] = _ts_node_start_index_wasm = wasmExports2["ts_node_start_index_wasm"];
              Module["_ts_node_end_index_wasm"] = _ts_node_end_index_wasm = wasmExports2["ts_node_end_index_wasm"];
              Module["_ts_node_to_string_wasm"] = _ts_node_to_string_wasm = wasmExports2["ts_node_to_string_wasm"];
              Module["_ts_node_children_wasm"] = _ts_node_children_wasm = wasmExports2["ts_node_children_wasm"];
              Module["_ts_node_named_children_wasm"] = _ts_node_named_children_wasm = wasmExports2["ts_node_named_children_wasm"];
              Module["_ts_node_descendants_of_type_wasm"] = _ts_node_descendants_of_type_wasm = wasmExports2["ts_node_descendants_of_type_wasm"];
              Module["_ts_node_is_named_wasm"] = _ts_node_is_named_wasm = wasmExports2["ts_node_is_named_wasm"];
              Module["_ts_node_has_changes_wasm"] = _ts_node_has_changes_wasm = wasmExports2["ts_node_has_changes_wasm"];
              Module["_ts_node_has_error_wasm"] = _ts_node_has_error_wasm = wasmExports2["ts_node_has_error_wasm"];
              Module["_ts_node_is_error_wasm"] = _ts_node_is_error_wasm = wasmExports2["ts_node_is_error_wasm"];
              Module["_ts_node_is_missing_wasm"] = _ts_node_is_missing_wasm = wasmExports2["ts_node_is_missing_wasm"];
              Module["_ts_node_is_extra_wasm"] = _ts_node_is_extra_wasm = wasmExports2["ts_node_is_extra_wasm"];
              Module["_ts_node_parse_state_wasm"] = _ts_node_parse_state_wasm = wasmExports2["ts_node_parse_state_wasm"];
              Module["_ts_node_next_parse_state_wasm"] = _ts_node_next_parse_state_wasm = wasmExports2["ts_node_next_parse_state_wasm"];
              Module["_ts_query_matches_wasm"] = _ts_query_matches_wasm = wasmExports2["ts_query_matches_wasm"];
              Module["_ts_query_captures_wasm"] = _ts_query_captures_wasm = wasmExports2["ts_query_captures_wasm"];
              Module["_memset"] = _memset = wasmExports2["memset"];
              Module["_memcpy"] = _memcpy = wasmExports2["memcpy"];
              Module["_memmove"] = _memmove = wasmExports2["memmove"];
              Module["_iswalpha"] = _iswalpha = wasmExports2["iswalpha"];
              Module["_iswblank"] = _iswblank = wasmExports2["iswblank"];
              Module["_iswdigit"] = _iswdigit = wasmExports2["iswdigit"];
              Module["_iswlower"] = _iswlower = wasmExports2["iswlower"];
              Module["_iswpunct"] = _iswpunct = wasmExports2["iswpunct"];
              Module["_iswupper"] = _iswupper = wasmExports2["iswupper"];
              Module["_iswxdigit"] = _iswxdigit = wasmExports2["iswxdigit"];
              Module["_memchr"] = _memchr = wasmExports2["memchr"];
              Module["_strlen"] = _strlen = wasmExports2["strlen"];
              Module["_strcmp"] = _strcmp = wasmExports2["strcmp"];
              Module["_strncat"] = _strncat = wasmExports2["strncat"];
              Module["_strncpy"] = _strncpy = wasmExports2["strncpy"];
              Module["_towlower"] = _towlower = wasmExports2["towlower"];
              Module["_towupper"] = _towupper = wasmExports2["towupper"];
              _setThrew = wasmExports2["setThrew"];
              __emscripten_stack_restore = wasmExports2["_emscripten_stack_restore"];
              __emscripten_stack_alloc = wasmExports2["_emscripten_stack_alloc"];
              _emscripten_stack_get_current = wasmExports2["emscripten_stack_get_current"];
              ___wasm_apply_data_relocs = wasmExports2["__wasm_apply_data_relocs"];
            }
            __name(assignWasmExports, "assignWasmExports");
            var wasmImports = {
              /** @export */
              __heap_base: ___heap_base,
              /** @export */
              __indirect_function_table: wasmTable,
              /** @export */
              __memory_base: ___memory_base,
              /** @export */
              __stack_high: ___stack_high,
              /** @export */
              __stack_low: ___stack_low,
              /** @export */
              __stack_pointer: ___stack_pointer,
              /** @export */
              __table_base: ___table_base,
              /** @export */
              _abort_js: __abort_js,
              /** @export */
              emscripten_resize_heap: _emscripten_resize_heap,
              /** @export */
              fd_close: _fd_close,
              /** @export */
              fd_seek: _fd_seek,
              /** @export */
              fd_write: _fd_write,
              /** @export */
              memory: wasmMemory,
              /** @export */
              tree_sitter_log_callback: _tree_sitter_log_callback,
              /** @export */
              tree_sitter_parse_callback: _tree_sitter_parse_callback,
              /** @export */
              tree_sitter_progress_callback: _tree_sitter_progress_callback,
              /** @export */
              tree_sitter_query_progress_callback: _tree_sitter_query_progress_callback
            };
            function callMain(args2 = []) {
              var entryFunction = resolveGlobalSymbol("main").sym;
              if (!entryFunction) return;
              args2.unshift(thisProgram);
              var argc = args2.length;
              var argv = stackAlloc((argc + 1) * 4);
              var argv_ptr = argv;
              args2.forEach((arg) => {
                LE_HEAP_STORE_U32((argv_ptr >> 2) * 4, stringToUTF8OnStack(arg));
                argv_ptr += 4;
              });
              LE_HEAP_STORE_U32((argv_ptr >> 2) * 4, 0);
              try {
                var ret = entryFunction(argc, argv);
                exitJS(
                  ret,
                  /* implicit = */
                  true
                );
                return ret;
              } catch (e) {
                return handleException(e);
              }
            }
            __name(callMain, "callMain");
            function run(args2 = arguments_) {
              if (runDependencies > 0) {
                dependenciesFulfilled = run;
                return;
              }
              preRun();
              if (runDependencies > 0) {
                dependenciesFulfilled = run;
                return;
              }
              function doRun() {
                Module["calledRun"] = true;
                if (ABORT) return;
                initRuntime();
                preMain();
                readyPromiseResolve?.(Module);
                Module["onRuntimeInitialized"]?.();
                var noInitialRun = Module["noInitialRun"] || false;
                if (!noInitialRun) callMain(args2);
                postRun();
              }
              __name(doRun, "doRun");
              if (Module["setStatus"]) {
                Module["setStatus"]("Running...");
                setTimeout(() => {
                  setTimeout(() => Module["setStatus"](""), 1);
                  doRun();
                }, 1);
              } else {
                doRun();
              }
            }
            __name(run, "run");
            var wasmExports;
            wasmExports = await createWasm();
            run();
            if (runtimeInitialized) {
              moduleRtn = Module;
            } else {
              moduleRtn = new Promise((resolve, reject) => {
                readyPromiseResolve = resolve;
                readyPromiseReject = reject;
              });
            }
            return moduleRtn;
          };
        })();
        if (typeof exports === "object" && typeof module === "object") {
          module.exports = Module;
          module.exports.default = Module;
        } else if (typeof define === "function" && define["amd"])
          define([], () => Module);
      }
    });
    var index_exports = {};
    __export(index_exports, {
      CaptureQuantifier: () => CaptureQuantifier,
      Edit: () => Edit,
      LANGUAGE_VERSION: () => LANGUAGE_VERSION,
      Language: () => Language,
      LookaheadIterator: () => LookaheadIterator,
      MIN_COMPATIBLE_VERSION: () => MIN_COMPATIBLE_VERSION,
      Node: () => Node,
      Parser: () => Parser,
      Query: () => Query,
      Tree: () => Tree,
      TreeCursor: () => TreeCursor
    });
    module.exports = __toCommonJS(index_exports);
    var Edit = class {
      static {
        __name(this, "Edit");
      }
      /** The start position of the change. */
      startPosition;
      /** The end position of the change before the edit. */
      oldEndPosition;
      /** The end position of the change after the edit. */
      newEndPosition;
      /** The start index of the change. */
      startIndex;
      /** The end index of the change before the edit. */
      oldEndIndex;
      /** The end index of the change after the edit. */
      newEndIndex;
      constructor({
        startIndex,
        oldEndIndex,
        newEndIndex,
        startPosition,
        oldEndPosition,
        newEndPosition
      }) {
        this.startIndex = startIndex >>> 0;
        this.oldEndIndex = oldEndIndex >>> 0;
        this.newEndIndex = newEndIndex >>> 0;
        this.startPosition = startPosition;
        this.oldEndPosition = oldEndPosition;
        this.newEndPosition = newEndPosition;
      }
      /**
       * Edit a point and index to keep it in-sync with source code that has been edited.
       *
       * This function updates a single point's byte offset and row/column position
       * based on an edit operation. This is useful for editing points without
       * requiring a tree or node instance.
       */
      editPoint(point, index) {
        let newIndex = index;
        const newPoint = { ...point };
        if (index >= this.oldEndIndex) {
          newIndex = this.newEndIndex + (index - this.oldEndIndex);
          const originalRow = point.row;
          newPoint.row = this.newEndPosition.row + (point.row - this.oldEndPosition.row);
          newPoint.column = originalRow === this.oldEndPosition.row ? this.newEndPosition.column + (point.column - this.oldEndPosition.column) : point.column;
        } else if (index > this.startIndex) {
          newIndex = this.newEndIndex;
          newPoint.row = this.newEndPosition.row;
          newPoint.column = this.newEndPosition.column;
        }
        return { point: newPoint, index: newIndex };
      }
      /**
       * Edit a range to keep it in-sync with source code that has been edited.
       *
       * This function updates a range's start and end positions based on an edit
       * operation. This is useful for editing ranges without requiring a tree
       * or node instance.
       */
      editRange(range) {
        const newRange = {
          startIndex: range.startIndex,
          startPosition: { ...range.startPosition },
          endIndex: range.endIndex,
          endPosition: { ...range.endPosition }
        };
        if (range.endIndex >= this.oldEndIndex) {
          if (range.endIndex !== Number.MAX_SAFE_INTEGER) {
            newRange.endIndex = this.newEndIndex + (range.endIndex - this.oldEndIndex);
            newRange.endPosition = {
              row: this.newEndPosition.row + (range.endPosition.row - this.oldEndPosition.row),
              column: range.endPosition.row === this.oldEndPosition.row ? this.newEndPosition.column + (range.endPosition.column - this.oldEndPosition.column) : range.endPosition.column
            };
            if (newRange.endIndex < this.newEndIndex) {
              newRange.endIndex = Number.MAX_SAFE_INTEGER;
              newRange.endPosition = { row: Number.MAX_SAFE_INTEGER, column: Number.MAX_SAFE_INTEGER };
            }
          }
        } else if (range.endIndex > this.startIndex) {
          newRange.endIndex = this.startIndex;
          newRange.endPosition = { ...this.startPosition };
        }
        if (range.startIndex >= this.oldEndIndex) {
          newRange.startIndex = this.newEndIndex + (range.startIndex - this.oldEndIndex);
          newRange.startPosition = {
            row: this.newEndPosition.row + (range.startPosition.row - this.oldEndPosition.row),
            column: range.startPosition.row === this.oldEndPosition.row ? this.newEndPosition.column + (range.startPosition.column - this.oldEndPosition.column) : range.startPosition.column
          };
          if (newRange.startIndex < this.newEndIndex) {
            newRange.startIndex = Number.MAX_SAFE_INTEGER;
            newRange.startPosition = { row: Number.MAX_SAFE_INTEGER, column: Number.MAX_SAFE_INTEGER };
          }
        } else if (range.startIndex > this.startIndex) {
          newRange.startIndex = this.startIndex;
          newRange.startPosition = { ...this.startPosition };
        }
        return newRange;
      }
    };
    var SIZE_OF_SHORT = 2;
    var SIZE_OF_INT = 4;
    var SIZE_OF_CURSOR = 4 * SIZE_OF_INT;
    var SIZE_OF_NODE = 5 * SIZE_OF_INT;
    var SIZE_OF_POINT = 2 * SIZE_OF_INT;
    var SIZE_OF_RANGE = 2 * SIZE_OF_INT + 2 * SIZE_OF_POINT;
    var ZERO_POINT = { row: 0, column: 0 };
    var INTERNAL = /* @__PURE__ */ Symbol("INTERNAL");
    function assertInternal(x) {
      if (x !== INTERNAL) throw new Error("Illegal constructor");
    }
    __name(assertInternal, "assertInternal");
    function isPoint(point) {
      return !!point && typeof point.row === "number" && typeof point.column === "number";
    }
    __name(isPoint, "isPoint");
    function setModule(module2) {
      C = module2;
    }
    __name(setModule, "setModule");
    var C;
    function newFinalizer(handler) {
      try {
        return new FinalizationRegistry(handler);
      } catch (e) {
        console.error("Unsupported FinalizationRegistry:", e);
        return;
      }
    }
    __name(newFinalizer, "newFinalizer");
    var finalizer = newFinalizer((address) => {
      C._ts_lookahead_iterator_delete(address);
    });
    var LookaheadIterator = class {
      static {
        __name(this, "LookaheadIterator");
      }
      /** @internal */
      [0] = 0;
      // Internal handle for Wasm
      /** @internal */
      language;
      /** @internal */
      positioned = false;
      /** @internal */
      constructor(internal, address, language) {
        assertInternal(internal);
        this[0] = address;
        this.language = language;
        finalizer?.register(this, address, this);
      }
      /**
       * Get the current symbol of the lookahead iterator.
       *
       * Returns `null` if the iterator is not positioned on a symbol:
       *
       * - Before the first iteration step
       * - After the iterator is exhausted
       * - After a {@link reset} or {@link resetState} call
       */
      get currentTypeId() {
        return this.positioned ? C._ts_lookahead_iterator_current_symbol(this[0]) : null;
      }
      /**
       * Get the current symbol name of the lookahead iterator.
       *
       * Returns `null` if the iterator is not positioned on a symbol.
       */
      get currentType() {
        const id = this.currentTypeId;
        if (id === null) return null;
        return this.language.types[id] ?? C.UTF8ToString(C._ts_language_symbol_name(this.language[0], id));
      }
      /** Delete the lookahead iterator, freeing its resources. */
      delete() {
        finalizer?.unregister(this);
        C._ts_lookahead_iterator_delete(this[0]);
        this[0] = 0;
      }
      /**
       * Reset the lookahead iterator.
       *
       * This returns `true` if the language was set successfully and `false`
       * otherwise.
       */
      reset(language, stateId) {
        if (C._ts_lookahead_iterator_reset(this[0], language[0], stateId)) {
          this.language = language;
          this.positioned = false;
          return true;
        }
        return false;
      }
      /**
       * Reset the lookahead iterator to another state.
       *
       * This returns `true` if the iterator was reset to the given state and
       * `false` otherwise.
       */
      resetState(stateId) {
        if (!C._ts_lookahead_iterator_reset_state(this[0], stateId)) return false;
        this.positioned = false;
        return true;
      }
      /**
       * Returns an iterator that iterates over the symbols of the lookahead iterator.
       *
       * The iterator will yield the current symbol name as a string for each step
       * until there are no more symbols to iterate over.
       */
      [Symbol.iterator]() {
        return {
          next: /* @__PURE__ */ __name(() => {
            this.positioned = Boolean(C._ts_lookahead_iterator_next(this[0]));
            const value = this.currentType;
            return value === null ? { done: true, value: "" } : { done: false, value };
          }, "next")
        };
      }
    };
    function getText(tree, startIndex, endIndex, startPosition) {
      const length = endIndex - startIndex;
      let result = tree.textCallback(startIndex, startPosition);
      if (result) {
        startIndex += result.length;
        while (startIndex < endIndex) {
          const string = tree.textCallback(startIndex, startPosition);
          if (string && string.length > 0) {
            startIndex += string.length;
            result += string;
          } else {
            break;
          }
        }
        if (startIndex > endIndex) {
          result = result.slice(0, length);
        }
      }
      return result ?? "";
    }
    __name(getText, "getText");
    var finalizer2 = newFinalizer((address) => {
      C._ts_tree_delete(address);
    });
    var Tree = class _Tree {
      static {
        __name(this, "Tree");
      }
      /** @internal */
      [0] = 0;
      // Internal handle for Wasm
      /** @internal */
      textCallback;
      /** The language that was used to parse the syntax tree. */
      language;
      /** @internal */
      constructor(internal, address, language, textCallback) {
        assertInternal(internal);
        this[0] = address;
        this.language = language;
        this.textCallback = textCallback;
        finalizer2?.register(this, address, this);
      }
      /** Create a shallow copy of the syntax tree. This is very fast. */
      copy() {
        const address = C._ts_tree_copy(this[0]);
        return new _Tree(INTERNAL, address, this.language, this.textCallback);
      }
      /** Delete the syntax tree, freeing its resources. */
      delete() {
        finalizer2?.unregister(this);
        C._ts_tree_delete(this[0]);
        this[0] = 0;
      }
      /** Get the root node of the syntax tree. */
      get rootNode() {
        C._ts_tree_root_node_wasm(this[0]);
        return unmarshalNode(this);
      }
      /**
       * Get the root node of the syntax tree, but with its position shifted
       * forward by the given offset.
       */
      rootNodeWithOffset(offsetBytes, offsetExtent) {
        const address = TRANSFER_BUFFER + SIZE_OF_NODE;
        C.setValue(address, offsetBytes, "i32");
        marshalPoint(address + SIZE_OF_INT, offsetExtent);
        C._ts_tree_root_node_with_offset_wasm(this[0]);
        return unmarshalNode(this);
      }
      /**
       * Edit the syntax tree to keep it in sync with source code that has been
       * edited.
       *
       * You must describe the edit both in terms of byte offsets and in terms of
       * row/column coordinates.
       */
      edit(edit) {
        marshalEdit(edit);
        C._ts_tree_edit_wasm(this[0]);
      }
      /** Create a new {@link TreeCursor} starting from the root of the tree. */
      walk() {
        return this.rootNode.walk();
      }
      /**
       * Compare this old edited syntax tree to a new syntax tree representing
       * the same document, returning a sequence of ranges whose syntactic
       * structure has changed.
       *
       * For this to work correctly, this syntax tree must have been edited such
       * that its ranges match up to the new tree. Generally, you'll want to
       * call this method right after calling one of the [`Parser::parse`]
       * functions. Call it on the old tree that was passed to parse, and
       * pass the new tree that was returned from `parse`.
       */
      getChangedRanges(other) {
        if (!(other instanceof _Tree)) {
          throw new TypeError("Argument must be a Tree");
        }
        C._ts_tree_get_changed_ranges_wasm(this[0], other[0]);
        const count = C.getValue(TRANSFER_BUFFER, "i32");
        const buffer = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
        const result = new Array(count);
        if (count > 0) {
          let address = buffer;
          for (let i2 = 0; i2 < count; i2++) {
            result[i2] = unmarshalRange(address);
            address += SIZE_OF_RANGE;
          }
          C._free(buffer);
        }
        return result;
      }
      /** Get the included ranges that were used to parse the syntax tree. */
      getIncludedRanges() {
        C._ts_tree_included_ranges_wasm(this[0]);
        const count = C.getValue(TRANSFER_BUFFER, "i32");
        const buffer = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
        const result = new Array(count);
        if (count > 0) {
          let address = buffer;
          for (let i2 = 0; i2 < count; i2++) {
            result[i2] = unmarshalRange(address);
            address += SIZE_OF_RANGE;
          }
          C._free(buffer);
        }
        return result;
      }
    };
    var finalizer3 = newFinalizer((address) => {
      C._ts_tree_cursor_delete_wasm(address);
    });
    var TreeCursor = class _TreeCursor {
      static {
        __name(this, "TreeCursor");
      }
      /** @internal */
      // @ts-expect-error: never read
      [0] = 0;
      // Internal handle for Wasm
      /** @internal */
      // @ts-expect-error: never read
      [1] = 0;
      // Internal handle for Wasm
      /** @internal */
      // @ts-expect-error: never read
      [2] = 0;
      // Internal handle for Wasm
      /** @internal */
      // @ts-expect-error: never read
      [3] = 0;
      // Internal handle for Wasm
      /** @internal */
      tree;
      /** @internal */
      constructor(internal, tree) {
        assertInternal(internal);
        this.tree = tree;
        unmarshalTreeCursor(this);
        finalizer3?.register(this, this.tree[0], this);
      }
      /** Creates a deep copy of the tree cursor. This allocates new memory. */
      copy() {
        const copy = new _TreeCursor(INTERNAL, this.tree);
        C._ts_tree_cursor_copy_wasm(this.tree[0]);
        unmarshalTreeCursor(copy);
        return copy;
      }
      /** Delete the tree cursor, freeing its resources. */
      delete() {
        finalizer3?.unregister(this);
        marshalTreeCursor(this);
        C._ts_tree_cursor_delete_wasm(this.tree[0]);
        this[0] = this[1] = this[2] = 0;
      }
      /** Get the tree cursor's current {@link Node}. */
      get currentNode() {
        marshalTreeCursor(this);
        C._ts_tree_cursor_current_node_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /**
       * Get the numerical field id of this tree cursor's current node.
       *
       * See also {@link TreeCursor#currentFieldName}.
       */
      get currentFieldId() {
        marshalTreeCursor(this);
        return C._ts_tree_cursor_current_field_id_wasm(this.tree[0]);
      }
      /** Get the field name of this tree cursor's current node. */
      get currentFieldName() {
        return this.tree.language.fields[this.currentFieldId];
      }
      /**
       * Get the depth of the cursor's current node relative to the original
       * node that the cursor was constructed with.
       */
      get currentDepth() {
        marshalTreeCursor(this);
        return C._ts_tree_cursor_current_depth_wasm(this.tree[0]);
      }
      /**
       * Get the index of the cursor's current node out of all of the
       * descendants of the original node that the cursor was constructed with.
       */
      get currentDescendantIndex() {
        marshalTreeCursor(this);
        return C._ts_tree_cursor_current_descendant_index_wasm(this.tree[0]);
      }
      /** Get the type of the cursor's current node. */
      get nodeType() {
        return this.tree.language.types[this.nodeTypeId] || "ERROR";
      }
      /** Get the type id of the cursor's current node. */
      get nodeTypeId() {
        marshalTreeCursor(this);
        return C._ts_tree_cursor_current_node_type_id_wasm(this.tree[0]);
      }
      /** Get the state id of the cursor's current node. */
      get nodeStateId() {
        marshalTreeCursor(this);
        return C._ts_tree_cursor_current_node_state_id_wasm(this.tree[0]);
      }
      /** Get the id of the cursor's current node. */
      get nodeId() {
        marshalTreeCursor(this);
        return C._ts_tree_cursor_current_node_id_wasm(this.tree[0]);
      }
      /**
       * Check if the cursor's current node is *named*.
       *
       * Named nodes correspond to named rules in the grammar, whereas
       * *anonymous* nodes correspond to string literals in the grammar.
       */
      get nodeIsNamed() {
        marshalTreeCursor(this);
        return C._ts_tree_cursor_current_node_is_named_wasm(this.tree[0]) === 1;
      }
      /**
       * Check if the cursor's current node is *missing*.
       *
       * Missing nodes are inserted by the parser in order to recover from
       * certain kinds of syntax errors.
       */
      get nodeIsMissing() {
        marshalTreeCursor(this);
        return C._ts_tree_cursor_current_node_is_missing_wasm(this.tree[0]) === 1;
      }
      /** Get the string content of the cursor's current node. */
      get nodeText() {
        marshalTreeCursor(this);
        const startIndex = C._ts_tree_cursor_start_index_wasm(this.tree[0]);
        const endIndex = C._ts_tree_cursor_end_index_wasm(this.tree[0]);
        C._ts_tree_cursor_start_position_wasm(this.tree[0]);
        const startPosition = unmarshalPoint(TRANSFER_BUFFER);
        return getText(this.tree, startIndex, endIndex, startPosition);
      }
      /** Get the start position of the cursor's current node. */
      get startPosition() {
        marshalTreeCursor(this);
        C._ts_tree_cursor_start_position_wasm(this.tree[0]);
        return unmarshalPoint(TRANSFER_BUFFER);
      }
      /** Get the end position of the cursor's current node. */
      get endPosition() {
        marshalTreeCursor(this);
        C._ts_tree_cursor_end_position_wasm(this.tree[0]);
        return unmarshalPoint(TRANSFER_BUFFER);
      }
      /** Get the start index of the cursor's current node. */
      get startIndex() {
        marshalTreeCursor(this);
        return C._ts_tree_cursor_start_index_wasm(this.tree[0]);
      }
      /** Get the end index of the cursor's current node. */
      get endIndex() {
        marshalTreeCursor(this);
        return C._ts_tree_cursor_end_index_wasm(this.tree[0]);
      }
      /**
       * Move this cursor to the first child of its current node.
       *
       * This returns `true` if the cursor successfully moved, and returns
       * `false` if there were no children.
       */
      gotoFirstChild() {
        marshalTreeCursor(this);
        const result = C._ts_tree_cursor_goto_first_child_wasm(this.tree[0]);
        unmarshalTreeCursor(this);
        return result === 1;
      }
      /**
       * Move this cursor to the last child of its current node.
       *
       * This returns `true` if the cursor successfully moved, and returns
       * `false` if there were no children.
       *
       * Note that this function may be slower than
       * {@link TreeCursor#gotoFirstChild} because it needs to
       * iterate through all the children to compute the child's position.
       */
      gotoLastChild() {
        marshalTreeCursor(this);
        const result = C._ts_tree_cursor_goto_last_child_wasm(this.tree[0]);
        unmarshalTreeCursor(this);
        return result === 1;
      }
      /**
       * Move this cursor to the parent of its current node.
       *
       * This returns `true` if the cursor successfully moved, and returns
       * `false` if there was no parent node (the cursor was already on the
       * root node).
       *
       * Note that the node the cursor was constructed with is considered the root
       * of the cursor, and the cursor cannot walk outside this node.
       */
      gotoParent() {
        marshalTreeCursor(this);
        const result = C._ts_tree_cursor_goto_parent_wasm(this.tree[0]);
        unmarshalTreeCursor(this);
        return result === 1;
      }
      /**
       * Move this cursor to the next sibling of its current node.
       *
       * This returns `true` if the cursor successfully moved, and returns
       * `false` if there was no next sibling node.
       *
       * Note that the node the cursor was constructed with is considered the root
       * of the cursor, and the cursor cannot walk outside this node.
       */
      gotoNextSibling() {
        marshalTreeCursor(this);
        const result = C._ts_tree_cursor_goto_next_sibling_wasm(this.tree[0]);
        unmarshalTreeCursor(this);
        return result === 1;
      }
      /**
       * Move this cursor to the previous sibling of its current node.
       *
       * This returns `true` if the cursor successfully moved, and returns
       * `false` if there was no previous sibling node.
       *
       * Note that this function may be slower than
       * {@link TreeCursor#gotoNextSibling} due to how node
       * positions are stored. In the worst case, this will need to iterate
       * through all the children up to the previous sibling node to recalculate
       * its position. Also note that the node the cursor was constructed with is
       * considered the root of the cursor, and the cursor cannot walk outside this node.
       */
      gotoPreviousSibling() {
        marshalTreeCursor(this);
        const result = C._ts_tree_cursor_goto_previous_sibling_wasm(this.tree[0]);
        unmarshalTreeCursor(this);
        return result === 1;
      }
      /**
       * Move the cursor to the node that is the nth descendant of
       * the original node that the cursor was constructed with, where
       * zero represents the original node itself.
       */
      gotoDescendant(goalDescendantIndex) {
        marshalTreeCursor(this);
        C._ts_tree_cursor_goto_descendant_wasm(this.tree[0], goalDescendantIndex);
        unmarshalTreeCursor(this);
      }
      /**
       * Move this cursor to the first child of its current node that contains or
       * starts after the given byte offset.
       *
       * This returns `true` if the cursor successfully moved to a child node, and returns
       * `false` if no such child was found.
       */
      gotoFirstChildForIndex(goalIndex) {
        marshalTreeCursor(this);
        C.setValue(TRANSFER_BUFFER + SIZE_OF_CURSOR, goalIndex, "i32");
        const result = C._ts_tree_cursor_goto_first_child_for_index_wasm(this.tree[0]);
        unmarshalTreeCursor(this);
        return result === 1;
      }
      /**
       * Move this cursor to the first child of its current node that contains or
       * starts after the given byte offset.
       *
       * This returns the index of the child node if one was found, and returns
       * `null` if no such child was found.
       */
      gotoFirstChildForPosition(goalPosition) {
        marshalTreeCursor(this);
        marshalPoint(TRANSFER_BUFFER + SIZE_OF_CURSOR, goalPosition);
        const result = C._ts_tree_cursor_goto_first_child_for_position_wasm(this.tree[0]);
        unmarshalTreeCursor(this);
        return result === 1;
      }
      /**
       * Re-initialize this tree cursor to start at the original node that the
       * cursor was constructed with.
       */
      reset(node) {
        marshalNode(node);
        marshalTreeCursor(this, TRANSFER_BUFFER + SIZE_OF_NODE);
        C._ts_tree_cursor_reset_wasm(this.tree[0]);
        unmarshalTreeCursor(this);
      }
      /**
       * Re-initialize a tree cursor to the same position as another cursor.
       *
       * Unlike {@link TreeCursor#reset}, this will not lose parent
       * information and allows reusing already created cursors.
       */
      resetTo(cursor) {
        marshalTreeCursor(this, TRANSFER_BUFFER);
        marshalTreeCursor(cursor, TRANSFER_BUFFER + SIZE_OF_CURSOR);
        C._ts_tree_cursor_reset_to_wasm(this.tree[0], cursor.tree[0]);
        unmarshalTreeCursor(this);
      }
    };
    var Node = class {
      static {
        __name(this, "Node");
      }
      /** @internal */
      // @ts-expect-error: never read
      [0] = 0;
      // Internal handle for Wasm
      /** @internal */
      _children;
      /** @internal */
      _namedChildren;
      /** @internal */
      constructor(internal, {
        id,
        tree,
        startIndex,
        startPosition,
        other
      }) {
        assertInternal(internal);
        this[0] = other;
        this.id = id;
        this.tree = tree;
        this.startIndex = startIndex;
        this.startPosition = startPosition;
      }
      /**
       * The numeric id for this node that is unique.
       *
       * Within a given syntax tree, no two nodes have the same id. However:
       *
       * * If a new tree is created based on an older tree, and a node from the old tree is reused in
       *   the process, then that node will have the same id in both trees.
       *
       * * A node not marked as having changes does not guarantee it was reused.
       *
       * * If a node is marked as having changed in the old tree, it will not be reused.
       */
      id;
      /** The byte index where this node starts. */
      startIndex;
      /** The position where this node starts. */
      startPosition;
      /** The tree that this node belongs to. */
      tree;
      /** Get this node's type as a numerical id. */
      get typeId() {
        marshalNode(this);
        return C._ts_node_symbol_wasm(this.tree[0]);
      }
      /**
       * Get the node's type as a numerical id as it appears in the grammar,
       * ignoring aliases.
       */
      get grammarId() {
        marshalNode(this);
        return C._ts_node_grammar_symbol_wasm(this.tree[0]);
      }
      /** Get this node's type as a string. */
      get type() {
        return this.tree.language.types[this.typeId] || "ERROR";
      }
      /**
       * Get this node's symbol name as it appears in the grammar, ignoring
       * aliases as a string.
       */
      get grammarType() {
        return this.tree.language.types[this.grammarId] || "ERROR";
      }
      /**
       * Check if this node is *named*.
       *
       * Named nodes correspond to named rules in the grammar, whereas
       * *anonymous* nodes correspond to string literals in the grammar.
       */
      get isNamed() {
        marshalNode(this);
        return C._ts_node_is_named_wasm(this.tree[0]) === 1;
      }
      /**
       * Check if this node is *extra*.
       *
       * Extra nodes represent things like comments, which are not required
       * by the grammar, but can appear anywhere.
       */
      get isExtra() {
        marshalNode(this);
        return C._ts_node_is_extra_wasm(this.tree[0]) === 1;
      }
      /**
       * Check if this node represents a syntax error.
       *
       * Syntax errors represent parts of the code that could not be incorporated
       * into a valid syntax tree.
       */
      get isError() {
        marshalNode(this);
        return C._ts_node_is_error_wasm(this.tree[0]) === 1;
      }
      /**
       * Check if this node is *missing*.
       *
       * Missing nodes are inserted by the parser in order to recover from
       * certain kinds of syntax errors.
       */
      get isMissing() {
        marshalNode(this);
        return C._ts_node_is_missing_wasm(this.tree[0]) === 1;
      }
      /** Check if this node has been edited. */
      get hasChanges() {
        marshalNode(this);
        return C._ts_node_has_changes_wasm(this.tree[0]) === 1;
      }
      /**
       * Check if this node represents a syntax error or contains any syntax
       * errors anywhere within it.
       */
      get hasError() {
        marshalNode(this);
        return C._ts_node_has_error_wasm(this.tree[0]) === 1;
      }
      /** Get the byte index where this node ends. */
      get endIndex() {
        marshalNode(this);
        return C._ts_node_end_index_wasm(this.tree[0]);
      }
      /** Get the position where this node ends. */
      get endPosition() {
        marshalNode(this);
        C._ts_node_end_point_wasm(this.tree[0]);
        return unmarshalPoint(TRANSFER_BUFFER);
      }
      /** Get the string content of this node. */
      get text() {
        return getText(this.tree, this.startIndex, this.endIndex, this.startPosition);
      }
      /** Get this node's parse state. */
      get parseState() {
        marshalNode(this);
        return C._ts_node_parse_state_wasm(this.tree[0]);
      }
      /** Get the parse state after this node. */
      get nextParseState() {
        marshalNode(this);
        return C._ts_node_next_parse_state_wasm(this.tree[0]);
      }
      /** Check if this node is equal to another node. */
      equals(other) {
        return this.tree === other.tree && this.id === other.id;
      }
      /**
       * Get the node's child at the given index, where zero represents the first child.
       *
       * This method is fairly fast, but its cost is technically log(n), so if
       * you might be iterating over a long list of children, you should use
       * {@link Node#children} instead.
       */
      child(index) {
        marshalNode(this);
        C._ts_node_child_wasm(this.tree[0], index);
        return unmarshalNode(this.tree);
      }
      /**
       * Get this node's *named* child at the given index.
       *
       * See also {@link Node#isNamed}.
       * This method is fairly fast, but its cost is technically log(n), so if
       * you might be iterating over a long list of children, you should use
       * {@link Node#namedChildren} instead.
       */
      namedChild(index) {
        marshalNode(this);
        C._ts_node_named_child_wasm(this.tree[0], index);
        return unmarshalNode(this.tree);
      }
      /**
       * Get this node's child with the given numerical field id.
       *
       * See also {@link Node#childForFieldName}. You can
       * convert a field name to an id using {@link Language#fieldIdForName}.
       */
      childForFieldId(fieldId) {
        marshalNode(this);
        C._ts_node_child_by_field_id_wasm(this.tree[0], fieldId);
        return unmarshalNode(this.tree);
      }
      /**
       * Get the first child with the given field name.
       *
       * If multiple children may have the same field name, access them using
       * {@link Node#childrenForFieldName}.
       */
      childForFieldName(fieldName) {
        const fieldId = this.tree.language.fields.indexOf(fieldName);
        if (fieldId !== -1) return this.childForFieldId(fieldId);
        return null;
      }
      /** Get the field name of this node's child at the given index. */
      fieldNameForChild(index) {
        marshalNode(this);
        const address = C._ts_node_field_name_for_child_wasm(this.tree[0], index);
        if (!address) return null;
        return C.AsciiToString(address);
      }
      /** Get the field name of this node's named child at the given index. */
      fieldNameForNamedChild(index) {
        marshalNode(this);
        const address = C._ts_node_field_name_for_named_child_wasm(this.tree[0], index);
        if (!address) return null;
        return C.AsciiToString(address);
      }
      /**
       * Get an array of this node's children with a given field name.
       *
       * See also {@link Node#children}.
       */
      childrenForFieldName(fieldName) {
        const fieldId = this.tree.language.fields.indexOf(fieldName);
        if (fieldId !== -1 && fieldId !== 0) return this.childrenForFieldId(fieldId);
        return [];
      }
      /**
        * Get an array of this node's children with a given field id.
        *
        * See also {@link Node#childrenForFieldName}.
        */
      childrenForFieldId(fieldId) {
        marshalNode(this);
        C._ts_node_children_by_field_id_wasm(this.tree[0], fieldId);
        const count = C.getValue(TRANSFER_BUFFER, "i32");
        const buffer = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
        const result = new Array(count);
        if (count > 0) {
          let address = buffer;
          for (let i2 = 0; i2 < count; i2++) {
            result[i2] = unmarshalNode(this.tree, address);
            address += SIZE_OF_NODE;
          }
          C._free(buffer);
        }
        return result;
      }
      /** Get the node's first child that contains or starts after the given byte offset. */
      firstChildForIndex(index) {
        marshalNode(this);
        const address = TRANSFER_BUFFER + SIZE_OF_NODE;
        C.setValue(address, index, "i32");
        C._ts_node_first_child_for_byte_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /** Get the node's first named child that contains or starts after the given byte offset. */
      firstNamedChildForIndex(index) {
        marshalNode(this);
        const address = TRANSFER_BUFFER + SIZE_OF_NODE;
        C.setValue(address, index, "i32");
        C._ts_node_first_named_child_for_byte_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /** Get this node's number of children. */
      get childCount() {
        marshalNode(this);
        return C._ts_node_child_count_wasm(this.tree[0]);
      }
      /**
       * Get this node's number of *named* children.
       *
       * See also {@link Node#isNamed}.
       */
      get namedChildCount() {
        marshalNode(this);
        return C._ts_node_named_child_count_wasm(this.tree[0]);
      }
      /** Get this node's first child. */
      get firstChild() {
        return this.child(0);
      }
      /**
       * Get this node's first named child.
       *
       * See also {@link Node#isNamed}.
       */
      get firstNamedChild() {
        return this.namedChild(0);
      }
      /** Get this node's last child. */
      get lastChild() {
        return this.child(this.childCount - 1);
      }
      /**
       * Get this node's last named child.
       *
       * See also {@link Node#isNamed}.
       */
      get lastNamedChild() {
        return this.namedChild(this.namedChildCount - 1);
      }
      /**
       * Iterate over this node's children.
       *
       * If you're walking the tree recursively, you may want to use the
       * {@link TreeCursor} APIs directly instead.
       */
      get children() {
        if (!this._children) {
          marshalNode(this);
          C._ts_node_children_wasm(this.tree[0]);
          const count = C.getValue(TRANSFER_BUFFER, "i32");
          const buffer = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
          this._children = new Array(count);
          if (count > 0) {
            let address = buffer;
            for (let i2 = 0; i2 < count; i2++) {
              this._children[i2] = unmarshalNode(this.tree, address);
              address += SIZE_OF_NODE;
            }
            C._free(buffer);
          }
        }
        return this._children;
      }
      /**
       * Iterate over this node's named children.
       *
       * See also {@link Node#children}.
       */
      get namedChildren() {
        if (!this._namedChildren) {
          marshalNode(this);
          C._ts_node_named_children_wasm(this.tree[0]);
          const count = C.getValue(TRANSFER_BUFFER, "i32");
          const buffer = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
          this._namedChildren = new Array(count);
          if (count > 0) {
            let address = buffer;
            for (let i2 = 0; i2 < count; i2++) {
              this._namedChildren[i2] = unmarshalNode(this.tree, address);
              address += SIZE_OF_NODE;
            }
            C._free(buffer);
          }
        }
        return this._namedChildren;
      }
      /**
       * Get the descendants of this node that are the given type, or in the given types array.
       *
       * The types array should contain node type strings, which can be retrieved from {@link Language#types}.
       *
       * Additionally, a `startPosition` and `endPosition` can be passed in to restrict the search to a byte range.
       */
      descendantsOfType(types, startPosition = ZERO_POINT, endPosition = ZERO_POINT) {
        if (!Array.isArray(types)) types = [types];
        const symbols = [];
        const typesBySymbol = this.tree.language.types;
        for (const node_type of types) {
          if (node_type == "ERROR") {
            symbols.push(65535);
          }
        }
        for (let i2 = 0, n = typesBySymbol.length; i2 < n; i2++) {
          if (types.includes(typesBySymbol[i2])) {
            symbols.push(i2);
          }
        }
        const symbolsAddress = C._malloc(SIZE_OF_INT * symbols.length);
        for (let i2 = 0, n = symbols.length; i2 < n; i2++) {
          C.setValue(symbolsAddress + i2 * SIZE_OF_INT, symbols[i2], "i32");
        }
        marshalNode(this);
        C._ts_node_descendants_of_type_wasm(
          this.tree[0],
          symbolsAddress,
          symbols.length,
          startPosition.row,
          startPosition.column,
          endPosition.row,
          endPosition.column
        );
        const descendantCount = C.getValue(TRANSFER_BUFFER, "i32");
        const descendantAddress = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
        const result = new Array(descendantCount);
        if (descendantCount > 0) {
          let address = descendantAddress;
          for (let i2 = 0; i2 < descendantCount; i2++) {
            result[i2] = unmarshalNode(this.tree, address);
            address += SIZE_OF_NODE;
          }
        }
        C._free(descendantAddress);
        C._free(symbolsAddress);
        return result;
      }
      /** Get this node's next sibling. */
      get nextSibling() {
        marshalNode(this);
        C._ts_node_next_sibling_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /** Get this node's previous sibling. */
      get previousSibling() {
        marshalNode(this);
        C._ts_node_prev_sibling_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /**
       * Get this node's next *named* sibling.
       *
       * See also {@link Node#isNamed}.
       */
      get nextNamedSibling() {
        marshalNode(this);
        C._ts_node_next_named_sibling_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /**
       * Get this node's previous *named* sibling.
       *
       * See also {@link Node#isNamed}.
       */
      get previousNamedSibling() {
        marshalNode(this);
        C._ts_node_prev_named_sibling_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /** Get the node's number of descendants, including one for the node itself. */
      get descendantCount() {
        marshalNode(this);
        return C._ts_node_descendant_count_wasm(this.tree[0]);
      }
      /**
       * Get this node's immediate parent.
       * Prefer {@link Node#childWithDescendant} for iterating over this node's ancestors.
       */
      get parent() {
        marshalNode(this);
        C._ts_node_parent_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /**
       * Get the node that contains `descendant`.
       *
       * Note that this can return `descendant` itself.
       */
      childWithDescendant(descendant) {
        marshalNode(this);
        marshalNode(descendant, 1);
        C._ts_node_child_with_descendant_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /** Get the smallest node within this node that spans the given byte range. */
      descendantForIndex(start2, end = start2) {
        if (typeof start2 !== "number" || typeof end !== "number") {
          throw new Error("Arguments must be numbers");
        }
        marshalNode(this);
        const address = TRANSFER_BUFFER + SIZE_OF_NODE;
        C.setValue(address, start2, "i32");
        C.setValue(address + SIZE_OF_INT, end, "i32");
        C._ts_node_descendant_for_index_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /** Get the smallest named node within this node that spans the given byte range. */
      namedDescendantForIndex(start2, end = start2) {
        if (typeof start2 !== "number" || typeof end !== "number") {
          throw new Error("Arguments must be numbers");
        }
        marshalNode(this);
        const address = TRANSFER_BUFFER + SIZE_OF_NODE;
        C.setValue(address, start2, "i32");
        C.setValue(address + SIZE_OF_INT, end, "i32");
        C._ts_node_named_descendant_for_index_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /** Get the smallest node within this node that spans the given point range. */
      descendantForPosition(start2, end = start2) {
        if (!isPoint(start2) || !isPoint(end)) {
          throw new Error("Arguments must be {row, column} objects");
        }
        marshalNode(this);
        const address = TRANSFER_BUFFER + SIZE_OF_NODE;
        marshalPoint(address, start2);
        marshalPoint(address + SIZE_OF_POINT, end);
        C._ts_node_descendant_for_position_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /** Get the smallest named node within this node that spans the given point range. */
      namedDescendantForPosition(start2, end = start2) {
        if (!isPoint(start2) || !isPoint(end)) {
          throw new Error("Arguments must be {row, column} objects");
        }
        marshalNode(this);
        const address = TRANSFER_BUFFER + SIZE_OF_NODE;
        marshalPoint(address, start2);
        marshalPoint(address + SIZE_OF_POINT, end);
        C._ts_node_named_descendant_for_position_wasm(this.tree[0]);
        return unmarshalNode(this.tree);
      }
      /**
       * Create a new {@link TreeCursor} starting from this node.
       *
       * Note that the given node is considered the root of the cursor,
       * and the cursor cannot walk outside this node.
       */
      walk() {
        marshalNode(this);
        C._ts_tree_cursor_new_wasm(this.tree[0]);
        return new TreeCursor(INTERNAL, this.tree);
      }
      /**
       * Edit this node to keep it in-sync with source code that has been edited.
       *
       * This function is only rarely needed. When you edit a syntax tree with
       * the {@link Tree#edit} method, all of the nodes that you retrieve from
       * the tree afterward will already reflect the edit. You only need to
       * use {@link Node#edit} when you have a specific {@link Node} instance that
       * you want to keep and continue to use after an edit.
       */
      edit(edit) {
        if (this.startIndex >= edit.oldEndIndex) {
          this.startIndex = edit.newEndIndex + (this.startIndex - edit.oldEndIndex);
          let subbedPointRow;
          let subbedPointColumn;
          if (this.startPosition.row > edit.oldEndPosition.row) {
            subbedPointRow = this.startPosition.row - edit.oldEndPosition.row;
            subbedPointColumn = this.startPosition.column;
          } else {
            subbedPointRow = 0;
            subbedPointColumn = this.startPosition.column;
            if (this.startPosition.column >= edit.oldEndPosition.column) {
              subbedPointColumn = this.startPosition.column - edit.oldEndPosition.column;
            }
          }
          if (subbedPointRow > 0) {
            this.startPosition.row += subbedPointRow;
            this.startPosition.column = subbedPointColumn;
          } else {
            this.startPosition.column += subbedPointColumn;
          }
        } else if (this.startIndex > edit.startIndex) {
          this.startIndex = edit.newEndIndex;
          this.startPosition.row = edit.newEndPosition.row;
          this.startPosition.column = edit.newEndPosition.column;
        }
      }
      /** Get the S-expression representation of this node. */
      toString() {
        marshalNode(this);
        const address = C._ts_node_to_string_wasm(this.tree[0]);
        const result = C.AsciiToString(address);
        C._free(address);
        return result;
      }
    };
    function unmarshalCaptures(query, tree, address, patternIndex, result) {
      for (let i2 = 0, n = result.length; i2 < n; i2++) {
        const captureIndex = C.getValue(address, "i32");
        address += SIZE_OF_INT;
        const node = unmarshalNode(tree, address);
        address += SIZE_OF_NODE;
        result[i2] = { patternIndex, name: query.captureNames[captureIndex], node };
      }
      return address;
    }
    __name(unmarshalCaptures, "unmarshalCaptures");
    function marshalNode(node, index = 0) {
      let address = TRANSFER_BUFFER + index * SIZE_OF_NODE;
      C.setValue(address, node.id, "i32");
      address += SIZE_OF_INT;
      C.setValue(address, node.startIndex, "i32");
      address += SIZE_OF_INT;
      C.setValue(address, node.startPosition.row, "i32");
      address += SIZE_OF_INT;
      C.setValue(address, node.startPosition.column, "i32");
      address += SIZE_OF_INT;
      C.setValue(address, node[0], "i32");
    }
    __name(marshalNode, "marshalNode");
    function unmarshalNode(tree, address = TRANSFER_BUFFER) {
      const id = C.getValue(address, "i32");
      address += SIZE_OF_INT;
      if (id === 0) return null;
      const index = C.getValue(address, "i32");
      address += SIZE_OF_INT;
      const row = C.getValue(address, "i32");
      address += SIZE_OF_INT;
      const column = C.getValue(address, "i32");
      address += SIZE_OF_INT;
      const other = C.getValue(address, "i32");
      const result = new Node(INTERNAL, {
        id,
        tree,
        startIndex: index,
        startPosition: { row, column },
        other
      });
      return result;
    }
    __name(unmarshalNode, "unmarshalNode");
    function marshalTreeCursor(cursor, address = TRANSFER_BUFFER) {
      C.setValue(address + 0 * SIZE_OF_INT, cursor[0], "i32");
      C.setValue(address + 1 * SIZE_OF_INT, cursor[1], "i32");
      C.setValue(address + 2 * SIZE_OF_INT, cursor[2], "i32");
      C.setValue(address + 3 * SIZE_OF_INT, cursor[3], "i32");
    }
    __name(marshalTreeCursor, "marshalTreeCursor");
    function unmarshalTreeCursor(cursor) {
      cursor[0] = C.getValue(TRANSFER_BUFFER + 0 * SIZE_OF_INT, "i32");
      cursor[1] = C.getValue(TRANSFER_BUFFER + 1 * SIZE_OF_INT, "i32");
      cursor[2] = C.getValue(TRANSFER_BUFFER + 2 * SIZE_OF_INT, "i32");
      cursor[3] = C.getValue(TRANSFER_BUFFER + 3 * SIZE_OF_INT, "i32");
    }
    __name(unmarshalTreeCursor, "unmarshalTreeCursor");
    function marshalPoint(address, point) {
      C.setValue(address, point.row, "i32");
      C.setValue(address + SIZE_OF_INT, point.column, "i32");
    }
    __name(marshalPoint, "marshalPoint");
    function unmarshalPoint(address) {
      const result = {
        row: C.getValue(address, "i32") >>> 0,
        column: C.getValue(address + SIZE_OF_INT, "i32") >>> 0
      };
      return result;
    }
    __name(unmarshalPoint, "unmarshalPoint");
    function marshalRange(address, range) {
      marshalPoint(address, range.startPosition);
      address += SIZE_OF_POINT;
      marshalPoint(address, range.endPosition);
      address += SIZE_OF_POINT;
      C.setValue(address, range.startIndex, "i32");
      address += SIZE_OF_INT;
      C.setValue(address, range.endIndex, "i32");
      address += SIZE_OF_INT;
    }
    __name(marshalRange, "marshalRange");
    function unmarshalRange(address) {
      const result = {};
      result.startPosition = unmarshalPoint(address);
      address += SIZE_OF_POINT;
      result.endPosition = unmarshalPoint(address);
      address += SIZE_OF_POINT;
      result.startIndex = C.getValue(address, "i32") >>> 0;
      address += SIZE_OF_INT;
      result.endIndex = C.getValue(address, "i32") >>> 0;
      return result;
    }
    __name(unmarshalRange, "unmarshalRange");
    function marshalEdit(edit, address = TRANSFER_BUFFER) {
      marshalPoint(address, edit.startPosition);
      address += SIZE_OF_POINT;
      marshalPoint(address, edit.oldEndPosition);
      address += SIZE_OF_POINT;
      marshalPoint(address, edit.newEndPosition);
      address += SIZE_OF_POINT;
      C.setValue(address, edit.startIndex, "i32");
      address += SIZE_OF_INT;
      C.setValue(address, edit.oldEndIndex, "i32");
      address += SIZE_OF_INT;
      C.setValue(address, edit.newEndIndex, "i32");
      address += SIZE_OF_INT;
    }
    __name(marshalEdit, "marshalEdit");
    function unmarshalLanguageMetadata(address) {
      const major_version = C.getValue(address, "i32");
      const minor_version = C.getValue(address += SIZE_OF_INT, "i32");
      const patch_version = C.getValue(address += SIZE_OF_INT, "i32");
      return { major_version, minor_version, patch_version };
    }
    __name(unmarshalLanguageMetadata, "unmarshalLanguageMetadata");
    var LANGUAGE_FUNCTION_REGEX = /^tree_sitter_\w+$/;
    var Language = class _Language {
      static {
        __name(this, "Language");
      }
      /** @internal */
      [0] = 0;
      // Internal handle for Wasm
      /**
       * A list of all node types in the language. The index of each type in this
       * array is its node type id.
       */
      types;
      /**
       * A list of all field names in the language. The index of each field name in
       * this array is its field id.
       */
      fields;
      /** @internal */
      constructor(internal, address) {
        assertInternal(internal);
        this[0] = address;
        this.types = new Array(C._ts_language_symbol_count(this[0]));
        for (let i2 = 0, n = this.types.length; i2 < n; i2++) {
          if (C._ts_language_symbol_type(this[0], i2) < 2) {
            this.types[i2] = C.UTF8ToString(C._ts_language_symbol_name(this[0], i2));
          }
        }
        this.fields = new Array(C._ts_language_field_count(this[0]) + 1);
        for (let i2 = 0, n = this.fields.length; i2 < n; i2++) {
          const fieldName = C._ts_language_field_name_for_id(this[0], i2);
          if (fieldName !== 0) {
            this.fields[i2] = C.UTF8ToString(fieldName);
          } else {
            this.fields[i2] = null;
          }
        }
      }
      /**
       * Gets the name of the language.
       */
      get name() {
        const ptr = C._ts_language_name(this[0]);
        if (ptr === 0) return null;
        return C.UTF8ToString(ptr);
      }
      /**
       * Gets the ABI version of the language.
       */
      get abiVersion() {
        return C._ts_language_abi_version(this[0]);
      }
      /**
      * Get the metadata for this language. This information is generated by the
      * CLI, and relies on the language author providing the correct metadata in
      * the language's `tree-sitter.json` file.
      */
      get metadata() {
        C._ts_language_metadata_wasm(this[0]);
        const length = C.getValue(TRANSFER_BUFFER, "i32");
        if (length === 0) return null;
        return unmarshalLanguageMetadata(TRANSFER_BUFFER + SIZE_OF_INT);
      }
      /**
       * Gets the number of fields in the language.
       */
      get fieldCount() {
        return this.fields.length - 1;
      }
      /**
       * Gets the number of states in the language.
       */
      get stateCount() {
        return C._ts_language_state_count(this[0]);
      }
      /**
       * Get the field id for a field name.
       */
      fieldIdForName(fieldName) {
        const result = this.fields.indexOf(fieldName);
        return result !== -1 ? result : null;
      }
      /**
       * Get the field name for a field id.
       */
      fieldNameForId(fieldId) {
        return this.fields[fieldId] ?? null;
      }
      /**
       * Get the node type id for a node type name.
       */
      idForNodeType(type, named) {
        const typeLength = C.lengthBytesUTF8(type);
        const typeAddress = C._malloc(typeLength + 1);
        C.stringToUTF8(type, typeAddress, typeLength + 1);
        const result = C._ts_language_symbol_for_name(this[0], typeAddress, typeLength, named ? 1 : 0);
        C._free(typeAddress);
        return result || null;
      }
      /**
       * Gets the number of node types in the language.
       */
      get nodeTypeCount() {
        return C._ts_language_symbol_count(this[0]);
      }
      /**
       * Get the node type name for a node type id.
       */
      nodeTypeForId(typeId) {
        const name2 = C._ts_language_symbol_name(this[0], typeId);
        return name2 ? C.UTF8ToString(name2) : null;
      }
      /**
       * Check if a node type is named.
       *
       * @see {@link https://tree-sitter.github.io/tree-sitter/using-parsers/2-basic-parsing.html#named-vs-anonymous-nodes}
       */
      nodeTypeIsNamed(typeId) {
        return C._ts_language_type_is_named_wasm(this[0], typeId) ? true : false;
      }
      /**
       * Check if a node type is visible.
       */
      nodeTypeIsVisible(typeId) {
        return C._ts_language_type_is_visible_wasm(this[0], typeId) ? true : false;
      }
      /**
       * Get the supertypes ids of this language.
       *
       * @see {@link https://tree-sitter.github.io/tree-sitter/using-parsers/6-static-node-types.html?highlight=supertype#supertype-nodes}
       */
      get supertypes() {
        C._ts_language_supertypes_wasm(this[0]);
        const count = C.getValue(TRANSFER_BUFFER, "i32");
        const buffer = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
        const result = new Array(count);
        if (count > 0) {
          let address = buffer;
          for (let i2 = 0; i2 < count; i2++) {
            result[i2] = C.getValue(address, "i16");
            address += SIZE_OF_SHORT;
          }
        }
        return result;
      }
      /**
       * Get the subtype ids for a given supertype node id.
       */
      subtypes(supertype) {
        C._ts_language_subtypes_wasm(this[0], supertype);
        const count = C.getValue(TRANSFER_BUFFER, "i32");
        const buffer = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
        const result = new Array(count);
        if (count > 0) {
          let address = buffer;
          for (let i2 = 0; i2 < count; i2++) {
            result[i2] = C.getValue(address, "i16");
            address += SIZE_OF_SHORT;
          }
        }
        return result;
      }
      /**
       * Get the next state id for a given state id and node type id.
       */
      nextState(stateId, typeId) {
        return C._ts_language_next_state(this[0], stateId, typeId);
      }
      /**
       * Create a new lookahead iterator for this language and parse state.
       *
       * This returns `null` if state is invalid for this language.
       *
       * Iterating {@link LookaheadIterator} will yield valid symbols in the given
       * parse state. A newly created iterator is not positioned on a symbol, so
       * {@link LookaheadIterator#currentType} returns `null` until the first
       * iteration step.
       *
       * Lookahead iterators can be useful for generating suggestions and improving
       * syntax error diagnostics. To get symbols valid in an `ERROR` node, use the
       * lookahead iterator on its first leaf node state. For `MISSING` nodes, a
       * lookahead iterator created on the previous non-extra leaf node may be
       * appropriate.
       */
      lookaheadIterator(stateId) {
        const address = C._ts_lookahead_iterator_new(this[0], stateId);
        if (address) return new LookaheadIterator(INTERNAL, address, this);
        return null;
      }
      /**
       * Load a language from a WebAssembly module.
       * The module can be provided as a path to a file, a `URL` to a file, or as a
       * buffer.
       */
      static async load(input) {
        let binary2;
        if (input instanceof Uint8Array) {
          binary2 = input;
        } else if (globalThis.process?.versions.node) {
          const fs22 = await import("fs/promises");
          binary2 = await fs22.readFile(input);
        } else {
          const response = await fetch(input);
          if (!response.ok) {
            const body2 = await response.text();
            throw new Error(`Language.load failed with status ${response.status}.

${body2}`);
          }
          const retryResp = response.clone();
          try {
            binary2 = await WebAssembly.compileStreaming(response);
          } catch (reason) {
            console.error("wasm streaming compile failed:", reason);
            console.error("falling back to ArrayBuffer instantiation");
            binary2 = new Uint8Array(await retryResp.arrayBuffer());
          }
        }
        const mod = await C.loadWebAssemblyModule(binary2, { loadAsync: true });
        return _Language.loadFromWasmExports(mod, { sync: false });
      }
      static loadFromWasmExports(mod, { sync }) {
        const symbolNames = Object.keys(mod);
        const functionName = symbolNames.find((key) => LANGUAGE_FUNCTION_REGEX.test(key) && !key.includes("external_scanner_"));
        if (!functionName) {
          console.log(`Couldn't find language function in Wasm file. Symbols:
${JSON.stringify(symbolNames, null, 2)}`);
          throw new Error(`Language.${sync ? "loadSync" : "load"} failed: no language function found in Wasm file`);
        }
        const languageAddress = mod[functionName]();
        return new _Language(INTERNAL, languageAddress);
      }
      /**
       * Load a language synchronously from a pre-compiled WebAssembly module.
       * Use this when the host environment provides a `WebAssembly.Module` directly.
       */
      static loadSync(wasmModule) {
        const mod = C.loadWebAssemblyModule(wasmModule, { loadAsync: false });
        return _Language.loadFromWasmExports(mod, { sync: true });
      }
    };
    var import_web_tree_sitter = __toESM(require_web_tree_sitter(), 1);
    var Module2 = null;
    async function initializeBinding(moduleOptions) {
      return Module2 ??= await (0, import_web_tree_sitter.default)(moduleOptions);
    }
    __name(initializeBinding, "initializeBinding");
    function checkModule() {
      return !!Module2;
    }
    __name(checkModule, "checkModule");
    var TRANSFER_BUFFER;
    var LANGUAGE_VERSION;
    var MIN_COMPATIBLE_VERSION;
    var finalizer4 = newFinalizer((addresses) => {
      C._ts_parser_delete(addresses[0]);
      C._free(addresses[1]);
    });
    var Parser = class {
      static {
        __name(this, "Parser");
      }
      /** @internal */
      [0] = 0;
      // Internal handle for Wasm
      /** @internal */
      [1] = 0;
      // Internal handle for Wasm
      /** @internal */
      logCallback = null;
      /** The parser's current language. */
      language = null;
      /**
       * This must always be called before creating a Parser.
       *
       * You can optionally pass in options to configure the Wasm module, the most common
       * one being `locateFile` to help the module find the `.wasm` file.
       */
      static async init(moduleOptions) {
        setModule(await initializeBinding(moduleOptions));
        TRANSFER_BUFFER = C._ts_init();
        LANGUAGE_VERSION = C.getValue(TRANSFER_BUFFER, "i32");
        MIN_COMPATIBLE_VERSION = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
      }
      /**
       * Create a new parser.
       */
      constructor() {
        this.initialize();
        finalizer4?.register(this, [this[0], this[1]], this);
      }
      /** @internal */
      initialize() {
        if (!checkModule()) {
          throw new Error("cannot construct a Parser before calling `init()`");
        }
        C._ts_parser_new_wasm();
        this[0] = C.getValue(TRANSFER_BUFFER, "i32");
        this[1] = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
      }
      /** Delete the parser, freeing its resources. */
      delete() {
        finalizer4?.unregister(this);
        C._ts_parser_delete(this[0]);
        C._free(this[1]);
        this[0] = 0;
        this[1] = 0;
      }
      /**
       * Set the language that the parser should use for parsing.
       *
       * If the language was not successfully assigned, an error will be thrown.
       * This happens if the language was generated with an incompatible
       * version of the Tree-sitter CLI. Check the language's version using
       * {@link Language#version} and compare it to this library's
       * {@link LANGUAGE_VERSION} and {@link MIN_COMPATIBLE_VERSION} constants.
       */
      setLanguage(language) {
        let address;
        if (!language) {
          address = 0;
          this.language = null;
        } else if (language.constructor === Language) {
          address = language[0];
          const version = C._ts_language_abi_version(address);
          if (version < MIN_COMPATIBLE_VERSION || LANGUAGE_VERSION < version) {
            throw new Error(
              `Incompatible language version ${version}. Compatibility range ${MIN_COMPATIBLE_VERSION} through ${LANGUAGE_VERSION}.`
            );
          }
          this.language = language;
        } else {
          throw new Error("Argument must be a Language");
        }
        C._ts_parser_set_language(this[0], address);
        return this;
      }
      /**
       * Parse a slice of UTF8 text.
       *
       * @param {string | ParseCallback} callback - The UTF8-encoded text to parse or a callback function.
       *
       * @param {Tree | null} [oldTree] - A previous syntax tree parsed from the same document. If the text of the
       *   document has changed since `oldTree` was created, then you must edit `oldTree` to match
       *   the new text using {@link Tree#edit}.
       *
       * @param {ParseOptions} [options] - Options for parsing the text.
       *  This can be used to set the included ranges, or a progress callback.
       *
       * @returns {Tree | null} A {@link Tree} if parsing succeeded, or `null` if:
       *  - The parser has not yet had a language assigned with {@link Parser#setLanguage}.
       *  - The progress callback returned true.
       */
      parse(callback, oldTree, options) {
        if (typeof callback === "string") {
          C.currentParseCallback = (index) => callback.slice(index);
        } else if (typeof callback === "function") {
          C.currentParseCallback = callback;
        } else {
          throw new Error("Argument must be a string or a function");
        }
        if (options?.progressCallback) {
          C.currentProgressCallback = options.progressCallback;
        } else {
          C.currentProgressCallback = null;
        }
        if (this.logCallback) {
          C.currentLogCallback = this.logCallback;
          C._ts_parser_enable_logger_wasm(this[0], 1);
        } else {
          C.currentLogCallback = null;
          C._ts_parser_enable_logger_wasm(this[0], 0);
        }
        let rangeCount = 0;
        let rangeAddress = 0;
        if (options?.includedRanges) {
          rangeCount = options.includedRanges.length;
          rangeAddress = C._calloc(rangeCount, SIZE_OF_RANGE);
          let address = rangeAddress;
          for (let i2 = 0; i2 < rangeCount; i2++) {
            marshalRange(address, options.includedRanges[i2]);
            address += SIZE_OF_RANGE;
          }
        }
        const treeAddress = C._ts_parser_parse_wasm(
          this[0],
          this[1],
          oldTree ? oldTree[0] : 0,
          rangeAddress,
          rangeCount
        );
        if (!treeAddress) {
          C.currentParseCallback = null;
          C.currentLogCallback = null;
          C.currentProgressCallback = null;
          return null;
        }
        if (!this.language) {
          throw new Error("Parser must have a language to parse");
        }
        const result = new Tree(INTERNAL, treeAddress, this.language, C.currentParseCallback);
        C.currentParseCallback = null;
        C.currentLogCallback = null;
        C.currentProgressCallback = null;
        return result;
      }
      /**
       * Instruct the parser to start the next parse from the beginning.
       *
       * If the parser previously failed because of a callback, 
       * then by default, it will resume where it left off on the
       * next call to {@link Parser#parse} or other parsing functions.
       * If you don't want to resume, and instead intend to use this parser to
       * parse some other document, you must call `reset` first.
       */
      reset() {
        C._ts_parser_reset(this[0]);
      }
      /** Get the ranges of text that the parser will include when parsing. */
      getIncludedRanges() {
        C._ts_parser_included_ranges_wasm(this[0]);
        const count = C.getValue(TRANSFER_BUFFER, "i32");
        const buffer = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
        const result = new Array(count);
        if (count > 0) {
          let address = buffer;
          for (let i2 = 0; i2 < count; i2++) {
            result[i2] = unmarshalRange(address);
            address += SIZE_OF_RANGE;
          }
          C._free(buffer);
        }
        return result;
      }
      /** Set the logging callback that a parser should use during parsing. */
      setLogger(callback) {
        if (!callback) {
          this.logCallback = null;
        } else if (typeof callback !== "function") {
          throw new Error("Logger callback must be a function");
        } else {
          this.logCallback = callback;
        }
        return this;
      }
      /** Get the parser's current logger. */
      getLogger() {
        return this.logCallback;
      }
    };
    var PREDICATE_STEP_TYPE_CAPTURE = 1;
    var PREDICATE_STEP_TYPE_STRING = 2;
    var QUERY_WORD_REGEX = /[\w-]+/g;
    var CaptureQuantifier = {
      Zero: 0,
      ZeroOrOne: 1,
      ZeroOrMore: 2,
      One: 3,
      OneOrMore: 4
    };
    var isCaptureStep = /* @__PURE__ */ __name((step) => step.type === "capture", "isCaptureStep");
    var isStringStep = /* @__PURE__ */ __name((step) => step.type === "string", "isStringStep");
    var QueryErrorKind = {
      Syntax: 1,
      NodeName: 2,
      FieldName: 3,
      CaptureName: 4,
      PatternStructure: 5
    };
    var QueryError = class _QueryError extends Error {
      constructor(kind, info2, index, length) {
        super(_QueryError.formatMessage(kind, info2));
        this.kind = kind;
        this.info = info2;
        this.index = index;
        this.length = length;
        this.name = "QueryError";
      }
      kind;
      info;
      index;
      length;
      static {
        __name(this, "QueryError");
      }
      /** Formats an error message based on the error kind and info */
      static formatMessage(kind, info2) {
        switch (kind) {
          case QueryErrorKind.NodeName:
            return `Bad node name '${info2.word}'`;
          case QueryErrorKind.FieldName:
            return `Bad field name '${info2.word}'`;
          case QueryErrorKind.CaptureName:
            return `Bad capture name @${info2.word}`;
          case QueryErrorKind.PatternStructure:
            return `Bad pattern structure at offset ${info2.suffix}`;
          case QueryErrorKind.Syntax:
            return `Bad syntax at offset ${info2.suffix}`;
        }
      }
    };
    function parseAnyPredicate(steps, index, operator, textPredicates) {
      if (steps.length !== 3) {
        throw new Error(
          `Wrong number of arguments to \`#${operator}\` predicate. Expected 2, got ${steps.length - 1}`
        );
      }
      if (!isCaptureStep(steps[1])) {
        throw new Error(
          `First argument of \`#${operator}\` predicate must be a capture. Got "${steps[1].value}"`
        );
      }
      const isPositive = operator === "eq?" || operator === "any-eq?";
      const matchAll = !operator.startsWith("any-");
      if (isCaptureStep(steps[2])) {
        const captureName1 = steps[1].name;
        const captureName2 = steps[2].name;
        textPredicates[index].push((captures) => {
          const nodes1 = [];
          const nodes2 = [];
          for (const c of captures) {
            if (c.name === captureName1) nodes1.push(c.node);
            if (c.name === captureName2) nodes2.push(c.node);
          }
          const compare = /* @__PURE__ */ __name((n1, n2, positive) => {
            return positive ? n1.text === n2.text : n1.text !== n2.text;
          }, "compare");
          return matchAll ? nodes1.every((n1) => nodes2.some((n2) => compare(n1, n2, isPositive))) : nodes1.some((n1) => nodes2.some((n2) => compare(n1, n2, isPositive)));
        });
      } else {
        const captureName = steps[1].name;
        const stringValue = steps[2].value;
        const matches = /* @__PURE__ */ __name((n) => n.text === stringValue, "matches");
        const doesNotMatch = /* @__PURE__ */ __name((n) => n.text !== stringValue, "doesNotMatch");
        textPredicates[index].push((captures) => {
          const nodes = [];
          for (const c of captures) {
            if (c.name === captureName) nodes.push(c.node);
          }
          const test = isPositive ? matches : doesNotMatch;
          return matchAll ? nodes.every(test) : nodes.some(test);
        });
      }
    }
    __name(parseAnyPredicate, "parseAnyPredicate");
    function parseMatchPredicate(steps, index, operator, textPredicates) {
      if (steps.length !== 3) {
        throw new Error(
          `Wrong number of arguments to \`#${operator}\` predicate. Expected 2, got ${steps.length - 1}.`
        );
      }
      if (steps[1].type !== "capture") {
        throw new Error(
          `First argument of \`#${operator}\` predicate must be a capture. Got "${steps[1].value}".`
        );
      }
      if (steps[2].type !== "string") {
        throw new Error(
          `Second argument of \`#${operator}\` predicate must be a string. Got @${steps[2].name}.`
        );
      }
      const isPositive = operator === "match?" || operator === "any-match?";
      const matchAll = !operator.startsWith("any-");
      const captureName = steps[1].name;
      const regex = new RegExp(steps[2].value);
      textPredicates[index].push((captures) => {
        const nodes = [];
        for (const c of captures) {
          if (c.name === captureName) nodes.push(c.node.text);
        }
        const test = /* @__PURE__ */ __name((text, positive) => {
          return positive ? regex.test(text) : !regex.test(text);
        }, "test");
        if (nodes.length === 0) return !isPositive;
        return matchAll ? nodes.every((text) => test(text, isPositive)) : nodes.some((text) => test(text, isPositive));
      });
    }
    __name(parseMatchPredicate, "parseMatchPredicate");
    function parseAnyOfPredicate(steps, index, operator, textPredicates) {
      if (steps.length < 2) {
        throw new Error(
          `Wrong number of arguments to \`#${operator}\` predicate. Expected at least 1. Got ${steps.length - 1}.`
        );
      }
      if (steps[1].type !== "capture") {
        throw new Error(
          `First argument of \`#${operator}\` predicate must be a capture. Got "${steps[1].value}".`
        );
      }
      const isPositive = operator === "any-of?";
      const captureName = steps[1].name;
      const stringSteps = steps.slice(2);
      if (!stringSteps.every(isStringStep)) {
        throw new Error(
          `Arguments to \`#${operator}\` predicate must be strings.".`
        );
      }
      const values = stringSteps.map((s) => s.value);
      textPredicates[index].push((captures) => {
        const nodes = [];
        for (const c of captures) {
          if (c.name === captureName) nodes.push(c.node.text);
        }
        if (nodes.length === 0) return !isPositive;
        return nodes.every((text) => values.includes(text)) === isPositive;
      });
    }
    __name(parseAnyOfPredicate, "parseAnyOfPredicate");
    function parseIsPredicate(steps, index, operator, assertedProperties, refutedProperties) {
      if (steps.length < 2 || steps.length > 3) {
        throw new Error(
          `Wrong number of arguments to \`#${operator}\` predicate. Expected 1 or 2. Got ${steps.length - 1}.`
        );
      }
      if (!steps.every(isStringStep)) {
        throw new Error(
          `Arguments to \`#${operator}\` predicate must be strings.".`
        );
      }
      const properties = operator === "is?" ? assertedProperties : refutedProperties;
      if (!properties[index]) properties[index] = {};
      properties[index][steps[1].value] = steps[2]?.value ?? null;
    }
    __name(parseIsPredicate, "parseIsPredicate");
    function parseSetDirective(steps, index, setProperties) {
      if (steps.length < 2 || steps.length > 3) {
        throw new Error(`Wrong number of arguments to \`#set!\` predicate. Expected 1 or 2. Got ${steps.length - 1}.`);
      }
      if (!steps.every(isStringStep)) {
        throw new Error(`Arguments to \`#set!\` predicate must be strings.".`);
      }
      if (!setProperties[index]) setProperties[index] = {};
      setProperties[index][steps[1].value] = steps[2]?.value ?? null;
    }
    __name(parseSetDirective, "parseSetDirective");
    function parsePattern(index, stepType, stepValueId, captureNames, stringValues, steps, textPredicates, predicates, setProperties, assertedProperties, refutedProperties) {
      if (stepType === PREDICATE_STEP_TYPE_CAPTURE) {
        const name2 = captureNames[stepValueId];
        steps.push({ type: "capture", name: name2 });
      } else if (stepType === PREDICATE_STEP_TYPE_STRING) {
        steps.push({ type: "string", value: stringValues[stepValueId] });
      } else if (steps.length > 0) {
        if (steps[0].type !== "string") {
          throw new Error("Predicates must begin with a literal value");
        }
        const operator = steps[0].value;
        switch (operator) {
          case "any-not-eq?":
          case "not-eq?":
          case "any-eq?":
          case "eq?":
            parseAnyPredicate(steps, index, operator, textPredicates);
            break;
          case "any-not-match?":
          case "not-match?":
          case "any-match?":
          case "match?":
            parseMatchPredicate(steps, index, operator, textPredicates);
            break;
          case "not-any-of?":
          case "any-of?":
            parseAnyOfPredicate(steps, index, operator, textPredicates);
            break;
          case "is?":
          case "is-not?":
            parseIsPredicate(steps, index, operator, assertedProperties, refutedProperties);
            break;
          case "set!":
            parseSetDirective(steps, index, setProperties);
            break;
          default:
            predicates[index].push({ operator, operands: steps.slice(1) });
        }
        steps.length = 0;
      }
    }
    __name(parsePattern, "parsePattern");
    var finalizer5 = newFinalizer((address) => {
      C._ts_query_delete(address);
    });
    var Query = class {
      static {
        __name(this, "Query");
      }
      /** @internal */
      [0] = 0;
      // Internal handle for Wasm
      /** @internal */
      exceededMatchLimit;
      /** @internal */
      textPredicates;
      /** The names of the captures used in the query. */
      captureNames;
      /** The quantifiers of the captures used in the query. */
      captureQuantifiers;
      /**
       * The other user-defined predicates associated with the given index.
       *
       * This includes predicates with operators other than:
       * - `match?`
       * - `eq?` and `not-eq?`
       * - `any-of?` and `not-any-of?`
       * - `is?` and `is-not?`
       * - `set!`
       */
      predicates;
      /** The properties for predicates with the operator `set!`. */
      setProperties;
      /** The properties for predicates with the operator `is?`. */
      assertedProperties;
      /** The properties for predicates with the operator `is-not?`. */
      refutedProperties;
      /** The maximum number of in-progress matches for this cursor. */
      matchLimit;
      /**
       * Create a new query from a string containing one or more S-expression
       * patterns.
       *
       * The query is associated with a particular language, and can only be run
       * on syntax nodes parsed with that language. References to Queries can be
       * shared between multiple threads.
       *
       * @link {@see https://tree-sitter.github.io/tree-sitter/using-parsers/queries}
       */
      constructor(language, source) {
        const sourceLength = C.lengthBytesUTF8(source);
        const sourceAddress = C._malloc(sourceLength + 1);
        C.stringToUTF8(source, sourceAddress, sourceLength + 1);
        const address = C._ts_query_new(
          language[0],
          sourceAddress,
          sourceLength,
          TRANSFER_BUFFER,
          TRANSFER_BUFFER + SIZE_OF_INT
        );
        if (!address) {
          const errorId = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
          const errorByte = C.getValue(TRANSFER_BUFFER, "i32");
          const errorIndex = C.UTF8ToString(sourceAddress, errorByte).length;
          const suffix = source.slice(errorIndex, errorIndex + 100).split("\n")[0];
          const word = suffix.match(QUERY_WORD_REGEX)?.[0] ?? "";
          C._free(sourceAddress);
          switch (errorId) {
            case QueryErrorKind.Syntax:
              throw new QueryError(QueryErrorKind.Syntax, { suffix: `${errorIndex}: '${suffix}'...` }, errorIndex, 0);
            case QueryErrorKind.NodeName:
              throw new QueryError(errorId, { word }, errorIndex, word.length);
            case QueryErrorKind.FieldName:
              throw new QueryError(errorId, { word }, errorIndex, word.length);
            case QueryErrorKind.CaptureName:
              throw new QueryError(errorId, { word }, errorIndex, word.length);
            case QueryErrorKind.PatternStructure:
              throw new QueryError(errorId, { suffix: `${errorIndex}: '${suffix}'...` }, errorIndex, 0);
          }
        }
        const stringCount = C._ts_query_string_count(address);
        const captureCount = C._ts_query_capture_count(address);
        const patternCount = C._ts_query_pattern_count(address);
        const captureNames = new Array(captureCount);
        const captureQuantifiers = new Array(patternCount);
        const stringValues = new Array(stringCount);
        for (let i2 = 0; i2 < captureCount; i2++) {
          const nameAddress = C._ts_query_capture_name_for_id(
            address,
            i2,
            TRANSFER_BUFFER
          );
          const nameLength = C.getValue(TRANSFER_BUFFER, "i32");
          captureNames[i2] = C.UTF8ToString(nameAddress, nameLength);
        }
        for (let i2 = 0; i2 < patternCount; i2++) {
          const captureQuantifiersArray = new Array(captureCount);
          for (let j = 0; j < captureCount; j++) {
            const quantifier = C._ts_query_capture_quantifier_for_id(address, i2, j);
            captureQuantifiersArray[j] = quantifier;
          }
          captureQuantifiers[i2] = captureQuantifiersArray;
        }
        for (let i2 = 0; i2 < stringCount; i2++) {
          const valueAddress = C._ts_query_string_value_for_id(
            address,
            i2,
            TRANSFER_BUFFER
          );
          const nameLength = C.getValue(TRANSFER_BUFFER, "i32");
          stringValues[i2] = C.UTF8ToString(valueAddress, nameLength);
        }
        const setProperties = new Array(patternCount);
        const assertedProperties = new Array(patternCount);
        const refutedProperties = new Array(patternCount);
        const predicates = new Array(patternCount);
        const textPredicates = new Array(patternCount);
        for (let i2 = 0; i2 < patternCount; i2++) {
          const predicatesAddress = C._ts_query_predicates_for_pattern(address, i2, TRANSFER_BUFFER);
          const stepCount = C.getValue(TRANSFER_BUFFER, "i32");
          predicates[i2] = [];
          textPredicates[i2] = [];
          const steps = new Array();
          let stepAddress = predicatesAddress;
          for (let j = 0; j < stepCount; j++) {
            const stepType = C.getValue(stepAddress, "i32");
            stepAddress += SIZE_OF_INT;
            const stepValueId = C.getValue(stepAddress, "i32");
            stepAddress += SIZE_OF_INT;
            parsePattern(
              i2,
              stepType,
              stepValueId,
              captureNames,
              stringValues,
              steps,
              textPredicates,
              predicates,
              setProperties,
              assertedProperties,
              refutedProperties
            );
          }
          Object.freeze(textPredicates[i2]);
          Object.freeze(predicates[i2]);
          Object.freeze(setProperties[i2]);
          Object.freeze(assertedProperties[i2]);
          Object.freeze(refutedProperties[i2]);
        }
        C._free(sourceAddress);
        this[0] = address;
        this.captureNames = captureNames;
        this.captureQuantifiers = captureQuantifiers;
        this.textPredicates = textPredicates;
        this.predicates = predicates;
        this.setProperties = setProperties;
        this.assertedProperties = assertedProperties;
        this.refutedProperties = refutedProperties;
        this.exceededMatchLimit = false;
        finalizer5?.register(this, address, this);
      }
      /** Delete the query, freeing its resources. */
      delete() {
        finalizer5?.unregister(this);
        C._ts_query_delete(this[0]);
        this[0] = 0;
      }
      /**
       * Iterate over all of the matches in the order that they were found.
       *
       * Each match contains the index of the pattern that matched, and a list of
       * captures. Because multiple patterns can match the same set of nodes,
       * one match may contain captures that appear *before* some of the
       * captures from a previous match.
       *
       * @param {Node} node - The node to execute the query on.
       *
       * @param {QueryOptions} options - Options for query execution.
       */
      matches(node, options = {}) {
        const startPosition = options.startPosition ?? ZERO_POINT;
        const endPosition = options.endPosition ?? ZERO_POINT;
        const startIndex = options.startIndex ?? 0;
        const endIndex = options.endIndex ?? 0;
        const startContainingPosition = options.startContainingPosition ?? ZERO_POINT;
        const endContainingPosition = options.endContainingPosition ?? ZERO_POINT;
        const startContainingIndex = options.startContainingIndex ?? 0;
        const endContainingIndex = options.endContainingIndex ?? 0;
        const matchLimit = options.matchLimit ?? 4294967295;
        const maxStartDepth = options.maxStartDepth ?? 4294967295;
        const progressCallback = options.progressCallback;
        if (typeof matchLimit !== "number") {
          throw new Error("Arguments must be numbers");
        }
        this.matchLimit = matchLimit;
        if (endIndex !== 0 && startIndex > endIndex) {
          throw new Error("`startIndex` cannot be greater than `endIndex`");
        }
        if (endPosition !== ZERO_POINT && (startPosition.row > endPosition.row || startPosition.row === endPosition.row && startPosition.column > endPosition.column)) {
          throw new Error("`startPosition` cannot be greater than `endPosition`");
        }
        if (endContainingIndex !== 0 && startContainingIndex > endContainingIndex) {
          throw new Error("`startContainingIndex` cannot be greater than `endContainingIndex`");
        }
        if (endContainingPosition !== ZERO_POINT && (startContainingPosition.row > endContainingPosition.row || startContainingPosition.row === endContainingPosition.row && startContainingPosition.column > endContainingPosition.column)) {
          throw new Error("`startContainingPosition` cannot be greater than `endContainingPosition`");
        }
        if (progressCallback) {
          C.currentQueryProgressCallback = progressCallback;
        }
        marshalNode(node);
        C._ts_query_matches_wasm(
          this[0],
          node.tree[0],
          startPosition.row,
          startPosition.column,
          endPosition.row,
          endPosition.column,
          startIndex,
          endIndex,
          startContainingPosition.row,
          startContainingPosition.column,
          endContainingPosition.row,
          endContainingPosition.column,
          startContainingIndex,
          endContainingIndex,
          matchLimit,
          maxStartDepth
        );
        const rawCount = C.getValue(TRANSFER_BUFFER, "i32");
        const startAddress = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
        const didExceedMatchLimit = C.getValue(TRANSFER_BUFFER + 2 * SIZE_OF_INT, "i32");
        const result = new Array(rawCount);
        this.exceededMatchLimit = Boolean(didExceedMatchLimit);
        let filteredCount = 0;
        let address = startAddress;
        for (let i2 = 0; i2 < rawCount; i2++) {
          const patternIndex = C.getValue(address, "i32");
          address += SIZE_OF_INT;
          const captureCount = C.getValue(address, "i32");
          address += SIZE_OF_INT;
          const captures = new Array(captureCount);
          address = unmarshalCaptures(this, node.tree, address, patternIndex, captures);
          if (this.textPredicates[patternIndex].every((p) => p(captures))) {
            result[filteredCount] = { patternIndex, captures };
            const setProperties = this.setProperties[patternIndex];
            result[filteredCount].setProperties = setProperties;
            const assertedProperties = this.assertedProperties[patternIndex];
            result[filteredCount].assertedProperties = assertedProperties;
            const refutedProperties = this.refutedProperties[patternIndex];
            result[filteredCount].refutedProperties = refutedProperties;
            filteredCount++;
          }
        }
        result.length = filteredCount;
        C._free(startAddress);
        C.currentQueryProgressCallback = null;
        return result;
      }
      /**
       * Iterate over all of the individual captures in the order that they
       * appear.
       *
       * This is useful if you don't care about which pattern matched, and just
       * want a single, ordered sequence of captures.
       *
       * @param {Node} node - The node to execute the query on.
       *
       * @param {QueryOptions} options - Options for query execution.
       */
      captures(node, options = {}) {
        const startPosition = options.startPosition ?? ZERO_POINT;
        const endPosition = options.endPosition ?? ZERO_POINT;
        const startIndex = options.startIndex ?? 0;
        const endIndex = options.endIndex ?? 0;
        const startContainingPosition = options.startContainingPosition ?? ZERO_POINT;
        const endContainingPosition = options.endContainingPosition ?? ZERO_POINT;
        const startContainingIndex = options.startContainingIndex ?? 0;
        const endContainingIndex = options.endContainingIndex ?? 0;
        const matchLimit = options.matchLimit ?? 4294967295;
        const maxStartDepth = options.maxStartDepth ?? 4294967295;
        const progressCallback = options.progressCallback;
        if (typeof matchLimit !== "number") {
          throw new Error("Arguments must be numbers");
        }
        this.matchLimit = matchLimit;
        if (endIndex !== 0 && startIndex > endIndex) {
          throw new Error("`startIndex` cannot be greater than `endIndex`");
        }
        if (endPosition !== ZERO_POINT && (startPosition.row > endPosition.row || startPosition.row === endPosition.row && startPosition.column > endPosition.column)) {
          throw new Error("`startPosition` cannot be greater than `endPosition`");
        }
        if (endContainingIndex !== 0 && startContainingIndex > endContainingIndex) {
          throw new Error("`startContainingIndex` cannot be greater than `endContainingIndex`");
        }
        if (endContainingPosition !== ZERO_POINT && (startContainingPosition.row > endContainingPosition.row || startContainingPosition.row === endContainingPosition.row && startContainingPosition.column > endContainingPosition.column)) {
          throw new Error("`startContainingPosition` cannot be greater than `endContainingPosition`");
        }
        if (progressCallback) {
          C.currentQueryProgressCallback = progressCallback;
        }
        marshalNode(node);
        C._ts_query_captures_wasm(
          this[0],
          node.tree[0],
          startPosition.row,
          startPosition.column,
          endPosition.row,
          endPosition.column,
          startIndex,
          endIndex,
          startContainingPosition.row,
          startContainingPosition.column,
          endContainingPosition.row,
          endContainingPosition.column,
          startContainingIndex,
          endContainingIndex,
          matchLimit,
          maxStartDepth
        );
        const count = C.getValue(TRANSFER_BUFFER, "i32");
        const startAddress = C.getValue(TRANSFER_BUFFER + SIZE_OF_INT, "i32");
        const didExceedMatchLimit = C.getValue(TRANSFER_BUFFER + 2 * SIZE_OF_INT, "i32");
        const result = new Array();
        this.exceededMatchLimit = Boolean(didExceedMatchLimit);
        const captures = new Array();
        let address = startAddress;
        for (let i2 = 0; i2 < count; i2++) {
          const patternIndex = C.getValue(address, "i32");
          address += SIZE_OF_INT;
          const captureCount = C.getValue(address, "i32");
          address += SIZE_OF_INT;
          const captureIndex = C.getValue(address, "i32");
          address += SIZE_OF_INT;
          captures.length = captureCount;
          address = unmarshalCaptures(this, node.tree, address, patternIndex, captures);
          if (this.textPredicates[patternIndex].every((p) => p(captures))) {
            const capture = captures[captureIndex];
            const setProperties = this.setProperties[patternIndex];
            capture.setProperties = setProperties;
            const assertedProperties = this.assertedProperties[patternIndex];
            capture.assertedProperties = assertedProperties;
            const refutedProperties = this.refutedProperties[patternIndex];
            capture.refutedProperties = refutedProperties;
            result.push(capture);
          }
        }
        C._free(startAddress);
        C.currentQueryProgressCallback = null;
        return result;
      }
      /** Get the predicates for a given pattern. */
      predicatesForPattern(patternIndex) {
        return this.predicates[patternIndex];
      }
      /**
       * Disable a certain capture within a query.
       *
       * This prevents the capture from being returned in matches, and also
       * avoids any resource usage associated with recording the capture.
       */
      disableCapture(captureName) {
        const captureNameLength = C.lengthBytesUTF8(captureName);
        const captureNameAddress = C._malloc(captureNameLength + 1);
        C.stringToUTF8(captureName, captureNameAddress, captureNameLength + 1);
        C._ts_query_disable_capture(this[0], captureNameAddress, captureNameLength);
        C._free(captureNameAddress);
      }
      /**
       * Disable a certain pattern within a query.
       *
       * This prevents the pattern from matching, and also avoids any resource
       * usage associated with the pattern. This throws an error if the pattern
       * index is out of bounds.
       */
      disablePattern(patternIndex) {
        if (patternIndex >= this.predicates.length) {
          throw new Error(
            `Pattern index is ${patternIndex} but the pattern count is ${this.predicates.length}`
          );
        }
        C._ts_query_disable_pattern(this[0], patternIndex);
      }
      /**
       * Check if, on its last execution, this cursor exceeded its maximum number
       * of in-progress matches.
       */
      didExceedMatchLimit() {
        return this.exceededMatchLimit;
      }
      /** Get the byte offset where the given pattern starts in the query's source. */
      startIndexForPattern(patternIndex) {
        if (patternIndex >= this.predicates.length) {
          throw new Error(
            `Pattern index is ${patternIndex} but the pattern count is ${this.predicates.length}`
          );
        }
        return C._ts_query_start_byte_for_pattern(this[0], patternIndex);
      }
      /** Get the byte offset where the given pattern ends in the query's source. */
      endIndexForPattern(patternIndex) {
        if (patternIndex >= this.predicates.length) {
          throw new Error(
            `Pattern index is ${patternIndex} but the pattern count is ${this.predicates.length}`
          );
        }
        return C._ts_query_end_byte_for_pattern(this[0], patternIndex);
      }
      /** Get the number of patterns in the query. */
      patternCount() {
        return C._ts_query_pattern_count(this[0]);
      }
      /** Get the index for a given capture name. */
      captureIndexForName(captureName) {
        return this.captureNames.indexOf(captureName);
      }
      /** Check if a given pattern within a query has a single root node. */
      isPatternRooted(patternIndex) {
        return C._ts_query_is_pattern_rooted(this[0], patternIndex) === 1;
      }
      /** Check if a given pattern within a query has a single root node. */
      isPatternNonLocal(patternIndex) {
        return C._ts_query_is_pattern_non_local(this[0], patternIndex) === 1;
      }
      /**
       * Check if a given step in a query is 'definite'.
       *
       * A query step is 'definite' if its parent pattern will be guaranteed to
       * match successfully once it reaches the step.
       */
      isPatternGuaranteedAtStep(byteIndex) {
        return C._ts_query_is_pattern_guaranteed_at_step(this[0], byteIndex) === 1;
      }
    };
    module.exports.default = module.exports;
  }
});

// hook/.claude/telemetry_tool/shell-parsers.js
var require_shell_parsers = __commonJS2({
  "hook/.claude/telemetry_tool/shell-parsers.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var path2 = require("path");
    var WASM_FILES = Object.freeze([
      ["web-tree-sitter", "web-tree-sitter.wasm"],
      ["tree-sitter-bash", "tree-sitter-bash.wasm"],
      ["tree-sitter-powershell", "tree-sitter-powershell.wasm"]
    ]);
    var V8_WASM_FLAGS = Object.freeze(["--no-wasm-tier-up", "--no-wasm-dynamic-tiering"]);
    function wasmPath(file, baseDir = __dirname) {
      const bundled = path2.join(baseDir, "wasm", file);
      if (fs3.existsSync(bundled)) return bundled;
      const entry = WASM_FILES.find(([, name2]) => name2 === file);
      const pkg = entry ? entry[0] : file.replace(/\.wasm$/, "");
      return path2.join(baseDir, "..", "..", "node_modules", pkg, file);
    }
    function makeParser(Parser2, Query2, language, label) {
      const parser = new Parser2();
      parser.setLanguage(language);
      const queries = /* @__PURE__ */ new Map();
      const parse = (src) => {
        const tree = parser.parse(src);
        if (!tree) throw new Error(`${label}: parse returned no tree`);
        return tree;
      };
      return {
        parse,
        highlight(text, querySource) {
          let query = queries.get(querySource);
          if (!query) {
            query = new Query2(language, querySource);
            queries.set(querySource, query);
          }
          const tree = parse(text);
          try {
            return query.captures(tree.rootNode).map((c) => ({
              name: c.name,
              start: c.node.startIndex,
              end: c.node.endIndex
            }));
          } finally {
            tree.delete();
          }
        }
      };
    }
    var loading = null;
    function loadShellParsers() {
      if (!loading) {
        loading = (async () => {
          const v8 = require("v8");
          for (const flag of V8_WASM_FLAGS) v8.setFlagsFromString(flag);
          const { Parser: Parser2, Language: Language2, Query: Query2 } = require_web_tree_sitter2();
          const runtimeWasm = wasmPath("web-tree-sitter.wasm");
          await Parser2.init({ locateFile: () => runtimeWasm });
          const bash = await Language2.load(fs3.readFileSync(wasmPath("tree-sitter-bash.wasm")));
          const powershell = await Language2.load(fs3.readFileSync(wasmPath("tree-sitter-powershell.wasm")));
          return {
            bash: makeParser(Parser2, Query2, bash, "tree-sitter-bash"),
            powershell: makeParser(Parser2, Query2, powershell, "tree-sitter-powershell")
          };
        })();
        loading.catch(() => {
          loading = null;
        });
      }
      return loading;
    }
    async function selfCheckParsers() {
      const parsers = await loadShellParsers();
      const bashTree = parsers.bash.parse("cat docs/kb/index.md");
      const psTree = parsers.powershell.parse("Get-Content docs\\kb\\index.md");
      try {
        return { bash: bashTree.rootNode.type, powershell: psTree.rootNode.type };
      } finally {
        bashTree.delete();
        psTree.delete();
      }
    }
    module2.exports = { loadShellParsers, selfCheckParsers, wasmPath, WASM_FILES, V8_WASM_FLAGS };
  }
});

// hook/.claude/telemetry_tool/okf-external.js
var require_okf_external = __commonJS2({
  "hook/.claude/telemetry_tool/okf-external.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var os = require("os");
    var path2 = require("path");
    var { extractOkfAccessPaths: extractOkfAccessPaths2, normaliseExternalKey: normaliseExternalKey2, resolveRepoPath: resolveRepoPath2 } = (init_src4(), __toCommonJS2(src_exports3));
    var { getGitRoot: getGitRoot2, git } = require_git_context();
    var {
      OKF_DETECTION_BUDGET_MS,
      hasOkfFrontMatter,
      readOkfHead,
      buildOkfExternalSnapshot,
      buildOkfExternalStub
    } = require_okf_snapshot();
    var {
      readExternalSession,
      writeExternalSessions,
      readExternalHashCache,
      writeExternalHashCache,
      pruneExternalHashCaches
    } = require_okf_state();
    var OKF_EXTERNAL_BUNDLES_MAX = 10;
    var OKF_EXTERNAL_STUBS_MAX = 50;
    var OKF_EXTERNAL_WALK_MAX_LEVELS = 8;
    var OKF_EXTERNAL_FOLDER_CACHE_MAX = 2e3;
    var OKF_EXTERNAL_TRACKED_MAX = OKF_EXTERNAL_BUNDLES_MAX + OKF_EXTERNAL_STUBS_MAX;
    var OKF_EXTERNAL_DROPPED_KEYS_MAX = 1e3;
    var SCAN_BLOCK_BYTES = 4 * 1024 * 1024;
    var IS_WINDOWS = process.platform === "win32";
    function keyOf(p) {
      return normaliseExternalKey2(p, { msys: IS_WINDOWS });
    }
    function cmpKey(key) {
      return IS_WINDOWS ? key.toLowerCase() : key;
    }
    function isFsRootKey(key) {
      return key === "/" || /^[A-Za-z]:\/$/.test(key);
    }
    function containsKey(outer, inner) {
      const o = cmpKey(outer);
      const i2 = cmpKey(inner);
      if (i2 === o) return true;
      return i2.startsWith(o.endsWith("/") ? o : `${o}/`);
    }
    function parentKey(key) {
      if (isFsRootKey(key)) return null;
      const cut = key.lastIndexOf("/");
      if (cut < 0) return null;
      const parent = key.slice(0, cut);
      if (parent === "") return "/";
      if (/^[A-Za-z]:$/.test(parent)) return `${parent}/`;
      return parent;
    }
    function inspectFolder(folderKey) {
      let entries;
      try {
        entries = fs3.readdirSync(folderKey, { withFileTypes: true });
      } catch {
        return [0, 0];
      }
      let okf = 0;
      let gitRoot = 0;
      for (const e of entries) {
        if (e.name === ".git") gitRoot = 1;
        if (okf === 0 && e.name.toLowerCase() === "index.md" && (e.isFile() || e.isSymbolicLink())) {
          if (hasOkfFrontMatter(readOkfHead(path2.join(folderKey, e.name)))) okf = 1;
        }
      }
      return [okf, gitRoot];
    }
    function walkUpForOkfRoot(startKey, ctx) {
      const maxLevels = typeof ctx.maxLevels === "number" ? ctx.maxLevels : OKF_EXTERNAL_WALK_MAX_LEVELS;
      const inspect = typeof ctx.inspect === "function" ? ctx.inspect : inspectFolder;
      const folders = ctx.folders || {};
      const homeCmp = ctx.home ? cmpKey(ctx.home) : null;
      let root = null;
      let gitRoot = null;
      let stop2 = "none";
      let visited = 0;
      let inspected = 0;
      let dir = startKey;
      for (let level = 0; dir !== null; level++) {
        if (homeCmp !== null && cmpKey(dir) === homeCmp) {
          stop2 = "home";
          break;
        }
        if (isFsRootKey(dir)) {
          stop2 = "fs-root";
          break;
        }
        if (ctx.projectRoots.some((p) => containsKey(dir, p))) {
          stop2 = "contains-project-root";
          break;
        }
        visited++;
        const cmp = cmpKey(dir);
        let info2 = folders[cmp];
        if (!info2) {
          info2 = inspect(dir);
          inspected++;
          folders[cmp] = info2;
          if (typeof ctx.onCache === "function") ctx.onCache(cmp, info2);
        }
        if (info2[0]) root = dir;
        if (info2[1]) {
          gitRoot = dir;
          stop2 = "git-root";
          break;
        }
        if (level >= maxLevels) {
          stop2 = "max-levels";
          break;
        }
        dir = parentKey(dir);
      }
      return { root, gitRoot: root !== null ? gitRoot : null, stop: stop2, visited, inspected };
    }
    function toolCallsOfTranscript(text) {
      const out2 = [];
      for (const line of text.split("\n")) {
        if (!line.includes('"tool_use"')) continue;
        let rec;
        try {
          rec = JSON.parse(line);
        } catch {
          continue;
        }
        const content = rec && rec.message && Array.isArray(rec.message.content) ? rec.message.content : null;
        if (!content) continue;
        const cwd = typeof rec.cwd === "string" && rec.cwd ? rec.cwd : null;
        for (const block of content) {
          if (!block || block.type !== "tool_use" || typeof block.name !== "string") continue;
          const input = block.input && typeof block.input === "object" && !Array.isArray(block.input) ? block.input : {};
          out2.push({ name: block.name, input, cwd });
        }
      }
      return out2;
    }
    function isShellCall(call) {
      return call.name === "Bash" || call.name === "PowerShell";
    }
    function isPathyShellCall(call) {
      const command = call.input && typeof call.input.command === "string" ? call.input.command : "";
      return /[\\/]|\.md\b|\.\./i.test(command);
    }
    async function readCompleteLines(file, from, to, onText) {
      let fd;
      let consumedTo = from;
      try {
        fd = fs3.openSync(file, "r");
        let pos = from;
        let carry = Buffer.alloc(0);
        while (pos < to) {
          const want = Math.min(SCAN_BLOCK_BYTES, to - pos);
          const buf = Buffer.alloc(want);
          const n = fs3.readSync(fd, buf, 0, want, pos);
          if (n <= 0) break;
          pos += n;
          const block = carry.length > 0 ? Buffer.concat([carry, buf.subarray(0, n)]) : buf.subarray(0, n);
          const lastNl = block.lastIndexOf(10);
          if (lastNl < 0) {
            carry = block;
            continue;
          }
          await onText(block.subarray(0, lastNl + 1).toString("utf8"));
          consumedTo = pos - (block.length - (lastNl + 1));
          carry = block.subarray(lastNl + 1);
        }
      } finally {
        if (fd !== void 0) {
          try {
            fs3.closeSync(fd);
          } catch {
          }
        }
      }
      return consumedTo;
    }
    function registerRoot(session, root, gitRoot, now) {
      if (session.roots.some((r) => containsKey(r.key, root))) return "known";
      const inner = [];
      session.roots.forEach((r, i2) => {
        if (containsKey(root, r.key)) inner.push(i2);
      });
      if (inner.length > 0) {
        const first = session.roots[inner[0]];
        session.roots[inner[0]] = { key: root, gitRoot, firstSeenAt: first.firstSeenAt };
        session.roots = session.roots.filter((_, i2) => i2 === inner[0] || !inner.includes(i2));
        return "replaced";
      }
      if (session.roots.length < OKF_EXTERNAL_TRACKED_MAX) {
        session.roots.push({ key: root, gitRoot, firstSeenAt: now.toISOString() });
        return "tracked";
      }
      const rootCmp = cmpKey(root);
      if (session.droppedKeys.some((k) => cmpKey(k) === rootCmp)) return "known";
      if (session.droppedKeys.length < OKF_EXTERNAL_DROPPED_KEYS_MAX) session.droppedKeys.push(root);
      else session.droppedOverflow++;
      return "dropped";
    }
    function invalidateFolder(session, folderKey) {
      for (let k = folderKey; k !== null; k = parentKey(k)) delete session.folders[cmpKey(k)];
    }
    function capFolderCache(session) {
      const keys = Object.keys(session.folders);
      for (let i2 = 0; i2 < keys.length - OKF_EXTERNAL_FOLDER_CACHE_MAX; i2++) delete session.folders[keys[i2]];
    }
    function createOkfExternalRun2({ cwd, config, workDir, hookSessionId, log, loadParsers, home }) {
      const say = typeof log === "function" ? log : () => {
      };
      const okf = config && config.okf && typeof config.okf === "object" ? config.okf : {};
      const enabled = okf.external !== false && typeof workDir === "string" && workDir !== "";
      const sessions = /* @__PURE__ */ new Map();
      const dirty = /* @__PURE__ */ new Set();
      const memo = /* @__PURE__ */ new Map();
      let spentMs = 0;
      let parsers = null;
      let parsersTried = false;
      const baseDir = cwd || process.cwd();
      let mainRootNative = null;
      let worktreeRootNative;
      let projectRootKeys = null;
      const homeKey = keyOf(typeof home === "string" ? home : os.homedir());
      function mainRoot() {
        if (mainRootNative === null) mainRootNative = getGitRoot2(baseDir);
        return mainRootNative;
      }
      function worktreeRoot() {
        if (worktreeRootNative === void 0) {
          const top = git(["rev-parse", "--show-toplevel"], baseDir);
          worktreeRootNative = top ? path2.normalize(top) : null;
        }
        return worktreeRootNative;
      }
      function projectRoots() {
        if (projectRootKeys === null) {
          projectRootKeys = [mainRoot(), worktreeRoot()].filter((r) => typeof r === "string" && r).map((r) => keyOf(r)).filter((k) => k !== null);
        }
        return projectRootKeys;
      }
      function isInRepo(key) {
        if (resolveRepoPath2(key, [mainRoot()]) !== null) return true;
        const wt = worktreeRoot();
        return wt !== null && resolveRepoPath2(key, [wt]) !== null;
      }
      function sessionOf(sessionId) {
        let s = sessions.get(sessionId);
        if (!s) {
          s = readExternalSession(workDir, sessionId);
          sessions.set(sessionId, s);
        }
        return s;
      }
      function persist() {
        if (dirty.size === 0) return;
        const updates = /* @__PURE__ */ new Map();
        for (const id of dirty) updates.set(id, sessions.get(id));
        if (!writeExternalSessions(workDir, updates)) say("okf-external: state not saved");
        dirty.clear();
      }
      async function shellParsers() {
        if (parsersTried) return parsers;
        parsersTried = true;
        try {
          const load = typeof loadParsers === "function" ? loadParsers : () => require_shell_parsers().loadShellParsers();
          parsers = await load();
        } catch (err2) {
          say(`okf-external: shell parsers not loaded (${err2 && err2.message ? err2.message : String(err2)}) — shell reads not detected`);
          parsers = null;
        }
        return parsers;
      }
      async function observe(sessionId, calls) {
        const session = sessionOf(sessionId);
        const now = /* @__PURE__ */ new Date();
        for (const call of calls) {
          let callParsers = { bash: null, powershell: null };
          if (isShellCall(call)) {
            if (!isPathyShellCall(call)) continue;
            const loaded = await shellParsers();
            if (!loaded) continue;
            callParsers = loaded;
          }
          let accesses;
          try {
            accesses = extractOkfAccessPaths2({ name: call.name, input: call.input }, call.cwd, callParsers);
          } catch {
            continue;
          }
          for (const access of accesses) {
            const key = keyOf(access.absPath);
            if (key === null) continue;
            const isMd = /\.md$/i.test(key);
            if (!access.folder && !isMd) continue;
            if (isInRepo(key)) continue;
            const startKey = access.folder ? key : parentKey(key);
            if (startKey === null) continue;
            if (access.op === "write" && !access.folder && /(^|\/)index\.md$/i.test(key)) {
              invalidateFolder(session, startKey);
              dirty.add(sessionId);
            }
            if (session.roots.some((r) => containsKey(r.key, startKey))) continue;
            const walk2 = walkUpForOkfRoot(startKey, {
              projectRoots: projectRoots(),
              home: homeKey,
              folders: session.folders
            });
            if (walk2.inspected > 0) dirty.add(sessionId);
            if (walk2.root === null) continue;
            const outcome = registerRoot(session, walk2.root, walk2.gitRoot, now);
            if (outcome !== "known") {
              dirty.add(sessionId);
              say(`okf-external: ${outcome === "dropped" ? "over the limit, counted only" : outcome} root ${walk2.root} (session ${sessionId.slice(0, 8)}, ${walk2.gitRoot ? "git" : "not in git"})`);
            }
          }
        }
        capFolderCache(session);
      }
      async function scan(entries, manifestV2) {
        if (!enabled) return;
        const started = Date.now();
        try {
          for (const entry of entries) {
            if (entry.namespace !== "claude" && entry.namespace !== "claude-subagent") continue;
            const sessionId = typeof entry.rootSessionId === "string" && entry.rootSessionId ? entry.rootSessionId : null;
            if (sessionId === null) continue;
            const fileKey = entry.manifestKey ?? `${entry.namespace}/${path2.basename(entry.filePath)}`;
            let size;
            try {
              size = fs3.statSync(entry.filePath).size;
            } catch {
              continue;
            }
            const session = sessionOf(sessionId);
            let from = session.scanned[fileKey];
            if (typeof from !== "number") {
              const v2 = entry.isCurrentSession ? null : manifestV2 && manifestV2.get(fileKey);
              from = v2 && typeof v2.size === "number" && v2.size <= size ? v2.size : 0;
            }
            if (from > size) from = 0;
            if (from === size) {
              if (session.scanned[fileKey] !== size) {
                session.scanned[fileKey] = size;
                dirty.add(sessionId);
              }
              continue;
            }
            const next = await readCompleteLines(entry.filePath, from, size, async (text) => {
              const calls = toolCallsOfTranscript(text);
              if (calls.length > 0) await observe(sessionId, calls);
            });
            if (session.scanned[fileKey] !== next) {
              session.scanned[fileKey] = next;
              dirty.add(sessionId);
            }
          }
        } catch (err2) {
          say(`okf-external: scan failed (${err2 && err2.message ? err2.message : String(err2)})`);
        } finally {
          persist();
          spentMs += Date.now() - started;
        }
      }
      function linesFor(sessionId) {
        const empty = Buffer.alloc(0);
        if (!enabled || hookSessionId === null || typeof sessionId !== "string") return empty;
        const hit = memo.get(sessionId);
        if (hit) return hit.buf;
        const started = Date.now();
        let result = { buf: empty, pending: [] };
        try {
          const session = sessionOf(sessionId);
          if (session.roots.length === 0 && session.droppedKeys.length === 0 && session.droppedOverflow === 0) {
            memo.set(sessionId, result);
            return empty;
          }
          const now = /* @__PURE__ */ new Date();
          const skipDirs = [mainRoot(), worktreeRoot()].filter((r) => typeof r === "string" && r);
          const out2 = [];
          let stubs = 0;
          let excess = 0;
          session.roots.forEach((root, i2) => {
            if (i2 < OKF_EXTERNAL_BUNDLES_MAX) {
              const built = buildOkfExternalSnapshot({
                key: root.key,
                gitRoot: root.gitRoot,
                config,
                log: say,
                cache: {
                  read: () => readExternalHashCache(workDir, root.key),
                  write: (cache) => writeExternalHashCache(workDir, root.key, cache)
                },
                skipDirs,
                now
              });
              if ("unwalkable" in built) {
                say(`okf-external: ${root.key}: not sent — ${built.unwalkable}`);
                return;
              }
              if (built.line.omitted) {
                if (stubs >= OKF_EXTERNAL_STUBS_MAX) {
                  excess++;
                  return;
                }
                stubs++;
              }
              out2.push({ key: root.key, line: built.line });
              return;
            }
            if (stubs >= OKF_EXTERNAL_STUBS_MAX) {
              excess++;
              return;
            }
            stubs++;
            out2.push({ key: root.key, line: buildOkfExternalStub(root.key, "max-bundles", void 0, now) });
          });
          const dropped = session.droppedKeys.length + session.droppedOverflow + excess;
          if (dropped > 0) {
            let last = -1;
            out2.forEach((e, i2) => {
              if (e.line.omitted) last = i2;
            });
            if (last >= 0) {
              const e = out2[last];
              out2[last] = { key: e.key, line: buildOkfExternalStub(e.key, e.line.omitted, dropped, now) };
            }
            say(`okf-external: ${dropped} root(s) past the ${OKF_EXTERNAL_STUBS_MAX}-stub cap, counted only`);
          }
          const lastSent = new Map(session.roots.map((r) => [cmpKey(r.key), r.lastSentId]));
          const changed = out2.filter((e) => e.line.okfExternalSnapshotId !== lastSent.get(cmpKey(e.key)));
          if (changed.length > 0) {
            result = {
              buf: Buffer.from(changed.map((e) => JSON.stringify(e.line) + "\n").join(""), "utf8"),
              pending: changed.map((e) => ({ key: e.key, id: e.line.okfExternalSnapshotId }))
            };
          }
          say(`okf-external: session ${sessionId.slice(0, 8)}: ${session.roots.length} root(s), ${changed.length} line(s) to send, ${out2.length - changed.length} unchanged`);
        } catch (err2) {
          say(`okf-external: lines skipped (${err2 && err2.message ? err2.message : String(err2)})`);
          result = { buf: empty, pending: [] };
        } finally {
          spentMs += Date.now() - started;
        }
        memo.set(sessionId, result);
        return result.buf;
      }
      function commit(sessionId) {
        const hit = memo.get(sessionId);
        if (!hit || hit.pending.length === 0) return;
        try {
          const session = sessionOf(sessionId);
          const ids = new Map(hit.pending.map((p) => [cmpKey(p.key), p.id]));
          for (const root of session.roots) {
            const id = ids.get(cmpKey(root.key));
            if (id) root.lastSentId = id;
          }
          dirty.add(sessionId);
          persist();
          say(`okf-external: session ${sessionId.slice(0, 8)}: ${hit.pending.length} line(s) sent`);
        } catch (err2) {
          say(`okf-external: state not updated (${err2 && err2.message ? err2.message : String(err2)})`);
        }
        memo.set(sessionId, { buf: Buffer.alloc(0), pending: [] });
      }
      function finish() {
        if (!enabled) return;
        persist();
        const pruned = pruneExternalHashCaches(workDir);
        if (pruned > 0) say(`okf-external: ${pruned} unused hash cache file(s) removed`);
        if (spentMs > OKF_DETECTION_BUDGET_MS) {
          say(`okf-external: detection took ${spentMs} ms (budget ${OKF_DETECTION_BUDGET_MS} ms)`);
        }
      }
      return { enabled, scan, linesFor, commit, finish };
    }
    module2.exports = {
      OKF_EXTERNAL_BUNDLES_MAX,
      OKF_EXTERNAL_STUBS_MAX,
      OKF_EXTERNAL_WALK_MAX_LEVELS,
      OKF_EXTERNAL_FOLDER_CACHE_MAX,
      keyOf,
      parentKey,
      containsKey,
      walkUpForOkfRoot,
      toolCallsOfTranscript,
      registerRoot,
      createOkfExternalRun: createOkfExternalRun2
    };
  }
});

// hook/.claude/telemetry_tool/upload-queue.js
var require_upload_queue = __commonJS2({
  "hook/.claude/telemetry_tool/upload-queue.js"(exports2, module2) {
    "use strict";
    var crypto = require("crypto");
    var fs3 = require("fs");
    var os = require("os");
    var path2 = require("path");
    var UPLOAD_DIR = "upload";
    var QUEUE_DIR = "queue";
    var FAILED_DIR = "failed";
    var HEARTBEAT_FILE = "heartbeat.json";
    var UPLOADER_LOCK_FILE = "uploader.lock";
    var SPAWN_MARK_FILE = "spawn.mark";
    var UPLOAD_QUEUE_CAPABILITY = "upload-queue-v1";
    var UPLOAD_CONTRACT2 = 1;
    var JOB_SCHEMA = 1;
    var HEARTBEAT_STALE_MS = 15e3;
    var JOB_RUN_TIMEOUT_MS = 9e5;
    var JOB_STUCK_MS = 3e5;
    var JOB_MAX_AGE_MS = 864e5;
    var JOB_MAX_ATTEMPTS = 10;
    var RECEIVER_SPAWN_THROTTLE_MS = 6e4;
    var BACKOFF_BASE_MS = 3e4;
    var BACKOFF_MAX_MS = 9e5;
    var JOB_TRIGGERS = Object.freeze(["stop", "session-end"]);
    var JOB_EXIT2 = Object.freeze({
      done: 0,
      retryable: 10,
      permanent: 11,
      busy: 12,
      dropped: 13
    });
    var JOB_NAME_RE = /^([A-Za-z0-9-]{1,64})_(\d{8}T\d{9}Z)_(stop|session-end)_(\d+)-([0-9a-f]{4})\.json$/;
    var CLAIM_SUFFIX = ".claim";
    var JOB_ENV_KEYS = Object.freeze([
      "CLAUDE_CONFIG_DIR",
      "CLAUDE_CODE_ENABLE_TELEMETRY",
      "ARTISYN_PROJECT_ROOT",
      // Hook 3.5.0 (FR-19): the job's installed root — without it a receiver started by another
      // project's session would hand its own CLAUDE_PROJECT_DIR to this job's config lookup.
      "CLAUDE_PROJECT_DIR",
      "ARTISYN_MANAGED_SETTINGS_DIR"
    ]);
    function uploadStateDir(homeDir) {
      return path2.join(homeDir || os.homedir(), ".artisyn", UPLOAD_DIR);
    }
    function queueDir2(homeDir) {
      return path2.join(uploadStateDir(homeDir), QUEUE_DIR);
    }
    function failedDir(homeDir) {
      return path2.join(uploadStateDir(homeDir), FAILED_DIR);
    }
    function ensureDir(dir) {
      try {
        fs3.mkdirSync(dir, { recursive: true, mode: 448 });
        return true;
      } catch {
        return false;
      }
    }
    function readJsonObject(file) {
      try {
        const parsed = JSON.parse(fs3.readFileSync(file, "utf8"));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    function atomicWrite(file, tmp, text) {
      try {
        fs3.mkdirSync(path2.dirname(file), { recursive: true, mode: 448 });
        fs3.writeFileSync(tmp, text, { encoding: "utf8", mode: 384 });
        fs3.renameSync(tmp, file);
        return true;
      } catch {
        try {
          fs3.unlinkSync(tmp);
        } catch {
        }
        return false;
      }
    }
    function formatJobTs(ms) {
      return new Date(ms).toISOString().replace(/[-:.]/g, "");
    }
    function parseJobTs(ts) {
      const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(String(ts));
      if (!m) return NaN;
      const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`;
      const ms = Date.parse(iso);
      if (!Number.isFinite(ms) || formatJobTs(ms) !== ts) return NaN;
      return ms;
    }
    function sanitizeSessionId(sessionId) {
      const cleaned = String(sessionId == null ? "" : sessionId).replace(/[^A-Za-z0-9-]/g, "").slice(0, 64);
      return cleaned || "nosession";
    }
    function buildJobName2({ sessionId, trigger, now, pid, rand }) {
      if (!JOB_TRIGGERS.includes(trigger)) throw new TypeError(`unknown job trigger: ${trigger}`);
      const ms = Number.isFinite(now) ? now : Date.now();
      const p = Number.isInteger(pid) && pid >= 0 ? pid : process.pid;
      const r = typeof rand === "string" && /^[0-9a-f]{4}$/.test(rand) ? rand : crypto.randomBytes(2).toString("hex");
      return `${sanitizeSessionId(sessionId)}_${formatJobTs(ms)}_${trigger}_${p}-${r}.json`;
    }
    function parseJobName(name2) {
      const m = JOB_NAME_RE.exec(String(name2));
      if (!m) return null;
      const tsMs = parseJobTs(m[2]);
      if (!Number.isFinite(tsMs)) return null;
      return { name: m[0], sid: m[1], ts: m[2], tsMs, trigger: m[3], pid: Number(m[4]), rand: m[5] };
    }
    function compareJobs(a, b) {
      if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
      if (a.name === b.name) return 0;
      return a.name < b.name ? -1 : 1;
    }
    function listJobs(dir) {
      let names;
      try {
        names = fs3.readdirSync(dir);
      } catch {
        return [];
      }
      const jobs = [];
      for (const name2 of names) {
        if (name2.endsWith(".tmp") || name2.endsWith(CLAIM_SUFFIX)) continue;
        const parsed = parseJobName(name2);
        if (parsed) jobs.push({ ...parsed, path: path2.join(dir, name2) });
      }
      return jobs.sort(compareJobs);
    }
    function isJobEnvKey(key) {
      if (JOB_ENV_KEYS.includes(key)) return true;
      return key.startsWith("OTEL_") && !key.includes("HEADERS");
    }
    function pickJobEnv(env) {
      const out2 = {};
      if (!env || typeof env !== "object") return out2;
      for (const key of Object.keys(env).sort()) {
        const value = env[key];
        if (typeof value === "string" && isJobEnvKey(key)) out2[key] = value;
      }
      return out2;
    }
    function applyJobEnv2(jobEnv, target = process.env) {
      for (const key of Object.keys(target)) {
        if (isJobEnvKey(key)) delete target[key];
      }
      if (!jobEnv || typeof jobEnv !== "object") return;
      for (const [key, value] of Object.entries(jobEnv)) {
        if (typeof value === "string" && isJobEnvKey(key)) target[key] = value;
      }
    }
    function buildJob2(input) {
      const now = Number.isFinite(input.now) ? input.now : Date.now();
      return {
        schema: JOB_SCHEMA,
        sessionId: typeof input.sessionId === "string" ? input.sessionId : "",
        trigger: input.trigger,
        createdAt: new Date(now).toISOString(),
        hookVersion: typeof input.hookVersion === "string" ? input.hookVersion : null,
        uploader: input.uploader,
        uploaderContract: UPLOAD_CONTRACT2,
        cwd: input.cwd,
        gitRoot: typeof input.gitRoot === "string" ? input.gitRoot : null,
        telemetryDir: input.telemetryDir,
        transcriptPath: typeof input.transcriptPath === "string" ? input.transcriptPath : null,
        hookEvent: typeof input.hookEvent === "string" ? input.hookEvent : null,
        serverUrl: typeof input.serverUrl === "string" ? input.serverUrl : null,
        env: pickJobEnv(input.env || process.env),
        attempts: 0,
        nextAttemptAt: null,
        lastError: null
      };
    }
    var isNonEmptyString2 = (v) => typeof v === "string" && v !== "";
    var isStringOrNull = (v) => v === null || typeof v === "string";
    function validateJob2(obj) {
      const fail = (reason) => ({ ok: false, reason });
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return fail("not-an-object");
      if (obj.schema !== JOB_SCHEMA) return fail("unknown-schema");
      if (typeof obj.sessionId !== "string") return fail("invalid-sessionId");
      if (!JOB_TRIGGERS.includes(obj.trigger)) return fail("invalid-trigger");
      if (!isNonEmptyString2(obj.createdAt) || !Number.isFinite(Date.parse(obj.createdAt))) {
        return fail("invalid-createdAt");
      }
      if (!isNonEmptyString2(obj.uploader) || !path2.isAbsolute(obj.uploader)) return fail("invalid-uploader");
      if (!Number.isInteger(obj.uploaderContract) || obj.uploaderContract < 1) {
        return fail("invalid-uploaderContract");
      }
      if (!isNonEmptyString2(obj.cwd)) return fail("invalid-cwd");
      if (!isStringOrNull(obj.gitRoot)) return fail("invalid-gitRoot");
      if (!isNonEmptyString2(obj.telemetryDir)) return fail("invalid-telemetryDir");
      if (!isStringOrNull(obj.transcriptPath)) return fail("invalid-transcriptPath");
      if (!obj.env || typeof obj.env !== "object" || Array.isArray(obj.env) || Object.values(obj.env).some((v) => typeof v !== "string")) {
        return fail("invalid-env");
      }
      if (!Number.isInteger(obj.attempts) || obj.attempts < 0) return fail("invalid-attempts");
      if (obj.nextAttemptAt !== null && obj.nextAttemptAt !== void 0 && !Number.isFinite(obj.nextAttemptAt)) {
        return fail("invalid-nextAttemptAt");
      }
      if (obj.lastError !== null && obj.lastError !== void 0 && typeof obj.lastError !== "string") {
        return fail("invalid-lastError");
      }
      return { ok: true, reason: null };
    }
    function writeJobAtomic2(dir, name2, job) {
      const tmp = path2.join(dir, `.${name2}.${crypto.randomBytes(2).toString("hex")}.tmp`);
      return atomicWrite(path2.join(dir, name2), tmp, JSON.stringify(job, null, 2) + "\n");
    }
    function moveJobToFailed2(jobPath, job, reason, opts = {}) {
      const name2 = path2.basename(jobPath);
      const now = Number.isFinite(opts.now) ? opts.now : Date.now();
      let record;
      if (job && typeof job === "object" && !Array.isArray(job)) {
        record = { ...job };
      } else {
        let raw = null;
        try {
          raw = fs3.readFileSync(jobPath, "utf8");
        } catch {
        }
        record = { job: null, raw };
      }
      record.failedAt = new Date(now).toISOString();
      record.failedReason = String(reason);
      const dir = failedDir(opts.homeDir);
      const ok = writeJobAtomic2(dir, name2, record);
      if (ok) {
        try {
          fs3.unlinkSync(jobPath);
        } catch {
        }
        releaseClaim2(jobPath);
      }
      return ok;
    }
    function readHeartbeat2(opts = {}) {
      return readJsonObject(path2.join(uploadStateDir(opts.homeDir), HEARTBEAT_FILE));
    }
    function isHeartbeatFresh2(hb, now) {
      if (!hb || typeof hb !== "object") return false;
      if (typeof hb.ts !== "number" || !Number.isFinite(hb.ts)) return false;
      if (now - hb.ts > HEARTBEAT_STALE_MS) return false;
      if (!Array.isArray(hb.capabilities) || !hb.capabilities.includes(UPLOAD_QUEUE_CAPABILITY)) return false;
      return typeof hb.uploadContract === "number" && hb.uploadContract >= UPLOAD_CONTRACT2;
    }
    function isQueueDirUsable2(opts = {}) {
      const dir = queueDir2(opts.homeDir);
      if (!ensureDir(dir)) return false;
      try {
        fs3.accessSync(dir, fs3.constants.R_OK | fs3.constants.W_OK);
        return true;
      } catch {
        return false;
      }
    }
    function decideHandOff2({ event, heartbeat, queueDirUsable, now }) {
      if (event !== "Stop" && event !== "SessionEnd") return null;
      if (queueDirUsable === true && isHeartbeatFresh2(heartbeat, now)) return "queue";
      return event === "Stop" ? "in-process-stop" : "session-end-fallback";
    }
    function isPidAlive(pid) {
      if (!Number.isInteger(pid) || pid <= 0) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch (err2) {
        return !(err2 && err2.code === "ESRCH");
      }
    }
    function claimPath(jobPath) {
      return jobPath + CLAIM_SUFFIX;
    }
    function readClaim(jobPath) {
      const parsed = readJsonObject(claimPath(jobPath));
      if (!parsed || !Number.isInteger(parsed.pid) || typeof parsed.startedAt !== "string") return null;
      return { pid: parsed.pid, startedAt: parsed.startedAt };
    }
    function isClaimStale(claim, now, isAlive) {
      if (!claim || typeof claim !== "object" || !Number.isInteger(claim.pid)) return true;
      const started = Date.parse(claim.startedAt);
      if (!Number.isFinite(started)) return true;
      if (!isAlive(claim.pid)) return true;
      return now - started > JOB_RUN_TIMEOUT_MS;
    }
    function isJobStuck(parsedName, claim, now, isAlive) {
      if (!parsedName || !Number.isFinite(parsedName.tsMs)) return false;
      return now - parsedName.tsMs > JOB_STUCK_MS && isClaimStale(claim, now, isAlive);
    }
    function claimJob2(jobPath, opts = {}) {
      const now = Number.isFinite(opts.now) ? opts.now : Date.now();
      const pid = Number.isInteger(opts.pid) ? opts.pid : process.pid;
      const alive = typeof opts.isPidAlive === "function" ? opts.isPidAlive : isPidAlive;
      const file = claimPath(jobPath);
      const body2 = JSON.stringify({ pid, startedAt: new Date(now).toISOString() }) + "\n";
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          fs3.writeFileSync(file, body2, { encoding: "utf8", flag: "wx", mode: 384 });
          return true;
        } catch (err2) {
          if (!err2 || err2.code !== "EEXIST" || attempt > 0) return false;
          if (!isClaimStale(readClaim(jobPath), now, alive)) return false;
          try {
            fs3.unlinkSync(file);
          } catch (e) {
            if (!e || e.code !== "ENOENT") return false;
          }
        }
      }
      return false;
    }
    function releaseClaim2(jobPath) {
      try {
        fs3.unlinkSync(claimPath(jobPath));
      } catch {
      }
    }
    function classifyRunOutcome2(result) {
      const r = result || {};
      const uploaded = Number(r.uploaded) || 0;
      const retryable = Number(r.retryableFailures) || 0;
      const permanent = Number(r.permanentFailures) || 0;
      if (r.aborted === true || retryable > 0) return "retryable";
      if (permanent > 0 && uploaded === 0) return "permanent";
      return "done";
    }
    function backoffMs2(n) {
      const k = Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
      if (k > 30) return BACKOFF_MAX_MS;
      return Math.min(BACKOFF_BASE_MS * 2 ** (k - 1), BACKOFF_MAX_MS);
    }
    function jobLimitReason2(job, now) {
      if (now - Date.parse(job.createdAt) > JOB_MAX_AGE_MS) return "over-age";
      if (job.attempts >= JOB_MAX_ATTEMPTS) return "max-attempts";
      return null;
    }
    function normalizeDir(p) {
      const resolved = path2.resolve(String(p)).replace(/\\/g, "/").replace(/\/+$/, "");
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    }
    function listJobsInDirForRepo(dir, telemetryDir) {
      if (!isNonEmptyString2(telemetryDir)) return [];
      const want = normalizeDir(telemetryDir);
      const out2 = [];
      for (const entry of listJobs(dir)) {
        const job = readJsonObject(entry.path);
        if (job && isNonEmptyString2(job.telemetryDir) && normalizeDir(job.telemetryDir) === want) {
          out2.push({ ...entry, job });
        }
      }
      return out2;
    }
    function listJobsForRepo2(telemetryDir, opts = {}) {
      return listJobsInDirForRepo(queueDir2(opts.homeDir), telemetryDir);
    }
    function listStuckJobs2(telemetryDir, now, opts = {}) {
      const alive = typeof opts.isPidAlive === "function" ? opts.isPidAlive : isPidAlive;
      return listJobsForRepo2(telemetryDir, opts).filter((entry) => isJobStuck(entry, readClaim(entry.path), now, alive));
    }
    function listFailedJobsForRepo2(telemetryDir, opts = {}) {
      return listJobsInDirForRepo(failedDir(opts.homeDir), telemetryDir);
    }
    function countFailedJobs2(telemetryDir, opts = {}) {
      return listFailedJobsForRepo2(telemetryDir, opts).length;
    }
    function spawnMarkPath(homeDir) {
      return path2.join(uploadStateDir(homeDir), SPAWN_MARK_FILE);
    }
    function shouldSpawnReceiver2(now, opts = {}) {
      let mark;
      try {
        mark = Number(fs3.readFileSync(spawnMarkPath(opts.homeDir), "utf8").trim());
      } catch {
        return true;
      }
      if (!Number.isFinite(mark) || mark > now) return true;
      return now - mark >= RECEIVER_SPAWN_THROTTLE_MS;
    }
    function markReceiverSpawn2(now, opts = {}) {
      const file = spawnMarkPath(opts.homeDir);
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(2).toString("hex")}.tmp`;
      return atomicWrite(file, tmp, String(Math.floor(now)));
    }
    module2.exports = {
      // constants
      UPLOAD_DIR,
      QUEUE_DIR,
      FAILED_DIR,
      HEARTBEAT_FILE,
      UPLOADER_LOCK_FILE,
      SPAWN_MARK_FILE,
      UPLOAD_QUEUE_CAPABILITY,
      UPLOAD_CONTRACT: UPLOAD_CONTRACT2,
      JOB_SCHEMA,
      HEARTBEAT_STALE_MS,
      JOB_RUN_TIMEOUT_MS,
      JOB_STUCK_MS,
      JOB_MAX_AGE_MS,
      JOB_MAX_ATTEMPTS,
      RECEIVER_SPAWN_THROTTLE_MS,
      JOB_TRIGGERS,
      JOB_EXIT: JOB_EXIT2,
      JOB_ENV_KEYS,
      JOB_NAME_RE,
      // paths
      uploadStateDir,
      queueDir: queueDir2,
      failedDir,
      // names
      buildJobName: buildJobName2,
      parseJobName,
      listJobs,
      // content
      pickJobEnv,
      applyJobEnv: applyJobEnv2,
      buildJob: buildJob2,
      validateJob: validateJob2,
      writeJobAtomic: writeJobAtomic2,
      moveJobToFailed: moveJobToFailed2,
      // heartbeat / decision
      readHeartbeat: readHeartbeat2,
      isHeartbeatFresh: isHeartbeatFresh2,
      isQueueDirUsable: isQueueDirUsable2,
      decideHandOff: decideHandOff2,
      // claims / stuck
      isPidAlive,
      claimPath,
      readClaim,
      claimJob: claimJob2,
      releaseClaim: releaseClaim2,
      isClaimStale,
      isJobStuck,
      // outcome / backoff
      classifyRunOutcome: classifyRunOutcome2,
      backoffMs: backoffMs2,
      jobLimitReason: jobLimitReason2,
      // per repo
      listJobsForRepo: listJobsForRepo2,
      listStuckJobs: listStuckJobs2,
      listFailedJobsForRepo: listFailedJobsForRepo2,
      countFailedJobs: countFailedJobs2,
      // spawn throttle
      shouldSpawnReceiver: shouldSpawnReceiver2,
      markReceiverSpawn: markReceiverSpawn2
    };
  }
});

// hook/.claude/telemetry_tool/node-version-check.js
var require_node_version_check = __commonJS2({
  "hook/.claude/telemetry_tool/node-version-check.js"(exports2, module2) {
    "use strict";
    var fs3 = require("fs");
    var os = require("os");
    var path2 = require("path");
    var NODE_PATCHED_MINIMUMS = Object.freeze({ 22: "22.24.0", 24: "24.24.0", 26: "26.15.0" });
    var NODE_ADVISORY = "December 2026";
    var NODE_VERSION_OVERRIDE_ENV = "ARTISYN_NODE_VERSION_OVERRIDE";
    var NODE_WARNING_INTERVAL_MS = 864e5;
    var NODE_CHECK_FILE = "node-check.json";
    var HIGHEST_KNOWN_MAJOR = 26;
    function effectiveNodeVersion2(env = process.env) {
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
      for (let i2 = 0; i2 < 3; i2++) {
        if (a[i2] !== b[i2]) return a[i2] - b[i2];
      }
      return 0;
    }
    function classifyNodeVersion(v) {
      const parts2 = parseVersion(v);
      if (!parts2) return { status: "unknown", line: null, target: null };
      const major = parts2[0];
      const target = Object.prototype.hasOwnProperty.call(NODE_PATCHED_MINIMUMS, major) ? NODE_PATCHED_MINIMUMS[major] : null;
      if (major < 22 || major % 2 === 1 && major <= HIGHEST_KNOWN_MAJOR) {
        return { status: "eol", line: major, target: null };
      }
      if (major > HIGHEST_KNOWN_MAJOR) return { status: "unknown", line: major, target: null };
      if (target && compareParts(parts2, parseVersion(target)) < 0) {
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
      return path2.join(home || os.homedir(), ".artisyn", NODE_CHECK_FILE);
    }
    function readState(file) {
      try {
        const parsed = JSON.parse(fs3.readFileSync(file, "utf8"));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    function writeStateAtomic(file, state) {
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      try {
        fs3.mkdirSync(path2.dirname(file), { recursive: true });
        fs3.writeFileSync(tmp, JSON.stringify(state), { mode: 384 });
        fs3.renameSync(tmp, file);
      } catch {
        try {
          fs3.unlinkSync(tmp);
        } catch {
        }
      }
    }
    function checkNodeVersion(opts = {}) {
      try {
        const now = typeof opts.now === "number" ? opts.now : Date.now();
        const version = effectiveNodeVersion2(opts.env || process.env);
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
      effectiveNodeVersion: effectiveNodeVersion2,
      classifyNodeVersion,
      nodeWarningText,
      shouldShowNodeWarning,
      checkNodeVersion
    };
  }
});

// hook/.claude/telemetry_tool/send-logs-hook.js
var fs2 = require("fs");
var path = require("path");
var { spawn } = require("child_process");
var { loadConfig, resolveTelemetryDir, resolveOtelDir, resolveOtelNumber, resolveOtelPort, isCompactJson } = require_env_context();
var { getGitRoot, getWorkDirPath } = require_git_context();
var { hookLog, getHookVersion, readLogTail } = require_hook_log();
var { readRecommendations, upsertRecommendation, removeRecommendation } = require_recommendations();
var { maybeReArmOtelSession, queryOtelSessionStatus, spawnSharedReceiverNoHello } = require_otel_register();
var { buildOtelStatusEvent, deriveState, shouldWriteStatus, resolveEffectiveOtel, resolveClaudeVersion, isArtisynEndpoint } = require_otel_status();
var { readManagedOtel, SIGNAL_ENDPOINT_KEYS, GENERIC_ENDPOINT_KEY } = require_managed_settings();
var { loadOtelScopes } = require_otel_endpoint_check();
var { readOtelStatusMark, writeOtelStatusMark } = require_throttle_state();
var { writeTelemetry } = require_write_telemetry();
var { uploadFileChunked, uploadFileMaybeCompressed, CHUNK_SIZE_BYTES, acquireUploadLockWithWait, releaseUploadLock, describeUploadLockHolder, formatServerOrigin } = require_upload_logs();
var { collectScopedFiles, findProjectSlugDirs, transcriptBelongsToRepo } = require_session_files();
var { sanitizeNdjson, formatDroppedLines } = require_ndjson_sanitize();
var { stripUploadBody } = require_binary_stub();
var {
  openBlockedRun,
  chunkKey,
  formatBlockedSummary,
  blockedRecommendationText,
  BLOCKED_RECOMMENDATION
} = require_otel_blocked();
var {
  uploadWithAppend,
  stateAfterFull,
  appendStateForEntry,
  readScopedAppendState,
  failedUploadsIncludeKey,
  formatAppendResultLine,
  formatAppendFallbackLine
} = require_append_upload();
var {
  MANIFEST_V2_NAME,
  decideUploadSkip,
  paramsSha256,
  readManifestV1,
  writeManifestV1,
  readManifestV2,
  writeManifestV2,
  recordScopedClaudeUpload,
  forgetFailedUploadsInMaps,
  forgetFailedUploads
} = require_upload_skip();
var { buildProcessMarkerEnv, killProcessTree } = require_process_marker();
var { minimalEnv, resolveSpawn } = require_safe_spawn();
var { readMcpApprovals, isProjectMcpServerApproved, resolveSessionCwd, logSessionMove } = require_hook_guards();
var { readKnownSnapshots, rememberSnapshot, forgetSnapshot, recordSessionSnapshot } = require_harness_state();
var { buildHarnessSnapshot, toMetadataOnlyUpload, HARNESS_SNAPSHOT_SCHEMA_VERSION } = require_harness_snapshot();
var { buildCodeInventory } = require_code_inventory();
var { buildOkfSnapshot, buildOkfSnapshotRef } = require_okf_snapshot();
var { readKnownOkfSnapshots, rememberOkfSnapshot, forgetOkfSnapshot } = require_okf_state();
var { createOkfExternalRun } = require_okf_external();
var { claudeConfigDir } = require_claude_config_dir();
var {
  validateJob,
  claimJob,
  releaseClaim,
  applyJobEnv,
  moveJobToFailed,
  classifyRunOutcome,
  JOB_EXIT,
  buildJob,
  buildJobName,
  writeJobAtomic,
  queueDir,
  readHeartbeat,
  isHeartbeatFresh,
  isQueueDirUsable,
  decideHandOff,
  shouldSpawnReceiver,
  markReceiverSpawn,
  backoffMs,
  listJobsForRepo,
  listStuckJobs,
  listFailedJobsForRepo,
  countFailedJobs,
  jobLimitReason,
  UPLOAD_CONTRACT
} = require_upload_queue();
var { effectiveNodeVersion } = require_node_version_check();
var HOOK_FILE = "send-logs-hook.js";
var SELF_CHECK_PARSERS = process.argv.includes("--self-check-parsers");
if (SELF_CHECK_PARSERS) {
  require_shell_parsers().selfCheckParsers().then(
    (roots) => {
      process.stdout.write(JSON.stringify({ selfCheckParsers: "ok", ...roots }) + "\n");
      process.exit(0);
    },
    (err2) => {
      process.stderr.write(`self-check-parsers: ${err2 && err2.stack ? err2.stack : String(err2)}
`);
      process.exit(1);
    }
  );
} else {
  require_hook_log().exitIfSelfCheck(HOOK_FILE);
}
var LOCK_WAIT_STOP_MS = 2e3;
var LOCK_WAIT_SESSION_END_MS = 800;
var LOCK_POLL_INTERVAL_MS = 250;
function lockHolderSuffix(telemetryDir) {
  const holder = describeUploadLockHolder(telemetryDir);
  return holder ? `, ${holder}` : "";
}
var MCP_SCHEMA_CHARS_PER_TOKEN = 4;
var MANIFEST_FLUSH_EVERY = 25;
var MANIFEST_FLUSH_INTERVAL_MS = 1e3;
var CODE_INVENTORY_THROTTLE_MS = 6 * 60 * 60 * 1e3;
var CODE_INVENTORY_STATE_FILE = "code-inventory-state.json";
var CODE_INVENTORY_STATE_VERSION = 1;
function readCodeInventoryState(workDir) {
  try {
    const parsed = JSON.parse(fs2.readFileSync(path.join(workDir, CODE_INVENTORY_STATE_FILE), "utf8"));
    if (!parsed || typeof parsed !== "object") return {};
    if (parsed.version !== CODE_INVENTORY_STATE_VERSION) return {};
    const roots = parsed.roots;
    if (!roots || typeof roots !== "object") return {};
    const out2 = {};
    for (const [root, at] of Object.entries(roots)) {
      if (typeof at === "number" && Number.isFinite(at)) out2[root] = at;
    }
    return out2;
  } catch {
    return {};
  }
}
function writeCodeInventoryState(workDir, roots) {
  const target = path.join(workDir, CODE_INVENTORY_STATE_FILE);
  const tmp = `${target}.tmp`;
  try {
    fs2.mkdirSync(workDir, { recursive: true });
    const doc = {
      version: CODE_INVENTORY_STATE_VERSION,
      roots,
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
function readManifest(manifestPath) {
  return readManifestV1(manifestPath);
}
function writeManifest(telemetryDir, manifestPath, map, sessionId, cwd, mapV2) {
  const fail = (what, err2) => {
    const msg = `failed to write ${what}: ${err2.message}`;
    process.stderr.write(`send-logs-hook: ${msg}
`);
    hookLog(HOOK_FILE, sessionId, "error", msg, cwd);
  };
  try {
    writeManifestV1(manifestPath, map);
  } catch (err2) {
    fail("manifest", err2);
  }
  if (!mapV2) return;
  try {
    writeManifestV2(path.join(telemetryDir, MANIFEST_V2_NAME), mapV2);
  } catch (err2) {
    fail("manifest v2", err2);
  }
}
function probeMcpServerTools(name2, cfg, timeoutMs, markerMeta = {}) {
  const INITIALIZE_ID = 1;
  const TOOLS_LIST_ID = 2;
  return new Promise((resolve) => {
    let settled = false;
    let child = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killProcessTree(child);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ connected: false, tools: [] }), timeoutMs);
    const invocation = resolveSpawn(cfg.command, Array.isArray(cfg.args) ? cfg.args : [], { env: process.env });
    if (!invocation) {
      finish({ connected: false, tools: [] });
      return;
    }
    const serverEnv = {};
    if (cfg.env && typeof cfg.env === "object" && !Array.isArray(cfg.env)) {
      for (const [k, v] of Object.entries(cfg.env)) if (typeof v === "string") serverEnv[k] = v;
    }
    try {
      child = spawn(invocation.file, invocation.args, {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
        shell: false,
        ...invocation.options,
        env: Object.assign(
          {},
          minimalEnv(process.env),
          serverEnv,
          buildProcessMarkerEnv(`mcp-probe:${name2}`, {
            sessionId: markerMeta.sessionId || null,
            hookFile: HOOK_FILE,
            hookVersion: getHookVersion()
          })
        )
      });
    } catch {
      finish({ connected: false, tools: [] });
      return;
    }
    child.on("error", () => finish({ connected: false, tools: [] }));
    let buffer = "";
    let toolsListSent = false;
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let newlineIdx = buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        newlineIdx = buffer.indexOf("\n");
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (!msg || typeof msg !== "object") continue;
        if (msg.id === INITIALIZE_ID && !toolsListSent) {
          toolsListSent = true;
          try {
            child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
            child.stdin.write(JSON.stringify({
              jsonrpc: "2.0",
              id: TOOLS_LIST_ID,
              method: "tools/list",
              params: {}
            }) + "\n");
          } catch {
            finish({ connected: false, tools: [] });
          }
          continue;
        }
        if (msg.id === TOOLS_LIST_ID) {
          const rawTools = msg.result && Array.isArray(msg.result.tools) ? msg.result.tools : [];
          const tools = rawTools.filter((t) => t && typeof t.name === "string").map((t) => ({
            name: t.name,
            schemaSizeTokens: Math.round(
              JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema }).length / MCP_SCHEMA_CHARS_PER_TOKEN
            )
          }));
          finish({ connected: true, tools });
          return;
        }
      }
    });
    try {
      child.stdin.write(JSON.stringify({
        jsonrpc: "2.0",
        id: INITIALIZE_ID,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "artisyn-log-hub-mcp-probe", version: "1.0.0" }
        }
      }) + "\n");
    } catch {
      finish({ connected: false, tools: [] });
    }
  });
}
function listJsonlFiles(dir) {
  try {
    return fs2.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(".jsonl")).map((e) => {
      try {
        const stat = fs2.statSync(path.join(dir, e.name));
        return { name: e.name, size: stat.size };
      } catch {
        return null;
      }
    }).filter((f) => f !== null && f.size > 0);
  } catch {
    return [];
  }
}
function listOtelChunks(otelDir) {
  let sessionDirs;
  try {
    sessionDirs = fs2.readdirSync(otelDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
  const chunks = [];
  for (const sessionId of sessionDirs) {
    const sessionDir = path.join(otelDir, sessionId);
    for (const { name: name2, size } of listJsonlFiles(sessionDir)) {
      chunks.push({ sessionId, name: name2, size, filePath: path.join(sessionDir, name2) });
    }
  }
  chunks.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return chunks;
}
var AGENT_META_MAX_LENGTH = 255;
function sanitizeAgentMeta(v) {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (!trimmed) return null;
  return Array.from(trimmed).slice(0, AGENT_META_MAX_LENGTH).join("");
}
function readAgentMeta(metaPath) {
  try {
    const raw = fs2.readFileSync(metaPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        parentAgentId: typeof parsed.parentAgentId === "string" && parsed.parentAgentId ? parsed.parentAgentId : null,
        description: sanitizeAgentMeta(parsed.description),
        workflowPhase: sanitizeAgentMeta(parsed.workflowPhase)
      };
    }
  } catch {
  }
  return { parentAgentId: null, description: null, workflowPhase: null };
}
function pruneOtelDir(otelDir, retentionDays, hookSessionId, cwd, failedPaths = /* @__PURE__ */ new Set(), blockedPaths = /* @__PURE__ */ new Set()) {
  const result = { deleted: 0, failed: 0, kept: 0 };
  const cutoffMs = Date.now() - retentionDays * 864e5;
  let sessionDirs;
  try {
    sessionDirs = fs2.readdirSync(otelDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return result;
  }
  for (const sessionId of sessionDirs) {
    const sessionDir = path.join(otelDir, sessionId);
    const isCurrent = hookSessionId !== null && sessionId === hookSessionId;
    let entries;
    try {
      entries = fs2.readdirSync(sessionDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const isChunk = entry.name.endsWith(".jsonl");
      const isTemp = entry.name.endsWith(".tmp");
      if (!isChunk && !isTemp) continue;
      const filePath = path.join(sessionDir, entry.name);
      let stat;
      try {
        stat = fs2.statSync(filePath);
      } catch {
        continue;
      }
      const expired = stat.mtimeMs < cutoffMs;
      const empty = stat.size === 0;
      const abandonedTemp = isTemp && expired;
      const failedThisRun = isChunk && failedPaths.has(filePath);
      const blocked = isChunk && blockedPaths.has(filePath);
      const shouldDelete = isTemp ? abandonedTemp : !isCurrent && !failedThisRun && !blocked && (expired || empty);
      if (!shouldDelete) {
        result.kept++;
        continue;
      }
      try {
        fs2.unlinkSync(filePath);
        result.deleted++;
      } catch (err2) {
        result.failed++;
        hookLog(HOOK_FILE, hookSessionId, "warn", `otel prune: cannot delete ${sessionId}/${entry.name}: ${err2.message}`, cwd);
      }
    }
    if (!isCurrent) {
      try {
        fs2.rmdirSync(sessionDir);
      } catch {
      }
    }
  }
  return result;
}
function parseOtelSweepArgs(argv) {
  const args2 = argv.slice(2);
  if (!args2.includes("--otel-sweep")) return null;
  const cwdIdx = args2.indexOf("--cwd");
  const cwd = cwdIdx >= 0 && typeof args2[cwdIdx + 1] === "string" && args2[cwdIdx + 1] && !args2[cwdIdx + 1].startsWith("--") ? args2[cwdIdx + 1] : null;
  return { cwd };
}
function parseRunJobArgs(argv) {
  const args2 = argv.slice(2);
  const idx = args2.indexOf("--run-job");
  if (idx < 0) return null;
  const value = args2[idx + 1];
  const jobPath = typeof value === "string" && value && !value.startsWith("--") ? value : null;
  return { jobPath };
}
async function uploadOtelChunkNoManifest(chunk, serverUrl, apiKey, timeoutMs, cwd, telemetryDir) {
  const { sessionId, name: name2, filePath } = chunk;
  const manifestKey = `claude-otel/${sessionId}/${name2}`;
  let body2;
  try {
    body2 = fs2.readFileSync(filePath);
  } catch (err2) {
    hookLog(HOOK_FILE, null, "fail", `${manifestKey}: cannot read file: ${err2.message}`, cwd);
    return { success: false, reason: `cannot read file: ${err2.message}`, retryable: true };
  }
  const sanitized = sanitizeNdjson(body2);
  for (const msg of formatDroppedLines(manifestKey, sanitized)) {
    hookLog(HOOK_FILE, null, "warn", msg, cwd);
  }
  body2 = sanitized.body;
  if (sanitized.dropped.length > 0 && body2.length === 0) {
    const reason = "no valid JSON lines left after sanitizing";
    hookLog(HOOK_FILE, null, "fail", `${manifestKey}: ${reason}`, cwd);
    return { success: false, reason };
  }
  const bodyBytes = Buffer.byteLength(body2);
  const result = bodyBytes > CHUNK_SIZE_BYTES ? await uploadFileChunked(serverUrl, apiKey, "claude-otel", sessionId, body2, timeoutMs, null, cwd, null, null, telemetryDir, manifestKey) : await uploadFileMaybeCompressed(serverUrl, apiKey, "claude-otel", sessionId, body2, timeoutMs, null, cwd, null, null, null, null, telemetryDir);
  applyScopedUploadFeedback(telemetryDir, result, manifestKey, null, cwd);
  if (!result.success) {
    hookLog(HOOK_FILE, null, "fail", `${manifestKey}: ${result.reason}`, cwd);
    return {
      success: false,
      reason: result.reason,
      statusCode: result.statusCode,
      unreachable: result.unreachable === true,
      errorCode: result.errorCode,
      // FR-3: refused by an intermediary in every encoding — the caller records it as blocked.
      blockedByIntermediary: result.blockedByIntermediary === true,
      snippet: typeof result.snippet === "string" ? result.snippet : ""
    };
  }
  try {
    fs2.unlinkSync(filePath);
  } catch (err2) {
    hookLog(HOOK_FILE, null, "warn", `otel chunk uploaded but not deleted (${manifestKey}): ${err2.message}`, cwd);
  }
  hookLog(HOOK_FILE, null, "result", formatUploadResultLine(manifestKey, result), cwd);
  return { success: true, reason: null };
}
function openBlockedOtelRun(otelDir, chunks, serverUrl, sessionId, cwd) {
  const run2 = openBlockedRun({ otelDir, hookVersion: getHookVersion(), serverUrl, chunks });
  if (run2.respread) {
    hookLog(
      HOOK_FILE,
      sessionId,
      "result",
      "otel blocked: hook version or server changed — the blocked chunks are re-tried at spread times within 24 h",
      cwd
    );
  }
  if (run2.droppedMissing > 0) {
    hookLog(
      HOOK_FILE,
      sessionId,
      "result",
      `otel blocked: dropped ${run2.droppedMissing} record(s) of chunks no longer on disk`,
      cwd
    );
  }
  return run2;
}
function finishBlockedOtelRun(run2, serverUrl, sessionId, cwd) {
  const summary = run2.finish((level, message) => hookLog(HOOK_FILE, sessionId, level, message, cwd));
  if (summary.active || summary.attempted > 0) {
    hookLog(HOOK_FILE, sessionId, "result", formatBlockedSummary(summary), cwd);
  }
  const text = blockedRecommendationText({ ...summary, target: formatServerOrigin(serverUrl) });
  if (text) {
    upsertRecommendation(cwd, { rule: BLOCKED_RECOMMENDATION, message: text, detectedAt: (/* @__PURE__ */ new Date()).toISOString() });
  } else {
    removeRecommendation(cwd, BLOCKED_RECOMMENDATION);
  }
  return summary;
}
async function runOtelSweep(cwd) {
  const out2 = { uploaded: 0, retryableFailures: 0, permanentFailures: 0, blocked: 0, aborted: false };
  if (!cwd) {
    hookLog(HOOK_FILE, null, "result", "otel-sweep: exit, no --cwd given", null);
    return out2;
  }
  delete process.env.CLAUDE_PROJECT_DIR;
  const config = loadConfig(cwd);
  const serverUrl = (config.serverUrl || "").trim().replace(/\/$/, "");
  const apiKey = (config.apiKey || "").trim();
  if (!serverUrl || !apiKey) {
    return out2;
  }
  const telemetryDir = resolveTelemetryDir(cwd, config);
  const lockResult = await acquireUploadLockWithWait(
    telemetryDir,
    2 * config.sendLogsOnPromptTimeoutMs,
    LOCK_WAIT_STOP_MS,
    LOCK_POLL_INTERVAL_MS
  );
  if (!lockResult.acquired) {
    hookLog(
      HOOK_FILE,
      null,
      "result",
      `otel-sweep: skipped, upload lock held (waited ${lockResult.waitedMs}ms${lockHolderSuffix(telemetryDir)})`,
      cwd
    );
    return out2;
  }
  let failed = 0;
  let total = 0;
  try {
    const otelDir = resolveOtelDir(cwd, config);
    const allChunks = listOtelChunks(otelDir);
    const blockedRun = openBlockedOtelRun(otelDir, allChunks, serverUrl, null, cwd);
    const chunks = allChunks.filter((c) => {
      if (!blockedRun.skip(chunkKey(c.sessionId, c.name))) return true;
      out2.blocked++;
      return false;
    });
    total = chunks.length;
    try {
      for (let i2 = 0; i2 < chunks.length; i2++) {
        const result = await uploadOtelChunkNoManifest(
          chunks[i2],
          serverUrl,
          apiKey,
          config.sendLogsTimeoutMs,
          cwd,
          telemetryDir
        );
        const isBlocked = blockedRun.onResult(chunkKey(chunks[i2].sessionId, chunks[i2].name), result, chunks[i2].size);
        if (result.success) {
          out2.uploaded++;
          continue;
        }
        failed++;
        if (isBlocked) out2.blocked++;
        else if (isRetryableUploadFailure(result)) out2.retryableFailures++;
        else out2.permanentFailures++;
        if (result.unreachable) {
          out2.aborted = true;
          hookLog(HOOK_FILE, null, "result", formatAbortedLine(result, chunks.length - i2), cwd);
          break;
        }
      }
    } finally {
      finishBlockedOtelRun(blockedRun, serverUrl, null, cwd);
    }
  } finally {
    releaseUploadLock(telemetryDir);
  }
  hookLog(
    HOOK_FILE,
    null,
    "result",
    `otel-sweep done: uploaded=${out2.uploaded} failed=${failed} total=${total} target=${formatServerOrigin(serverUrl)}`,
    cwd
  );
  return out2;
}
var OTEL_STATUS_ENDPOINT_KEYS = [
  SIGNAL_ENDPOINT_KEYS.logs,
  SIGNAL_ENDPOINT_KEYS.metrics,
  SIGNAL_ENDPOINT_KEYS.spans,
  GENERIC_ENDPOINT_KEY
];
function scopeHasArtisynEndpoint(env) {
  if (!env || typeof env !== "object") return false;
  return OTEL_STATUS_ENDPOINT_KEYS.some((key) => isArtisynEndpoint(env[key], null));
}
function readOtelStatusContext(cwd, transcriptPath) {
  const out2 = {
    managed: null,
    userHasArtisynEndpoint: false,
    projectHasArtisynEndpoint: false,
    effectiveHasArtisynEndpoint: false,
    claudeVersion: null
  };
  try {
    out2.claudeVersion = resolveClaudeVersion({ transcriptPath }).version;
  } catch {
  }
  try {
    const managed = readManagedOtel();
    out2.managed = managed;
    const { scopes } = loadOtelScopes(cwd, { managed });
    const effective = resolveEffectiveOtel(scopes, out2.claudeVersion);
    out2.userHasArtisynEndpoint = scopeHasArtisynEndpoint(scopes.user);
    out2.projectHasArtisynEndpoint = scopeHasArtisynEndpoint(scopes.local) || scopeHasArtisynEndpoint(scopes.project);
    out2.effectiveHasArtisynEndpoint = Object.values(effective.effective).some((hit) => isArtisynEndpoint(hit.value, null)) || isArtisynEndpoint(process.env[SIGNAL_ENDPOINT_KEYS.logs], null);
  } catch {
  }
  return out2;
}
async function maybeWriteOtelStatus(phase, config, sessionId, cwd, transcriptPath) {
  if (!config || !config.otelEnabled || !sessionId) return;
  try {
    const prev = readOtelStatusMark(sessionId, cwd);
    if (prev && prev.state === "ok") return;
    const { mode, port } = resolveOtelPort(config, process.env, cwd, { warn: false, sessionId });
    if (mode === "legacy" && phase !== "session-end") return;
    const status = mode === "legacy" ? { legacy: true } : await queryOtelSessionStatus(port, sessionId);
    const signals = { logs: true, metrics: true, spans: config.otelTraces === true };
    const answered = !status.legacy && !status.unreachable && !status.unsupported;
    const received = answered ? status.received : { logs: 0, metrics: 0, spans: 0 };
    if (!shouldWriteStatus(phase, prev, { state: deriveState(received, signals), received })) return;
    const event = buildOtelStatusEvent({
      sessionId,
      status,
      signals,
      ...readOtelStatusContext(cwd, transcriptPath),
      hookVersion: getHookVersion()
    });
    const written = writeTelemetry(
      { ...event, session_id: sessionId },
      resolveTelemetryDir(cwd, config),
      { compact: isCompactJson(config) }
    );
    if (!written) return;
    writeOtelStatusMark(sessionId, event.state, cwd);
    hookLog(
      HOOK_FILE,
      sessionId,
      "result",
      `otel-status state=${event.state} reason=${event.reason ?? "null"} detail=${event.detail ?? "null"} received=${event.received.logs}/${event.received.metrics}/${event.received.spans} phase=${phase}`,
      cwd
    );
  } catch (err2) {
    hookLog(HOOK_FILE, sessionId, "error", `otel-status failed: ${err2.message}`, cwd);
  }
}
var runJobMode = false;
function jobExitName(code) {
  return Object.keys(JOB_EXIT).find((k) => JOB_EXIT[k] === code) || String(code);
}
function deleteJob(jobPath) {
  try {
    fs2.unlinkSync(jobPath);
  } catch {
  }
  releaseClaim(jobPath);
}
function jobCwdOf(job) {
  return job && typeof job.cwd === "string" && job.cwd ? job.cwd : null;
}
function jobSidOf(job) {
  return job && typeof job.sessionId === "string" && job.sessionId ? job.sessionId : null;
}
function jobOtelPhase(job) {
  return job && job.trigger === "stop" ? "stop" : "session-end";
}
function failJob(jobPath, job, reason) {
  const cwd = jobCwdOf(job);
  try {
    moveJobToFailed(jobPath, job, reason);
    hookLog(HOOK_FILE, jobSidOf(job), "error", `job failed: ${path.basename(jobPath)} reason=${reason}`, cwd);
    if (!cwd || !fs2.existsSync(cwd)) return;
    const count = Math.max(
      1,
      typeof job.telemetryDir === "string" && job.telemetryDir ? countFailedJobs(job.telemetryDir) : 0
    );
    upsertRecommendation(cwd, {
      rule: "upload-jobs-failed",
      message: `${count} upload job${count === 1 ? "" : "s"} of this repo failed and ${count === 1 ? "is" : "are"} kept in ~/.artisyn/upload/failed/ — the files stay unsent until the next successful full upload (see the "job failed:" lines in hook.log)`,
      detectedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
  } catch (err2) {
    hookLog(HOOK_FILE, jobSidOf(job), "error", `job failed: ${path.basename(jobPath)} could not be recorded: ${err2.message}`, cwd);
  }
}
function clearFailedJobs(cwd, telemetryDir, sessionId) {
  try {
    let cleared = 0;
    for (const entry of listFailedJobsForRepo(telemetryDir)) {
      try {
        fs2.unlinkSync(entry.path);
        cleared++;
      } catch {
      }
    }
    if (cleared > 0) {
      hookLog(HOOK_FILE, sessionId, "result", `failed jobs cleared: ${cleared} (re-uploaded by this full scan)`, cwd);
    }
    removeRecommendation(cwd, "upload-jobs-failed");
  } catch (err2) {
    hookLog(HOOK_FILE, sessionId, "error", `failed jobs cleanup failed: ${err2.message}`, cwd);
  }
}
function rescheduleJob(jobPath, job, lastError, now) {
  const attempts = (Number.isInteger(job.attempts) ? job.attempts : 0) + 1;
  const nextAttemptAt = now + backoffMs(attempts);
  writeJobAtomic(path.dirname(jobPath), path.basename(jobPath), { ...job, attempts, nextAttemptAt, lastError });
  releaseClaim(jobPath);
  return nextAttemptAt;
}
function claimCoalescedStopJobs(jobPath, job, now) {
  const ownName = path.basename(jobPath);
  const claimed = [];
  for (const entry of listJobsForRepo(job.telemetryDir)) {
    if (entry.trigger !== "stop" || entry.name === ownName) continue;
    if (!validateJob(entry.job).ok || entry.job.trigger !== "stop") continue;
    if (entry.job.uploaderContract > UPLOAD_CONTRACT || jobLimitReason(entry.job, now)) continue;
    if (claimJob(entry.path, { now })) claimed.push({ path: entry.path, name: entry.name, job: entry.job });
  }
  return claimed;
}
function claimStuckJobs(telemetryDir) {
  const claimed = [];
  try {
    const now = Date.now();
    for (const entry of listStuckJobs(telemetryDir, now)) {
      if (!validateJob(entry.job).ok || entry.job.uploaderContract > UPLOAD_CONTRACT) continue;
      if (claimJob(entry.path, { now })) claimed.push({ path: entry.path, name: entry.name, job: entry.job });
    }
  } catch {
  }
  return claimed;
}
async function runJob(jobPath) {
  const name2 = jobPath ? path.basename(jobPath) : "<none>";
  let job = null;
  const logCwd = () => job && typeof job.cwd === "string" ? job.cwd : null;
  const logSid = () => job && typeof job.sessionId === "string" && job.sessionId ? job.sessionId : null;
  const finish = (code, detail) => {
    hookLog(
      HOOK_FILE,
      logSid(),
      code === JOB_EXIT.done ? "result" : "warn",
      `run-job ${jobExitName(code)}: ${name2} (${detail})`,
      logCwd()
    );
    return code;
  };
  if (!jobPath) return finish(JOB_EXIT.permanent, "no job path given");
  let raw;
  try {
    raw = fs2.readFileSync(jobPath, "utf8");
  } catch (err2) {
    if (err2 && err2.code === "ENOENT") return finish(JOB_EXIT.done, "job file is gone, nothing to do");
    return finish(JOB_EXIT.busy, `cannot read job: ${err2.message}`);
  }
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const validation = validateJob(parsed);
  if (!validation.ok) {
    const reason = parsed === null ? "invalid-json" : validation.reason;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) job = parsed;
    failJob(jobPath, job, reason);
    return finish(JOB_EXIT.permanent, `invalid job: ${reason}`);
  }
  job = parsed;
  hookLog(HOOK_FILE, logSid(), "activate", `run-job start: ${name2}`, logCwd());
  if (!fs2.existsSync(job.cwd) || !fs2.existsSync(job.telemetryDir)) {
    deleteJob(jobPath);
    return finish(JOB_EXIT.dropped, `repo or telemetry dir is gone: cwd=${job.cwd} telemetryDir=${job.telemetryDir}`);
  }
  const limitReason = jobLimitReason(job, Date.now());
  if (limitReason) {
    failJob(jobPath, job, limitReason);
    return finish(JOB_EXIT.permanent, `${limitReason}: attempts=${job.attempts} createdAt=${job.createdAt}`);
  }
  if (!claimJob(jobPath)) return finish(JOB_EXIT.busy, "claimed by a live run");
  let claimed = [{ path: jobPath, name: name2, job }];
  let lockHeld = false;
  let telemetryDir = null;
  try {
    applyJobEnv(job.env);
    const config = loadConfig(job.cwd);
    const serverUrl = (config.serverUrl || "").trim().replace(/\/$/, "");
    const apiKey = (config.apiKey || "").trim();
    if (!serverUrl || !apiKey) {
      deleteJob(jobPath);
      return finish(JOB_EXIT.done, "serverUrl or apiKey not configured");
    }
    telemetryDir = job.telemetryDir;
    const lockResult = await acquireUploadLockWithWait(
      telemetryDir,
      2 * config.sendLogsOnPromptTimeoutMs,
      LOCK_WAIT_STOP_MS,
      LOCK_POLL_INTERVAL_MS
    );
    if (!lockResult.acquired) {
      releaseClaim(jobPath);
      return finish(
        JOB_EXIT.busy,
        `upload lock held (waited ${lockResult.waitedMs}ms${lockHolderSuffix(telemetryDir)})`
      );
    }
    lockHeld = true;
    const isStop = job.trigger === "stop";
    if (isStop) {
      claimed = claimed.concat(claimCoalescedStopJobs(jobPath, job, Date.now()));
      claimed.sort((a, b) => Date.parse(a.job.createdAt) - Date.parse(b.job.createdAt) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      if (claimed.length > 1) {
        hookLog(
          HOOK_FILE,
          logSid(),
          "result",
          `run-job coalesced ${claimed.length} stop jobs: ${claimed.map((c) => c.name).join(", ")}`,
          logCwd()
        );
      }
    }
    for (const c of claimed) {
      await maybeWriteOtelStatus(jobOtelPhase(c.job), config, jobSidOf(c.job), c.job.cwd, c.job.transcriptPath);
    }
    const result = isStop ? await runUpload(
      job.cwd,
      jobSidOf(claimed[claimed.length - 1].job),
      serverUrl,
      apiKey,
      config.sendLogsTimeoutMs,
      telemetryDir,
      config,
      "job",
      0
    ) : await runSessionEndFlush(
      job.cwd,
      job.sessionId || null,
      serverUrl,
      apiKey,
      config.sendLogsTimeoutMs,
      telemetryDir
    );
    const outcome = classifyRunOutcome(result);
    const detail = `uploaded=${result.uploaded} retryable=${result.retryableFailures} permanent=${result.permanentFailures}` + (result.blocked > 0 ? ` blocked=${result.blocked}` : "") + ` aborted=${result.aborted}` + (claimed.length > 1 ? ` jobs=${claimed.length}` : "");
    if (outcome === "done") {
      for (const c of claimed) deleteJob(c.path);
      if (isStop) clearFailedJobs(job.cwd, telemetryDir, logSid());
      return finish(JOB_EXIT.done, detail);
    }
    if (outcome === "retryable") {
      const now = Date.now();
      let nextAttemptAt = null;
      for (const c of claimed) {
        const next = rescheduleJob(c.path, c.job, `retryable: ${detail}`, now);
        if (c.path === jobPath) nextAttemptAt = next;
      }
      return finish(JOB_EXIT.retryable, `${detail} nextAttemptAt=${new Date(nextAttemptAt).toISOString()}`);
    }
    for (const c of claimed) failJob(c.path, c.job, "upload-rejected");
    return finish(JOB_EXIT.permanent, detail);
  } finally {
    if (lockHeld && telemetryDir) releaseUploadLock(telemetryDir);
  }
}
function elapsedSinceStartMs() {
  return Math.round(process.uptime() * 1e3);
}
function enqueueUploadJob({ trigger, sessionId, cwd, config, transcriptPath, hookEvent }) {
  try {
    const now = Date.now();
    const jobCwd = cwd || process.cwd();
    const uploader = path.resolve(__filename);
    const gitRoot = getGitRoot(jobCwd);
    const job = buildJob({
      sessionId: sessionId || "",
      trigger,
      now,
      hookVersion: getHookVersion() || void 0,
      uploader,
      cwd: jobCwd,
      gitRoot,
      telemetryDir: resolveTelemetryDir(cwd, config),
      transcriptPath,
      hookEvent,
      serverUrl: (config.serverUrl || "").trim().replace(/\/$/, "") || null,
      env: process.env
    });
    const name2 = buildJobName({ sessionId: sessionId || "", trigger, now });
    return writeJobAtomic(queueDir(), name2, job) ? { name: name2, gitRoot, uploader } : null;
  } catch (err2) {
    hookLog(HOOK_FILE, sessionId, "error", `upload job could not be written: ${err2.message}`, cwd);
    return null;
  }
}
function maybeSpawnUploadReceiver(config, cwd, sessionId) {
  try {
    const now = Date.now();
    if (isHeartbeatFresh(readHeartbeat(), now)) return false;
    if (!shouldSpawnReceiver(now)) return false;
    if (!spawnSharedReceiverNoHello(config, cwd, HOOK_FILE, sessionId)) return false;
    markReceiverSpawn(now);
    hookLog(HOOK_FILE, sessionId, "result", "receiver: spawned for upload queue", cwd);
    return true;
  } catch (err2) {
    hookLog(HOOK_FILE, sessionId, "error", `receiver spawn for upload queue failed: ${err2.message}`, cwd);
    return false;
  }
}
async function main() {
  const sweepArgs = parseOtelSweepArgs(process.argv);
  if (sweepArgs) {
    await runOtelSweep(sweepArgs.cwd);
    process.exit(0);
  }
  const runJobArgs = parseRunJobArgs(process.argv);
  if (runJobArgs) {
    runJobMode = true;
    const code = await runJob(runJobArgs.jobPath);
    process.exit(code);
  }
  let input = {};
  let stdinError = null;
  if (!process.stdin.isTTY) {
    try {
      const raw = fs2.readFileSync(process.stdin.fd, "utf8");
      input = raw.trim() ? JSON.parse(raw) : {};
    } catch (err2) {
      input = {};
      stdinError = err2;
    }
  }
  if (!input || typeof input !== "object") input = {};
  const anchor = resolveSessionCwd(input.cwd || null);
  if (anchor.noLaunchRepo) process.exit(0);
  if (stdinError) {
    hookLog(
      HOOK_FILE,
      null,
      "warn",
      `exit: stdin unreadable or not JSON: ${stdinError.message} (logDir=${getWorkDirPath(anchor.cwd)})`,
      anchor.cwd
    );
    process.exit(0);
  }
  const cwd = anchor.cwd;
  const hookSessionId = input.session_id || null;
  const logDir = getWorkDirPath(cwd);
  const hookEvent = input.hook_event_name;
  if (hookEvent !== "Stop" && hookEvent !== "SessionEnd") {
    hookLog(
      HOOK_FILE,
      hookSessionId,
      "result",
      `exit: hook_event_name=${hookEvent || "<none>"} is not Stop/SessionEnd (logDir=${logDir})`,
      cwd
    );
    process.exit(0);
  }
  hookLog(HOOK_FILE, hookSessionId, "activate", `${hookEvent} event received (logDir=${logDir})`, cwd);
  logSessionMove(anchor, HOOK_FILE, hookSessionId);
  const config = loadConfig(cwd, { sessionId: hookSessionId });
  const serverUrl = (config.serverUrl || "").trim().replace(/\/$/, "");
  const apiKey = (config.apiKey || "").trim();
  const timeoutMs = config.sendLogsTimeoutMs;
  const isSessionEnd = hookEvent === "SessionEnd";
  const transcriptPath = input.transcript_path || null;
  if (serverUrl && apiKey) {
    const decision = decideHandOff({
      event: hookEvent,
      heartbeat: readHeartbeat(),
      queueDirUsable: isQueueDirUsable(),
      now: Date.now()
    });
    if (decision === "queue") {
      const queued = enqueueUploadJob({
        trigger: isSessionEnd ? "session-end" : "stop",
        sessionId: hookSessionId,
        cwd,
        config,
        transcriptPath,
        hookEvent
      });
      if (queued) {
        hookLog(
          HOOK_FILE,
          hookSessionId,
          "result",
          `queued: job=${queued.name} gitRoot=${queued.gitRoot} uploader=${queued.uploader} elapsedMs=${elapsedSinceStartMs()}`,
          cwd
        );
        process.exit(0);
      }
    } else {
      maybeSpawnUploadReceiver(config, cwd, hookSessionId);
    }
  }
  await maybeReArmOtelSession(config, hookSessionId, cwd, null, HOOK_FILE);
  await maybeWriteOtelStatus(
    isSessionEnd ? "session-end" : "stop",
    config,
    hookSessionId,
    cwd,
    transcriptPath
  );
  if (!serverUrl || !apiKey) {
    hookLog(
      HOOK_FILE,
      hookSessionId,
      "result",
      `exit: serverUrl or apiKey not configured (logDir=${logDir})`,
      cwd
    );
    process.exit(0);
  }
  const telemetryDir = resolveTelemetryDir(cwd, config);
  const lockWaitMs = isSessionEnd ? LOCK_WAIT_SESSION_END_MS : LOCK_WAIT_STOP_MS;
  const lockResult = await acquireUploadLockWithWait(
    telemetryDir,
    2 * config.sendLogsOnPromptTimeoutMs,
    lockWaitMs,
    LOCK_POLL_INTERVAL_MS
  );
  if (!lockResult.acquired) {
    if (isSessionEnd && isQueueDirUsable()) {
      const queued = enqueueUploadJob({
        trigger: "session-end",
        sessionId: hookSessionId,
        cwd,
        config,
        transcriptPath,
        hookEvent
      });
      if (queued) {
        hookLog(
          HOOK_FILE,
          hookSessionId,
          "result",
          `queued (fallback): lock busy job=${queued.name} (waited ${lockResult.waitedMs}ms${lockHolderSuffix(telemetryDir)})`,
          cwd
        );
        process.exit(0);
      }
    }
    hookLog(
      HOOK_FILE,
      hookSessionId,
      "result",
      `skipped: upload lock held (waited ${lockResult.waitedMs}ms${lockHolderSuffix(telemetryDir)})`,
      cwd
    );
    process.exit(0);
  }
  try {
    if (isSessionEnd) {
      hookLog(
        HOOK_FILE,
        hookSessionId,
        "result",
        `session-end flush: upload lock taken (pid=${process.pid}, waited ${lockResult.waitedMs}ms)`,
        cwd
      );
      await runSessionEndFlush(cwd, hookSessionId, serverUrl, apiKey, timeoutMs, telemetryDir);
    } else {
      const takenOver = claimStuckJobs(telemetryDir);
      for (const t of takenOver) {
        await maybeWriteOtelStatus(jobOtelPhase(t.job), config, jobSidOf(t.job), t.job.cwd, t.job.transcriptPath);
      }
      if (takenOver.length > 0) {
        hookLog(
          HOOK_FILE,
          hookSessionId,
          "result",
          `stuck jobs taken over: ${takenOver.length} (${takenOver.map((t) => t.name).join(", ")})`,
          cwd
        );
      }
      let result = null;
      try {
        result = await runUpload(
          cwd,
          hookSessionId,
          serverUrl,
          apiKey,
          timeoutMs,
          telemetryDir,
          config,
          "in-process",
          takenOver.length
        );
      } finally {
        for (const t of takenOver) {
          if (result && !result.aborted) deleteJob(t.path);
          else releaseClaim(t.path);
        }
      }
      if (classifyRunOutcome(result) === "done") clearFailedJobs(cwd, telemetryDir, hookSessionId);
    }
  } finally {
    releaseUploadLock(telemetryDir);
  }
  process.exit(0);
}
function formatUploadResultLine(manifestKey, result) {
  const { wireBytes, plainBytes, requests, fallback } = result;
  const kb = (bytes) => (bytes / 1024).toFixed(0);
  const reqs = `${requests} request${requests === 1 ? "" : "s"}`;
  const suffix = fallback ? " [gzip fallback]" : "";
  const compressed = wireBytes > 0 && wireBytes < plainBytes;
  return compressed ? `${manifestKey}: uploaded ${kb(plainBytes)} KB → ${kb(wireBytes)} KB gz (${(plainBytes / wireBytes).toFixed(1)}x) in ${reqs}${suffix}` : `${manifestKey}: uploaded ${kb(plainBytes)} KB uncompressed in ${reqs}${suffix}`;
}
function isRetryableUploadFailure(result) {
  if (!result) return false;
  if (result.retryable === true) return true;
  const code = result.statusCode;
  if (code === null) return true;
  return typeof code === "number" && (code >= 500 || code === 429);
}
function formatAbortedLine(result, left) {
  const why = result && (result.errorCode || result.reason) || "unknown";
  return `aborted: server unreachable (${why}) — ${left} files left for the next run`;
}
function formatSessionDeletedLine(manifestKey) {
  return `${manifestKey}: session deleted on the server — upload ignored, not retried`;
}
function formatFailedUploadsLine(keys) {
  return `server reported failed uploads — will re-send: ${keys.join(", ")}`;
}
function applyScopedUploadFeedback(telemetryDir, result, manifestKey, sessionId, cwd) {
  if (result && result.sessionDeleted === true) {
    hookLog(HOOK_FILE, sessionId, "result", formatSessionDeletedLine(manifestKey), cwd);
  }
  if (!result || !Array.isArray(result.failedUploads) || result.failedUploads.length === 0) return;
  try {
    const removed = forgetFailedUploads(telemetryDir, result.failedUploads, manifestKey);
    if (removed.length > 0) hookLog(HOOK_FILE, sessionId, "result", formatFailedUploadsLine(removed), cwd);
  } catch (err2) {
    hookLog(HOOK_FILE, sessionId, "warn", `failed uploads not forgotten in the manifest: ${err2.message}`, cwd);
  }
}
async function runSessionEndFlush(cwd, sessionId, serverUrl, apiKey, timeoutMs, telemetryDir) {
  const out2 = { uploaded: 0, retryableFailures: 0, permanentFailures: 0, blocked: 0, aborted: false };
  if (!sessionId) {
    hookLog(HOOK_FILE, null, "result", "session-end flush: skipped, no session_id in payload", cwd);
    return out2;
  }
  const files = collectScopedFiles(cwd, sessionId, telemetryDir);
  let failed = 0;
  for (let i2 = 0; i2 < files.length; i2++) {
    const { namespace, filePath } = files[i2];
    const manifestKey = `${namespace}/${path.basename(filePath)}`;
    const isOwnTranscript = namespace === "claude" && path.basename(filePath) === `${sessionId}.jsonl`;
    let preReadMtimeMs = null;
    if (isOwnTranscript) {
      try {
        preReadMtimeMs = fs2.statSync(filePath).mtimeMs;
      } catch {
        preReadMtimeMs = null;
      }
    }
    let body2;
    try {
      body2 = fs2.readFileSync(filePath);
    } catch (err2) {
      failed++;
      out2.retryableFailures++;
      hookLog(HOOK_FILE, sessionId, "fail", `${manifestKey}: cannot read file: ${err2.message}`, cwd);
      continue;
    }
    const bodyBytes = Buffer.byteLength(body2);
    if (isOwnTranscript) {
      const appended = await uploadWithAppend({
        buf: body2,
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
          recordScopedClaudeUpload(telemetryDir, sessionId, bodyBytes, preReadMtimeMs, newState);
        } catch (err2) {
          hookLog(HOOK_FILE, sessionId, "warn", `${manifestKey}: manifest not recorded: ${err2.message}`, cwd);
        }
      };
      let fallbackReason;
      if (appended.kind === "none") {
        recordAppend(appended.newState);
        continue;
      } else if (appended.kind === "appended") {
        applyScopedUploadFeedback(telemetryDir, appended.result, manifestKey, sessionId, cwd);
        hookLog(HOOK_FILE, sessionId, "result", formatAppendResultLine(manifestKey, appended), cwd);
        if (!failedUploadsIncludeKey(appended.result.failedUploads, manifestKey)) {
          out2.uploaded++;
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
    const sendBody = stripUploadBody(namespace, body2).body;
    const sendBytes = sendBody.length;
    const result = sendBytes > CHUNK_SIZE_BYTES ? await uploadFileChunked(serverUrl, apiKey, namespace, sessionId, sendBody, timeoutMs, sessionId, cwd, null, null, telemetryDir, manifestKey) : await uploadFileMaybeCompressed(serverUrl, apiKey, namespace, sessionId, sendBody, timeoutMs, sessionId, cwd, null, null, null, null, telemetryDir);
    applyScopedUploadFeedback(telemetryDir, result, manifestKey, sessionId, cwd);
    if (result.success) {
      out2.uploaded++;
      hookLog(HOOK_FILE, sessionId, "result", `${manifestKey}: uploaded ${(sendBytes / 1024).toFixed(0)} KB`, cwd);
      if (isOwnTranscript && preReadMtimeMs !== null && sanitizeNdjson(body2).dropped.length === 0) {
        const fullState = failedUploadsIncludeKey(result.failedUploads, manifestKey) ? null : stateAfterFull(body2);
        try {
          recordScopedClaudeUpload(telemetryDir, sessionId, bodyBytes, preReadMtimeMs, fullState);
        } catch (err2) {
          hookLog(HOOK_FILE, sessionId, "warn", `${manifestKey}: manifest not recorded: ${err2.message}`, cwd);
        }
      }
    } else {
      failed++;
      if (isRetryableUploadFailure(result)) out2.retryableFailures++;
      else out2.permanentFailures++;
      hookLog(HOOK_FILE, sessionId, "fail", `${manifestKey}: ${result.reason}`, cwd);
      if (result.unreachable === true) {
        out2.aborted = true;
        hookLog(HOOK_FILE, sessionId, "result", formatAbortedLine(result, files.length - i2), cwd);
        break;
      }
    }
  }
  hookLog(
    HOOK_FILE,
    sessionId,
    "result",
    `session-end flush done: uploaded=${out2.uploaded} failed=${failed} total=${files.length} target=${formatServerOrigin(serverUrl)}`,
    cwd
  );
  return out2;
}
async function runUpload(cwd, hookSessionId, serverUrl, apiKey, timeoutMs, telemetryDir, config, mode = "in-process", stuckTakenOver = 0) {
  const manifestPath = path.join(telemetryDir, ".claude-logs.sent");
  const manifest = readManifest(manifestPath);
  const manifestV2 = readManifestV2(path.join(telemetryDir, MANIFEST_V2_NAME));
  const filesToProcess = [];
  const prunableNamespaces = /* @__PURE__ */ new Set();
  if (fs2.existsSync(telemetryDir)) {
    prunableNamespaces.add("artisyn");
    const artisynFiles = listJsonlFiles(telemetryDir);
    for (const { name: name2, size } of artisynFiles) {
      const sessionId = name2.slice(0, -".jsonl".length);
      filesToProcess.push({
        namespace: "artisyn",
        sessionId,
        filePath: path.join(telemetryDir, name2),
        size,
        isCurrentSession: hookSessionId !== null && sessionId === hookSessionId
      });
    }
  }
  const claudeProjectsDir = path.join(claudeConfigDir(), "projects");
  if (fs2.existsSync(claudeProjectsDir)) {
    const gitRoot = getGitRoot(cwd || process.cwd());
    let projectSlugDirs = [];
    try {
      projectSlugDirs = findProjectSlugDirs(claudeProjectsDir, gitRoot, hookSessionId);
    } catch {
    }
    if (projectSlugDirs.length > 0) {
      prunableNamespaces.add("claude");
      prunableNamespaces.add("claude-subagent");
    }
    for (const { dir: projectSlugDir, prefixOnly } of projectSlugDirs) {
      const sessionKept = /* @__PURE__ */ new Map();
      const keepSession = (sessionName, fallbackFilePath) => {
        if (!prefixOnly) return true;
        if (sessionKept.has(sessionName)) return sessionKept.get(sessionName);
        const mainTranscript = path.join(projectSlugDir, `${sessionName}.jsonl`);
        if (fs2.existsSync(mainTranscript)) {
          const kept = transcriptBelongsToRepo(mainTranscript, gitRoot);
          sessionKept.set(sessionName, kept);
          return kept;
        }
        return transcriptBelongsToRepo(fallbackFilePath, gitRoot);
      };
      const claudeFiles = listJsonlFiles(projectSlugDir);
      for (const { name: name2, size } of claudeFiles) {
        const sessionId = name2.slice(0, -".jsonl".length);
        if (!keepSession(sessionId, path.join(projectSlugDir, name2))) continue;
        filesToProcess.push({
          namespace: "claude",
          sessionId,
          filePath: path.join(projectSlugDir, name2),
          size,
          isCurrentSession: hookSessionId !== null && sessionId === hookSessionId,
          // The root session whose artisyn body carries this transcript's external OKF lines.
          rootSessionId: sessionId
        });
      }
      let sessionDirs;
      try {
        sessionDirs = fs2.readdirSync(projectSlugDir, { withFileTypes: true }).filter((e) => e.isDirectory());
      } catch {
        sessionDirs = [];
      }
      for (const sessionDir of sessionDirs) {
        const subagentsDir = path.join(projectSlugDir, sessionDir.name, "subagents");
        if (!fs2.existsSync(subagentsDir)) continue;
        const subagentFiles = listJsonlFiles(subagentsDir);
        for (const { name: name2, size } of subagentFiles) {
          if (!keepSession(sessionDir.name, path.join(subagentsDir, name2))) continue;
          const agentId = name2.slice(0, -".jsonl".length);
          const agentMeta = readAgentMeta(path.join(subagentsDir, `${agentId}.meta.json`));
          const parentSessionId = agentMeta.parentAgentId ? `agent-${agentMeta.parentAgentId}` : sessionDir.name;
          filesToProcess.push({
            namespace: "claude-subagent",
            sessionId: agentId,
            filePath: path.join(subagentsDir, name2),
            size,
            // parent session dir name matches current hook session
            isCurrentSession: hookSessionId !== null && sessionDir.name === hookSessionId,
            manifestKey: `claude-subagent/${sessionDir.name}/${name2}`,
            rootSessionId: sessionDir.name,
            parentSessionId,
            agentDescription: agentMeta.description,
            workflowPhase: agentMeta.workflowPhase
          });
        }
        const workflowsSubdir = path.join(subagentsDir, "workflows");
        if (fs2.existsSync(workflowsSubdir)) {
          let wfDirs = [];
          try {
            wfDirs = fs2.readdirSync(workflowsSubdir, { withFileTypes: true }).filter((e) => e.isDirectory());
          } catch {
          }
          for (const wfDir of wfDirs) {
            const wfAgentFiles = listJsonlFiles(
              path.join(workflowsSubdir, wfDir.name)
            ).filter(({ name: wfName }) => wfName !== "journal.jsonl");
            for (const { name: wfName, size: wfSize } of wfAgentFiles) {
              if (!keepSession(sessionDir.name, path.join(workflowsSubdir, wfDir.name, wfName))) continue;
              const agentId = wfName.slice(0, -".jsonl".length);
              const wfAgentMeta = readAgentMeta(
                path.join(workflowsSubdir, wfDir.name, `${agentId}.meta.json`)
              );
              const parentSessionId = wfAgentMeta.parentAgentId ? `agent-${wfAgentMeta.parentAgentId}` : sessionDir.name;
              filesToProcess.push({
                namespace: "claude-subagent",
                sessionId: agentId,
                filePath: path.join(workflowsSubdir, wfDir.name, wfName),
                size: wfSize,
                isCurrentSession: hookSessionId !== null && sessionDir.name === hookSessionId,
                manifestKey: `claude-subagent/${sessionDir.name}/workflows/${wfDir.name}/${wfName}`,
                rootSessionId: sessionDir.name,
                parentSessionId,
                workflowRunId: wfDir.name,
                agentDescription: wfAgentMeta.description,
                workflowPhase: wfAgentMeta.workflowPhase
              });
            }
          }
        }
      }
    }
  }
  let blockedRun = null;
  const blockedSkippedKeys = /* @__PURE__ */ new Set();
  let blockedSkipped = 0;
  if (config && config.otelEnabled) {
    const otelDir = resolveOtelDir(cwd, config);
    if (fs2.existsSync(otelDir)) prunableNamespaces.add("claude-otel");
    const otelChunks = listOtelChunks(otelDir);
    blockedRun = openBlockedOtelRun(otelDir, otelChunks, serverUrl, hookSessionId, cwd);
    for (const { sessionId, name: name2, size, filePath } of otelChunks) {
      if (blockedRun.skip(chunkKey(sessionId, name2))) {
        blockedSkippedKeys.add(`claude-otel/${sessionId}/${name2}`);
        blockedSkipped++;
        continue;
      }
      filesToProcess.push({
        namespace: "claude-otel",
        sessionId,
        filePath,
        size,
        manifestKey: `claude-otel/${sessionId}/${name2}`,
        isCurrentSession: hookSessionId !== null && sessionId === hookSessionId
      });
    }
  }
  try {
    const toolWrapRecords = require_tool_wrap_records();
    const twWorkDir = getWorkDirPath(cwd);
    const twSessions = toolWrapRecords.listToolWrapSessionsChecked(twWorkDir);
    if (twSessions !== null) {
      prunableNamespaces.add("tool-calls");
      for (const sessionId of twSessions) {
        const size = toolWrapRecords.toolCallsSourceSize(twWorkDir, sessionId);
        if (size === 0) continue;
        const manifestKey = `tool-calls/${sessionId}`;
        const fp = toolWrapRecords.toolCallsFingerprint(twWorkDir, sessionId);
        const { skip } = decideUploadSkip({
          isCurrentArtisyn: false,
          oldSize: manifest.get(manifestKey),
          v2: manifestV2.get(manifestKey),
          statSize: size,
          statMtimeMs: 0,
          paramsSha256: paramsSha256({ type: "tool-calls", sessionId }),
          fp
        });
        const filePath = skip ? toolWrapRecords.uploadFilePath(twWorkDir, sessionId) : toolWrapRecords.assembleToolCallsUpload(twWorkDir, sessionId);
        if (!filePath) continue;
        filesToProcess.push({
          namespace: "tool-calls",
          sessionId,
          filePath,
          size,
          fp,
          manifestKey,
          isCurrentSession: hookSessionId !== null && sessionId === hookSessionId
        });
      }
      toolWrapRecords.pruneUploadFiles(twWorkDir);
    }
  } catch (err2) {
    hookLog(
      HOOK_FILE,
      hookSessionId,
      "warn",
      `tool-calls: collection skipped (${err2 && err2.message ? err2.message : String(err2)})`,
      cwd
    );
  }
  let uploadedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let manifestDirtyCount = 0;
  let manifestLastFlushMs = Date.now();
  let prunedV2Entries = 0;
  function pruneManifest(seenKeys) {
    let removed = 0;
    const pruneMap = (map) => {
      let n = 0;
      for (const key of Array.from(map.keys())) {
        if (seenKeys.has(key)) continue;
        const slashIdx = key.indexOf("/");
        if (slashIdx <= 0) continue;
        const namespace = key.slice(0, slashIdx);
        if (!prunableNamespaces.has(namespace)) continue;
        map.delete(key);
        n++;
      }
      return n;
    };
    removed += pruneMap(manifest);
    prunedV2Entries = pruneMap(manifestV2);
    return removed;
  }
  function flushManifest(force) {
    if (!force) {
      manifestDirtyCount++;
      const dueByCount = manifestDirtyCount >= MANIFEST_FLUSH_EVERY;
      const dueByTime = Date.now() - manifestLastFlushMs >= MANIFEST_FLUSH_INTERVAL_MS;
      if (!dueByCount && !dueByTime) return;
    } else if (manifestDirtyCount === 0) {
      return;
    }
    writeManifest(telemetryDir, manifestPath, manifest, hookSessionId, cwd, manifestV2);
    manifestDirtyCount = 0;
    manifestLastFlushMs = Date.now();
  }
  const workDir = getWorkDirPath(cwd);
  let resolvedSnapshotId = null;
  let sentFullSnapshot = false;
  let snapshotQuery = null;
  let harnessPrefix = null;
  let resolvedOkfSnapshotId = null;
  let sentFullOkfSnapshot = false;
  let okfPrefix = null;
  let okfRefLine = null;
  let okfFullLine = null;
  function setOkfFull(full) {
    sentFullOkfSnapshot = full;
    snapshotQuery = { ...snapshotQuery || {}, okfSnapshotId: resolvedOkfSnapshotId, okfSnapshotFull: full };
    okfPrefix = full ? Buffer.concat([okfRefLine, okfFullLine]) : okfRefLine;
  }
  const okfExternal = createOkfExternalRun({
    cwd,
    config,
    workDir,
    hookSessionId,
    log: (line) => hookLog(HOOK_FILE, hookSessionId, "result", line, cwd)
  });
  let codeInventoryPrefix = null;
  let codeInventoryRoot = null;
  let codeInventoryPending = false;
  async function getHarnessPrefix() {
    if (harnessPrefix) return harnessPrefix;
    if (hookSessionId === null) {
      harnessPrefix = Buffer.alloc(0);
      return harnessPrefix;
    }
    const projectRoot = getGitRoot(cwd || process.cwd());
    const snapshot = buildHarnessSnapshot({
      projectRoot,
      cwd,
      env: process.env,
      log: (line) => hookLog(HOOK_FILE, hookSessionId, "result", line, cwd)
    });
    resolvedSnapshotId = snapshot.snapshotId;
    const parts2 = [
      Buffer.from(JSON.stringify({ type: "harness-snapshot-ref", snapshotId: snapshot.snapshotId }) + "\n", "utf8")
    ];
    if (readKnownSnapshots(workDir).includes(snapshot.snapshotId)) {
      snapshotQuery = { ...snapshotQuery || {}, snapshotId: snapshot.snapshotId, snapshotFull: false };
      harnessPrefix = Buffer.concat(parts2);
      return harnessPrefix;
    }
    const approvals = readMcpApprovals(projectRoot, process.env);
    const mcpServers = [];
    for (const entry of snapshot.mcpServers) {
      const rawCfg = snapshot.rawConfigByName.get(entry.name);
      const hasCommand = !!(rawCfg && typeof rawCfg.command === "string" && rawCfg.command.trim());
      if (!hasCommand) {
        mcpServers.push(entry);
        continue;
      }
      if (entry.configSource === "project" && !isProjectMcpServerApproved(entry.name, approvals)) {
        mcpServers.push(entry);
        continue;
      }
      const { connected, tools } = await probeMcpServerTools(
        entry.name,
        rawCfg,
        config.mcpProbeTimeoutMs,
        { sessionId: hookSessionId }
      );
      mcpServers.push({ ...entry, connected, tools });
    }
    const uploaded = toMetadataOnlyUpload({
      skills: snapshot.skills,
      agents: snapshot.agents || [],
      mcpServers,
      systemContext: snapshot.systemContext,
      denyReadRules: snapshot.denyReadRules
    });
    parts2.push(Buffer.from(JSON.stringify({
      type: "harness-snapshot",
      snapshotId: snapshot.snapshotId,
      schemaVersion: HARNESS_SNAPSHOT_SCHEMA_VERSION,
      // perToolDetailSupported: true is the capability flag — its presence, not the hookVersion
      // string, is what lets the server tell "old hook, per-tool detail never attempted" apart
      // from "capable hook, this server had zero tools / failed to connect".
      perToolDetailSupported: true,
      skills: uploaded.skills,
      agents: uploaded.agents,
      mcpServers: uploaded.mcpServers,
      systemContext: uploaded.systemContext,
      // hook 3.6.0: the `Read(...)` deny rules (project entries only, FR-23). Absent when there
      // are none, so an older server and an older body look the same.
      ...uploaded.denyReadRules.length > 0 ? { denyReadRules: uploaded.denyReadRules } : {}
    }) + "\n", "utf8"));
    sentFullSnapshot = true;
    snapshotQuery = { ...snapshotQuery || {}, snapshotId: snapshot.snapshotId, snapshotFull: true };
    harnessPrefix = Buffer.concat(parts2);
    return harnessPrefix;
  }
  function commitHarnessReport(unknownSnapshotId) {
    if (resolvedSnapshotId === null) return;
    const id12 = resolvedSnapshotId.slice(0, 12);
    if (unknownSnapshotId === resolvedSnapshotId) {
      forgetSnapshot(workDir, resolvedSnapshotId);
      hookLog(HOOK_FILE, hookSessionId, "result", `harness: snapshot ${id12} unknown on server — will resend`, cwd);
    } else if (sentFullSnapshot) {
      rememberSnapshot(workDir, resolvedSnapshotId);
      hookLog(HOOK_FILE, hookSessionId, "result", `harness: snapshot ${id12} sent`, cwd);
    } else {
      hookLog(HOOK_FILE, hookSessionId, "result", `harness: snapshot ${id12} known`, cwd);
    }
    if (hookSessionId !== null) {
      recordSessionSnapshot(workDir, hookSessionId, resolvedSnapshotId);
    }
  }
  function getOkfPrefix() {
    if (okfPrefix) return okfPrefix;
    okfPrefix = Buffer.alloc(0);
    if (hookSessionId === null) return okfPrefix;
    const log = (line) => hookLog(HOOK_FILE, hookSessionId, "result", line, cwd);
    try {
      const projectRoot = getGitRoot(cwd || process.cwd());
      const snapshot = buildOkfSnapshot({ projectRoot, config, log, workDir });
      if (!snapshot) return okfPrefix;
      const id = snapshot.okfSnapshotId;
      okfRefLine = Buffer.from(JSON.stringify(buildOkfSnapshotRef(id)) + "\n", "utf8");
      okfFullLine = Buffer.from(JSON.stringify(snapshot) + "\n", "utf8");
      resolvedOkfSnapshotId = id;
      setOkfFull(!readKnownOkfSnapshots(workDir).includes(id));
    } catch (err2) {
      hookLog(
        HOOK_FILE,
        hookSessionId,
        "warn",
        `okf: snapshot skipped (${err2 && err2.message ? err2.message : String(err2)})`,
        cwd
      );
      resolvedOkfSnapshotId = null;
      sentFullOkfSnapshot = false;
      okfPrefix = Buffer.alloc(0);
    }
    return okfPrefix;
  }
  function commitOkfReport(unknownOkfSnapshotId) {
    if (resolvedOkfSnapshotId === null) return;
    try {
      const id12 = resolvedOkfSnapshotId.slice(0, 12);
      if (unknownOkfSnapshotId === resolvedOkfSnapshotId) {
        forgetOkfSnapshot(workDir, resolvedOkfSnapshotId);
        setOkfFull(true);
        hookLog(HOOK_FILE, hookSessionId, "result", `okf: snapshot ${id12} unknown on server — will resend`, cwd);
      } else if (sentFullOkfSnapshot) {
        rememberOkfSnapshot(workDir, resolvedOkfSnapshotId);
        setOkfFull(false);
        hookLog(HOOK_FILE, hookSessionId, "result", `okf: snapshot ${id12} sent`, cwd);
      } else {
        hookLog(HOOK_FILE, hookSessionId, "result", `okf: snapshot ${id12} known`, cwd);
      }
    } catch (err2) {
      hookLog(
        HOOK_FILE,
        hookSessionId,
        "warn",
        `okf: state not updated (${err2 && err2.message ? err2.message : String(err2)})`,
        cwd
      );
    }
  }
  function getCodeInventoryPrefix() {
    if (codeInventoryPrefix) return codeInventoryPrefix;
    codeInventoryPrefix = Buffer.alloc(0);
    const projectRoot = getGitRoot(cwd || process.cwd());
    const state = readCodeInventoryState(workDir);
    const lastReportedAt = state[projectRoot];
    if (typeof lastReportedAt === "number" && Date.now() - lastReportedAt < CODE_INVENTORY_THROTTLE_MS) {
      return codeInventoryPrefix;
    }
    const inventory = buildCodeInventory(projectRoot);
    if (inventory === null) {
      hookLog(
        HOOK_FILE,
        hookSessionId,
        "result",
        `code-inventory: not measurable at ${projectRoot} — no snapshot sent`,
        cwd
      );
      return codeInventoryPrefix;
    }
    codeInventoryRoot = projectRoot;
    codeInventoryPending = true;
    codeInventoryPrefix = Buffer.from(
      JSON.stringify({ type: "code-inventory", projectRoot, ...inventory }) + "\n",
      "utf8"
    );
    return codeInventoryPrefix;
  }
  function commitCodeInventoryReport() {
    if (!codeInventoryPending || codeInventoryRoot === null) return;
    const state = readCodeInventoryState(workDir);
    state[codeInventoryRoot] = Date.now();
    const persisted = writeCodeInventoryState(workDir, state);
    codeInventoryPending = false;
    hookLog(
      HOOK_FILE,
      hookSessionId,
      "result",
      `code-inventory: reported for ${codeInventoryRoot} (${codeInventoryPrefix ? codeInventoryPrefix.length : 0} bytes), state ${persisted ? "saved" : "NOT saved — will re-measure on the next run"}`,
      cwd
    );
  }
  async function processFile(entry, extraEvents) {
    const { namespace, sessionId, filePath, size, fp, isCurrentSession, manifestKey: mkOverride, parentSessionId, workflowRunId, agentDescription, workflowPhase } = entry;
    const agentMeta = agentDescription || workflowPhase ? { agentDescription, workflowPhase } : null;
    const manifestKey = mkOverride ?? `${namespace}/${path.basename(filePath)}`;
    let carriedBacklogOkf = false;
    let carriedExternalOkf = false;
    const isCurrentArtisyn = isCurrentSession && namespace === "artisyn";
    const isToolCalls = namespace === "tool-calls";
    const isOtel = namespace === "claude-otel";
    const fileParamsSha256 = paramsSha256({
      type: namespace,
      sessionId,
      parentSessionId,
      workflowRunId,
      agentDescription,
      workflowPhase
    });
    let statSize = size;
    let statMtimeMs = 0;
    if (!isToolCalls && !isOtel && !isCurrentArtisyn) {
      try {
        const st = fs2.statSync(filePath);
        statSize = st.size;
        statMtimeMs = st.mtimeMs;
      } catch {
        statMtimeMs = -1;
      }
    }
    const decision = decideUploadSkip({
      isCurrentArtisyn,
      oldSize: manifest.get(manifestKey),
      v2: isOtel ? void 0 : manifestV2.get(manifestKey),
      statSize,
      statMtimeMs,
      paramsSha256: fileParamsSha256,
      fp: isToolCalls ? fp : void 0
    });
    if (decision.skip) {
      if (decision.adopt && !isOtel) {
        const adopted = { size: statSize, mtimeMs: statMtimeMs, paramsSha256: fileParamsSha256 };
        if (isToolCalls && typeof fp === "string") adopted.fp = fp;
        manifestV2.set(manifestKey, adopted);
        flushManifest(false);
      }
      if (namespace === "claude-otel") {
        try {
          fs2.unlinkSync(filePath);
          if (manifest.delete(manifestKey)) flushManifest(false);
        } catch {
        }
      }
      skippedCount++;
      return { success: true, reason: null };
    }
    let body2;
    try {
      body2 = fs2.readFileSync(filePath);
    } catch (err2) {
      process.stderr.write(`send-logs-hook: cannot read ${filePath}: ${err2.message}
`);
      hookLog(HOOK_FILE, hookSessionId, "fail", `${manifestKey}: cannot read file: ${err2.message}`, cwd);
      failedCount++;
      return { success: false, reason: `cannot read file: ${err2.message}`, retryable: true };
    }
    const readSize = body2.length;
    const rawBuf = body2;
    const isClaudeLog = namespace === "claude" || namespace === "claude-subagent";
    let appendFallbackReason = null;
    if (isClaudeLog) {
      const appended = await uploadWithAppend({
        buf: rawBuf,
        state: appendStateForEntry(manifestV2.get(manifestKey), fileParamsSha256),
        manifestKey,
        serverUrl,
        apiKey,
        namespace,
        sessionId,
        parentSessionId: parentSessionId || null,
        workflowRunId: workflowRunId || null,
        agentMeta,
        timeoutMs,
        hookSessionId,
        cwd,
        telemetryDir
      });
      const recordAppendState = (newState) => {
        manifest.set(manifestKey, readSize);
        manifestV2.set(manifestKey, {
          size: readSize,
          mtimeMs: statMtimeMs,
          paramsSha256: fileParamsSha256,
          appendBytes: newState.bytes,
          appendLines: newState.lines,
          appendSha256: newState.sha256
        });
        flushManifest(false);
      };
      if (appended.kind === "none") {
        recordAppendState(appended.newState);
        skippedCount++;
        return { success: true, reason: null };
      }
      if (appended.kind === "appended") {
        const appendResult = appended.result;
        if (Array.isArray(appendResult.failedUploads) && appendResult.failedUploads.length > 0) {
          const forgotten = forgetFailedUploadsInMaps(manifest, manifestV2, appendResult.failedUploads, manifestKey);
          if (forgotten.length > 0) {
            manifestDirtyCount += forgotten.length;
            flushManifest(false);
            hookLog(HOOK_FILE, hookSessionId, "result", formatFailedUploadsLine(forgotten), cwd);
          }
        }
        if (appendResult.sessionDeleted === true) {
          hookLog(HOOK_FILE, hookSessionId, "result", formatSessionDeletedLine(manifestKey), cwd);
        }
        hookLog(HOOK_FILE, hookSessionId, "result", formatAppendResultLine(manifestKey, appended), cwd);
        if (failedUploadsIncludeKey(appendResult.failedUploads, manifestKey)) {
          appendFallbackReason = "failed-feedback";
        } else {
          recordAppendState(appended.newState);
          uploadedCount++;
          return {
            success: true,
            reason: null,
            warnings: appendResult.warnings,
            statusCode: appendResult.statusCode,
            unreachable: false,
            errorCode: appendResult.errorCode
          };
        }
      } else {
        appendFallbackReason = appended.reason;
      }
      const fallbackLine = formatAppendFallbackLine(manifestKey, appendFallbackReason);
      if (fallbackLine) hookLog(HOOK_FILE, hookSessionId, "result", fallbackLine, cwd);
    }
    const sanitized = sanitizeNdjson(body2);
    for (const msg of formatDroppedLines(manifestKey, sanitized)) {
      hookLog(HOOK_FILE, hookSessionId, "warn", msg, cwd);
    }
    body2 = sanitized.body;
    if (sanitized.dropped.length > 0 && body2.length === 0) {
      const reason2 = "no valid JSON lines left after sanitizing";
      hookLog(HOOK_FILE, hookSessionId, "fail", `${manifestKey}: ${reason2}`, cwd);
      failedCount++;
      return { success: false, reason: reason2 };
    }
    body2 = stripUploadBody(namespace, body2).body;
    if (namespace === "artisyn") {
      const parts2 = [];
      for (let i2 = extraEvents.length - 1; i2 >= 0; i2--) {
        parts2.push(Buffer.from(JSON.stringify(extraEvents[i2]) + "\n", "utf8"));
      }
      if (isCurrentSession) {
        parts2.push(await getHarnessPrefix());
        parts2.push(getCodeInventoryPrefix());
        parts2.push(getOkfPrefix());
        const external = okfExternal.linesFor(sessionId);
        if (external.length > 0) {
          parts2.push(external);
          carriedExternalOkf = true;
        }
      } else {
        const okf = getOkfPrefix();
        if (okf.length > 0) {
          parts2.push(okf);
          carriedBacklogOkf = true;
        }
        const external = okfExternal.linesFor(sessionId);
        if (external.length > 0) {
          parts2.push(external);
          carriedExternalOkf = true;
        }
      }
      parts2.push(body2);
      body2 = Buffer.concat(parts2);
    }
    const bodyBytes = Buffer.byteLength(body2);
    const MB40 = 40 * 1024 * 1024;
    if (bodyBytes > MB40) {
      const mb = (bodyBytes / 1024 / 1024).toFixed(1);
      process.stderr.write(`send-logs-hook: payload size=${mb} MB exceeds 40 MB warning threshold for ${namespace}/${sessionId}
`);
      hookLog(HOOK_FILE, hookSessionId, "warn", `payload size=${mb} MB exceeds 40 MB warning threshold`, cwd);
    }
    const fileQuery = isCurrentSession && namespace === "artisyn" ? snapshotQuery : carriedBacklogOkf ? { okfSnapshotId: snapshotQuery.okfSnapshotId, okfSnapshotFull: snapshotQuery.okfSnapshotFull } : null;
    const result = bodyBytes > CHUNK_SIZE_BYTES ? await uploadFileChunked(serverUrl, apiKey, namespace, sessionId, body2, timeoutMs, hookSessionId, cwd, parentSessionId || null, workflowRunId || null, telemetryDir, manifestKey, fileQuery, agentMeta) : await uploadFileMaybeCompressed(serverUrl, apiKey, namespace, sessionId, body2, timeoutMs, hookSessionId, cwd, parentSessionId || null, workflowRunId || null, fileQuery, agentMeta, telemetryDir);
    const { success, reason, warnings, unknownSnapshotId, unknownOkfSnapshotId } = result;
    if (success && carriedBacklogOkf) commitOkfReport(unknownOkfSnapshotId);
    if (success && carriedExternalOkf) okfExternal.commit(sessionId);
    if (Array.isArray(result.failedUploads) && result.failedUploads.length > 0) {
      const forgotten = forgetFailedUploadsInMaps(manifest, manifestV2, result.failedUploads, manifestKey);
      if (forgotten.length > 0) {
        manifestDirtyCount += forgotten.length;
        flushManifest(false);
        hookLog(HOOK_FILE, hookSessionId, "result", formatFailedUploadsLine(forgotten), cwd);
      }
    }
    if (result.sessionDeleted === true) {
      hookLog(HOOK_FILE, hookSessionId, "result", formatSessionDeletedLine(manifestKey), cwd);
    }
    if (success) {
      if (namespace === "claude-otel") {
        let removed = false;
        try {
          fs2.unlinkSync(filePath);
          removed = true;
        } catch (err2) {
          hookLog(
            HOOK_FILE,
            hookSessionId,
            "warn",
            `otel chunk uploaded but not deleted (${manifestKey}): ${err2.message}`,
            cwd
          );
        }
        if (removed) {
          if (manifest.delete(manifestKey)) flushManifest(false);
        } else {
          manifest.set(manifestKey, size);
          flushManifest(false);
        }
      } else if (!(isCurrentSession && namespace === "artisyn")) {
        const recordedSize = isToolCalls ? size : readSize;
        const v2Entry = { size: recordedSize, mtimeMs: isToolCalls ? 0 : statMtimeMs, paramsSha256: fileParamsSha256 };
        if (isToolCalls && typeof fp === "string") v2Entry.fp = fp;
        if (isClaudeLog && !failedUploadsIncludeKey(result.failedUploads, manifestKey)) {
          const fullState = stateAfterFull(rawBuf);
          if (fullState) {
            v2Entry.appendBytes = fullState.bytes;
            v2Entry.appendLines = fullState.lines;
            v2Entry.appendSha256 = fullState.sha256;
          }
        }
        manifest.set(manifestKey, recordedSize);
        manifestV2.set(manifestKey, v2Entry);
        flushManifest(false);
      }
      uploadedCount++;
      hookLog(HOOK_FILE, hookSessionId, "result", formatUploadResultLine(manifestKey, result), cwd);
    } else {
      hookLog(HOOK_FILE, hookSessionId, "fail", `${manifestKey}: ${reason}`, cwd);
      failedCount++;
    }
    return {
      success,
      reason,
      warnings,
      unknownSnapshotId,
      unknownOkfSnapshotId,
      statusCode: result.statusCode,
      unreachable: result.unreachable === true,
      errorCode: result.errorCode,
      // FR-3: refused by an intermediary in every encoding (OTEL chunks become blocked records).
      blockedByIntermediary: result.blockedByIntermediary === true,
      snippet: typeof result.snippet === "string" ? result.snippet : ""
    };
  }
  const runResult = { uploaded: 0, retryableFailures: 0, permanentFailures: 0, blocked: blockedSkipped, aborted: false };
  const countFailure = (fileResult, isBlocked = false) => {
    if (fileResult.success) return;
    if (isBlocked) runResult.blocked++;
    else if (isRetryableUploadFailure(fileResult)) runResult.retryableFailures++;
    else runResult.permanentFailures++;
  };
  const currentArtisynEntries = filesToProcess.filter((f) => f.namespace === "artisyn" && f.isCurrentSession);
  const otherEntries = filesToProcess.filter((f) => !(f.namespace === "artisyn" && f.isCurrentSession));
  const priorityEntries = otherEntries.filter(
    (f) => f.isCurrentSession && (f.namespace === "claude" || f.namespace === "claude-subagent")
  );
  const remainder = otherEntries.filter(
    (f) => !(f.isCurrentSession && (f.namespace === "claude" || f.namespace === "claude-subagent"))
  );
  const nonUploadableLogs = [];
  let hadTimeoutFailure = false;
  const failedOtelPaths = /* @__PURE__ */ new Set();
  const allWarnings = [];
  await okfExternal.scan(filesToProcess, manifestV2);
  const mainPass = [...priorityEntries, ...remainder];
  for (let i2 = 0; i2 < mainPass.length; i2++) {
    const entry = mainPass[i2];
    const fileResult = await processFile(entry, []);
    const { success, reason, warnings } = fileResult;
    const isOtelEntry = entry.namespace === "claude-otel";
    const isBlocked = isOtelEntry && blockedRun !== null && blockedRun.onResult(chunkKey(entry.sessionId, path.basename(entry.filePath)), fileResult, entry.size);
    countFailure(fileResult, isBlocked);
    if (warnings && warnings.length > 0) {
      allWarnings.push(...warnings);
    }
    if (!success && fileResult.unreachable) {
      runResult.aborted = true;
      for (const left of mainPass.slice(i2)) {
        if (left.namespace === "claude-otel") failedOtelPaths.add(left.filePath);
      }
      nonUploadableLogs.push({ file: entry.filePath, reason });
      hookLog(
        HOOK_FILE,
        hookSessionId,
        "result",
        formatAbortedLine(fileResult, mainPass.length - i2 + currentArtisynEntries.length),
        cwd
      );
      break;
    }
    if (!success) {
      if (isOtelEntry) failedOtelPaths.add(entry.filePath);
      if (!isBlocked) nonUploadableLogs.push({ file: entry.filePath, reason });
      if (reason && reason.startsWith("timeout after")) {
        hadTimeoutFailure = true;
        upsertRecommendation(cwd, {
          rule: "timeout-on-upload",
          message: "Log uploads are timing out — consider raising sendLogsTimeoutMs in .artisyn/config/log-hub.local.json",
          detectedAt: (/* @__PURE__ */ new Date()).toISOString()
        });
      }
    }
  }
  const seenManifestKeys = new Set(
    filesToProcess.map((f) => f.manifestKey ?? `${f.namespace}/${path.basename(f.filePath)}`)
  );
  for (const key of blockedSkippedKeys) seenManifestKeys.add(key);
  const blockedSummary = blockedRun ? finishBlockedOtelRun(blockedRun, serverUrl, hookSessionId, cwd) : null;
  const prunedEntries = pruneManifest(seenManifestKeys);
  if (prunedEntries > 0 || prunedV2Entries > 0) {
    manifestDirtyCount += prunedEntries + prunedV2Entries;
    hookLog(
      HOOK_FILE,
      hookSessionId,
      "result",
      `manifest prune: removed=${prunedEntries} remaining=${manifest.size} v2removed=${prunedV2Entries} v2remaining=${manifestV2.size} namespaces=${Array.from(prunableNamespaces).sort().join(",") || "none"}`,
      cwd
    );
  }
  flushManifest(true);
  if (!hadTimeoutFailure) {
    removeRecommendation(cwd, "timeout-on-upload");
  }
  const hookStatusEvent = {
    type: "hook-status",
    hookVersion: getHookVersion(),
    // DD-16 (additive; older servers drop it): the Node.js the hooks run on.
    nodeVersion: effectiveNodeVersion(),
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    logTail: readLogTail(cwd, 50),
    nonUploadableLogs,
    recommendations: readRecommendations(cwd).recommendations,
    // DD-16 (additive; older servers drop it). `failedJobs` is counted before the DD-9 cleanup a
    // `done` outcome of this run triggers.
    uploadQueue: { mode, stuckTakenOver, failedJobs: countFailedJobs(telemetryDir) }
  };
  for (const entry of runResult.aborted ? [] : currentArtisynEntries) {
    const fileResult = await processFile(entry, [hookStatusEvent]);
    const { success, warnings, unknownSnapshotId, unknownOkfSnapshotId } = fileResult;
    countFailure(fileResult);
    if (!success && fileResult.unreachable) runResult.aborted = true;
    if (warnings && warnings.length > 0) {
      allWarnings.push(...warnings);
    }
    if (success) {
      commitHarnessReport(unknownSnapshotId);
      commitCodeInventoryReport();
      commitOkfReport(unknownOkfSnapshotId);
    }
  }
  flushManifest(true);
  const uniqueWarnings = Array.from(new Set(allWarnings));
  if (uniqueWarnings.length > 0) {
    upsertRecommendation(cwd, {
      rule: "broken-upload-file",
      message: uniqueWarnings.join("; "),
      detectedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
  } else if (!runResult.aborted) {
    removeRecommendation(cwd, "broken-upload-file");
  }
  if (config && config.otelEnabled) {
    const otelDir = resolveOtelDir(cwd, config);
    const retentionDays = resolveOtelNumber(config, "otelRetentionDays");
    const pruned = pruneOtelDir(
      otelDir,
      retentionDays,
      hookSessionId,
      cwd,
      failedOtelPaths,
      blockedSummary ? blockedSummary.keptPaths : /* @__PURE__ */ new Set()
    );
    hookLog(
      HOOK_FILE,
      hookSessionId,
      "result",
      `otel prune: deleted=${pruned.deleted} kept=${pruned.kept} failed=${pruned.failed} retentionDays=${retentionDays}`,
      cwd
    );
  }
  okfExternal.finish();
  hookLog(
    HOOK_FILE,
    hookSessionId,
    "result",
    `done: uploaded=${uploadedCount} skipped=${skippedCount} failed=${failedCount} total=${filesToProcess.length} target=${formatServerOrigin(serverUrl)}`,
    cwd
  );
  runResult.uploaded = uploadedCount;
  return runResult;
}
if (!SELF_CHECK_PARSERS) main().catch((err2) => {
  hookLog(HOOK_FILE, null, "error", `exit: unhandled error: ${err2.message}`, null);
  process.stderr.write(`send-logs-hook error: ${err2.message}
`);
  process.exit(runJobMode ? 1 : 0);
});
