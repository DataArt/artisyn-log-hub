import { partBMatches } from '../api-keys/api-key.util';
import { comparePassword } from '../utils/password-hash';

/**
 * The machine-to-machine (M2M) token and the hash value the server is configured with.
 *
 * - Token: `lhm_<id: 8 hex>-<part A: 26>-<part B: 26>`, parts in `[a-z0-9]`.
 * - Hash value: `v1.<id>.<salt: 32 hex>.<sha3-256: 64 hex>.<base64url of the argon2id PHC string>`.
 *
 * The scheme is that of API-key format 2: the salted SHA3-256 of part B is compared first, in
 * constant time, and argon2id of part A runs only on a match. The writer of both formats is the
 * generator in the repository's `m2m/` folder.
 */

/** The env var with the comma-separated hash values. Unset or blank = M2M is off. */
export const M2M_TOKEN_HASHES_ENV = 'M2M_TOKEN_HASHES';

/** One configured token: what the server keeps of it. */
export interface M2mTokenHash {
  /** The non-secret token id. */
  id: string;
  partBSalt: string;
  partBHash: string;
  /** Argon2id PHC string of part A. */
  partAHash: string;
}

const TOKEN = /^lhm_([0-9a-f]{8})-([a-z0-9]{26})-([a-z0-9]{26})$/;
const HASH_VALUE =
  /^v1\.([0-9a-f]{8})\.([0-9a-f]{32})\.([0-9a-f]{64})\.([A-Za-z0-9_-]{126})$/;
/** Argon2id with `API_KEY_ARGON2_OPTIONS`, a 16-byte salt and a 32-byte digest. */
const PART_A_PHC =
  /^\$argon2id\$v=19\$m=19,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/;

function malformed(reason: string): Error {
  return new Error(
    `${M2M_TOKEN_HASHES_ENV} environment variable is malformed: ${reason}`,
  );
}

/**
 * Parses `M2M_TOKEN_HASHES`. Throws on a malformed value; the message names the variable and the
 * position of the bad entry, never any part of the value.
 */
export function parseM2mTokenHashes(raw: string | undefined): M2mTokenHash[] {
  if (raw === undefined || raw.trim() === '') return [];
  const positions = new Map<string, number>();
  return raw.split(',').map((entry, index) => {
    const position = index + 1;
    const match = HASH_VALUE.exec(entry.trim());
    const partAHash = match
      ? Buffer.from(match[4], 'base64url').toString('latin1')
      : '';
    if (!match || !PART_A_PHC.test(partAHash)) {
      throw malformed(
        `entry ${position} is not a hash value printed by the M2M token generator`,
      );
    }
    const [, id, partBSalt, partBHash] = match;
    const earlier = positions.get(id);
    if (earlier !== undefined) {
      throw malformed(
        `entries ${earlier} and ${position} have the same token id`,
      );
    }
    positions.set(id, position);
    return { id, partBSalt, partBHash, partAHash };
  });
}

/** The id of the configured token that `rawToken` is, or null when it is none of them. */
export async function verifyM2mToken(
  rawToken: string,
  configured: readonly M2mTokenHash[],
): Promise<string | null> {
  const match = TOKEN.exec(rawToken);
  if (!match) return null;
  const [, id, partA, partB] = match;
  const hash = configured.find((candidate) => candidate.id === id);
  if (!hash || !partBMatches(partB, hash.partBSalt, hash.partBHash)) {
    return null;
  }
  return (await comparePassword(partA, hash.partAHash)) ? id : null;
}
