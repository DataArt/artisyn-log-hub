export type ProfilingRule =
  | 'n-plus-one'
  | 'repeated-read'
  | 'repeated-request'
  | 'repeated-walk'
  | 'idle-work';

/** What the unit of work did when the finding was recorded; only the parts its rule looks at. */
export interface ProfilingExample {
  sql?: { shape: string; count: number }[];
  /** `passes`: how many times over the file was read. */
  files?: { role: string; passes: number }[];
  /** `repeats`: the most identical requests among `count`. */
  requests?: { route: string; count: number; repeats: number }[];
  /** Most walks over one log array. */
  walks?: number;
  dbMs?: number;
  poolWaitMs?: number;
  cpuMs?: number;
}

export interface ProfilingFinding {
  fingerprint: string;
  rule: ProfilingRule;
  /** `<kind> <name>`, e.g. `api GET /api/v1/teams/:id`. */
  unit: string;
  /** SQL shape hash, file role, route, `log-lines` or marker name. */
  detail: string;
  firstSeen: string;
  lastSeen: string;
  count: number;
  example: ProfilingExample | null;
}

/** `GET /api/v1/admin/profiling` (admin only), last seen first. */
export interface ProfilingState {
  /** Whether the server runs in the profiling mode; `findings` is empty when it does not. */
  enabled: boolean;
  findings: ProfilingFinding[];
}
