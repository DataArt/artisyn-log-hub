// What the rows of the M2M API (F28) share.
import {
  CONTRACT_M2M_TOKEN,
  CONTRACT_M2M_TOKEN_ID,
} from '../fixtures/m2m-token';
import type { CallCase, InsertedExpect } from '../types';

export const M2M_HEADERS = { 'X-LogHub-M2M-Token': CONTRACT_M2M_TOKEN };

/** The configured token with the last character of its part B changed. */
export const WRONG_M2M_TOKEN = `${CONTRACT_M2M_TOKEN.slice(0, -1)}9`;

/**
 * The one `m2m_log` record of a call with the valid token. `target` may hold no quotes. `action` is
 * null when the call failed before its route was found.
 */
export function callRecord(
  action: string | null,
  target: string,
  status: number,
  errorCode?: string,
): InsertedExpect {
  return {
    table: 'm2m_log',
    where: `kind = 'call' AND id > 1000`,
    check: [
      action === null ? 'action IS NULL' : `action = '${action}'`,
      `target = '${target}'`,
      `status = ${status}`,
      errorCode === undefined
        ? 'error_code IS NULL'
        : `error_code = '${errorCode}'`,
      `token_id = '${CONTRACT_M2M_TOKEN_ID}'`,
      `ip = '127.0.0.1'`,
      'count = 1',
      'actor_user_id IS NULL AND actor_email IS NULL AND reason IS NULL AND window_start IS NULL',
    ],
  };
}

/** A failed call changes nothing but the log. */
export function failedCall(
  action: string | null,
  target: string,
  status: number,
  error: string,
  body: Record<string, unknown> = {},
): Pick<CallCase, 'expect' | 'write'> {
  return {
    expect: { status, bodyMatches: { error, ...body } },
    write: {
      watch: ['m2m_log'],
      delta: { inserted: [callRecord(action, target, status, error)] },
    },
  };
}

/**
 * A refused call: one counted record, written by the server up to 2 s after the answer. `tokenId` is
 * known only when the token was right.
 */
export function refusedCall(
  reason: string,
  tokenId?: string,
): Pick<CallCase, 'write' | 'settle'> {
  const where = `kind = 'refused' AND reason = '${reason}' AND id > 1000`;
  return {
    write: {
      watch: ['m2m_log'],
      delta: {
        inserted: [
          {
            table: 'm2m_log',
            where,
            check: [
              `ip = '127.0.0.1'`,
              'count = 1',
              tokenId === undefined
                ? 'token_id IS NULL'
                : `token_id = '${tokenId}'`,
              'action IS NULL AND target IS NULL AND status IS NULL',
              'window_start <= created_at',
              `created_at < window_start + interval '10 minutes'`,
            ],
          },
        ],
      },
    },
    settle: { until: `EXISTS (SELECT 1 FROM m2m_log WHERE ${where})` },
  };
}
