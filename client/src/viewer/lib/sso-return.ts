/**
 * Where a single sign-on returns. The browser leaves the app for the identity provider and the
 * server sends it back to `/`, so the page the user asked for is kept in this tab's
 * `sessionStorage` until the index route reads it.
 */
const STORAGE_KEY = 'artisyn:ssoReturnPath';
const DEFAULT_PATH = '/main';

/**
 * Called right before leaving for the identity provider. The default page is not written: a retry
 * after a failed sign-in no longer knows the page and must keep the one already stored.
 */
export function rememberSsoReturnPath(path: string): void {
  if (path === DEFAULT_PATH) return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, path);
  } catch {
    // Storage is off: the sign-in ends on the default page.
  }
}

/** The remembered app path, or the default page. */
export function readSsoReturnPath(): string {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) ?? DEFAULT_PATH;
  } catch {
    return DEFAULT_PATH;
  }
}

export function clearSsoReturnPath(): void {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored either.
  }
}
