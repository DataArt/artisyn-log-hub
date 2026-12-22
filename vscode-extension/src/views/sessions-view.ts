import * as vscode from 'vscode';
import type { Connector } from '../connect.ts';
import type { Detector } from '../detect.ts';
import { SESSIONS_CAPABILITY } from '../decisions.ts';
import { embedTarget } from '../embed.ts';
import { SESSIONS_TOO_OLD_NOTE } from '../messages.ts';
import type { LogHubSession } from '../session.ts';
import type { ExtensionState } from '../state.ts';
import { windowRepos, type WindowRepo } from '../view-sessions.ts';
import { FrameController, type FrameDeps } from './frame-view.ts';
import { NO_CONNECTED_REPO, NO_SESSIONS_YET } from './live-tree.ts';

export const SESSIONS_VIEW_ID = 'logHub.sessions';
/** The bare web session list (client `EmbedSessionsPage`). */
export const EMBED_SESSIONS_ROUTE = '/embed/sessions';

/**
 * `/embed/sessions?repo=<id>&name=<name>…` for the window's repositories, in folder order: the
 * page shows the first and a select for the others.
 */
export function embedSessionsPath(repos: readonly WindowRepo[]): string {
  const query = new URLSearchParams();
  for (const r of repos) query.append('repo', String(r.id));
  for (const r of repos) query.append('name', r.name);
  return `${EMBED_SESSIONS_ROUTE}?${query.toString()}`;
}

/**
 * The Sessions view: a webview that frames the web UI's own session list of this window's
 * repositories (`#/embed/sessions`) — its view modes and its tag, attribute, user and date filters,
 * the same as on the server. Clicking a session posts `open`; the extension opens it in the Log Hub
 * panel without the left panes (`panes=0`). Without a connected repository it shows the same notice
 * as the Live view; server notices (sign-in, too old, no Log Hub) come from the frame controller.
 */
export class SessionsViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  private readonly controller: FrameController;
  private readonly disposables: vscode.Disposable[] = [];
  private view: vscode.WebviewView | null = null;
  private updating = false;
  private again = false;

  private readonly deps: FrameDeps;
  private readonly connector: Connector;
  private readonly detector: Detector;
  private readonly session: LogHubSession;
  private readonly state: ExtensionState;

  constructor(deps: FrameDeps, connector: Connector) {
    this.deps = deps;
    this.connector = connector;
    this.detector = deps.detector;
    this.session = deps.session;
    this.state = deps.state;
    this.controller = new FrameController(deps, 'sessions', EMBED_SESSIONS_ROUTE);
    this.disposables.push(
      this.controller,
      vscode.window.registerWebviewViewProvider(SESSIONS_VIEW_ID, this, { webviewOptions: { retainContextWhenHidden: true } }),
      this.detector.onDidChange(() => void this.update()),
      connector.onDidChange(() => void this.update()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.update()),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    // Until the repositories are known the frame would load the list of none.
    void this.controller.setBlocked({ text: 'Loading sessions…', buttons: [] });
    this.controller.attach(view.webview);
    view.onDidDispose(() => {
      this.view = null;
      this.controller.detach();
    });
    void this.update();
  }

  /** "Refresh sessions": signs in again and loads the list afresh. */
  async refresh(): Promise<void> {
    await this.controller.reload();
  }

  /** Works out the window's repositories and points the frame at their list. */
  private async update(): Promise<void> {
    if (this.view === null) return;
    if (this.updating) {
      this.again = true;
      return;
    }
    this.updating = true;
    try {
      do {
        this.again = false;
        const d = this.detector.current ?? (await this.detector.refresh());
        // A server notice (sign-in, no Log Hub, too old) is the controller's; it needs no repositories.
        if (embedTarget(d, this.state.getEmail()).kind !== 'ready') {
          await this.controller.setBlocked(null);
          continue;
        }
        const repos = await windowRepos(this.detector, this.connector, this.session, this.deps.log);
        if (repos.length === 0) {
          const anyConnected = (this.connector.folders ?? []).some((i) => i.state === 'connected' || i.state === 'older-hook');
          await this.controller.setBlocked({
            text: anyConnected ? NO_SESSIONS_YET : NO_CONNECTED_REPO,
            buttons: [{ action: 'focusServer', label: 'Open Servers', primary: true }],
          });
          continue;
        }
        // A Log Hub older than the framed list would show its whole app here: say so instead, with
        // the repository page behind Open in browser (the notice first, so no frame loads).
        if (d.probe.state === 'found' && !d.probe.capabilities.includes(SESSIONS_CAPABILITY)) {
          await this.controller.setBlocked({
            text: SESSIONS_TOO_OLD_NOTE,
            buttons: [{ action: 'openInBrowser', label: 'Open in browser', primary: true }],
          });
          const browserPath = `/repos/${repos[0].id}`;
          if (browserPath !== this.controller.path) await this.controller.navigate(browserPath);
          continue;
        }
        // The route first (behind a notice, if one is up), then the notice lifts: one frame load.
        const path = embedSessionsPath(repos);
        if (path !== this.controller.path) await this.controller.navigate(path);
        await this.controller.setBlocked(null);
      } while (this.again);
    } catch (error) {
      this.deps.log.appendLine(`[${new Date().toISOString()}] sessions view: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.updating = false;
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
