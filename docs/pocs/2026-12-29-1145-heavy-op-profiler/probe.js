'use strict';
/**
 * Preload (`node --require probe.js`) that measures every unit of work of the unchanged Log Hub
 * server: an HTTP call, an upload-queue row, a projection tick, a job of the extraction thread.
 * One JSON line per unit goes to PROBE_OUT.
 *
 * PROBE_CPU=hooks  exact main-thread time per unit (async_hooks), also the longest blocking slice
 * PROBE_CPU=thread thread CPU between start and end, kept only when the unit ran alone (default)
 */
const { AsyncLocalStorage, AsyncResource, createHook } = require('async_hooks');
const fs = require('fs');
const http = require('http');
const Module = require('module');
const path = require('path');
const { isMainThread, parentPort, threadId } = require('worker_threads');

const OUT = process.env.PROBE_OUT;
const EXACT_CPU = process.env.PROBE_CPU === 'hooks';
const REPEAT_LIMIT = 10;
const REREAD_LIMIT = 3;
const TOP = 5;

const als = new AsyncLocalStorage();
const now = () => performance.now();
const original = {
  appendFile: fs.appendFile,
  statSync: fs.statSync,
};

let active = 0;
let startedTotal = 0;

function startUnit(kind, name) {
  active++;
  startedTotal++;
  return {
    kind,
    name,
    t0: now(),
    cpu0: process.threadCpuUsage(),
    startedBefore: startedTotal,
    alone: active === 1,
    queries: 0,
    dbMs: 0,
    dbOpen: 0,
    dbWallMs: 0,
    dbWallStart: 0,
    poolWaitMs: 0,
    rows: 0,
    shapes: new Map(),
    files: new Map(),
    fileMs: 0,
    syncMs: 0,
    maxSliceMs: 0,
    ended: false,
  };
}

function shapeOf(sql) {
  return sql
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\$\d+/g, '?')
    .replace(/\(\s*\?(\s*,\s*\?)+\s*\)/g, '(?…)')
    .replace(/(\(\?…\))(\s*,\s*\(\?…\))+/g, '$1…')
    .slice(0, 300);
}

function finishUnit(unit, extra) {
  if (unit.ended) return;
  unit.ended = true;
  const wallMs = now() - unit.t0;
  const cpu = process.threadCpuUsage(unit.cpu0);
  const alone = unit.alone && startedTotal === unit.startedBefore;
  active--;
  const files = [...unit.files].map(([file, f]) => {
    let size = 0;
    try {
      size = original.statSync(file).size;
    } catch {
      // Already removed: the passes stay unknown.
    }
    return {
      file: path.basename(file),
      opens: f.opens,
      mb: +(f.bytes / 1048576).toFixed(2),
      passes: size > 0 ? +(f.bytes / size).toFixed(1) : null,
    };
  });
  const topSql = [...unit.shapes]
    .map(([sql, s]) => ({ sql, n: s.n, ms: +s.ms.toFixed(1) }))
    .sort((a, b) => b.n - a.n || b.ms - a.ms);
  const flags = [];
  if (topSql[0]?.n > REPEAT_LIMIT) flags.push('n+1');
  if (files.some((f) => (f.passes ?? f.opens) > REREAD_LIMIT)) flags.push('reread');
  const line = {
    kind: unit.kind,
    name: unit.name,
    wallMs: +wallMs.toFixed(1),
    queries: unit.queries,
    dbMs: +unit.dbMs.toFixed(1),
    dbWallMs: +unit.dbWallMs.toFixed(1),
    poolWaitMs: +unit.poolWaitMs.toFixed(1),
    rows: unit.rows,
    cpuMs: alone ? +((cpu.user + cpu.system) / 1000).toFixed(1) : null,
    ...(EXACT_CPU ? { syncMs: +unit.syncMs.toFixed(1), maxSliceMs: +unit.maxSliceMs.toFixed(1) } : {}),
    fileMs: +unit.fileMs.toFixed(1),
    files: files.sort((a, b) => b.mb - a.mb).slice(0, TOP),
    topSql: topSql.slice(0, TOP),
    flags,
    ...extra,
  };
  original.appendFile(OUT, JSON.stringify(line) + '\n', () => undefined);
}

function liveUnit() {
  const unit = als.getStore();
  // A timer created inside a request keeps its context for ever; its later work is not the request's.
  return unit && !unit.ended ? unit : undefined;
}

function runUnit(kind, name, fn) {
  const unit = startUnit(kind, name);
  return als.run(unit, () => {
    let result;
    try {
      result = fn();
    } catch (err) {
      finishUnit(unit, { error: err.message });
      throw err;
    }
    return Promise.resolve(result).finally(() => finishUnit(unit));
  });
}

// ---- database ----

function patchPg(pg) {
  const { Client, Pool } = pg;
  const query = Client.prototype.query;
  Client.prototype.query = function probedQuery(config, values, callback) {
    const unit = liveUnit();
    if (!unit) return query.apply(this, arguments);
    const text = typeof config === 'string' ? config : config?.text;
    const t0 = now();
    if (unit.dbOpen++ === 0) unit.dbWallStart = t0;
    const done = (result) => {
      const end = now();
      if (--unit.dbOpen === 0) unit.dbWallMs += end - unit.dbWallStart;
      unit.queries++;
      unit.dbMs += end - t0;
      unit.rows += result?.rows?.length ?? 0;
      const shape = shapeOf(text ?? '<unknown>');
      const s = unit.shapes.get(shape) ?? { n: 0, ms: 0 };
      s.n++;
      s.ms += end - t0;
      unit.shapes.set(shape, s);
    };
    const wrap = (cb) =>
      AsyncResource.bind((err, result) => {
        done(result);
        cb(err, result);
      });
    if (typeof values === 'function') return query.call(this, config, wrap(values));
    if (typeof callback === 'function') return query.call(this, config, values, wrap(callback));
    const promise = query.apply(this, arguments);
    if (typeof promise?.then === 'function') promise.then(done, () => done());
    return promise;
  };

  const connect = Pool.prototype.connect;
  Pool.prototype.connect = function probedConnect(cb) {
    const unit = liveUnit();
    const t0 = now();
    const got = () => {
      if (unit) unit.poolWaitMs += now() - t0;
    };
    if (typeof cb === 'function') {
      // Without bind the callback runs in the context of whoever released the connection.
      return connect.call(
        this,
        AsyncResource.bind((...args) => {
          got();
          cb(...args);
        }),
      );
    }
    const promise = connect.call(this);
    promise.then(got, got);
    return promise;
  };
}

// ---- files ----

const fdPaths = new Map();

function fileOf(unit, file) {
  const key = String(file);
  let f = unit.files.get(key);
  if (!f) unit.files.set(key, (f = { opens: 0, bytes: 0 }));
  return f;
}

function patchFs() {
  const { openSync, readSync, closeSync, readFileSync, createReadStream } = fs;
  fs.openSync = function (file, ...rest) {
    const fd = openSync.call(fs, file, ...rest);
    const unit = liveUnit();
    if (unit) {
      fileOf(unit, file).opens++;
      fdPaths.set(fd, String(file));
    }
    return fd;
  };
  fs.closeSync = function (fd) {
    fdPaths.delete(fd);
    return closeSync.call(fs, fd);
  };
  fs.readSync = function (fd, ...rest) {
    const unit = liveUnit();
    const file = fdPaths.get(fd);
    if (!unit || !file) return readSync.call(fs, fd, ...rest);
    const t0 = now();
    const got = readSync.call(fs, fd, ...rest);
    unit.fileMs += now() - t0;
    fileOf(unit, file).bytes += got;
    return got;
  };
  fs.readFileSync = function (file, ...rest) {
    const unit = liveUnit();
    const t0 = now();
    const data = readFileSync.call(fs, file, ...rest);
    if (unit && typeof file === 'string') {
      unit.fileMs += now() - t0;
      const f = fileOf(unit, file);
      f.opens++;
      f.bytes += data.length;
    }
    return data;
  };
  fs.createReadStream = function (file, ...rest) {
    const stream = createReadStream.call(fs, file, ...rest);
    const unit = liveUnit();
    if (unit) {
      const f = fileOf(unit, file);
      f.opens++;
      // bytesRead instead of a 'data' listener, which would switch the stream to flowing mode.
      stream.once('close', () => {
        f.bytes += stream.bytesRead;
      });
    }
    return stream;
  };
  const { readFile, open } = fs.promises;
  fs.promises.readFile = async function (file, ...rest) {
    const data = await readFile.call(fs.promises, file, ...rest);
    const unit = liveUnit();
    if (unit && typeof file === 'string') {
      const f = fileOf(unit, file);
      f.opens++;
      f.bytes += data.length;
    }
    return data;
  };
  fs.promises.open = async function (file, ...rest) {
    const handle = await open.call(fs.promises, file, ...rest);
    const unit = liveUnit();
    if (unit) {
      const f = fileOf(unit, file);
      f.opens++;
      const read = handle.read;
      handle.read = async function (...args) {
        const res = await read.apply(handle, args);
        f.bytes += res.bytesRead;
        return res;
      };
    }
    return handle;
  };
}

// ---- exact main-thread time ----

function trackSyncTime() {
  const stack = [];
  createHook({
    before() {
      stack.push(liveUnit(), now());
    },
    after() {
      const t0 = stack.pop();
      const unit = stack.pop();
      // Only the outermost callback counts, so nested ones are not added twice.
      if (!unit || stack.length > 0) return;
      const ms = now() - t0;
      unit.syncMs += ms;
      if (ms > unit.maxSliceMs) unit.maxSliceMs = ms;
    },
  }).enable();
}

// ---- entry points ----

function patchHttp() {
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, req, res) {
    if (event !== 'request') return emit.apply(this, arguments);
    const route = req.url
      .split('?')[0]
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ':uuid')
      .replace(/\/\d+(?=\/|$)/g, '/:n');
    const unit = startUnit('api', `${req.method} ${route}`);
    let outBytes = 0;
    const end = res.end;
    res.end = function (chunk, ...rest) {
      if (chunk && typeof chunk !== 'function') outBytes += chunk.length;
      return end.call(res, chunk, ...rest);
    };
    res.once('close', () => finishUnit(unit, { status: res.statusCode, outKb: Math.round(outBytes / 1024) }));
    return als.run(unit, () => emit.apply(this, arguments));
  };
}

function wrapMethod(cls, method, kind, nameOf) {
  const fn = cls.prototype[method];
  cls.prototype[method] = function (...args) {
    return runUnit(kind, nameOf(...args), () => fn.apply(this, args));
  };
}

const patched = new WeakSet();
const load = Module._load;
Module._load = function (request, ...rest) {
  const exports = load.call(this, request, ...rest);
  if (exports === null || typeof exports !== 'object' || patched.has(exports)) return exports;
  if (request === 'pg') {
    patched.add(exports);
    patchPg(exports);
  } else if (/upload-queue-scheduler\.service$/.test(request) && exports.UploadQueueSchedulerService) {
    patched.add(exports);
    wrapMethod(exports.UploadQueueSchedulerService, 'processRow', 'parse', (row) => `upload ${row.log_type}`);
  } else if (/otel-projection\.service$/.test(request) && exports.OtelProjectionService) {
    patched.add(exports);
    wrapMethod(exports.OtelProjectionService, 'tick', 'job', () => 'otel projection tick');
  }
  return exports;
};

function patchThread() {
  let unit = null;
  parentPort.on('message', (job) => {
    unit = startUnit('parse', `thread ${job.op}`);
    als.enterWith(unit);
  });
  const post = parentPort.postMessage;
  parentPort.postMessage = function (message, ...rest) {
    post.call(parentPort, message, ...rest);
    if (unit && message.kind !== 'progress') finishUnit(unit, { thread: threadId });
  };
}

if (OUT) {
  patchFs();
  if (EXACT_CPU) trackSyncTime();
  if (isMainThread) patchHttp();
  else patchThread();
}
