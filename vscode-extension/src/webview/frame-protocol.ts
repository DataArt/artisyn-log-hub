/**
 * Messages between the extension host and the two framing webviews — the Live view and the Log
 * Hub panel (FR-7 / FR-11). Imports nothing, so both the host bundle and the browser bundle use it.
 *
 * The page the extension owns hosts at most one iframe on the configured Log Hub origin. It adds
 * only a "Loading Log Hub…" placeholder until the web UI says it is ready, the "offline since hh:mm" veil and the notices
 * (placeholders, "too old", "use it in the browser"). Every message from the inner frame is
 * forwarded to the host with the sender's origin, and only when the sender is that iframe on the
 * configured origin; the host checks the origin again before it acts.
 */

/** An action a notice button asks the host to run. */
export type FrameAction = 'openInBrowser' | 'update' | 'focusServer' | 'retry' | 'signIn';

export const FRAME_ACTIONS: readonly FrameAction[] = ['openInBrowser', 'update', 'focusServer', 'retry', 'signIn'];

export interface FrameButton {
  action: FrameAction;
  label: string;
  primary: boolean;
}

export type FrameViewState =
  | {
      kind: 'frame';
      /** The iframe URL: `<url>/#/<path>?embed=vscode&as=<email>`. */
      src: string;
      /** The configured Log Hub origin; frame messages from any other origin are dropped. */
      origin: string;
      /** `hh:mm` since when the server stops answering: the frame is greyed out under the veil. */
      offlineSince: string | null;
      /** Changes whenever the host wants the frame loaded afresh (a new iframe element). */
      generation: number;
      /**
       * FR-12: the VS Code sign-in token, handed to the inner frame when it asks (`auth-request`),
       * posted to `origin` only; `null` for the local identify hint.
       */
      token: string | null;
    }
  | {
      kind: 'notice';
      /** The headline (e.g. "No local Log Hub found"). */
      text: string;
      /** A second, muted line, or `null`. */
      detail: string | null;
      buttons: FrameButton[];
    };

export type HostToFrame = { type: 'state'; state: FrameViewState };

export type FrameToHost =
  | { type: 'ready' }
  | { type: 'action'; action: FrameAction }
  /** A `postMessage` of the inner Log Hub frame, with the origin the browser reported for it. */
  | { type: 'frameMessage'; origin: string; data: unknown };
