import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { hashApiKeyPart } from '../utils/password-hash';

const CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** Largest multiple of 36 that fits in a byte: bytes at or above it are rejected (no modulo bias). */
const UNBIASED_LIMIT = 256 - (256 % CHARS.length);

/** Length of the non-secret lookup prefix of every key format. */
export const API_KEY_SLUG_LENGTH = 6;
/** Length of each secret part of a format-2 key: 26 base36 characters = 134.4 bits. */
export const API_KEY_PART_LENGTH = 26;

/** `[a-z0-9]{length}`, uniformly distributed (rejection sampling over random bytes). */
function randomString(length: number): string {
  let result = '';
  while (result.length < length) {
    const bytes = randomBytes((length - result.length) * 2);
    for (let i = 0; i < bytes.length && result.length < length; i++) {
      if (bytes[i] >= UNBIASED_LIMIT) continue;
      result += CHARS[bytes[i] % CHARS.length];
    }
  }
  return result;
}

/** A newly generated format-2 key `<slug>-<partA>-<partB>` and its parts. */
export interface GeneratedApiKey {
  key: string;
  slug: string;
  partA: string;
  partB: string;
}

/** Generates a format-2 key (FR-29): two independently random 26-character secret parts. */
export function generateApiKey(): GeneratedApiKey {
  const slug = randomString(API_KEY_SLUG_LENGTH);
  const partA = randomString(API_KEY_PART_LENGTH);
  const partB = randomString(API_KEY_PART_LENGTH);
  return { key: `${slug}-${partA}-${partB}`, slug, partA, partB };
}

/** How a presented raw key is checked. */
export type ParsedApiKey =
  | { format: 2; slug: string; partA: string; partB: string }
  /** Anything that is not a well-formed format-2 key: checked exactly as before format 2. */
  | { format: 1; slug: string };

const PART = /^[a-z0-9]+$/;

/**
 * Splits a presented key: three dash-separated parts of the generated lengths make a format-2
 * key; everything else takes the unchanged format-1 path (first 6 characters as the slug, the
 * whole key compared against the argon2 hash), so every key issued before format 2 keeps working.
 */
export function parseApiKey(rawKey: string): ParsedApiKey {
  const parts = rawKey.split('-');
  if (
    parts.length === 3 &&
    parts[0].length === API_KEY_SLUG_LENGTH &&
    parts[1].length === API_KEY_PART_LENGTH &&
    parts[2].length === API_KEY_PART_LENGTH &&
    parts.every((part) => PART.test(part))
  ) {
    return { format: 2, slug: parts[0], partA: parts[1], partB: parts[2] };
  }
  return { format: 1, slug: rawKey.slice(0, API_KEY_SLUG_LENGTH) };
}

/** A fresh random salt for {@link hashPartB}, hex. */
export function newPartBSalt(): string {
  return randomBytes(16).toString('hex');
}

/** Salted SHA3-256 of a format-2 key's `partB`, hex. */
export function hashPartB(partB: string, salt: string): string {
  return createHash('sha3-256').update(salt).update(partB).digest('hex');
}

/** Constant-time check of `partB` against a stored {@link hashPartB} digest. */
export function partBMatches(
  partB: string,
  salt: string,
  storedHash: string,
): boolean {
  const actual = Buffer.from(hashPartB(partB, salt), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/** The DB values of a newly issued format-2 key, plus the plaintext key shown once. */
export interface IssuedApiKey {
  key: string;
  slug: string;
  keyHash: string;
  formatVersion: 2;
  partBHash: string;
  partBSalt: string;
}

/**
 * Generates a format-2 key (FR-29) and hashes its parts: argon2id of `partA` (cheap API-key
 * parameters) in `key_hash`, salted SHA3-256 of `partB` in `part_b_hash` / `part_b_salt`.
 */
export async function issueApiKey(): Promise<IssuedApiKey> {
  const { key, slug, partA, partB } = generateApiKey();
  const partBSalt = newPartBSalt();
  return {
    key,
    slug,
    keyHash: await hashApiKeyPart(partA),
    formatVersion: 2,
    partBHash: hashPartB(partB, partBSalt),
    partBSalt,
  };
}
