// Script of the Log Hub panel (plain DOM, no framework). It hosts one iframe on the configured Log
// Hub origin, a "Loading Log Hub…" cover until the web UI posts `ready`, the "offline since hh:mm" veil and the notices the host sends,
// and relays the inner frame's messages to the host — only those whose sender is that iframe and
// whose origin is the configured one. Every text goes through textContent.
import type { FrameToHost, FrameViewState, HostToFrame } from './frame-protocol.ts';

interface VsCodeApi {
  postMessage(message: FrameToHost): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscodeApi = acquireVsCodeApi();
const root = document.getElementById('root');

let frame: HTMLIFrameElement | null = null;
let frameKey: string | null = null;
let frameOrigin: string | null = null;
/** FR-12: the VS Code sign-in token the frame gets on its `auth-request` (posted to `frameOrigin` only). */
let frameToken: string | null = null;

/**
 * How long a new frame may stay silent before the view says it did not load. The web UI posts
 * `{source: 'loghub', type: 'ready'}` once it has booted; a frame that never does (a broken build,
 * a script error, a blocked frame) would otherwise be a blank rectangle.
 */
const FRAME_LOAD_TIMEOUT_MS = 20_000;
const FRAME_DID_NOT_LOAD = 'Log Hub did not load in this view';
let frameReady = false;
let stallTimer: ReturnType<typeof setTimeout> | null = null;

function clearStall(): void {
  if (stallTimer !== null) clearTimeout(stallTimer);
  stallTimer = null;
  root?.querySelector('.stall')?.remove();
}

function clearLoading(): void {
  root?.querySelector('.loading')?.remove();
}

function showStall(): void {
  const stage = root?.querySelector('.stage');
  if (!stage || frameReady || stage.querySelector('.stall')) return;
  clearLoading();
  const box = el('div', 'stall');
  box.setAttribute('data-testid', 'loghub-stall');
  box.append(el('p', 'notice-text', FRAME_DID_NOT_LOAD));
  box.append(el('p', 'muted', 'The page stayed blank. Retry, or open Log Hub in the browser.'));
  const row = el('div', 'buttons');
  row.append(
    button('Retry', true, () => vscodeApi.postMessage({ type: 'action', action: 'retry' })),
    button('Open in browser', false, () => vscodeApi.postMessage({ type: 'action', action: 'openInBrowser' })),
  );
  box.append(row);
  stage.append(box);
}

function isReadyMessage(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return false;
  const msg = Object.fromEntries(Object.entries(data));
  return msg.source === 'loghub' && msg.type === 'ready';
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
  const b = el('button', primary ? 'btn primary' : 'btn secondary', label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function renderNotice(state: Extract<FrameViewState, { kind: 'notice' }>): void {
  if (!root) return;
  clearStall();
  frame = null;
  frameKey = null;
  frameOrigin = null;
  const box = el('div', 'notice');
  box.setAttribute('data-testid', 'loghub-notice');
  box.append(el('p', 'notice-text', state.text));
  if (state.detail) box.append(el('p', 'muted', state.detail));
  if (state.buttons.length > 0) {
    const row = el('div', 'buttons');
    for (const b of state.buttons) {
      row.append(button(b.label, b.primary, () => vscodeApi.postMessage({ type: 'action', action: b.action })));
    }
    box.append(row);
  }
  root.replaceChildren(box);
}

function renderFrame(state: Extract<FrameViewState, { kind: 'frame' }>): void {
  if (!root) return;
  const key = `${state.generation} ${state.src}`;
  if (frame === null || frameKey !== key) {
    // A new element: re-assigning the same hash URL would only be a fragment navigation.
    const shell = el('div', 'shell');
    const stage = el('div', 'stage');
    const iframe = el('iframe', 'loghub-frame');
    iframe.src = state.src;
    iframe.title = 'Log Hub';
    // Covers the frame until the web UI posts `ready`, so the view never shows a bare white box.
    const loading = el('div', 'loading', 'Loading Log Hub…');
    loading.setAttribute('data-testid', 'loghub-loading');
    stage.append(iframe, loading, el('div', 'veil'));
    shell.append(stage);
    clearStall();
    root.replaceChildren(shell);
    frame = iframe;
    frameKey = key;
    frameReady = false;
    stallTimer = setTimeout(showStall, FRAME_LOAD_TIMEOUT_MS);
  }
  frameOrigin = state.origin;
  frameToken = state.token;
  const stage = root.querySelector('.stage');
  const veil = root.querySelector('.veil');
  if (stage && veil) {
    stage.classList.toggle('offline', state.offlineSince !== null);
    veil.textContent = state.offlineSince !== null ? `offline since ${state.offlineSince}` : '';
    veil.setAttribute('data-testid', state.offlineSince !== null ? 'loghub-offline' : 'loghub-online');
  }
}

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  // The inner Log Hub frame: only that iframe, only on the configured origin.
  if (frame !== null && event.source === frame.contentWindow) {
    if (frameOrigin !== null && event.origin === frameOrigin) {
      if (isReadyMessage(event.data)) {
        frameReady = true;
        clearStall();
        clearLoading();
        return;
      }
      // FR-12: the frame asks for the VS Code token; it goes to that frame's origin only.
      if (isAuthRequest(event.data)) {
        if (frameToken !== null && frame.contentWindow !== null) {
          frame.contentWindow.postMessage({ source: 'loghub-host', type: 'auth', token: frameToken }, frameOrigin);
        }
        return;
      }
      vscodeApi.postMessage({ type: 'frameMessage', origin: event.origin, data: event.data });
    }
    return;
  }
  if (!isHostMessage(event.data)) return;
  const state = event.data.state;
  if (state.kind === 'frame') renderFrame(state);
  else renderNotice(state);
});

function isAuthRequest(data: unknown): boolean {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
  const msg = Object.fromEntries(Object.entries(data));
  return msg.source === 'loghub' && msg.type === 'auth-request';
}

/** Messages from the host are posted by the extension itself; only their shape is checked. */
function isHostMessage(data: unknown): data is HostToFrame {
  if (typeof data !== 'object' || data === null) return false;
  const msg = Object.fromEntries(Object.entries(data));
  if (msg.type !== 'state' || typeof msg.state !== 'object' || msg.state === null) return false;
  const kind: unknown = Object.fromEntries(Object.entries(msg.state)).kind;
  return kind === 'frame' || kind === 'notice';
}

vscodeApi.postMessage({ type: 'ready' });
