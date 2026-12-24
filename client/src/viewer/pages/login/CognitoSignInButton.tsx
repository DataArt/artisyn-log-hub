import { rememberSsoReturnPath } from '../../lib/sso-return';
import { Button } from '../../ui/button';

/**
 * `cognito-oauth` — the OIDC code exchange is entirely server-side, so this is a full page
 * navigation to the server's start route, not a router link.
 */
export function CognitoSignInButton({
  signInUrl,
  providerLabel,
  returnPath,
}: {
  signInUrl: string;
  providerLabel: string;
  /** The app page to open after the sign-in. */
  returnPath: string;
}) {
  return (
    <Button
      type="button"
      className="w-full"
      onClick={() => {
        rememberSsoReturnPath(returnPath);
        window.location.href = signInUrl;
      }}
    >
      Sign in with {providerLabel}
    </Button>
  );
}
