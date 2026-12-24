'use strict';

// Repository guard: the body of a log is in `log_blocks`, and the old column `logs.body` is NULL
// once it has moved there. SQL that still reads the old column silently sees an empty body, so
// only the storage module and the migration job may name it. Everything else uses `LogBodyReader`,
// the view `log_body_blocks` or the fragments of `log-body.sql.ts`.
//
// The typecheck cannot see raw SQL, so this test reads the string and template literals of the
// server sources and of the scripts.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, describe } = require('node:test');
const ts = require('typescript');

const REPO = path.resolve(__dirname, '..', '..');
const ROOTS = ['server/src', 'scripts'];
const SOURCE_RE = /\.(ts|js|mjs|cjs)$/;
const SKIPPED_DIRS = new Set(['node_modules', '__tests__']);

/** Files and folders (with a final `/`) that own the old column. */
const ALLOWED = [
  'server/src/logs/body-blocks/',
  'server/src/logs/log-blocks-migration.service.ts', // moves the old bodies
  'server/src/database/schema/index.ts', // declares the column
];

const isAllowed = (file) => ALLOWED.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry));

/** Text of an interpolation as it matters here: the Drizzle table `logs`, its columns, or `$`. */
function interpolationText(expression) {
  const text = expression.getText();
  return /^logs(\.\w+)?$/.test(text) ? text : '$';
}

/** `[line, text]` of every string and template literal, without the SQL comments in it. */
function literalsOf(source, fileName) {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const literals = [];
  const visit = (node) => {
    let text = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
    else if (ts.isTemplateExpression(node)) {
      text = node.head.text + node.templateSpans.map((s) => interpolationText(s.expression) + s.literal.text).join('');
    }
    if (text !== null) literals.push([file.getLineAndCharacterOfPosition(node.getStart()).line + 1, text.replace(/--.*$/gm, '')]);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return literals;
}

// Keywords are upper case in all SQL of this repository, which tells it from prose.
const TABLE = String.raw`(?:FROM|JOIN|UPDATE|INTO)\s+(?:ONLY\s+)?(?:public\.)?"?logs"?(?![\w".])`;

/** Places of `source` that name the old column: `[line, what]`. */
function findOldBodyReads(source, fileName = 'file.ts') {
  const literals = literalsOf(source, fileName);
  // An alias can be given in one literal and used in another one of the same file.
  const names = new Set(['logs']);
  for (const [, text] of literals) {
    for (const [, alias] of text.matchAll(new RegExp(`${TABLE}\\s+(?:AS\\s+)?"?([a-z_]\\w*)"?`, 'g'))) {
      names.add(alias);
    }
  }
  const qualified = new RegExp(String.raw`(?<![\w.])"?(?:${[...names].join('|')}|\$)"?\.(?:"?body"?(?!\w)|\*)`, 'g');
  const table = new RegExp(TABLE);

  const found = [];
  for (const [line, text] of literals) {
    for (const [match] of text.matchAll(qualified)) found.push([line, match]);
    if (table.test(text)) {
      for (const [match] of text.matchAll(/(?<![\w."$])(?<!\bAS\s+)"?body"?(?![\w"(.])/g)) found.push([line, match]);
      if (/\bSELECT\s+\*\s+FROM\s+"?logs"?(?!\w)/.test(text)) found.push([line, 'SELECT * FROM logs']);
    }
  }
  source.split('\n').forEach((text, index) => {
    if (/\.legacyBody\b/.test(text)) found.push([index + 1, 'legacyBody']);
  });
  return found;
}

function* sourceFiles(dir) {
  for (const entry of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) yield* sourceFiles(file);
    } else if (SOURCE_RE.test(entry.name)) yield file;
  }
}

test('only the storage module and the migration job read logs.body', () => {
  const found = [];
  let files = 0;
  for (const root of ROOTS) {
    for (const file of sourceFiles(root)) {
      files += 1;
      if (isAllowed(file)) continue;
      const source = fs.readFileSync(path.join(REPO, file), 'utf8');
      for (const [line, what] of findOldBodyReads(source, file)) found.push(`${file}:${line}: ${what}`);
    }
  }
  assert.ok(files > 300, `only ${files} source files found`);
  assert.deepEqual(
    found,
    [],
    'These places read the old column logs.body, which is NULL for a body stored in log_blocks. ' +
      'Use LogBodyReader, the view log_body_blocks or body-blocks/log-body.sql.ts; ' +
      'code that must touch the column belongs to ALLOWED in this test.',
  );
});

describe('findOldBodyReads', () => {
  const reads = {
    alias: 'sql`SELECT x.body FROM logs x`',
    'alias of a drizzle table': 'sql`SELECT x.body::text FROM ${logs} AS x`',
    'alias given in another literal': "const part = 'jsonb_array_elements(x.body)'; sql`SELECT 1 FROM logs x, ${part}`",
    'table name': "db.query('SELECT logs.body FROM logs')",
    'no alias': "db.query('SELECT id, body FROM logs WHERE id = $1')",
    write: "db.query('UPDATE logs SET body = $1')",
    'quoted names': 'db.query(\'SELECT l."body" FROM "logs" l\')',
    'alias in a variable': 'sql`jsonb_array_length(${alias}.body)`',
    'whole row': "db.query('SELECT l.* FROM logs l')",
    'whole table': "db.query('SELECT * FROM logs')",
    'drizzle column': 'db.select({ body: logs.legacyBody }).from(logs)',
  };
  for (const [name, source] of Object.entries(reads)) {
    test(`finds: ${name}`, () => assert.notDeepEqual(findOldBodyReads(source), []));
  }

  const others = {
    'other columns': 'sql`SELECT l.body_rev, l.body_sha256, l.body_block_count FROM logs l`',
    'the view': 'sql`SELECT b.body FROM logs l JOIN log_body_blocks b ON b.log_id = l.id`',
    'another table': 'sql`SELECT o.body FROM logs_otel o`',
    comment: '// SELECT l.body FROM logs l\n/* logs.body */ const a = sql`SELECT 1 -- the body\n FROM logs`;',
    prose: "const description = 'Reads the raw body from logs, body included.';",
    'property of an object': 'const a = `<p>${res.body}</p>`;',
  };
  for (const [name, source] of Object.entries(others)) {
    test(`accepts: ${name}`, () => assert.deepEqual(findOldBodyReads(source), []));
  }
});
