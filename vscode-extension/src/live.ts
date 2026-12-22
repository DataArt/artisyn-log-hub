import * as vscode from 'vscode';
import type { Detection, Detector } from './detect.ts';
import { LogHubSession, SessionError } from './session.ts';
import type { ExtensionState } from './state.ts';

/** The web UI's `LIVE_STATUS_POLL_MS`: the one polling exception of the requirements (FR-11). */
export const LIVE_STATUS_POLL_MS = 10_000;
/** While the server is down the poll backs off up to this interval. */
const OFFLINE_MAX_POLL_MS = 30_000;
const LIVE_STATUS_PATH = '/api/v1/otel/live/status';

export interface LiveFigures {
  live: boolean;
  liveSessions: number;
  liveAgents: number;
  costUsd: number;
}

/**
 * - `inactive`: no Mode 1 Log Hub found this session (or no email), or the poll is paused, or the
 *   window is not focused — no badge.
 * - `online`: the last poll answered (`figures` is `null` when the server has no live status route).
 * - `offline`: a Log Hub was found at this URL, and now it does not answer.
 */
export type LiveState =
  | { kind: 'inactive' }
  | { kind: 'online'; figures: LiveFigures | null }
  | { kind: 'offline'; since: Date };

function numberField(body: Record<string, unknown>, key: string): number {
  const value = body[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return 0;
}

/** `GET /api/v1/otel/live/status` → figures; `null` for an answer that is not a status object. */
function parseStatus(body: unknown): LiveFigures | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const o = Object.fromEntries(Object.entries(body));
  if (typeof o.live !== 'boolean') return null;
  return {
    live: o.live,
    liveSessions: numberField(o, 'liveSessions'),
    liveAgents: numberField(o, 'liveAgents'),
    costUsd: numberField(o, 'costUsdMicros') / 1_000_000,
  };
}

export function formatUsd(usd: number): string {
  return `$${usd.toFixed(2)}`;
}

/** "1 agent" / "2 agents". */
function count(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? '' : 's'}`;
}

/** The badge tooltip of the requirements: "Live now: N sessions · M agents · $x". */
export function liveTooltip(f: LiveFigures): string {
  return `Live now: ${count(f.liveSessions, 'session')} · ${count(f.liveAgents, 'agent')} · ${formatUsd(f.costUsd)}`;
}

/** `hh:mm` of a time, 24 h, local clock. */
export function hhmm(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * FR-11 badge and status bar. The host signs in with the FR-0 email ({@link LogHubSession}: the
 * cookie stays in memory, a 401 re-identifies once) and polls `/otel/live/status` every 10 s —
 * only while the window is focused and a Mode 1 Log Hub was detected at the configured URL. When
 * that Log Hub stops answering the state turns `offline` and the poll backs off (up to 30 s); the
 * first answer after that fires {@link onDidRecover}, which reloads the frames without user action.
 */
export class LiveMonitor implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<LiveState>();
  readonly onDidChange = this.changed.event;
  private readonly recovered = new vscode.EventEmitter<void>();
  /** The Log Hub answers again after being offline (e.g. after a restart). */
  readonly onDidRecover = this.recovered.event;
  private readonly statusBar: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly detector: Detector;
  private readonly session: LogHubSession;
  private readonly state: ExtensionState;
  /** The URL of the last Mode 1 Log Hub found (it stays while that server is down). */
  private target: string | null = null;
  private current: LiveState = { kind: 'inactive' };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;
  private offlineDelay = LIVE_STATUS_POLL_MS;
  private pausedFlag = false;

  constructor(detector: Detector, session: LogHubSession, state: ExtensionState) {
    this.detector = detector;
    this.session = session;
    this.state = state;
    this.statusBar = vscode.window.createStatusBarItem('logHub.live', vscode.StatusBarAlignment.Left, 10);
    this.statusBar.name = 'Log Hub Live';
    this.statusBar.command = 'logHub.live.focus';
    this.disposables.push(
      this.statusBar,
      detector.onDidChange((d) => this.onDetection(d)),
      vscode.window.onDidChangeWindowState((s) => {
        if (s.focused) this.schedule(0);
        else this.stopTimer();
      }),
    );
  }

  get live(): LiveState {
    return this.current;
  }

  get paused(): boolean {
    return this.pausedFlag;
  }

  /** `logHub.live.togglePause`: no poll and no badge while paused. */
  togglePause(): boolean {
    this.pausedFlag = !this.pausedFlag;
    if (this.pausedFlag) {
      this.stopTimer();
      this.set({ kind: 'inactive' });
    } else {
      this.schedule(0);
    }
    return this.pausedFlag;
  }

  /** `logHub.live.refresh`: poll now (when polling is allowed). */
  pollNow(): void {
    this.schedule(0);
  }

  /** FR-12: signed in with a VS Code token — polling needs no FR-0 email then. */
  private signedIn = false;

  private onDetection(d: Detection): void {
    this.signedIn = d.signedInAs !== null;
    const mode1 = d.probe.state === 'found' && d.probe.supported;
    if (mode1) {
      if (this.target !== d.url) this.offlineDelay = LIVE_STATUS_POLL_MS;
      this.target = d.url;
    } else if (d.probe.state === 'not-found' && this.target === d.url) {
      // The Log Hub found earlier stopped answering: offline (the poll keeps watching for it).
      if (this.current.kind !== 'offline') this.set({ kind: 'offline', since: new Date() });
    } else {
      this.target = null;
      this.stopTimer();
      this.set({ kind: 'inactive' });
      return;
    }
    this.schedule(0);
  }

  private mayPoll(): boolean {
    return (
      !this.pausedFlag &&
      this.target !== null &&
      (this.state.getEmail() !== null || this.signedIn) &&
      vscode.window.state.focused
    );
  }

  private stopTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delayMs: number): void {
    this.stopTimer();
    if (!this.mayPoll()) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.poll();
    }, delayMs);
  }

  private async poll(): Promise<void> {
    if (this.polling || !this.mayPoll() || this.target === null) return;
    this.polling = true;
    const url = this.target;
    let next = LIVE_STATUS_POLL_MS;
    try {
      const answer = await this.session.request(url, 'GET', LIVE_STATUS_PATH);
      if (this.target !== url) return;
      if (answer.status >= 500) {
        next = this.goOffline();
      } else {
        const wasOffline = this.current.kind === 'offline';
        this.offlineDelay = LIVE_STATUS_POLL_MS;
        const figures = answer.status >= 200 && answer.status <= 299 ? parseStatus(answer.body) : null;
        this.set({ kind: 'online', figures });
        if (wasOffline) {
          this.recovered.fire();
          void this.detector.refresh();
        }
      }
    } catch (error) {
      // No answer (refused, timed out) → offline. Any other sign-in failure: no badge, keep polling.
      if (error instanceof SessionError && error.status === null && this.target === url) next = this.goOffline();
      else if (this.target === url) this.set({ kind: 'online', figures: null });
    } finally {
      this.polling = false;
    }
    if (this.target === url) this.schedule(next);
  }

  /** Marks the Log Hub offline (keeping the first "since") and returns the next, backed-off delay. */
  private goOffline(): number {
    if (this.current.kind !== 'offline') {
      this.set({ kind: 'offline', since: new Date() });
      this.offlineDelay = LIVE_STATUS_POLL_MS;
      // The server view must not keep saying «Running» for a server that stopped answering.
      void this.detector.refresh();
      return this.offlineDelay;
    }
    this.offlineDelay = Math.min(this.offlineDelay * 2, OFFLINE_MAX_POLL_MS);
    return this.offlineDelay;
  }

  private set(next: LiveState): void {
    this.current = next;
    const f = next.kind === 'online' ? next.figures : null;
    if (f !== null && f.live) {
      this.statusBar.text = `$(pulse~spin) Log Hub · Live ${f.liveSessions} · ${count(f.liveAgents, 'agent')} · ${formatUsd(f.costUsd)}`;
      this.statusBar.tooltip = liveTooltip(f);
      this.statusBar.show();
    } else {
      this.statusBar.hide();
    }
    this.changed.fire(next);
  }

  dispose(): void {
    this.stopTimer();
    for (const d of this.disposables) d.dispose();
    this.changed.dispose();
    this.recovered.dispose();
  }
}
