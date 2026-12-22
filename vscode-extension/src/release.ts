import * as vscode from 'vscode';
import { isReleaseCacheFresh, updateAvailability, type UpdateAvailability } from './decisions.ts';
import type { ExtensionState } from './state.ts';

/** Same endpoint as the server's `log-hub-release.constants.ts`. */
export const RELEASES_LATEST_API_URL = 'https://api.github.com/repos/DataArt/artisyn-log-hub/releases/latest';
/** Kit files of the latest release (`install.sh`, `install.ps1`). */
export const RELEASES_LATEST_DOWNLOAD_URL = 'https://github.com/DataArt/artisyn-log-hub/releases/latest/download';
const FETCH_TIMEOUT_MS = 10_000;
/** A failed check is not retried within this window, so an offline machine does not ask on every focus. */
const FAILURE_RETRY_MS = 60 * 60 * 1000;

export interface LatestRelease {
  /** `tag_name` of the latest release (e.g. `v5.6.0`), or `null` when unknown. */
  tag: string | null;
  /** `true` when the last check failed (offline, rate limit, unexpected answer). */
  unknown: boolean;
}

/**
 * The GitHub `releases/latest` check. The answer is cached in `globalState` for 24 h, so the
 * request runs at most once a day; a failure gives "latest version unknown".
 */
export class ReleaseChecker implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<LatestRelease>();
  readonly onDidChange = this.changed.event;
  private readonly state: ExtensionState;
  private running: Promise<LatestRelease> | null = null;
  private lastFailureAt = 0;
  private last: LatestRelease | null = null;

  constructor(state: ExtensionState) {
    this.state = state;
  }

  /** The last known answer without any network call (`null` before the first check this session). */
  get current(): LatestRelease | null {
    if (this.last) return this.last;
    const cache = this.state.getLatestRelease();
    if (cache && isReleaseCacheFresh(cache, new Date().toISOString())) {
      return { tag: cache.tag, unknown: cache.tag === null };
    }
    return null;
  }

  /** Update availability for a running version, from the last known answer. */
  availability(running: string | null): UpdateAvailability {
    return updateAvailability({ running, latestTag: this.current?.tag ?? null });
  }

  /** The latest release, from the cache when it is fresh, else from GitHub. Never throws. */
  ensure(): Promise<LatestRelease> {
    const cache = this.state.getLatestRelease();
    if (cache && cache.tag !== null && isReleaseCacheFresh(cache, new Date().toISOString())) {
      return Promise.resolve(this.remember({ tag: cache.tag, unknown: false }));
    }
    if (this.running) return this.running;
    if (Date.now() - this.lastFailureAt < FAILURE_RETRY_MS) {
      return Promise.resolve(this.remember({ tag: null, unknown: true }));
    }
    this.running = this.fetchLatest()
      .then(async (tag) => {
        if (tag === null) {
          this.lastFailureAt = Date.now();
          return this.remember({ tag: null, unknown: true });
        }
        await this.state.setLatestRelease({ tag, checkedAt: new Date().toISOString() });
        return this.remember({ tag, unknown: false });
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private remember(value: LatestRelease): LatestRelease {
    const changed = this.last === null || this.last.tag !== value.tag || this.last.unknown !== value.unknown;
    this.last = value;
    if (changed) this.changed.fire(value);
    return value;
  }

  private async fetchLatest(): Promise<string | null> {
    try {
      const res = await fetch(RELEASES_LATEST_API_URL, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'artisyn-log-hub-vscode' },
      });
      if (!res.ok) return null;
      const body: unknown = await res.json();
      if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
      const tag = Object.fromEntries(Object.entries(body)).tag_name;
      return typeof tag === 'string' && tag.trim() !== '' ? tag.trim() : null;
    } catch {
      return null;
    }
  }

  dispose(): void {
    this.changed.dispose();
  }
}
