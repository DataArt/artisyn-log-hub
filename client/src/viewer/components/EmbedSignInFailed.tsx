/**
 * Shown instead of the identify form when the SPA runs in embed mode (2026-12-19 vscode-extension)
 * and `/auth/me` answers 401: a login cannot persist inside the VS Code frame, so the user fixes
 * the email (or signs in again) in the extension's Servers view instead.
 */
import { embedParams } from '../lib/embed-mode';

export function EmbedSignInFailed() {
  const { identifyAs: email, bearer } = embedParams();
  return (
    <div
      className="flex h-screen items-center justify-center bg-background p-4 text-foreground font-sans"
      data-testid="embed-signin-failed"
    >
      <p className="max-w-md text-center text-sm text-muted-foreground">
        {bearer
          ? 'Log Hub did not accept the VS Code sign-in — sign in again in Servers'
          : email !== null
            ? `Log Hub could not sign you in as ${email} — check the email in Servers`
            : 'Log Hub could not sign you in — check the email in Servers'}
      </p>
    </div>
  );
}
