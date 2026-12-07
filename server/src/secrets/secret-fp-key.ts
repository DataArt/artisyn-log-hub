import { randomBytes } from 'crypto';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { serverSecrets } from '../database/schema';
import { fpKeyIdOf } from './secret-mask';

/** `server_secrets.name` of the secret-audit fingerprint key. */
export const SECRET_FP_KEY_NAME = 'secret_fp_key';
/** Bytes of a newly generated fingerprint key. */
export const SECRET_FP_KEY_BYTES = 32;

export interface SecretFpKey {
  /** HMAC-SHA256 key of every secret fingerprint. */
  key: Buffer;
  /** First 16 hex chars of SHA-256 over the key; part of a transcript's scan config key. */
  keyId: string;
}

/**
 * Resolves the fingerprint key: the stored `server_secrets` row `secret_fp_key`, or 32 random
 * bytes (base64url) inserted with `ON CONFLICT DO NOTHING` and re-read, so concurrent workers
 * converge on one key. Independent of `SESSION_SECRET` and not configurable by env, so rotating
 * the session secret keeps every link and mark. The error message never holds the key.
 */
export async function resolveSecretFpKey<
  TSchema extends Record<string, unknown>,
>(db: NodePgDatabase<TSchema>): Promise<SecretFpKey> {
  const readStored = async (): Promise<string | undefined> => {
    const rows = await db
      .select({ value: serverSecrets.value })
      .from(serverSecrets)
      .where(eq(serverSecrets.name, SECRET_FP_KEY_NAME))
      .limit(1);
    return rows[0]?.value;
  };
  try {
    let stored = await readStored();
    if (!stored) {
      await db
        .insert(serverSecrets)
        .values({
          name: SECRET_FP_KEY_NAME,
          value: randomBytes(SECRET_FP_KEY_BYTES).toString('base64url'),
        })
        .onConflictDoNothing({ target: serverSecrets.name });
      stored = await readStored();
    }
    if (!stored) throw new Error('server_secrets row missing after insert');
    const key = Buffer.from(stored, 'base64url');
    return { key, keyId: fpKeyIdOf(key) };
  } catch (err) {
    // Only the error class: a failed-query message may echo the insert parameters (the key).
    const kind = err instanceof Error ? err.name : typeof err;
    throw new Error(
      `Failed to load or persist the secret fingerprint key (${kind})`,
    );
  }
}
