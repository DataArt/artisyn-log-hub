import type {
  OpenApiDocument,
  OpenApiOperation,
  OpenApiSchema,
} from '../../../models/openapi';

const SCHEMA_REF = '#/components/schemas/';

/** One row of the field tree. */
export interface SchemaField {
  name: string;
  schema: OpenApiSchema;
  required: boolean;
}

export interface ApiRoute {
  method: string;
  path: string;
  operation: OpenApiOperation;
}

/** Follows `$ref`; a description next to the reference wins over that of the target. */
export function resolveSchema(
  schema: OpenApiSchema,
  doc: OpenApiDocument,
): OpenApiSchema {
  if (schema.$ref === undefined) return schema;
  const { $ref, ...own } = schema;
  const target = $ref.startsWith(SCHEMA_REF)
    ? doc.components.schemas[$ref.slice(SCHEMA_REF.length)]
    : undefined;
  return target ? { ...resolveSchema(target, doc), ...own } : own;
}

/** Type of a value as text, e.g. `string | null`, `object[]`, `map of number`. */
export function typeLabel(schema: OpenApiSchema, doc: OpenApiDocument): string {
  const s = resolveSchema(schema, doc);
  if (s.anyOf) {
    return [...new Set(s.anyOf.map((v) => typeLabel(v, doc)))].join(' | ');
  }
  const types = s.type === undefined ? ['any'] : [s.type].flat();
  return types
    .map((type) => {
      if (type === 'array' && s.items) {
        const item = typeLabel(s.items, doc);
        return item.includes(' ') ? `(${item})[]` : `${item}[]`;
      }
      if (
        type === 'object' &&
        !s.properties &&
        typeof s.additionalProperties === 'object'
      ) {
        return `map of ${typeLabel(s.additionalProperties, doc)}`;
      }
      return type;
    })
    .join(' | ');
}

/**
 * The fields inside a value: of the object itself, of the items of an array, or of the values of
 * a map (as `<key>`). A union of several objects gives one entry per object. Only one level, so a
 * type that contains itself is safe.
 */
export function fieldsOf(
  schema: OpenApiSchema,
  doc: OpenApiDocument,
): SchemaField[] {
  const s = resolveSchema(schema, doc);
  if (s.anyOf) {
    const objects = s.anyOf.filter((v) => fieldsOf(v, doc).length > 0);
    if (objects.length === 1) return fieldsOf(objects[0], doc);
    return objects.map((variant, i) => ({
      name: `variant ${i + 1}`,
      schema: variant,
      required: true,
    }));
  }
  if (s.items) return fieldsOf(s.items, doc);
  const fields = Object.entries(s.properties ?? {}).map(([name, value]) => ({
    name,
    schema: value,
    required: s.required?.includes(name) ?? false,
  }));
  if (
    typeof s.additionalProperties === 'object' &&
    fieldsOf(s.additionalProperties, doc).length > 0
  ) {
    fields.push({
      name: '<key>',
      schema: s.additionalProperties,
      required: true,
    });
  }
  return fields;
}

/** What a value is limited to, as short texts: allowed values, default, bounds, format. */
export function constraintsOf(
  schema: OpenApiSchema,
  doc: OpenApiDocument,
): string[] {
  const s = resolveSchema(schema, doc);
  const texts: string[] = [];
  if (s.enum) {
    texts.push(`One of: ${s.enum.map((v) => JSON.stringify(v)).join(', ')}`);
  }
  if (s.default !== undefined) {
    texts.push(`Default: ${JSON.stringify(s.default)}`);
  }
  if (s.minimum !== undefined) texts.push(`Minimum: ${s.minimum}`);
  if (s.maximum !== undefined) texts.push(`Maximum: ${s.maximum}`);
  if (s.maxLength !== undefined) texts.push(`Maximum length: ${s.maxLength}`);
  if (s.format !== undefined) texts.push(`Format: ${s.format}`);
  const inner = [...(s.anyOf ?? []), ...(s.items ? [s.items] : [])];
  return [
    ...new Set([...texts, ...inner.flatMap((v) => constraintsOf(v, doc))]),
  ];
}

export function routesOf(doc: OpenApiDocument): ApiRoute[] {
  return Object.entries(doc.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({
      method: method.toUpperCase(),
      path,
      operation,
    })),
  );
}

/** Whether every word of the search is in the route's path, texts, group or parameter names. */
export function matchesSearch(route: ApiRoute, search: string): boolean {
  const { operation } = route;
  const text = [
    route.method,
    route.path,
    operation.operationId,
    operation.summary,
    operation.description,
    ...operation.tags,
    ...(operation.parameters ?? []).map((p) => p.name),
  ]
    .join(' ')
    .toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/**
 * A `curl` command for the route. Values to fill in are written as `<name>`, because curl reads
 * the braces of the OpenAPI path as a pattern of its own.
 */
export function curlCommand(route: ApiRoute, origin: string): string {
  const { parameters = [], responses } = route.operation;
  const query = parameters
    .filter((p) => p.in === 'query' && p.required)
    .map((p) => `${p.name}=<${p.name}>`)
    .join('&');
  const url = `${origin}${route.path.replace(/\{([^}]+)\}/g, '<$1>')}`;
  const isJson = 'application/json' in (responses['200']?.content ?? {});
  return [
    isJson ? 'curl' : 'curl -OJ',
    '-H "Authorization: Bearer $LOG_HUB_TOKEN"',
    `"${url}${query && `?${query}`}"`,
  ].join(' ');
}
