export type PatStatus = 'active' | 'expired' | 'revoked';

/** A personal access token; the server never sends its value again after the creation. */
export interface PersonalAccessToken {
  id: number;
  name: string;
  slug: string;
  createdAt: string;
  /** When the token stops working, with the server's maximum lifetime applied; null = never. */
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: PatStatus;
}

export interface CreatedPersonalAccessToken extends PersonalAccessToken {
  /** The token value, sent only in the answer to the creation. */
  token: string;
}

export type PatAvailabilityState =
  | 'available'
  | 'disabled_by_env'
  | 'disabled'
  | 'user_not_allowed';

/** `GET /api/v1/personal-access-tokens`. */
export interface PersonalAccessTokensResponse {
  availability: {
    state: PatAvailabilityState;
    /** Longest life of a token in days; null = no maximum. */
    maxLifetimeDays: number | null;
  };
  tokens: PersonalAccessToken[];
}

/** `GET` and `PUT /api/v1/admin/pat/settings`: the rules in force. */
export interface PatAdminSettings {
  /** Always `false` while the environment forces tokens off. */
  enabled: boolean;
  forcedOffByEnv: boolean;
  /** Longest life of a token in days; null = no maximum. */
  maxLifetimeDays: number | null;
  /** The highest maximum an admin can set; null = the environment sets none. */
  envMaxLifetimeDays: number | null;
}

export interface AdminPersonalAccessToken extends PersonalAccessToken {
  userId: number;
  userEmail: string;
  /** `false` = the token is refused until an admin allows its owner again. */
  userAllowed: boolean;
}

/** One page of `GET /api/v1/admin/pat/tokens`, newest first. */
export interface AdminPatPage {
  tokens: AdminPersonalAccessToken[];
  nextCursor: string | null;
}

export interface PatUsageCounts {
  /** Refused requests included. */
  requests: number;
  refused: number;
}

/** `GET /api/v1/admin/pat/usage`. */
export interface PatUsageReport {
  /** Start of the first hour; later than requested when that is before the retention period. */
  from: string;
  to: string;
  /** Oldest first; hours without requests are left out. */
  buckets: (PatUsageCounts & { hour: string })[];
  totals: PatUsageCounts;
}
