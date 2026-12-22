import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { folderConnection, type FolderState } from './decisions.ts';
import { gitTopLevel } from './git.ts';

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

function stringField(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const field: unknown = Object.fromEntries(Object.entries(value))[key];
  return typeof field === 'string' && field.trim() !== '' ? field.trim() : null;
}

/** One open workspace folder and its hook connection. */
export interface FolderInfo {
  folder: vscode.WorkspaceFolder;
  /** `git rev-parse --show-toplevel` (where the installer runs and writes its config), or `null` outside git. */
  gitRoot: string | null;
  state: FolderState;
  /** The folder's effective `serverUrl`, or `null`. */
  serverUrl: string | null;
  /** `version` of the installed `log-hub-hooks` plugin, or `null`. */
  installedHookVersion: string | null;
  /** Whether the folder's hook config holds an API key (its value is never read out). */
  hasApiKey: boolean;
}

/** Reads one folder's hook config and installed hook version and classifies it with `decisions.ts`. */
export async function scanFolder(
  folder: vscode.WorkspaceFolder,
  url: string,
  serverHookVersion: string | null,
): Promise<FolderInfo> {
  const gitRoot = await gitTopLevel(folder.uri.fsPath);
  const base = gitRoot ?? folder.uri.fsPath;
  const configDir = path.join(base, '.artisyn', 'config');
  const [localConfig, sharedConfig, plugin] = await Promise.all([
    readJson(path.join(configDir, 'log-hub.local.json')),
    readJson(path.join(configDir, 'log-hub.json')),
    readJson(path.join(base, '.artisyn', 'marketplace', 'plugins', 'log-hub-hooks', '.claude-plugin', 'plugin.json')),
  ]);
  const installedHookVersion = stringField(plugin, 'version');
  const { state, serverUrl } = folderConnection({
    localConfig,
    sharedConfig,
    url,
    installedHookVersion,
    serverHookVersion,
  });
  return {
    folder,
    gitRoot,
    state,
    serverUrl,
    installedHookVersion,
    hasApiKey: stringField(localConfig, 'apiKey') !== null || stringField(sharedConfig, 'apiKey') !== null,
  };
}

/** Every open workspace folder of this window, classified against `url`. */
export function scanFolders(url: string, serverHookVersion: string | null): Promise<FolderInfo[]> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  return Promise.all(folders.map((folder) => scanFolder(folder, url, serverHookVersion)));
}

/**
 * Names of this window's workspace folders whose hook uploads to `url` (connected or with an
 * older hook), by the requirements' connected rule in `decisions.ts`.
 */
export async function connectedProjectNames(url: string): Promise<string[]> {
  const infos = await scanFolders(url, null);
  return infos.filter((i) => i.state === 'connected' || i.state === 'older-hook').map((i) => i.folder.name);
}

/** The sentence a Stop / Update confirmation uses to name every project that uploads to this server. */
export function connectedProjectsSentence(names: string[]): string {
  const elsewhere = 'projects connected from other VS Code windows or terminals upload to it too';
  if (names.length === 0) {
    return `Every project connected to this Log Hub uploads to it. No folder in this window is connected; ${elsewhere}.`;
  }
  return `Every project connected to this Log Hub uploads to it — in this window: ${names.join(', ')}; ${elsewhere}.`;
}
