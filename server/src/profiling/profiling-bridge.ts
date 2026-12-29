/** One finding, merged over all days and workers. */
export interface Finding {
  fingerprint: string;
  rule:
    | 'n-plus-one'
    | 'repeated-read'
    | 'repeated-request'
    | 'repeated-walk'
    | 'idle-work';
  /** `<kind> <name>` of the unit of work. */
  unit: string;
  /** SQL shape hash, file role, route, `log-lines` or marker name. */
  detail: string;
  /** ISO 8601. */
  firstSeen: string;
  /** ISO 8601. */
  lastSeen: string;
  count: number;
  example: object | null;
}

/** What the browser probe measured in one tab activation. */
export interface TabRecord {
  /** Tab id or `page-load`. */
  tab: string;
  requests: { route: string; count: number; repeats: number }[];
  /** Most walks over one log array. */
  walks: number;
}

/** Published by the preload `server/profiling/probe.cjs`; internal, not a supported interface. */
export interface ProfilingBridge {
  /** Absolute path of the browser probe. */
  tabProbeFile: string;
  recordTabs(records: TabRecord[]): void;
  /** Idle-work marker: the items the running background job has picked up. */
  picked(name: string, ids: (number | string)[]): void;
  findings(): Finding[];
}

declare global {
  var __loghubProfiling: ProfilingBridge | undefined;
}

/** Undefined while the profiling mode is off: the server does not read the mode anywhere else. */
export function profilingBridge(): ProfilingBridge | undefined {
  return globalThis.__loghubProfiling;
}
