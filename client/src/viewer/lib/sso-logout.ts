import type { AuthConfig } from '../../models/auth';

/**
 * The identity provider's logout URL to leave for after `POST /api/v1/auth/logout`, or null when
 * the mode signs out locally only. Only `cognito-oauth` has one today: without it the Cognito
 * hosted-UI session would sign the user straight back in on the next click.
 */
export function ssoLogoutUrl(config: AuthConfig | undefined): string | null {
  if (config?.mode !== 'cognito-oauth') return null;
  const url = config.cognito?.logoutUrl;
  return url != null && url !== '' ? url : null;
}

/**
 * After the Log Hub session is gone: a full page navigation to the provider's logout URL when the
 * mode has one (returns true — the caller must not route anywhere else), else false.
 */
export function leaveForSsoLogout(config: AuthConfig | undefined): boolean {
  const url = ssoLogoutUrl(config);
  if (url == null) return false;
  window.location.assign(url);
  return true;
}
