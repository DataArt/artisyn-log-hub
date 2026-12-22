/**
 * Embed mode of the SPA (2026-12-19 vscode-extension, "Embed contract between the client and the
 * extension"). The Log Hub VS Code extension frames the app with `embed=vscode&as=<email>` in the
 * hash query (`#/embed/live?embed=vscode&as=a@b.c`). Both are read ONCE at boot and kept for the
 * life of the page: in-app navigation drops them from the URL, embed mode stays.
 *
 * - `as` is the identity hint: a boot-time `fetch` wrapper adds `X-LogHub-Identify-As: <email>` to
 *   every same-origin request, because a session cookie never sticks inside a VS Code webview
 *   frame. The header name is a registered twin of the server's `IDENTIFY_AS_HEADER`
 *   (`server/src/auth/identify-hint.middleware.ts`; `twins-and-cross-cutting-rules.md`).
 * - `auth=bearer` (a Log Hub on another machine, FR-12): the frame asks its parent for the VS Code
 *   sign-in token (`auth-request`), and the parent posts it back to this origin only. The token is
 *   never in a URL; the `fetch` wrapper holds same-origin requests until it arrives (at most
 *   {@link BEARER_WAIT_MS}) and adds `Authorization: Bearer <token>`.
 * - Frame → parent messages go through `postEmbedMessage` and carry only paths and ids.
 *
 * Without `embed=vscode` nothing here changes the app: no header, no message.
 */

/** Twin of the server's `IDENTIFY_AS_HEADER`. */
export const IDENTIFY_AS_HEADER = 'X-LogHub-Identify-As';

/** The only embedder this release knows. */
export const EMBED_VSCODE = 'vscode';

export interface EmbedParams {
  /** `embed=vscode` was in the hash at boot. */
  embedded: boolean;
  /** The identity hint (`as=<email>`); null without embed mode or when absent / blank. */
  identifyAs: string | null;
  /** `auth=bearer`: requests carry the VS Code token the parent posts (remote Log Hub, FR-12). */
  bearer: boolean;
}

const NOT_EMBEDDED: EmbedParams = {
  embedded: false,
  identifyAs: null,
  bearer: false,
};

/** How long requests wait for the parent's token before they go out without one. */
export const BEARER_WAIT_MS = 15_000;

/** Reads the embed parameters from a location hash (`#/path?embed=vscode&as=…`). */
export function parseEmbedParams(hash: string): EmbedParams {
  const q = hash.indexOf('?');
  if (q < 0) return NOT_EMBEDDED;
  const params = new URLSearchParams(hash.slice(q + 1));
  if (params.get('embed') !== EMBED_VSCODE) return NOT_EMBEDDED;
  const as = params.get('as')?.trim() ?? '';
  return {
    embedded: true,
    identifyAs: as === '' ? null : as,
    bearer: params.get('auth') === 'bearer',
  };
}

let bootParams: EmbedParams = NOT_EMBEDDED;

/** The embed parameters read at boot (`installEmbedMode`). */
export function embedParams(): EmbedParams {
  return bootParams;
}

export function isEmbedMode(): boolean {
  return bootParams.embedded;
}

function isSameOrigin(input: RequestInfo | URL): boolean {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  try {
    return new URL(raw, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Reads the embed parameters from the current hash and, with an identity hint, wraps
 * `window.fetch` so every same-origin request carries `X-LogHub-Identify-As`. Called once, first
 * thing in `main.tsx`, before any request.
 */
export function installEmbedMode(): void {
  bootParams = parseEmbedParams(window.location.hash);
  if (bootParams.bearer) {
    installBearer();
    return;
  }
  const email = bootParams.identifyAs;
  if (email === null) return;
  wrapFetch(() => Promise.resolve([IDENTIFY_AS_HEADER, email]));
}

/** Wraps `window.fetch` so every same-origin request carries the header `header()` resolves to. */
function wrapFetch(header: () => Promise<[string, string] | null>): void {
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!isSameOrigin(input)) return original(input, init);
    const pair = await header();
    if (pair === null) return original(input, init);
    const [name, value] = pair;
    if (input instanceof Request) {
      const req = new Request(input, init);
      if (!req.headers.has(name)) req.headers.set(name, value);
      return original(req);
    }
    const headers = new Headers(init?.headers);
    if (!headers.has(name)) headers.set(name, value);
    return original(input, { ...init, headers });
  };
}

/** The token in a parent → frame `{source: 'loghub-host', type: 'auth', token}` message, or null. */
export function parseHostAuth(data: unknown): string | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data))
    return null;
  const msg: Record<string, unknown> = Object.fromEntries(Object.entries(data));
  if (msg.source !== 'loghub-host' || msg.type !== 'auth') return null;
  return typeof msg.token === 'string' && /^\S{6,512}$/.test(msg.token)
    ? msg.token
    : null;
}

function installBearer(): void {
  let token: string | null = null;
  const arrived = new Promise<void>((resolve) => {
    window.addEventListener('message', (event: MessageEvent) => {
      // Only the frame's own parent (the extension's webview page) may hand the token over.
      if (event.source !== window.parent) return;
      const t = parseHostAuth(event.data);
      if (t === null) return;
      token = t;
      resolve();
    });
    window.setTimeout(resolve, BEARER_WAIT_MS);
  });
  if (window.parent !== window) {
    window.parent.postMessage({ source: 'loghub', type: 'auth-request' }, '*');
  }
  wrapFetch(async () => {
    await arrived;
    return token === null ? null : ['Authorization', `Bearer ${token}`];
  });
}

/**
 * `panes=0` in the route's query (embed mode only): the extension lists repositories and sessions
 * in its own views and frames one session, so the app drops its top nav, left nav, repository
 * header and tab bar and the session list column. The repository view's own URL updates copy the query, so it survives tab switches.
 */
export const EMBED_PANES_PARAM = 'panes';

/** Whether this route hides the side panes (`panes=0`, honoured only in embed mode). */
export function embedPanesHidden(search: URLSearchParams): boolean {
  return bootParams.embedded && search.get(EMBED_PANES_PARAM) === '0';
}

/** Frame → parent messages of the embed contract: paths and ids only. */
export type EmbedMessage =
  /** The SPA booted and rendered (posted once): the host stops waiting and drops its "did not load" notice. */
  | { type: 'ready' }
  | { type: 'open'; path: string }
  | { type: 'selection'; repoId: number | null };

/** Posts an embed-contract message to the parent frame; a no-op outside embed mode or a frame. */
export function postEmbedMessage(msg: EmbedMessage): void {
  if (!bootParams.embedded || window.parent === window) return;
  window.parent.postMessage({ source: 'loghub', ...msg }, '*');
}
