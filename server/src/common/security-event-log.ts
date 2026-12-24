import { Logger } from '@nestjs/common';
import { afterCommit } from '../database/ambient-transaction';
import { maskEmail } from './mask-email';

/** Every kind of security event written to the app log. */
export type SecurityEventKind =
  | 'user_disabled'
  | 'user_enabled'
  | 'email_renamed'
  | 'cognito_provider_refused'
  | 'cognito_subject_mismatch'
  | 'idp_binding_cleared';

export interface SecurityEventInput {
  kind: SecurityEventKind;
  actorUserId?: number | null;
  targetUserId?: number | null;
  ip?: string | null;
  /** Event details; every email-looking substring is masked in the log line. */
  detail: Record<string, unknown>;
}

const EMAIL_IN_TEXT = /[^\s@"'<>(),;:]+@[^\s@"'<>(),;:]+/g;

/** A copy of `value` with every email-looking substring masked (`maskEmail`), at any depth. */
function maskDetailForLog(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(EMAIL_IN_TEXT, (match) => maskEmail(match));
  }
  if (Array.isArray(value)) return value.map(maskDetailForLog);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, maskDetailForLog(item)]),
    );
  }
  return value;
}

const logger = new Logger('SecurityEvents');

/**
 * Writes one masked warn line per security event (account disable/enable, email rename, Cognito
 * refusals, identity binding cleared) to the app log. Nothing is stored in the DB.
 * Inside an ambient transaction the line is written after the commit, and not at all on a rollback.
 */
export function logSecurityEvent(event: SecurityEventInput): void {
  const actor = event.actorUserId ?? null;
  const target = event.targetUserId ?? null;
  const ip = event.ip ?? null;
  const line = `security event ${event.kind} actor=${actor ?? '-'} target=${target ?? '-'} ip=${ip ?? '-'} detail=${JSON.stringify(maskDetailForLog(event.detail))}`;
  void afterCommit(() => logger.warn(line));
}
