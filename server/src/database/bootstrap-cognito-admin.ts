import { LoggerService } from '@nestjs/common';
import { PoolClient } from 'pg';
import { validateModeCognito } from '../auth/config/auth-startup-validation';
import { maskEmail } from '../common/mask-email';
import {
  ContactAdminOutcome,
  ensureContactAdmin,
} from './ensure-contact-admin';

const CONTEXT = 'CognitoBootstrap';

/**
 * First-start admin of auth mode `cognito-oauth`. Sign-in goes through the
 * Cognito user pool and auto-provisioning never assigns `admin` in this
 * mode, so `ADMIN_CONTACT_EMAIL` is made the admin here. Runs inside
 * `initializeDatabase()`, under the migration advisory lock, on that lock's
 * connection — so with several cluster workers only the first one changes
 * anything; the rest find the admin and do nothing.
 *
 * - Already an admin → nothing happens.
 * - A non-admin account → promoted; its password, confirmation, outstanding
 *   password links, sessions and API keys are cleared (same as strict-managed).
 * - No account → a password-less admin is inserted; it becomes usable on its
 *   first Cognito sign-in with that email.
 * No token, no email, no SMTP.
 */
export async function bootstrapCognitoAdmin(
  client: PoolClient,
  logger: LoggerService,
): Promise<void> {
  // Runs before AppModule's own validation, so check here with the same
  // messages; a bad config stops startup.
  validateModeCognito();
  const email = (process.env.ADMIN_CONTACT_EMAIL ?? '').trim().toLowerCase();
  const masked = maskEmail(email);

  await client.query('BEGIN');
  let outcome: ContactAdminOutcome;
  try {
    ({ outcome } = await ensureContactAdmin(client, email));
    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The original error is the one worth reporting.
    }
    throw err;
  }

  if (outcome === 'promoted') {
    logger.warn(
      `Cognito bootstrap: the existing account ${masked} becomes the admin; its password, sessions and API keys were cleared`,
      CONTEXT,
    );
  } else if (outcome === 'inserted') {
    logger.log(`Cognito bootstrap: created admin ${masked}`, CONTEXT);
  }
}
