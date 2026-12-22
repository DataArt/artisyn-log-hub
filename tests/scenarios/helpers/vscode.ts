/**
 * vscode.ts — the harness of S-VSC-01 (task 2026-12-19-vscode-extension, impl-plan «Test coverage
 * plan»): the packaged Log Hub VS Code extension in a separate, isolated VS Code, driven through
 * VS Code's real UI with Playwright's `_electron`, the way VS Code's own smoke tests are.
 *
 *  - {@link prepareVsCode} downloads a VS Code copy with `@vscode/test-electron` into
 *    `tmp/scenarios/vscode/cache/` (once; later runs reuse it) and packages the extension into its
 *    `.vsix` with the package's own `npm run package` — the manifest, bundle and activation are
 *    tested as shipped, never in the Extension Development Host;
 *  - {@link launchVsCode} gives that copy its own `--user-data-dir` / `--extensions-dir` under
 *    `tmp/scenarios/vscode/<run>/`, installs the `.vsix` with `--install-extension`, writes a test
 *    profile (custom dialogs, no workspace trust, no updates, no telemetry) and starts it. The
 *    developer's own VS Code is never touched: the `VSCODE_*` variables of a parent VS Code
 *    terminal are removed, so the CLI cannot talk to a running instance. {@link vscodeSandboxEnv}
 *    adds a fake HOME and a fake `claude` for what the extension starts (the hook installer of
 *    Connect); {@link VsCodeSession.openWindow} opens a second window of the same profile (FR-9);
 *  - {@link startLogHubProxy} puts a small HTTP proxy in front of the stand. The extension's
 *    `logHub.url` points at it, so a step can take "the server" away and bring it back on the same
 *    port (a restart, as the extension sees it) or make it look like an older server without the
 *    `vscode-embed-1` capability.
 *
 * Webviews are nested frames: VS Code's `iframe.webview` → `#active-frame` → the extension's page
 * (`<body data-loghub-view="panel">`) → for the panel the Log Hub frame on the
 * proxy's origin. {@link webviewFrame} and {@link logHubFrame} find them among `page.frames()`.
 */
import { _electron, expect, test, type ElectronApplication, type Frame, type Locator, type Page } from '@playwright/test';
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath } from '@vscode/test-electron';
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'fs';
import * as http from 'http';
import type { Socket } from 'net';
import * as path from 'path';
import { fakeHomeEnv, type TempDirs } from './hook-process';
import { pathWithoutClaude } from './installer';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const EXTENSION_DIR = path.join(ROOT, 'vscode-extension');
const VSCODE_TMP = path.join(ROOT, 'tmp', 'scenarios', 'vscode');
/** `npm run package` of the extension writes this file (gitignored). */
export const VSIX_PATH = path.join(EXTENSION_DIR, 'artisyn-log-hub.vsix');
/** The extension id (`<publisher>.<name>` of `vscode-extension/package.json`). */
export const EXTENSION_ID = 'tsyplakov-labs.artisyn-log-hub';

/** The process env without a parent VS Code's variables (its CLI hook would reach that instance). */
function isolatedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith('VSCODE_') || key === 'ELECTRON_RUN_AS_NODE' || key === 'TERM_PROGRAM') continue;
    env[key] = value;
  }
  return env;
}

function runChecked(file: string, args: string[], cwd: string, what: string, env: Record<string, string> = isolatedEnv()): void {
  const res = spawnSync(file, args, {
    cwd,
    env,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    timeout: 600_000,
  });
  if (res.status !== 0) {
    throw new Error(`${what} failed (exit ${String(res.status)}): ${res.error?.message ?? ''}\n${res.stdout}\n${res.stderr}`);
  }
}

export interface PreparedVsCode {
  /** The downloaded VS Code executable (`Code.exe` on Windows). */
  executable: string;
  vsix: string;
}

/** Downloads (or reuses) the test VS Code and packages the extension's `.vsix`. */
export async function prepareVsCode(): Promise<PreparedVsCode> {
  mkdirSync(VSCODE_TMP, { recursive: true });
  const executable = await downloadAndUnzipVSCode({ version: 'stable', cachePath: path.join(VSCODE_TMP, 'cache') });
  runChecked('npm', ['run', 'package'], EXTENSION_DIR, 'npm run package (vscode-extension)');
  if (!existsSync(VSIX_PATH)) throw new Error(`npm run package wrote no ${VSIX_PATH}`);
  return { executable, vsix: VSIX_PATH };
}

/**
 * Throwaway directories of one run under `tmp/scenarios/vscode/<run>/` (gitignored), next to the
 * run's VS Code profile: `make('home')` → `<run>/home-1`. Nothing is deleted — the folders stay
 * for a look after a failure, like the profile, and the developer clears `tmp/` when they like.
 */
export function vscodeRunDirs(run: string): TempDirs {
  const base = path.join(VSCODE_TMP, run);
  let n = 0;
  return {
    make(prefix: string) {
      n += 1;
      const dir = path.join(base, `${prefix}-${n}`);
      mkdirSync(dir, { recursive: true });
      return realpathSync.native(dir);
    },
    cleanup() {
      // left in place on purpose (see above)
    },
  };
}

/**
 * Env that keeps everything the extension starts away from the developer's own setup: a fake
 * HOME / USERPROFILE (the hook installer Connect runs writes `~/.claude` and `~/.artisyn/otel`, and
 * the extension's "managed install" check reads `~/artisyn-log-hub`), a PATH whose only `claude` is
 * `fakeClaudeDir`'s (the installer's `claude plugin …` activation), no Claude Code session markers
 * and no machine-managed Claude Code settings — the same sandbox `runInstaller` of installer.ts
 * gives the installer. A machine whose Node.js directory also holds `claude` loses `npx` from this
 * PATH, and Connect then says "Node.js is required".
 */
export function vscodeSandboxEnv(home: string, fakeClaudeDir: string): Record<string, string> {
  return {
    ...fakeHomeEnv(home),
    ...pathWithoutClaude(fakeClaudeDir),
    CLAUDECODE: '',
    CLAUDE_CODE_ENTRYPOINT: '',
    ARTISYN_MANAGED_SETTINGS_DIR: path.join(home, '.no-managed-settings'),
  };
}

export interface VsCodeSession {
  app: ElectronApplication;
  page: Page;
  /** Opens `folder` in a second window of the same VS Code (the CLI with the same profile) and returns it. */
  openWindow(folder: string): Promise<Page>;
  /** Brings `page`'s window to the front: the Live badge polls only in the focused window. */
  focus(page: Page): Promise<void>;
  /** Closes one window (as its close button does) and waits until it is gone. */
  closeWindow(page: Page): Promise<void>;
  close(): Promise<void>;
}

export interface LaunchOptions {
  /** A folder the first window opens (none: an empty window). */
  folder?: string;
  /** Env on top of the isolated process env, for VS Code and everything it starts (e.g. {@link vscodeSandboxEnv}). */
  env?: Record<string, string>;
}

/** Installs the `.vsix` into a fresh profile and starts VS Code on it. */
export async function launchVsCode(
  prepared: PreparedVsCode,
  run: string,
  settings: Record<string, unknown>,
  opts: LaunchOptions = {},
): Promise<VsCodeSession> {
  const env = { ...isolatedEnv(), ...(opts.env ?? {}) };
  const base = path.join(VSCODE_TMP, run);
  const userDataDir = path.join(base, 'user-data');
  const extensionsDir = path.join(base, 'extensions');
  mkdirSync(path.join(userDataDir, 'User'), { recursive: true });
  mkdirSync(extensionsDir, { recursive: true });
  writeFileSync(
    path.join(userDataDir, 'User', 'settings.json'),
    JSON.stringify(
      {
        'window.dialogStyle': 'custom',
        'window.titleBarStyle': 'custom',
        'security.workspace.trust.enabled': false,
        'update.mode': 'none',
        'extensions.autoUpdate': false,
        'extensions.autoCheckUpdates': false,
        'telemetry.telemetryLevel': 'off',
        'workbench.startupEditor': 'none',
        'workbench.tips.enabled': false,
        'chat.disableAIFeatures': true,
        // The Log Hub pages the extension frames are light only (a dark theme is a separate task):
        // the supported setup, and screenshots that do not mix a dark editor with a light page.
        'workbench.colorTheme': 'Default Light Modern',
        ...settings,
      },
      null,
      2,
    ),
  );
  const profileArgs = [`--user-data-dir=${userDataDir}`, `--extensions-dir=${extensionsDir}`];
  const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(prepared.executable, { reuseMachineInstall: true });
  runChecked(cli, [...cliArgs, ...profileArgs, '--install-extension', prepared.vsix, '--force'], ROOT, 'code --install-extension', env);

  const app = await _electron.launch({
    executablePath: prepared.executable,
    args: [
      ...profileArgs,
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-workspace-trust',
      '--disable-telemetry',
      '--disable-updates',
      '--disable-crash-reporter',
      '--no-cached-data',
      '--new-window',
      ...(opts.folder ? [opts.folder] : []),
    ],
    env,
    timeout: 120_000,
  });
  const page = await app.firstWindow({ timeout: 120_000 });
  await page.locator('.monaco-workbench').waitFor({ timeout: 120_000 });
  // The Live badge polls only while the window is focused.
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.show();
    win.focus();
  });
  return {
    app,
    page,
    async openWindow(folder: string) {
      const opened = app.waitForEvent('window', { timeout: 120_000 });
      // The CLI hands the folder to the running instance of this profile (same user-data dir) and exits.
      runChecked(cli, [...cliArgs, ...profileArgs, '--new-window', folder], ROOT, 'code --new-window', env);
      const win = await opened;
      await win.locator('.monaco-workbench').waitFor({ timeout: 120_000 });
      return win;
    },
    async focus(target: Page) {
      const title = await target.title();
      await app.evaluate(({ BrowserWindow }, wanted) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (win.getTitle() !== wanted) continue;
          win.show();
          win.focus();
          return;
        }
        throw new Error(`no VS Code window titled ${wanted}`);
      }, title);
    },
    async closeWindow(target: Page) {
      const title = await target.title();
      const closed = target.waitForEvent('close', { timeout: 60_000 });
      await app.evaluate(({ BrowserWindow }, wanted) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (win.getTitle() !== wanted) continue;
          win.close();
          return;
        }
        throw new Error(`no VS Code window titled ${wanted}`);
      }, title);
      await closed;
    },
    async close() {
      await app.close().catch(() => undefined);
    },
  };
}

/** Runs a command from the command palette by its full title (e.g. `Log Hub: Open Log Hub panel`). */
export async function runCommand(page: Page, title: string, opts: { opensInput?: boolean } = {}): Promise<void> {
  // The title bar's Command Center, not a key chord: a key press would go to a focused webview frame.
  await page.locator('.command-center .command-center-center').click();
  const input = page.locator('.quick-input-widget input');
  await expect(input).toBeVisible();
  await input.fill(`>${title}`);
  // The list re-filters while it settles, so wait until the command is the focused row and press Enter.
  const focused = page.locator('.quick-input-widget .monaco-list-row.focused');
  await expect(focused).toHaveAttribute('aria-label', new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(,|$)`));
  await input.press('Enter');
  // A command that asks for text or a choice replaces the palette with its own empty box.
  if (opts.opensInput) await expect(input).not.toHaveValue(/^>/);
  else await expect(input).toBeHidden();
}

/** One pane of the Log Hub view container by its title (`Live`, `Sessions`, `Servers`). */
export function viewPane(page: Page, title: string): Locator {
  return page.locator('.pane').filter({ has: page.locator('.pane-header .title', { hasText: new RegExp(`^${title}$`) }) });
}

/** A row of a native tree pane whose label text contains `text`. */
export function treeRow(page: Page, pane: string, text: string): Locator {
  return viewPane(page, pane).locator('.monaco-list-row').filter({ has: page.locator('.label-name', { hasText: text }) });
}

/** The message line of a native tree pane (VS Code hides it with `.hide` when there is none). */
export function treeMessage(page: Page, pane: string): Locator {
  return viewPane(page, pane).locator('.message:not(.hide)');
}

/** A row of the Servers tree whose label contains `text` (its `aria-label` holds the state and details). */
export function serversRow(page: Page, text: string): Locator {
  return treeRow(page, 'Servers', text);
}

/** The project row of a folder in the Servers tree (`Project <folder>`). */
export function projectRow(page: Page, name: string): Locator {
  return viewPane(page, 'Servers').locator('.monaco-list-row').filter({ has: page.locator('.label-name', { hasText: new RegExp(`^Project ${name}$`) }) });
}

/** The state of a {@link projectRow} (`not connected`, `connecting…`, `connected`, …): its description. */
export function projectStatus(row: Locator): Locator {
  return row.locator('.label-description');
}

/**
 * Runs one item of a tree row's context menu by its title. The menu is driven with the keyboard
 * (a pointer click on its item is not taken reliably): Down until the item is focused, then Enter.
 */
export async function contextMenu(page: Page, row: Locator, item: string): Promise<void> {
  await row.click({ button: 'right' });
  const entries = page.locator('.context-view .action-label');
  await expect(entries.filter({ hasText: item })).toBeVisible();
  const count = await entries.count();
  for (let i = 0; i <= count; i++) {
    await page.keyboard.press('ArrowDown');
    const focused = (await page.locator('.context-view .action-item.focused .action-label').allTextContents()).join('').trim();
    if (focused === item) {
      await page.keyboard.press('Enter');
      await expect(page.locator('.context-view .action-label')).toHaveCount(0);
      return;
    }
  }
  throw new Error(`the context menu has no item «${item}»`);
}

/** The titles of a tree row's context menu (closed again with Escape). */
export async function contextMenuItems(page: Page, row: Locator): Promise<string[]> {
  await row.click({ button: 'right' });
  const entries = page.locator('.context-view .action-label');
  await expect(entries.first()).toBeVisible();
  const titles = (await entries.allTextContents()).map((t) => t.trim()).filter((t) => t !== '');
  await page.keyboard.press('Escape');
  return titles;
}

async function viewOf(frame: Frame): Promise<string | null> {
  try {
    return await frame.evaluate(() => document.body?.getAttribute('data-loghub-view') ?? null);
  } catch {
    return null;
  }
}

/** The extension's own page of a webview (`server`, `live` or `panel`), once it is loaded. */
export async function webviewFrame(page: Page, view: 'panel', timeoutMs = 60_000): Promise<Frame> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      if (frame.isDetached()) continue;
      if ((await viewOf(frame)) === view) return frame;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no ${view} webview within ${timeoutMs} ms; frames: ${page.frames().map((f) => f.url()).join(', ')}`);
}

/** The Log Hub frame on `origin` whose URL matches, inside a webview. */
export async function logHubFrame(page: Page, origin: string, match: (url: string) => boolean, timeoutMs = 60_000): Promise<Frame> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frame = page.frames().find((f) => !f.isDetached() && f.url().startsWith(origin) && match(f.url()));
    if (frame) return frame;
    await page.waitForTimeout(250);
  }
  throw new Error(`no Log Hub frame on ${origin} within ${timeoutMs} ms; frames: ${page.frames().map((f) => f.url()).join(', ')}`);
}

/**
 * Runs `check` against the current Log Hub frame until it passes: the extension reloads its frames
 * (e.g. after a restart), so a frame found a moment ago may be detached by now.
 */
export async function expectLogHubFrame(
  page: Page,
  origin: string,
  match: (url: string) => boolean,
  check: (frame: Frame) => Promise<void>,
  timeoutMs = 60_000,
): Promise<void> {
  await expect(async () => {
    const frame = await logHubFrame(page, origin, match, 5_000);
    await check(frame);
  }).toPass({ timeout: timeoutMs });
}

/** The Live view's pane in the window (a native tree view). */
/** A row of the native Live tree whose text contains `text`. */
export function liveRow(page: Page, text: string): Locator {
  return viewPane(page, 'Live').locator('.monaco-list-row').filter({ hasText: text });
}

/** The Live tree's message line. */
export function liveMessage(page: Page): Locator {
  return treeMessage(page, 'Live');
}

/**
 * What the user sees, not only what the DOM holds: the Log Hub iframe fills the webview that hosts
 * it (no 300×150 default box, no strip), and `content` sits inside the iframe's visible box. A
 * frame whose SPA never rendered, or rendered off-screen, fails here although `toBeVisible`
 * would pass. Attaches a screenshot of the VS Code window under `name`.
 */
export async function expectFrameFillsView(page: Page, frame: Frame, content: Locator, name: string): Promise<void> {
  const iframe = await frame.frameElement();
  const host = frame.parentFrame();
  if (host === null) throw new Error('the Log Hub frame has no hosting webview');
  const hostElement = await host.frameElement();
  await expect(async () => {
    const box = await iframe.boundingBox();
    const hostBox = await hostElement.boundingBox();
    const contentBox = await content.boundingBox();
    if (box === null || hostBox === null || contentBox === null) throw new Error('a box is not laid out yet');
    // The panel adds a toolbar above the frame; everything else is the frame.
    expect(box.width, 'frame width vs its view').toBeGreaterThanOrEqual(hostBox.width - 2);
    expect(box.height, 'frame height vs its view').toBeGreaterThanOrEqual(hostBox.height - 48);
    expect(box.height, 'frame height').toBeGreaterThan(150);
    // All boxes are in the window's coordinates.
    expect(contentBox.y, 'content top inside the visible frame').toBeGreaterThanOrEqual(box.y - 1);
    expect(contentBox.y, 'content top inside the visible frame').toBeLessThan(box.y + box.height);
    expect(contentBox.x, 'content left inside the visible frame').toBeLessThan(box.x + box.width);
    expect(contentBox.width * contentBox.height, 'content has an area').toBeGreaterThan(0);
  }).toPass({ timeout: 30_000 });
  await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

// ---------------------------------------------------------------------------------------------
// The proxy in front of the stand
// ---------------------------------------------------------------------------------------------

export interface LogHubProxy {
  /** `http://127.0.0.1:<port>` — the extension's `logHub.url`. */
  url: string;
  /** Stops answering (connections refused, open ones cut), as a stopped server does. */
  stop(): Promise<void>;
  /** Answers again on the same port. */
  start(): Promise<void>;
  /** `old`: `/health/version` without `capabilities`, as a server older than the extension. */
  setVersion(mode: 'current' | 'old'): void;
  /** `blank`: the web UI's page without its scripts, as a broken build serves it — the frame never boots. */
  setPage(mode: 'app' | 'blank'): void;
  close(): Promise<void>;
}

const BLANK_PAGE = '<!DOCTYPE html><html><head><title>Log Hub</title></head><body><div id="root"></div></body></html>';

/** An HTTP proxy to `target` (the stand) on a fixed local port that a step can stop and start. */
export async function startLogHubProxy(target: string): Promise<LogHubProxy> {
  const upstream = new URL(target);
  let versionMode: 'current' | 'old' = 'current';
  let pageMode: 'app' | 'blank' = 'app';
  const sockets = new Set<Socket>();
  const server = http.createServer((req, res) => {
    const reqPath = (req.url ?? '').split('?')[0];
    if (pageMode === 'blank' && req.method === 'GET' && (reqPath === '/' || reqPath === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "frame-ancestors 'self' vscode-webview: vscode-file:" });
      res.end(BLANK_PAGE);
      return;
    }
    const old = versionMode === 'old' && (req.url ?? '').split('?')[0] === '/health/version';
    const forward = http.request(
      {
        hostname: upstream.hostname,
        port: upstream.port,
        method: req.method,
        path: req.url,
        headers: { ...req.headers, host: upstream.host },
      },
      (up) => {
        if (!old) {
          res.writeHead(up.statusCode ?? 502, up.headers);
          up.pipe(res);
          return;
        }
        const chunks: Buffer[] = [];
        up.on('data', (c: Buffer) => chunks.push(c));
        up.on('end', () => {
          const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const stripped = typeof body === 'object' && body !== null ? Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'capabilities')) : body;
          const text = JSON.stringify(stripped);
          const headers = { ...up.headers, 'content-length': String(Buffer.byteLength(text)) };
          delete headers['transfer-encoding'];
          delete headers.etag;
          res.writeHead(up.statusCode ?? 200, headers);
          res.end(text);
        });
      },
    );
    forward.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(forward);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  const listen = (port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        const address = server.address();
        resolve(typeof address === 'object' && address !== null ? address.port : port);
      });
    });
  const port = await listen(0);
  const stop = () =>
    new Promise<void>((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
      for (const s of sockets) s.destroy();
    });
  return {
    url: `http://127.0.0.1:${port}`,
    stop,
    async start() {
      if (!server.listening) await listen(port);
    },
    setVersion(mode) {
      versionMode = mode;
    },
    setPage(mode) {
      pageMode = mode;
    },
    close: stop,
  };
}
