import * as vscode from 'vscode';
import { EXTENSION_API_VERSION, isEmail } from '../decisions.ts';
import type { Connector } from '../connect.ts';
import { DEFAULT_URL, type Detection, type Detector } from '../detect.ts';
import { prefillEmail } from '../identity.ts';
import { tryUpdateUnavailable, type Kit } from '../kit.ts';
import { DOCKER_REQUIRED_NOTE, KIT_BUSY_ELSEWHERE_NOTE, LATEST_UNKNOWN, NOT_MANAGED_NOTE, SIGN_IN_NOTE, TRY_UPDATE_NOTE, tildePath } from '../messages.ts';
import type { FolderInfo } from '../projects.ts';
import type { ReleaseChecker } from '../release.ts';
import { isLocalUrl, REMOTE_CAPABILITY, type RemoteAuth } from '../remote-auth.ts';
import type { ActiveSource, ServerList } from '../servers.ts';
import type { ExtensionState } from '../state.ts';

export const SERVERS_VIEW_ID = 'logHub.server';
/** Context key: an FR-0 email is stored (the view's welcome content asks for one until then). */
export const HAS_EMAIL_CONTEXT = 'logHub.hasEmail';

export { NOT_MANAGED_NOTE, SIGN_IN_NOTE, DOCKER_REQUIRED_NOTE } from '../messages.ts';

type Tone = 'done' | 'todo' | 'warn' | 'busy' | 'info';

/**
 * One row of the tree. A step shows a state (its icon) and, under it, the one action that moves
 * it on — an action row with a verb ("Install Log Hub…", "Connect demo"). Rare actions live in the
 * row's context menu (`contextValue` flags) and the view's title buttons.
 */
interface Row {
  key: string;
  label: string;
  description?: string;
  tooltip?: string;
  tone?: Tone;
  icon?: string;
  command?: vscode.Command;
  contextValue?: string;
  children?: Row[];
}

const TONE_ICON: Record<Tone, vscode.ThemeIcon> = {
  done: new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed')),
  todo: new vscode.ThemeIcon('circle-large-outline'),
  warn: new vscode.ThemeIcon('warning', new vscode.ThemeColor('editorWarning.foreground')),
  busy: new vscode.ThemeIcon('loading~spin'),
  info: new vscode.ThemeIcon('info'),
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Tooltip line: the server's VS Code API version against the one this extension knows. */
function apiLine(apiVersion: number): string {
  if (apiVersion < EXTENSION_API_VERSION) {
    return `VS Code API ${apiVersion} of ${EXTENSION_API_VERSION}: update this Log Hub for every extension feature`;
  }
  return `VS Code API ${apiVersion}`;
}

function portOf(url: string): string {
  try {
    const u = new URL(url);
    return u.port !== '' ? u.port : u.protocol === 'https:' ? '443' : '80';
  } catch {
    return url;
  }
}

function dockerLine(d: Detection): string {
  if (d.docker.engine === null) return 'Docker: not found or not running';
  const compose = d.docker.compose === null ? 'Compose v2 missing' : `Compose v${d.docker.compose.replace(/^v/, '')}`;
  return `Docker ${d.docker.engine} · ${compose}`;
}

const action = (key: string, label: string, icon: string, command: string, args: unknown[] = []): Row => ({
  key,
  label,
  icon,
  command: { command, title: label, arguments: args },
});

export interface ServerFacts {
  email: string | null;
  detection: Detection | null;
  checking: boolean;
  kit: ReturnType<Kit['activity']>;
  latestKnown: boolean;
  latestVersion: string | null;
  updateAvailable: boolean;
  folders: FolderInfo[] | null;
  opFor: (info: FolderInfo) => 'connect' | 'upgrade' | undefined;
  serverHookVersion: string | null;
  workspaceOpen: boolean;
  /** FR-12: the configured Log Hub is on another machine (token sign-in instead of identify). */
  remote: boolean;
}

const KIT_BUSY = { install: 'Installing…', update: 'Updating…', stop: 'Stopping…' } as const;

/** FR-12: the "Log Hub" step of a Log Hub on another machine — no install, update or Docker there. */
function remoteServerStep(d: Detection): Row {
  const base = { key: 'step:server', label: 'Log Hub' };
  const host = hostOf(d.url);
  const p = d.probe;
  if (p.state === 'not-found') {
    return { ...base, description: `not reachable at ${host}`, tone: 'warn', tooltip: `Nothing answers at ${d.url}.` };
  }
  if (p.state === 'foreign') {
    return { ...base, description: `not a Log Hub at ${host}`, tone: 'warn', tooltip: `Something other than Log Hub answers at ${d.url}.` };
  }
  const version = p.version ?? 'unknown version';
  const lines = [d.url, `Version ${version} · AUTH_MODE ${p.authMode}`, apiLine(p.apiVersion)];
  if (d.signedInAs !== null) {
    return {
      ...base,
      label: 'Log Hub is running',
      description: `version ${version}`,
      tone: 'done',
      tooltip: lines.join('\n'),
      contextValue: 'logHub.server canBrowser canPanel',
      children: [action('server:panel', 'Open Log Hub', 'window', 'logHub.openPanel')],
    };
  }
  if (!p.capabilities.includes(REMOTE_CAPABILITY)) {
    return {
      ...base,
      description: `version ${version} · cannot sign in VS Code`,
      tone: 'warn',
      tooltip: `${lines.join('\n')}\nThis Log Hub release has no VS Code sign-in; update it, or use it in the browser.`,
      contextValue: 'logHub.server canBrowser',
      children: [action('server:browser', 'Open in browser', 'globe', 'logHub.openInBrowser')],
    };
  }
  return { ...base, description: `version ${version}`, tone: 'info', tooltip: lines.join('\n'), contextValue: 'logHub.server canBrowser' };
}

/** FR-12: the sign-in step of a Log Hub on another machine (instead of "Your email"). */
function signInStep(d: Detection | null): Row {
  if (d !== null && d.signedInAs !== null) {
    return {
      key: 'step:signin',
      label: 'Signed in',
      description: d.signedInAs,
      tone: 'done',
      tooltip: 'VS Code signed in through your browser. Its token is kept in your OS keychain; revoke it with Sign out (right-click) or in My API Keys.',
      contextValue: 'logHub.signin canSignOut',
    };
  }
  return {
    key: 'step:signin',
    label: 'Sign in',
    description: 'not signed in',
    tone: 'todo',
    tooltip: 'Opens this Log Hub in your browser; sign in there and allow VS Code.',
    children: [action('signin:go', 'Sign in in the browser…', 'sign-in', 'logHub.signIn')],
  };
}

/** The "Log Hub" step: the local server's state and its one action. */
function serverStep(f: ServerFacts): Row {
  const d = f.detection;
  if (d !== null && f.remote) return remoteServerStep(d);
  const busy = f.kit.kind === 'here' ? KIT_BUSY[f.kit.op] : null;
  const kitIdle = f.kit.kind === 'idle';
  const base = { key: 'step:server', label: 'Log Hub' };
  if (d === null) return { ...base, description: 'checking…', tone: 'busy' };
  const children: Row[] = [];
  if (f.kit.kind === 'elsewhere') children.push({ key: 'server:elsewhere', label: KIT_BUSY_ELSEWHERE_NOTE, tone: 'info' });
  const p = d.probe;
  const details = [d.url, dockerLine(d)];
  if (p.state === 'not-found') {
    if (busy) return { ...base, description: busy, tone: 'busy', tooltip: details.join('\n'), children };
    if (d.actions.install) {
      children.push(action('server:install', 'Install Log Hub…', 'cloud-download', 'logHub.install'));
      return { ...base, description: `not found at ${hostOf(d.url)}`, tone: 'todo', tooltip: details.join('\n'), children };
    }
    const why = d.actions.note === 'docker-required' ? DOCKER_REQUIRED_NOTE : `Nothing answers at ${d.url}.`;
    children.push({ key: 'server:why', label: d.actions.note === 'docker-required' ? 'Docker with Compose v2 is required' : 'Nothing answers there', tooltip: why, tone: 'info' });
    return { ...base, description: `not found at ${hostOf(d.url)}`, tone: 'warn', tooltip: `${why}\n${details.join('\n')}`, children };
  }
  if (p.state === 'foreign') {
    return {
      ...base,
      description: `port ${portOf(d.url)} is used by something else`,
      tone: 'warn',
      tooltip: `Port ${portOf(d.url)} is in use by something else, so no Log Hub can be installed there.\n${details.join('\n')}`,
      children,
    };
  }
  const version = p.version ?? 'unknown version';
  if (!p.supported) {
    children.push(action('server:browser', 'Open in browser', 'globe', 'logHub.openInBrowser'));
    return { ...base, description: `uses sign-in · ${version}`, tone: 'warn', tooltip: SIGN_IN_NOTE, contextValue: 'logHub.server canBrowser', children };
  }
  const lines = [`${d.url}`, `Version ${version} · AUTH_MODE ${p.authMode}`, apiLine(p.apiVersion)];
  lines.push(f.latestKnown && f.latestVersion !== null ? `Latest release: ${f.latestVersion}` : `Latest release: ${LATEST_UNKNOWN}`);
  if (d.managed) lines.push(`Install folder ${tildePath(d.installDir)}`);
  lines.push(dockerLine(d));
  const flags = ['logHub.server', 'canBrowser', 'canPanel'];
  children.push(action('server:panel', 'Open Log Hub', 'window', 'logHub.openPanel'));
  if (f.updateAvailable && f.latestVersion !== null && kitIdle) {
    if (d.actions.update) children.push(action('server:update', `Update to ${f.latestVersion}…`, 'arrow-circle-up', 'logHub.update'));
    else if (d.tryUpdate?.kind === 'ok') children.push(action('server:update', `Try update to ${f.latestVersion}…`, 'arrow-circle-up', 'logHub.tryUpdate'));
  }
  if (d.actions.update && kitIdle) flags.push('canUpdate');
  if (!d.actions.update && d.tryUpdate?.kind === 'ok' && kitIdle) flags.push('canTryUpdate');
  if (d.actions.stop && kitIdle) flags.push('canStop');
  if (!d.managed) {
    const why = d.tryUpdate?.kind === 'ok' ? TRY_UPDATE_NOTE : `${NOT_MANAGED_NOTE} It cannot be updated from here: ${tryUpdateUnavailable(d.tryUpdate)}`;
    children.push({ key: 'server:outside', label: 'Installed outside VS Code', description: d.tryUpdate?.kind === 'ok' ? 'Try update works' : 'update it the way you installed it', tooltip: why, tone: 'info' });
  }
  return {
    ...base,
    label: busy ? 'Log Hub' : 'Log Hub is running',
    description: busy ?? `version ${version}`,
    tone: busy ? 'busy' : 'done',
    tooltip: lines.join('\n'),
    contextValue: flags.join(' '),
    children,
  };
}

const PROJECT_BUSY = { connect: 'connecting…', upgrade: 'upgrading the hook…' } as const;

/** One "Project" step per open folder: its connection and its one action (Connect / Upgrade). */
function projectStep(info: FolderInfo, f: ServerFacts, mode1: boolean): Row {
  const uri = info.folder.uri;
  const key = `step:project:${uri.toString()}`;
  const base = { key, label: `Project ${info.folder.name}` };
  const op = f.opFor(info);
  if (op) return { ...base, description: PROJECT_BUSY[op], tone: 'busy' };
  const hook = info.installedHookVersion ? `hook ${info.installedHookVersion}` : null;
  const children: Row[] = [];
  switch (info.state) {
    case 'connected':
      return {
        ...base,
        description: 'connected',
        tone: 'done',
        tooltip: `New Claude Code sessions in this folder upload to this Log Hub.${hook ? `\n${hook}` : ''}`,
        contextValue: mode1 ? 'logHub.project canReconnect' : 'logHub.project',
      };
    case 'older-hook':
      if (mode1) children.push(action(`project:upgrade:${uri.toString()}`, `Upgrade hook to ${f.serverHookVersion ?? 'the latest'}`, 'arrow-circle-up', 'logHub.upgradeHook', [uri]));
      return { ...base, description: 'older hook', tooltip: `${hook ?? 'hook ?'} → ${f.serverHookVersion ?? '?'} available`, tone: 'warn', contextValue: mode1 ? 'logHub.project canReconnect' : 'logHub.project', children };
    case 'other-server':
      if (mode1) children.push(action(`project:connect:${uri.toString()}`, 'Connect to this Log Hub…', 'plug', 'logHub.connectProject', [uri]));
      return { ...base, description: `uploads to ${info.serverUrl ?? 'another server'}`, tone: 'warn', children };
    case 'not-connected':
      if (info.gitRoot === null) return { ...base, description: 'not a git repository', tone: 'warn', tooltip: 'Connect needs the folder to be inside a git repository.' };
      if (mode1) children.push(action(`project:connect:${uri.toString()}`, `Connect ${info.folder.name}`, 'plug', 'logHub.connectProject', [uri]));
      return {
        ...base,
        description: mode1 ? 'not connected' : 'not connected · needs a running Log Hub',
        tone: 'todo',
        tooltip: 'Connect installs the Log Hub hook in this repository, so its Claude Code sessions are recorded.',
        children,
      };
  }
}

/** The "Local server" node and its steps (pure: everything it reads is in {@link ServerFacts}). */
export function localServerRow(f: ServerFacts): Row {
  const d = f.detection;
  const mode1 = d !== null && d.probe.state === 'found' && d.probe.supported;
  const email: Row = {
    key: 'step:email',
    label: 'Your email',
    description: f.email ?? 'not set',
    tone: f.email === null ? 'todo' : 'done',
    tooltip: 'Log Hub shows your own sessions and creates your projects’ API keys under this email. Click to change it.',
    command: { command: 'logHub.setEmail', title: 'Change email' },
  };
  const steps: Row[] = [f.remote ? signInStep(d) : email, serverStep(f)];
  if (!f.workspaceOpen) {
    steps.push({ ...action('step:nofolder', 'Open a project folder to connect it', 'folder-opened', 'workbench.action.files.openFolder'), tone: 'todo' });
  } else if (f.folders === null) {
    steps.push({ key: 'step:projects', label: 'Projects', description: 'checking…', tone: 'busy' });
  } else {
    for (const info of f.folders) steps.push(projectStep(info, f, mode1));
  }
  if (f.remote && d !== null) {
    const remoteStatus = f.checking
      ? 'checking…'
      : d.probe.state !== 'found'
        ? 'not reachable'
        : d.signedInAs !== null
          ? 'signed in'
          : 'not signed in';
    return {
      key: 'local',
      label: `Log Hub at ${hostOf(d.url)}`,
      description: remoteStatus,
      icon: 'remote',
      tooltip: d.url,
      contextValue: d.signedInAs !== null ? 'logHub.remote canSignOut' : 'logHub.remote',
      children: steps,
    };
  }
  const status =
    d === null || f.checking
      ? 'checking…'
      : d.probe.state === 'found'
        ? mode1
          ? `running · ${hostOf(d.url)}`
          : `sign-in · ${hostOf(d.url)}`
        : d.probe.state === 'foreign'
          ? 'port in use'
          : 'not found';
  return {
    key: 'local',
    label: 'Local server',
    description: status,
    icon: 'server-environment',
    tooltip: d?.url,
    contextValue: 'logHub.local',
    children: steps,
  };
}

/** Under the Log Hubs: the way to add another one. */
const ANOTHER_SERVER: Row = {
  key: 'another',
  label: 'Connect to another Log Hub…',
  icon: 'add',
  tooltip: 'Add a Log Hub at another address — on this computer, or on another machine (you sign in through the browser) — and switch this window to it.',
  command: { command: 'logHub.connectExisting', title: 'Connect to another Log Hub…' },
};

/** Why this window works with its Log Hub (the active row's tooltip). */
export const ACTIVE_SOURCE_NOTE: Record<ActiveSource, string> = {
  pinned: 'This window was switched to it by hand (remembered for this folder).',
  project: 'Chosen because this folder’s hook uploads to it.',
  settings: 'The default Log Hub (setting logHub.url).',
};

/** Facts of a Log Hub this window does not work with now (one collapsed row). */
export interface OtherServerFacts {
  url: string;
  signedIn: boolean;
  /** Open projects whose hook uploads there. */
  projects: string[];
}

/** A known Log Hub other than the active one: click to switch this window to it. */
export function otherServerRow(f: OtherServerFacts): Row {
  const local = f.url === DEFAULT_URL;
  const host = new URL(f.url).host;
  const parts = [f.projects.length > 0 ? `${f.projects.join(', ')} upload${f.projects.length === 1 ? 's' : ''} here` : null, isLocalUrl(f.url) ? null : f.signedIn ? 'signed in' : 'not signed in'];
  return {
    key: `server:${f.url}`,
    label: `Log Hub at ${host}`,
    description: parts.filter((p): p is string => p !== null).join(' · ') || 'click to switch',
    icon: local ? 'server-environment' : 'remote',
    tooltip: `${f.url}\nClick to switch this window to it. Other windows keep their own Log Hub.`,
    command: { command: 'logHub.switchServer', title: 'Switch to this Log Hub', arguments: [`server:${f.url}`] },
    contextValue: local ? 'logHub.otherServer' : 'logHub.otherServer canRemove',
  };
}

/**
 * The Servers view (bottom of the Log Hub container) as a native tree: "Local server" with its
 * steps — your email, the Log Hub itself, one row per open project — each with one plain action,
 * then "Connect to another Log Hub…". FR-0: until an email is stored the tree is empty and the
 * view's welcome content asks for it.
 */
export class ServersTreeProvider implements vscode.TreeDataProvider<string>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<string | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  readonly view: vscode.TreeView<string>;
  private readonly disposables: vscode.Disposable[] = [];
  private rows = new Map<string, Row>();
  private roots: Row[] = [];

  private readonly state: ExtensionState;
  private readonly detector: Detector;
  private readonly kit: Kit;
  private readonly releases: ReleaseChecker;
  private readonly connector: Connector;

  private readonly servers: ServerList;
  private readonly remote: RemoteAuth;

  constructor(state: ExtensionState, detector: Detector, kit: Kit, releases: ReleaseChecker, connector: Connector, servers: ServerList, remote: RemoteAuth) {
    this.servers = servers;
    this.remote = remote;
    this.state = state;
    this.detector = detector;
    this.kit = kit;
    this.releases = releases;
    this.connector = connector;
    this.view = vscode.window.createTreeView(SERVERS_VIEW_ID, { treeDataProvider: this });
    this.disposables.push(
      this.view,
      this.changed,
      connector.onDidChange(() => this.rebuild()),
      detector.onDidChange(() => this.rebuild()),
      servers.onDidChange(() => this.loadSignIns()),
      remote.onDidChange(() => this.rebuild()),
      kit.onDidChange(() => this.rebuild()),
      releases.onDidChange(() => this.rebuild()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.rebuild()),
      this.view.onDidChangeVisibility(() => {
        if (this.view.visible && this.state.getEmail() !== null) void this.detector.refresh();
      }),
    );
    this.rebuild();
    this.loadSignIns();
  }

  getTreeItem(key: string): vscode.TreeItem {
    const row = this.rows.get(key);
    if (!row) return new vscode.TreeItem(key);
    const item = new vscode.TreeItem(
      row.label,
      row.children && row.children.length > 0 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
    );
    item.id = row.key;
    item.description = row.description;
    item.tooltip = row.tooltip;
    item.iconPath = row.icon ? new vscode.ThemeIcon(row.icon) : row.tone ? TONE_ICON[row.tone] : undefined;
    item.command = row.command;
    item.contextValue = row.contextValue;
    // Screen readers (and tests) get the whole row: label, state and the tooltip's details.
    item.accessibilityInformation = { label: [row.label, row.description, row.tooltip].filter(Boolean).join(', ') };
    return item;
  }

  getChildren(key?: string): string[] {
    const list = key === undefined ? this.roots : (this.rows.get(key)?.children ?? []);
    return list.map((r) => r.key);
  }

  /** Rebuilds now, and again once the sign-ins of the known remote Log Hubs are read from the keychain. */
  private loadSignIns(): void {
    this.rebuild();
    const remotes = this.servers.known.filter((url) => !isLocalUrl(url));
    void Promise.all(remotes.map((url) => this.remote.load(url).catch(() => null))).then(() => this.rebuild());
  }

  /** The Log Hub of a server row (Switch / Remove); the active row is the one detected now. */
  urlOf(key: unknown): string | null {
    if (key === 'local') return this.detector.current?.url ?? this.servers.active;
    if (typeof key === 'string' && key.startsWith('server:')) return key.slice('server:'.length);
    return null;
  }

  /** The folder of a project row (its context menu's Reconnect). */
  folderOf(key: unknown): vscode.Uri | undefined {
    if (typeof key !== 'string' || !key.startsWith('step:project:')) return undefined;
    return vscode.Uri.parse(key.slice('step:project:'.length));
  }

  /** `logHub.setEmail`: an input box prefilled with the stored email (else the account / git one). */
  async editEmail(): Promise<void> {
    const stored = this.state.getEmail();
    const value = await vscode.window.showInputBox({
      title: 'Log Hub: your email',
      prompt: 'The email you use with Log Hub. It shows your own sessions and creates API keys for your projects; it stays in VS Code, never in a project.',
      value: await prefillEmail(stored),
      ignoreFocusOut: true,
      validateInput: (v) => (isEmail(v) ? null : 'Enter a valid email address.'),
    });
    if (value === undefined) return;
    await this.state.setEmail(value.trim());
    this.rebuild();
    void this.detector.refresh();
  }

  private rebuild(): void {
    const email = this.state.getEmail();
    const d0 = this.detector.current;
    // FR-12: a Log Hub on another machine needs no FR-0 email (the browser sign-in names the user).
    const remote = d0 !== null && !isLocalUrl(d0.url);
    void vscode.commands.executeCommand('setContext', HAS_EMAIL_CONTEXT, email !== null || remote);
    if (email === null && !remote) {
      this.roots = [];
    } else {
      const d = this.detector.current;
      const running = d && d.probe.state === 'found' ? d.probe.version : null;
      const availability = this.releases.availability(running);
      const latest = this.releases.current;
      const active = localServerRow({
          email,
          detection: d,
          checking: this.detector.busy && d === null,
          kit: this.kit.activity(),
          latestKnown: latest !== null && !latest.unknown,
          latestVersion: availability.latestVersion,
          updateAvailable: availability.available,
          folders: this.connector.folders,
          opFor: (info) => this.connector.opFor(info.folder),
          serverHookVersion: this.connector.serverHookVersion,
          workspaceOpen: (vscode.workspace.workspaceFolders ?? []).length > 0,
          remote,
        });
      const activeUrl = d?.url ?? this.servers.active;
      active.tooltip = [active.tooltip, ACTIVE_SOURCE_NOTE[this.servers.activeSource]].filter(Boolean).join('\n');
      if (activeUrl !== DEFAULT_URL) active.contextValue = `${active.contextValue ?? ''} canRemove`.trim();
      const others = this.servers.known
        .filter((url) => url !== activeUrl)
        .map((url) =>
          otherServerRow({ url, signedIn: this.remote.current(url) !== null, projects: this.servers.projectsOf(url, this.connector.folders) }),
        );
      this.roots = [active, ...others, ANOTHER_SERVER];
    }
    this.rows = new Map();
    const walk = (list: Row[]): void => {
      for (const r of list) {
        this.rows.set(r.key, r);
        if (r.children) walk(r.children);
      }
    };
    walk(this.roots);
    this.changed.fire(undefined);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
