'use strict';

// Turns TypeScript types into JSON Schema (the dialect of OpenAPI 3.1). Named project types become
// entries of components.schemas; everything else is written inline. A type that cannot be expressed
// is an error, except `unknown`, which is an unrestricted value.

const MAX_DEPTH = 40;

/** JSDoc text as Markdown: lines of one paragraph joined, blank lines and list items kept. */
function cleanDoc(text) {
  return text
    .replace(/\{@link(?:code|plain)?\s+([^}|\s]+)(?:[|\s]+([^}]+))?\}/g, (_, target, label) => label || target)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim().replace(/\s*\n\s*(?!(?:[-*]|\d+\.) )/g, ' ').replace(/\s*\n\s*/g, '\n'))
    .filter(Boolean)
    .join('\n\n');
}

/** `schema` that also allows null. */
function orNull(schema) {
  if (typeof schema.type === 'string') {
    return { ...schema, type: [schema.type, 'null'], ...(schema.enum ? { enum: [...schema.enum, null] } : {}) };
  }
  if (schema.anyOf) return { ...schema, anyOf: [...schema.anyOf, { type: 'null' }] };
  return { anyOf: [schema, { type: 'null' }] };
}

/**
 * `onUndocumented({ owner, field, declaration })` is called once for every field without JSDoc;
 * `owner` is the schema's name, or the path to an inline object. The keys of a `Record<'a' | 'b', …>`
 * cannot have JSDoc, so the field that holds the record has to explain them.
 */
function createSchemaBuilder(ts, checker, { onUndocumented }) {
  const F = ts.TypeFlags;
  const schemas = {};
  const names = new Map();

  function docOf(symbol) {
    return cleanDoc(ts.displayPartsToString(symbol.getDocumentationComment(checker)));
  }

  function isProjectSymbol(symbol) {
    return (symbol.declarations ?? []).some((d) => !/[\\/]node_modules[\\/]/.test(d.getSourceFile().fileName));
  }

  /**
   * The type of a field. A variable that a callback assigns is narrowed to its initial `null` where it
   * is returned (`{ total }`); its declared type is the right one.
   */
  function typeOfField(symbol, node) {
    const type = checker.getTypeOfSymbolAtLocation(symbol, node);
    const [declaration] = symbol.declarations ?? [];
    if (!(type.flags & F.Null) || !declaration || !ts.isShorthandPropertyAssignment(declaration)) return type;
    return checker.getTypeOfSymbol(checker.getShorthandAssignmentValueSymbol(declaration));
  }

  function fieldsSchema(type, owner, node, depth) {
    const properties = {};
    const required = [];
    for (const symbol of checker.getPropertiesOfType(type)) {
      const fieldType = typeOfField(symbol, node);
      const field = `${owner}.${symbol.name}`;
      if (fieldType.getCallSignatures().length > 0) throw new Error(`${field}: a function cannot be in a response`);
      const description = docOf(symbol);
      const declaration = symbol.declarations?.[0];
      if (!description && declaration) onUndocumented({ owner, field: symbol.name, declaration });
      properties[symbol.name] = {
        ...toSchema(fieldType, field, node, depth + 1),
        ...(description ? { description } : {}),
      };
      const optional = symbol.flags & ts.SymbolFlags.Optional
        || (fieldType.isUnion() && fieldType.types.some((t) => t.flags & F.Undefined));
      if (!optional) required.push(symbol.name);
    }
    const index = checker.getIndexInfoOfType(type, ts.IndexKind.String);
    return {
      type: 'object',
      ...(Object.keys(properties).length > 0 ? { properties } : {}),
      ...(required.length > 0 ? { required } : {}),
      ...(index ? { additionalProperties: toSchema(index.type, `${owner}[key]`, node, depth + 1) } : {}),
    };
  }

  function unionSchema(type, where, node, depth) {
    const parts = type.types.filter((t) => !(t.flags & (F.Undefined | F.Null)));
    const nullable = type.types.some((t) => t.flags & F.Null);
    const strings = parts.filter((t) => t.isStringLiteral());
    const numbers = parts.filter((t) => t.isNumberLiteral());
    const booleans = parts.filter((t) => t.flags & F.BooleanLiteral);
    const rest = parts.filter((t) => ![strings, numbers, booleans].some((group) => group.includes(t)));
    const options = rest.map((t) => toSchema(t, where, node, depth + 1));
    if (strings.length > 0) options.push({ type: 'string', enum: strings.map((t) => t.value) });
    if (numbers.length > 0) options.push({ type: 'number', enum: numbers.map((t) => t.value) });
    if (booleans.length > 0) {
      options.push(booleans.length === 2 ? { type: 'boolean' } : toSchema(booleans[0], where, node, depth + 1));
    }
    const distinct = [...new Map(options.map((s) => [JSON.stringify(s), s])).values()];
    if (distinct.length === 0) return { type: 'null' };
    const schema = distinct.length === 1 ? distinct[0] : { anyOf: distinct };
    return nullable ? orNull(schema) : schema;
  }

  function namedSchema(type, symbol, node) {
    if (!names.has(type)) {
      let name = symbol.name;
      for (let i = 2; name in schemas; i++) name = `${symbol.name}_${i}`;
      names.set(type, name);
      schemas[name] = {};
      const description = docOf(symbol);
      schemas[name] = { ...fieldsSchema(type, name, node, 0), ...(description ? { description } : {}) };
    }
    return { $ref: `#/components/schemas/${names.get(type)}` };
  }

  function toSchema(type, where, node, depth = 0) {
    if (depth > MAX_DEPTH) throw new Error(`${where}: the type refers to itself without a named object type`);
    if (type.flags & F.Any) throw new Error(`${where}: the type is any`);
    if (type.flags & F.Unknown) return {};
    if (type.isUnion()) return unionSchema(type, where, node, depth);
    if (type.isStringLiteral()) return { type: 'string', enum: [type.value] };
    if (type.isNumberLiteral()) return { type: 'number', enum: [type.value] };
    if (type.flags & F.BooleanLiteral) return { type: 'boolean', enum: [checker.typeToString(type) === 'true'] };
    if (type.flags & F.Null) return { type: 'null' };
    if (type.flags & F.StringLike) return { type: 'string' };
    if (type.flags & F.NumberLike) return { type: 'number' };
    if (type.flags & F.BooleanLike) return { type: 'boolean' };
    if (!(type.flags & (F.Object | F.Intersection))) {
      throw new Error(`${where}: ${checker.typeToString(type)} cannot be described`);
    }
    if (type.isIntersection()) {
      const primitive = type.types.find((t) => t.flags & (F.StringLike | F.NumberLike | F.BooleanLike));
      if (primitive) return toSchema(primitive, where, node, depth + 1);
    }
    if (checker.isTupleType(type)) {
      const items = checker.getTypeArguments(type).map((t) => toSchema(t, `${where}[]`, node, depth + 1));
      return { type: 'array', prefixItems: items, minItems: items.length, maxItems: items.length };
    }
    if (checker.isArrayType(type)) {
      return { type: 'array', items: toSchema(checker.getTypeArguments(type)[0], `${where}[]`, node, depth + 1) };
    }
    const symbol = type.aliasSymbol ?? type.getSymbol();
    if (symbol?.name === 'Date' && !isProjectSymbol(symbol)) return { type: 'string', format: 'date-time' };
    if (symbol && !symbol.name.startsWith('__') && isProjectSymbol(symbol)) return namedSchema(type, symbol, node);
    return fieldsSchema(type, where, node, depth);
  }

  return { toSchema, docOf, schemas };
}

module.exports = { createSchemaBuilder, cleanDoc };
