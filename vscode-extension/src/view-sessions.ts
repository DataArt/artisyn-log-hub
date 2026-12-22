import * as vscode from 'vscode';
import type { Connector } from './connect.ts';
import { viewSessionsTarget } from './decisions.ts';
import type { Detector } from './detect.ts';
import { rawRepoValue } from './git.ts';
import type { LogHubSession } from './session.ts';

/** The workspace folder of the active editor, else the first open folder. */
function currentFolder(): vscode.WorkspaceFolder | undefined {
  const active = vscode.window.activeTextEditor?.document.uri;
  const own = active ? vscode.workspace.getWorkspaceFolder(active) : undefined;
  return own ?? vscode.workspace.workspaceFolders?.[0];
}

function repoIdOf(body: unknown): number | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const id: unknown = Object.fromEntries(Object.entries(body)).repoId;
  return typeof id === 'number' && Number.isInteger(id) && id > 0 ? id : null;
}

/** Raw repository value → repository id, for this session (a miss is asked again next time). */
const repoIdCache = new Map<string, number>();

/** `GET /api/v1/repositories/lookup` of one folder; `null` when unknown (an older server's 404 too). */
async function lookupFolderRepoId(url: string, folder: vscode.WorkspaceFolder, session: LogHubSession, log: vscode.OutputChannel): Promise<number | null> {
  try {
    const raw = await rawRepoValue(folder.uri.fsPath);
    if (raw === null) return null;
    const cached = repoIdCache.get(`${url} ${raw}`);
    if (cached !== undefined) return cached;
    const answer = await session.request(url, 'GET', `/api/v1/repositories/lookup?repo=${encodeURIComponent(raw)}`);
    if (answer.status >= 200 && answer.status <= 299) {
      const id = repoIdOf(answer.body);
      if (id !== null) repoIdCache.set(`${url} ${raw}`, id);
      return id;
    }
    if (answer.status !== 404) log.appendLine(`Repository lookup for ${folder.name}: HTTP ${answer.status}`);
  } catch (error) {
    log.appendLine(`Repository lookup for ${folder.name} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return null;
}

/** One repository of this window: its server id and the name of the (first) folder it is open in. */
export interface WindowRepo {
  id: number;
  name: string;
}

/** The repositories of this window's connected folders, once each, in folder order. */
export async function windowRepos(
  detector: Detector,
  connector: Connector,
  session: LogHubSession,
  log: vscode.OutputChannel,
): Promise<WindowRepo[]> {
  const d = detector.current ?? (await detector.refresh());
  if (d.probe.state !== 'found' || !d.probe.supported) return [];
  const infos = connector.folders ?? (await connector.refresh());
  const connected = infos.filter((i) => i.state === 'connected' || i.state === 'older-hook');
  const ids = await Promise.all(connected.map((i) => lookupFolderRepoId(d.url, i.folder, session, log)));
  const repos: WindowRepo[] = [];
  ids.forEach((id, i) => {
    if (id !== null && !repos.some((r) => r.id === id)) repos.push({ id, name: connected[i].folder.name });
  });
  return repos;
}

/** The repositories of this window's connected folders (the native Live tree shows only these). */
export async function windowRepoIds(
  detector: Detector,
  connector: Connector,
  session: LogHubSession,
  log: vscode.OutputChannel,
): Promise<number[]> {
  return (await windowRepos(detector, connector, session, log)).map((r) => r.id);
}

/**
 * The panel route of one session of a repository (client `useRepositoryViewState`: `?session=`),
 * with `panes=0`: the app drops its left nav and session list, the native Sessions tree is the list.
 */
export function sessionPath(repoId: number, sessionId: string): string {
  return `/repos/${repoId}?session=${encodeURIComponent(sessionId)}&panes=0`;
}

/**
 * "View Claude Sessions" (FR-11): the panel's route by `decisions.ts` — the repository of the node
 * the Live frame selected last, else the current folder's repository when that folder is
 * connected (`GET /api/v1/repositories/lookup`; an older server's 404 counts as unknown), else
 * `/main`.
 */
export async function viewSessionsPath(
  detector: Detector,
  connector: Connector,
  session: LogHubSession,
  selectedRepoId: number | null,
  log: vscode.OutputChannel,
): Promise<string> {
  let folderConnected = false;
  let folderRepoId: number | null = null;
  const d = detector.current ?? (await detector.refresh());
  const mode1 = d.probe.state === 'found' && d.probe.supported;
  const folder = currentFolder();
  if (selectedRepoId === null && mode1 && folder) {
    const infos = connector.folders ?? (await connector.refresh());
    const info = infos.find((i) => i.folder.uri.toString() === folder.uri.toString());
    folderConnected = info !== undefined && (info.state === 'connected' || info.state === 'older-hook');
    if (folderConnected) folderRepoId = await lookupFolderRepoId(d.url, folder, session, log);
  }
  return viewSessionsTarget({ selectedRepoId, folderConnected, folderRepoId });
}
