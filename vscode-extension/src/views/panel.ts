import * as vscode from 'vscode';
import { isRoutePath } from '../embed.ts';
import { FrameController, type FrameDeps } from './frame-view.ts';

export const PANEL_VIEW_TYPE = 'logHub.panel';
export const DEFAULT_PANEL_PATH = '/main';

/**
 * The Log Hub panel (FR-7): an editor-area webview that frames `<url>/#/<path>?embed=vscode&as=<email>`
 * with "Open this page in browser" in the editor title bar. One panel per window; opening another path reveals it there.
 */
export class LogHubPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;
  private readonly controller: FrameController;
  private readonly deps: FrameDeps;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(deps: FrameDeps) {
    this.deps = deps;
    this.controller = new FrameController(deps, 'panel', DEFAULT_PANEL_PATH);
    this.disposables.push(this.controller);
  }

  /** Opens (or reveals) the panel on a web UI route, e.g. `/repos/12`. */
  async open(path: string = DEFAULT_PANEL_PATH): Promise<void> {
    const route = isRoutePath(path) ? path : DEFAULT_PANEL_PATH;
    if (this.panel === null) {
      const panel = vscode.window.createWebviewPanel(
        PANEL_VIEW_TYPE,
        'Log Hub',
        { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [vscode.Uri.joinPath(this.deps.extensionUri, 'out', 'webview')],
        },
      );
      panel.iconPath = vscode.Uri.joinPath(this.deps.extensionUri, 'media', 'log-hub.svg');
      this.panel = panel;
      this.controller.attach(panel.webview);
      panel.onDidDispose(() => {
        this.panel = null;
        this.controller.detach();
      });
    } else {
      this.panel.reveal(undefined, false);
    }
    await this.controller.navigate(route);
  }

  /** The panel's route without the embed parameters, or `null` when no panel is open. */
  browserUrl(): string | null {
    return this.panel === null ? null : this.controller.browserUrl();
  }

  dispose(): void {
    this.panel?.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
