import * as vscode from 'vscode';
import type { Detection, Detector } from './detect.ts';
import { run, runStreaming } from './exec.ts';
import { gitTopLevel } from './git.ts';
import { LastErrorLine } from './kit.ts';
import { SIGN_IN_NOTE } from './messages.ts';
import { scanFolder, scanFolders, type FolderInfo } from './projects.ts';
import { LogHubSession, SessionError } from './session.ts';

export type ProjectOp = 'connect' | 'upgrade';

export const NODE_REQUIRED_NOTE = 'Node.js is required: Connect runs the Log Hub hook installer with npx.';
const NAME_CONFLICT_TRIES = 9;
const INSTALLER_INPUT = 'y\n';

/** A failed Connect / Upgrade step: `message` is the line the one failure notification shows. */
class ConnectFailure extends Error {}

/** How to start `npx <args>` without a shell: directly, or through `cmd.exe /s /c "…"` on Windows (npx is a `.cmd` there). */
function npxCommand(args: string[]): { file: string; args: string[]; verbatim: boolean } {
  if (process.platform !== 'win32') return { file: 'npx', args, verbatim: false };
  for (const arg of args) {
    // Inside cmd's double quotes only `"` and `%` (and line breaks) still mean something.
    if (/["%\r\n]/.test(arg)) throw new ConnectFailure(`cannot pass ${JSON.stringify(arg)} to npx: it holds " or %`);
  }
  const line = ['npx', ...args.map((a) => `"${a}"`)].join(' ');
  return { file: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
}

async function npxAvailable(): Promise<boolean> {
  const cmd = npxCommand(['--version']);
  const result = await run(cmd.file, cmd.args, { timeoutMs: 30_000, windowsVerbatimArguments: cmd.verbatim });
  return result.ok && result.stdout.trim() !== '';
}

async function installerVersion(url: string): Promise<string | null> {
  try {
    const res = await fetch(`${url}/static/installer-version.json`, {
      signal: AbortSignal.timeout(5_000),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
    const version: unknown = Object.fromEntries(Object.entries(body)).version;
    return typeof version === 'string' && version.trim() !== '' ? version.trim() : null;
  } catch {
    return null;
  }
}

function folderOf(target: unknown): vscode.WorkspaceFolder | undefined {
  const uri = target instanceof vscode.Uri ? target : typeof target === 'string' ? vscode.Uri.parse(target) : null;
  if (uri === null) return undefined;
  return (vscode.workspace.workspaceFolders ?? []).find((f) => f.uri.toString() === uri.toString());
}

/**
 * Connect (FR-8) and the hook upgrade (FR-6c) of this window's workspace folders, and their
 * connection state for the Servers view. Both run the hook installer the
 * server serves, with npx, in the folder's git root; the installer writes the hook config. A new
 * API key exists only in memory while it is handed to the installer: the extension persists none.
 */
export class Connector implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly log: vscode.OutputChannel;
  private readonly detector: Detector;
  private readonly session: LogHubSession;
  private readonly disposables: vscode.Disposable[] = [];
  private infos: FolderInfo[] | null = null;
  private hookVersion: string | null = null;
  private readonly ops = new Map<string, ProjectOp>();
  private scanning: Promise<FolderInfo[]> | null = null;
  private rescan = false;
  /** The server version seen by the last scan; a change means the server was updated (FR-6c). */
  private lastServerVersion: string | null = null;
  private serverUpdated = false;
  private readonly offered = new Set<string>();

  constructor(log: vscode.OutputChannel, detector: Detector, session: LogHubSession) {
    this.log = log;
    this.detector = detector;
    this.session = session;
    this.disposables.push(
      detector.onDidChange(() => void this.refresh()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.refresh()),
    );
  }

  /** The last scan of this window's folders (`null` before the first one finished). */
  get folders(): FolderInfo[] | null {
    return this.infos;
  }

  /** The server's hook version (`installer-version.json`) from the last scan. */
  get serverHookVersion(): string | null {
    return this.hookVersion;
  }

  /** What runs on a folder right now. */
  opFor(folder: vscode.WorkspaceFolder): ProjectOp | undefined {
    return this.ops.get(folder.uri.toString());
  }

  /** Re-reads every folder's state (on every detection, folder change and after each run). */
  refresh(): Promise<FolderInfo[]> {
    if (this.scanning) {
      this.rescan = true;
      return this.scanning;
    }
    this.scanning = this.scan().finally(() => {
      this.scanning = null;
      if (this.rescan) {
        this.rescan = false;
        void this.refresh();
      }
    });
    return this.scanning;
  }

  private async scan(): Promise<FolderInfo[]> {
    const d = this.detector.current;
    const url = d?.url ?? '';
    const mode1 = d !== null && d.probe.state === 'found' && d.probe.supported;
    const version = d !== null && d.probe.state === 'found' ? d.probe.version : null;
    if (mode1 && version !== null) {
      if (this.lastServerVersion !== null && this.lastServerVersion !== version) this.serverUpdated = true;
      this.lastServerVersion = version;
    }
    this.hookVersion = mode1 ? await installerVersion(url) : null;
    this.infos = await scanFolders(url, this.hookVersion);
    this.changed.fire();
    if (mode1 && this.serverUpdated) {
      this.serverUpdated = false;
      this.offerUpgrade(this.infos);
    }
    return this.infos;
  }

  /** FR-6c: after a server update, one notification naming every folder whose hook is now older. */
  private offerUpgrade(infos: FolderInfo[]): void {
    const older = infos.filter((i) => i.state === 'older-hook' && !this.offered.has(`${i.folder.uri.toString()} ${this.hookVersion ?? ''}`));
    if (older.length === 0) return;
    for (const i of older) this.offered.add(`${i.folder.uri.toString()} ${this.hookVersion ?? ''}`);
    const names = older.map((i) => i.folder.name).join(', ');
    void vscode.window
      .showInformationMessage(
        `Log Hub was updated: the hook in ${names} is older than the server's hook ${this.hookVersion ?? ''}.`,
        'Upgrade hook',
      )
      .then(async (pick) => {
        if (pick !== 'Upgrade hook') return;
        for (const i of older) await this.upgrade(i.folder);
      });
  }

  // -------------------------------------------------------------------------------------------
  // Connect (FR-8)
  // -------------------------------------------------------------------------------------------

  async connect(target?: unknown): Promise<void> {
    const folder = await this.pickFolder(target, 'Connect which folder to Log Hub?');
    if (!folder || this.refuseWhileBusy(folder)) return;
    const d = await this.ready();
    if (!d) return;
    if (!(await npxAvailable())) {
      void vscode.window.showWarningMessage(NODE_REQUIRED_NOTE);
      return;
    }
    const gitRoot = await gitTopLevel(folder.uri.fsPath);
    if (gitRoot === null) {
      void vscode.window.showWarningMessage(`Log Hub: Connect needs a git repository — ${folder.name} is not inside one.`);
      return;
    }
    const hookVersion = await installerVersion(d.url);
    const info = await scanFolder(folder, d.url, hookVersion);
    if (info.state === 'other-server') {
      const choice = await vscode.window.showWarningMessage(
        `Switch ${folder.name} to this Log Hub?`,
        {
          modal: true,
          detail: `Its hook uploads to ${info.serverUrl ?? 'another server'} now. Connect points it at ${d.url} with a new API key; from then on its sessions go to this Log Hub, not the other one.`,
        },
        'Switch',
      );
      if (choice !== 'Switch') return;
    }
    // The hook starts collecting the moment it is installed, so the data collection notice comes
    // first: the web UI shows it (and records the consent) in the panel, or in the browser for a
    // Log Hub without the embed contract. Connect again after accepting it.
    if (!(await this.noticeAccepted(d.url))) {
      if (d.probe.state === 'found' && d.probe.embed) await vscode.commands.executeCommand('logHub.openPanel');
      else await vscode.commands.executeCommand('logHub.openInBrowser');
      const where = d.probe.state === 'found' && d.probe.embed ? 'in the Log Hub panel' : 'in Log Hub in the browser';
      const choice = await vscode.window.showInformationMessage(
        `Log Hub: read and accept the data collection notice ${where} first — Connect installs a hook that records your Claude Code sessions.`,
        'Connect now',
      );
      if (choice === 'Connect now') await this.connect(folder);
      return;
    }
    // A first connect or a switch makes a key; a re-connect passes none, so the installer keeps the existing one.
    const needsKey = info.state === 'other-server' || info.state === 'not-connected' || !info.hasApiKey;
    await this.exclusive(folder, 'connect', async (progress) => {
      let key: string | null = null;
      if (needsKey) {
        progress.report({ message: 'creating an API key…' });
        key = await this.createKey(d.url, folder.name);
      }
      progress.report({ message: 'running the hook installer…' });
      const args = [installerUrl(d.url, hookVersion), 'install', '--server-url', d.url];
      if (key !== null) args.push('--api-key', key);
      args.push('--otel-traces=yes', '--otel-existing=keep');
      await this.runInstaller(args, gitRoot, key);
      void vscode.window.showInformationMessage(
        `Log Hub: ${folder.name} is connected to ${d.url}. New Claude Code sessions in it upload to this Log Hub.`,
      );
    });
  }

  /** `POST /api/v1/api-keys {name: "vscode-<folder>"}` as the FR-0 user; a taken name gets a `-2`, `-3`… suffix. */
  private async createKey(url: string, folderName: string): Promise<string> {
    const base = `vscode-${folderName}`;
    try {
      for (let i = 1; i <= NAME_CONFLICT_TRIES; i++) {
        const name = i === 1 ? base : `${base}-${i}`;
        const answer = await this.session.request(url, 'POST', '/api/v1/api-keys', { name });
        if (answer.status === 409) continue;
        if (answer.status < 200 || answer.status > 299) throw LogHubSession.failure('could not create an API key', answer);
        const key = keyOf(answer.body);
        if (key === null) throw new ConnectFailure('Log Hub created an API key but did not return it');
        this.log.appendLine(`Created the API key "${name}" for ${folderName}.`);
        return key;
      }
    } catch (error) {
      if (error instanceof SessionError) throw new ConnectFailure(error.message);
      throw error;
    }
    throw new ConnectFailure(`could not create an API key: the names ${base} … ${base}-${NAME_CONFLICT_TRIES} are all taken`);
  }

  // -------------------------------------------------------------------------------------------
  // Hook upgrade (FR-6c)
  // -------------------------------------------------------------------------------------------

  async upgrade(target?: unknown): Promise<void> {
    const folder = await this.pickFolder(target, 'Upgrade the Log Hub hook in which folder?');
    if (!folder || this.refuseWhileBusy(folder)) return;
    const d = await this.ready();
    if (!d) return;
    if (!(await npxAvailable())) {
      void vscode.window.showWarningMessage(NODE_REQUIRED_NOTE);
      return;
    }
    const gitRoot = await gitTopLevel(folder.uri.fsPath);
    if (gitRoot === null) {
      void vscode.window.showWarningMessage(`Log Hub: the hook upgrade needs a git repository — ${folder.name} is not inside one.`);
      return;
    }
    const hookVersion = await installerVersion(d.url);
    const info = await scanFolder(folder, d.url, hookVersion);
    if (info.state === 'not-connected' || info.state === 'other-server') {
      void vscode.window.showInformationMessage(`Log Hub: ${folder.name} is not connected to this Log Hub — use Connect.`);
      return;
    }
    if (info.state === 'connected') {
      void vscode.window.showInformationMessage(
        `Log Hub: the hook in ${folder.name} (${info.installedHookVersion ?? 'version unknown'}) is up to date.`,
      );
      return;
    }
    await this.exclusive(folder, 'upgrade', async (progress) => {
      progress.report({ message: `upgrading the hook to ${hookVersion ?? 'the server version'}…` });
      await this.runInstaller([installerUrl(d.url, hookVersion), 'upgrade'], gitRoot, null);
      void vscode.window.showInformationMessage(
        `Log Hub: the hook in ${folder.name} is upgraded${hookVersion ? ` to ${hookVersion}` : ''}.`,
      );
    });
  }

  // -------------------------------------------------------------------------------------------
  // Shared steps
  // -------------------------------------------------------------------------------------------

  private async pickFolder(target: unknown, placeHolder: string): Promise<vscode.WorkspaceFolder | undefined> {
    const given = folderOf(target);
    if (given) return given;
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      void vscode.window.showInformationMessage('Log Hub: open a project folder first.');
      return undefined;
    }
    if (folders.length === 1) return folders[0];
    return vscode.window.showWorkspaceFolderPick({ placeHolder });
  }

  private refuseWhileBusy(folder: vscode.WorkspaceFolder): boolean {
    const op = this.opFor(folder);
    if (op === undefined) return false;
    void vscode.window.showInformationMessage(`Log Hub: the ${op} of ${folder.name} is still running.`);
    return true;
  }

  /**
   * Whether the FR-0 user has accepted the data collection notice: a `dataCollectionNotice` record
   * with a notice hash among `GET /api/v1/user-settings`. Which text it was is the web UI's to
   * judge (it asks again when the notice changes). Any failure counts as accepted, like the web
   * UI: an unreadable answer must never lock anyone out.
   */
  private async noticeAccepted(url: string): Promise<boolean> {
    try {
      const answer = await this.session.request(url, 'GET', '/api/v1/user-settings');
      if (answer.status < 200 || answer.status > 299 || !Array.isArray(answer.body)) return true;
      for (const row of answer.body) {
        if (typeof row !== 'object' || row === null) continue;
        const r = Object.fromEntries(Object.entries(row));
        if (r.name !== 'dataCollectionNotice' || typeof r.value !== 'string') continue;
        try {
          const parsed: unknown = JSON.parse(r.value);
          if (typeof parsed !== 'object' || parsed === null) return false;
          const hash = Object.fromEntries(Object.entries(parsed)).noticeHash;
          return typeof hash === 'string' && hash !== '';
        } catch {
          return false;
        }
      }
      return false;
    } catch (error) {
      this.log.appendLine(`[${new Date().toISOString()}] notice check: ${error instanceof Error ? error.message : String(error)}`);
      return true;
    }
  }

  /** Connect and Upgrade need a running Mode 1 Log Hub and the FR-0 email. */
  private async ready(): Promise<Detection | null> {
    const d = await this.detector.refresh();
    if (d.probe.state !== 'found') {
      void vscode.window.showInformationMessage(`Log Hub: no local Log Hub answers at ${d.url}.`);
      return null;
    }
    if (!d.probe.supported) {
      void vscode.window.showInformationMessage(SIGN_IN_NOTE);
      return null;
    }
    return d;
  }

  /**
   * Runs one folder operation with a progress notification. A failure gives one error
   * notification with its last line and "Show log".
   */
  private async exclusive(
    folder: vscode.WorkspaceFolder,
    op: ProjectOp,
    body: (progress: vscode.Progress<{ message?: string }>) => Promise<void>,
  ): Promise<void> {
    const id = folder.uri.toString();
    this.ops.set(id, op);
    this.changed.fire();
    this.log.appendLine(`[${new Date().toISOString()}] ${op} ${folder.name}: started`);
    let failure: string | null;
    try {
      failure = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Log Hub ${op} ${folder.name}` },
        async (progress): Promise<string | null> => {
          try {
            await body(progress);
            return null;
          } catch (error) {
            return error instanceof Error ? error.message : String(error);
          }
        },
      );
    } finally {
      this.ops.delete(id);
      this.changed.fire();
    }
    if (failure !== null) {
      this.log.appendLine(`[${new Date().toISOString()}] ${op} ${folder.name}: failed — ${failure}`);
      void vscode.window.showErrorMessage(`Log Hub ${op} of ${folder.name} failed: ${failure}`, 'Show log').then((pick) => {
        if (pick === 'Show log') this.log.show(true);
      });
    } else {
      this.log.appendLine(`[${new Date().toISOString()}] ${op} ${folder.name}: done`);
    }
    void this.refresh();
  }

  /** `npx --yes <args>` in `cwd`, `y` on stdin (the installer's `.claude/` question), output to the Output channel. */
  private async runInstaller(args: string[], cwd: string, secret: string | null): Promise<void> {
    const full = ['--yes', ...args];
    const shown = full.map((a) => (secret !== null && a === secret ? '<new API key>' : a)).join(' ');
    this.log.appendLine(`Running npx ${shown} in ${cwd}`);
    const cmd = npxCommand(full);
    const last = new LastErrorLine();
    const result = await runStreaming(cmd.file, cmd.args, {
      cwd,
      input: INSTALLER_INPUT,
      windowsVerbatimArguments: cmd.verbatim,
      onLine: (line, stream) => {
        const text = secret !== null ? line.split(secret).join('<new API key>') : line;
        last.feed(text, stream);
        this.log.appendLine(text);
      },
    });
    if (result.code !== 0) {
      throw new ConnectFailure(last.get(result.startError ?? `the hook installer exited with code ${String(result.code)}`));
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.changed.dispose();
  }
}

function installerUrl(url: string, hookVersion: string | null): string {
  return `${url}/static/artisyn-hooks-installer.tgz${hookVersion ? `?v=${encodeURIComponent(hookVersion)}` : ''}`;
}

function keyOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const key: unknown = Object.fromEntries(Object.entries(body)).key;
  return typeof key === 'string' && key !== '' ? key : null;
}
