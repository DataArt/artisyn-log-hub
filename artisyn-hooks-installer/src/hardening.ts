import * as path from 'path';

// Installer side of the hook 3.5.0 hardening (FR-19/FR-20 of
// docs/tasks/todo/2026-12-04-public-deploy-hardening). The rules are the hook's own
// (`hook/.claude/telemetry_tool/hook-guards.js`), copied because the installer cannot require hook
// modules; keep the two in step.

/** Whether `host` (a `URL.hostname`) is a loopback name or address. */
export function isLoopbackHost(host: string): boolean {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1') return true;
  return /^127(?:\.\d{1,3}){3}$/.test(h);
}

export type ServerUrlKind = 'empty' | 'invalid' | 'https' | 'loopback-http' | 'insecure-http';

/** `insecure-http` is plain `http://` to a non-loopback host. */
export function classifyServerUrl(url: unknown): ServerUrlKind {
  const s = typeof url === 'string' ? url.trim() : '';
  if (!s) return 'empty';
  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch {
    return 'invalid';
  }
  if (parsed.protocol === 'https:') return 'https';
  if (parsed.protocol !== 'http:') return 'invalid';
  return isLoopbackHost(parsed.hostname) ? 'loopback-http' : 'insecure-http';
}

/**
 * A configured `telemetryDir` checked against the project root: a UNC path or one that resolves
 * outside the root is rejected (`ok: false`); blank means "the default" (`dir: null`).
 */
export function checkTelemetryDir(value: unknown, root: string): { ok: true; dir: string | null } | { ok: false; reason: string } {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return { ok: true, dir: null };
  if (/^[\\/]{2}/.test(v)) return { ok: false, reason: 'UNC and network paths are not allowed' };
  const dir = path.isAbsolute(v) ? path.resolve(v) : path.resolve(root, v);
  const rel = path.relative(path.resolve(root), dir);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return { ok: false, reason: `it resolves outside the project root ${root}` };
  }
  return { ok: true, dir };
}

/** Longest server reply the installer prints. */
const MAX_PRINTED_REPLY = 2000;

/**
 * Text received from a server, made safe to print to a terminal: every C0/C1 control character
 * (including ESC, so no ANSI escape sequence survives) except tab and newline becomes `\xNN`/
 * `\uNNNN`, and the text is capped at `MAX_PRINTED_REPLY` characters.
 */
export function escapeControlChars(text: string): string {
  const capped = text.length > MAX_PRINTED_REPLY ? `${text.slice(0, MAX_PRINTED_REPLY)}…` : text;
  // eslint-disable-next-line no-control-regex
  return capped.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return code <= 0xff ? `\\x${code.toString(16).padStart(2, '0')}` : `\\u${code.toString(16).padStart(4, '0')}`;
  });
}
