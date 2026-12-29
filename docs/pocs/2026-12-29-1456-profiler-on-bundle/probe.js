'use strict';
/**
 * Preload for the ncc bundle (`dist/index.js`, `dist/extract-worker.js`), where `Module._load` never
 * sees `pg` or the server's classes. The module loader function of the bundle is instrumented while
 * the file is compiled, so every bundled module's exports pass through `onExports`. The unbundled
 * build goes through `Module.prototype.load`, after which a module's exports are complete. Findings and first-seen units are appended to PROBE_OUT.
 */
const { AsyncLocalStorage, AsyncResource } = require('async_hooks');
const { createHash } = require('crypto');
const fs = require('fs');
const http = require('http');
const Module = require('module');
const cluster = require('cluster');
const { isMainThread, parentPort, Worker } = require('worker_threads');

const append = fs.appendFileSync;
const role = !isMainThread ? 'thread' : cluster.isPrimary && process.env.CLUSTER_MODE === 'primary' ? 'primary' : 'server';
const write = (line) => append(process.env.PROBE_OUT, `${JSON.stringify({ role, pid: process.pid, ...line })}\n`);
const als = new AsyncLocalStorage();
const patchedNames = [];

/** Registered interval name -> the class and the promise-returning method that is one run of it. */
const JOBS = {
  OtelProjectionService: 'tick',
  UploadQueueSchedulerService: 'tick',
  SessionRetentionService: 'tick',
  BudgetThresholdScheduler: 'tick',
  LogBodyGzService: 'runPasses',
  SessionReextractService: 'runPasses',
  SecretScanService: 'runPasses',
  ToolUsageRebuildService: 'runPasses',
  WorkflowsBackfillService: 'drain',
  DeletedSessionCleanupService: 'runPass',
};

const shapeOf = (sql) =>
  sql.replace(/\s+/g, ' ').trim().replace(/\$\d+/g, '?')
    .replace(/\(\s*\?(\s*,\s*\?)+\s*\)/g, '(?…)')
    .replace(/(\(\?…\))(\s*,\s*\(\?…\))+/g, '$1…');
const TX = /^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i;

const newUnit = (kind, name) => ({ kind, name, shapes: new Map(), files: new Map(), changed: 0, picked: [], ended: false });
const live = () => {
  const unit = als.getStore();
  return unit && !unit.ended ? unit : undefined;
};
const lastPick = new Map();

function finish(unit) {
  if (unit.ended) return;
  unit.ended = true;
  const repeated = [...unit.shapes].filter(([, n]) => n > 1).map(([sql, n]) => ({ n, sql: sql.slice(0, 140) }));
  const files = [...unit.files].map(([file, f]) => ({
    ext: /\.[a-z]+$/.exec(file)?.[0] ?? '',
    staged: /upload-queue/.test(file),
    opens: f.opens,
    passes: f.size ? +(f.bytes / f.size).toFixed(1) : null,
  }));
  // Idle work: the same non-empty rows as in the previous run, and nothing changed in either.
  const idle = [];
  if (unit.kind === 'job') {
    for (const { shape, hash, rows } of unit.picked) {
      const key = `${unit.name}|${shape}`;
      const before = lastPick.get(key);
      if (unit.changed === 0 && before === hash) idle.push({ rows, sql: shape.slice(0, 200) });
      lastPick.set(key, hash);
    }
  }
  write({ unit: `${unit.kind} ${unit.name}`, queries: [...unit.shapes.values()].reduce((a, b) => a + b, 0), changed: unit.changed, repeated, files, idle });
}

function runUnit(kind, name, fn) {
  const unit = newUnit(kind, name);
  return als.run(unit, () => {
    let result;
    try {
      result = fn();
    } catch (err) {
      finish(unit);
      throw err;
    }
    return Promise.resolve(result).finally(() => finish(unit));
  });
}

function patchPg(pg) {
  const query = pg.Client.prototype.query;
  pg.Client.prototype.query = function (config, values, callback) {
    const unit = live();
    const text = typeof config === 'string' ? config : config?.text;
    if (!unit || !text || TX.test(text)) return query.apply(this, arguments);
    const shape = shapeOf(text);
    unit.shapes.set(shape, (unit.shapes.get(shape) ?? 0) + 1);
    const done = (res) => {
      if (!res) return;
      if (/^(INSERT|UPDATE|DELETE|MERGE)$/.test(res.command)) unit.changed += res.rowCount ?? 0;
      // Only rows that name an item: a setting read on every run is not picked-up work.
      const ids = (res.fields ?? []).map((f) => f.name).filter((name) => /^id$|_id$|Id$/.test(name));
      if (unit.kind === 'job' && res.rows?.length > 0 && ids.length > 0) {
        const picked = res.rows.map((row) => ids.map((name) => String(row[name])));
        unit.picked.push({ shape, rows: res.rows.length, hash: createHash('sha1').update(JSON.stringify(picked)).digest('hex') });
      }
    };
    const wrap = (cb) => AsyncResource.bind((err, res) => (done(res), cb(err, res)));
    if (typeof values === 'function') return query.call(this, config, wrap(values));
    if (typeof callback === 'function') return query.call(this, config, values, wrap(callback));
    const promise = query.apply(this, arguments);
    promise?.then?.(done, () => undefined);
    return promise;
  };
  const connect = pg.Pool.prototype.connect;
  pg.Pool.prototype.connect = function (cb) {
    return typeof cb === 'function' ? connect.call(this, AsyncResource.bind(cb)) : connect.call(this);
  };
}

const wrapMethod = (cls, method, kind, nameOf) => {
  const fn = cls.prototype[method];
  if (typeof fn !== 'function') return write({ missing: `${cls.name}.${method}` });
  cls.prototype[method] = function (...args) {
    return runUnit(kind, nameOf(...args), () => fn.apply(this, args));
  };
  return patchedNames.push(`${cls.name}.${method}`);
};

const seen = new WeakSet();
function onExports(e) {
  if (e === null || (typeof e !== 'object' && typeof e !== 'function') || seen.has(e)) return;
  seen.add(e);
  const own = (name) => (Object.hasOwn(e, name) ? e[name] : undefined);
  if (own('Client')?.prototype?.query && own('Pool') && own('Query')) {
    patchPg(e);
    patchedNames.push('pg');
  }
  for (const [name, method] of Object.entries(JOBS)) if (own(name)) wrapMethod(own(name), method, 'job', () => `${name}.${method}`);
  if (own('UploadQueueSchedulerService')) wrapMethod(own('UploadQueueSchedulerService'), 'processRow', 'upload', (row) => row.log_type);
  if (own('ExtractionThread')) patchExtraction(own('ExtractionThread'));
  if (own('SchedulerRegistry')) {
    const add = own('SchedulerRegistry').prototype.addInterval;
    own('SchedulerRegistry').prototype.addInterval = function (name, id) {
      write({ interval: name });
      return add.call(this, name, id);
    };
  }
}

/** The thread's file counters come back on its reply and are merged into the upload that asked. */
function patchExtraction(cls) {
  const owners = new WeakMap();
  const { run, onReply } = cls.prototype;
  cls.prototype.run = function (op, file, inputs, ...rest) {
    const unit = live();
    if (unit && inputs) owners.set(inputs, unit);
    return run.call(this, op, file, inputs, ...rest);
  };
  cls.prototype.onReply = function (reply) {
    const unit = owners.get(this.running?.request.inputs);
    for (const [file, f] of reply.probe ?? []) {
      const own = unit?.files.get(file) ?? { opens: 0, bytes: 0, size: f.size };
      own.opens += f.opens;
      own.bytes += f.bytes;
      own.size = f.size;
      unit?.files.set(file, own);
    }
    return onReply.call(this, reply);
  };
  patchedNames.push('ExtractionThread');
}

function patchFs() {
  const fds = new Map();
  const { openSync, readSync, closeSync, readFileSync, createReadStream, statSync } = fs;
  const note = (unit, file, opens, bytes) => {
    const key = String(file);
    let f = unit.files.get(key);
    if (!f) unit.files.set(key, (f = { opens: 0, bytes: 0, size: statSync(key, { throwIfNoEntry: false })?.size ?? 0 }));
    f.opens += opens;
    f.bytes += bytes;
  };
  const isRead = (flags) => flags === undefined || flags === 'r' || flags === 0;
  fs.openSync = function (file, flags, ...rest) {
    const fd = openSync.call(fs, file, flags, ...rest);
    if (live() && isRead(flags)) {
      note(live(), file, 1, 0);
      fds.set(fd, file);
    }
    return fd;
  };
  fs.closeSync = (fd) => (fds.delete(fd), closeSync.call(fs, fd));
  fs.readSync = function (fd, ...rest) {
    const got = readSync.call(fs, fd, ...rest);
    if (live() && fds.has(fd)) note(live(), fds.get(fd), 0, got);
    return got;
  };
  fs.readFileSync = function (file, ...rest) {
    const data = readFileSync.call(fs, file, ...rest);
    if (live() && typeof file === 'string') note(live(), file, 1, data.length);
    return data;
  };
  fs.createReadStream = function (file, ...rest) {
    const stream = createReadStream.call(fs, file, ...rest);
    const unit = live();
    if (unit) {
      note(unit, file, 1, 0);
      stream.once('close', () => note(unit, file, 0, stream.bytesRead));
    }
    return stream;
  };
}

const LOADER_CALL = '__webpack_modules__[moduleId].call(module.exports, module, module.exports, __nccwpck_require__);';
globalThis.__loghubProbe = (e) => {
  try {
    onExports(e);
  } catch (err) {
    write({ probeError: err.message });
  }
};
const compile = Module.prototype._compile;
Module.prototype._compile = function (content, filename, ...rest) {
  if (typeof content === 'string' && content.includes(LOADER_CALL)) {
    content = content.replace(LOADER_CALL, () => `${LOADER_CALL} globalThis.__loghubProbe(module.exports);`);
    write({ instrumented: filename.split(/[\\/]/).pop() });
  }
  return compile.call(this, content, filename, ...rest);
};
const load = Module.prototype.load;
Module.prototype.load = function (...args) {
  load.apply(this, args);
  globalThis.__loghubProbe(this.exports);
};

// A repeating timer (lease renewal, session-store cleanup) is not work of the unit that created it.
const setIntervalOriginal = globalThis.setInterval;
globalThis.setInterval = (fn, ...rest) => als.exit(() => setIntervalOriginal(fn, ...rest));

if (role !== 'primary') patchFs();
if (role === 'server') {
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, req, res) {
    if (event !== 'request') return emit.apply(this, arguments);
    const unit = newUnit('api', '');
    res.once('close', () => {
      unit.name = `${req.method} ${req.route ? `${req.baseUrl ?? ''}${req.route.path}` : 'unmatched'}`;
      finish(unit);
    });
    // The route template goes to the browser, which knows only raw URLs.
    const writeHead = res.writeHead;
    res.writeHead = function (...args) {
      if (req.route) res.setHeader('X-Loghub-Route', `${req.baseUrl ?? ''}${req.route.path}`);
      return writeHead.apply(this, args);
    };
    return als.run(unit, () => emit.apply(this, arguments));
  };
  setTimeout(() => write({ patched: patchedNames }), 8000).unref();
}
if (role === 'thread') {
  let unit = null;
  const on = parentPort.on;
  parentPort.on = function (event, fn) {
    if (event !== 'message') return on.call(this, event, fn);
    return on.call(this, event, (job) => als.run((unit = newUnit('thread', job.op)), () => fn(job)));
  };
  const post = parentPort.postMessage;
  parentPort.postMessage = function (message, ...rest) {
    if (message.kind !== 'progress' && unit) {
      unit.ended = true;
      message = { ...message, probe: [...unit.files] };
    }
    return post.call(parentPort, message, ...rest);
  };
}
void Worker;
