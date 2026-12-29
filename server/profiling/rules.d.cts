/** Types of `rules.cjs` for its TypeScript test. Keep in sync with the `.cjs` exports. */

export type UnitKind = 'api' | 'upload' | 'job' | 'tab';

export type FindingRule =
  | 'n-plus-one'
  | 'repeated-read'
  | 'repeated-request'
  | 'repeated-walk'
  | 'idle-work';

/** What a probe counted in one unit of work. Texts and names may be raw: the rules reduce them. */
export interface UnitRecord {
  kind: UnitKind;
  /** `<METHOD> <route template>` for `api`, otherwise the source kind, interval name or tab id. */
  name: string;
  sql?: { text: string; count: number }[];
  /** One entry per file; `role` comes from {@link fileRole}. */
  files?: { role: string; bytes: number; size: number }[];
  requests?: { route: string; count: number; repeats: number }[];
  walks?: number;
  /** Rows inserted, updated or deleted. */
  changed?: number;
  /** What the job reported through the idle-work marker. */
  picked?: { name: string; ids: (number | string)[] }[];
  dbMs?: number;
  poolWaitMs?: number;
  cpuMs?: number;
}

export interface UnitEvidence {
  sql?: { shape: string; count: number }[];
  files?: { role: string; passes: number }[];
  requests?: { route: string; count: number; repeats: number }[];
  walks?: number;
  dbMs?: number;
  poolWaitMs?: number;
  cpuMs?: number;
}

export interface UnitFinding {
  fingerprint: string;
  rule: FindingRule;
  unit: string;
  detail: string;
  example: UnitEvidence;
}

/** Opaque: what each job of this worker picked in its previous run. */
export type IdleState = Map<string, unknown>;

export function createIdleState(): IdleState;
export function evaluateUnit(record: UnitRecord, idleState: IdleState): UnitFinding[];
export function summarizeUnit(record: UnitRecord): UnitEvidence & { unit: string };
export function sqlShape(sql: string): string;
export function shapeHash(shape: string): string;
export function isTransactionControl(shape: string): boolean;
export function isRouteTemplate(route: unknown): boolean;
export function roleDirs(env: Record<string, string | undefined>, cwd: string): Record<string, string>;
export function fileRole(file: unknown, dirs: Record<string, string>): string;
