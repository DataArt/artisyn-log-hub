import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  char,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  pgView,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { UploadQueueMeasurementOutcome } from '../../logs/upload-queue-stats.constants';
import type { PricingTier } from '../../model-pricing/model-pricing.types';
import type { SecretValueContext as SecretValueContextColumn } from '../../secrets/secret-types';

// drizzle-orm 0.45 has no built-in bytea column; node-postgres returns bytea as a Buffer.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const userRoleEnum = pgEnum('user_role', ['admin', 'user']);

export const teamAccessModeEnum = pgEnum('team_access_mode', [
  'transparent',
  'restricted',
]);

export const uploadQueueStatusEnum = pgEnum('upload_queue_status', [
  'pending',
  'processing',
  'partially_uploaded',
  'failed',
  // Migration 0068: terminal status for an upload the worker refused because the session
  // belongs to another user. Delivered to the hook once via `warningDelivered`.
  'rejected_foreign_session',
]);

export const exportImportJobKindEnum = pgEnum('export_import_job_kind', [
  'export',
  'import',
  'staged_upload',
]);

export const exportImportJobStatusEnum = pgEnum('export_import_job_status', [
  'staged',
  'running',
  'done',
  'error',
]);

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    email: varchar('email').notNull().unique(),
    passwordHash: varchar('password_hash'),
    role: userRoleEnum('role').notNull().default('user'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    emailConfirmedAt: timestamp('email_confirmed_at', { withTimezone: true }),
    /** Display name from the identity provider (cognito-oauth sign-in); NULL = none known. */
    displayName: text('display_name'),
    /** Migration 0101: ID-token `iss` this account is bound to (Cognito); NULL = not bound yet. */
    idpIssuer: text('idp_issuer'),
    /** Migration 0101: ID-token `sub` this account is bound to; unique with `idpIssuer`. */
    idpSubject: text('idp_subject'),
    /** Migration 0101: when an admin disabled the account; NULL = enabled. */
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    /** Migration 0101: admin who disabled the account (SET NULL on that admin's delete). */
    disabledBy: integer('disabled_by').references((): AnyPgColumn => users.id, {
      onDelete: 'set null',
    }),
    /** An admin allowed this user to create and use personal access tokens. */
    patAllowed: boolean('pat_allowed').notNull().default(false),
  },
  (table) => [
    uniqueIndex('uq_users_idp_subject')
      .on(table.idpIssuer, table.idpSubject)
      .where(sql`${table.idpSubject} IS NOT NULL`),
  ],
);

export const userSettings = pgTable(
  'user_settings',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    settingName: varchar('setting_name', { length: 100 }).notNull(),
    settingValue: text('setting_value'),
  },
  (table) => [primaryKey({ columns: [table.userId, table.settingName] })],
);

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** sha256 of the link token (64 hex chars); the token itself is never stored. */
    token: varchar('token').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    /** 'set' = admin-issued set-password link, 'reset' = "Forgot password?". */
    purpose: varchar('purpose', { length: 16 })
      .$type<PasswordLinkPurpose>()
      .notNull()
      .default('reset'),
    /** true = sent to the user's mailbox, so using the link confirms the email. */
    emailed: boolean('emailed').notNull().default(false),
  },
  (table) => [index('idx_password_reset_tokens_user_id').on(table.userId)],
);

export type PasswordLinkPurpose = 'set' | 'reset';

/** Installation-wide settings by key; read and written only by `ServerSettingsService`. */
export const serverSettings = pgTable('server_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
});

export type M2mLogKind = 'call' | 'refused' | 'switch';

export type M2mRefusedReason =
  | 'wrong_token'
  | 'missing_token'
  | 'throttled'
  | 'm2m_disabled';

/** History of the M2M API: calls, counted refused calls and changes of the admin switch. */
export const m2mLog = pgTable(
  'm2m_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    kind: text('kind').$type<M2mLogKind>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Time of the latest call counted in the row. */
    lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow(),
    ip: text('ip').notNull(),
    tokenId: text('token_id'),
    action: text('action'),
    target: text('target'),
    status: integer('status'),
    errorCode: text('error_code'),
    actorUserId: integer('actor_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    actorEmail: text('actor_email'),
    /** `reason` and `windowStart` are set only for kind 'refused'. */
    reason: text('reason').$type<M2mRefusedReason>(),
    windowStart: timestamp('window_start', { withTimezone: true }),
    count: integer('count').notNull().default(1),
  },
  (table) => [
    check(
      'm2m_log_kind_check',
      sql`${table.kind} IN ('call', 'refused', 'switch')`,
    ),
    uniqueIndex('m2m_log_refused_unique')
      .on(table.ip, table.reason, table.windowStart)
      .where(sql`${table.kind} = 'refused'`),
    index('idx_m2m_log_created_at').on(table.createdAt),
  ],
);

/** strict-managed email limit: one fixed one-hour window per key, shared by all workers. */
export const emailSendCounters = pgTable('email_send_counters', {
  key: varchar('key', { length: 320 }).primaryKey(),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
  count: integer('count').notNull(),
});

export const emailConfirmationTokens = pgTable(
  'email_confirmation_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: varchar('token').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('idx_email_confirmation_tokens_token').on(table.token),
    index('idx_email_confirmation_tokens_user_id').on(table.userId),
  ],
);

/** `api_keys.kind` (migration 0115). */
export type ApiKeyKind = 'hook' | 'vscode';

export const apiKeys = pgTable(
  'api_keys',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 1000 }).notNull(),
    slug: varchar('slug', { length: 6 }).notNull(),
    keyHash: varchar('key_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** Migration 0101: 1 = `<slug>-<secret>`, 2 = `<slug>-<partA>-<partB>`. */
    formatVersion: smallint('format_version').notNull().default(1),
    /** Migration 0101, format 2 only: hex salted SHA3-256 of partB. */
    partBHash: text('part_b_hash'),
    /** Migration 0101, format 2 only: salt of `partBHash`. */
    partBSalt: text('part_b_salt'),
    /**
     * Migration 0115: `hook` = an upload key; `vscode` = a VS Code sign-in token (PKCE), the only
     * kind accepted as `Authorization: Bearer`.
     */
    kind: text('kind').$type<ApiKeyKind>().notNull().default('hook'),
  },
  (table) => [
    unique().on(table.userId, table.name),
    index('idx_api_keys_user_id').on(table.userId),
  ],
);

/** Read-only personal access tokens (PATs), stored as hashes. */
export const personalAccessTokens = pgTable(
  'personal_access_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 6 }).notNull().unique(),
    partAHash: text('part_a_hash').notNull(),
    partBHash: text('part_b_hash').notNull(),
    partBSalt: text('part_b_salt').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** The user's choice; the current maximum lifetime can end the token earlier. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    /** When the retention job first saw the token expired; its deletion counts from here. */
    expiredSeenAt: timestamp('expired_seen_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_personal_access_tokens_user_name')
      .on(table.userId, table.name)
      .where(sql`${table.revokedAt} IS NULL`),
  ],
);

/** Requests per personal access token and hour; `requestCount` includes the refused ones. */
export const patUsageHourly = pgTable(
  'pat_usage_hourly',
  {
    hour: timestamp('hour', { withTimezone: true }).notNull(),
    tokenId: integer('token_id')
      .notNull()
      .references(() => personalAccessTokens.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    requestCount: integer('request_count').notNull().default(0),
    refusedCount: integer('refused_count').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.hour, table.tokenId] }),
    index('idx_pat_usage_hourly_token_hour').on(table.tokenId, table.hour),
    index('idx_pat_usage_hourly_user_hour').on(table.userId, table.hour),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: serial('id').primaryKey(),
    sessionId: varchar('session_id', { length: 255 }).notNull().unique(),
    parentSessionId: varchar('parent_session_id', { length: 255 }),
    workflowRunId: varchar('workflow_run_id', { length: 255 }),
    // Migration 0085: Task description / workflow phase of a sub-agent, from its .meta.json.
    agentDescription: varchar('agent_description', { length: 255 }),
    workflowPhase: varchar('workflow_phase', { length: 255 }),
    deleted: boolean('deleted').notNull().default(false),
    // Migration 0073: the DD-2 id of the harness_snapshots row this session is bound to.
    // No FK — the row is looked up by (owning user_id, this id) in application code, and an
    // orphan sweep (deleteOrphanHarnessSnapshots) can delete that row out from under this
    // column by design (DD-11, DD-21). NULL until the first artisyn upload that carries a
    // snapshot or snapshot ref binds it (COALESCE-bound: never overwritten afterwards).
    harnessSnapshotId: varchar('harness_snapshot_id', { length: 64 }),
    // Migration 0075: the DD-14 id of the okf_snapshots row this root session is bound to.
    // No FK — the row is looked up by (owning user_id, this id) in application code, and an
    // orphan sweep can delete that row out from under this column by design (same as
    // harnessSnapshotId). NULL until the first artisyn upload that carries an OKF snapshot or
    // snapshot ref binds it (bound only while NULL: never overwritten afterwards, DD-21).
    // Sub-agent nodes stay NULL and resolve their root's value.
    okfSnapshotId: varchar('okf_snapshot_id', { length: 64 }),
    // Migration 0076: tool-usage rebuild marker (DD-7). NULL = the node's `session_tool_usage`
    // rows are pending a rebuild by the background drain; otherwise the
    // `TOOL_USAGE_EXTRACTOR_VERSION` they were built with.
    toolUsageVersion: smallint('tool_usage_version'),
    // Migration 0091: OKF extraction marker (DD-11). The `OKF_EXTRACT_VERSION` the node's
    // OKF rows (session_okf_access / _event / _pointer) were built with; NULL = never built or
    // built before the marker existed — "no OKF analysis yet". A non-null version below the
    // current one = rows of an older extractor, re-extracted only where that version's change
    // applies (v5: only nodes with PowerShell calls, by the shell-figures backfill). Set by the
    // OKF writer on every node it rebuilds, even with 0 rows.
    okfExtractVersion: smallint('okf_extract_version'),
    // Migration 0091: the per-node event or pointer cap was hit during OKF extraction.
    okfEventsTruncated: boolean('okf_events_truncated')
      .notNull()
      .default(false),
  },
  (table) => [
    index('sessions_parent_session_id_idx').on(table.parentSessionId),
    // No WHERE/JOIN consumer yet — mirrors parent_session_id's shape ahead of
    // anticipated ad-hoc/debug lookups by workflow run.
    index('sessions_workflow_run_id_idx').on(table.workflowRunId),
    // Read path (getSessionLogs) looks up a session's snapshot by this column on every
    // session-logs request.
    index('sessions_harness_snapshot_id_idx').on(table.harnessSnapshotId),
    // OKF read path (session/repo OKF tabs) and the okf_snapshots orphan sweep look up
    // sessions by this column.
    index('sessions_okf_snapshot_id_idx').on(table.okfSnapshotId),
    // The drain's claim query: pending, non-deleted sessions (migration 0076).
    index('idx_sessions_tool_usage_pending')
      .on(table.id)
      .where(sql`${table.toolUsageVersion} IS NULL AND NOT ${table.deleted}`),
    // The startup re-queue `WHERE tool_usage_version < $1` in initializeDatabase() (migration 0077).
    index('idx_sessions_tool_usage_version')
      .on(table.toolUsageVersion)
      .where(sql`${table.toolUsageVersion} IS NOT NULL`),
  ],
);

// One row per (owner user_id, snapshot_id): the whole DD-1 harness snapshot body the hook
// built and uploaded, stored verbatim in `body`. `snapshotId` is computed by the hook (DD-2)
// and only format-validated here, never recomputed. UNIQUE (user_id, snapshot_id) makes the
// ingest-time insert an upsert (`ON CONFLICT DO NOTHING`); the plain index on snapshot_id
// alone backs the cross-owner "is this id known anywhere" lookups used by orphan cleanup
// (migration 0073).
export const harnessSnapshots = pgTable(
  'harness_snapshots',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    snapshotId: varchar('snapshot_id', { length: 64 }).notNull(),
    body: jsonb('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('harness_snapshots_user_id_snapshot_id_key').on(
      table.userId,
      table.snapshotId,
    ),
    index('idx_harness_snapshots_snapshot_id').on(table.snapshotId),
  ],
);

// One row per (owner user_id, snapshot_id): the whole DD-13 OKF snapshot body (the repo's
// knowledge-base bundles and their files: path, ignored flag, size, hash) the hook built and
// uploaded, stored verbatim in `body`. `snapshotId` is computed by the hook (DD-14) and only
// format-validated here, never recomputed. UNIQUE (user_id, snapshot_id) makes the ingest-time
// insert an upsert (`ON CONFLICT DO NOTHING`) (migration 0075).
export const okfSnapshots = pgTable(
  'okf_snapshots',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    snapshotId: varchar('snapshot_id', { length: 64 }).notNull(),
    body: jsonb('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('okf_snapshots_user_id_snapshot_id_key').on(
      table.userId,
      table.snapshotId,
    ),
  ],
);

// Migration 0112: one row per (owner user_id, content id) of an `okf-external-snapshot`
// artisyn line — an OKF knowledge base outside the session repository. `body` is the line
// without its `type`, stored verbatim; key, taken-at, file count and stub reason are plain
// columns so the newest snapshot per key is picked without reading bodies. Deleted when no
// `session_okf_external_bundles` row points to it (replace step + orphan sweep).
export const okfExternalSnapshots = pgTable(
  'okf_external_snapshots',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    bundleKey: text('bundle_key').notNull(),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
    fileCount: integer('file_count').notNull(),
    omitted: text('omitted'),
    body: jsonb('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'okf_external_snapshots_pkey',
      columns: [table.userId, table.id],
    }),
  ],
);

// Migration 0112: grow-only binding of a ROOT session to the latest snapshot of each external
// OKF bundle key it reported. `(user_id, snapshot_id)` names the bound
// `okf_external_snapshots` row (no FK, like `sessions.okf_snapshot_id`).
export const sessionOkfExternalBundles = pgTable(
  'session_okf_external_bundles',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    bundleKey: text('bundle_key').notNull(),
    userId: integer('user_id').notNull(),
    snapshotId: text('snapshot_id').notNull(),
    boundAt: timestamp('bound_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'session_okf_external_bundles_pkey',
      columns: [table.sessionId, table.bundleKey],
    }),
    index('idx_session_okf_external_bundles_bundle_key').on(table.bundleKey),
    index('idx_session_okf_external_bundles_user_snapshot').on(
      table.userId,
      table.snapshotId,
    ),
  ],
);

/** A session log that the hook could not upload. */
export interface HookNonUploadableLog {
  /** Path of the log file on the computer of the user. */
  file: string;
  /** Why it could not be uploaded. */
  reason: string;
}

/** One piece of advice of the hook about the setup of a repository. */
export interface HookRecommendation {
  /** Identifier of the check that gave the advice. It stays the same between versions. */
  rule: string;
  /** The advice, as text for the user. */
  message: string;
  /** When the hook found it, ISO 8601. */
  detectedAt: string;
}

export const repositories = pgTable(
  'repositories',
  {
    id: serial('id').primaryKey(),
    repoUrl: varchar('repo_url', { length: 4000 }).notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    maxUploadBytes: bigint('max_upload_bytes', { mode: 'number' }),
    hookVersion: varchar('hook_version', { length: 50 }),
    hookLastActivity: timestamp('hook_last_activity', { withTimezone: true }),
    hookLogTail: jsonb('hook_log_tail').$type<string[]>(),
    hookNonUploadableLogs: jsonb('hook_non_uploadable_logs').$type<
      HookNonUploadableLog[]
    >(),
    hookRecommendations: jsonb('hook_recommendations').$type<
      HookRecommendation[]
    >(),
    // Most recent artisyn upload's harness inventory self-report timestamp
    // ("last self-report wins", same semantics as hookVersion above). NULL = never
    // reported by any artisyn upload; drives HarnessUsageReportData.inventoryReported.
    harnessInventoryReportedAt: timestamp('harness_inventory_reported_at', {
      withTimezone: true,
    }),
    // Whether the most recent artisyn upload's mcp-config event carried the
    // per-tool `tools/list` probe capability. NULL = never reported
    // by a capable hook; true/false = last capable hook's report.
    harnessMcpPerToolSupported: boolean('harness_mcp_per_tool_supported'),
    // Migration 0076: the last tool-wrapper status the hook reported for this repository row,
    // written by the tool-usage rebuild (DD-20, last `reportedAt` wins). NULL = never reported.
    toolWrapStatus: jsonb('tool_wrap_status').$type<ToolWrapStatusJson>(),
  },
  (table) => [
    unique('repositories_user_id_repo_url_unique').on(
      table.userId,
      table.repoUrl,
    ),
  ],
);

export const logs = pgTable(
  'logs',
  {
    id: serial('id').primaryKey(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id),
    logType: varchar('log_type', { length: 50 }).notNull(),
    // NULL = the body is stored in `log_blocks` (migration 0118); read it through the view
    // `log_body_blocks`, which covers both places.
    legacyBody: jsonb('body'),
    // Number of `log_blocks` rows; NULL = the body has not moved to blocks yet. 0 with a
    // non-NULL `body` = an old body that is not a JSON array and stays in `body`.
    bodyBlockCount: integer('body_block_count'),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    firstPrompt: text('first_prompt'),
    startTime: timestamp('start_time', { withTimezone: true }),
    endTime: timestamp('end_time', { withTimezone: true }),
    // Migration 0121, artisyn rows only: the last activity line that is not SessionStart /
    // SessionEnd. `endTime` is combined from it and `sessionStats.lastAnswerAt`
    // (session-time-span.ts). NULL = not computed yet, or there is no such line.
    activityEndTime: timestamp('activity_end_time', { withTimezone: true }),
    gitBranch: text('git_branch'),
    // The two git roots of the machine the session ran on, extracted from the
    // `artisyn` upload exactly as `gitBranch` is. `gitRepoRoot` is the hook's
    // `--git-common-dir` root (the *primary* checkout even for a linked worktree);
    // `gitWorktreeRoot` is `rev-parse --show-toplevel`, so a session run inside a linked
    // worktree still has its paths resolved instead of being classified out-of-repo.
    // Both nullable: only `artisyn` logs carry them, and only from an updated hook.
    gitRepoRoot: text('git_repo_root'),
    gitWorktreeRoot: text('git_worktree_root'),
    // Migration 0096. `bodyRev` is set by the `logs_body_guard` BEFORE INSERT OR UPDATE OF
    // body trigger from the sequence `logs_body_rev_seq` (it has gaps: compare only for
    // equality or order); NULL on legacy rows until the gzip builder assigns one. The same
    // trigger clears `bodySha256` on a body UPDATE that changes neither `bodySha256` nor
    // `bodyReceivedAt`, so a writer that does not know the hash never leaves a stale one.
    // An UPDATE that sets `body` to NULL changes neither (migration 0118): the writer of the
    // blocks takes a new `bodyRev` from the sequence itself.
    bodyRev: bigint('body_rev', { mode: 'bigint' }),
    // sha256 hex of the raw uploaded body (UTF-8) + the INGEST_VERSION that processed it:
    // together they let an identical re-upload be skipped. NULL = unknown.
    bodySha256: varchar('body_sha256', { length: 64 }),
    ingestVersion: smallint('ingest_version'),
    // upload_queue.received_at of the upload that wrote the body (now() for zip import); an
    // older upload never overwrites a newer one. NULL = legacy, always overwritable.
    bodyReceivedAt: timestamp('body_received_at', { withTimezone: true }),
    // Legacy gzip (level 6) of body::text; valid only when bodyGzRev = bodyRev. Storage
    // EXTERNAL. Blocks keep their own compressed parts (`log_blocks.gz`).
    bodyGz: bytea('body_gz'),
    bodyGzRev: bigint('body_gz_rev', { mode: 'bigint' }),
    // artisyn rows: sha256 of the extracted edit-result records. claude / claude-subagent
    // rows: the tree's edit_records_sha256 the stats were extracted with ('' = none).
    editRecordsSha256: varchar('edit_records_sha256', { length: 64 }),
    statsEditSha256: varchar('stats_edit_sha256', { length: 64 }),
  },
  (table) => [
    unique().on(table.sessionId, table.logType),
    index('idx_logs_log_type').on(table.logType),
    // Migration 0118: bodies not yet moved to `log_blocks`, newest first (the move job's queue).
    index('idx_logs_body_blocks_pending')
      .on(table.bodyRev.desc().nullsLast(), table.id)
      .where(sql`${table.bodyBlockCount} IS NULL`),
  ],
);

// Migration 0118: one block (about 4 MB of whole lines) of a log body. Only the body-blocks
// module reads or writes these rows; everything else reads the view `logBodyBlocks`.
export const logBlocks = pgTable(
  'log_blocks',
  {
    logId: integer('log_id')
      .notNull()
      .references(() => logs.id, { onDelete: 'cascade' }),
    // From 0 without gaps.
    blockNo: integer('block_no').notNull(),
    // 0-based index in the whole body of the block's first line.
    firstLine: integer('first_line').notNull(),
    lineCount: integer('line_count').notNull(),
    // UTF-8 size of the block's canonical JSON array.
    bytes: integer('bytes').notNull(),
    // sha256 hex of the block's canonical JSON array.
    checksum: varchar('checksum', { length: 64 }).notNull(),
    body: jsonb('body').notNull(),
    // Raw deflate part of the block, its CRC-32 and the UTF-8 size of its text: all three are
    // set together, NULL = not compressed yet. Storage EXTERNAL.
    gz: bytea('gz'),
    gzCrc32: bigint('gz_crc32', { mode: 'number' }),
    gzTextBytes: integer('gz_text_bytes'),
  },
  (table) => [
    primaryKey({ columns: [table.logId, table.blockNo] }),
    // Blocks without their compressed part (the gzip builder's queue).
    index('idx_log_blocks_gz_pending')
      .on(table.logId, table.blockNo)
      .where(sql`${table.gz} IS NULL`),
  ],
);

// Migration 0118: every body as blocks, whether it moved to `log_blocks` or is still a JSON
// array in `logs.body` (then a single block 0).
export const logBodyBlocks = pgView('log_body_blocks', {
  logId: integer('log_id').notNull(),
  blockNo: integer('block_no').notNull(),
  firstLine: integer('first_line').notNull(),
  lineCount: integer('line_count').notNull(),
  body: jsonb('body').notNull(),
}).existing();

// Raw OTEL chunks: one inbound OTLP HTTP request = one receiver file = one row here. The
// normalized per-session result derived from these lives in `logs` with logType 'claude-otel'.
// `costUsdMicros` is integer micros so sums stay exact; nullable because a chunk may carry no
// api_request records at all. (sessionId, chunkKey) is unique so a re-uploaded chunk upserts
// rather than double-counting cost.
export const logsOtel = pgTable(
  'logs_otel',
  {
    id: serial('id').primaryKey(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Cascades on session delete (migration 0045): a chunk is meaningless without its session,
    // and every existing delete path (retention purge, repo/session delete, e2e cleanup) would
    // otherwise fail on an orphan-blocking FK.
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chunkKey: varchar('chunk_key', { length: 255 }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    body: jsonb('body').notNull(),
    costUsdMicros: bigint('cost_usd_micros', { mode: 'bigint' }),
    recordCount: integer('record_count'),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    // OTEL facts projection marker (migration 0078): NULL = pending, -1 = projection failed
    // (re-marked NULL at startup), N = projected with OTEL_PROJECTION_VERSION N.
    otelProjectionVersion: smallint('otel_projection_version'),
  },
  (table) => [
    unique('logs_otel_session_chunk_unique').on(
      table.sessionId,
      table.chunkKey,
    ),
    index('idx_logs_otel_session_id').on(table.sessionId),
    index('idx_logs_otel_user_id').on(table.userId),
    index('idx_logs_otel_session_received_at').on(
      table.sessionId,
      table.receivedAt,
    ),
    index('idx_logs_otel_projection_pending')
      .on(table.id)
      .where(sql`${table.otelProjectionVersion} IS NULL`),
  ],
);

// One row per OTEL `claude_code.api_request` log record (migration 0071). Extracted at
// OTEL ingest (and backfilled from `logs_otel.body`), so utility calls — API calls the
// transcript never records — can be priced per call. `callKey` is the record's `request_id`,
// or `<chunkKey>:<1-based line index>` when it has none; (sessionId, callKey) is unique so a
// re-uploaded chunk upserts instead of double-counting. Token columns are named to match
// `session_stats` so `sessionCostSql` prices them unchanged: telemetry has no cache TTL split,
// so `cache_creation_tokens` lands in `cacheWrite5mTokens`; `*Fast` mirror the plain token
// counts when `speed='fast'`, else 0.
export const otelApiCalls = pgTable(
  'otel_api_calls',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    callKey: varchar('call_key', { length: 255 }).notNull(),
    requestId: varchar('request_id', { length: 255 }),
    querySource: varchar('query_source', { length: 255 }),
    model: varchar('model', { length: 255 }),
    inputTokens: bigint('input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheWrite5mTokens: bigint('cache_write_5m_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheWrite1hTokens: bigint('cache_write_1h_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    webSearchRequests: bigint('web_search_requests', { mode: 'number' })
      .notNull()
      .default(0),
    inputTokensFast: bigint('input_tokens_fast', { mode: 'number' })
      .notNull()
      .default(0),
    outputTokensFast: bigint('output_tokens_fast', { mode: 'number' })
      .notNull()
      .default(0),
    costUsdMicros: bigint('cost_usd_micros', { mode: 'bigint' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('otel_api_calls_session_call_unique').on(
      table.sessionId,
      table.callKey,
    ),
    index('idx_otel_api_calls_session_request_id').on(
      table.sessionId,
      table.requestId,
    ),
  ],
);

// Distinct transcript `requestId`s of a session's assistant lines (migration 0071). Rewritten delete-then-insert with every `session_stats` upsert; an
// `otel_api_calls` row whose request id is absent from its whole session tree here is a
// utility call.
export const sessionRequestIds = pgTable(
  'session_request_ids',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    requestId: varchar('request_id', { length: 255 }).notNull(),
    // Migration 0110: per-call facts of the request id (first line's timestamp, model, the
    // usage of its message's last line, web-search requests). All NULL on rows written before
    // the migration or by an older server; no backfill.
    callAt: timestamp('call_at', { withTimezone: true }),
    model: varchar('model'),
    inputTokens: bigint('input_tokens', { mode: 'number' }),
    outputTokens: bigint('output_tokens', { mode: 'number' }),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' }),
    cacheWrite5mTokens: bigint('cache_write_5m_tokens', { mode: 'number' }),
    cacheWrite1hTokens: bigint('cache_write_1h_tokens', { mode: 'number' }),
    inputTokensFast: bigint('input_tokens_fast', { mode: 'number' }),
    outputTokensFast: bigint('output_tokens_fast', { mode: 'number' }),
    webSearchRequests: bigint('web_search_requests', { mode: 'number' }),
  },
  (table) => [
    primaryKey({
      name: 'session_request_ids_pk',
      columns: [table.sessionId, table.requestId],
    }),
    index('idx_session_request_ids_request_id').on(table.requestId),
  ],
);

// ---------------------------------------------------------------------------
// OTEL facts (migration 0078, 2026-10-30 otel-tabs-traces). Projected from logs_otel chunks and
// from the hook's realtime channel; every row belongs to the ROOT session (the OTEL session.id is
// always the root id) and sub-agent rows are told apart by agent_id. `seq` is the value of
// otel_session_state.seq stamped by the write that last changed the row (the `since=` cursor);
// `change_kind` is 'new' | 'update' | 'confirm' | 'fill' | 'reclass'; `source_mask` bit 1 =
// realtime, bit 2 = chunk. All tables cascade away with their sessions row.
// ---------------------------------------------------------------------------

// One row per OTEL api_request call. call_key = request_id, else 'rec:' + sha1 of the record.
// CHECK (structure IN ('main','subagent','hidden')) lives in migration 0078 only.
export const otelCalls = pgTable(
  'otel_calls',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    callKey: varchar('call_key', { length: 300 }).notNull(),
    requestId: varchar('request_id', { length: 255 }),
    querySource: varchar('query_source', { length: 255 }),
    model: varchar('model', { length: 255 }),
    claudeCodeVersion: varchar('claude_code_version', { length: 64 }),
    promptId: varchar('prompt_id', { length: 255 }),
    agentId: varchar('agent_id', { length: 255 }),
    eventTime: timestamp('event_time', { withTimezone: true }).notNull(),
    inputTokens: bigint('input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    // Per-call OTEL attributes (migration 0088); NULL = not reported.
    cacheWrite5mTokens: bigint('cache_write_5m_tokens', { mode: 'number' }),
    cacheWrite1hTokens: bigint('cache_write_1h_tokens', { mode: 'number' }),
    effort: varchar('effort', { length: 64 }),
    speed: varchar('speed', { length: 64 }),
    skillName: varchar('skill_name', { length: 255 }),
    pluginName: varchar('plugin_name', { length: 255 }),
    agentName: varchar('agent_name', { length: 255 }),
    mcpServerName: varchar('mcp_server_name', { length: 255 }),
    mcpToolName: varchar('mcp_tool_name', { length: 255 }),
    // Migration 0113: `request_status` of the api_request (Claude Code 2.1.349+: 'failed' /
    // 'cancelled' for a broken try); NULL = completed or not reported.
    requestStatus: varchar('request_status', { length: 64 }),
    costUsdMicros: bigint('cost_usd_micros', { mode: 'bigint' }),
    structure: varchar('structure', { length: 16 }).notNull(),
    provisional: boolean('provisional').notNull(),
    sourceMask: smallint('source_mask').notNull(),
    firstSeq: bigint('first_seq', { mode: 'number' }).notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    changeKind: varchar('change_kind', { length: 8 }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'otel_calls_pk',
      columns: [table.sessionId, table.callKey],
    }),
    index('idx_otel_calls_session_seq').on(table.sessionId, table.seq),
    index('idx_otel_calls_session_request_id')
      .on(table.sessionId, table.requestId)
      .where(sql`${table.requestId} IS NOT NULL`),
    index('idx_otel_calls_session_agent_event_time')
      .on(table.sessionId, table.agentId, table.eventTime)
      .where(sql`${table.agentId} IS NOT NULL`),
    index('idx_otel_calls_session_event_time').on(
      table.sessionId,
      table.eventTime,
    ),
  ],
);

// One row per OTEL trace span. `attributes` holds the raw flattened span attributes (or
// over OTEL_SPAN_ATTRIBUTES_MAX_BYTES the largest values dropped and `_truncated`, `_bytes`,
// `_dropped` added, or only { _truncated, _bytes }); `rollup_cost_usd_micros` =
// own cost + the children's rollups.
export const otelSpans = pgTable(
  'otel_spans',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    traceId: varchar('trace_id', { length: 64 }).notNull(),
    spanId: varchar('span_id', { length: 32 }).notNull(),
    parentSpanId: varchar('parent_span_id', { length: 32 }),
    name: varchar('name', { length: 255 }).notNull(),
    startTime: timestamp('start_time', { withTimezone: true }).notNull(),
    endTime: timestamp('end_time', { withTimezone: true }),
    requestId: varchar('request_id', { length: 255 }),
    agentId: varchar('agent_id', { length: 255 }),
    querySource: varchar('query_source', { length: 255 }),
    context: varchar('context', { length: 32 }),
    attributes: jsonb('attributes')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    costUsdMicros: bigint('cost_usd_micros', { mode: 'bigint' }),
    rollupCostUsdMicros: bigint('rollup_cost_usd_micros', { mode: 'bigint' }),
    sourceMask: smallint('source_mask').notNull(),
    firstSeq: bigint('first_seq', { mode: 'number' }).notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    changeKind: varchar('change_kind', { length: 8 }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'otel_spans_pk',
      columns: [table.sessionId, table.traceId, table.spanId],
    }),
    index('idx_otel_spans_session_seq').on(table.sessionId, table.seq),
    index('idx_otel_spans_session_request_id')
      .on(table.sessionId, table.requestId)
      .where(sql`${table.requestId} IS NOT NULL`),
    index('idx_otel_spans_session_start_time').on(
      table.sessionId,
      table.startTime,
    ),
  ],
);

// 5-minute UTC cost rollups of otel_calls per (root session, bucket, structure, query_source,
// model, cc_version, skill, mcp_server, effort, speed). NULL dimensions are stored as '' (for the
// last four, '' = not reported). A key that no longer exists after a
// rebuild is zeroed, never deleted; reads ignore zero rows.
export const otelCostBuckets = pgTable(
  'otel_cost_buckets',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    bucketStart: timestamp('bucket_start', { withTimezone: true }).notNull(),
    structure: varchar('structure', { length: 16 }).notNull(),
    querySource: varchar('query_source', { length: 255 }).notNull().default(''),
    model: varchar('model', { length: 255 }).notNull().default(''),
    ccVersion: varchar('cc_version', { length: 64 }).notNull().default(''),
    skill: varchar('skill', { length: 255 }).notNull().default(''),
    mcpServer: varchar('mcp_server', { length: 255 }).notNull().default(''),
    effort: varchar('effort', { length: 64 }).notNull().default(''),
    speed: varchar('speed', { length: 64 }).notNull().default(''),
    calls: integer('calls').notNull().default(0),
    costUsdMicros: bigint('cost_usd_micros', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    inputTokens: bigint('input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    changeKind: varchar('change_kind', { length: 8 }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'otel_cost_buckets_pk',
      columns: [
        table.sessionId,
        table.bucketStart,
        table.structure,
        table.querySource,
        table.model,
        table.ccVersion,
        table.skill,
        table.mcpServer,
        table.effort,
        table.speed,
      ],
    }),
    index('idx_otel_cost_buckets_session_seq').on(table.sessionId, table.seq),
    index('idx_otel_cost_buckets_user_id').on(table.userId),
  ],
);

// Per-root-session OTEL state: the ingest cursor `seq` and the row every OTEL writer locks
// FOR UPDATE (DD-2 lock order). No row = the root has no OTEL data (hasOtel=false).
export const otelSessionState = pgTable(
  'otel_session_state',
  {
    sessionId: integer('session_id')
      .primaryKey()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    seq: bigint('seq', { mode: 'number' }).notNull().default(0),
    transcriptSeq: bigint('transcript_seq', { mode: 'number' }),
    otelHookVersion: varchar('otel_hook_version', { length: 32 }),
    hasSpans: boolean('has_spans').notNull().default(false),
    hasProvisional: boolean('has_provisional').notNull().default(false),
    rtLastAt: timestamp('rt_last_at', { withTimezone: true }),
    chunkLastAt: timestamp('chunk_last_at', { withTimezone: true }),
    rtGapAt: timestamp('rt_gap_at', { withTimezone: true }),
    rtReceiverId: varchar('rt_receiver_id', { length: 64 }),
    rtBatchSeq: bigint('rt_batch_seq', { mode: 'number' }),
    // Account facts reported by OTEL (migration 0088), latest event wins; NULL = never reported.
    plan: varchar('plan', { length: 64 }),
    seatType: varchar('seat_type', { length: 64 }),
    provider: varchar('provider', { length: 64 }),
    customBaseUrl: varchar('custom_base_url', { length: 1024 }),
    accountEventAt: timestamp('account_event_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('idx_otel_session_state_user_id').on(table.userId),
    index('idx_otel_session_state_created_at').on(table.createdAt),
    // Live view candidate filter (migration 0089); GREATEST ignores NULLs.
    index('idx_otel_session_state_last_at').on(
      sql`(GREATEST(${table.rtLastAt}, ${table.chunkLastAt}))`,
    ),
  ],
);

// Stored lifetime OTEL totals of a root session (migration 0089), derived from otel_calls by
// the OTEL writer: additive deltas while `seq >= MAX(otel_cost_buckets.seq)` of the root, a
// rebuild otherwise. Hidden calls included. Read by the Live view.
export const otelSessionTotals = pgTable('otel_session_totals', {
  sessionId: integer('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  calls: integer('calls').notNull().default(0),
  costUsdMicros: bigint('cost_usd_micros', { mode: 'bigint' })
    .notNull()
    .default(sql`0`),
  inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
  outputTokens: bigint('output_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  firstCallAt: timestamp('first_call_at', { withTimezone: true }),
  lastCallAt: timestamp('last_call_at', { withTimezone: true }),
  seq: bigint('seq', { mode: 'number' }).notNull().default(0),
});

// Stored lifetime OTEL totals per agent of a root session (migration 0089). `agent_key` is
// otel_calls.agent_id, or `main` for calls with no agent_id; hidden calls have no row. An agent
// with no calls left is zeroed, never deleted.
export const otelAgentTotals = pgTable(
  'otel_agent_totals',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    agentKey: varchar('agent_key', { length: 255 }).notNull(),
    agentName: varchar('agent_name', { length: 255 }),
    calls: integer('calls').notNull().default(0),
    costUsdMicros: bigint('cost_usd_micros', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    inputTokens: bigint('input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    firstCallAt: timestamp('first_call_at', { withTimezone: true }),
    lastCallAt: timestamp('last_call_at', { withTimezone: true }),
    seq: bigint('seq', { mode: 'number' }).notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: 'otel_agent_totals_pk',
      columns: [table.sessionId, table.agentKey],
    }),
  ],
);

// Sessions (any node of a tree) whose transcript request ids changed; the projection drain
// claims one row per transaction and reclassifies the root's otel_calls.
export const otelReclassQueue = pgTable('otel_reclass_queue', {
  sessionId: integer('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  queuedAt: timestamp('queued_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  // The root's OTEL seq when the transcript was processed (migration 0108); NULL = covers all.
  otelSeq: bigint('otel_seq', { mode: 'number' }),
});

// Per-call token arrays of a session (migration 0074), one row per session, in the
// columnar shape of SessionCallTokensColumns. Rewritten with every session_stats upsert;
// read by the session-cost recompute for the per-call (tiered) cost path. CHECK
// (jsonb_typeof(calls) = 'object') lives in migration 0074 only.
export const sessionCallTokens = pgTable('session_call_tokens', {
  sessionId: integer('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  calls: jsonb('calls').$type<SessionCallTokensColumns>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Columnar per-call token arrays (`session_call_tokens.calls`). Every present key holds
 * one number per call in first-seen order; a missing key reads as all zeros.
 */
export interface SessionCallTokensColumns {
  inputTokens?: number[];
  outputTokens?: number[];
  cacheReadTokens?: number[];
  cacheWrite5mTokens?: number[];
  cacheWrite1hTokens?: number[];
  inputTokensFast?: number[];
  outputTokensFast?: number[];
  /** Per-call `usage.server_tool_use.web_search_requests`; absent on older rows. */
  webSearchRequests?: number[];
  /**
   * Run-length per-call effort level, `[[level | null, count], …]` in call order (counts sum
   * to the call count; `null` = not reported). Absent when no call reported a level.
   */
  effort?: [string | null, number][];
}

// A session's stored cost and its breakdown (migration 0074), one row per session.
// Every session-cost reader reads `cost` from here; NULL cost = unpriced. `stale` rows
// are recomputed by the session-cost sweeper.
export const sessionCosts = pgTable(
  'session_costs',
  {
    sessionId: integer('session_id')
      .primaryKey()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    // session_stats.model with any -YYYYMMDD suffix stripped.
    modelId: varchar('model_id'),
    // The top ancestor's price date (sessionPriceDateSql).
    priceDate: date('price_date').notNull(),
    pricingEffectiveFrom: date('pricing_effective_from'),
    pricingSource: varchar('pricing_source', { length: 16 }),
    cost: doublePrecision('cost'),
    costInput: doublePrecision('cost_input'),
    costOutput: doublePrecision('cost_output'),
    costCacheRead: doublePrecision('cost_cache_read'),
    costCacheWrite5m: doublePrecision('cost_cache_write_5m'),
    costCacheWrite1h: doublePrecision('cost_cache_write_1h'),
    costWebSearch: doublePrecision('cost_web_search'),
    costFastSurcharge: doublePrecision('cost_fast_surcharge'),
    // Informational: total minus the same tokens at base rates; never a summand.
    costTierDelta: doublePrecision('cost_tier_delta'),
    // 'unknown-model' or NULL.
    unavailableReason: varchar('unavailable_reason', { length: 32 }),
    stale: boolean('stale').notNull().default(false),
    computedAt: timestamp('computed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Partial: `WHERE stale` — defined in migration 0074 (Drizzle mirror below).
    index('idx_session_costs_stale')
      .on(table.sessionId)
      .where(sql`stale`),
    index('idx_session_costs_model_date').on(table.modelId, table.priceDate),
  ],
);

// Per-(session, model, effort level) split of a session's stored cost (migration 0111).
// Written only by the session-cost recompute in the same pass as `session_costs`, so the
// rows of a session sum to `session_costs.cost`. `effort = ''` = not reported (also the
// remainder the per-call rows do not cover); `model_id = ''` = unknown; NULL cost = unpriced.
// A session with no rows reads as one not-reported bucket priced at `session_costs.cost`.
export const sessionEffortCosts = pgTable(
  'session_effort_costs',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    modelId: varchar('model_id', { length: 255 }).notNull().default(''),
    effort: varchar('effort', { length: 64 }).notNull().default(''),
    calls: integer('calls').notNull().default(0),
    inputTokens: bigint('input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cost: doublePrecision('cost'),
    computedAt: timestamp('computed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'session_effort_costs_pkey',
      columns: [table.sessionId, table.modelId, table.effort],
    }),
  ],
);

export const logRepositories = pgTable(
  'log_repositories',
  {
    logId: integer('log_id')
      .notNull()
      .references(() => logs.id, { onDelete: 'cascade' }),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.logId, table.repoId] })],
);

/**
 * Session tags (migration 0099): `key = value` pairs of a ROOT session. `source = 'otel'` rows
 * come from the session's OTEL resource attributes (written by the OTEL projection);
 * `source = 'config'` rows are the legacy hook-config `context` labels copied once by the
 * migration (read-only history). A key may carry several values per session. Soft delete
 * (`purgeSessionChildData`) removes the rows explicitly; a hard delete cascades.
 */
export const sessionTags = pgTable(
  'session_tags',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: text('value').notNull(),
    source: varchar('source', { length: 32 })
      .$type<'otel' | 'config'>()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('session_tags_session_key_value_source_unique').on(
      table.sessionId,
      table.key,
      table.value,
      table.source,
    ),
    // `tag=` EXISTS filters and the discovery endpoint look pairs up by key / value.
    index('session_tags_key_value_session_idx').on(
      table.key,
      table.value,
      table.sessionId,
    ),
  ],
);

export const teams = pgTable(
  'teams',
  {
    /** Id of the team, for `teamId` of the other routes. */
    id: serial('id').primaryKey(),
    /** Name of the team. No two teams have the same. */
    name: varchar('name').notNull().unique(),
    /** Id of the user who owns the team. */
    ownerId: integer('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** When the team was created, ISO 8601. */
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * What members see of each other: `transparent` (everybody sees all sessions) or `restricted`
     * (only the owner, the managers and the trainers see the sessions of others).
     */
    accessMode: teamAccessModeEnum('access_mode')
      .notNull()
      .default('restricted'),
  },
  (table) => [index('idx_teams_owner_id').on(table.ownerId)],
);

export const teamMembers = pgTable(
  'team_members',
  {
    teamId: integer('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    canInvite: boolean('can_invite').notNull().default(false),
    isManager: boolean('is_manager').notNull().default(false),
    isAdlcTrainer: boolean('is_adlc_trainer').notNull().default(false),
    disclosureAcknowledgedAt: timestamp('disclosure_acknowledged_at', {
      withTimezone: true,
    }),
    joinedAt: timestamp('joined_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.teamId, table.userId] })],
);

export const teamRepositories = pgTable(
  'team_repositories',
  {
    id: serial('id').primaryKey(),
    teamId: integer('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    repoUrl: varchar('repo_url', { length: 4000 }).notNull(),
    addedAt: timestamp('added_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    // What the team sees of a session that no session rule of the link matches.
    sessionPolicy: varchar('session_policy', { length: 8 })
      .$type<'allow' | 'deny'>()
      .notNull()
      .default('allow'),
  },
  (table) => [
    unique().on(table.teamId, table.repoUrl),
    check(
      'team_repositories_session_policy_check',
      sql`${table.sessionPolicy} IN ('allow', 'deny')`,
    ),
  ],
);

/**
 * Migration 0119: the ordered tag rules of a team repository link. An expression is parsed by
 * `@loghub/session-rules`; a save replaces the whole list of the link.
 */
export const teamRepositorySessionRules = pgTable(
  'team_repository_session_rules',
  {
    id: serial('id').primaryKey(),
    teamRepositoryId: integer('team_repository_id')
      .notNull()
      .references(() => teamRepositories.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    expression: text('expression').notNull(),
  },
  (table) => [
    unique('team_repository_session_rules_link_position_unique').on(
      table.teamRepositoryId,
      table.position,
    ),
  ],
);

/**
 * Migration 0119: the ROOT sessions that match a rule of a team repository link, with the first
 * matching rule and the tags that made it match. Written by `session-rules-writer.ts`. Soft delete
 * (`purgeSessionChildData`) removes the rows explicitly; a hard delete and an unlink cascade.
 */
export const teamRepositorySessionMatches = pgTable(
  'team_repository_session_matches',
  {
    teamRepositoryId: integer('team_repository_id')
      .notNull()
      .references(() => teamRepositories.id, { onDelete: 'cascade' }),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    ruleId: integer('rule_id')
      .notNull()
      .references(() => teamRepositorySessionRules.id, { onDelete: 'cascade' }),
    matchedTags: jsonb('matched_tags')
      .$type<{ key: string; value: string }[]>()
      .notNull()
      .default([]),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.teamRepositoryId, table.sessionId] }),
    index('idx_team_repository_session_matches_session').on(table.sessionId),
    index('idx_team_repository_session_matches_rule').on(table.ruleId),
  ],
);

/**
 * Migration 0119: background queue of the recalculation that follows a change of a link's session
 * rules. No row = the rules are applied; until then the team sees only the root sessions up to
 * `cursorSessionId`. Cascaded with the link.
 */
export const teamSessionRulesQueue = pgTable('team_session_rules_queue', {
  teamRepositoryId: integer('team_repository_id')
    .primaryKey()
    .references(() => teamRepositories.id, { onDelete: 'cascade' }),
  status: varchar('status', { length: 16 }).notNull().default('pending'),
  rulesVersion: integer('rules_version').notNull().default(1),
  cursorSessionId: integer('cursor_session_id').notNull().default(0),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  enqueuedAt: timestamp('enqueued_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Migration 0082: background queue of the team-scope recompute that follows adding a
 * repository to a team (`TeamRepoRecomputeService`). One row per team link while its
 * recompute is pending (`pending` / `processing`) or gave up (`failed`); deleted on success,
 * cascaded with the link. `GET /teams/:teamId/repositories` reports `recomputePending` from it.
 */
export const teamRepoRecomputeQueue = pgTable('team_repo_recompute_queue', {
  teamRepositoryId: integer('team_repository_id')
    .primaryKey()
    .references(() => teamRepositories.id, { onDelete: 'cascade' }),
  status: varchar('status', { length: 16 }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  enqueuedAt: timestamp('enqueued_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const invitations = pgTable(
  'invitations',
  {
    id: serial('id').primaryKey(),
    teamId: integer('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    inviterId: integer('inviter_id')
      .notNull()
      .references(() => users.id),
    inviteeId: integer('invitee_id')
      .notNull()
      .references(() => users.id),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('idx_invitations_team_id').on(table.teamId)],
);
// Note: partial unique index (team_id, invitee_id) WHERE status = 'pending'
// is defined in the raw SQL migration only — Drizzle ORM does not support
// WHERE clauses on unique indexes declaratively.

// A model carries one row per price change, keyed by (model_id, effective_from).
// Readers must select the newest row that has already taken effect:
//   WHERE effective_from <= CURRENT_DATE ORDER BY effective_from DESC LIMIT 1
// Selecting by model_id alone can return a future-dated row and overcharge.
export const modelPricing = pgTable(
  'model_pricing',
  {
    modelId: varchar('model_id').notNull(),
    priceIn: numeric('price_in', { precision: 10, scale: 6 }).notNull(),
    priceOut: numeric('price_out', { precision: 10, scale: 6 }).notNull(),
    priceCacheR: numeric('price_cache_r', {
      precision: 10,
      scale: 6,
    }).notNull(),
    /**
     * @deprecated Superseded by `priceCacheW5m` / `priceCacheW1h`. Kept — not
     * dropped — so the migration stays non-destructive; it carries the 5m rate. No
     * reader depends on it any more; dropping it is a separate, later cleanup.
     */
    priceCacheW: numeric('price_cache_w', {
      precision: 10,
      scale: 6,
    }).notNull(),
    // Cache-write rates split by TTL: a 1h cache write costs 2x price_in
    // (= price_cache_w * 1.6), a 5m one 1.25x price_in (= price_cache_w).
    priceCacheW5m: numeric('price_cache_w_5m', {
      precision: 10,
      scale: 6,
    })
      .notNull()
      .default('0'),
    priceCacheW1h: numeric('price_cache_w_1h', {
      precision: 10,
      scale: 6,
    })
      .notNull()
      .default('0'),
    // USD per web-search request — a per-request price, NOT per million tokens.
    // 0 for third-party models, which offer no server tools.
    priceWebSearch: numeric('price_web_search', {
      precision: 10,
      scale: 6,
    })
      .notNull()
      .default('0'),
    currency: varchar('currency', { length: 3 }).notNull().default('USD'),
    effectiveFrom: date('effective_from').notNull(),
    charsPerToken: numeric('chars_per_token', { precision: 6, scale: 3 }),
    contextLength: integer('context_length'),
    // Origin of this price version: 'anthropic' | 'openrouter' | 'manual' | 'override'.
    // The newest effective row's source is the model's current source.
    source: varchar('source', { length: 16 }).notNull().default('manual'),
    // Prompt-length price tiers, sorted ascending by aboveTokens; NULL = no tiers
    // (an empty array is stored as NULL). Validated by validatePricingTiers.
    tiers: jsonb('tiers').$type<PricingTier[]>(),
  },
  (table) => [primaryKey({ columns: [table.modelId, table.effectiveFrom] })],
);
// Note: CHECK constraint model_pricing_source_check (source IN ('anthropic',
// 'openrouter','manual','override')) is defined in the raw SQL migration 0066 only —
// it is not mirrored in Drizzle. Likewise CHECK model_pricing_tiers_array_chk
// (tiers IS NULL OR jsonb_typeof(tiers) = 'array') lives in migration 0074 only.

// Per-model facts that do not belong to a price version: when an unpriced model was
// first seen, and the base price hidden under an active override. An unpriced model
// has a row here and NO model_pricing row.
export const modelPricingMeta = pgTable('model_pricing_meta', {
  modelId: varchar('model_id', { length: 255 }).primaryKey(),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }),
  overrideBaseSource: varchar('override_base_source', { length: 16 }),
  overrideBasePriceIn: numeric('override_base_price_in', {
    precision: 10,
    scale: 6,
  }),
  overrideBasePriceOut: numeric('override_base_price_out', {
    precision: 10,
    scale: 6,
  }),
  overrideBasePriceCacheR: numeric('override_base_price_cache_r', {
    precision: 10,
    scale: 6,
  }),
  overrideBasePriceCacheW5m: numeric('override_base_price_cache_w_5m', {
    precision: 10,
    scale: 6,
  }),
  overrideBasePriceCacheW1h: numeric('override_base_price_cache_w_1h', {
    precision: 10,
    scale: 6,
  }),
  overrideBasePriceWebSearch: numeric('override_base_price_web_search', {
    precision: 10,
    scale: 6,
  }),
  overrideBaseCharsPerToken: numeric('override_base_chars_per_token', {
    precision: 6,
    scale: 3,
  }),
  overrideBaseContextLength: integer('override_base_context_length'),
  // Tiers of the base price hidden under an override; NULL = no tiers.
  overrideBaseTiers: jsonb('override_base_tiers').$type<PricingTier[]>(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
// Note: CHECK constraint model_pricing_meta_override_base_source_check
// (override_base_source IN ('anthropic','openrouter')) is defined in the raw SQL
// migration 0066 only — it is not mirrored in Drizzle. Likewise CHECK
// model_pricing_meta_override_base_tiers_array_chk (override_base_tiers IS NULL OR
// jsonb_typeof(override_base_tiers) = 'array') lives in migration 0074 only.

// One row per price source ('anthropic', 'openrouter'): last attempt/success and
// outcome. The 'anthropic' row is also the cluster claim for the daily fetch.
export const modelPricingFetchState = pgTable('model_pricing_fetch_state', {
  source: varchar('source', { length: 16 }).primaryKey(),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
  lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
  lastResult: varchar('last_result', { length: 16 }),
  lastCounts: jsonb('last_counts').$type<Record<string, number>>(),
  lastError: text('last_error'),
});

export const deletedSessionLog = pgTable(
  'deleted_session_log',
  {
    id: serial('id').primaryKey(),
    sessionId: varchar('session_id', { length: 255 }).notNull(),
    sessionPk: integer('session_pk').notNull(),
    ownerUserId: integer('owner_user_id'),
    deletedByUserId: integer('deleted_by_user_id'),
    deletedAt: timestamp('deleted_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    startTime: timestamp('start_time', { withTimezone: true }),
    endTime: timestamp('end_time', { withTimezone: true }),
    workTimeMs: bigint('work_time_ms', { mode: 'number' }),
    totalCost: numeric('total_cost', { precision: 14, scale: 8 }),
    // Migration 0096: repositories.repo_url of the deleted tree's root (lowest repo_id linked
    // to its artisyn log), copied to descendant rows, so a repository deletion can clear its
    // tombstones. NULL on rows written before 0096 or when the root had no repository.
    repositoryUrl: varchar('repository_url', { length: 2048 }),
  },
  (table) => [
    // One audit row per session, ever — also the idempotency primitive
    // `SessionsService.hardPurgeExpiredSessions()` claims against via
    // `onConflictDoNothing` so overlapping purge runs (multiple prod
    // instances ticking concurrently) can't double-purge the same session.
    unique('deleted_session_log_session_pk_unique').on(table.sessionPk),
    // Migration 0096: tombstone lookup by session id, fresh start by owner / repository.
    index('idx_deleted_session_log_session_id').on(table.sessionId),
    index('idx_deleted_session_log_owner').on(table.ownerUserId),
    index('idx_deleted_session_log_repo_url').on(table.repositoryUrl),
  ],
);

export const sessionStats = pgTable('session_stats', {
  sessionId: integer('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  model: varchar('model'),
  inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
  outputTokens: bigint('output_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  // TTL split of cacheWriteTokens. Invariant (test-enforced, not a DB constraint):
  // cacheWrite5mTokens + cacheWrite1hTokens = cacheWriteTokens.
  cacheWrite5mTokens: bigint('cache_write_5m_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  cacheWrite1hTokens: bigint('cache_write_1h_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  // Per-session sum of usage.server_tool_use.web_search_requests. Priced per request
  // at model_pricing.price_web_search, not per million tokens.
  webSearchRequests: bigint('web_search_requests', { mode: 'number' })
    .notNull()
    .default(0),
  // Fast-mode (usage.speed = 'fast') token counts. These are SUBSETS of inputTokens /
  // outputTokens above, which keep their "grand total" semantics — so
  // fast + standard = the per-category total by construction, and no existing consumer
  // shifts. Fast tokens are billed at FAST_MODE_MULTIPLIER x the standard rate, which
  // the cost formula expresses as a surcharge on the grand total.
  inputTokensFast: bigint('input_tokens_fast', { mode: 'number' })
    .notNull()
    .default(0),
  outputTokensFast: bigint('output_tokens_fast', { mode: 'number' })
    .notNull()
    .default(0),
  workTimeMs: bigint('work_time_ms', { mode: 'number' }).notNull().default(0),
  filesEditedWritten: integer('files_edited_written').notNull().default(0),
  linesChanged: integer('lines_changed').notNull().default(0),
  imageCount: integer('image_count').notNull().default(0),
  imageTotalBytes: bigint('image_total_bytes', { mode: 'number' })
    .notNull()
    .default(0),
  mcpCallsTotal: integer('mcp_calls_total').notNull().default(0),
  mcpCallsByServer: jsonb('mcp_calls_by_server')
    .$type<Record<string, number>>()
    .notNull()
    .default({}),
  // Diff-based lines of the Edit/Write calls and of the shell commands: the line figure of
  // every page, `costPerLine` included. `linesChanged` above counts lines *written* by
  // Edit/Write (no delta, no removals) and is kept for the API only.
  linesAdded: integer('lines_added').notNull().default(0),
  linesRemoved: integer('lines_removed').notNull().default(0),
  commitCount: integer('commit_count').notNull().default(0),
  prCount: integer('pr_count').notNull().default(0),
  turnCount: integer('turn_count').notNull().default(0),
  // Coverage of the diff-based line counts, so every surface can state "over N of M
  // Edit/Write calls". Sub-agent transcripts omit `toolUseResult` on ~88% of their
  // Edit/Write calls, so coverage is published rather than guessed.
  diffLinesCoveredCalls: integer('diff_lines_covered_calls')
    .notNull()
    .default(0),
  diffLinesTotalCalls: integer('diff_lines_total_calls').notNull().default(0),
  // File changes by shell commands (migration 0120), from the diff that Claude Code records with
  // a Bash result. The two line columns are a part of `linesAdded` / `linesRemoved`.
  // `shellCalls` > 0 with `shellChangeCalls` = 0 can mean "changed nothing" or "Claude Code
  // recorded no diffs": the transcript does not tell them apart.
  shellCalls: integer('shell_calls').notNull().default(0),
  shellChangeCalls: integer('shell_change_calls').notNull().default(0),
  shellLinesAdded: integer('shell_lines_added').notNull().default(0),
  shellLinesRemoved: integer('shell_lines_removed').notNull().default(0),
  shellFilesWithoutLines: integer('shell_files_without_lines')
    .notNull()
    .default(0),
  // Per-`service_tier` token split; messages lacking the field land in an 'unknown' key.
  tokenByServiceTier: jsonb('token_by_service_tier')
    .$type<Record<string, ServiceTierTokens>>()
    .notNull()
    .default({}),
  // Denormalized OTEL telemetry cost, in micro-USD (same unit as
  // logs_otel.cost_usd_micros). NULL = no telemetry signal (no claude-otel chunk ever
  // ingested, or the recomputed aggregate is exactly 0); any other value is the
  // confirmed total. Owned exclusively by upsertSessionTelemetryCost() —
  // upsertSessionStatsRow() never writes it (see the exclusion note there).
  telemetryCost: bigint('telemetry_cost', { mode: 'bigint' }),
  // Change surface — own-scope, per-node counters only.
  // All four are NULLABLE WITH NO DEFAULT, following the `telemetryCost` precedent:
  // NULL means "not recomputed yet" and is what makes every change-surface surface
  // render "no data" instead of a fabricated `0`. `csComputedAt` is the marker — it is
  // set whenever the extractor ran, INCLUDING when it found zero changed paths (the three
  // counters are then `0`, not NULL), which is what separates a genuine zero-change
  // session from a never-recomputed one. The only successful extraction that leaves it
  // NULL is the unknown-repo-root state, where no path can be normalised and every count
  // would be a lie.
  //
  // Concentration is deliberately NOT stored here: it is not composable (a per-node value
  // cannot be summed or averaged into a tree/repo value), so it is always recomputed from
  // `session_changed_paths` at read time. These four columns are likewise NOT part of
  // `treeMetricsSumColumns()`.
  csChangedFiles: integer('cs_changed_files'),
  csFoldersTouched: integer('cs_folders_touched'),
  csOutsideRepoFiles: integer('cs_outside_repo_files'),
  csComputedAt: timestamp('cs_computed_at', { withTimezone: true }),
  // Claude Code version check (migration 0065). Both NULLABLE WITH NO DEFAULT
  // (NULL = unknown). `claudeVersion` is the highest valid version on the session's own
  // transcript lines (written by upsertSessionStatsRow); `claudeVersionOtel` is the
  // highest OTEL `service.version` seen on its claude-otel chunks, owned exclusively by
  // upsertSessionClaudeVersionOtel() and only ever raised. Readers use
  // COALESCE(claude_version, claude_version_otel), so the transcript value wins.
  claudeVersion: varchar('claude_version', { length: 64 }),
  claudeVersionOtel: varchar('claude_version_otel', { length: 64 }),
  // Latest hook-reported OTEL status of the session (migration 0079). All NULLABLE WITH NO
  // DEFAULT (NULL = no status reported). Written only by the otel-status ingest; the latest
  // event timestamp (otelStatus.timestamp) wins.
  otelState: varchar('otel_state', { length: 16 }),
  otelReason: varchar('otel_reason', { length: 32 }),
  otelStatus: jsonb('otel_status'),
  // Session-list flags (migration 0080), derived from the session's own claude transcript by
  // computeSessionListFlags() (logs/session-list-flags.ts) so the session list never scans
  // logs.body. Written by upsertSessionStatsRow() for non-subagent transcripts only (a
  // sub-agent upload/recompute leaves them untouched); rows from before 0080 are filled by
  // the startup backfill. `listFlagsVersion` NULL = not computed yet (or stale rules: it
  // holds SESSION_LIST_FLAGS_VERSION once written).
  // Partial index (raw SQL in 0080, not expressible here):
  //   idx_session_stats_list_flags_pending ON session_stats (session_id)
  //   WHERE list_flags_version IS NULL — lets the backfill find pending rows cheaply.
  mainModel: varchar('main_model'),
  hasWorkflow: boolean('has_workflow').notNull().default(false),
  hasMainAssistant: boolean('has_main_assistant').notNull().default(false),
  listFlagsVersion: smallint('list_flags_version'),
  // Migration 0081 (list flags v2): number of lines in the session's own `claude` log
  // (jsonb_array_length(logs.body)), so the analytics timeline never detoasts the body to
  // count them. Same owner and backfill as the flags above; NULL = no claude log, or not
  // computed yet. 0081 resets list_flags_version of v1 rows so the backfill fills it.
  claudeLineCount: integer('claude_line_count'),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  // Migration 0096: workflow runs (WorkflowRun[]) extracted from the session's own claude
  // transcript at ingest, so readers never parse the body. NULL for sub-agent sessions or not
  // computed yet; `workflowsVersion` NULL = not computed yet (WORKFLOWS_VERSION once written).
  // Partial index (raw SQL in 0096, like list flags above):
  //   idx_session_stats_workflows_pending ON session_stats (session_id)
  //   WHERE workflows_version IS NULL — the workflows backfill's queue.
  workflows: jsonb('workflows'),
  workflowsVersion: smallint('workflows_version'),
  // Migration 0121: the last main-thread answer of the session's own claude transcript, which
  // `logs.endTime` is combined from. Root transcripts only, like the list flags. NULL = not
  // computed yet, or there is no answer.
  lastAnswerAt: timestamp('last_answer_at', { withTimezone: true }),
});

/**
 * Session tree roots whose claude / claude-subagent stats must be re-extracted because the
 * tree's artisyn edit records changed (migration 0096). Written by `LogsService` on artisyn
 * ingest, drained by `SessionReextractService`. An old `requestedAt` marks the session's
 * derived figures as lagging; one in 2099 is a history backfill (migration 0120), taken last.
 */
export const sessionReextractQueue = pgTable('session_reextract_queue', {
  sessionPk: integer('session_pk')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  requestedAt: timestamp('requested_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** One `service_tier` bucket's token totals inside `sessionStats.tokenByServiceTier`. */
export interface ServiceTierTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

/**
 * Per-session, per-tool call statistics.
 *
 * Unscoped — no `team_id` / `user_id` — because, exactly like `sessionStats` and unlike
 * `sessionFileStats` / `sessionCauseStats`, nothing about these figures depends on a scoped
 * `repo_config` field. A real table rather than a jsonb column on `sessionStats` so that
 * repository-scope aggregation is a plain indexed `GROUP BY tool_name`, which is what the
 * "no `logs.body` parsing at request time" requirement needs.
 *
 * `durationMsTotal` exists only to derive an exact *mean*. It must never be surfaced as a
 * "total tool time" figure: a single assistant message can issue several `tool_use` blocks
 * that run concurrently, so their durations overlap in wall clock. `parallelBatchCalls`
 * records how many of this tool's calls were in such a batch.
 */
export const sessionToolStats = pgTable(
  'session_tool_stats',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    toolName: varchar('tool_name', { length: 128 }).notNull(),
    calls: integer('calls').notNull().default(0),
    failures: integer('failures').notNull().default(0),
    unresolved: integer('unresolved').notNull().default(0),
    durationCoveredCalls: integer('duration_covered_calls')
      .notNull()
      .default(0),
    durationMsTotal: bigint('duration_ms_total', { mode: 'number' })
      .notNull()
      .default(0),
    durationMsMax: bigint('duration_ms_max', { mode: 'number' })
      .notNull()
      .default(0),
    // Counts in the eleven fixed buckets of `tool-stats.ts`
    // (DURATION_BUCKET_LOWER_BOUNDS_MS). Per-session medians cannot be averaged, so the
    // repository-scope p50 is interpolated from the summed histogram and flagged
    // approximate. The bucket bounds are therefore append-only — changing one invalidates
    // every stored histogram.
    durationMsHistogram: jsonb('duration_ms_histogram')
      .$type<number[]>()
      .notNull()
      .default([]),
    durationBySource: jsonb('duration_by_source')
      .$type<Record<string, number>>()
      .notNull()
      .default({}),
    parallelBatchCalls: integer('parallel_batch_calls').notNull().default(0),
  },
  (table) => [
    index('idx_session_tool_stats_session_id').on(table.sessionId),
    // Enforced in SQL as a unique *index* rather than a table constraint, because
    // `ALTER TABLE ... ADD CONSTRAINT` has no `IF NOT EXISTS` form and every migration in
    // this repo must be re-runnable. The uniqueness guarantee is identical.
    uniqueIndex('session_tool_stats_session_tool_unique').on(
      table.sessionId,
      table.toolName,
    ),
  ],
);

/**
 * Harness elements inventory of record. One row per `(repo_id, kind, name)` —
 * upserted on every artisyn upload from the self-report events,
 * never derived from usage. `first_seen` is set on insert and
 * `last_seen` is bumped on every re-report; neither is ever cleared when an element
 * stops being reported, so removed/renamed elements persist and are flagged `removed`
 * by the report (last_seen older than the repo's current
 * `repositories.harness_inventory_reported_at`).
 *
 * Built-in `tool`-kind rows (mirrored server-side from
 * `client/src/viewer/lib/tools/registry.ts` in `builtin-tools.ts`) are seeded once per
 * repo, read-only, with `first_seen`/`last_seen` both `NULL` — they always exist and were
 * never "added" by a specific repo, so they are never `removed`.
 *
 * `mcp_server` is non-null only for `tool`-kind rows sourced from an MCP server (the
 * `name` already carries the `mcp__<server>__<tool>` prefix, same convention as
 * `sessionToolStats.toolName`). `mcp_connected`/`schema_size_tokens` are meaningful only
 * for `kind='mcp'` / MCP-sourced `tool` rows respectively.
 */
export const harnessElements = pgTable(
  'harness_elements',
  {
    id: serial('id').primaryKey(),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 16 }).notNull(), // 'skill' | 'rule' | 'mcp' | 'tool'
    name: varchar('name', { length: 255 }).notNull(),
    mcpServer: varchar('mcp_server', { length: 128 }),
    mcpConnected: boolean('mcp_connected'),
    schemaSizeTokens: integer('schema_size_tokens'),
    // Meaningful only for kind='skill': 'project' (.claude/skills/) | 'plugin' (~/.claude/plugins/)
    // | NULL (older hook never reported it). Powers the "project skills only" report filter.
    source: varchar('source', { length: 16 }),
    firstSeen: timestamp('first_seen', { withTimezone: true }),
    lastSeen: timestamp('last_seen', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('harness_elements_repo_kind_name_unique').on(
      table.repoId,
      table.kind,
      table.name,
    ),
    index('idx_harness_elements_repo_id').on(table.repoId),
  ],
);

/**
 * Per-session harness element usage facts. One row per
 * `(session_id, kind, name)`, written alongside `sessionToolStats` in
 * `LogsService.upsert()`'s `claude`/`claude-subagent` branch, delete-then-reinsert per
 * session — mirrors `session-tool-stats-writer.ts`.
 *
 * `skill`/`rule` rows are written from the artisyn branch instead:
 * one `uses=1` row per element present in that session's own inventory self-report,
 * upserted (`ON CONFLICT ... DO UPDATE SET uses = 1`), not additive.
 *
 * `is_initial` is meaningful only for `kind='tool'` rows: whether the
 * tool's first `tool_use` in this session preceded its name appearing in a
 * `deferred_tools_delta` attachment. NULL for skill/rule/mcp rows.
 */
export const sessionHarnessUsage = pgTable(
  'session_harness_usage',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 16 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    mcpServer: varchar('mcp_server', { length: 128 }),
    uses: integer('uses').notNull().default(0),
    inputTokens: bigint('input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    isInitial: boolean('is_initial'),
  },
  (table) => [
    uniqueIndex('session_harness_usage_session_kind_name_unique').on(
      table.sessionId,
      table.kind,
      table.name,
    ),
    index('idx_session_harness_usage_session_id').on(table.sessionId),
  ],
);

/**
 * Per-session changed-path facts. One row per `(session_id, path_key)` — one
 * *logical* changed path per session: the writer aggregates every edit
 * call's facts by `path_key` before inserting, so `D:\a\repo\src\X.ts` and
 * `/home/u/repo/src/x.ts` seen in the same session become one row, never two. Keying on the
 * verbatim `raw_path` instead would double-count `lines_added`/`lines_removed`/`edit_calls`
 * for one logical file.
 *
 * Written by `session-changed-paths-writer.ts`, delete-then-reinsert per session — the
 * `session-tool-stats-writer.ts` convention. Like every other per-session facts table in
 * this schema (`session_tool_stats`, `session_harness_usage`, `session_file_stats`) it has
 * no surrogate primary key: the unique index below is the key.
 *
 * `raw_path` holds the first raw spelling seen for that key, so the normalised columns can
 * be recomputed later without re-parsing the transcript — that is what lets
 * `renormaliseSessionChangedPaths()` self-heal a session whose `artisyn` log (and therefore
 * its repo root) arrived after the agent transcript. Both path columns
 * are truncated to 1024 characters at write time so the `(session_id, path_key)` btree
 * unique index can never hit Postgres' 2704-byte index-row limit.
 *
 * The `*_key` columns are the case-folded identity / `GROUP BY` keys; `rel_path` and
 * `folder` keep their original case because they are displayed. Every normalised column is
 * NULL when the path could not be resolved against a repo root — `outside_repo`
 * distinguishes "outside the repo" from "repo root never learned".
 *
 * `change_kind` is `added | modified | deleted`; `deleted` comes only from the recorded file
 * changes of a shell command. It must never be read as diff *coverage* — that is
 * `diff_covered_calls` out of `edit_calls`.
 */
export const sessionChangedPaths = pgTable(
  'session_changed_paths',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    pathKey: varchar('path_key', { length: 1024 }).notNull(),
    rawPath: varchar('raw_path', { length: 1024 }).notNull(),
    relPath: text('rel_path'),
    relPathKey: text('rel_path_key'),
    folder: text('folder'),
    folderKey: text('folder_key'),
    topModuleKey: text('top_module_key'),
    depth: integer('depth'),
    fileKind: varchar('file_kind', { length: 16 }), // 'source' | 'test' | 'config' | 'docs' | 'other'
    extension: varchar('extension', { length: 32 }), // lowercased, no dot; '' when none
    outsideRepo: boolean('outside_repo').notNull().default(false),
    changeKind: varchar('change_kind', { length: 16 }).notNull(), // 'added' | 'modified' | 'deleted'
    editCalls: integer('edit_calls').notNull().default(0),
    diffCoveredCalls: integer('diff_covered_calls').notNull().default(0),
    linesAdded: integer('lines_added').notNull().default(0),
    linesRemoved: integer('lines_removed').notNull().default(0),
  },
  (table) => [
    // Enforced in SQL as a unique *index* rather than a table constraint, because
    // `ALTER TABLE ... ADD CONSTRAINT` has no `IF NOT EXISTS` form and every migration in
    // this repo must be re-runnable. The uniqueness guarantee is identical.
    uniqueIndex('session_changed_paths_session_path_key_unique').on(
      table.sessionId,
      table.pathKey,
    ),
    index('idx_session_changed_paths_session_id').on(table.sessionId),
    index('idx_session_changed_paths_session_folder').on(
      table.sessionId,
      table.folderKey,
    ),
  ],
);

/**
 * Repository code-size snapshots — the denominator for "share of the codebase
 * touched". One row per `(repo_id, captured_at, branch)`, uploaded by the hook at most
 * once per 6 hours.
 *
 * A history, not one current row per repo: a report divides by the newest snapshot *at or
 * before its period end*, never by today's. Growth is bounded by the
 * writer, which prunes everything outside the newest `REPO_CODE_INVENTORY_KEEP` rows for
 * that repo after each insert.
 *
 * `branch` is `NOT NULL DEFAULT ''` rather than nullable on purpose: Postgres treats NULLs
 * as distinct in a unique index, so a nullable column would make the index below never
 * collide and a re-uploaded snapshot would insert a duplicate instead of being idempotent.
 */
export const repoCodeInventory = pgTable(
  'repo_code_inventory',
  {
    id: serial('id').primaryKey(),
    repoId: integer('repo_id')
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull(),
    branch: varchar('branch', { length: 255 }).notNull().default(''),
    commitSha: varchar('commit_sha', { length: 40 }),
    trackedFiles: integer('tracked_files').notNull(),
    trackedLines: bigint('tracked_lines', { mode: 'number' }).notNull(),
    trackedBinaryFiles: integer('tracked_binary_files').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Makes a re-uploaded snapshot idempotent (see the `branch` note above).
    uniqueIndex('repo_code_inventory_repo_captured_branch_unique').on(
      table.repoId,
      table.capturedAt,
      table.branch,
    ),
    // Serves the newest-at-or-before lookup.
    index('idx_repo_code_inventory_repo_captured_at').on(
      table.repoId,
      table.capturedAt,
    ),
  ],
);

/** A named group of files. */
export interface FileCategory {
  /** Unique in the list, at most 64 characters. */
  name: string;
  /**
   * JavaScript regular expressions matched against the path from the repository root, with forward
   * slashes. A file belongs to the category when any of them matches.
   */
  patterns: string[];
}

/** Settings of a repository. */
export interface RepoConfigJson {
  /**
   * How files are grouped in the statistics, at most 20 categories. The first one that matches a
   * file wins; a file without a match counts as `code`.
   */
  fileCategories: FileCategory[];
  // Per-turn cache-creation token count at or above which a turn counts as
  // "high cache creation" and is attributed to a cause (compaction / file re-read).
  //
  // Optional and scoped exactly like `fileCategories`: a team-wide value and a personal
  // override can be in force for the same repository at once, resolved
  // user row -> team row -> `DEFAULT_HIGH_CACHE_CREATION_THRESHOLD`
  // (`server/src/logs/cache-ratio.sql.ts`). There is deliberately no DB default — absent
  // means "use the constant", so the product value can change without a migration.
  /**
   * From how many tokens written to the prompt cache in one turn Log Hub reports the turn as an
   * expensive cache write. 1,000 to 10,000,000. Absent means 25,000.
   */
  highCacheCreationThreshold?: number;

  // Turn-End Cost Advisor feature switch. Dual-scope exactly like
  // `fileCategories`: a team-wide value (`team_repo_config`) and a personal override
  // (`repo_config`) can be in force for the same repository at once, resolved by
  // `resolveEffectiveConfig()` (personal view: user -> team -> default; team view:
  // team -> default). Absent means the feature is off;
  // there is no built-in default `minSessionCostUsd` — absent there means "gate never
  // met" (see `turn-end-cost-advisor.service.ts`).
  /**
   * Settings of the cost review that Log Hub can run at the end of a turn. Absent means it is off.
   */
  turnEndCostAdvisor?: {
    /** Whether the review runs. */
    enabled: boolean;
    /** Lowest cost of a session, in US dollars, for which the review runs. Absent means 0.1. */
    minSessionCostUsd?: number;
  };

  // AI Session Attribution definitions. Team-only scope (`team_repo_config`)
  // resolved by `resolveTeamOnlyConfig()` — deliberately NOT merged with
  // `fileCategories`'/`turnEndCostAdvisor`'s user-then-team resolution, and never present
  // on a personal `repoConfig` row. Absent means "not configured" — off, no
  // attributes — for a repo that belongs to a team; a repo resolving to `teamId: null`
  // short-circuits to `{ enabled: false, attributes: [] }` before this field is even
  // consulted.
  /**
   * Attributes that Log Hub assigns to the sessions of a team, by asking a model. Only the settings
   * of a team have them. Absent means they are not set up.
   */
  sessionAttribution?: {
    /** Whether new sessions are evaluated. */
    enabled: boolean;
    /** The attributes, at most 12. */
    attributes: SessionAttributionAttributeDef[];
  };

  // Former OKF View thresholds. No longer used since 2026-11-21 (task
  // 2026-11-21-okf-tab-minimal): the section is not read, not validated and not returned as
  // defaults. A stored value stays in the row as it is — the settings save paths copy it over
  // whatever a client sends — until a follow-up task removes it.
  /**
   * Former settings of the knowledge base view. They have no effect any more; an old stored value
   * is returned as it is.
   */
  okf?: OkfThresholds;
}

// Shape of the stored, now unused `RepoConfigJson.okf` section (the former OKF View thresholds;
// the per-field notes below describe what the fields meant). Nothing reads it any more.
/** Former settings of the knowledge base view. None of them has an effect any more. */
export interface OkfThresholds {
  /** No longer used. Smallest number of files a knowledge base needed for the share checks. */
  shareMinBundleFiles?: number;
  /**
   * No longer used. Share of a knowledge base read in one session from which it was marked for
   * improvement, 0 to 1.
   */
  sessionShareFix?: number;
  /**
   * No longer used. Share of a knowledge base read in one session from which it was marked as bad,
   * 0 to 1.
   */
  sessionShareMess?: number;
  /**
   * No longer used. Number of sessions with knowledge base reads needed for the checks of a
   * repository.
   */
  repoMinKbSessions?: number;
  /** No longer used. Share of sessions, 0 to 1, from which a file counted as always read. */
  alwaysReadShare?: number;
  /**
   * No longer used. Share of a knowledge base, 0 to 1, from which a session counted as reading too
   * much of it.
   */
  floodShare?: number;
  /**
   * No longer used. Share of sessions reading too much, 0 to 1, from which the knowledge base was
   * marked as bad.
   */
  floodMessSessionShare?: number;
  /** No longer used. Number of sessions reading too much that was needed to change the verdict. */
  floodMinSessions?: number;
  /** No longer used. Size in bytes from which an article could count as too large. */
  coarseMinSizeBytes?: number;
  /**
   * No longer used. Number of sessions that had to read an article before it could count as too
   * large.
   */
  coarseMinSessions?: number;
  /** No longer used. Largest part of an article read, 0 to 1, at which it counted as too large. */
  coarseMaxReadRatio?: number;
  /**
   * No longer used. Number of searches in the area of an article, after reading it, that counted as
   * exploring anyway.
   */
  exploredMinSearches?: number;
  /**
   * No longer used. Number of searches by one agent that counted as not finding the right article.
   */
  routingMinSearches?: number;
  /** No longer used. Number of agents that had to miss the right article. */
  routingMinAgents?: number;
  /** No longer used. A code path mentioned by more articles than this was ignored. */
  pointerMaxArticles?: number;
  /** No longer used. Number of files above which the area of an article counted as a catalog. */
  areaMaxFiles?: number;
  /**
   * No longer used. How often a mention had to be shown before it could count as never followed.
   */
  deadPointerMinShown?: number;
  /** No longer used. Code folders of the repository, relative to its root, each ending in `/`. */
  codeRoots?: string[];
}

/**
 * One AI Session Attribution attribute definition, as stored in
 * `RepoConfigJson.sessionAttribution.attributes` and returned by the combined config GET's
 * `AttributeDef` response shape. `key` is immutable once saved — its
 * bound `type` cannot change for as long as any `key` has ever been used, even across a
 * remove/re-add, because historical `session_attribution.values` are typed by it.
 */
export type SessionAttributionAttributeType =
  | 'string'
  | 'string[]'
  | 'boolean'
  | 'number';

/** One attribute that Log Hub assigns to sessions. */
export interface SessionAttributionAttributeDef {
  /**
   * Key of the attribute, used in filters: lower-case letters, digits and underscores, starting
   * with a letter, at most 32 characters.
   */
  key: string;
  /** Name shown to people, at most 60 characters. */
  label: string;
  /**
   * Type of the values: a text, a list of texts, true or false, or a number. It cannot be changed
   * later.
   */
  type: SessionAttributionAttributeType;
  /**
   * The instruction by which a model determines the value from the session, at most 1,000
   * characters.
   */
  prompt: string;
}

// ── Tools/MCP monitoring jsonb types (migration 0076) ──────────────────────────────────────

/** How much a monitored CLI tool's wrapper captures: text + records, or records only (DD-13). */
export type ToolMonitorCapture = 'full' | 'meta';

/**
 * The monitored CLI tool list of one level (DD-1), stored in `repo_tool_monitor_config.config`
 * (personal) and `team_repo_tool_monitor_config.config` (team). Kept out of `RepoConfigJson` so
 * the settings PUTs, which replace that whole blob, never drop it.
 */
export interface ToolMonitorConfigJson {
  paused: boolean;
  tools: { name: string; enabled: boolean; capture: ToolMonitorCapture }[];
}

export type ToolUsageChannel = 'mcp' | 'cli';

/** Per-operation totals of one `session_tool_usage` row (DD-11). */
export interface ToolUsageOperationAggregate {
  calls: number;
  errors: number;
  killed: number;
  noResult: number;
  empty: number;
  retried: number;
  openedFile: number;
  durationMsSum: number;
  durationCount: number;
  inBytesSum: number;
  outBytesSum: number;
  /** ISO timestamp of the operation's latest call, or null when none has a timestamp. */
  lastTs: string | null;
}

/** `session_tool_usage.aggregates` (DD-11). */
export interface ToolUsageAggregates {
  operations: Record<string, ToolUsageOperationAggregate>;
}

export type ToolCallStatus = 'ok' | 'error' | 'killed' | 'no_result';
export type ToolCallHint =
  | 'cut'
  | 'empty'
  | 'truncated'
  | 'no_wrapper'
  | 'indirect'
  | 'persisted';
export type ToolCallSource = 'transcript' | 'wrapper' | 'both';
export type ToolCallAgentKind = 'root' | 'subagent' | 'workflow';
export type ToolCallSignal = 'empty' | 'retried' | 'opened_file';
export type ToolCallShell = 'bash' | 'powershell';

// One call's metadata in `session_tool_usage.calls` (DD-10) — no output text, at most an
// `INPUT_PREVIEW_CHARS` preview. `toolUseId` is null only for an `indirect` CLI call.
/** One call of a monitored tool. */
export interface ToolCallRecord {
  /** Identifies the call together with `usageId`. */
  callId: string;
  /** `mcp`: a tool of an MCP server. `cli`: a monitored command-line tool. */
  channel: ToolUsageChannel;
  /** Name of the MCP server or of the command-line tool. */
  tool: string;
  /**
   * For an MCP server the name of its tool. For a command-line tool its first argument that is not
   * an option, `(none)` when there is none.
   */
  operation: string;
  /**
   * Start of the call, ISO 8601: the time the recorder saw, else that of the message in which
   * Claude asked for the call. When that message has no time, an MCP call takes that of the tool
   * use before it; the year 1970 when there is none.
   */
  ts: string;
  /** Duration in milliseconds, null when unknown. */
  durationMs: number | null;
  /**
   * `ok`; `error`: the tool reported an error, ended with an exit code other than 0, or the user
   * rejected the call; `killed`: a command-line tool was started and its end was never recorded;
   * `no_result`: the transcript holds no result of the call, or a task in the background never
   * reported back. A tool that was stopped because nothing read its output any more, as with
   * `| head`, is `ok`. For a call known only from the transcript it is the result of the whole
   * command.
   */
  status: ToolCallStatus;
  /**
   * Remarks about the call and its data:
   *
   * - `cut`: Claude saw less than the tool printed, for example because of `| head`
   * - `empty`: the result is empty; for a call the recorder saw, the tool's own output, if its text
   *   was kept
   * - `truncated`: a captured text is not complete, because it was cut at 100 KiB or the tool was
   *   stopped when nothing read its output any more
   * - `persisted`: only for an MCP call; Claude Code saved the result to a file because of its size
   * - `no_wrapper`: known only from the transcript, so there is no exit code and no own output of
   *   the tool
   * - `indirect`: the tool was started by another program, not by the command that Claude ran
   */
  hints: ToolCallHint[];
  /**
   * Where the data comes from: `transcript` of the session, `wrapper` (Log Hub's recorder around
   * the command-line tool) or `both`.
   */
  source: ToolCallSource;
  /** Shell of the command. Null for an MCP call and when unknown. */
  shell: ToolCallShell | null;
  /**
   * Exit code of the command-line tool. Null for an MCP call, and when the recorder did not see
   * one.
   */
  exitCode: number | null;
  /**
   * Bytes that went in: the input as JSON for an MCP call; the arguments, and the standard input if
   * recorded, for a command-line tool.
   */
  inBytes: number;
  /**
   * Bytes that came out: the result of an MCP call; standard and error output of a command-line
   * tool, or, when the call is known only from the transcript, the result of the whole command.
   */
  outBytes: number;
  /**
   * Bytes of the result that Claude got. For a command-line tool it is the result of the whole
   * command, which can hold the output of other tools too. Null when there is no result, and for an
   * `indirect` call.
   */
  agentSawBytes: number | null;
  /**
   * Id of the tool use in the transcript that made the call; several calls of one command share it.
   * Null when there is none, which only happens for an `indirect` or MCP call.
   */
  toolUseId: string | null;
  /**
   * Id of the session of the sub-agent or workflow agent that made the call, null for the main
   * thread. An `indirect` call always counts for the main thread, whoever started it.
   */
  agentId: string | null;
  /**
   * `root`: the main thread. `subagent`: a sub-agent. `workflow`: an agent of a workflow. An
   * `indirect` call always counts for the main thread, whoever started it.
   */
  agentKind: ToolCallAgentKind;
  /**
   * The first 300 characters of the input: JSON for an MCP call, the command that Claude ran for a
   * command-line tool. For an `indirect` call the tool's own name and arguments.
   */
  inputPreview: string;
  /**
   * Path of the program that was run on the user's machine. Null when the recorder did not see the
   * call.
   */
  real: string | null;
  /** Working directory of the call on the user's machine. Null for an MCP call and when unknown. */
  cwd: string | null;
  /** Arguments of the command-line tool, without its name. Null for an MCP call. */
  args: string[] | null;
  /**
   * Guesses how useful the call was, from what the agent did next:
   *
   * - `empty`: the output is empty, or a line of it starts with words such as `no results` or
   *   `not found`
   * - `retried`: one of the next 3 tool uses called the same operation again
   * - `opened_file`: one of the next 3 tool uses read or edited a file whose name is in the output
   */
  signals: ToolCallSignal[];
}

// One call's captured text in `session_tool_usage.outputs` (DD-9).
/**
 * The text captured for a call. Each text is cut at 100 KiB; one that was not captured is missing.
 */
export interface ToolCallOutput {
  /** The input as JSON for an MCP call, the whole command for a command-line tool. */
  input?: string;
  /** Standard input of the command-line tool, in the given `encoding`. */
  stdin?: string;
  /** Standard output of the command-line tool, in the given `encoding`. */
  stdout?: string;
  /** Error output of the command-line tool, in the given `encoding`. */
  stderr?: string;
  /**
   * The result as Claude got it: of the MCP call, or of the whole command that ran the tool. Always
   * plain text.
   */
  agentSaw?: string;
  /**
   * How `stdin`, `stdout` and `stderr` are written: `utf8` is plain text, `base64` is used when one
   * of them is not valid text.
   */
  encoding: 'utf8' | 'base64';
}

/** `session_tool_usage.outputs`: captured text keyed by `callId` (DD-9). */
export type ToolCallOutputs = Record<string, ToolCallOutput>;

/**
 * `repositories.tool_wrap_status` (DD-20): the hook's last reported wrapper status for that
 * repository row (last `reportedAt` wins) plus the latest wrapper record time per tool.
 */
export interface ToolWrapStatusJson {
  hookVersion: string | null;
  os: string | null;
  preflight: {
    ok: boolean;
    reason: string | null;
    shells?: { bash: boolean; powershell: boolean };
  };
  breaker: { global: boolean; tools: string[] };
  /** ISO timestamp of the reported `tool_wrap_status` line (`at`). */
  reportedAt: string;
  tools: Record<string, { lastWrapperAt: string | null }>;
}

// Personal repo config only — one row per (repo_id, user_id). The team config lives in
// `teamRepoConfig`, keyed by the team-repository link (migration 0072 dropped `team_id`).
// The partial unique index on (repo_id, user_id) is defined in SQL migration only — Drizzle
// ORM does not support WHERE clauses on unique indexes declaratively.
export const repoConfig = pgTable(
  'repo_config',
  {
    repoId: integer('repo_id')
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, {
        onDelete: 'cascade',
      }),
    config: jsonb('config').$type<RepoConfigJson>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('idx_repo_config_repo_id').on(table.repoId)],
);

// The single team config of a (team, repoUrl) pair, owned by its `team_repositories` link: the
// FK cascade removes it on every link-delete path. No row means `teamConfig = null`.
export const teamRepoConfig = pgTable('team_repo_config', {
  teamRepositoryId: integer('team_repository_id')
    .primaryKey()
    .references(() => teamRepositories.id, { onDelete: 'cascade' }),
  config: jsonb('config').$type<RepoConfigJson>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Personal monitored-tools config of a repository row (DD-1, migration 0076). A `repositories`
// row is already per user, so `repo_id` alone is the key.
export const repoToolMonitorConfig = pgTable('repo_tool_monitor_config', {
  repoId: integer('repo_id')
    .primaryKey()
    .references(() => repositories.id, { onDelete: 'cascade' }),
  config: jsonb('config').$type<ToolMonitorConfigJson>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Team monitored-tools config of a (team, repoUrl) link (DD-1, migration 0076); the FK cascade
// removes it with the `team_repositories` link, like `teamRepoConfig`.
export const teamRepoToolMonitorConfig = pgTable(
  'team_repo_tool_monitor_config',
  {
    teamRepositoryId: integer('team_repository_id')
      .primaryKey()
      .references(() => teamRepositories.id, { onDelete: 'cascade' }),
    config: jsonb('config').$type<ToolMonitorConfigJson>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

// Derived MCP / CLI tool usage per tree node (sessions row), one row per (channel, tool)
// (migration 0076). Rebuilt delete-then-insert per session tree by the background drain (DD-7,
// DD-8). `aggregates`, `calls` and `outputs` are separate jsonb columns so the summary, which
// names only `aggregates`, never detoasts the other two (DD-9). The CHECK on `channel`
// ('mcp' | 'cli') is defined in the SQL migration only. The UNIQUE index's leading session_id
// serves the per-node delete and the tree read, so there is no separate session_id index.
export const sessionToolUsage = pgTable(
  'session_tool_usage',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    channel: varchar('channel', { length: 8 })
      .$type<ToolUsageChannel>()
      .notNull(),
    tool: text('tool').notNull(),
    callCount: integer('call_count').notNull().default(0),
    firstCallAt: timestamp('first_call_at', { withTimezone: true }),
    lastCallAt: timestamp('last_call_at', { withTimezone: true }),
    hasWrapperData: boolean('has_wrapper_data').notNull().default(false),
    aggregates: jsonb('aggregates').$type<ToolUsageAggregates>().notNull(),
    calls: jsonb('calls').$type<ToolCallRecord[]>().notNull(),
    outputs: jsonb('outputs').$type<ToolCallOutputs>(),
  },
  (table) => [
    unique('session_tool_usage_session_channel_tool_key').on(
      table.sessionId,
      table.channel,
      table.tool,
    ),
  ],
);

export const userFavoriteSessions = pgTable(
  'user_favorite_sessions',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId] })],
);

// Partial unique indexes are defined in SQL migration only — Drizzle ORM does not support
// WHERE clauses on unique indexes declaratively.
export const sessionFileStats = pgTable(
  'session_file_stats',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    categoryName: varchar('category_name', { length: 64 }).notNull(),
    fileCount: integer('file_count').notNull().default(0),
    byteCount: bigint('byte_count', { mode: 'number' }).notNull().default(0),
    teamId: integer('team_id').references(() => teams.id, {
      onDelete: 'cascade',
    }),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
  },
  (table) => [index('idx_session_file_stats_session_id').on(table.sessionId)],
);

// OKF (knowledge-base) access facts per tree node (sessions row), extracted from the transcript
// (migration 0075): one row per (path_key, op, after_own_edit). `pathKey` is repo-relative —
// a file path, or a folder with a trailing `/` (repo root = `/`, DD-4). `bytes` is the
// UTF-8 size of the tool results attributed to this path (DD-1/DD-2; 0 for `write`), `calls`
// the tool calls touching it, `seq` the 1-based rank of the path's first access within the node
// (DD-27; shared by all rows of the same path). Derived data: rebuilt delete-then-insert per node
// (DD-9). The CHECK on `op` ('read' | 'grep' | 'list' | 'write') is defined in the SQL
// migration only. The UNIQUE index's leading session_id serves the per-node delete and the tree
// read, so there is no separate session_id index.
export const sessionOkfAccess = pgTable(
  'session_okf_access',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    pathKey: varchar('path_key', { length: 1024 }).notNull(),
    op: varchar('op', { length: 8 })
      .$type<'read' | 'grep' | 'list' | 'write'>()
      .notNull(),
    afterOwnEdit: boolean('after_own_edit').notNull().default(false),
    bytes: bigint('bytes', { mode: 'number' }).notNull().default(0),
    calls: integer('calls').notNull().default(0),
    seq: integer('seq').notNull(),
    // Migration 0091: read calls carrying a line range (section reads, DD-4) and their bytes;
    // both are also included in `calls` / `bytes`.
    rangedCalls: integer('ranged_calls').notNull().default(0),
    rangedBytes: bigint('ranged_bytes', { mode: 'number' })
      .notNull()
      .default(0),
    // Migration 0091: grep / list calls on this row whose result was a hit (DD-6).
    searchHits: integer('search_hits').notNull().default(0),
  },
  (table) => [
    unique('session_okf_access_session_path_op_edit_key').on(
      table.sessionId,
      table.pathKey,
      table.op,
      table.afterOwnEdit,
    ),
  ],
);

// OKF code-side events per tree node (migration 0091): one row per (ord, op, path) — every
// resolved non-KB access of a tool call (DD-5). `ord` is the 1-based tool-call ordinal within
// the node (DD-2), shared with `sessionOkfPointer.readOrd`. `path` is repo-relative, folders end
// in `/` (repo root = `/`); paths under build/vendor segments are dropped. `rangeFrom` /
// `rangeTo` carry a ranged read (DD-4; negative `rangeFrom` = tail), `pattern` the grep pattern
// cut to 200 chars. Derived data: rebuilt delete-then-insert per node, capped per node
// (`sessions.okfEventsTruncated`). The CHECK on `op` ('read' | 'search' | 'write') is defined in
// the SQL migration only. The UNIQUE index's leading session_id serves the per-node delete and
// the read, so there is no separate session_id index.
export const sessionOkfEvent = pgTable(
  'session_okf_event',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    ord: integer('ord').notNull(),
    op: varchar('op', { length: 8 })
      .$type<'read' | 'search' | 'write'>()
      .notNull(),
    path: varchar('path', { length: 1024 }).notNull(),
    rangeFrom: integer('range_from'),
    rangeTo: integer('range_to'),
    pattern: varchar('pattern', { length: 200 }),
  },
  (table) => [
    unique('session_okf_event_session_ord_op_path_key').on(
      table.sessionId,
      table.ord,
      table.op,
      table.path,
    ),
  ],
);

// OKF article pointers per tree node (migration 0091): one row per back-ticked path pointer
// (DD-8) found in a KB article read (`readOrd`, the same ordinal as `sessionOkfEvent.ord`).
// `articleHash` is the article's hash in the root's bound OKF snapshot (NULL when unknown).
// `isNew` = not seen in the node's earlier text, `followed` = a later call of the node touched
// the path or something under it, `partial` = the read result was an error / empty /
// persisted-output (DD-9). A partial read with no pointers stores one row with `pointer = ''`.
// Derived data: rebuilt delete-then-insert per node, capped per node. The UNIQUE index's leading
// session_id serves the per-node delete and the all-time scope read (DD-28).
export const sessionOkfPointer = pgTable(
  'session_okf_pointer',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    articlePath: varchar('article_path', { length: 1024 }).notNull(),
    articleHash: varchar('article_hash', { length: 128 }),
    readOrd: integer('read_ord').notNull(),
    pointer: varchar('pointer', { length: 512 }).notNull(),
    isNew: boolean('is_new').notNull(),
    followed: boolean('followed').notNull(),
    partial: boolean('partial').notNull().default(false),
  },
  (table) => [
    unique('session_okf_pointer_session_ord_article_pointer_key').on(
      table.sessionId,
      table.readOrd,
      table.articlePath,
      table.pointer,
    ),
  ],
);

// Cache-creation cause decomposition per session, scoped like `sessionFileStats`
// (nullable team_id / user_id) because the high-cache-creation threshold it is computed
// with is a scoped `repo_config` field: a team-wide value and a personal override must be
// able to coexist for the same session. `threshold` records the value these totals were
// computed with. Invariant (test-enforced): the three *_tokens columns sum to that
// session's `sessionStats.cacheWriteTokens`.
//
// Partial unique indexes — UNIQUE (session_id, team_id) WHERE team_id IS NOT NULL and
// UNIQUE (session_id, user_id) WHERE user_id IS NOT NULL, the two `ON CONFLICT` targets
// of the scoped upsert — are defined in the SQL migration only, as Drizzle ORM does not
// support WHERE clauses on unique indexes declaratively (same as `repoConfig` above).
export const sessionCauseStats = pgTable(
  'session_cause_stats',
  {
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    teamId: integer('team_id').references(() => teams.id, {
      onDelete: 'cascade',
    }),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    threshold: integer('threshold').notNull(),
    compactionTokens: bigint('compaction_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    fileRereadTokens: bigint('file_reread_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    unattributedTokens: bigint('unattributed_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    compactionTurns: integer('compaction_turns').notNull().default(0),
    fileRereadTurns: integer('file_reread_turns').notNull().default(0),
    unattributedTurns: integer('unattributed_turns').notNull().default(0),
  },
  (table) => [index('idx_session_cause_stats_session_id').on(table.sessionId)],
);

export const uploadQueue = pgTable(
  'upload_queue',
  {
    id: serial('id').primaryKey(),
    fileName: varchar('file_name', { length: 255 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    sessionId: varchar('session_id', { length: 255 }).notNull(),
    logType: varchar('log_type', { length: 50 }).notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    parentSessionId: varchar('parent_session_id', { length: 255 }),
    workflowRunId: varchar('workflow_run_id', { length: 255 }),
    // Migration 0085: Task description / workflow phase of a sub-agent, from its .meta.json.
    agentDescription: varchar('agent_description', { length: 255 }),
    workflowPhase: varchar('workflow_phase', { length: 255 }),
    status: uploadQueueStatusEnum('status').notNull().default('pending'),
    errorMessage: text('error_message'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    uploadId: varchar('upload_id', { length: 255 }),
    chunksReceived: integer('chunks_received'),
    totalChunks: integer('total_chunks'),
    // Migration 0068: set true once a `rejected_foreign_session` row's warning has been
    // returned to the hook, so each rejection is reported exactly once.
    warningDelivered: boolean('warning_delivered').notNull().default(false),
    // Migration 0073: set only when the upload's `snapshotFull=1` query param carried a full
    // harness-snapshot body (DD-8), so isHarnessSnapshotKnown can treat a snapshot id as
    // "already in flight" while its upload_queue row is pending/processing/partially_uploaded,
    // even before the ingest transaction has stored the harness_snapshots row. No FK and no
    // index: only matched together with user_id and status in that check, on a bounded-size
    // queue table.
    harnessSnapshotId: varchar('harness_snapshot_id', { length: 64 }),
    // Migration 0075: set only when the upload's `okfSnapshotFull=1` query param carried a full
    // OKF-snapshot body (DD-20), so the OKF "known" check (DD-22) can treat an id as "already in
    // flight" while its upload_queue row is pending/processing/partially_uploaded, before the
    // ingest transaction has stored the okf_snapshots row. No FK and no index, like
    // harnessSnapshotId.
    okfSnapshotId: varchar('okf_snapshot_id', { length: 64 }),
    // Migration 0083: processing attempts so far. A transient database error (deadlock,
    // serialization failure, …) sends the row back to `pending` until UPLOAD_QUEUE_MAX_ATTEMPTS.
    attempts: integer('attempts').notNull().default(0),
    // Migration 0083: `server` (Log Hub could not process a good file), `refused` (a good file this
    // server cannot process now; kept for a retry by an admin) or `file` (the body is broken), set with `failed`; NULL on rows written before it (see upload-error.ts).
    errorKind: varchar('error_kind', { length: 16 }),
    // Migration 0096: sha256 hex the hook declared for the whole body (`contentSha256` query
    // param, single upload or chunk 0); a mismatch fails the row with content-hash-mismatch.
    contentSha256: varchar('content_sha256', { length: 64 }),
    // Migration 0096: set true once this failed (error_kind server) row was returned to the
    // hook in `failedUploads`, so each failure is reported once.
    failureDelivered: boolean('failure_delivered').notNull().default(false),
    // Migration 0097: append upload (POST /api/v2/logs/append) — the 0-based record index the
    // staged delta starts at; NULL = whole-file upload.
    startLine: integer('start_line'),
  },
  (table) => [
    index('idx_upload_queue_status_received_at').on(
      table.status,
      table.receivedAt,
    ),
    index('idx_upload_queue_user_id').on(table.userId),
    index('idx_upload_queue_user_id_status').on(table.userId, table.status),
    index('idx_upload_queue_session_id_received_at').on(
      table.sessionId,
      table.receivedAt,
    ),
    uniqueIndex('idx_upload_queue_upload_id')
      .on(table.uploadId)
      .where(sql`${table.uploadId} IS NOT NULL`),
  ],
);

/**
 * Per-attempt worker measurements for the admin Upload Queue stats block
 * (migration 0059). **Append-only**: one row per completed processing attempt, success or
 * failure, written by `UploadQueueSchedulerService`. The table exists because the
 * `upload_queue` row is deleted on success and each of the 3–15 cluster workers runs its own
 * scheduler, so neither the queue table nor in-process counters can report throughput.
 *
 * `sessionId` is a raw string with **no FK** into `sessions(id)` (same
 * precedent as `turnEndAdvisorRuns` below): the parent session may never have been ingested
 * (a failed attempt) or may already have been purged by retention while the measurement is
 * still inside the stats window.
 *
 * Rows are pruned by the worker once `finished_at` falls outside
 * `UPLOAD_QUEUE_MEASUREMENT_RETENTION_MS` (default 7 days), which bounds the table.
 */
export const uploadQueueMeasurements = pgTable(
  'upload_queue_measurements',
  {
    id: serial('id').primaryKey(),
    sessionId: varchar('session_id', { length: 255 }).notNull(),
    logType: varchar('log_type', { length: 50 }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
    /** Active parse time, denormalised at write time. */
    durationMs: integer('duration_ms').notNull(),
    /** `finished_at − received_at` — the end-to-end wait the uploader feels. */
    queueLatencyMs: bigint('queue_latency_ms', { mode: 'number' }).notNull(),
    /** The queue row's size, copied verbatim on both outcomes; only `success` rows feed throughput. */
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    outcome: varchar('outcome', { length: 20 })
      .notNull()
      .$type<UploadQueueMeasurementOutcome>(),
  },
  (table) => [
    // The only index this table needs: it serves the 15-minute window, the 7-day window and
    // the retention prune, all of which key off `finished_at`.
    //
    // There is deliberately NO index on `session_id` (dropped again in migration 0060): no
    // production query filters by it, the one test-cleanup delete that does is a seq scan at
    // realistic sizes anyway, and indexing a random-UUID column costs page splits on every
    // insert on the upload hot path for zero reads.
    index('idx_upload_queue_measurements_finished_at').on(table.finishedAt),
  ],
);

/** Why a `claude-otel` queue row failed (`otel_failed_chunks.reason`). */
export type OtelFailedChunkReason =
  | 'ingest-error'
  | 'content-hash-mismatch'
  | 'quarantine';

/**
 * Migration 0110: one row per `claude-otel` `upload_queue` row that failed on the server
 * (ingest error, content-hash mismatch, quarantine). Insert-only; it outlives the queue row
 * (which a later good upload heals away), so the session OTEL coverage can count chunks lost on
 * the server. No FK to `upload_queue` or `sessions` (keyed by the session id string, like
 * `turn_end_advisor_runs`): purged with the session's child data, deleted when the row
 * completes on a reprocess, and swept after 30 days when no `sessions` row exists. Not exported.
 */
export const otelFailedChunks = pgTable(
  'otel_failed_chunks',
  {
    queueRowId: integer('queue_row_id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sessionId: varchar('session_id', { length: 255 }).notNull(),
    reason: varchar('reason', { length: 32 })
      .notNull()
      .$type<OtelFailedChunkReason>(),
    detail: text('detail'),
    failedAt: timestamp('failed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('idx_otel_failed_chunks_session_id').on(table.sessionId),
    index('idx_otel_failed_chunks_failed_at').on(table.failedAt),
  ],
);

// `id` is app-generated (randomUUID()), not serial: the upload-staging endpoint must mint
// the id before any row exists (it doubles as the staged file's on-disk name).
export const exportImportJobs = pgTable(
  'export_import_jobs',
  {
    // 64, not 36 (a bare UUID's length): `staged_upload` rows key this column
    // by the staged file's own generated name — `randomUUID() + '.zip'`, 40
    // chars — not a bare UUID.
    id: varchar('id', { length: 64 }).primaryKey(),
    kind: exportImportJobKindEnum('kind').notNull(),
    status: exportImportJobStatusEnum('status').notNull(),
    processed: integer('processed').notNull().default(0),
    total: integer('total').notNull().default(0),
    errorMessage: text('error_message'),
    resultFilePath: varchar('result_file_path'),
    resultFileName: varchar('result_file_name'),
    repoId: integer('repo_id').references(() => repositories.id, {
      onDelete: 'cascade',
    }),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('idx_export_import_jobs_status_updated_at').on(
      table.status,
      table.updatedAt,
    ),
    index('idx_export_import_jobs_repo_id').on(table.repoId),
    index('idx_export_import_jobs_user_id').on(table.userId),
  ],
);

/**
 * Turn-End Cost Advisor run log (migration 0055). Append-only, one row per
 * evaluation attempt; rows are written only for `outcome ∈
 * {'submitted','failed'}` — a session below the cost threshold or with the feature off
 * never gets a row at all. `sessionId` is the invoking session directly
 * (unlike the attribution runs table below, there is no `hook_service` marker indirection to
 * resolve), so this same table doubles as display-persistence: the pane reads the latest
 * `outcome='submitted'` row per session, and overlapping runs on
 * rapid consecutive turns are permitted rather than locked.
 */
export const turnEndAdvisorRuns = pgTable(
  'turn_end_advisor_runs',
  {
    id: serial('id').primaryKey(),
    // Raw string session UUID, not an FK into sessions(id) — a run can now be recorded
    // for a session the server has never ingested yet (migration 0058). No `.references()`.
    sessionId: varchar('session_id', { length: 255 }).notNull(),
    // Migration 0067: the user whose API key recorded the run. Every read filters on it
    // equalling the session owner; NULL (unmatched backfill) never matches.
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    evalSessionId: varchar('eval_session_id', { length: 255 }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
    outcome: varchar('outcome', { length: 20 }).notNull(), // 'submitted' | 'failed'
    summaryGeneral: text('summary_general'),
    costFactors: jsonb('cost_factors').$type<string[]>(),
    harnessAdvice: jsonb('harness_advice').$type<string[]>(),
    failureReason: text('failure_reason'),
    model: varchar('model', { length: 64 }),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6 }),
    inputTokens: bigint('input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Migration 0067: owner-filtered "latest run" lookup. Its leading session_id also
    // serves every session_id-only lookup (the run-log scan, the Advisor Spend Executive
    // Summary join), which is why 0070 dropped the single-column
    // idx_turn_end_advisor_runs_session_id.
    index('turn_end_advisor_runs_session_user_idx').on(
      table.sessionId,
      table.userId,
      table.startedAt.desc(),
    ),
    // Migration 0070: backs the user_id FK's ON DELETE CASCADE.
    index('idx_turn_end_advisor_runs_user_id').on(table.userId),
  ],
);

/**
 * AI Session Attribution (migration 0056). One row per session, the current
 * resolved attribute values (keyed by attribute `key`). `values` is written only by the
 * conditional upsert in `session-attribution.service.ts` (higher `promptWatermark` wins)
 * — never partially patched.
 *
 * This table's GIN index (`idx_session_attribution_values_gin`, `jsonb_path_ops`) is
 * declared in the SQL migration only, not here — same convention as `repoConfig` /
 * `sessionCauseStats`'s partial unique indexes above: Drizzle ORM's declarative index
 * builder does not reliably round-trip a `jsonb_path_ops` operator class, and this is the
 * first GIN index in the codebase, so its exact DDL is hand-verified
 * in the migration rather than assumed from a sibling.
 */
export const sessionAttribution = pgTable('session_attribution', {
  sessionId: integer('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  promptWatermark: integer('prompt_watermark').notNull(),
  values: jsonb('values')
    .$type<Record<string, string | string[] | boolean | number | null>>()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * AI Session Attribution run log (migration 0056). Append-only, one row per
 * evaluation, mirroring `turnEndAdvisorRuns`'s own-cost-columns shape (never joined via
 * `session_stats`). Unlike `turnEndAdvisorRuns`, `sessionId` here is NOT necessarily the
 * invoking session's own row — the evaluation runs as a separate spawned session, so
 * `invokingSessionId` carries the string session id it was invoked on behalf of
 * for the Attribution Spend Executive Summary section's join-back.
 */
export const sessionAttributionRuns = pgTable(
  'session_attribution_runs',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    promptWatermark: integer('prompt_watermark').notNull(),
    evalSessionId: varchar('eval_session_id', { length: 255 }),
    invokingSessionId: varchar('invoking_session_id', { length: 255 }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
    outcome: varchar('outcome', { length: 20 }).notNull(), // 'applied' | 'ignored_stale' | 'failed'
    // Migration 0057 -- mirrors turnEndAdvisorRuns.failureReason; set
    // only on outcome='failed', surfaced via getRepositorySessions()'s lastRun field.
    failureReason: text('failure_reason'),
    model: varchar('model', { length: 64 }),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6 }),
    inputTokens: bigint('input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' })
      .notNull()
      .default(0),
  },
  (table) => [
    index('idx_session_attribution_runs_session_id').on(table.sessionId),
  ],
);

/**
 * Per-session prompt watermark (migration 0056). Written only by the
 * combined config-resolution GET's side effect, monotonically (`GREATEST`) — this is what
 * `evaluationRequired` compares the attribution branch's own
 * `evaluatedWatermark` against.
 */
export const sessionPromptWatermark = pgTable('session_prompt_watermark', {
  sessionId: integer('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  promptWatermark: integer('prompt_watermark').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** The `{ stable, latest }` npm dist-tags stored in `ai_tool_version(_history).version_map`. */
export interface AiToolVersionMap {
  stable: string;
  latest: string;
}

/**
 * Claude Code version check (migration 0065) — one row per AI tool (e.g. `claude-code`).
 * `versionMap` is NULL until the first successful npm dist-tags fetch. `lastAttemptAt` is
 * the cluster claim: a worker claims a fetch by setting it in a conditional UPDATE, so only
 * one instance calls npm per stale window.
 */
export const aiToolVersion = pgTable('ai_tool_version', {
  toolName: varchar('tool_name', { length: 64 }).primaryKey(),
  versionMap: jsonb('version_map').$type<AiToolVersionMap>(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
});

/**
 * Append-only history of distinct `{ stable, latest }` maps per tool (migration 0065). A row
 * is inserted only when a successful fetch observes a map that differs from the tool's
 * newest row; `effectiveFrom` equals that fetch's `fetched_at`.
 */
export const aiToolVersionHistory = pgTable(
  'ai_tool_version_history',
  {
    id: serial('id').primaryKey(),
    toolName: varchar('tool_name', { length: 64 }).notNull(),
    versionMap: jsonb('version_map').$type<AiToolVersionMap>().notNull(),
    effectiveFrom: timestamp('effective_from', {
      withTimezone: true,
    }).notNull(),
  },
  (table) => [
    index('ai_tool_version_history_tool_effective_idx').on(
      table.toolName,
      table.effectiveFrom,
    ),
  ],
);

/**
 * Log Hub new-release check (migration 0086) — a single-row cache (`id` is always 1, enforced by
 * a CHECK constraint in the migration) of the latest published Log Hub GitHub release, shown to
 * admins as the new-release badge. `latestTag` / `releaseUrl` / `fetchedAt` change only on a
 * successful, validated fetch. `lastAttemptAt` is the cluster claim: one fetch attempt per 24 h
 * across all instances, whatever its outcome.
 */
export const logHubReleaseCheck = pgTable('log_hub_release_check', {
  id: smallint('id').primaryKey().default(1),
  latestTag: varchar('latest_tag', { length: 64 }),
  releaseUrl: text('release_url'),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
});

/**
 * Server-generated secrets (migration 0069) — one row per named secret. Today only
 * `session_secret`: when the SESSION_SECRET env var is empty, resolveSessionSecret() inserts a
 * random value with ON CONFLICT DO NOTHING and re-reads it, so all cluster workers and every
 * restart share one value.
 */
export const serverSecrets = pgTable('server_secrets', {
  name: varchar('name', { length: 64 }).primaryKey(),
  value: text('value').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Spend budgets (migration 0093) — one row per (scope, period). The scope is stored as columns,
 * with no FK to `repositories` / `team_repositories`: `scope_kind` `repo` (user_id + repo_url),
 * `team-repo` (team_id + repo_url) or `team` (team_id). The scope-shape CHECKs and the
 * value CHECKs live in the migration only. The unique expression index
 * `budgets_scope_period_uq` allows one budget per scope and period. Repository removal and URL
 * rewrites go through `BudgetsCleanup`; team / user deletion cascades.
 */
export const budgets = pgTable(
  'budgets',
  {
    id: serial('id').primaryKey(),
    scopeKind: varchar('scope_kind', { length: 16 })
      .$type<'repo' | 'team-repo' | 'team'>()
      .notNull(),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    teamId: integer('team_id').references(() => teams.id, {
      onDelete: 'cascade',
    }),
    repoUrl: varchar('repo_url', { length: 4000 }),
    period: varchar('period', { length: 8 })
      .$type<'day' | 'week' | 'month'>()
      .notNull(),
    amountMicros: bigint('amount_micros', { mode: 'number' }).notNull(),
    thresholds: smallint('thresholds')
      .array()
      .notNull()
      .default(sql`'{75,90,100}'::smallint[]`),
    timeZone: varchar('time_zone', { length: 64 }).notNull(),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('budgets_scope_period_uq').on(
      table.scopeKind,
      sql`COALESCE(${table.userId}, 0)`,
      sql`COALESCE(${table.teamId}, 0)`,
      sql`COALESCE(${table.repoUrl}, '')`,
      table.period,
    ),
    index('idx_budgets_team_id').on(table.teamId),
    index('idx_budgets_user_id').on(table.userId),
  ],
);

/**
 * Budget threshold notices (migration 0093) — one row per (budget, period start, threshold),
 * written by the threshold job. `superseded_by` NULL marks a shown notice; otherwise it holds the
 * higher threshold that replaced it. The scope and budget columns are snapshots, so a notice
 * survives its budget's deletion (`budget_id` SET NULL); team / user deletion cascades.
 */
export const budgetNotices = pgTable(
  'budget_notices',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    budgetId: integer('budget_id').references(() => budgets.id, {
      onDelete: 'set null',
    }),
    scopeKind: varchar('scope_kind', { length: 16 })
      .$type<'repo' | 'team-repo' | 'team'>()
      .notNull(),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    teamId: integer('team_id').references(() => teams.id, {
      onDelete: 'cascade',
    }),
    repoUrl: varchar('repo_url', { length: 4000 }),
    budgetLabel: varchar('budget_label', { length: 64 }).notNull(),
    period: varchar('period', { length: 8 })
      .$type<'day' | 'week' | 'month'>()
      .notNull(),
    amountMicros: bigint('amount_micros', { mode: 'number' }).notNull(),
    timeZone: varchar('time_zone', { length: 64 }).notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    threshold: smallint('threshold').notNull(),
    spendMicros: bigint('spend_micros', { mode: 'number' }).notNull(),
    supersededBy: smallint('superseded_by'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('budget_notices_budget_period_threshold_uq').on(
      table.budgetId,
      table.periodStart,
      table.threshold,
    ),
    index('idx_budget_notices_team_id').on(table.teamId),
    index('idx_budget_notices_user_id').on(table.userId),
  ],
);

/**
 * Budget notice recipients (migration 0093) — one row per (shown notice, recipient) with the
 * recipient's read mark. Superseded notices get no recipients.
 */
export const budgetNoticeRecipients = pgTable(
  'budget_notice_recipients',
  {
    noticeId: bigint('notice_id', { mode: 'number' })
      .notNull()
      .references(() => budgetNotices.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.noticeId, table.userId] }),
    index('idx_budget_notice_recipients_user').on(
      table.userId,
      table.noticeId.desc(),
    ),
    index('idx_budget_notice_recipients_unread')
      .on(table.userId)
      .where(sql`${table.readAt} IS NULL`),
  ],
);

/**
 * Budget event log (migration 0093) — append-only history of a scope's budgets: CRUD by users,
 * threshold crossings / supersedes and email outcomes by the threshold job (`actor_user_id` /
 * `actor_email` NULL). Scope and label columns are snapshots; `budget_id` SET NULL on budget
 * deletion, team / user deletion cascades.
 */
export const budgetEvents = pgTable(
  'budget_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    budgetId: integer('budget_id').references(() => budgets.id, {
      onDelete: 'set null',
    }),
    scopeKind: varchar('scope_kind', { length: 16 })
      .$type<'repo' | 'team-repo' | 'team'>()
      .notNull(),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    teamId: integer('team_id').references(() => teams.id, {
      onDelete: 'cascade',
    }),
    repoUrl: varchar('repo_url', { length: 4000 }),
    budgetLabel: varchar('budget_label', { length: 64 }).notNull(),
    actorUserId: integer('actor_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    actorEmail: varchar('actor_email', { length: 320 }),
    eventType: varchar('event_type', { length: 32 })
      .$type<
        | 'created'
        | 'edited'
        | 'deleted'
        | 'threshold_crossed'
        | 'threshold_superseded'
        | 'email_sent'
        | 'email_skipped'
        | 'email_failed'
      >()
      .notNull(),
    details: jsonb('details')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('idx_budget_events_team').on(table.teamId, table.id.desc()),
    index('idx_budget_events_user').on(table.userId, table.id.desc()),
  ],
);

// ---------------------------------------------------------------------------------------------
// Secret leak audit (migration 0103). The partial index on `lease_until`, the partial index on
// `secret_findings.team_pattern_id`, the regex length CHECK and the `secret_ok_marks` scope /
// target CHECKs are defined in the SQL migration only.
// ---------------------------------------------------------------------------------------------

/**
 * Scan progress of one `claude` / `claude-subagent` transcript (logs row). Inserted as pending
 * on ingest and by the backfill, claimed with a lease and updated by `SecretScanService`.
 * `configKey` NULL = never scanned; `openToolUses` maps tool_use ids of calls whose result was
 * not seen yet, for append-scan attribution.
 */
export const secretScanState = pgTable(
  'secret_scan_state',
  {
    logId: integer('log_id')
      .primaryKey()
      .references(() => logs.id, { onDelete: 'cascade' }),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    pending: boolean('pending').notNull().default(true),
    configKey: varchar('config_key', { length: 64 }),
    scannedBodyRev: bigint('scanned_body_rev', { mode: 'number' }),
    ruleSetVersion: integer('rule_set_version'),
    fpKeyId: varchar('fp_key_id', { length: 16 }),
    linesScanned: integer('lines_scanned').notNull().default(0),
    openToolUses: jsonb('open_tool_uses')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    hasGitStatus: boolean('has_git_status').notNull().default(false),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    scannedAt: timestamp('scanned_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_secret_scan_state_pending_lease')
      .on(table.leaseUntil)
      .where(sql`${table.pending}`),
    index('idx_secret_scan_state_session_id').on(table.sessionId),
  ],
);

/** A team's custom secret regex pattern, managed by the team owner. */
export const teamSecretPatterns = pgTable(
  'team_secret_patterns',
  {
    id: serial('id').primaryKey(),
    teamId: integer('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    regex: text('regex').notNull(),
    severity: varchar('severity', { length: 12 }).notNull(),
    examplesMatch: text('examples_match').array().notNull(),
    examplesNoMatch: text('examples_no_match')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    disabledReason: varchar('disabled_reason', { length: 40 }),
    createdBy: integer('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('team_secret_patterns_team_name_unique').on(
      table.teamId,
      table.name,
    ),
  ],
);

/**
 * Pattern-set version counter of one team, bumped on every pattern change. Kept apart from
 * `team_secret_patterns` because a deleted pattern leaves no row to count.
 */
export const teamSecretPatternVersions = pgTable(
  'team_secret_pattern_versions',
  {
    teamId: integer('team_id')
      .primaryKey()
      .references(() => teams.id, { onDelete: 'cascade' }),
    version: integer('version').notNull().default(0),
  },
);

/**
 * One detected secret occurrence in a transcript line (derived data, rebuilt by the scan, never
 * exported). Holds a mask and a keyed HMAC fingerprint, never the value; the repository comes
 * from `log_repositories` at read time. `userId` is the session owner (no FK: the session
 * cascade removes the row). `fingerprint` is NULL for key-file / secret-file-read findings.
 */
export const secretFindings = pgTable(
  'secret_findings',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    logId: integer('log_id')
      .notNull()
      .references(() => logs.id, { onDelete: 'cascade' }),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull(),
    occurrenceKey: varchar('occurrence_key', { length: 64 }).notNull(),
    ruleId: varchar('rule_id', { length: 120 }).notNull(),
    category: varchar('category', { length: 24 }).notNull(),
    severity: varchar('severity', { length: 12 }).notNull(),
    source: varchar('source', { length: 40 }).notNull(),
    toolName: text('tool_name'),
    mcpServer: text('mcp_server'),
    toolUseId: varchar('tool_use_id', { length: 120 }),
    messageId: varchar('message_id', { length: 120 }),
    subAgentId: varchar('sub_agent_id', { length: 120 }),
    line: integer('line').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }),
    location: text('location'),
    filePath: text('file_path'),
    mask: varchar('mask', { length: 120 }).notNull(),
    fingerprint: char('fingerprint', { length: 64 }),
    /** Safe context of the value (key, container, shape, keyword); never the value. */
    context: jsonb('context').$type<SecretValueContextColumn>(),
    teamPatternId: integer('team_pattern_id').references(
      () => teamSecretPatterns.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('secret_findings_log_occurrence_unique').on(
      table.logId,
      table.occurrenceKey,
    ),
    index('idx_secret_findings_fingerprint').on(table.fingerprint),
    index('idx_secret_findings_session_id').on(table.sessionId),
    index('idx_secret_findings_user_id').on(table.userId),
    index('idx_secret_findings_team_pattern_id')
      .on(table.teamPatternId)
      .where(sql`${table.teamPatternId} IS NOT NULL`),
  ],
);

/**
 * A user's "OK" mark on secret audit findings of their own sessions. Exactly one target is set,
 * matching `scope`: `finding` → `occurrenceKey`, `secret` → `fingerprint` (+ `sources`), `file` →
 * `repoUrl` + `filePath` (CHECKs in the migration).
 */
export const secretOkMarks = pgTable(
  'secret_ok_marks',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    scope: varchar('scope', { length: 8 })
      .$type<'finding' | 'secret' | 'file'>()
      .notNull(),
    occurrenceKey: varchar('occurrence_key', { length: 64 }),
    fingerprint: char('fingerprint', { length: 64 }),
    repoUrl: text('repo_url'),
    filePath: text('file_path'),
    sources: text('sources').array(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('idx_secret_ok_marks_user_id').on(table.userId)],
);

/**
 * A user's custom secret-file glob list for one repository, keyed by `(user_id, repo_url)` (the
 * natural key of a `repositories` row, so a repo merge keeps it). No row = default from the
 * owner's `denyReadRules` in harness snapshots.
 */
export const repoVisibilityProbes = pgTable('repo_visibility_probes', {
  repoUrl: text('repo_url').primaryKey(),
  visibility: varchar('visibility', { length: 8 }).notNull(),
  reason: varchar('reason', { length: 16 }).notNull(),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
  failures: integer('failures').notNull().default(0),
  nextCheckAt: timestamp('next_check_at', { withTimezone: true }),
});

export const repoVisibilitySettings = pgTable(
  'repo_visibility_settings',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    repoUrl: text('repo_url').notNull(),
    isPublic: boolean('is_public').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'repo_visibility_settings_pkey',
      columns: [table.userId, table.repoUrl],
    }),
  ],
);

/**
 * A repository owner's own secret regex patterns (2026-12-08 secret-settings-layout), keyed like
 * `repo_secret_files` by `(user_id, repo_url)`. Findings carry rule id `repo.<id>`. The regex
 * length CHECK is in the SQL migration only.
 */
export const repoSecretPatterns = pgTable(
  'repo_secret_patterns',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    repoUrl: text('repo_url').notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    regex: text('regex').notNull(),
    severity: varchar('severity', { length: 12 }).notNull(),
    examplesMatch: text('examples_match').array().notNull(),
    examplesNoMatch: text('examples_no_match')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    disabledReason: varchar('disabled_reason', { length: 40 }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('repo_secret_patterns_repo_name_unique').on(
      table.userId,
      table.repoUrl,
      table.name,
    ),
  ],
);

export const repoSecretFiles = pgTable(
  'repo_secret_files',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    repoUrl: text('repo_url').notNull(),
    patterns: text('patterns').array().notNull(),
    updatedBy: integer('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'repo_secret_files_pkey',
      columns: [table.userId, table.repoUrl],
    }),
  ],
);
