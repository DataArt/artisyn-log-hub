import { SetMetadata } from '@nestjs/common';

export const PAT_READABLE_KEY = 'patReadable';

/** The groups of the API reference. */
export type PatReadableTag =
  | 'Account'
  | 'Analytics'
  | 'Budgets'
  | 'Export'
  | 'OpenTelemetry'
  | 'Reference data'
  | 'Reports'
  | 'Repositories'
  | 'Secret audit'
  | 'Sessions'
  | 'Teams'
  | 'Tool monitoring';

/** What the API reference says about a query parameter and the handler's signature cannot. */
export interface PatReadableQueryParameter {
  /** When omitted: the parameter's JSDoc, else its shared text in `API_PARAMETERS`. */
  description?: string;
  /** JSON Schema of the value. Needed for a handler that takes the whole query object. */
  schema?: object;
  /** The handler answers 400 without the parameter. */
  required?: boolean;
}

/**
 * What the API reference says about a route and the TypeScript types cannot. The generator
 * (`scripts/openapi/`) reads it from the source, so every value must be a constant.
 */
export interface PatReadableOptions {
  /** One line: what the route returns. */
  summary: string;
  tag: PatReadableTag;
  /** Unique in the API; the handler's name when omitted. */
  operationId?: string;
  /**
   * Query parameters by name: all of them for a handler that takes the whole query object,
   * otherwise corrections to the declared ones.
   */
  query?: Record<string, PatReadableQueryParameter>;
  /** The body of a handler that writes the response itself. */
  response?: { description: string; contentType: string; schema?: object };
  /** A response with invented data. */
  example?: unknown;
}

/**
 * Lets a personal access token read this GET route; every handler without it refuses one
 * (`PatAccessGuard`). The route also becomes part of the documented public API, so it must not
 * change anything, return a credential, or be changed incompatibly later.
 */
export const PatReadable = (options: PatReadableOptions) =>
  SetMetadata(PAT_READABLE_KEY, options);
