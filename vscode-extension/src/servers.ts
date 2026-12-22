import * as vscode from 'vscode';
import { DEFAULT_URL, settingsUrl, setActiveServerUrl } from './detect.ts';
import { activeServer, knownServers, serverOrigin, type ActiveSource } from './decisions.ts';
import type { FolderInfo } from './projects.ts';

export { serverOrigin, type ActiveSource };

/** `globalState`: the Log Hubs the user added (origins), besides the local one. */
const KNOWN_KEY = 'logHub.servers';
/** `workspaceState`: the Log Hub this workspace was switched to by hand (an origin). */
const PINNED_KEY = 'logHub.activeServer';

/**
 * The list of Log Hubs the extension knows (Servers view) and which one this window works with.
 * Every window has its own active Log Hub; switching one window never moves another. The
 * detector, sessions and frames read it through `configuredUrl()`.
 */
export class ServerList implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly global: vscode.Memento;
  private readonly workspace: vscode.Memento;
  private projectServers: (string | null)[] = [];
  private activeNow: { url: string; source: ActiveSource };

  constructor(global: vscode.Memento, workspace: vscode.Memento) {
    this.global = global;
    this.workspace = workspace;
    this.activeNow = this.compute();
    setActiveServerUrl(this.activeNow.url);
  }

  get active(): string {
    return this.activeNow.url;
  }

  get activeSource(): ActiveSource {
    return this.activeNow.source;
  }

  /** The local Log Hub, the added ones and the active one. */
  get known(): string[] {
    return knownServers(DEFAULT_URL, this.added(), this.activeNow.url);
  }

  /** The origins whose hooks this window's projects upload to, for "uploads here" lines. */
  projectsOf(url: string, folders: readonly FolderInfo[] | null): string[] {
    return (folders ?? []).filter((f) => f.serverUrl !== null && serverOrigin(f.serverUrl) === url).map((f) => f.folder.name);
  }

  /** Adds a Log Hub to the list (all windows). */
  async add(url: string): Promise<void> {
    const origin = serverOrigin(url);
    if (origin === null || origin === DEFAULT_URL || this.added().includes(origin)) return;
    await this.global.update(KNOWN_KEY, [...this.added(), origin]);
    this.changed.fire();
  }

  /** Removes an added Log Hub from the list; if this window was switched to it, it falls back. */
  async remove(url: string): Promise<void> {
    const origin = serverOrigin(url);
    if (origin === null) return;
    await this.global.update(
      KNOWN_KEY,
      this.added().filter((u) => u !== origin),
    );
    if (this.workspace.get<string>(PINNED_KEY) === origin) await this.workspace.update(PINNED_KEY, undefined);
    this.recompute();
  }

  /** Switches this window to a Log Hub (kept for this workspace) and adds it to the list. */
  async switchTo(url: string): Promise<void> {
    const origin = serverOrigin(url);
    if (origin === null) return;
    await this.add(origin);
    await this.workspace.update(PINNED_KEY, origin);
    this.recompute();
  }

  /** The servers the open projects' hooks upload to (after a folder scan). */
  setProjects(folders: readonly FolderInfo[] | null): void {
    const next = (folders ?? []).map((f) => f.serverUrl);
    if (JSON.stringify(next) === JSON.stringify(this.projectServers)) return;
    this.projectServers = next;
    this.recompute();
  }

  /** The `logHub.url` setting changed. */
  settingsChanged(): void {
    this.recompute();
  }

  private added(): string[] {
    const raw = this.global.get<unknown>(KNOWN_KEY);
    if (!Array.isArray(raw)) return [];
    return raw.filter((u): u is string => typeof u === 'string').map((u) => serverOrigin(u)).filter((u): u is string => u !== null);
  }

  private compute(): { url: string; source: ActiveSource } {
    const pinned = this.workspace.get<string>(PINNED_KEY);
    return activeServer({
      pinned: typeof pinned === 'string' ? pinned : null,
      projectServers: this.projectServers,
      settings: settingsUrl(),
    });
  }

  private recompute(): void {
    this.activeNow = this.compute();
    setActiveServerUrl(this.activeNow.url);
    // The list may have changed even when the active one did not (add / remove).
    this.changed.fire();
  }

  dispose(): void {
    this.changed.dispose();
  }
}
