import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { configuredUrl, type Detector } from '../detect.ts';
import { browserUrl, embedTarget, embedUrl, originOf, parseEmbedMessage, type EmbedMessage, type EmbedTarget } from '../embed.ts';
import { hhmm, type LiveMonitor } from '../live.ts';
import type { ReleaseChecker } from '../release.ts';
import type { RemoteAuth } from '../remote-auth.ts';
import { SIGN_IN_HERE_NOTE, SIGN_IN_NOTE } from '../messages.ts';
import { SessionError, type LogHubSession } from '../session.ts';
import type { ExtensionState } from '../state.ts';
import {
  FRAME_ACTIONS,
  type FrameButton,
  type FrameToHost,
  type FrameViewState,
} from '../webview/frame-protocol.ts';

export const NO_LOG_HUB = 'No local Log Hub found';
export const PANEL_TOO_OLD = 'This Log Hub is too old to show inside VS Code';

/** Which framing view a controller drives: the FR-7 panel, or the Sessions view (the web session list). */
export type FrameKind = 'panel' | 'sessions';

/** What the views share: the host services and where frame messages go. */
export interface FrameDeps {
  extensionUri: vscode.Uri;
  state: ExtensionState;
  detector: Detector;
  session: LogHubSession;
  monitor: LiveMonitor;
  releases: ReleaseChecker;
  log: vscode.OutputChannel;
  /** FR-12: the VS Code sign-in tokens (handed to a frame of a Log Hub signed in with one). */
  remote: RemoteAuth;
  /** A frame message whose origin is the configured one (`open` / `selection`). */
  onEmbedMessage: (msg: EmbedMessage) => void;
}

const FOCUS_SERVER: FrameButton = { action: 'focusServer', label: 'Open Servers', primary: true };

function notice(text: string, detail: string | null, buttons: FrameButton[]): FrameViewState {
  return { kind: 'notice', text, detail, buttons };
}

/**
 * What a Log Hub without `vscode-embed-1` can do about it: `update` when a newer release is out,
 * `wait` when the running one is already the latest release (no release supports it yet — an
 * Update button there would only say "Nothing to update"), `unknown` when the latest release is
 * not known (offline): Update stays, it checks again.
 */
export type TooOldAdvice = { kind: 'update'; latest: string } | { kind: 'wait'; latest: string } | { kind: 'unknown' };

export function tooOldAdvice(releases: ReleaseChecker, detector: Detector): TooOldAdvice {
  const d = detector.current;
  const running = d?.probe.state === 'found' ? d.probe.version : null;
  const availability = releases.availability(running);
  if (availability.latestVersion === null) return { kind: 'unknown' };
  return availability.available ? { kind: 'update', latest: availability.latestVersion } : { kind: 'wait', latest: availability.latestVersion };
}

const OPEN_IN_BROWSER: FrameButton = { action: 'openInBrowser', label: 'Open in browser', primary: false };

/** The notice of a target that shows no frame (requirements' wording). */
function noticeFor(target: Exclude<EmbedTarget, { kind: 'ready' }>, advice: TooOldAdvice): FrameViewState {
  switch (target.kind) {
    case 'no-email':
      return notice('Set your email in the Log Hub view first.', null, [FOCUS_SERVER]);
    case 'not-found':
      return notice(NO_LOG_HUB, null, [FOCUS_SERVER]);
    case 'sign-in':
      return target.canSignIn
        ? notice(SIGN_IN_HERE_NOTE, null, [{ action: 'signIn', label: 'Sign in…', primary: true }, OPEN_IN_BROWSER])
        : notice(SIGN_IN_NOTE, null, [{ ...OPEN_IN_BROWSER, primary: true }]);
    case 'too-old':
      if (advice.kind === 'wait') {
        return notice(
          PANEL_TOO_OLD,
          `${advice.latest} is the latest release and does not support it yet; a later release will. Open it in the browser meanwhile.`,
          [{ ...OPEN_IN_BROWSER, primary: true }],
        );
      }
      return notice(
        PANEL_TOO_OLD,
        advice.kind === 'update'
          ? `Log Hub ${advice.latest} is available. Update it to use the panel here, or open it in the browser.`
          : 'Update it to use the panel here, or open it in the browser.',
        [{ action: 'update', label: 'Update…', primary: true }, OPEN_IN_BROWSER],
      );
  }
}

function parseFromView(raw: unknown): FrameToHost | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const msg = Object.fromEntries(Object.entries(raw));
  switch (msg.type) {
    case 'ready':
      return { type: 'ready' };
    case 'action': {
      const action = FRAME_ACTIONS.find((a) => a === msg.action);
      return action ? { type: 'action', action } : null;
    }
    case 'frameMessage':
      return typeof msg.origin === 'string' ? { type: 'frameMessage', origin: msg.origin, data: msg.data } : null;
    default:
      return null;
  }
}

/**
 * Drives the framing webview of the panel. Before it loads a frame it signs in
 * with the FR-0 email (`POST /auth/identify`, which creates the user, so the frame's identity
 * hint finds it); in an auth mode other than `none`, or on a server without `vscode-embed-1`, it
 * shows a notice instead. While the Log Hub does not answer it keeps the last frame greyed out
 * under "offline since hh:mm"; {@link reload} loads it afresh (after a restart).
 */
export class FrameController implements vscode.Disposable {
  private webview: vscode.Webview | null = null;
  private cspOrigin: string | null = null;
  private readonly deps: FrameDeps;
  private readonly kind: FrameKind;
  private readonly webviewDisposables: vscode.Disposable[] = [];
  private readonly disposables: vscode.Disposable[] = [];
  /** The route the frame shows (`/embed/live`, or the panel's path). */
  private routePath: string;
  /** The src of the frame that is loaded, signed in for. */
  private loadedSrc: string | null = null;
  private generation = 0;
  private lastState: FrameViewState | null = null;
  private renderToken = 0;
  private lastLiveKey = '';
  /** Shown instead of the frame while set, though the server is ready (the Sessions view without a repository). */
  private blocked: { text: string; buttons: FrameButton[] } | null = null;

  constructor(deps: FrameDeps, kind: FrameKind, path: string) {
    this.deps = deps;
    this.kind = kind;
    this.routePath = path;
    this.disposables.push(
      deps.detector.onDidChange(() => void this.render(false)),
      deps.monitor.onDidChange((s) => {
        const key = s.kind === 'offline' ? `offline ${s.since.getTime()}` : s.kind;
        if (key === this.lastLiveKey) return;
        this.lastLiveKey = key;
        void this.render(false);
      }),
      deps.monitor.onDidRecover(() => void this.reload()),
      // The "too old" notice depends on whether a newer release is out.
      deps.releases.onDidChange(() => void this.render(false)),
    );
  }

  get path(): string {
    return this.routePath;
  }

  /** Attaches a (new) webview: its HTML, CSP and message handler. */
  attach(webview: vscode.Webview): void {
    for (const d of this.webviewDisposables.splice(0)) d.dispose();
    this.webview = webview;
    this.cspOrigin = null;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.deps.extensionUri, 'out', 'webview')],
    };
    this.setHtml(originOf(configuredUrl()));
    this.webviewDisposables.push(
      webview.onDidReceiveMessage((raw: unknown) => {
        const msg = parseFromView(raw);
        if (msg) void this.onMessage(msg);
      }),
    );
  }

  detach(): void {
    for (const d of this.webviewDisposables.splice(0)) d.dispose();
    this.webview = null;
    this.loadedSrc = null;
    this.lastState = null;
  }

  /** Shows another route (the panel); loads it afresh. */
  async navigate(path: string): Promise<void> {
    this.routePath = path;
    await this.render(true);
  }

  /**
   * A notice in place of the frame (`null` lifts it). The route is kept, so lifting it shows the
   * frame again; the server notices (sign-in, too old, no Log Hub) still come first.
   */
  async setBlocked(blocked: { text: string; buttons: FrameButton[] } | null): Promise<void> {
    const same = JSON.stringify(blocked) === JSON.stringify(this.blocked);
    this.blocked = blocked;
    if (!same) await this.render(false);
  }

  /** Signs in again and loads the frame afresh (Refresh, a server restart). */
  async reload(): Promise<void> {
    await this.render(true);
  }

  /** What "Open in browser" opens: the same route without the embed parameters. */
  browserUrl(): string {
    return browserUrl(this.deps.detector.current?.url ?? configuredUrl(), this.routePath);
  }

  private async onMessage(msg: FrameToHost): Promise<void> {
    switch (msg.type) {
      case 'ready':
        if (this.lastState) await this.post(this.lastState);
        else await this.render(false);
        return;
      case 'action':
        await this.runAction(msg.action);
        return;
      case 'frameMessage': {
        // The webview checked the sender; the host checks the origin again before it acts.
        if (msg.origin !== originOf(configuredUrl())) return;
        const embed = parseEmbedMessage(msg.data);
        if (embed) this.deps.onEmbedMessage(embed);
        return;
      }
    }
  }

  private async runAction(action: FrameButton['action']): Promise<void> {
    switch (action) {
      case 'openInBrowser':
        await vscode.env.openExternal(vscode.Uri.parse(this.browserUrl()));
        return;
      case 'update':
        await vscode.commands.executeCommand('logHub.update');
        return;
      case 'focusServer':
        await vscode.commands.executeCommand('logHub.server.focus');
        return;
      case 'signIn':
        await vscode.commands.executeCommand('logHub.signIn');
        return;
      case 'retry':
        void this.deps.detector.refresh();
        await this.reload();
        return;
    }
  }

  private async render(forceReload: boolean): Promise<void> {
    if (this.webview === null) return;
    const token = ++this.renderToken;
    const live = this.deps.monitor.live;
    const lastFrame = this.lastState?.kind === 'frame' ? this.lastState : null;
    // The server stopped answering: the last content stays, greyed out (FR-11), until it is back.
    if (live.kind === 'offline' && lastFrame !== null) {
      await this.post({ ...lastFrame, offlineSince: hhmm(live.since) });
      return;
    }
    const target = embedTarget(this.deps.detector.current, this.deps.state.getEmail());
    if (target.kind !== 'ready') {
      this.loadedSrc = null;
      await this.post(noticeFor(target, tooOldAdvice(this.deps.releases, this.deps.detector)));
      return;
    }
    if (this.blocked !== null) {
      this.loadedSrc = null;
      await this.post(notice(this.blocked.text, null, this.blocked.buttons));
      return;
    }
    const src = embedUrl(target.url, this.routePath, target.email, target.bearer);
    const frameToken = target.bearer ? (this.deps.remote.current(target.url)?.token ?? null) : null;
    if (forceReload || src !== this.loadedSrc || lastFrame === null) {
      try {
        // Identity first: the user exists (and its invitations are accepted) before the frame asks.
        // A token sign-in needs no identify (FR-12); the frame gets the token when it asks.
        if (!target.bearer) await this.deps.session.identify(target.url);
      } catch (error) {
        if (token !== this.renderToken) return;
        const message = error instanceof Error ? error.message : String(error);
        this.deps.log.appendLine(`[${new Date().toISOString()}] ${this.kind} frame: ${message}`);
        this.loadedSrc = null;
        const silent = error instanceof SessionError && error.status === null;
        await this.post(
          notice(silent ? `Log Hub at ${target.url} does not answer.` : `Log Hub could not sign you in as ${target.email}.`, message, [
            { action: 'retry', label: 'Retry', primary: true },
            { action: 'openInBrowser', label: 'Open in browser', primary: false },
          ]),
        );
        return;
      }
      if (token !== this.renderToken) return;
      const why = forceReload ? 'reload' : lastFrame === null ? 'first' : 'route';
      this.deps.log.appendLine(`[${new Date().toISOString()}] ${this.kind} frame: load (${why}) ${this.routePath}`);
      this.loadedSrc = src;
      this.generation++;
    }
    if (this.cspOrigin !== target.origin) this.setHtml(target.origin);
    await this.post({
      kind: 'frame',
      src,
      origin: target.origin,
      offlineSince: null,
      generation: this.generation,
      token: frameToken,
    });
  }

  private async post(state: FrameViewState): Promise<void> {
    this.lastState = state;
    if (this.webview === null) return;
    await this.webview.postMessage({ type: 'state', state });
  }

  /** The page's CSP allows frames from the configured origin only; a new origin needs a new page. */
  private setHtml(origin: string): void {
    const webview = this.webview;
    if (webview === null) return;
    this.cspOrigin = origin;
    const n = randomBytes(16).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(this.deps.extensionUri, 'out', 'webview', 'frame-host.js'));
    const frameSrc = /^https?:\/\/[^\s;'"]+$/.test(origin) ? origin : "'none'";
    webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${frameSrc}; style-src 'nonce-${n}'; script-src 'nonce-${n}' ${webview.cspSource};">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${n}">
  html, body, #root { height: 100%; margin: 0; padding: 0; }
  body { color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); overflow: hidden; }
  .muted { color: var(--vscode-descriptionForeground); }
  .notice { padding: 8px 12px; }
  .notice-text { font-weight: 600; }
  .buttons { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .btn { border: none; padding: 4px 10px; cursor: pointer; font: inherit; border-radius: 2px; }
  .btn.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  .btn.primary:hover { background: var(--vscode-button-hoverBackground); }
  .btn.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  .shell { display: flex; flex-direction: column; height: 100%; }
  .loading { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: var(--vscode-editor-background); color: var(--vscode-descriptionForeground); }
  .stage { position: relative; flex: 1; min-height: 0; }
  .loghub-frame { width: 100%; height: 100%; border: 0; display: block; background: #fff; }
  .veil { display: none; }
  .stall { position: absolute; inset: 0; padding: 8px 12px; background: var(--vscode-sideBar-background, var(--vscode-editor-background)); }
  .stage.offline .stall, .stage.offline .loading { display: none; }
  .stage.offline .loghub-frame { filter: grayscale(1); opacity: .45; pointer-events: none; }
  .stage.offline .veil { display: block; position: absolute; top: 8px; left: 50%; transform: translateX(-50%); padding: 4px 10px; border-radius: 3px; background: var(--vscode-editorWidget-background); color: var(--vscode-foreground); border: 1px solid var(--vscode-widget-border, transparent); }
</style>
<title>Log Hub</title>
</head>
<body data-loghub-view="${this.kind}">
<div id="root"></div>
<script nonce="${n}" src="${script.toString()}"></script>
</body>
</html>`;
  }

  dispose(): void {
    for (const d of this.webviewDisposables.splice(0)) d.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
