import {
  ConflictException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import type { ErrorAnswer } from '../common/error-answer-hook';

/**
 * A 409 of the M2M API. `existing` is the object that is already there, with its id and current
 * attributes, never a key value.
 */
export function m2mConflict(
  code: string,
  message: string,
  existing?: object,
): ConflictException {
  return new ConflictException({
    error: code,
    message,
    ...(existing ? { existing } : {}),
  });
}

export function m2mNotFound(code: string, message: string): NotFoundException {
  return new NotFoundException({ error: code, message });
}

/**
 * Runs a service call that answers a plain 404 when its object is gone, and gives that answer the
 * stable code of `notFound`.
 */
export async function orNotFound<T>(
  notFound: NotFoundException,
  call: () => Promise<T>,
): Promise<T> {
  try {
    return await call();
  } catch (err) {
    throw err instanceof NotFoundException ? notFound : err;
  }
}

export function m2mNotConfigured(): NotFoundException {
  return m2mNotFound(
    'm2m_not_configured',
    'The M2M API is not configured on this server',
  );
}

/** The `error` codes of a 400. The settings services answer with other ones, made for the UI. */
const BAD_REQUEST_CODES: ReadonlySet<string | undefined> = new Set([
  'validation_failed',
  'repo_url_not_remote',
  'expiry_in_past',
]);

const STABLE_CODE = /^[a-z][a-z0-9_]*$/;

/**
 * The stable `error` of an M2M error answer. The thrower's own code wins; body parsers, the
 * validation pipe and the router have none, or only the HTTP reason phrase.
 */
export function m2mErrorCode(
  answer: ErrorAnswer,
  routeMatched: boolean,
): string {
  if (answer.status === 400 && !BAD_REQUEST_CODES.has(answer.error)) {
    return 'validation_failed';
  }
  if (answer.error !== undefined && STABLE_CODE.test(answer.error)) {
    return answer.error;
  }
  if (answer.status === 404 && !routeMatched) return 'route_not_found';
  const name: string | undefined = HttpStatus[answer.status];
  return name?.toLowerCase() ?? 'error';
}
