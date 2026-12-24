import { safeLogText } from '../common/anonymous-error-log';

const MAX_TARGET_LENGTH = 300;

const SECRETS: readonly [RegExp, string][] = [
  // M2M token, also a damaged one.
  [/lhm_[a-z0-9_-]*/gi, '[token]'],
  // API key and VS Code token.
  [/[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}/gi, '[key]'],
  // Password link.
  [/([?&#]token=)[^\s&#]+/gi, '$1[token]'],
  // Credentials inside a repository address.
  [/(:\/\/)[^\s/@]+@/g, '$1'],
];

/** The text of `m2m_log.target`: without secrets, on one line, of bounded length. */
export function m2mTargetText(text: string): string {
  const clean = SECRETS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
  return safeLogText(clean, MAX_TARGET_LENGTH);
}

/** What the segments of the real M2M routes look like: a word, a numeric id or the version. */
const ROUTE_SEGMENT = /^(?:[a-z][a-z-]{0,29}|m2m|v1|\d{1,15})$/;

/**
 * The method and path of a call, for a failure without a better target. The path is the caller's
 * text and may hold anything, a secret included: the query is dropped and a segment that no M2M
 * route could have becomes `*`.
 */
export function m2mRequestText(method: string, originalUrl: string): string {
  const path = originalUrl
    .split(/[?#]/, 1)[0]
    .split('/')
    .map((segment) =>
      segment === '' || ROUTE_SEGMENT.test(segment) ? segment : '*',
    )
    .join('/');
  return safeLogText(`${method} ${path}`, MAX_TARGET_LENGTH);
}
