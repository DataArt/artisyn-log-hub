import type { AccountRow, AdminService } from '../admin/admin.service';
import { m2mNotFound } from './m2m-errors';

export interface M2mUser {
  id: number;
  /** Email address, in lower case. It identifies the person at sign-in. */
  email: string;
  /** Application role: `admin` manages the whole server, `user` only their own data and teams. */
  role: 'admin' | 'user';
  /** Name from the identity provider; null when none is known. */
  displayName: string | null;
  /** Time the account was created, ISO 8601. */
  createdAt: string;
  /**
   * Time the account was disabled, ISO 8601; null while it is enabled. A disabled user can neither
   * sign in nor upload with their API keys.
   */
  disabledAt: string | null;
  /** Whether the user has a password. Always false for users who only sign in without one. */
  passwordSet: boolean;
  /**
   * True for an account that an import of sessions created for their author, until the person sets
   * a password. False for every other account.
   */
  imported: boolean;
}

export function toM2mUser(account: AccountRow): M2mUser {
  return {
    id: account.id,
    email: account.email,
    role: account.role,
    displayName: account.displayName,
    createdAt: account.createdAt.toISOString(),
    disabledAt: account.disabledAt?.toISOString() ?? null,
    passwordSet: account.passwordSet,
    imported: account.imported,
  };
}

/** The account, or 404 `user_not_found`. */
export async function requireAccount(
  admin: AdminService,
  userId: number,
): Promise<AccountRow> {
  const account = await admin.getAccount(userId);
  if (account === null) throw m2mUserNotFound();
  return account;
}

/** The account with this email address, or 404 `user_not_found`. */
export async function requireAccountByEmail(
  admin: AdminService,
  email: string,
): Promise<AccountRow> {
  const [account] = await admin.listAccounts({ email, limit: 1 });
  if (account === undefined) throw m2mUserNotFound();
  return account;
}

export function m2mUserNotFound() {
  return m2mNotFound('user_not_found', 'There is no such user');
}
