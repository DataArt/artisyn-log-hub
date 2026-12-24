export interface AdminRepo {
  id: number | null;
  repoUrl: string;
  ownerEmail: string | null;
  sessionCount: number;
  rawUploadCount: number;
  logSize: number;
  maxUploadBytes: number | null;
  lastSession: string | null;
  firstSeen: string | null;
  /** Orphan rows (`id === null`) only — the `team_repositories` link they stand for. */
  teamId?: number;
  teamRepoId?: number;
  /**
   * Orphan rows: the linking team's name. Real rows: every team linking the URL,
   * comma-joined, or `null` when none does (absent from older servers).
   */
  teamName?: string | null;
}

export interface AdminTeam {
  id: number;
  name: string;
  ownerEmail: string;
  createdAt: string;
  memberCount: number;
  repoCount: number;
}

/** `GET /api/v1/admin/teams/:teamId/members` — member identity only, no session data. */
export interface AdminTeamMember {
  userId: number;
  email: string;
  isOwner: boolean;
}

export interface AdminUser {
  id: number;
  email: string;
  role: 'admin' | 'user';
  createdAt: string;
  teamCount: number;
  lastActivity: string | null;
  /** Whether the account has a usable password (false: password-less, e.g. admin-created in strict-managed). */
  passwordSet: boolean;
  /** Created by a repository import (placeholder, not a real account): no set link can be sent. */
  imported: boolean;
  /** When the latest still-working admin-issued set-password link was created (resend cooldown), or null. */
  passwordLinkSentAt: string | null;
  /** Display name from the identity provider (`cognito-oauth`), else null. Absent from older servers. */
  display_name?: string | null;
  /** FR-13: when the account was disabled, or null when active. Absent from older servers. */
  disabledAt?: string | null;
  /** FR-13: the admin who disabled the account, or null. Absent from older servers. */
  disabledBy?: { id: number; email: string } | null;
  /** FR-11: the account is bound to an identity-provider subject (Cognito). Absent from older servers. */
  idpBound?: boolean;
  /** Whether the user may create and use personal access tokens. */
  patAllowed: boolean;
}

/** `POST /api/v1/admin/users` (strict-managed only). */
export interface CreateAdminUserRequest {
  email: string;
  role?: 'admin' | 'user';
  teamId?: number | null;
}

export interface CreateAdminUserResponse {
  id: number;
  email: string;
  role: 'admin' | 'user';
  teamId: number | null;
  email_delivery: 'sent' | 'failed';
}

export interface AdminAuthConfig {
  mode: string;
  smtp?: { host: string; port: number; from: string };
  azure?: {
    tenantId: string;
    clientId: string;
    redirectUri: string;
    authority: string;
  };
  /** `cognito-oauth` only; the client secret is never returned. */
  cognito?: {
    issuer: string;
    domain: string;
    clientId: string;
    redirectUri: string;
    logoutUri: string;
    scopes: string;
    identityProvider: string | null;
    emailClaim: string;
  };
}

export interface PendingRegistration {
  id: number;
  email: string;
  registeredAt: string;
  tokenExpiresAt: string;
}

export interface ErrorLogEntry {
  timestamp: string;
  source: string;
  message: string;
  details: string | null;
}

export interface SystemInfoWorkerProcess {
  /** 0-based slot index == NODE_APP_INSTANCE; null in the single-process fallback */
  instance: number | null;
  /** last known pid for the slot; -1 if never forked */
  pid: number;
  /** worker-self-reported RSS; null until the slot has reported */
  memoryBytes: number | null;
  restarts: number;
  lastRestartAt: string | null;
  status: string;
}

export type UploadQueueStatus =
  | 'pending'
  | 'processing'
  | 'failed'
  | 'partially_uploaded'
  | 'rejected_foreign_session';

export interface UploadQueueEntry {
  id: number;
  fileName: string;
  sizeBytes: number;
  receivedAt: string;
  sessionId: string;
  logType: string;
  repoUrl: string | null;
  status: UploadQueueStatus;
  errorMessage: string | null;
  chunksReceived?: number;
  totalChunks?: number;
  /** The uploader; this and the three fields below are absent from an older server. */
  userEmail?: string | null;
  /** Processing attempts so far. */
  attempts?: number;
  maxAttempts?: number;
  /** All staged files of the row are still on the server. */
  fileKept?: boolean;
}

/**
 * One queue-backlog bucket. The server always sends all four statuses, zero-filled
 * and in a fixed order, so the UI never has to handle a missing bucket.
 */
export interface UploadQueueStatusBucket {
  status: UploadQueueStatus;
  files: number;
  bytes: number;
}

/**
 * Worker load / throughput / latency stats for the admin Upload Queue tab
 * (GET /api/v1/admin/upload-queue/stats). Mirrors `UploadQueueStats` in
 * `server/src/admin/upload-queue-stats.service.ts`.
 *
 * Every rate and latency field is `number | null`: `null` means "not measurable in this
 * window" (no successful attempt recorded), and must render as a dash — never as `0`,
 * `Infinity` or `NaN`.
 */
export interface UploadQueueStats {
  /** Rolling window the `worker` and `latency` blocks are measured over. */
  windowMs: number;
  /** Retention window, which is also the window the `worker7d` block is measured over. */
  retentionWindowMs: number;
  byStatus: UploadQueueStatusBucket[];
  total: { files: number; bytes: number };
  processingNow: number;
  worker: {
    instanceCount: number;
    activeMs: number;
    /** 0..100, already clamped server-side. */
    utilizationPercent: number;
    filesPerSec: number | null;
    bytesPerSec: number | null;
    successCount: number;
    failureCount: number;
  };
  worker7d: {
    filesPerSec: number | null;
    bytesPerSec: number | null;
    successCount: number;
  };
  latency: {
    avgMs: number | null;
    p95Ms: number | null;
    minMs: number | null;
    maxMs: number | null;
  };
  drainEtaMs: number | null;
}

export interface DataRetentionDailyBucket {
  day: string;
  sessionCount: number;
  totalSizeBytes: number;
}

export interface DataRetentionStats {
  retentionDays: number;
  oldestSessionAt: string | null;
  youngestSessionAt: string | null;
  totalSessionCount: number;
  dailySeries: DataRetentionDailyBucket[];
  /**
   * Non-deleted root sessions with OTEL data but no `logs` rows (realtime-only, 2026-10-30
   * otel-tabs-traces DD-25). Purged by the same retention window, by their first OTEL data.
   * Not part of `totalSessionCount` or `dailySeries`.
   */
  otelOnlySessions: number;
}

/**
 * `GET /api/v1/admin/log-hub-release` (admin only). `updateAvailable` is computed by the server at
 * read time against the running version; `latestVersion` / `releaseUrl` are set only when it is true.
 */
export interface LogHubReleaseState {
  updateAvailable: boolean;
  /** The running version when this deployment is an official release, else `null`. */
  currentVersion: string | null;
  /** Latest release version without the `v`, e.g. `"1.3.0"`; only when `updateAvailable`. */
  latestVersion: string | null;
  /** GitHub release page; only when `updateAvailable`. */
  releaseUrl: string | null;
}

export interface SystemInfo {
  instances: { expected: number; actual: number };
  cpus: { visible: number; raw: number };
  loadAverage: [number, number, number];
  memory: {
    processRssBytes: number;
    systemUsedBytes: number;
    systemTotalBytes: number;
  };
  uptime: { processSeconds: number; containerSeconds: number | null };
  db: {
    connected: boolean;
    pingMs: number | null;
    pool: { max: number; total: number; idle: number; waiting: number };
  };
  dbSpace: {
    available: boolean;
    logsTableRowEstimate: number | null;
    logsTableBytes: number | null;
    databaseTotalBytes: number | null;
  };
  build: { version: string; gitCommit: string };
  node: { version: string; env: string };
  eventLoopLagMs: number;
  requests: { perSecond: number; active: number };
  disk: {
    logsDirBytes: number;
    filesystemTotalBytes: number;
    filesystemFreeBytes: number;
  };
  supervisor: {
    clustered: boolean;
    processes: SystemInfoWorkerProcess[];
  };
  /** Session-part disk cache: config plus the last sweep's state file and this worker's counters. */
  partCache: SystemInfoPartCache;
  /** Move of old log bodies to block storage; absent from an older server. */
  logBlocksMigration?: SystemInfoLogBlocksMigration;
}

/** `logBlocksMigration` field of `GET /api/v1/admin/system`. */
export interface SystemInfoLogBlocksMigration {
  /** Bodies stored in blocks, those of new uploads included. */
  moved: number;
  /** Bodies not moved yet, the failed ones included. */
  remaining: number;
  /** Bodies that could not be moved in the last pass. */
  failed: number;
  lastError: string | null;
  /** ISO time the last old body was moved; `null` while bodies remain. */
  finishedAt: string | null;
}

/** One file-count / byte-total pair removed from the part cache. */
export interface SystemInfoPartCacheRemoved {
  files: number;
  bytes: number;
}

/** State file written by the last part-cache sweep (TTL timer or over-cap trigger). */
export interface SystemInfoPartCacheSweep {
  /** ISO end time of the pass. */
  at: string;
  durationMs: number;
  trigger: 'timer' | 'cap';
  /** Total `*.json.gz` bytes after the pass. */
  sizeBytes: number;
  fileCount: number;
  /** ISO of the oldest last-read time left, `null` when the cache is empty. */
  oldestReadAt: string | null;
  removedTtl: SystemInfoPartCacheRemoved;
  removedCap: SystemInfoPartCacheRemoved;
  removedTempFiles: number;
  /** Message of a pass-level failure, else `null`. */
  error: string | null;
}

/** Live read-only scan of the part cache folder. */
export interface SystemInfoPartCacheCurrent {
  /** ISO time the scan finished. */
  scannedAt: string;
  sizeBytes: number;
  fileCount: number;
  /** ISO of the oldest last-read time, `null` when the cache is empty. */
  oldestReadAt: string | null;
  /** Message of a scan failure, else `null`. */
  error: string | null;
}

/** Part cache request counters summed over the cluster workers that have reported. */
export interface SystemInfoPartCacheCounters {
  /** Cacheable parts served from a cache file. */
  hits: number;
  /** Cacheable parts served from the database. */
  misses: number;
  /** Cache files written. */
  fills: number;
  /** Worker processes the sum covers. */
  workers: number;
}

/** `partCache` field of `GET /api/v1/admin/system`. */
export interface SystemInfoPartCache {
  enabled: boolean;
  /** Resolved absolute cache folder on the server. */
  dir: string;
  maxBytes: number;
  ttlDays: number;
  sweepIntervalMs: number;
  /** Live scan of the folder (reused for a few seconds); `null` when disabled, absent from an older server. */
  current?: SystemInfoPartCacheCurrent | null;
  /** Hit / miss / fill since each worker's start, summed over the cluster; absent from an older server. */
  counters?: SystemInfoPartCacheCounters;
  /** `null` when no sweep has run yet, the state file is unreadable, or the cache is disabled. */
  lastSweep: SystemInfoPartCacheSweep | null;
  /** Removed together with deleted sessions / repos / accounts by the answering worker since its start. */
  removedByDataDeletion: SystemInfoPartCacheRemoved;
}
