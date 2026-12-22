import type * as vscode from 'vscode';
import { isEmail, type ReleaseCache } from './decisions.ts';

/** `globalState` key of the FR-0 email (External surface: Extension global storage). */
export const EMAIL_KEY = 'logHub.email';
/** `globalState` key of the cached `releases/latest` answer, `{tag, checkedAt}`. */
export const LATEST_RELEASE_KEY = 'logHub.latestRelease';

/** The extension's persisted state. Holds no keys or secrets. */
export class ExtensionState {
  private readonly globalState: vscode.Memento;

  constructor(globalState: vscode.Memento) {
    this.globalState = globalState;
  }

  /** The stored FR-0 email, or `null` before the user has set one. */
  getEmail(): string | null {
    const value = this.globalState.get<unknown>(EMAIL_KEY);
    return typeof value === 'string' && isEmail(value) ? value : null;
  }

  async setEmail(email: string): Promise<void> {
    await this.globalState.update(EMAIL_KEY, email.trim());
  }

  /** The cached latest release, or `null` when nothing (or something malformed) is stored. */
  getLatestRelease(): ReleaseCache | null {
    const value = this.globalState.get<unknown>(LATEST_RELEASE_KEY);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const entry = Object.fromEntries(Object.entries(value));
    const tag = entry.tag;
    const checkedAt = entry.checkedAt;
    if (typeof checkedAt !== 'string') return null;
    if (tag !== null && typeof tag !== 'string') return null;
    return { tag, checkedAt };
  }

  async setLatestRelease(cache: ReleaseCache): Promise<void> {
    await this.globalState.update(LATEST_RELEASE_KEY, cache);
  }
}
