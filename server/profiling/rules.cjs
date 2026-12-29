'use strict';
/**
 * The pure rules of the profiling mode: SQL shape, file role and the five anti-patterns of one
 * finished unit of work. Rules and worked examples:
 * docs/knowledgebase/algorithms/profiling-findings.md.
 *
 * Everything returned from here may be written to disk, so names, routes, roles and SQL texts are
 * reduced here and not by the caller: no literal, parameter, path or raw URL gets through.
 */
const { createHash } = require('crypto');
const path = require('path');
const { fileURLToPath } = require('url');

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// ---- SQL shape ----

const SPACE = /\s+/y;
const LINE_COMMENT = /--[^\r\n]*/y;
const PARAMETER = /\$\d+/y;
const DOLLAR_TAG = /\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/uy;
const NUMBER = /(?:0[xob][\da-f_]+|\d[\d_]*(?:\.[\d_]*)?(?:e[+-]?\d+)?|\.\d[\d_]*(?:e[+-]?\d+)?)\w*/iy;
const WORD = /[\p{L}_][\p{L}\p{N}_$]*/uy;
const QUOTED_NAME = /"(?:[^"]|"")*"/y;

/** A generated number in a name (cursor `log_body_17`) would make a new shape of every run. */
const stableName = (name) => name.replace(/_\d+(?![\p{L}\d])/gu, '_?');

function endOfBlockComment(sql, start) {
  let depth = 0;
  for (let i = start; i < sql.length; i++) {
    if (sql.startsWith('/*', i)) {
      depth++;
      i++;
    } else if (sql.startsWith('*/', i)) {
      i++;
      if (--depth === 0) return i + 1;
    }
  }
  return sql.length;
}

/** `start` is the opening quote. A string that never ends takes the rest of the text. */
function endOfString(sql, start, backslashEscapes) {
  for (let i = start + 1; i < sql.length; i++) {
    if (backslashEscapes && sql[i] === '\\') i++;
    else if (sql[i] === "'") {
      if (sql[i + 1] !== "'") return i + 1;
      i++;
    }
  }
  return sql.length;
}

/** The text without comments, with every literal and parameter as `?`. */
function withoutValues(sql) {
  let out = '';
  let at = 0;
  const take = (pattern) => {
    pattern.lastIndex = at;
    const found = pattern.exec(sql)?.[0];
    if (found !== undefined) at += found.length;
    return found;
  };
  while (at < sql.length) {
    if (take(SPACE) !== undefined || take(LINE_COMMENT) !== undefined) {
      out += ' ';
    } else if (sql.startsWith('/*', at)) {
      out += ' ';
      at = endOfBlockComment(sql, at);
    } else if (sql[at] === "'") {
      out += '?';
      at = endOfString(sql, at, false);
    } else if (sql[at] === '"') {
      const name = take(QUOTED_NAME);
      if (name === undefined) at = sql.length;
      out += name === undefined ? '?' : stableName(name);
    } else if (take(PARAMETER) !== undefined || take(NUMBER) !== undefined) {
      out += '?';
    } else if (sql[at] === '$') {
      const tag = take(DOLLAR_TAG);
      if (tag === undefined) {
        out += sql[at++];
      } else {
        const end = sql.indexOf(tag, at);
        at = end === -1 ? sql.length : end + tag.length;
        out += '?';
      }
    } else {
      const word = take(WORD);
      if (word === undefined) {
        out += sql[at++];
      } else if (sql[at] === "'" && /^[ebxn]$/i.test(word)) {
        out += '?';
        at = endOfString(sql, at, /^e$/i.test(word));
      } else if (/^u$/i.test(word) && sql.startsWith("&'", at)) {
        out += '?';
        at = endOfString(sql, at + 1, false);
      } else {
        out += stableName(word);
      }
    }
  }
  return out;
}

/** Collapses every row of a VALUES list, whatever its expressions are, unless it holds a query. */
function collapseValues(sql) {
  const search = /\bVALUES ?(?=\()/gi;
  let out = '';
  let at = 0;
  for (let found = search.exec(sql); found; found = search.exec(sql)) {
    let end = found.index + found[0].length;
    const rows = new Set();
    let next = end;
    while (sql[next] === '(') {
      const close = closingBracket(sql, next);
      if (close === -1) break;
      const row = sql.slice(next, close + 1);
      rows.add(/\bSELECT\b/i.test(row) ? row : '(…)');
      end = close + 1;
      next = sql.startsWith(', (', end) ? end + 2 : -1;
    }
    if (rows.size === 0) continue;
    out += `${sql.slice(at, found.index)}VALUES ${[...rows].join(', ')}`;
    at = end;
    search.lastIndex = end;
  }
  return out + sql.slice(at);
}

function closingBracket(sql, open) {
  let depth = 0;
  for (let i = open; i < sql.length; i++) {
    if (sql[i] === '(') depth++;
    else if (sql[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

const CAST = String.raw`(?:::"?[\w.]+"?(?:\(\?…?\))?(?:\[\])?)*`;
const ITEM = String.raw`(?:\?…?|\(\?…\)|\[\?…\])${CAST}`;
const ROUND_LIST = new RegExp(String.raw`\(${ITEM}(?:, ${ITEM})+\)`, 'g');
const SQUARE_LIST = new RegExp(String.raw`\[${ITEM}(?:, ${ITEM})+\]`, 'g');
const IN_ONE = new RegExp(String.raw`\b(IN) ?\(${ITEM}\)`, 'gi');
const ARRAY_ONE = new RegExp(String.raw`\b(ARRAY) ?\[${ITEM}\]`, 'gi');

function collapseLists(sql) {
  for (let before = ''; before !== sql; ) {
    before = sql;
    sql = sql
      .replace(ROUND_LIST, '(?…)')
      .replace(SQUARE_LIST, '[?…]')
      .replace(IN_ONE, '$1 (?…)')
      .replace(ARRAY_ONE, '$1[?…]');
  }
  return sql;
}

const CACHE_ENTRIES = 2000;
const CACHE_TEXT_LENGTH = 20_000;
const shapes = new Map();

/** The statement without its values: two runs of one query with other parameters are equal. */
function sqlShape(sql) {
  const known = shapes.get(sql);
  if (known !== undefined) return known;
  const plain = withoutValues(sql)
    .replace(/\s+/g, ' ')
    .replace(/([([]) /g, '$1')
    .replace(/ ([)\],])/g, '$1')
    .replace(/, ?/g, ', ')
    .replace(/([([]|, )[-+] ?(?=\?)/g, '$1')
    .trim();
  const shape = collapseLists(collapseValues(plain));
  if (sql.length <= CACHE_TEXT_LENGTH) {
    if (shapes.size >= CACHE_ENTRIES) shapes.clear();
    shapes.set(sql, shape);
  }
  return shape;
}

const shapeHash = (shape) => sha256(shape).slice(0, 16);

const TRANSACTION_CONTROL =
  /^(?:BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|END|ABORT|START TRANSACTION|SET (?:LOCAL )?TRANSACTION)\b[^;]*;?$/i;

/** Takes a shape. A text that holds more statements than the control one is a query. */
const isTransactionControl = (shape) => TRANSACTION_CONTROL.test(shape);

// ---- File role ----

/** The known data folders, resolved the way the server resolves them. */
function roleDirs(env, cwd) {
  const queue = path.resolve(cwd, env.UPLOAD_QUEUE_DIR || 'upload-queue');
  return {
    'staged-upload': queue,
    transcript: path.join(queue, 'ingest-tmp'),
    'part-cache': env.SESSION_PART_CACHE_DIR
      ? path.resolve(cwd, env.SESSION_PART_CACHE_DIR)
      : path.join(queue, 'part-cache'),
    'export-import': path.resolve(cwd, env.EXPORT_IMPORT_DIR || 'export-import'),
  };
}

function inside(dir, file) {
  const relative = path.relative(dir, file);
  return relative !== '' && relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative);
}

const OTHER_FILE = 'other:none';

/** `file` is whatever `fs` takes as a path. The deepest known folder wins. */
function fileRole(file, dirs) {
  let name;
  if (typeof file === 'string') name = file;
  else if (Buffer.isBuffer(file)) name = file.toString();
  else if (file instanceof URL && file.protocol === 'file:') name = fileURLToPath(file);
  else return OTHER_FILE;
  const full = path.resolve(name);
  const owner = Object.entries(dirs)
    .filter(([, dir]) => inside(dir, full))
    .sort(([, a], [, b]) => b.length - a.length)[0];
  if (owner) return owner[0];
  const extension = path.extname(full).slice(1).toLowerCase();
  return /^[a-z][a-z0-9]{0,9}$/.test(extension) ? `other:${extension}` : OTHER_FILE;
}

const SAFE_ROLE = /^(?:staged-upload|transcript|part-cache|export-import|other:[a-z][a-z0-9]{0,9})$/;

// ---- Names ----

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** `<METHOD> /path/:param`; a query string or a segment that is an id makes it a raw URL. */
function isRouteTemplate(route) {
  if (typeof route !== 'string' || !/^[A-Z]+ \/[\w./:*{}()-]*$/.test(route)) return false;
  return !UUID.test(route) && !route.split('/').some((segment) => /^\d+$/.test(segment));
}

const safeName = (name) =>
  typeof name === 'string' && /^[a-z][\w.:-]{0,79}$/i.test(name) && !UUID.test(name) ? name : 'unknown';

function unitKey(kind, name) {
  if (kind !== 'api') return `${kind} ${safeName(name)}`;
  if (isRouteTemplate(name)) return `api ${name}`;
  return `api ${/^[A-Z]+(?= )/.exec(name)?.[0] ?? 'GET'} unmatched`;
}

// ---- Unit of work ----

const tenth = (value) => Math.round(value * 10) / 10;

/** Rounded up, so a file read a little more than once never shows as exactly one pass. */
function passesOf({ bytes, size }) {
  if (size > 0) return Math.ceil((bytes * 10) / size) / 10;
  return bytes > 0 ? 1 : 0;
}

function distinctFiles(files) {
  const found = new Map();
  for (const file of files) {
    const role = SAFE_ROLE.test(file.role) ? file.role : OTHER_FILE;
    const passes = passesOf(file);
    found.set(`${role}|${passes}`, { role, passes });
  }
  return [...found.values()].sort((a, b) => b.passes - a.passes || a.role.localeCompare(b.role));
}

function countShapes(queries) {
  const counts = new Map();
  for (const { text, count } of queries) {
    const shape = sqlShape(text);
    if (shape !== '' && !isTransactionControl(shape)) counts.set(shape, (counts.get(shape) ?? 0) + count);
  }
  return [...counts].map(([shape, count]) => ({ shape, count })).sort((a, b) => b.count - a.count);
}

/** What may be stored about a unit: the body of a `units-*.jsonl` line without its time. */
function summarizeUnit(record) {
  const summary = {
    unit: unitKey(record.kind, record.name),
    sql: countShapes(record.sql ?? []),
    files: distinctFiles(record.files ?? []),
  };
  if (record.requests) {
    summary.requests = record.requests
      .filter(({ route }) => isRouteTemplate(route))
      .map(({ route, count, repeats }) => ({ route, count, repeats }));
  }
  if (record.walks !== undefined) summary.walks = record.walks;
  for (const key of ['dbMs', 'poolWaitMs', 'cpuMs']) {
    if (Number.isFinite(record[key])) summary[key] = tenth(record[key]);
  }
  return summary;
}

const createIdleState = () => new Map();

/** The markers this run reports for the second time in a row without a changed row in either run. */
function idleMarkers(unit, record, idleState) {
  const ids = new Map();
  for (const pick of record.picked ?? []) {
    const marker = safeName(pick.name);
    ids.set(marker, [...(ids.get(marker) ?? []), ...pick.ids.map(String)]);
  }
  const hashes = new Map();
  for (const [marker, picked] of ids) {
    if (picked.length > 0) hashes.set(marker, sha256(JSON.stringify([...new Set(picked)].sort())));
  }
  const changed = (record.changed ?? 0) > 0;
  const before = idleState.get(unit);
  idleState.set(unit, { hashes, changed });
  if (changed || !before || before.changed) return [];
  return [...hashes].filter(([marker, hash]) => before.hashes.get(marker) === hash).map(([marker]) => marker);
}

/**
 * The findings of one finished unit, one per fingerprint. `idleState` belongs to the worker and
 * keeps what each job picked in its previous run; it is updated here.
 */
function evaluateUnit(record, idleState) {
  const { unit, sql, files, requests = [], walks = 0, ...timings } = summarizeUnit(record);
  const findings = [];
  const add = (rule, detail, evidence) =>
    findings.push({
      fingerprint: `${rule}|${unit}|${detail}`,
      rule,
      unit,
      detail,
      example: { ...evidence, ...timings },
    });

  for (const query of sql) {
    if (query.count > 1) add('n-plus-one', shapeHash(query.shape), { sql: [query] });
  }
  const reread = files.filter(({ passes }) => passes > 1);
  for (const role of new Set(reread.map((file) => file.role))) {
    add('repeated-read', role, { files: reread.filter((file) => file.role === role) });
  }
  const repeated = requests.filter(({ repeats }) => repeats > 1);
  for (const route of new Set(repeated.map((request) => request.route))) {
    add('repeated-request', route, { requests: repeated.filter((request) => request.route === route) });
  }
  if (walks > 1) add('repeated-walk', 'log-lines', { walks });
  if (record.kind === 'job') {
    for (const marker of idleMarkers(unit, record, idleState)) add('idle-work', marker, { sql });
  }
  return findings;
}

module.exports = {
  createIdleState,
  evaluateUnit,
  fileRole,
  isRouteTemplate,
  isTransactionControl,
  roleDirs,
  shapeHash,
  sqlShape,
  summarizeUnit,
};
