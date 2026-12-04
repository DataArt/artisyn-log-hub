export interface UserProfile {
  id: number;
  email: string;
  role: 'admin' | 'user';
  created_at: string;
  env_name: string;
  email_delivery?: 'sent' | 'failed';
  /** Display name from the identity provider (`cognito-oauth`), else null. Absent from older servers. */
  display_name?: string | null;
}

/**
 * Response of POST /api/v1/auth/change-password: the public profile plus the
 * outcome of the best-effort "your password was changed" notification.
 * `skipped` means SMTP is not configured on the server — not a failure.
 */
export interface ChangePasswordResult extends Omit<
  UserProfile,
  'email_delivery'
> {
  email_delivery: 'sent' | 'failed' | 'skipped';
}

export type AuthMode =
  | 'none'
  | 'password'
  | 'password-confirm'
  | 'azure-oauth'
  | 'strict-managed'
  | 'cognito-oauth';

/** `cognito-oauth` only: where the sign-in button and logout go. Never a secret. */
export interface CognitoClientConfig {
  signInUrl: string;
  logoutUrl: string;
  providerLabel: string;
}

export interface AuthConfig {
  mode: AuthMode;
  azure?: { authority: string; clientId: string; redirectUri: string };
  cognito?: CognitoClientConfig;
  adminContactEmail?: string;
  /**
   * Present only in `password` / `password-confirm` / `strict-managed`: whether the server can
   * send password-reset email (SMTP configured). Absent from older servers.
   */
  passwordResetAvailable?: boolean;
  /**
   * Password modes: the server's password policy rule, worded "must be at least …" (the same
   * text as a `weak_password` error). Absent from older servers.
   */
  passwordRequirement?: string;
}
