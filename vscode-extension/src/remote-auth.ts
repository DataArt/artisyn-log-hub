import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import * as os from 'node:os';
import * as vscode from 'vscode';

export { REMOTE_CAPABILITY } from './decisions.ts';

/** The paste fallback's redirect (twin of the server's `PASTE_REDIRECT`). */
export const PASTE_REDIRECT = 'urn:loghub:paste';

/** How long the extension waits for the browser to come back. */
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;

const REQUEST_TIMEOUT_MS = 15_000;

/** SecretStorage key prefix: one entry per Log Hub origin. */
const SECRET_PREFIX = 'logHub.remote.';

/** A VS Code sign-in to one Log Hub: the token never leaves SecretStorage and memory. */
export interface RemoteCredential {
  token: string;
  /** The `api_keys` row of the token (revoked on sign-out). */
  keyId: number;
  keyName: string;
  email: string;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Whether a Log Hub URL is on this computer (identify-based, no sign-in needed). */
export function isLocalUrl(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function originOfUrl(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

function parseCredential(raw: string | undefined): RemoteCredential | null {
  if (raw === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  if (typeof v.token !== 'string' || typeof v.keyId !== 'number' || typeof v.keyName !== 'string' || typeof v.email !== 'string') {
    return null;
  }
  return { token: v.token, keyId: v.keyId, keyName: v.keyName, email: v.email };
}

/** The `{code, state}` (or `error`) of the browser's redirect to the loopback listener. */
interface Callback {
  code: string | null;
  state: string | null;
  error: string | null;
}

const DONE_PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Log Hub</title></head>
<body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:90vh">
<p>%MESSAGE%</p></body></html>`;

function page(message: string): string {
  return DONE_PAGE.replace('%MESSAGE%', message.replace(/[<>&]/g, ''));
}

/**
 * Remote sign-in (FR-12), gcloud-style: the user enters a Log Hub URL, the extension opens its
 * `#/vscode/authorize` page in the default browser with a PKCE challenge and a loopback redirect
 * (`http://127.0.0.1:<random port>/callback`, listening on 127.0.0.1 only); after the user allows
 * it there, the browser comes back with a one-time code, which the extension exchanges with the
 * verifier for a token (`POST /api/v1/vscode/auth/token`). The token is kept in VS Code's
 * SecretStorage (the OS keychain), per origin, and in memory; it is never written to settings,
 * logs or URLs. Without a working loopback the user can paste the code instead.
 */
export class RemoteAuth implements vscode.Disposable {
  private readonly secrets: vscode.SecretStorage;
  private readonly log: vscode.OutputChannel;
  private readonly cache = new Map<string, RemoteCredential | null>();
  private readonly changed = new vscode.EventEmitter<string>();
  /** Fires with the origin whose credential was stored or forgotten. */
  readonly onDidChange = this.changed.event;

  constructor(secrets: vscode.SecretStorage, log: vscode.OutputChannel) {
    this.secrets = secrets;
    this.log = log;
  }

  dispose(): void {
    this.changed.dispose();
  }

  /** The credential of a URL's origin as loaded last (`load`); `null` when none. */
  current(url: string): RemoteCredential | null {
    return this.cache.get(originOfUrl(url)) ?? null;
  }

  /** Reads a URL's credential from SecretStorage into memory. */
  async load(url: string): Promise<RemoteCredential | null> {
    const origin = originOfUrl(url);
    const credential = parseCredential(await this.secrets.get(SECRET_PREFIX + origin));
    this.cache.set(origin, credential);
    return credential;
  }

  private async store(url: string, credential: RemoteCredential): Promise<void> {
    const origin = originOfUrl(url);
    await this.secrets.store(SECRET_PREFIX + origin, JSON.stringify(credential));
    this.cache.set(origin, credential);
    this.changed.fire(origin);
  }

  /** Drops a URL's credential locally (the server refused it, or after sign-out). */
  async forget(url: string): Promise<void> {
    const origin = originOfUrl(url);
    await this.secrets.delete(SECRET_PREFIX + origin);
    this.cache.set(origin, null);
    this.changed.fire(origin);
  }

  /**
   * Signs out: revokes the token on the server (`DELETE /api/v1/api-keys/<id>`, best effort) and
   * forgets it here.
   */
  async signOut(url: string): Promise<void> {
    const credential = this.current(url) ?? (await this.load(url));
    if (credential !== null) {
      try {
        const res = await fetch(`${url}/api/v1/api-keys/${credential.keyId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${credential.token}` },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          redirect: 'manual',
        });
        this.log.appendLine(`Sign-out from ${originOfUrl(url)}: revoke answered HTTP ${res.status}`);
      } catch (error) {
        this.log.appendLine(`Sign-out from ${originOfUrl(url)}: revoke failed (${error instanceof Error ? error.message : String(error)})`);
      }
    }
    await this.forget(url);
  }

  /** The browser sign-in; resolves with the stored credential, or `null` when cancelled. */
  async signIn(url: string): Promise<RemoteCredential | null> {
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const state = b64url(randomBytes(16));
    const client = `VS Code on ${os.hostname()}`;

    let listener: { server: Server; redirect: string; result: Promise<Callback> } | null = null;
    try {
      listener = await this.listen(state);
    } catch (error) {
      this.log.appendLine(`Sign-in: no loopback listener (${error instanceof Error ? error.message : String(error)}), using the paste fallback`);
    }
    try {
      const redirect = listener?.redirect ?? PASTE_REDIRECT;
      const authorize =
        `${url}/#/vscode/authorize?` +
        new URLSearchParams({ challenge, redirect, state, client }).toString();
      await vscode.env.openExternal(vscode.Uri.parse(authorize, true));

      let code: string | null;
      if (listener === null) {
        code = await this.askForCode(url);
      } else {
        code = await this.waitForBrowser(url, listener.result, state);
      }
      if (code === null) return null;
      const credential = await this.exchange(url, code, verifier, redirect);
      await this.store(url, credential);
      this.log.appendLine(`Signed in to ${originOfUrl(url)} as ${credential.email} (token "${credential.keyName}")`);
      return credential;
    } finally {
      listener?.server.close();
    }
  }

  private async waitForBrowser(url: string, result: Promise<Callback>, state: string): Promise<string | null> {
    const host = new URL(url).host;
    const answer = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Log Hub: finish signing in to ${host} in your browser…`,
        cancellable: true,
      },
      (_progress, token) =>
        new Promise<Callback | 'cancelled' | 'timeout'>((resolve) => {
          const timer = setTimeout(() => resolve('timeout'), SIGN_IN_TIMEOUT_MS);
          token.onCancellationRequested(() => {
            clearTimeout(timer);
            resolve('cancelled');
          });
          void result.then((cb) => {
            clearTimeout(timer);
            resolve(cb);
          });
        }),
    );
    if (answer === 'cancelled') return null;
    if (answer === 'timeout') {
      const pick = await vscode.window.showWarningMessage(
        `Log Hub: the browser did not come back from ${host}.`,
        'Paste a code instead',
      );
      return pick ? this.askForCode(url) : null;
    }
    if (answer.error !== null) {
      void vscode.window.showInformationMessage(`Log Hub: signing in to ${host} was cancelled in the browser.`);
      return null;
    }
    if (answer.state !== state || answer.code === null) {
      void vscode.window.showErrorMessage('Log Hub: the browser answered with an unexpected sign-in response; try again.');
      return null;
    }
    return answer.code;
  }

  /** The paste fallback: the page shows the code (redirect `urn:loghub:paste`). */
  private async askForCode(url: string): Promise<string | null> {
    const code = await vscode.window.showInputBox({
      title: `Log Hub: sign in to ${new URL(url).host}`,
      prompt: 'Allow VS Code on the page that opened in your browser, then paste the code it shows.',
      password: true,
      ignoreFocusOut: true,
    });
    const trimmed = code?.trim() ?? '';
    return trimmed === '' ? null : trimmed;
  }

  /** A one-shot HTTP listener on 127.0.0.1 (random port) for the browser's redirect. */
  private listen(state: string): Promise<{ server: Server; redirect: string; result: Promise<Callback> }> {
    return new Promise((resolveListen, rejectListen) => {
      let deliver: (cb: Callback) => void = () => undefined;
      const result = new Promise<Callback>((resolve) => {
        deliver = resolve;
      });
      const server = createServer((req, res) => {
        const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404).end();
          return;
        }
        const cb: Callback = {
          code: reqUrl.searchParams.get('code'),
          state: reqUrl.searchParams.get('state'),
          error: reqUrl.searchParams.get('error'),
        };
        // A stray request (wrong state) does not end the wait: only the browser of this sign-in can.
        if (cb.state !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('This sign-in link is not the current one.'));
          return;
        }
        res
          .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
          .end(page(cb.error === null ? 'Signed in. Return to VS Code; you can close this tab.' : 'Sign-in cancelled. You can close this tab.'));
        deliver(cb);
      });
      server.once('error', rejectListen);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address === null || typeof address === 'string') {
          server.close();
          rejectListen(new Error('no port'));
          return;
        }
        resolveListen({ server, redirect: `http://127.0.0.1:${address.port}/callback`, result });
      });
    });
  }

  private async exchange(url: string, code: string, verifier: string, redirect: string): Promise<RemoteCredential> {
    const res = await fetch(`${url}/api/v1/vscode/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code, codeVerifier: verifier, redirectUri: redirect }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: 'manual',
    });
    const text = await res.text();
    // The answer is `{token, keyId, keyName, email}` — exactly a stored credential.
    const credential = res.ok ? parseCredential(text) : null;
    if (credential === null) {
      let message = `HTTP ${res.status}`;
      try {
        const body: unknown = JSON.parse(text);
        if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
          const m: unknown = Object.fromEntries(Object.entries(body)).message;
          if (typeof m === 'string' && m !== '') message = m;
        }
      } catch {
        // Not JSON: keep the status.
      }
      throw new Error(`Log Hub refused the sign-in: ${message}`);
    }
    return credential;
  }
}
