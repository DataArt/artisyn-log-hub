import type { AuthConfig } from '../../../models/auth';

const BANNER_CLASS = 'text-sm text-destructive max-w-sm w-full text-center';

/**
 * The `/#/login?oauthError=<code>` banner after a failed SSO round trip. The server sends only
 * coarse codes; the detail stays in its log.
 *
 * - `cognito-oauth`: `domain` and `email` get their own text, any other code the generic
 *   "Sign in with <providerLabel> failed".
 * - every other mode (Azure): `tenant` gets its own text, anything else the Microsoft text.
 */
export function OAuthErrorBanner({
  oauthError,
  config,
  configLoading,
}: {
  oauthError: string | null;
  config: AuthConfig | undefined;
  configLoading: boolean;
}) {
  if (oauthError == null) return null;

  if (config?.mode === 'cognito-oauth') {
    if (oauthError === 'domain') {
      return (
        <p className={BANNER_CLASS} role="alert">
          Your email domain is not allowed on this server — ask your
          administrator.
        </p>
      );
    }
    if (oauthError === 'email') {
      return (
        <p className={BANNER_CLASS} role="alert">
          Your identity provider did not send an email address.
        </p>
      );
    }
    const providerLabel = config.cognito?.providerLabel ?? 'AWS Cognito';
    return (
      <p className={BANNER_CLASS} role="alert">
        Sign in with {providerLabel} failed. Please try again.
      </p>
    );
  }

  // Until the mode is known the provider is not either — wait rather than name the wrong one.
  if (configLoading) return null;

  if (oauthError === 'tenant') {
    return (
      <div className={BANNER_CLASS} role="alert">
        <p className="font-semibold">
          Your organization is not allowed on this server
        </p>
        <p>
          This Microsoft account belongs to a different organization than this
          server. Contact your administrator.
        </p>
      </div>
    );
  }
  return (
    <p className={BANNER_CLASS} role="alert">
      Sign in with Microsoft failed. Please try again.
    </p>
  );
}
