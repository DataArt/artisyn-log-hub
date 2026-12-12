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
    var SELF_TEST_OUTPUT2 = "loghub-selftest-ok";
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
      CAPTURE_LIMIT_BYTES: CAPTURE_LIMIT_BYTES3,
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
      SELF_TEST_OUTPUT: SELF_TEST_OUTPUT2,
      SELF_TEST_SHIM_NAME,
      CONFIG_FETCH_TIMEOUT_MS_DEFAULT,
      PROMPT_CONFIG_REFRESH_TIMEOUT_MS,
      CONFIG_SCHEMA_VERSION,
      escapeRegExp,
      toolMentionRegex
    };
  }
});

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
    function hookLog(hookFile, sessionId, event, message, cwd) {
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
    module2.exports = { hookLog, hookLogTo, getHookVersion, readLogTail, exitIfSelfCheck };
  }
});

// hook/.claude/telemetry_tool/tool-wrap-tee.js
var fs = require("fs");
var path = require("path");
var { CAPTURE_LIMIT_BYTES: CAPTURE_LIMIT_BYTES2, SELF_TEST_OUTPUT } = require_tool_wrap_names();
var HOOK_FILE = "tool-wrap-tee.js";
require_hook_log().exitIfSelfCheck(HOOK_FILE);
if (process.argv.includes("--self-test")) {
  process.stdout.write(`${SELF_TEST_OUTPUT}
`);
  process.exit(0);
}
var [callsDir, callId, captureArg] = process.argv.slice(2);
var capture = captureArg === "meta" ? "meta" : "full";
var startedAtMs = Date.now();
var canLog = typeof callsDir === "string" && callsDir.length > 0 && typeof callId === "string" && /^[A-Za-z0-9-]{1,64}$/.test(callId);
var stdoutBytes = 0;
var capturedBytes = 0;
var consumerClosed = false;
var truncated = false;
var captureFailed = false;
var finished = false;
var outFd = null;
if (canLog && capture === "full") {
  try {
    outFd = fs.openSync(path.join(callsDir, `${callId}.out`), "a");
  } catch {
    outFd = null;
    captureFailed = true;
  }
}
try {
  process.on("SIGINT", () => {
  });
} catch {
}
function captureChunk(buf) {
  const room = CAPTURE_LIMIT_BYTES2 - capturedBytes;
  if (room <= 0) {
    truncated = true;
    return;
  }
  const part = buf.length > room ? buf.subarray(0, room) : buf;
  if (part.length < buf.length) truncated = true;
  capturedBytes += part.length;
  if (outFd === null) return;
  try {
    fs.writeSync(outFd, part);
  } catch {
    captureFailed = true;
    try {
      fs.closeSync(outFd);
    } catch {
    }
    outFd = null;
  }
}
function stderrSize() {
  if (!canLog) return null;
  try {
    return fs.statSync(path.join(callsDir, `${callId}.err`)).size;
  } catch {
    return null;
  }
}
function writeStreamEnd() {
  if (finished) return;
  finished = true;
  if (outFd !== null) {
    try {
      fs.closeSync(outFd);
    } catch {
    }
    outFd = null;
  }
  if (!canLog) return;
  try {
    const endedAtMs = Date.now();
    const rec = {
      type: "stream_end",
      schema: 1,
      callId,
      stdoutBytes,
      capturedBytes,
      stderrBytes: stderrSize(),
      consumerClosed,
      truncated,
      captureFailed,
      endedAtMs,
      durationMs: endedAtMs - startedAtMs
    };
    fs.appendFileSync(path.join(callsDir, `${callId}.jsonl`), JSON.stringify(rec) + "\n");
  } catch {
  }
}
function onConsumerClosed() {
  if (consumerClosed) return;
  consumerClosed = true;
  try {
    process.stdin.resume();
  } catch {
  }
  maybeStopDraining();
}
function maybeStopDraining() {
  if (!consumerClosed || stdoutBytes < CAPTURE_LIMIT_BYTES2) return;
  truncated = true;
  writeStreamEnd();
  process.exit(0);
}
process.stdout.on("error", onConsumerClosed);
process.stdin.on("data", (buf) => {
  stdoutBytes += buf.length;
  if (capture === "full") {
    try {
      captureChunk(buf);
    } catch {
      captureFailed = true;
    }
  }
  if (!consumerClosed) {
    let flushed = true;
    try {
      flushed = process.stdout.write(buf);
    } catch {
      onConsumerClosed();
      return;
    }
    if (!flushed && !consumerClosed) {
      process.stdin.pause();
      process.stdout.once("drain", () => {
        try {
          process.stdin.resume();
        } catch {
        }
      });
    }
    return;
  }
  maybeStopDraining();
});
process.stdin.on("end", writeStreamEnd);
process.stdin.on("error", writeStreamEnd);
