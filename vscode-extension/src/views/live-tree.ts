import * as vscode from 'vscode';
import type { Connector } from '../connect.ts';
import { windowLiveTree, type WindowLiveTree } from '../decisions.ts';
import type { Detector } from '../detect.ts';
import { embedTarget, type EmbedTarget } from '../embed.ts';
import { formatUsd, hhmm, LIVE_STATUS_POLL_MS, liveTooltip, type LiveMonitor, type LiveState } from '../live.ts';
import { SIGN_IN_NOTE } from '../messages.ts';
import type { ReleaseChecker } from '../release.ts';
import { SessionError, type LogHubSession } from '../session.ts';
import type { ExtensionState } from '../state.ts';
import { windowRepos } from '../view-sessions.ts';
import { tooOldAdvice } from './frame-view.ts';

export const LIVE_VIEW_ID = 'logHub.live';
/** The web UI's bare Live route (client `ROUTE.EMBED_LIVE`); `tree=0` drops its own tree pane. */
export const EMBED_LIVE_PATH = '/embed/live';
const OTEL_LIVE_PATH = '/api/v1/otel/live';

export const NO_LOG_HUB = 'No local Log Hub found';
export const LIVE_TOO_OLD = 'Update Log Hub to see Live here';
/** No email yet: a running Log Hub must not read as "not found". */
export const NO_EMAIL_NOTE = 'Set your email in Servers to see Live here.';
/** The running Log Hub is the latest release and no release has `vscode-embed-1` yet. */
export const LIVE_NOT_RELEASED = 'Live here needs a later Log Hub release';
export const NO_CONNECTED_REPO = 'No project in this window is connected to Log Hub. Connect one in Servers, or open Log Hub in the browser for everything.';
/** A folder is connected but its repository has no session on the server yet (it appears with the first one). */
export const NO_SESSIONS_YET = 'Connected. Sessions show up here once Claude Code runs in this folder.';
export const NOTHING_LIVE_HERE = "Nothing is live in this window's repositories. Open Log Hub in the browser for everything.";

/**
 * The message line of a native view (Live, Sessions) when the panel frame cannot be shown:
 * no email, sign-in, an older server (`tooOldAdvice`) or no Log Hub. `what` ends the email note.
 */
export function frameNotice(target: Exclude<EmbedTarget, { kind: 'ready' }>, releases: ReleaseChecker, detector: Detector, what: string): string {
  switch (target.kind) {
    case 'no-email':
      return `Set your email in Servers to see ${what} here.`;
    case 'sign-in':
      return target.canSignIn ? 'This Log Hub uses sign-in. Sign in to it in Servers to see it here.' : SIGN_IN_NOTE;
    case 'too-old': {
      const advice = tooOldAdvice(releases, detector);
      return advice.kind === 'wait' ? `${LIVE_NOT_RELEASED} (${advice.latest} is the latest).` : LIVE_TOO_OLD;
    }
    default:
      return `${NO_LOG_HUB}. Set it up in Servers.`;
  }
}

/** The editor route of one Live node: its view and details, without the web UI's tree. */
export function liveNodePath(key: string): string {
  return `${EMBED_LIVE_PATH}?live=${encodeURIComponent(key)}&tree=0`;
}

/** The node fields the tree shows (a subset of the web UI's `OtelLiveNode`). */
export interface LiveNode {
  key: string;
  type: string;
  parentKey: string | null;
  label: string;
  live: boolean;
  repoId: number | null;
  costUsd: number;
  liveSessions: number;
  liveAgents: number;
}

function parseNode(raw: unknown): LiveNode | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = Object.fromEntries(Object.entries(raw));
  if (typeof o.key !== 'string' || typeof o.type !== 'string' || typeof o.label !== 'string') return null;
  const totals = typeof o.totals === 'object' && o.totals !== null ? Object.fromEntries(Object.entries(o.totals)) : {};
  const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : 0);
  return {
    key: o.key,
    type: o.type,
    parentKey: typeof o.parentKey === 'string' ? o.parentKey : null,
    label: o.label,
    live: o.live === true,
    repoId: typeof o.repoId === 'number' ? o.repoId : null,
    costUsd: num(totals.costUsdMicros) / 1_000_000,
    liveSessions: num(totals.liveSessions),
    liveAgents: num(totals.liveAgents),
  };
}

/** `GET /api/v1/otel/live` → its `nodes`; `null` for an answer without a node list. */
export function parseLiveNodes(body: unknown): LiveNode[] | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const nodes: unknown = Object.fromEntries(Object.entries(body)).nodes;
  if (!Array.isArray(nodes)) return null;
  return nodes.map(parseNode).filter((n): n is LiveNode => n !== null);
}

const ICONS: Record<string, string> = { repo: 'repo', session: 'comment-discussion', agent: 'hubot' };

/**
 * A short row label for the narrow side bar (the full one is the tooltip): a repository by its
 * name (the last path segment of its URL), a session of the FR-0 user without the leading
 * `<email> · ` the server puts before its prompt excerpt.
 */
export function shortLabel(n: LiveNode, email: string | null): string {
  if (n.type === 'repo') {
    const name = n.label.replace(/[/\\]+$/, '').replace(/\.git$/, '').split(/[/\\]/).pop();
    return name && name.trim() !== '' ? name : n.label;
  }
  if (n.type === 'session' && email !== null) {
    const prefix = `${email} · `;
    if (n.label.toLowerCase().startsWith(prefix.toLowerCase())) return n.label.slice(prefix.length) || n.label;
  }
  return n.label;
}

/**
 * The Live view (FR-11) as a native VS Code tree: the live nodes of this window's repositories
 * only (`windowLiveTree`), repositories at the top. A click opens the node's view and details in
 * the Log Hub panel (`#/embed/live?live=<key>&tree=0`). It polls `GET /api/v1/otel/live` every
 * 10 s, only while the view is visible, the window focused and a Mode 1 Log Hub detected; the
 * badge comes from the {@link LiveMonitor}. While the server is down the last tree stays under
 * "offline since hh:mm". Everything else (other repositories, teams) is one click away in the
 * browser (the view's title button).
 */
export class LiveTreeProvider implements vscode.TreeDataProvider<string>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<string | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  readonly view: vscode.TreeView<string>;
  private readonly disposables: vscode.Disposable[] = [];
  private nodes = new Map<string, LiveNode>();
  private tree: WindowLiveTree = { roots: [], children: {} };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private loading = false;
  private notice: string | null = null;
  /** Repository id → the name of the window folder it is open in (the row label, as in Sessions). */
  private repoNames = new Map<number, string>();
  /** The repository of the node selected last ("View Claude Sessions"). */
  selectedRepoId: number | null = null;

  private readonly detector: Detector;
  private readonly connector: Connector;
  private readonly session: LogHubSession;
  private readonly state: ExtensionState;
  private readonly monitor: LiveMonitor;
  private readonly releases: ReleaseChecker;
  private readonly log: vscode.OutputChannel;

  constructor(
    detector: Detector,
    connector: Connector,
    session: LogHubSession,
    state: ExtensionState,
    monitor: LiveMonitor,
    releases: ReleaseChecker,
    log: vscode.OutputChannel,
  ) {
    this.detector = detector;
    this.connector = connector;
    this.session = session;
    this.state = state;
    this.monitor = monitor;
    this.releases = releases;
    this.log = log;
    this.view = vscode.window.createTreeView(LIVE_VIEW_ID, { treeDataProvider: this, showCollapseAll: true });
    this.disposables.push(
      this.view,
      this.changed,
      this.view.onDidChangeVisibility(() => this.schedule(0)),
      this.view.onDidChangeSelection((e) => {
        const key = e.selection[0];
        this.selectedRepoId = key ? (this.nodes.get(key)?.repoId ?? null) : null;
      }),
      vscode.window.onDidChangeWindowState((s) => {
        if (s.focused) this.schedule(0);
      }),
      detector.onDidChange(() => this.schedule(0)),
      releases.onDidChange(() => this.schedule(0)),
      connector.onDidChange(() => this.schedule(0)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.schedule(0)),
      monitor.onDidChange((s) => {
        this.setBadge(s);
        this.render();
      }),
      monitor.onDidRecover(() => this.schedule(0)),
    );
    this.setBadge(monitor.live);
    this.schedule(0);
  }

  getTreeItem(key: string): vscode.TreeItem {
    const n = this.nodes.get(key);
    const kids = this.tree.children[key] ?? [];
    const folderName = n && n.type === 'repo' && n.repoId !== null ? this.repoNames.get(n.repoId) : undefined;
    const item = new vscode.TreeItem(
      folderName ?? (n ? shortLabel(n, this.state.getEmail()) : key),
      kids.length === 0 ? vscode.TreeItemCollapsibleState.None : vscode.TreeItemCollapsibleState.Expanded,
    );
    item.id = key;
    if (n) {
      item.description = formatUsd(n.costUsd);
      item.iconPath = n.live
        ? new vscode.ThemeIcon(ICONS[n.type] ?? 'circle-filled', new vscode.ThemeColor('testing.iconPassed'))
        : new vscode.ThemeIcon(ICONS[n.type] ?? 'circle-outline');
      item.tooltip = `${n.label}\n${n.live ? 'Live' : 'Ended'} · ${n.liveSessions} live sessions · ${n.liveAgents} agents · ${formatUsd(n.costUsd)}`;
      item.contextValue = `logHub.live.${n.type}`;
      item.command = { command: 'logHub.live.openNode', title: 'Open in Log Hub', arguments: [key] };
    }
    return item;
  }

  getChildren(key?: string): string[] {
    return key === undefined ? this.tree.roots : (this.tree.children[key] ?? []);
  }

  getParent(key: string): string | undefined {
    const parent = this.nodes.get(key)?.parentKey ?? null;
    return parent !== null && this.nodes.has(parent) && !this.tree.roots.includes(key) ? parent : undefined;
  }

  /** `logHub.live.refresh`: fetch now. */
  refresh(): void {
    this.schedule(0);
  }

  private mayPoll(): boolean {
    return this.view.visible && vscode.window.state.focused;
  }

  private schedule(delayMs: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.mayPoll()) return;
    this.timer = setTimeout(() => void this.load(), delayMs);
  }

  private async load(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    try {
      const d = this.detector.current ?? (await this.detector.refresh());
      const target = embedTarget(d, this.state.getEmail());
      if (target.kind !== 'ready') {
        // The server stopped answering (the detection now says "not found"): keep the last tree
        // under "offline since" until it is back.
        if (this.monitor.live.kind === 'offline') return;
        this.notice = frameNotice(target, this.releases, this.detector, 'Live');
        this.setTree([], []);
        return;
      }
      const repos = await windowRepos(this.detector, this.connector, this.session, this.log);
      this.repoNames = new Map(repos.map((r) => [r.id, r.name]));
      const repoIds = repos.map((r) => r.id);
      if (repoIds.length === 0) {
        const anyConnected = (this.connector.folders ?? []).some((i) => i.state === 'connected' || i.state === 'older-hook');
        this.notice = anyConnected ? NO_SESSIONS_YET : NO_CONNECTED_REPO;
        this.setTree([], []);
        return;
      }
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const answer = await this.session.request(target.url, 'GET', `${OTEL_LIVE_PATH}?tz=${encodeURIComponent(tz)}`);
      const nodes = answer.status >= 200 && answer.status <= 299 ? parseLiveNodes(answer.body) : null;
      if (nodes === null) {
        this.log.appendLine(`[${new Date().toISOString()}] live tree: ${OTEL_LIVE_PATH} answered HTTP ${answer.status}`);
        this.notice = `Log Hub could not list live sessions (HTTP ${answer.status}).`;
        this.setTree([], []);
        return;
      }
      this.notice = null;
      this.setTree(nodes, repoIds);
    } catch (error) {
      // Offline: the last tree stays; the monitor's state puts "offline since" on it.
      if (!(error instanceof SessionError && error.status === null)) {
        this.log.appendLine(`[${new Date().toISOString()}] live tree: ${error instanceof Error ? error.message : String(error)}`);
      }
    } finally {
      this.loading = false;
      this.render();
      this.schedule(LIVE_STATUS_POLL_MS);
    }
  }

  private setTree(nodes: LiveNode[], repoIds: number[]): void {
    this.nodes = new Map(nodes.map((n) => [n.key, n]));
    this.tree = windowLiveTree(nodes, repoIds);
    this.changed.fire(undefined);
  }

  private render(): void {
    const live: LiveState = this.monitor.live;
    if (live.kind === 'offline') {
      this.view.message = `Offline since ${hhmm(live.since)} — showing the last data.`;
      return;
    }
    if (this.notice !== null) this.view.message = this.notice;
    else this.view.message = this.tree.roots.length === 0 ? NOTHING_LIVE_HERE : undefined;
  }

  private setBadge(s: LiveState): void {
    const f = s.kind === 'online' ? s.figures : null;
    this.view.badge = f !== null && f.live && f.liveSessions > 0 ? { value: f.liveSessions, tooltip: liveTooltip(f) } : undefined;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    for (const d of this.disposables) d.dispose();
  }
}
