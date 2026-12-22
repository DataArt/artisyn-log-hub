import { useState } from 'react';
import { CheckCircle2, Copy, Loader2, MonitorSmartphone } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { ApiError, issueVscodeCode } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../../ui/button';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '../../ui/card';

/** Twin of the server's `PASTE_REDIRECT` (`server/src/vscode-auth/vscode-auth.util.ts`). */
const PASTE_REDIRECT = 'urn:loghub:paste';
/** Twins of the server's `EXTENSION_AUTHORITY` / `EDITOR_SCHEMES`. */
const EXTENSION_AUTHORITY = 'tsyplakov-labs.artisyn-log-hub';
const EDITOR_SCHEMES = [
  'vscode',
  'vscode-insiders',
  'vscodium',
  'cursor',
  'windsurf',
];

/**
 * Twin of the server's `isAllowedRedirect`: a loopback http URL with a port, an editor URI of the
 * extension, or the paste marker. The server checks it before issuing a code; the page checks it
 * too, because Cancel navigates without asking the server (else the link is an open redirect).
 */
function isAllowedRedirect(redirect: string): boolean {
  if (redirect.length > 512) return false;
  if (redirect === PASTE_REDIRECT) return true;
  let url: URL;
  try {
    url = new URL(redirect);
  } catch {
    return false;
  }
  if (url.username !== '' || url.password !== '' || url.hash !== '')
    return false;
  if (url.protocol === 'http:') {
    return (
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      url.port !== ''
    );
  }
  return (
    EDITOR_SCHEMES.includes(url.protocol.slice(0, -1)) &&
    url.host.toLowerCase() === EXTENSION_AUTHORITY
  );
}

/** The page is never framed legitimately: a frame could overlay it to trick a click on Allow. */
function isFramed(): boolean {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
}

type Step =
  | { kind: 'ask' }
  | { kind: 'busy' }
  | { kind: 'sent' }
  | { kind: 'paste'; code: string }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string };

/** `<redirect>?code=…&state=…` (or `error=access_denied`), keeping the redirect's own query. */
function redirectWith(
  redirect: string,
  params: Record<string, string>,
): string {
  const url = new URL(redirect);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

/**
 * `#/vscode/authorize` (2026-12-19 vscode-extension FR-12): the Log Hub VS Code extension on any
 * machine opens this page in the user's browser to sign in, gcloud-style. The signed-in user
 * allows it; the page gets a one-time code bound to the extension's PKCE challenge and hands it
 * back through the extension's redirect (a loopback listener or the `vscode://` URI), or shows it
 * for pasting. The server accepts only redirects that end on the user's own machine.
 */
export function VscodeAuthorizePage() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const challenge = params.get('challenge') ?? '';
  const redirect = params.get('redirect') ?? '';
  const state = params.get('state') ?? '';
  const client = params.get('client') ?? 'VS Code';
  const [step, setStep] = useState<Step>({ kind: 'ask' });
  const [copied, setCopied] = useState(false);

  const framed = isFramed();
  const complete =
    !framed && challenge !== '' && state !== '' && isAllowedRedirect(redirect);

  async function allow() {
    setStep({ kind: 'busy' });
    try {
      const { code } = await issueVscodeCode({
        codeChallenge: challenge,
        redirectUri: redirect,
        clientName: client,
      });
      if (redirect === PASTE_REDIRECT) {
        setStep({ kind: 'paste', code });
        return;
      }
      setStep({ kind: 'sent' });
      window.location.assign(redirectWith(redirect, { code, state }));
    } catch (err) {
      setStep({
        kind: 'error',
        message:
          err instanceof ApiError && err.message !== ''
            ? err.message
            : 'Log Hub could not issue a sign-in code.',
      });
    }
  }

  function cancel() {
    setStep({ kind: 'cancelled' });
    if (isAllowedRedirect(redirect) && redirect !== PASTE_REDIRECT) {
      try {
        window.location.assign(
          redirectWith(redirect, { error: 'access_denied', state }),
        );
      } catch {
        // A malformed redirect: nothing to tell, the page already says it was cancelled.
      }
    }
  }

  async function copyCode(code: string) {
    await navigator.clipboard.writeText(code);
    setCopied(true);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background text-foreground font-sans p-4">
      <Card className="w-full max-w-md" data-testid="vscode-authorize">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <MonitorSmartphone className="size-5" />
            Sign in to VS Code
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {!complete && (
            <p
              className="text-destructive"
              data-testid="vscode-authorize-invalid"
            >
              {framed
                ? 'This page cannot be shown inside another page. Open it in its own browser tab.'
                : 'This link is incomplete or does not lead back to VS Code. Start the sign-in again from VS Code (Log Hub: Connect to another Log Hub…).'}
            </p>
          )}
          {complete && step.kind === 'ask' && (
            <>
              <p>
                <b>{client}</b> asks to use this Log Hub as{' '}
                <b data-testid="vscode-authorize-email">{user?.email}</b>.
              </p>
              <p className="text-muted-foreground">
                It gets the access you have here: your sessions, Live and the
                settings of your repositories. It shows up in My API Keys as
                &ldquo;VS Code · {client}&rdquo;, where you can revoke it at any
                time. Allow it only if you started this sign-in in VS Code
                yourself.
              </p>
            </>
          )}
          {step.kind === 'busy' && (
            <p className="flex items-center gap-2">
              <Loader2 className="animate-spin size-4" /> Signing in…
            </p>
          )}
          {step.kind === 'sent' && (
            <p
              className="flex items-center gap-2"
              data-testid="vscode-authorize-done"
            >
              <CheckCircle2 className="size-4 text-green-600" />
              Done. Return to VS Code; you can close this tab.
            </p>
          )}
          {step.kind === 'paste' && (
            <>
              <p>
                Copy this code and paste it into VS Code. It works once, for 5
                minutes.
              </p>
              <p className="text-destructive">
                Paste it only into your own VS Code. Never send it to anyone:
                whoever has it can sign in as you.
              </p>
              <div className="flex items-center gap-2">
                <code
                  className="flex-1 break-all rounded border bg-muted px-2 py-1 text-xs"
                  data-testid="vscode-authorize-code"
                >
                  {step.code}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyCode(step.code)}
                >
                  <Copy className="size-4" />
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </>
          )}
          {step.kind === 'cancelled' && (
            <p>Cancelled. VS Code was not signed in.</p>
          )}
          {step.kind === 'error' && (
            <p className="text-destructive">{step.message}</p>
          )}
        </CardContent>
        {complete && step.kind === 'ask' && (
          <CardFooter className="flex justify-end gap-2">
            <Button variant="outline" onClick={cancel}>
              Cancel
            </Button>
            <Button
              onClick={() => void allow()}
              data-testid="vscode-authorize-allow"
            >
              Allow
            </Button>
          </CardFooter>
        )}
      </Card>
    </div>
  );
}
