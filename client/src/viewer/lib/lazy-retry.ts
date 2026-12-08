import { lazy } from 'react';

/**
 * `React.lazy` whose chunk import survives a transient network failure.
 *
 * A code-split chunk can fail to load for reasons that have nothing to do with the app: the
 * browser aborts in-flight requests on a network change (`net::ERR_NETWORK_CHANGED` — Wi-Fi or
 * VPN switch, a container starting on the same Linux host), a proxy drops one request. Plain
 * `lazy()` then rejects for good and the router shows its bare "Unexpected Application Error".
 *
 * Here the import is retried after `RETRY_DELAYS_MS`; when every retry fails (Chromium may keep a
 * failed module fetch in its module map, so a retry inside the same page can fail at once), the
 * page reloads once — at most once per `RELOAD_GUARD_MS`, so a server that is really down shows
 * the error instead of a reload loop.
 */
const RETRY_DELAYS_MS = [500, 1500];
const RELOAD_GUARD_MS = 60_000;
const RELOAD_KEY = 'loghub.chunkReloadAt';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Whether a reload is allowed now, recording it when it is. Storage errors allow it once. */
function claimReload(now: number): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY));
    if (Number.isFinite(last) && now - last < RELOAD_GUARD_MS) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(now));
    return true;
  } catch {
    return true;
  }
}

/** Runs `factory`, retrying a rejected import, then reloading the page once as the last resort. */
export async function importWithRetry<T>(
  factory: () => Promise<T>,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await factory();
    } catch (err) {
      lastError = err;
      if (attempt < RETRY_DELAYS_MS.length)
        await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
  if (typeof window !== 'undefined' && claimReload(Date.now())) {
    window.location.reload();
    // The reload replaces the page; never settle, so the error boundary does not flash first.
    return new Promise<T>(() => {});
  }
  throw lastError;
}

/** Drop-in for `React.lazy` with `importWithRetry` around the chunk import. */
export const lazyWithRetry: typeof lazy = (factory) =>
  lazy(() => importWithRetry(factory));
