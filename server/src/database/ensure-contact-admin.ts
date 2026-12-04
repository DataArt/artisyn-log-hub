import { PoolClient } from 'pg';

/** What `ensureContactAdmin` did to the `ADMIN_CONTACT_EMAIL` account. */
export type ContactAdminOutcome = 'kept' | 'promoted' | 'inserted';

export interface ContactAdminResult {
  outcome: ContactAdminOutcome;
  userId: number;
}

/**
 * Account core shared by the first-admin bootstraps of `strict-managed` and
 * `cognito-oauth`. Runs on the migration-lock client, INSIDE the caller's
 * transaction (it never begins, commits or rolls back itself), so the caller
 * decides what else belongs to the same unit of work (e.g. the strict-managed
 * set-password token and email).
 *
 * - `email` (already trimmed + lower-cased) is an admin → `kept`, nothing changes.
 * - It is a non-admin account (left over from an earlier auth mode, where
 *   anyone could have signed up with this address) → `promoted`: role becomes
 *   `admin`; its password and email confirmation are cleared, its outstanding
 *   password links are voided, its sessions and API keys are deleted — so a
 *   later switch back to a password mode cannot reuse an old password and no
 *   credential made by an unknown owner survives.
 * - No account → `inserted` as a password-less admin.
 */
export async function ensureContactAdmin(
  client: PoolClient,
  email: string,
): Promise<ContactAdminResult> {
  const found = await client.query<{ id: number; role: string }>(
    'SELECT id, role FROM users WHERE lower(email) = $1',
    [email],
  );
  const existing = found.rows[0];
  if (existing?.role === 'admin') {
    return { outcome: 'kept', userId: existing.id };
  }

  if (existing) {
    const userId = existing.id;
    await client.query(
      "UPDATE users SET role = 'admin', password_hash = NULL, email_confirmed_at = NULL WHERE id = $1",
      [userId],
    );
    await client.query(
      'UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL',
      [userId],
    );
    // auth_sessions is created by connect-pg-simple on first use, so it
    // can be missing; sess->passport->user holds the id as text.
    const store = await client.query<{ exists: boolean }>(
      "SELECT to_regclass('auth_sessions') IS NOT NULL AS exists",
    );
    if (store.rows[0]?.exists) {
      await client.query(
        "DELETE FROM auth_sessions WHERE (sess -> 'passport' ->> 'user') = $1",
        [String(userId)],
      );
    }
    // Its API keys too: whoever made them is not known to own the address,
    // and a key acts as the account (now an admin) on the hook routes.
    // Runs before the app starts, so no worker holds a cached key yet.
    await client.query('DELETE FROM api_keys WHERE user_id = $1', [userId]);
    return { outcome: 'promoted', userId };
  }

  const inserted = await client.query<{ id: number }>(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, NULL, 'admin') RETURNING id",
    [email],
  );
  return { outcome: 'inserted', userId: inserted.rows[0].id };
}
