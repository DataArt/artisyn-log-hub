import * as vscode from 'vscode';
import { Connector } from './connect.ts';
import { DEFAULT_URL, Detector, type Detection } from './detect.ts';
import { Kit } from './kit.ts';
import { LiveMonitor } from './live.ts';
import { LATEST_UNKNOWN, NOT_MANAGED_NOTE, SIGN_IN_NOTE } from './messages.ts';
import { ReleaseChecker } from './release.ts';
import { isLocalUrl, REMOTE_CAPABILITY, RemoteAuth } from './remote-auth.ts';
import { LogHubSession } from './session.ts';
import { ServerList, serverOrigin } from './servers.ts';
import { ExtensionState } from './state.ts';
import type { EmbedMessage } from './embed.ts';
import { viewSessionsPath } from './view-sessions.ts';
import type { FrameDeps } from './views/frame-view.ts';
import { liveNodePath, LiveTreeProvider } from './views/live-tree.ts';
import { LogHubPanel } from './views/panel.ts';
import { ServersTreeProvider } from './views/servers-tree.ts';
import { SessionsViewProvider } from './views/sessions-view.ts';

/** FR-5 status: version, up/down, the latest release (or "latest version unknown"). */
function statusText(d: Detection, releases: ReleaseChecker): string {
  const p = d.probe;
  if (p.state === 'not-found') return `Log Hub is down: nothing answers at ${d.url}.`;
  if (p.state === 'foreign') return `Something other than Log Hub answers at ${d.url}.`;
  const parts = [`Log Hub ${p.version ?? '(version unknown)'} is up at ${d.url} (AUTH_MODE ${p.authMode}).`];
  if (!p.supported) {
    parts.push(SIGN_IN_NOTE);
    return parts.join(' ');
  }
  const latest = releases.current;
  const availability = releases.availability(p.version);
  if (latest === null || latest.unknown || availability.latestVersion === null) parts.push(`Update: ${LATEST_UNKNOWN}.`);
  else if (availability.available) parts.push(`Log Hub ${availability.latestVersion} is available.`);
  else parts.push(`Latest release: ${availability.latestVersion}.`);
  if (!d.managed) parts.push(NOT_MANAGED_NOTE);
  return parts.join(' ');
}

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('Log Hub');
  const state = new ExtensionState(context.globalState);
  // First: every other service reads this window's Log Hub through configuredUrl().
  const servers = new ServerList(context.globalState, context.workspaceState);
  const remote = new RemoteAuth(context.secrets, log);
  const detector = new Detector(log, remote);
  const releases = new ReleaseChecker(state);
  const kit = new Kit(context.globalStorageUri.fsPath, log, detector, releases);
  const session = new LogHubSession(state, remote);
  const connector = new Connector(log, detector, session);
  const serversTree = new ServersTreeProvider(state, detector, kit, releases, connector, servers, remote);
  const monitor = new LiveMonitor(detector, session, state);

  // FR-11: the repository of the node selected last — in the Live tree or in a node opened in the
  // panel ("View Claude Sessions").
  let selectedRepoId: number | null = null;
  // A link clicked in the Live frame opens in the panel (the frame never navigates itself).
  const onEmbedMessage = (msg: EmbedMessage): void => {
    if (msg.type === 'selection') selectedRepoId = msg.repoId;
    else void panel.open(msg.path);
  };
  const frameDeps: FrameDeps = { extensionUri: context.extensionUri, state, detector, session, monitor, releases, log, remote, onEmbedMessage };
  const panel = new LogHubPanel(frameDeps);
  const liveTree = new LiveTreeProvider(detector, connector, session, state, monitor, releases, log);
  const sessionsView = new SessionsViewProvider(frameDeps, connector);

  // FR-6: one notification per running → latest pair and session; the view keeps the banner.
  const notified = new Set<string>();
  const offerUpdate = (): void => {
    const d = detector.current;
    if (!d || d.probe.state !== 'found' || !d.probe.supported) return;
    const running = d.probe.version;
    const availability = releases.availability(running);
    if (!availability.available || availability.latestVersion === null) return;
    const key = `${running ?? ''}->${availability.latestVersion}`;
    if (notified.has(key)) return;
    notified.add(key);
    const text = `Log Hub ${availability.latestVersion} is available (running ${running ?? 'unknown'}).`;
    if (d.actions.update) {
      void vscode.window.showInformationMessage(text, 'Update…').then((pick) => {
        if (pick) void vscode.commands.executeCommand('logHub.update');
      });
    } else if (d.tryUpdate?.kind === 'ok') {
      void vscode.window.showInformationMessage(`${text} ${NOT_MANAGED_NOTE}`, 'Try update…').then((pick) => {
        if (pick) void vscode.commands.executeCommand('logHub.tryUpdate');
      });
    } else {
      void vscode.window.showInformationMessage(`${text} ${NOT_MANAGED_NOTE}`);
    }
  };

  context.subscriptions.push(
    log,
    detector,
    releases,
    kit,
    connector,
    serversTree,
    monitor,
    panel,
    liveTree,
    sessionsView,
    liveTree.view.onDidChangeSelection(() => {
      selectedRepoId = liveTree.selectedRepoId;
    }),
    vscode.commands.registerCommand('logHub.live.openNode', (key?: unknown) => {
      if (typeof key === 'string' && key !== '') void panel.open(liveNodePath(key));
    }),
    vscode.commands.registerCommand('logHub.openPanel', (path?: unknown) =>
      panel.open(typeof path === 'string' ? path : undefined),
    ),
    vscode.commands.registerCommand('logHub.viewClaudeSessions', async () => {
      const path = await viewSessionsPath(detector, connector, session, selectedRepoId, log);
      await panel.open(path);
    }),
    vscode.commands.registerCommand('logHub.live.refresh', async () => {
      await detector.refresh();
      monitor.pollNow();
      liveTree.refresh();
    }),
    vscode.commands.registerCommand('logHub.live.togglePause', () => {
      const paused = monitor.togglePause();
      void vscode.window.showInformationMessage(
        paused ? 'Log Hub: the Live badge is paused.' : 'Log Hub: the Live badge is on again.',
      );
    }),
    vscode.commands.registerCommand('logHub.setEmail', () => serversTree.editEmail()),
    vscode.commands.registerCommand('logHub.sessions.refresh', async () => {
      await detector.refresh();
      await sessionsView.refresh();
    }),
    vscode.commands.registerCommand('logHub.server.refresh', async () => {
      await detector.refresh();
      await connector.refresh();
    }),
    vscode.commands.registerCommand('logHub.server.reconnect', (key?: unknown) => {
      const uri = serversTree.folderOf(key);
      if (uri) void connector.connect(uri);
    }),
    vscode.commands.registerCommand('logHub.connectExisting', () => connectExisting(log, remote, servers)),
    vscode.commands.registerCommand('logHub.signIn', async () => {
      const url = detector.current?.url ?? (await detector.refresh()).url;
      await signInTo(url, log, remote);
    }),
    vscode.commands.registerCommand('logHub.signOut', async () => {
      const url = detector.current?.url ?? (await detector.refresh()).url;
      const host = new URL(url).host;
      const pick = await vscode.window.showWarningMessage(
        `Sign VS Code out of ${host}?`,
        { modal: true, detail: 'Its token is revoked on the server and removed from your OS keychain. Hooks of connected projects keep uploading.' },
        'Sign out',
      );
      if (pick !== 'Sign out') return;
      await remote.signOut(url);
    }),
    remote,
    // A stored or forgotten sign-in changes what the views can show.
    remote.onDidChange(() => void detector.refresh()),
    vscode.commands.registerCommand('logHub.status', async () => {
      const d = await detector.refresh();
      if (d.probe.state === 'found' && d.probe.supported) await releases.ensure();
      void vscode.window.showInformationMessage(statusText(d, releases));
    }),
    vscode.commands.registerCommand('logHub.openInBrowser', async () => {
      const url = detector.current?.url ?? (await detector.refresh()).url;
      await vscode.env.openExternal(vscode.Uri.parse(url));
    }),
    // The panel's editor title button: the page the panel shows, without the embed parameters.
    vscode.commands.registerCommand('logHub.panel.openInBrowser', async () => {
      const url = panel.browserUrl() ?? detector.current?.url ?? (await detector.refresh()).url;
      await vscode.env.openExternal(vscode.Uri.parse(url));
    }),
    vscode.commands.registerCommand('logHub.install', () => kit.install()),
    vscode.commands.registerCommand('logHub.update', () => kit.update()),
    vscode.commands.registerCommand('logHub.tryUpdate', () => kit.tryUpdate()),
    vscode.commands.registerCommand('logHub.stop', () => kit.stop()),
    vscode.commands.registerCommand('logHub.connectProject', (target?: unknown) => connector.connect(target)),
    vscode.commands.registerCommand('logHub.upgradeHook', (target?: unknown) => connector.upgrade(target)),
    // The release check (24 h cache) follows every detection of a Mode 1 Log Hub.
    detector.onDidChange((d) => {
      if (d.probe.state === 'found' && d.probe.supported) void releases.ensure().then(offerUpdate);
    }),
    releases.onDidChange(offerUpdate),
    // Detection on window focus (FR-1); there is no timer.
    vscode.window.onDidChangeWindowState((s) => {
      if (s.focused) void detector.refresh();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('logHub.url')) servers.settingsChanged();
    }),
    servers,
    // A switch (or the projects' own server, on opening a folder) moves this window to another Log Hub.
    servers.onDidChange(() => {
      if (detector.current?.url !== servers.active) void detector.refresh();
    }),
    connector.onDidChange(() => servers.setProjects(connector.folders)),
    vscode.commands.registerCommand('logHub.switchServer', async (arg?: unknown) => {
      const target = typeof arg === 'string' ? serversTree.urlOf(arg) ?? serverOrigin(arg) : await pickServer(servers);
      if (target === null || target === undefined) return;
      if (!isLocalUrl(target) && (await remote.load(target)) === null && !(await signInTo(target, log, remote))) return;
      await servers.switchTo(target);
    }),
    vscode.commands.registerCommand('logHub.removeServer', async (arg?: unknown) => {
      const target = typeof arg === 'string' ? serversTree.urlOf(arg) : null;
      if (target === null || target === DEFAULT_URL) return;
      const host = new URL(target).host;
      const pick = await vscode.window.showWarningMessage(
        `Remove ${host} from the list of Log Hubs?`,
        { modal: true, detail: 'VS Code also signs out of it (its token is revoked). Projects that upload there keep uploading.' },
        'Remove',
      );
      if (pick !== 'Remove') return;
      if ((await remote.load(target)) !== null) await remote.signOut(target);
      await servers.remove(target);
    }),
  );
  // Detection on activation (FR-1).
  void detector.refresh();
  // First start (no email yet): one hint that the extension is there, else nothing says so.
  if (state.getEmail() === null && !context.globalState.get<boolean>(WELCOME_SHOWN_KEY)) {
    void context.globalState.update(WELCOME_SHOWN_KEY, true);
    void vscode.window
      .showInformationMessage('Log Hub is installed. Open the Log Hub view to set it up for this window.', 'Open Log Hub')
      .then((choice) => {
        if (choice === 'Open Log Hub') void vscode.commands.executeCommand('logHub.server.focus');
      });
  }
}

/**
 * FR-12: signs in to a Log Hub on another machine through the browser and makes it the one the
 * extension works with (`logHub.url`). A server without the `vscode-remote-1` capability is
 * offered in the browser instead. Returns whether VS Code is signed in afterwards.
 */
async function signInTo(url: string, log: vscode.OutputChannel, remote: RemoteAuth): Promise<boolean> {
  const host = new URL(url).host;
  let capabilities: string[] = [];
  let version: string | null = null;
  try {
    const res = await fetch(`${url}/health/version`, { signal: AbortSignal.timeout(10_000), redirect: 'manual' });
    const body: unknown = res.ok ? await res.json() : null;
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
      const info = Object.fromEntries(Object.entries(body));
      if (Array.isArray(info.capabilities)) capabilities = info.capabilities.filter((c): c is string => typeof c === 'string');
      if (typeof info.version === 'string') version = info.version;
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`Log Hub: nothing answers at ${url} (${error instanceof Error ? error.message : String(error)}).`);
    return false;
  }
  if (!capabilities.includes(REMOTE_CAPABILITY)) {
    log.appendLine(`Sign in to ${host}: Log Hub ${version ?? '(version unknown)'} has no ${REMOTE_CAPABILITY}`);
    const pick = await vscode.window.showWarningMessage(
      `Log Hub ${version ?? ''} at ${host} cannot sign in VS Code yet — update that Log Hub to a release with VS Code sign-in. Open it in the browser meanwhile?`,
      'Open in browser',
    );
    if (pick) await vscode.env.openExternal(vscode.Uri.parse(url));
    return false;
  }
  try {
    const credential = await remote.signIn(url);
    if (credential === null) return false;
    void vscode.window.showInformationMessage(`Log Hub: signed in to ${host} as ${credential.email}.`);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.appendLine(`Sign in to ${host} failed: ${message}`);
    void vscode.window.showErrorMessage(`Log Hub: ${message}`);
    return false;
  }
}

/**
 * "Connect to another Log Hub…": a Log Hub at another address becomes the one the extension works
 * with (`logHub.url`). On this computer it is used through identify, as the local one; on another
 * machine VS Code signs in through the browser first (FR-12).
 */
async function connectExisting(log: vscode.OutputChannel, remote: RemoteAuth, servers: ServerList): Promise<void> {
  const current = servers.active;
  const value = await vscode.window.showInputBox({
    title: 'Log Hub: add a Log Hub',
    prompt: `The address of a Log Hub, e.g. http://10.0.0.5:5003 (the local one is ${DEFAULT_URL}). On another machine you sign in through your browser.`,
    value: current,
    ignoreFocusOut: true,
    validateInput: (v) => {
      try {
        const u = new URL(v.trim());
        return u.protocol === 'http:' || u.protocol === 'https:' ? null : 'Enter an http:// or https:// address.';
      } catch {
        return 'Enter an address such as http://localhost:5003.';
      }
    },
  });
  if (value === undefined) return;
  const url = new URL(value.trim());
  const clean = `${url.protocol}//${url.host}`;
  if (!isLocalUrl(clean)) {
    // Signed in already (an earlier sign-in kept in the keychain), or sign in now.
    const signed = (await remote.load(clean)) !== null || (await signInTo(clean, log, remote));
    if (!signed) return;
  }
  // Into the list, and this window switches to it; other windows keep theirs.
  await servers.switchTo(clean);
}

/** "Switch Log Hub…": a quick pick of the known Log Hubs, the active one marked. */
async function pickServer(servers: ServerList): Promise<string | undefined> {
  const items = servers.known.map((url) => ({
    label: url === DEFAULT_URL ? 'Local server' : `Log Hub at ${new URL(url).host}`,
    description: url === servers.active ? `${url} · this window` : url,
    url,
  }));
  const pick = await vscode.window.showQuickPick(items, { title: 'Log Hub: switch this window to', placeHolder: 'Each window keeps its own Log Hub' });
  return pick?.url;
}

/** `globalState` flag: the first-start hint was shown once. */
const WELCOME_SHOWN_KEY = 'logHub.welcomeShown';

export function deactivate(): void {}
