import type { RemoteAuth } from './remote-auth.ts';
import type { ExtensionState } from './state.ts';

const REQUEST_TIMEOUT_MS = 15_000;

/** A Log Hub API call that failed; `message` is the server's own message when it sent one. */
export class SessionError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null) {
    super(message);
    this.status = status;
  }
}

export interface ApiAnswer {
  status: number;
  body: unknown;
}

function serverMessage(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const message: unknown = Object.fromEntries(Object.entries(body)).message;
  if (typeof message === 'string' && message.trim() !== '') return message.trim();
  if (Array.isArray(message)) return message.filter((m) => typeof m === 'string').join('; ') || null;
  return null;
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (text === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** `name=value` of every `Set-Cookie` of a response, joined into one `Cookie` header value. */
function cookieHeader(res: Response): string | null {
  const pairs = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0].trim())
    .filter((c) => c.includes('='));
  return pairs.length > 0 ? pairs.join('; ') : null;
}

/**
 * The extension's own API calls. With a VS Code sign-in token for the URL's origin (FR-12: a Log
 * Hub on another machine) every call carries `Authorization: Bearer <token>`; a 401 then means the
 * token was revoked, and it is forgotten. Otherwise the local sign-in (`AUTH_MODE=none` only):
 * `POST /api/v1/auth/identify` with the FR-0 email, whose session cookie is kept in memory only —
 * never persisted — and re-identified once when the server answers 401.
 */
export class LogHubSession {
  private readonly state: ExtensionState;
  private readonly remote: RemoteAuth;
  private cookie: string | null = null;
  /** `<url> <email>` the cookie belongs to; a change of either drops it. */
  private cookieFor: string | null = null;

  constructor(state: ExtensionState, remote: RemoteAuth) {
    this.state = state;
    this.remote = remote;
  }

  private email(): string {
    const email = this.state.getEmail();
    if (email === null) throw new SessionError('set your email in the Log Hub view first', null);
    return email;
  }

  /** Signs in as the FR-0 email (creates the user when needed); keeps the session cookie in memory. */
  async identify(url: string): Promise<void> {
    const email = this.email();
    let res: Response;
    try {
      res = await fetch(`${url}/api/v1/auth/identify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'manual',
      });
    } catch (error) {
      throw new SessionError(`Log Hub at ${url} did not answer (${error instanceof Error ? error.message : String(error)})`, null);
    }
    const body = await readBody(res);
    if (!res.ok) {
      throw new SessionError(
        `could not sign in to Log Hub as ${email}: ${serverMessage(body) ?? `HTTP ${res.status}`}`,
        res.status,
      );
    }
    const cookie = cookieHeader(res);
    if (cookie === null) throw new SessionError('Log Hub signed you in but sent no session cookie', res.status);
    this.cookie = cookie;
    this.cookieFor = `${url} ${email}`;
  }

  /** One API call as the FR-0 user; identifies first when needed and once more on a 401. */
  async request(url: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<ApiAnswer> {
    const credential = this.remote.current(url);
    if (credential !== null) {
      const answer = await this.send(url, method, path, body, `Bearer ${credential.token}`);
      if (answer.status === 401) {
        await this.remote.forget(url);
        throw new SessionError(`the VS Code sign-in to ${new URL(url).host} is no longer valid — sign in again in Servers`, 401);
      }
      return answer;
    }
    if (this.cookie === null || this.cookieFor !== `${url} ${this.email()}`) await this.identify(url);
    let answer = await this.send(url, method, path, body);
    if (answer.status === 401) {
      await this.identify(url);
      answer = await this.send(url, method, path, body);
    }
    return answer;
  }

  private async send(url: string, method: 'GET' | 'POST', path: string, body: unknown, authorization?: string): Promise<ApiAnswer> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (authorization !== undefined) headers.Authorization = authorization;
    else if (this.cookie !== null) headers.Cookie = this.cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await fetch(`${url}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'manual',
      });
    } catch (error) {
      throw new SessionError(`Log Hub at ${url} did not answer (${error instanceof Error ? error.message : String(error)})`, null);
    }
    return { status: res.status, body: await readBody(res) };
  }

  /** The error to show for a non-2xx answer. */
  static failure(what: string, answer: ApiAnswer): SessionError {
    return new SessionError(`${what}: ${serverMessage(answer.body) ?? `HTTP ${answer.status}`}`, answer.status);
  }

  /** Forgets the in-memory cookie (e.g. after the email changed). */
  reset(): void {
    this.cookie = null;
    this.cookieFor = null;
  }
}
