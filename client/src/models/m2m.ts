/** One thing the M2M token can do. */
export interface M2mActionInfo {
  /** Stable id, also the `action` of a log record. */
  id: string;
  /** Heading the action is listed under. */
  group: string;
  label: string;
}

/** `GET /api/v1/admin/m2m` and the answer of `PUT /api/v1/admin/m2m/enabled` (admin only). */
export interface M2mAdminState {
  /** Whether the server was started with an M2M token; without one the lists are empty. */
  configured: boolean;
  enabled: boolean;
  /** Non-secret ids of the configured tokens. */
  tokenIds: string[];
  actions: M2mActionInfo[];
}

export type M2mRefusedReason =
  | 'wrong_token'
  | 'missing_token'
  | 'throttled'
  | 'm2m_disabled';

export interface M2mLogItem {
  id: number;
  /** `refused` records combine the calls of one address and reason within 10 minutes. */
  kind: 'call' | 'refused' | 'switch';
  at: string;
  /** Time of the latest call in the record; equals `at` for a single event. */
  lastAt: string;
  /** For `refused`, `other` stands for all addresses beyond the first 100. */
  ip: string;
  tokenId: string | null;
  /** Id of an `M2mActionInfo`; null for other kinds and when no route was found. */
  action: string | null;
  /** For `switch` it is `on` or `off`. */
  target: string | null;
  status: number | null;
  /** Set only for a failed `call`. */
  errorCode: string | null;
  reason: M2mRefusedReason | null;
  count: number;
  /** The admin who used the switch. */
  actorEmail: string | null;
}

/** `GET /api/v1/admin/m2m/log`, newest first. */
export interface M2mLogPage {
  items: M2mLogItem[];
  /** `before` of the next, older page; null on the last page. */
  nextBefore: number | null;
}
