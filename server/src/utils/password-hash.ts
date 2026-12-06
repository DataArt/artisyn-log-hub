import * as argon2 from 'argon2';

/**
 * Argon2id parameters for user passwords: the OWASP Password Storage Cheat Sheet's first
 * recommended set (m = 19 MiB, t = 2, p = 1). A password is low-entropy, so the hash itself has
 * to be expensive.
 */
export const PASSWORD_ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

/**
 * Argon2id parameters for the secret part of an API key (`partA` of a format-2 key, the whole key
 * of a format-1 key). Deliberately cheap and unchanged from earlier releases: the secret already
 * carries 128+ bits of entropy, so the hash does not need to slow guessing down, and every
 * uncached ingest request pays for it (FR-29: ingest cost must not grow).
 */
export const API_KEY_ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19,
  timeCost: 2,
  parallelism: 1,
} as const;

/** Hashes a user password with Argon2id and the OWASP parameters. */
export async function hashPassword(plaintext: string): Promise<string> {
  return argon2.hash(plaintext, PASSWORD_ARGON2_OPTIONS);
}

/**
 * True when a stored password hash was made with other parameters than
 * {@link PASSWORD_ARGON2_OPTIONS} (e.g. the cheap parameters every password used before the
 * public-deploy hardening) and should be replaced after a successful login. A hash that cannot be
 * parsed is reported as not needing a rehash: the login that checked it has already failed.
 */
export function passwordNeedsRehash(stored: string): boolean {
  try {
    return argon2.needsRehash(stored, {
      memoryCost: PASSWORD_ARGON2_OPTIONS.memoryCost,
      timeCost: PASSWORD_ARGON2_OPTIONS.timeCost,
      parallelism: PASSWORD_ARGON2_OPTIONS.parallelism,
    });
  } catch {
    return false;
  }
}

/** Hashes an API-key secret with Argon2id and the cheap {@link API_KEY_ARGON2_OPTIONS}. */
export async function hashApiKeyPart(plaintext: string): Promise<string> {
  return argon2.hash(plaintext, API_KEY_ARGON2_OPTIONS);
}

/**
 * Compare a plaintext password/key against a stored Argon2 hash. The parameters are read from
 * the stored hash, so this verifies password hashes and API-key hashes alike.
 *
 * @param plaintext The plaintext password or API-key secret to verify
 * @param stored The stored Argon2 hash
 * @returns Promise resolving to true if it matches, false otherwise (also for a malformed hash)
 */
export async function comparePassword(
  plaintext: string,
  stored: string,
): Promise<boolean> {
  try {
    return await argon2.verify(stored, plaintext);
  } catch {
    // Invalid hash format or verification error
    return false;
  }
}
