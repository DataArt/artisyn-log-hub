/**
 * Safe context of a found value (algorithm doc `docs/knowledgebase/algorithms/secret-detection.md`
 * rule 5): what the value is assigned to (a sanitised key), in which kind of text (JSON, URL query,
 * CLI flag, header, env / YAML assignment) and what it looks like (length and character class).
 *
 * Never a value or a free-text snippet: the key is re-checked against a strict identifier shape,
 * the container and the charset are closed lists, the shape is two numbers' worth of facts.
 */
import type {
  SecretCharset,
  SecretContainer,
  SecretValueContext,
} from './secret-types';

/** Chars before the value in which the assignment is looked for. */
export const CONTEXT_WINDOW = 120;

/** A key the context may keep: an identifier of at most 64 chars. */
const KEY = String.raw`[A-Za-z_][\w.-]{0,63}`;
const SAFE_KEY = /^[A-Za-z_][\w.-]{0,63}$/;

/** An optional auth scheme between a key and its value. */
const SCHEME = String.raw`(?:(?:Bearer|Basic|Token)\s+)?`;

/** Anchored patterns, tried in order; group 1 is the key. */
const PATTERNS: readonly { container: SecretContainer; re: RegExp }[] = [
  {
    container: 'json',
    re: new RegExp(String.raw`\\?"(${KEY})\\?"\s*:\s*\\?"?${SCHEME}$`),
  },
  { container: 'url-query', re: new RegExp(String.raw`[?&](${KEY})=$`) },
  {
    container: 'cli-flag',
    re: new RegExp(String.raw`--(${KEY})[ =](?:\\?["'])?${SCHEME}$`),
  },
  {
    container: 'header',
    re: /(Authorization|X-[\w-]{1,62}):\s*(?:(?:Bearer|Basic|Token)\s+)?$/i,
  },
];

/** env (`=`) or YAML (`:`) assignment; group 1 the key, group 2 the separator. */
const ASSIGNMENT = new RegExp(
  // The key must not continue a host or e-mail (`user@host.com:value` is a credential pair, not
  // a YAML key), and a YAML `:` is followed by a space or a quote.
  String.raw`(?<![\w.@-])(${KEY})\s*(=|:(?=[\s'"\\]))\s*(?:\\?["'])?${SCHEME}$`,
);

/**
 * The identifier that ends right before `= / : / spaces / quote` in front of `start` (detectors 2
 * and 8 keep a hit only when it is secret-like). Shared with {@link valueContext}.
 */
const NAME_BEFORE =
  /([A-Za-z_][A-Za-z0-9_]*)(?:\s*=\s*|:[ \t]+|[ \t]+)(?:\\?["'])?$/;

export function assignedNameBefore(text: string, start: number): string | null {
  const before = text.slice(Math.max(0, start - 200), start);
  return NAME_BEFORE.exec(before)?.[1] ?? null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A name that says "identifier", not "secret": `id`, `commit`, `sha`, `hash`, `rev`, `etag`,
 * `digest`, `checksum`, `uuid`, `guid`, or a camel / snake suffix (`accountId`, `user_id`,
 * `fileHash`, `commitSha`).
 */
export function isIdLikeName(name: string): boolean {
  return (
    /^(?:id|uuid|guid|hash|sha\d*|etag|digest|checksum|commit|rev|revision)$/i.test(
      name,
    ) ||
    /(?:Id|_id|Ids|_ids|Uuid|Hash|_hash|Sha|_sha|Commit|_commit)$/.test(name)
  );
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * `text` with every absolute path under the session's `cwd` (the repository root) made relative
 * to it: `D:\w\app\docs\a.md`, `D:/w/app/docs/a.md`, `/d/w/app/docs/a.md` and
 * `/cygdrive/d/w/app/docs/a.md` all become `docs/a.md`; `cwd` itself becomes `.`. Windows paths
 * compare case-insensitively. Other paths are left as they are.
 */
export function relativeToCwd(text: string, cwd: string | undefined): string {
  if (!cwd) return text;
  const root = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  if (root.length < 2) return text;
  const drive = /^([A-Za-z]):\/(.*)$/.exec(root);
  const variants = drive
    ? [
        root,
        root.replace(/\//g, '\\'),
        `/${drive[1].toLowerCase()}/${drive[2]}`,
        `/cygdrive/${drive[1].toLowerCase()}/${drive[2]}`,
      ]
    : [root];
  const alts = variants.map(escapeRegExp).join('|');
  const stop = String.raw`\s"'` + '`' + ';&|)';
  const re = new RegExp(
    String.raw`(?<![\w./\\-])(?:${alts})(?:[\\/]+([^${stop}]*)|(?=[${stop}]|$))`,
    drive ? 'gi' : 'g',
  );
  // The rest of the path becomes repo-relative with `/` separators.
  return text.replace(re, (_m: string, rest: string | undefined) =>
    rest === undefined ? '.' : rest.replace(/\\/g, '/'),
  );
}

/** Character class of a value, from the narrowest to the widest. */
export function charsetOf(value: string): SecretCharset {
  if (UUID.test(value)) return 'uuid';
  if (/^[0-9a-f]+$/i.test(value)) return 'hex';
  if (/^[a-z0-9]+$/.test(value)) return 'alnum-lower';
  if (/^[A-Za-z0-9]+$/.test(value)) return 'alnum';
  if (/^[A-Za-z0-9_-]+$/.test(value)) return 'base64url';
  if (/^[A-Za-z0-9+/]+=*$/.test(value)) return 'base64';
  return 'mixed';
}

/**
 * Context of the value at `[start, end)` of `text`: the key and container of the nearest
 * assignment that ends right before it (JSON key, URL query parameter, CLI flag, HTTP header,
 * env / YAML assignment, in that order), else container `text`; and the value's shape.
 */
export function valueContext(
  text: string,
  start: number,
  end: number,
): SecretValueContext {
  const value = text.slice(start, end);
  const shape = { len: value.length, charset: charsetOf(value) };
  const before = text.slice(Math.max(0, start - CONTEXT_WINDOW), start);
  for (const p of PATTERNS) {
    const key = p.re.exec(before)?.[1];
    if (key !== undefined && SAFE_KEY.test(key)) {
      return { key, container: p.container, shape };
    }
  }
  const m = ASSIGNMENT.exec(before);
  if (m && SAFE_KEY.test(m[1])) {
    return { key: m[1], container: m[2] === '=' ? 'env' : 'yaml', shape };
  }
  return { container: 'text', shape };
}
