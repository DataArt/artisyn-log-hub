import { REMOTE_CAPABILITY } from './decisions.ts';
import type { Detection } from './detect.ts';

/** The hash query parameters of the embed contract (client `embed-mode.ts`). */
export const EMBED_PARAM = 'embed';
export const EMBED_VSCODE = 'vscode';
export const IDENTIFY_AS_PARAM = 'as';
/** `auth=bearer`: the frame asks its parent for the VS Code sign-in token (FR-12). */
export const AUTH_PARAM = 'auth';
export const AUTH_BEARER = 'bearer';

/** What a framing view can show for one detection and email. */
export type EmbedTarget =
  | { kind: 'no-email' }
  /** Nothing (or something that is not Log Hub) answers at the URL. */
  | { kind: 'not-found' }
  /**
   * A Log Hub in an auth mode other than `none`, not signed in. `canSignIn`: it has the
   * `vscode-remote-1` capability, so VS Code can sign in to it (FR-12); else only Open in browser.
   */
  | { kind: 'sign-in'; url: string; canSignIn: boolean }
  /** A Mode 1 Log Hub without the `vscode-embed-1` capability. */
  | { kind: 'too-old'; url: string }
  /** `bearer`: signed in with a VS Code token (FR-12), else the local identify hint. */
  | { kind: 'ready'; url: string; origin: string; email: string; bearer: boolean };

export function embedTarget(d: Detection | null, email: string | null): EmbedTarget {
  // Signed in with a token (a Log Hub on another machine): the FR-0 email is not needed.
  if (d !== null && d.probe.state === 'found' && d.signedInAs !== null) {
    return { kind: 'ready', url: d.url, origin: originOf(d.url), email: d.signedInAs, bearer: true };
  }
  if (email === null) return { kind: 'no-email' };
  if (d === null || d.probe.state !== 'found') return { kind: 'not-found' };
  if (!d.probe.supported) return { kind: 'sign-in', url: d.url, canSignIn: d.probe.capabilities.includes(REMOTE_CAPABILITY) };
  if (!d.probe.embed) return { kind: 'too-old', url: d.url };
  return { kind: 'ready', url: d.url, origin: originOf(d.url), email, bearer: false };
}

export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/** A web UI route path: `/x/y?q=…`, never `//host` or a scheme, no control characters. */
export function isRoutePath(path: string): boolean {
  return /^\/(?!\/)/.test(path) && path.length <= 2048 && !/[\u0000-\u001f\u007f\\]/.test(path);
}

function splitPath(path: string): { route: string; query: URLSearchParams } {
  const q = path.indexOf('?');
  return q < 0
    ? { route: path, query: new URLSearchParams() }
    : { route: path.slice(0, q), query: new URLSearchParams(path.slice(q + 1)) };
}

/**
 * `<url>/#<path>?embed=vscode&as=<email>` — the frame URL (FR-7 / FR-11); with a VS Code token
 * `…&auth=bearer` instead of `as` (FR-12: the token itself is never in the URL).
 */
export function embedUrl(url: string, path: string, email: string, bearer = false): string {
  const { route, query } = splitPath(path);
  query.delete(EMBED_PARAM);
  query.delete(IDENTIFY_AS_PARAM);
  query.delete(AUTH_PARAM);
  query.set(EMBED_PARAM, EMBED_VSCODE);
  if (bearer) query.set(AUTH_PARAM, AUTH_BEARER);
  else query.set(IDENTIFY_AS_PARAM, email);
  return `${url}/#${route}?${query.toString()}`;
}

/** `<url>/#<path>` without the embed parameters — what "Open in browser" opens. */
export function browserUrl(url: string, path: string): string {
  const { route, query } = splitPath(path);
  query.delete(EMBED_PARAM);
  query.delete(IDENTIFY_AS_PARAM);
  query.delete(AUTH_PARAM);
  const rest = query.toString();
  return `${url}/#${route}${rest === '' ? '' : `?${rest}`}`;
}

/** A frame → parent message of the embed contract, after its origin was checked. */
export type EmbedMessage = { type: 'open'; path: string } | { type: 'selection'; repoId: number | null };

/** Parses `{source: 'loghub', type: 'open' | 'selection', …}`; anything else is `null`. */
export function parseEmbedMessage(data: unknown): EmbedMessage | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const msg = Object.fromEntries(Object.entries(data));
  if (msg.source !== 'loghub') return null;
  if (msg.type === 'open') {
    return typeof msg.path === 'string' && isRoutePath(msg.path) ? { type: 'open', path: msg.path } : null;
  }
  if (msg.type === 'selection') {
    if (msg.repoId === null) return { type: 'selection', repoId: null };
    return typeof msg.repoId === 'number' && Number.isInteger(msg.repoId) && msg.repoId > 0
      ? { type: 'selection', repoId: msg.repoId }
      : null;
  }
  return null;
}
