#!/usr/bin/env node
"use strict";

// hook/.claude/telemetry_tool/otel-ensure-receiver.js
var childProcess = require("child_process");
var crypto = require("crypto");
var fs = require("fs");
var http = require("http");
var os = require("os");
var path = require("path");
var ENSURE_HELLO_TIMEOUT_MS = 500;
var SHARED_IDLE_TIMEOUT_MS = 6e5;
var DEFAULT_MAX_BODY_BYTES = 8388608;
var HARD_EXIT_MS = 3e3;
var HELLO_PATH = "/artisyn/hello";
var RECEIVER_SCRIPT = "otel-receiver.js";
var TOKEN_RE = /^[0-9a-f]{64}$/;
var HEX_RE = /^[0-9a-f]+$/;
function normalizeForKey(value, platform = process.platform) {
  const impl = platform === "win32" ? path.win32 : path.posix;
  let resolved = impl.resolve(String(value)).replace(/\\/g, "/");
  if (resolved.length > 1 && !/^[A-Za-z]:\/$/.test(resolved)) resolved = resolved.replace(/\/+$/, "");
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}
function ownerHash(home, platform = process.platform) {
  return crypto.createHash("sha256").update(normalizeForKey(home, platform)).digest("hex");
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
function buildSharedArgv(p) {
  return [
    "--shared",
    "--owner-home",
    p.home,
    "--state-dir",
    p.stateDir,
    "--port",
    String(p.port),
    "--idle-timeout-ms",
    String(SHARED_IDLE_TIMEOUT_MS),
    "--max-body-bytes",
    String(DEFAULT_MAX_BODY_BYTES)
  ];
}
function buildSharedEnv(p) {
  return {
    ARTISYN_OTEL_SHARED: "1",
    ARTISYN_OTEL_OWNER_HOME: p.home,
    ARTISYN_OTEL_STATE_DIR: p.stateDir,
    ARTISYN_OTEL_PORT: String(p.port),
    ARTISYN_OTEL_IDLE_TIMEOUT_MS: String(SHARED_IDLE_TIMEOUT_MS),
    ARTISYN_OTEL_MAX_BODY_BYTES: String(DEFAULT_MAX_BODY_BYTES)
  };
}
function readPort(stateDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(stateDir, "port.json"), "utf8"));
    const port = Number(parsed && parsed.port);
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}
function readToken(stateDir) {
  try {
    const value = fs.readFileSync(path.join(stateDir, "token"), "utf8").trim();
    return TOKEN_RE.test(value) ? value : null;
  } catch {
    return null;
  }
}
function hello(port, token, home) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    const clientNonce = crypto.randomBytes(16).toString("hex");
    const body = JSON.stringify({ clientNonce, ownerHash: ownerHash(home) });
    const req = http.request({
      host: "127.0.0.1",
      port,
      path: HELLO_PATH,
      method: "POST",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      timeout: ENSURE_HELLO_TIMEOUT_MS
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        if (res.statusCode !== 200) return done("foreign");
        try {
          const answer = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          done(helloProofValid(token, clientNonce, answer) ? "ok" : "foreign");
        } catch {
          done("foreign");
        }
      });
      res.on("error", () => done("foreign"));
    });
    req.on("timeout", () => {
      req.destroy();
      done("none");
    });
    req.on("error", () => done("none"));
    req.end(body);
  });
}
function spawnReceiver(script, p) {
  const child = childProcess.spawn(process.execPath, [script, ...buildSharedArgv(p)], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    cwd: os.tmpdir(),
    env: Object.assign({}, process.env, buildSharedEnv(p))
  });
  child.on("error", () => {
  });
  child.unref();
}
async function main() {
  const home = os.homedir();
  const stateDir = path.join(home, ".artisyn", "otel");
  const port = readPort(stateDir);
  const token = readToken(stateDir);
  if (!port || !token) return;
  const outcome = await hello(port, token, home);
  if (outcome !== "none") return;
  const script = path.join(stateDir, "bin", RECEIVER_SCRIPT);
  if (!fs.existsSync(script)) return;
  spawnReceiver(script, { home, stateDir, port });
}
if (require.main === module) {
  if (process.argv.includes("--self-check")) {
    process.stdout.write(JSON.stringify({ selfCheck: "ok", script: "otel-ensure-receiver.js", node: process.version }) + "\n");
    process.exit(0);
  }
  setTimeout(() => process.exit(0), HARD_EXIT_MS).unref();
  try {
    process.stdin.destroy();
  } catch {
  }
  main().then(() => process.exit(0), () => process.exit(0));
}
module.exports = {
  ENSURE_HELLO_TIMEOUT_MS,
  SHARED_IDLE_TIMEOUT_MS,
  DEFAULT_MAX_BODY_BYTES,
  normalizeForKey,
  ownerHash,
  computeHelloProof,
  helloProofValid,
  buildSharedArgv,
  buildSharedEnv
};
