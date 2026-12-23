// PoC: build an OpenAPI 3.1 document from the existing Nest controllers with the TypeScript
// compiler API only (no Nest runtime, no new dependency). See README.md.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '../../../server');
const ts = createRequire(path.join(serverDir, 'package.json'))('typescript');
const started = Date.now();

const ALLOW = [/^\/api\/v1\/(repositories|teams|sessions|otel\/live|ai-tool-versions)(\/|$)/,
  /^\/api\/v1\/(model-pricing|auth\/me|budget-notices|invitations)$/];
const DENY = [/\/bootstrap-import\//, /\/import\/:jobId\/status$/, /\/logs(\/delta)?$/];

const cfg = ts.getParsedCommandLineOfConfigFile(path.join(serverDir, 'tsconfig.json'), { noEmit: true },
  { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(String(d.messageText)); } });
const files = cfg.fileNames.filter((f) => /\/src\/.*\.controller\.ts$/.test(f));
const program = ts.createProgram(files, cfg.options);
const checker = program.getTypeChecker();

const schemas = {}, names = new Map(), taken = new Set(), problems = [];
const missing = {};
const stat = { fields: 0, documented: 0, anonymousObjects: 0 };
const doc = (sym) => ts.displayPartsToString(sym.getDocumentationComment(checker)).replace(/\s+/g, ' ').trim();
const inProject = (sym) => sym.declarations?.some((d) => !/node_modules/.test(d.getSourceFile().fileName));

function objectSchema(type, where, node) {
  const out = { type: 'object', properties: {}, required: [] };
  for (const p of checker.getPropertiesOfType(type)) {
    const pt = checker.getTypeOfSymbolAtLocation(p, node);
    if (pt.getCallSignatures().length) { problems.push(`${where}.${p.name}: function`); continue; }
    const optional = !!(p.flags & ts.SymbolFlags.Optional) || (pt.isUnion() && pt.types.some((t) => t.flags & ts.TypeFlags.Undefined));
    const s = toSchema(pt, `${where}.${p.name}`, node), d = doc(p);
    stat.fields++; if (d) stat.documented++; else { const f = p.declarations?.[0] ? path.relative(serverDir, p.declarations[0].getSourceFile().fileName).replaceAll('\\', '/') : '(computed)'; missing[f] = (missing[f] ?? 0) + 1; }
    out.properties[p.name] = d ? (s.$ref ? { allOf: [s], description: d } : { ...s, description: d }) : s;
    if (!optional) out.required.push(p.name);
  }
  const idx = checker.getIndexInfoOfType(type, ts.IndexKind.String);
  if (idx) out.additionalProperties = toSchema(idx.type, `${where}[key]`, node);
  return out;
}

function toSchema(type, where, node) {
  const F = ts.TypeFlags;
  if (type.flags & (F.Any | F.Unknown)) { problems.push(`${where}: ${checker.typeToString(type)}`); return {}; }
  if (type.isUnion()) {
    const parts = type.types.filter((t) => !(t.flags & F.Undefined));
    const nullable = parts.some((t) => t.flags & F.Null), rest = parts.filter((t) => !(t.flags & F.Null));
    if (rest.length && rest.every((t) => t.flags & F.BooleanLiteral)) return { type: nullable ? ['boolean', 'null'] : 'boolean' };
    if (rest.length && rest.every((t) => t.isStringLiteral() || t.isNumberLiteral()))
      return { enum: [...rest.map((t) => t.value), ...(nullable ? [null] : [])] };
    const any = rest.map((t) => toSchema(t, where, node));
    if (any.length === 1 && !nullable) return any[0];
    if (any.length === 1 && typeof any[0].type === 'string' && !any[0].properties) return { ...any[0], type: [any[0].type, 'null'] };
    return { anyOf: [...any, ...(nullable ? [{ type: 'null' }] : [])] };
  }
  if (type.isStringLiteral() || type.isNumberLiteral()) return { const: type.value };
  if (type.flags & F.BooleanLiteral) return { const: checker.typeToString(type) === 'true' };
  if (type.flags & F.Null) return { type: 'null' };
  if (type.flags & F.StringLike) return { type: 'string' };
  if (type.flags & F.NumberLike) return { type: 'number' };
  if (type.flags & F.BigIntLike) { problems.push(`${where}: bigint`); return { type: 'integer' }; }
  if (type.flags & F.BooleanLike) return { type: 'boolean' };
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    const a = checker.getTypeArguments(type);
    return { type: 'array', items: a.length === 1 ? toSchema(a[0], `${where}[]`, node) : { anyOf: a.map((t) => toSchema(t, `${where}[]`, node)) } };
  }
  const sym = type.aliasSymbol ?? type.getSymbol();
  if (sym?.name === 'Date') return { type: 'string', format: 'date-time' };
  if (type.flags & F.TypeParameter) { problems.push(`${where}: type parameter`); return {}; }
  if (sym && !sym.name.startsWith('__') && inProject(sym)) {
    if (!names.has(type)) {
      let n = sym.name, i = 2;
      while (taken.has(n)) n = `${sym.name}_${i++}`;
      taken.add(n); names.set(type, n); schemas[n] = {};
      const d = doc(sym);
      schemas[n] = { ...objectSchema(type, n, node), ...(d ? { description: d } : {}) };
    }
    return { $ref: `#/components/schemas/${names.get(type)}` };
  }
  stat.anonymousObjects++;
  return objectSchema(type, where, node);
}

const decs = (n) => (ts.canHaveDecorators(n) ? ts.getDecorators(n) ?? [] : []).map((d) => d.expression)
  .filter(ts.isCallExpression).map((c) => ({ name: c.expression.getText(), args: c.arguments }));
const str = (e) => (e && ts.isStringLiteralLike(e) ? e.text : e ? null : '');
const paths = {}, ops = [];

for (const sf of program.getSourceFiles().filter((f) => files.includes(f.fileName))) {
  sf.forEachChild((cls) => {
    if (!ts.isClassDeclaration(cls)) return;
    const ctl = decs(cls).find((d) => d.name === 'Controller');
    if (!ctl) return;
    for (const m of cls.members.filter(ts.isMethodDeclaration)) {
      const get = decs(m).find((d) => d.name === 'Get');
      if (!get) continue;
      const a = str(ctl.args[0]), b = str(get.args[0]);
      if (a === null || b === null) { problems.push(`${cls.name.text}.${m.name.getText()}: non-literal path`); continue; }
      const route = '/' + [a, b].filter(Boolean).join('/');
      if (!ALLOW.some((r) => r.test(route)) || DENY.some((r) => r.test(route))) continue;
      const sym = checker.getSymbolAtLocation(m.name);
      const op = { operationId: m.name.getText(), description: doc(sym), parameters: [], responses: {} };
      let rawQuery = false, res = false;
      for (const p of m.parameters) for (const d of decs(p)) {
        if (d.name === 'Res') res = true;
        if (d.name !== 'Param' && d.name !== 'Query') continue;
        const n = str(d.args[0]);
        if (!n) { rawQuery = true; continue; }
        const pd = doc(checker.getSymbolAtLocation(p.name));
        op.parameters.push({ name: n, in: d.name === 'Param' ? 'path' : 'query', required: d.name === 'Param',
          schema: toSchema(checker.getNonNullableType(checker.getTypeAtLocation(p)), `${route}?${n}`, p), ...(pd ? { description: pd } : {}) });
      }
      const ret = checker.getAwaitedType(checker.getReturnTypeOfSignature(checker.getSignatureFromDeclaration(m)));
      const isVoid = !!(ret.flags & ts.TypeFlags.Void);
      op.responses[200] = isVoid ? { description: 'stream' } : { description: '', content: { 'application/json': { schema: toSchema(ret, route, m) } } };
      ops.push({ route, op, rawQuery, isVoid, res });
      paths[route.replace(/:(\w+)/g, '{$1}')] = { get: op };
    }
  });
}

const json = JSON.stringify({ openapi: '3.1.0', info: { title: 'Log Hub API', version: '1' }, paths, components: { schemas } }, null, 1);
fs.mkdirSync(path.join(here, 'out'), { recursive: true });
fs.writeFileSync(path.join(here, 'out/openapi.json'), json);
const params = ops.flatMap((o) => o.op.parameters);
console.log({ ms: Date.now() - started, operations: ops.length, withDescription: ops.filter((o) => o.op.description).length,
  duplicateIds: ops.length - new Set(ops.map((o) => o.op.operationId)).size,
  params: params.length, paramNames: new Set(params.map((p) => p.name)).size, paramsDocumented: params.filter((p) => p.description).length,
  rawQueryOps: ops.filter((o) => o.rawQuery).map((o) => o.route), voidOps: ops.filter((o) => o.isVoid).map((o) => o.route),
  schemas: Object.keys(schemas).length, renamed: [...taken].filter((n) => /_\d+$/.test(n)), ...stat, bytes: json.length, problems });
console.log('undocumented fields by file', Object.entries(missing).sort((a, b) => b[1] - a[1]));
