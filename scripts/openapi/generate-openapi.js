#!/usr/bin/env node
'use strict';

// Generates the OpenAPI 3.1 document of the public API (client/public/openapi/v1.json, served as
// /openapi/v1.json) from the server's controllers and TypeScript types.
//
//   node scripts/openapi/generate-openapi.js [--out <file>] [--check]
//
// A route is in the document exactly when its handler has @PatReadable. The texts come from the code:
// JSDoc on handlers, parameters and response fields, the marker's arguments, and the shared texts in
// server/src/pat/api-reference.ts and api-parameters.ts. Never edit the output.
//
// A route that cannot be described (a free-form query or a self-written response without its marker
// argument, a repeated operation id, a type JSON Schema cannot express) is an error: exit 1. So is a
// route, parameter or response field without a description and a route without an example: all of
// them are listed on stderr, each with the place to fix, and nothing is written.
// --check never writes. Needs the server's dependencies (server/node_modules).

const fs = require('fs');
const path = require('path');
const { createEvaluator, position } = require('./static-value.js');
const { createSchemaBuilder } = require('./type-schema.js');

const REPO_ROOT = path.join(__dirname, '..', '..');
const SERVER_DIR = path.join(REPO_ROOT, 'server');
const REFERENCE_FILES = ['api-reference.ts', 'api-parameters.ts'].map((f) => path.join(SERVER_DIR, 'src', 'pat', f));
const DEFAULT_OUT = path.join(REPO_ROOT, 'client', 'public', 'openapi', 'v1.json');

function parseArgs(argv) {
  const opts = { out: DEFAULT_OUT, check: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check') opts.check = true;
    else if (arg === '--out') {
      const value = argv[++i];
      if (!value) throw new Error('--out needs a file');
      opts.out = path.resolve(value);
    } else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

function loadTypeScript() {
  try {
    return require(require.resolve('typescript', { paths: [SERVER_DIR] }));
  } catch (err) {
    throw new Error(`the server's dependencies are needed, run npm install in server/ (${err.message.split('\n')[0]})`);
  }
}

function createServerProgram(ts) {
  const config = ts.getParsedCommandLineOfConfigFile(path.join(SERVER_DIR, 'tsconfig.json'), { noEmit: true }, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    },
  });
  const files = config.fileNames.filter((f) => /\/src\/.*\.controller\.ts$/.test(f)).sort();
  const program = ts.createProgram([...files, ...REFERENCE_FILES], config.options);
  return { program, controllers: files.map((f) => program.getSourceFile(f)) };
}

function relative(file) {
  return path.relative(REPO_ROOT, file).split(path.sep).join('/');
}

/** The constants of the reference files, by name. */
function loadReference(ts, evaluate, program) {
  const out = {};
  for (const statement of REFERENCE_FILES.flatMap((f) => program.getSourceFile(f).statements)) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const d of statement.declarationList.declarations) out[d.name.text] = evaluate(d.initializer);
  }
  return out;
}

function decoratorsOf(ts, node) {
  return (ts.getDecorators(node) ?? [])
    .map((d) => d.expression)
    .filter((e) => ts.isCallExpression(e))
    .map((call) => ({ name: call.expression.getText(), args: [...call.arguments], node: call }));
}

/** What the pipes of `@Query('x', …)` / `@Param('x', …)` say about the value. */
function readPipes(ts, evaluate, pipes) {
  const out = { schema: null, optional: false };
  for (const pipe of pipes) {
    const isNew = ts.isNewExpression(pipe);
    const name = (isNew ? pipe.expression : pipe).getText();
    const args = isNew ? [...(pipe.arguments ?? [])] : [];
    if (name === 'ParseIntPipe' || name === 'ParseBoolPipe') {
      out.schema = { type: name === 'ParseIntPipe' ? 'integer' : 'boolean', ...(out.schema ?? {}) };
      if (args[0] && evaluate(args[0]).optional === true) out.optional = true;
    } else if (name === 'DefaultValuePipe') {
      out.optional = true;
      out.schema = { ...(out.schema ?? {}), default: evaluate(args[0]) };
    } else {
      throw new Error(`${position(pipe)}: the generator does not know the pipe ${name}`);
    }
  }
  return out;
}

/** A value that may be repeated (`string | string[]`) is a list in the query. */
function parameterSchema(schema) {
  const list = schema.anyOf?.find((s) => s.type === 'array');
  return list ?? schema;
}

/** The parameters of one handler, in declaration order, and whether it writes the response itself. */
function readParameters({ ts, checker, evaluate, builder, reference, marker, route, method }) {
  const parameters = [];
  const undescribed = [];
  let freeForm = false;
  let writesResponse = false;

  for (const p of method.parameters) {
    for (const d of decoratorsOf(ts, p)) {
      if (d.name === 'Res') writesResponse = true;
      if (d.name !== 'Param' && d.name !== 'Query') continue;
      if (d.args.length === 0) {
        freeForm = true;
        continue;
      }
      const name = evaluate(d.args[0]);
      const pipes = readPipes(ts, evaluate, d.args.slice(1));
      const type = checker.getTypeAtLocation(p);
      const optional = Boolean(p.questionToken || p.initializer || pipes.optional)
        || (type.isUnion() && type.types.some((t) => t.flags & ts.TypeFlags.Undefined));
      const typeSchema = parameterSchema(builder.toSchema(checker.getNonNullableType(type), `${route}?${name}`, p));
      const inPath = d.name === 'Param';
      const description = builder.docOf(checker.getSymbolAtLocation(p.name));
      parameters.push({
        name,
        in: inPath ? 'path' : 'query',
        required: inPath || !optional,
        ...(description ? { description } : {}),
        schema: { ...typeSchema, ...(pipes.schema ?? {}) },
      });
    }
  }

  if (freeForm && !marker.query) {
    throw new Error(`${position(method)}: the handler takes the whole query object, so @PatReadable needs \`query\``);
  }
  for (const [name, given] of Object.entries(marker.query ?? {})) {
    let parameter = parameters.find((p) => p.in === 'query' && p.name === name);
    if (!parameter) {
      if (!freeForm) throw new Error(`${position(method)}: the handler has no query parameter ${name}`);
      if (!given.schema) throw new Error(`${position(method)}: the query parameter ${name} needs a schema`);
      parameter = { name, in: 'query', required: false };
      parameters.push(parameter);
    }
    Object.assign(parameter, given);
  }
  for (const p of parameters) {
    p.description ||= reference.API_PARAMETERS[p.name];
    if (!p.description) undescribed.push(p.name);
  }
  const inTemplate = [...route.matchAll(/:(\w+)/g)].map((m) => m[1]).sort().join();
  const described = parameters.filter((p) => p.in === 'path').map((p) => p.name).sort().join();
  if (inTemplate !== described) {
    throw new Error(`${position(method)}: the path has the parameters "${inTemplate}", the handler reads "${described}"`);
  }
  return { parameters, undescribed, writesResponse };
}

function successResponse({ checker, builder, marker, route, method, writesResponse }) {
  if (writesResponse !== (marker.response !== undefined)) {
    throw new Error(`${position(method)}: ${writesResponse
      ? 'the handler writes the response itself, so @PatReadable needs `response`'
      : '`response` of @PatReadable is only for a handler that writes the response itself'}`);
  }
  const example = marker.example === undefined ? {} : { example: marker.example };
  if (writesResponse) {
    const { description, contentType, schema } = marker.response;
    return { description, content: { [contentType]: { ...(schema ? { schema } : {}), ...example } } };
  }
  const returned = checker.getReturnTypeOfSignature(checker.getSignatureFromDeclaration(method));
  const schema = builder.toSchema(checker.getAwaitedType(returned), route, method);
  return { description: marker.summary, content: { 'application/json': { schema, ...example } } };
}

/** All marked routes, sorted by tag order and then as declared. */
function readOperations({ ts, checker, evaluate, builder, reference, controllers }) {
  const operations = [];
  const ids = new Map();
  for (const cls of controllers.flatMap((sf) => sf.statements.filter((s) => ts.isClassDeclaration(s)))) {
    const controller = decoratorsOf(ts, cls).find((d) => d.name === 'Controller');
    if (!controller) continue;
    for (const method of cls.members.filter((m) => ts.isMethodDeclaration(m))) {
      const decorators = decoratorsOf(ts, method);
      const markerCall = decorators.find((d) => d.name === 'PatReadable');
      if (!markerCall) continue;
      const get = decorators.find((d) => d.name === 'Get');
      if (!get) throw new Error(`${position(method)}: @PatReadable is only for GET routes`);

      const marker = evaluate(markerCall.args[0]);
      const route = `/${[controller, get].map((d) => (d.args[0] ? evaluate(d.args[0]) : '')).filter(Boolean).join('/')}`;
      if (!/^(?:\/:?[\w.-]+)+$/.test(route)) throw new Error(`${position(method)}: unsupported path ${route}`);
      const operationId = marker.operationId ?? method.name.getText();
      if (ids.has(operationId)) {
        throw new Error(`${position(method)}: the operation id ${operationId} is already used by ${ids.get(operationId)}`);
      }
      ids.set(operationId, route);

      const context = { ts, checker, evaluate, builder, reference, marker, route, method };
      const { parameters, undescribed, writesResponse } = readParameters(context);
      const description = builder.docOf(checker.getSymbolAtLocation(method.name));
      operations.push({
        route,
        method,
        missing: {
          description: !description,
          // A file has no example.
          example: marker.example === undefined && marker.response?.schema?.format !== 'binary',
          parameters: undescribed,
        },
        operation: {
          operationId,
          summary: marker.summary,
          ...(description ? { description } : {}),
          tags: [marker.tag],
          parameters,
          responses: {
            200: successResponse({ ...context, writesResponse }),
            401: { $ref: '#/components/responses/401' },
            403: { $ref: '#/components/responses/403' },
            429: { $ref: '#/components/responses/429' },
            default: { $ref: '#/components/responses/default' },
          },
        },
      });
    }
  }
  const tagOrder = Object.keys(reference.API_TAGS);
  return operations.sort((a, b) => tagOrder.indexOf(a.operation.tags[0]) - tagOrder.indexOf(b.operation.tags[0]));
}

function errorResponse({ status, description, codes, message, retryAfter }) {
  const examples = Object.fromEntries(Object.entries(codes ?? {}).map(([code, summary]) => [
    code,
    { summary, value: { statusCode: status, message: message ?? summary, error: code } },
  ]));
  const list = Object.entries(codes ?? {}).map(([code, summary]) => `- \`${code}\`: ${summary}`).join('\n');
  return {
    description: list ? `${description}\n\n${list}` : description,
    ...(retryAfter ? { headers: { 'Retry-After': { description: retryAfter, schema: { type: 'integer' } } } } : {}),
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        ...(list ? { examples } : {}),
      },
    },
  };
}

function buildDocument({ reference, operations, schemas }) {
  if ('Error' in schemas) throw new Error('a response type is named Error, which is the name of the error body');
  const paths = {};
  for (const { route, operation } of operations) paths[route.replace(/:(\w+)/g, '{$1}')] = { get: operation };
  return {
    openapi: '3.1.0',
    info: reference.API_INFO,
    servers: [{ url: '/', description: 'This Log Hub server' }],
    security: [{ personalAccessToken: [] }],
    tags: Object.entries(reference.API_TAGS).map(([name, description]) => ({ name, description })),
    paths,
    components: {
      securitySchemes: {
        personalAccessToken: { type: 'http', scheme: 'bearer', description: reference.API_AUTHENTICATION },
      },
      responses: {
        ...Object.fromEntries(Object.entries(reference.API_REFUSALS)
          .map(([status, r]) => [status, errorResponse({ status: Number(status), ...r })])),
        default: errorResponse({ description: reference.API_OTHER_ERRORS }),
      },
      schemas: {
        Error: reference.API_ERROR_SCHEMA,
        ...Object.fromEntries(Object.entries(schemas).sort(([a], [b]) => (a < b ? -1 : 1))),
      },
    },
  };
}

function generate() {
  const ts = loadTypeScript();
  const { program, controllers } = createServerProgram(ts);
  const checker = program.getTypeChecker();
  const evaluate = createEvaluator(ts, checker);
  const undocumentedFields = [];
  const builder = createSchemaBuilder(ts, checker, { onUndocumented: (f) => undocumentedFields.push(f) });
  const reference = loadReference(ts, evaluate, program);
  const operations = readOperations({ ts, checker, evaluate, builder, reference, controllers });
  if (operations.length === 0) throw new Error('no route has @PatReadable');
  const document = buildDocument({ reference, operations, schemas: builder.schemas });
  return { document, operations, undocumentedFields };
}

/** One line per route and per type with a missing text, each with the place to fix. */
function missingTexts({ operations, undocumentedFields }) {
  const lines = [];
  for (const { route, method, missing } of operations) {
    const what = [
      missing.description && 'description',
      missing.example && 'example',
      ...missing.parameters.map((name) => `parameter ${name}`),
    ].filter(Boolean);
    if (what.length > 0) lines.push(`${relative(position(method))}: GET ${route}: ${what.join(', ')}`);
  }
  const byOwner = new Map();
  for (const { owner, field, declaration } of undocumentedFields) {
    const entry = byOwner.get(owner) ?? { at: relative(position(declaration)), fields: [] };
    entry.fields.push(field);
    byOwner.set(owner, entry);
  }
  for (const [owner, { at, fields }] of byOwner) lines.push(`${at}: ${owner}: ${fields.join(', ')}`);
  return lines;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const result = generate();

  const missing = missingTexts(result);
  if (missing.length > 0) {
    throw new Error('the API reference is incomplete. Write a JSDoc comment for each response field, route or '
      + `parameter below, and give each route an \`example\` in @PatReadable:\n${missing.map((line) => `  ${line}`).join('\n')}`);
  }

  if (!opts.check) {
    const json = `${JSON.stringify(result.document, null, 1)}\n`;
    const unchanged = fs.existsSync(opts.out) && fs.readFileSync(opts.out, 'utf8') === json;
    if (!unchanged) {
      fs.mkdirSync(path.dirname(opts.out), { recursive: true });
      fs.writeFileSync(opts.out, json, 'utf8');
    }
  }
  process.stderr.write(`generate-openapi: ${result.operations.length} routes, ${opts.check ? 'nothing written' : relative(opts.out)}\n`);
  return 0;
}

try {
  process.exit(main());
} catch (err) {
  process.stderr.write(`generate-openapi error: ${err.message}\n`);
  process.exit(1);
}
