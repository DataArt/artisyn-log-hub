import * as os from 'node:os';

/** FR-5 note for a Log Hub the extension did not install (requirements wording). */
/** FR-5: a Log Hub the extension did not install; FR-5a adds whether Try update can reach it. */
export const NOT_MANAGED_NOTE = 'Not installed by this extension.';
export const TRY_UPDATE_NOTE = 'Not installed by this extension. You can still try to update it: Try update changes only the Log Hub image in its Docker Compose file.';
export const SIGN_IN_NOTE = 'This Log Hub uses sign-in — use it in the browser.';
/** FR-12: a Log Hub with sign-in that VS Code can sign in to (`vscode-remote-1`). */
export const SIGN_IN_HERE_NOTE = 'This Log Hub uses sign-in. Sign in to see it here.';
/** A Log Hub without `vscode-sessions-1`: its client has no session list to frame in the Sessions view. */
export const SESSIONS_TOO_OLD_NOTE = 'This Log Hub is too old to show its session list here. Update it, or open its sessions in the browser.';
/** FR-4: the only thing shown without Docker — no install guidance, no workarounds. */
export const DOCKER_REQUIRED_NOTE = 'Docker is required: a local Log Hub install needs Docker with Compose v2.';
/** Shown by every other window while one window runs the kit. */
export const KIT_BUSY_ELSEWHERE_NOTE = 'An install/update is already running in another window.';
export const LATEST_UNKNOWN = 'latest version unknown';

/** `~/…` for a path under the home folder, else the path itself. */
export function tildePath(p: string): string {
  const home = os.homedir();
  return p.startsWith(home) ? `~${p.slice(home.length)}` : p;
}

/** Bytes as `1.2 GiB` / `340 MiB` / `12 KiB`. */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}
