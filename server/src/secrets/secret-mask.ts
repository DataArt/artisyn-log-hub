/**
 * Masks, fingerprints and the shared value filters of the secret audit
 * (`docs/knowledgebase/algorithms/secret-detection.md`, Rules › Filters and Mask).
 */
import { createHash, createHmac } from 'crypto';

/** Values shorter than this show the rule and length only, never their characters. */
export const MASK_MIN_LENGTH = 12;
/** Leading characters a mask may show. */
export const MASK_HEAD = 4;
/** Trailing characters a mask may show. */
export const MASK_TAIL = 2;
/** Hex characters of the fingerprint the API exposes as `secretId`. */
export const SECRET_ID_LENGTH = 16;

/** `<head>…<tail> (len N)`, or `<ruleId> (len N)` for a value under {@link MASK_MIN_LENGTH}. */
export function maskValue(value: string, ruleId: string): string {
  const length = value.length;
  if (length < MASK_MIN_LENGTH) return `${ruleId} (len ${length})`;
  const flat = value.replace(/\s/g, ' ');
  return `${flat.slice(0, MASK_HEAD)}…${flat.slice(-MASK_TAIL)} (len ${length})`;
}

/** Private key mask: the header type and the body length, no body character. */
export function maskPrivateKey(keyType: string, bodyLength: number): string {
  return `${keyType} (body ${bodyLength} chars)`;
}

/** HMAC-SHA256 of the value under the server key, lowercase hex (64 chars). */
export function fingerprintValue(value: string, fpKey: Buffer): string {
  return createHmac('sha256', fpKey).update(value, 'utf8').digest('hex');
}

/** The id the API exposes for a fingerprint. */
export function secretIdOf(fingerprint: string): string {
  return fingerprint.slice(0, SECRET_ID_LENGTH);
}

/** Id of the fingerprint key: first 16 hex chars of SHA-256 over the key bytes. */
export function fpKeyIdOf(fpKey: Buffer): string {
  return createHash('sha256').update(fpKey).digest('hex').slice(0, 16);
}

/** Documentation example values that are never a finding (exact match). */
export const DOC_EXAMPLE_VALUES: ReadonlySet<string> = new Set([
  ['AKIA', 'IOSFODNN7', 'EXAMPLE'].join(''),
  ['wJalrXUtnFEMI', '/K7MDENG/', 'bPxRfiCY', 'EXAMPLEKEY'].join(''),
]);

const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /x{8,}/i,
  /<[^>]*>/,
  /^</,
  /your[_-]/i,
  /example/i,
  /change[-_]?me/i,
  /(?:^|[^a-z])(?:fake|dummy|bogus|invalid)(?:[^a-z]|$)/i,
  /\$\{/,
  /^\$[A-Za-z_]/,
  /^%[A-Za-z_]\w*%$/,
  /\*\*\*/,
  /…|\.\.\./,
];

/** True when the value is a placeholder, a documentation example or one repeated character. */
export function isPlaceholder(value: string): boolean {
  if (DOC_EXAMPLE_VALUES.has(value)) return true;
  if (/^(.)\1*$/s.test(value)) return true;
  return PLACEHOLDER_PATTERNS.some((re) => re.test(value));
}

/** Whole URL passwords that are dummies, never a finding (case-insensitive exact match). */
export const WEAK_URL_PASSWORDS: ReadonlySet<string> = new Set([
  'secret',
  'password',
  'pass',
  'pw',
  'test',
]);

/** True when a URL's password part is one of the {@link WEAK_URL_PASSWORDS} dummies. */
export function isWeakUrlPassword(value: string): boolean {
  return WEAK_URL_PASSWORDS.has(value.toLowerCase());
}

/**
 * Words that stand for a value in documentation and examples (`-u user:password`,
 * `Authorization: Bearer token`, `api_key=YOUR_API_KEY`): never a secret for a name / context /
 * keyword rule. Compared case-insensitively against the whole value, with `-` / `_` / spaces
 * ignored and an optional `your` / `my` prefix.
 */
const DOC_WORDS: ReadonlySet<string> = new Set([
  'password',
  'passwd',
  'pass',
  'pw',
  'pwd',
  'secret',
  'token',
  'apikey',
  'apitoken',
  'accesstoken',
  'authtoken',
  'key',
  'value',
  'placeholder',
  'redacted',
  'hidden',
  'test',
  'username',
  'userpassword',
]);

export function isDocWord(value: string): boolean {
  const norm = value
    .toLowerCase()
    .replace(/[\s_:-]+/g, '')
    .replace(/^(?:your|my)/, '');
  return DOC_WORDS.has(norm);
}

/** Shannon entropy in bits per character. */
export function shannonEntropy(value: string): number {
  if (value.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / value.length;
    h -= p * Math.log2(p);
  }
  return h;
}
