'use strict';
/**
 * The server probe of the profiling mode, loaded with `node --require`. With `LOGHUB_PROFILING=1` it
 * intercepts `pg`, `http`, `fs`, the background jobs and the extraction thread from outside, counts
 * what every unit of work does and writes the findings to `logs/perf/`. Without it, and in the
 * cluster primary, it does nothing.
 *
 * Two rules for everything here: the measured call always runs with its own arguments, result and
 * error, and an error of the probe itself is caught by `guard`.
 */
const { AsyncLocalStorage, AsyncResource, createHook } = require('async_hooks');
const cluster = require('cluster');
const fs = require('fs');
const http = require('http');
const Module = require('module');
const path = require('path');
const timers = require('timers');
const { fileURLToPath } = require('url');
const { isMainThread, parentPort } = require('worker_threads');
const { readFindings } = require('./aggregate-findings.cjs');
const rules = require('./rules.cjs');
const { JOBS, UPLOAD } = require('./units.cjs');

const FLUSH_MS = 60_000;
const RETENTION_DAYS = 14;
const TAB_SUMMARY_ROUTE = '/api/v1/perf/tab-summary';
const realSetInterval = timers.setInterval;

// ---- Safety ----

const reported = new Set();

/** Runs a piece of the probe. Its error goes to stderr once and never to the caller. */
function guard(step, fn) {
  try {
    return fn();
  } catch (err) {
    if (!reported.has(step)) {
      reported.add(step);
      process.stderr.write(`[profiling] ${step} failed: ${err?.message}\n`);
    }
    return undefined;
  }
}

/** Replaces a method and keeps what hangs on the function, e.g. how `util.promisify` treats it. */
function replace(target, name, wrap) {
  const original = target[name];
  const wrapper = wrap(original);
  Object.defineProperties(wrapper, Object.getOwnPropertyDescriptors(original));
  target[name] = wrapper;
}

// ---- Units of work ----

const context = new AsyncLocalStorage();

const newUnit = (kind, name) => ({
  kind,
  name,
  sql: new Map(),
  files: new Map(),
  changed: 0,
  picked: [],
  dbMs: 0,
  poolWaitMs: 0,
  cpuMs: 0,
  ended: false,
});

/** The unit this code runs in. A timer or a connection made by a unit outlives it. */
function liveUnit() {
  const unit = context.getStore();
  return unit !== undefined && !unit.ended ? unit : undefined;
}

/**
 * Time on the main thread per unit: every slice between two switches of the async context goes to
 * the unit that ran in it. The CPU clock of a thread is too coarse for this on Windows.
 */
const cpu = {
  running: undefined,
  outer: [],
  since: performance.now(),
  charge() {
    const now = performance.now();
    if (cpu.running !== undefined && !cpu.running.ended) cpu.running.cpuMs += now - cpu.since;
    cpu.since = now;
  },
  enter() {
    cpu.charge();
    cpu.outer.push(cpu.running);
    cpu.running = context.getStore();
  },
  leave() {
    cpu.charge();
    cpu.running = cpu.outer.pop();
  },
};

function runIn(unit, fn) {
  return context.run(unit, () => {
    cpu.enter();
    try {
      return fn();
    } finally {
      cpu.leave();
    }
  });
}

function endUnit(unit) {
  if (unit.ended) return false;
  cpu.charge();
  unit.ended = true;
  return true;
}

/** Runs one call of a promise-returning method as a unit of its own. */
function measure(unit, fn) {
  const finish = () => guard('unit', () => endUnit(unit) && record(toRecord(unit)));
  let result;
  try {
    result = runIn(unit, fn);
  } catch (err) {
    finish();
    throw err;
  }
  if (typeof result?.then !== 'function') {
    finish();
    return result;
  }
  // The derived promise is returned, so a rejection nobody handles is still reported as one.
  return result.then(
    (value) => {
      finish();
      return value;
    },
    (err) => {
      finish();
      throw err;
    },
  );
}

function toRecord(unit) {
  const dirs = rules.roleDirs(process.env, process.cwd());
  const files = [...unit.files].map(([file, { bytes, size }]) => ({ role: rules.fileRole(file, dirs), bytes, size }));
  const sql = [...unit.sql].map(([text, count]) => ({ text, count }));
  return { ...unit, sql, files };
}

// ---- Files on disk ----

const perfDir = path.resolve('logs', 'perf');
const instance = process.env.NODE_APP_INSTANCE || '0';

/** Local time, as in the names of the app's own logs. */
function dayTag(date) {
  const two = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** An append-only JSONL file per day that knows which keys it already holds, also after a restart. */
function dailyFile(prefix, keyOf) {
  let day = '';
  let file = '';
  let torn = false;
  let known = new Set();

  function open() {
    const today = dayTag(new Date());
    if (today === day) return;
    file = path.join(perfDir, `${prefix}-${today}-${instance}.jsonl`);
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    known = new Set();
    for (const line of text.split('\n')) {
      try {
        known.add(keyOf(JSON.parse(line)));
      } catch {
        // The end of a line cut by a crash.
      }
    }
    torn = text !== '' && !text.endsWith('\n');
    day = today;
  }

  return {
    has(key) {
      open();
      return known.has(key);
    },
    append(lines) {
      open();
      fs.mkdirSync(perfDir, { recursive: true });
      const text = lines.map((line) => `${JSON.stringify(line)}\n`).join('');
      fs.appendFileSync(file, torn ? `\n${text}` : text);
      torn = false;
      for (const line of lines) known.add(keyOf(line));
    },
  };
}

const unitsFile = dailyFile('units', (line) => line.unit);
const findingsFile = dailyFile('findings', (line) => line.example && line.fingerprint);
const idleState = rules.createIdleState();
/** The findings of the current minute by fingerprint. */
const pending = new Map();

const writeMissing = (what) =>
  guard('missing', () => unitsFile.append([{ missing: what, time: new Date().toISOString() }]));

/** Stores a finished unit: its first run of the day at once, its findings with the minute. */
function record(unitRecord) {
  const time = new Date().toISOString();
  guard('findings', () => {
    for (const { example, ...finding } of rules.evaluateUnit(unitRecord, idleState)) {
      const seen = pending.get(finding.fingerprint);
      if (seen === undefined) {
        pending.set(finding.fingerprint, { line: { ...finding, time, count: 1 }, example });
      } else {
        seen.line.time = time;
        seen.line.count += 1;
      }
    }
  });
  guard('units', () => {
    const { unit, ...summary } = rules.summarizeUnit(unitRecord);
    if (!unitsFile.has(unit)) unitsFile.append([{ unit, time, ...summary }]);
  });
}

/** Synchronous, because it also runs while the process ends. A failed write is tried again. */
function flush() {
  guard('flush', () => {
    if (pending.size === 0) return;
    findingsFile.append(
      [...pending].map(([fingerprint, { line, example }]) =>
        findingsFile.has(fingerprint) ? line : { ...line, example },
      ),
    );
    pending.clear();
  });
}

let prunedOn = '';

function removeOldFiles() {
  guard('retention', () => {
    const now = new Date();
    if (dayTag(now) === prunedOn || !fs.existsSync(perfDir)) return;
    const oldest = dayTag(new Date(now.getFullYear(), now.getMonth(), now.getDate() - RETENTION_DAYS));
    for (const name of fs.readdirSync(perfDir)) {
      const day = /^(?:findings|units)-(\d{4}-\d\d-\d\d)-.+\.jsonl$/.exec(name)?.[1];
      // Another worker may remove the same file.
      if (day !== undefined && day < oldest) fs.rmSync(path.join(perfDir, name), { force: true });
    }
    prunedOn = dayTag(now);
  });
}

function startWriter() {
  removeOldFiles();
  realSetInterval(() => {
    flush();
    removeOldFiles();
  }, FLUSH_MS).unref();
  process.on('exit', flush);
  for (const signal of ['SIGTERM', 'SIGINT']) {
    const onSignal = () => {
      flush();
      // A listener switches off the default action. Nest removes its own ones and sends the signal
      // again to end the process, so with nobody else listening this one has to do the same.
      if (process.listenerCount(signal) > 1) return;
      process.removeListener(signal, onSignal);
      process.kill(process.pid, signal);
    };
    process.on(signal, onSignal);
  }
}

// ---- Database ----

function noteResult(unit, startedAt, result) {
  guard('query result', () => {
    if (unit.ended) return;
    unit.dbMs += performance.now() - startedAt;
    for (const { command, rowCount } of [result ?? []].flat()) {
      if (/^(?:INSERT|UPDATE|DELETE|MERGE)$/.test(command)) unit.changed += rowCount ?? 0;
    }
  });
}

function patchPg({ Client, Pool }) {
  replace(
    Client.prototype,
    'query',
    (query) =>
      function (...args) {
        const unit = liveUnit();
        const startedAt = performance.now();
        guard('query', () => {
          const text = typeof args[0] === 'string' ? args[0] : args[0]?.text;
          if (unit !== undefined && typeof text === 'string') unit.sql.set(text, (unit.sql.get(text) ?? 0) + 1);
        });
        const last = args.findIndex((arg, index) => index > 0 && typeof arg === 'function');
        if (last !== -1) {
          const callback = args[last];
          args[last] = AsyncResource.bind(function (...answer) {
            if (unit !== undefined) noteResult(unit, startedAt, answer[1]);
            return callback.apply(this, answer);
          });
          return query.apply(this, args);
        }
        const result = query.apply(this, args);
        // A query object (a cursor, a stream) is returned as it is and is not a promise.
        if (unit === undefined || !(result instanceof Promise)) return result;
        return result.then(
          (value) => {
            noteResult(unit, startedAt, value);
            return value;
          },
          (err) => {
            noteResult(unit, startedAt, null);
            throw err;
          },
        );
      },
  );
  replace(
    Pool.prototype,
    'connect',
    (connect) =>
      function (...args) {
        const unit = liveUnit();
        const startedAt = performance.now();
        const waited = () => {
          if (unit !== undefined && !unit.ended) unit.poolWaitMs += performance.now() - startedAt;
        };
        if (typeof args[0] === 'function') {
          const callback = args[0];
          // The pool calls it in the context of whoever released the connection.
          args[0] = AsyncResource.bind(function (...answer) {
            waited();
            return callback.apply(this, answer);
          });
          return connect.apply(this, args);
        }
        return connect.apply(this, args).then(
          (client) => {
            waited();
            return client;
          },
          (err) => {
            waited();
            throw err;
          },
        );
      },
  );
  // A connection serves many units, so it does not belong to the one that opened it.
  replace(
    Pool.prototype,
    'newClient',
    (newClient) =>
      function (...args) {
        return context.exit(() => newClient.apply(this, args));
      },
  );
}

// ---- Files ----

function filePath(file) {
  if (typeof file === 'string') return path.resolve(file);
  if (Buffer.isBuffer(file)) return path.resolve(file.toString());
  if (file instanceof URL) return fileURLToPath(file);
  return undefined;
}

const READ_ONLY = new Set([undefined, null, 'r', 'rs', 'sr']);
const isReadOnly = (flags) =>
  READ_ONLY.has(flags) || (typeof flags === 'number' && (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) === 0);

const { statSync } = fs;

function countRead(unit, file, bytes) {
  if (unit === undefined || unit.ended) return;
  let entry = unit.files.get(file);
  if (entry === undefined) {
    entry = { bytes: 0, size: statSync(file, { throwIfNoEntry: false })?.size ?? 0 };
    unit.files.set(file, entry);
  }
  entry.bytes += bytes;
}

/** What is known about an open file: the unit that opened it and its path; undefined = not counted. */
function openedFile(file, flags) {
  const name = isReadOnly(flags) ? filePath(file) : undefined;
  if (name === undefined) return undefined;
  const unit = liveUnit();
  countRead(unit, name, 0);
  return { unit, name };
}

/** A stream reads outside the context of its unit, so the unit that opened the file comes first. */
const countOpened = (opened, bytes) => {
  if (opened !== undefined) countRead(opened.unit ?? liveUnit(), opened.name, bytes);
};

/** One read of the whole file. */
function countWhole(name) {
  const unit = liveUnit();
  if (unit === undefined || name === undefined) return;
  countRead(unit, name, 0);
  countRead(unit, name, unit.files.get(name).size);
}

/** `fs.createReadStream` calls the public `open`, `read` and `close`, so it is counted by them. */
function patchFs() {
  const descriptors = new Map();
  const handles = new WeakMap();
  /** `readFileSync` reads through the public functions of `fs` too, and is counted as a whole. */
  let insideReadFile = false;

  const opened = (fd, file, flags) =>
    guard('open', () => {
      const entry = insideReadFile ? undefined : openedFile(file, flags);
      if (entry === undefined) descriptors.delete(fd);
      else descriptors.set(fd, entry);
    });
  /** Counts in the callback, which is the last argument. */
  const onSuccess = (args, count) => {
    const callback = args.at(-1);
    if (typeof callback !== 'function') return args;
    return [
      ...args.slice(0, -1),
      function (err, ...answer) {
        if (!err) count(...answer);
        return callback.call(this, err, ...answer);
      },
    ];
  };

  replace(fs, 'openSync', (openSync) => (file, flags, ...rest) => {
    const fd = openSync(file, flags, ...rest);
    opened(fd, file, flags);
    return fd;
  });
  replace(fs, 'open', (open) => (file, ...args) => {
    const flags = typeof args[0] === 'function' ? undefined : args[0];
    return open(file, ...onSuccess(args, (fd) => opened(fd, file, flags)));
  });
  for (const name of ['readSync', 'readvSync']) {
    replace(fs, name, (read) => (fd, ...rest) => {
      const bytes = read(fd, ...rest);
      if (!insideReadFile) guard('read', () => countOpened(descriptors.get(fd), bytes));
      return bytes;
    });
  }
  for (const name of ['read', 'readv']) {
    replace(fs, name, (read) => (fd, ...args) => {
      const entry = descriptors.get(fd);
      return read(fd, ...onSuccess(args, (bytes) => guard('read', () => countOpened(entry, bytes))));
    });
  }
  for (const name of ['closeSync', 'close']) {
    replace(fs, name, (close) => (fd, ...rest) => {
      descriptors.delete(fd);
      return close(fd, ...rest);
    });
  }

  const wholeFile = (file, options) =>
    guard('readFile', () => {
      if (!isReadOnly(options?.flag)) return;
      const entry = typeof file === 'number' ? descriptors.get(file) : handles.get(file);
      countWhole(entry?.name ?? filePath(file));
    });
  replace(fs, 'readFileSync', (readFileSync) => (file, options) => {
    let data;
    insideReadFile = true;
    try {
      data = readFileSync(file, options);
    } finally {
      insideReadFile = false;
    }
    wholeFile(file, options);
    return data;
  });
  replace(fs, 'readFile', (readFile) => (file, ...args) =>
    readFile(file, ...onSuccess(args, () => wholeFile(file, args[0]))),
  );
  replace(fs.promises, 'readFile', (readFile) => async (file, options) => {
    const data = await readFile(file, options);
    wholeFile(file, options);
    return data;
  });

  let handlePatched = false;
  const patchHandle = (prototype) => {
    if (handlePatched) return;
    handlePatched = true;
    for (const name of ['read', 'readv']) {
      replace(
        prototype,
        name,
        (read) =>
          async function (...args) {
            const answer = await read.apply(this, args);
            guard('read', () => countOpened(handles.get(this), answer.bytesRead));
            return answer;
          },
      );
    }
    replace(
      prototype,
      'readFile',
      (readFile) =>
        async function (...args) {
          const data = await readFile.apply(this, args);
          wholeFile(this);
          return data;
        },
    );
  };
  replace(fs.promises, 'open', (open) => async (file, flags, ...rest) => {
    const handle = await open(file, flags, ...rest);
    guard('open', () => {
      patchHandle(Object.getPrototypeOf(handle));
      const entry = openedFile(file, flags);
      if (entry !== undefined) handles.set(handle, entry);
    });
    return handle;
  });
}

// ---- API calls ----

const isApiPath = (req) => /^\/api(?:[/?]|$)/.test(req.originalUrl ?? req.url);

/** The route template; undefined without a route and for the catch-all that serves the client. */
function routeOf(req) {
  if (typeof req.route?.path !== 'string') return undefined;
  const route = `${req.baseUrl ?? ''}${req.route.path}`;
  return rules.isRouteTemplate(`GET ${route}`) ? route : undefined;
}

function finishRequest(unit, req) {
  if (!endUnit(unit)) return;
  const route = routeOf(req);
  if (route === TAB_SUMMARY_ROUTE || (route === undefined && !isApiPath(req))) return;
  record(toRecord({ ...unit, name: `${req.method} ${route ?? 'unmatched'}` }));
}

function patchHttp(onListening) {
  replace(
    http.Server.prototype,
    'emit',
    (emit) =>
      function (event, ...args) {
        if (event === 'listening') onListening();
        if (event !== 'request') return emit.call(this, event, ...args);
        const unit = newUnit('api', '');
        guard('request', () => {
          const [req, res] = args;
          res.once('close', () => guard('request', () => finishRequest(unit, req)));
          // The browser knows only raw URLs, so its probe gets the template with the answer.
          replace(
            res,
            'writeHead',
            (writeHead) =>
              function (...head) {
                guard('route header', () => {
                  const route = routeOf(req);
                  if (route !== undefined && isApiPath(req) && !this.headersSent) {
                    this.setHeader('X-Loghub-Route', route);
                  }
                });
                return writeHead.apply(this, head);
              },
          );
        });
        return runIn(unit, () => emit.call(this, event, ...args));
      },
  );
}

// ---- The server's own classes ----

/** What was found and patched: `pg`, `SchedulerRegistry` and `<Class>.<method>`. */
const found = new Set();

function patchMethod(cls, [className, method], newUnitOf) {
  if (typeof cls.prototype?.[method] !== 'function') return;
  replace(
    cls.prototype,
    method,
    (run) =>
      function (...args) {
        const unit = guard('unit', () => newUnitOf(...args));
        const call = () => run.apply(this, args);
        return unit === undefined ? call() : measure(unit, call);
      },
  );
  found.add(`${className}.${method}`);
}

function patchRegistry({ prototype }) {
  replace(
    prototype,
    'addInterval',
    (addInterval) =>
      function (name, ...rest) {
        if (!Object.hasOwn(JOBS, name)) writeMissing(`job ${name}: not in units.cjs`);
        return addInterval.call(this, name, ...rest);
      },
  );
}

/** The thread counts for itself; its answer is added to the unit that asked. */
function patchExtraction({ prototype }) {
  // Jobs run one after another, and the first progress report, 0, comes when a job starts.
  const askedBy = new WeakMap();
  replace(
    prototype,
    'run',
    (run) =>
      function (op, file, inputs, onProgress, ...rest) {
        const unit = liveUnit();
        const started = (lines) => {
          askedBy.set(this, unit);
          onProgress?.(lines);
        };
        return run.call(this, op, file, inputs, started, ...rest);
      },
  );
  replace(
    prototype,
    'onReply',
    (onReply) =>
      function (reply) {
        guard('extraction', () => {
          const unit = askedBy.get(this);
          if (unit === undefined || unit.ended || reply.profiling === undefined) return;
          unit.cpuMs += reply.profiling.cpuMs;
          for (const [file, { bytes }] of reply.profiling.files) countRead(unit, file, bytes);
        });
        return onReply.call(this, reply);
      },
  );
}

/** The classes to patch by export name; a class is exported again by index modules. */
const PATCHES = new Map([
  [
    'SchedulerRegistry',
    (cls) => {
      patchRegistry(cls);
      found.add('SchedulerRegistry');
    },
  ],
  [
    'ExtractionThread',
    (cls) => {
      patchExtraction(cls);
      found.add('ExtractionThread');
    },
  ],
]);
function patchAlso(name, patch) {
  const before = PATCHES.get(name);
  PATCHES.set(name, (cls) => {
    before?.(cls);
    patch(cls);
  });
}
for (const [name, target] of Object.entries(JOBS)) {
  patchAlso(target[0], (cls) => patchMethod(cls, target, () => newUnit('job', name)));
}
patchAlso(UPLOAD[0], (cls) => patchMethod(cls, UPLOAD, (row) => newUnit('upload', row.log_type)));

const patched = new WeakSet();

/** Sees the exports of every module once it is loaded. */
function onExports(exported) {
  if (exported === null || (typeof exported !== 'object' && typeof exported !== 'function')) return;
  // Only names of interest are read: a getter may load a module or warn.
  const own = (name) => (Object.hasOwn(exported, name) ? exported[name] : undefined);
  if (Object.hasOwn(exported, 'Pool') && Object.hasOwn(exported, 'Query')) {
    const Client = own('Client');
    if (typeof Client?.prototype?.query === 'function' && !patched.has(Client)) {
      patched.add(Client);
      patchPg(exported);
      found.add('pg');
    }
  }
  for (const [name, patch] of PATCHES) {
    const cls = own(name);
    if (typeof cls === 'function' && !patched.has(cls)) {
      patched.add(cls);
      patch(cls);
    }
  }
}

/** By now every module is loaded and every interval is registered. */
function reportMissing() {
  if (!found.has('pg')) writeMissing('pg');
  for (const name of ['SchedulerRegistry', 'ExtractionThread']) {
    if (!found.has(name)) writeMissing(name);
  }
  if (!found.has(UPLOAD.join('.'))) writeMissing(`upload: ${UPLOAD.join('.')} not found`);
  for (const [name, target] of Object.entries(JOBS)) {
    if (!found.has(target.join('.'))) writeMissing(`job ${name}: ${target.join('.')} not found`);
  }
}

const LOADER = 'function __nccwpck_require__(moduleId)';
const LOADER_CALL =
  '__webpack_modules__[moduleId].call(module.exports, module, module.exports, __nccwpck_require__);';

/**
 * The bundle has its own module loader, which gets one more call after the line that runs a module.
 * It is the last one in the text, because a bundled library may be a bundle itself. The line count
 * stays, so stack traces do not change.
 */
function instrumentBundle(content) {
  if (typeof content !== 'string' || !content.includes(LOADER)) return content;
  const at = content.lastIndexOf(LOADER_CALL);
  if (at === -1) {
    writeMissing('module loader of the bundle');
    return content;
  }
  const end = at + LOADER_CALL.length;
  return `${content.slice(0, end)} globalThis.__loghubProfilingExports(module.exports);${content.slice(end)}`;
}

function patchModules() {
  const see = (exported) => guard('module', () => onExports(exported));
  Object.defineProperty(globalThis, '__loghubProfilingExports', { value: see });
  replace(
    Module.prototype,
    '_compile',
    (compile) =>
      function (content, ...rest) {
        const isMain = this.id === '.';
        const source = isMain ? (guard('bundle', () => instrumentBundle(content)) ?? content) : content;
        return compile.call(this, source, ...rest);
      },
  );
  replace(
    Module.prototype,
    'load',
    (load) =>
      function (...args) {
        const result = load.apply(this, args);
        see(this.exports);
        return result;
      },
  );
}

// ---- Start ----

/** The work of a repeating timer (lease renewal, a cleanup) is not work of the unit that made it. */
function patchSetInterval() {
  const outside =
    (setInterval) =>
    (...args) =>
      context.exit(() => setInterval(...args));
  replace(timers, 'setInterval', outside);
  globalThis.setInterval = timers.setInterval;
}

function trackCpu() {
  createHook({ before: cpu.enter, after: cpu.leave }).enable();
}

function publishBridge() {
  const bridge = {
    tabProbeFile: path.join(__dirname, 'tab-probe.js'),
    recordTabs(records) {
      for (const { tab, requests, walks } of records) record({ kind: 'tab', name: tab, requests, walks });
    },
    picked(name, ids) {
      liveUnit()?.picked.push({ name, ids });
    },
    findings: () => context.exit(() => readFindings(perfDir)),
  };
  Object.defineProperty(globalThis, '__loghubProfiling', { value: bridge });
}

function startServer() {
  patchModules();
  patchFs();
  patchSetInterval();
  let checked = false;
  patchHttp(() => {
    if (checked) return;
    checked = true;
    reportMissing();
  });
  trackCpu();
  startWriter();
  publishBridge();
}

/** Every message to the extraction thread is one job, and every answer but `progress` ends it. */
function startThread() {
  patchFs();
  trackCpu();
  let unit;
  replace(
    parentPort,
    'on',
    (on) =>
      function (event, listener) {
        if (event !== 'message') return on.call(this, event, listener);
        return on.call(this, event, (job) => {
          unit = newUnit('job', 'extraction');
          return runIn(unit, () => listener(job));
        });
      },
  );
  replace(
    parentPort,
    'postMessage',
    (postMessage) =>
      function (message, ...rest) {
        const counted = guard('extraction', () => {
          if (message.kind === 'progress' || unit === undefined || !endUnit(unit)) return undefined;
          return { ...message, profiling: { files: unit.files, cpuMs: unit.cpuMs } };
        });
        return postMessage.call(this, counted ?? message, ...rest);
      },
  );
}

if (process.env.LOGHUB_PROFILING === '1') {
  if (!isMainThread) {
    if (parentPort !== null) guard('start', startThread);
  } else if (!cluster.isPrimary || process.env.CLUSTER_MODE !== 'primary') {
    guard('start', startServer);
  }
}
