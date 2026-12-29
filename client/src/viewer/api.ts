import type {
  AuthConfig,
  ChangePasswordResult,
  UserProfile,
} from '../models/auth';
import type {
  AdminAuthConfig,
  CreateAdminUserRequest,
  CreateAdminUserResponse,
  LogHubReleaseState,
  PendingRegistration,
} from '../models/admin';
import type { OpenApiDocument } from '../models/openapi';
import type {
  AdminPatPage,
  CreatedPersonalAccessToken,
  PatAdminSettings,
  PatStatus,
  PatUsageReport,
  PersonalAccessTokensResponse,
} from '../models/personal-access-tokens';
import type { UserSetting } from '../models/user-settings';
import type {
  Team,
  TeamAccessMode,
  TeamMember,
  TeamRepository,
  TeamVisibilityEntry,
  SessionRules,
  SessionRulesBody,
  SessionRulesPreview,
  SessionRulesTagValues,
  Invitation,
  PendingDisclosure,
  TeamOtelFactsParams,
  TeamOtelFactsResponse,
} from '../models/teams';
import type {
  AttributionBreakdownReportData,
  AttributionUsageReportData,
  BranchSummary,
  CacheReadRatioReportData,
  ChangeSurfaceAggregate,
  ChangeSurfaceFilesResponse,
  ChangeSurfaceReportData,
  ChangeSurfaceTimeline,
  ChangeSurfaceTimelineBucket,
  ExecutiveSummaryReportData,
  OkfUsageResponse,
  OtelReasonKey,
  RepoConfig,
  RepositoryDetail,
  RepositorySession,
  RepositorySummary,
  SessionAttributionAttributeDef,
  SessionAttributionLastRun,
  SessionAttributionRunOutcome,
  SessionAttributionValueBucket,
  SessionAttributionValues,
  SessionEffortResponse,
  SessionTag,
  SessionTagNoise,
  SessionTagValues,
  TimelineSession,
  WorkTimeBucket,
  ActiveSessionsResponse,
  ProductivityAnalyticsResponse,
  RepoOtelFactsParams,
  RepoOtelFactsResponse,
  SessionOtelParams,
  SessionOtelResponse,
  SessionOtelCoverageResponse,
  TokenAnalyticsResponse,
  ToolAnalyticsResponse,
  ShellChangeCounts,
} from '../models/repositories';
import type {
  AdminModelPricingResponse,
  AdminModelPricingRow,
  AnthropicFetchNowResult,
  ModelPriceInput,
  ModelPricingMap,
  OpenRouterImportResult,
} from '../models/pricing';
import type { AiToolVersionsResponse } from '../models/ai-tool-versions';
import type {
  ToolCallDetailResponse,
  ToolCallsPageResponse,
  ToolCallStatus,
  ToolMonitorConfigBody,
  ToolMonitorConfigError,
  ToolMonitorConfigView,
  ToolUsageChannel,
  ToolUsageSummaryResponse,
} from '../models/tool-monitoring';
import type { HarnessUsageReportData } from '../models/harness-usage';
import type {
  AdminRepo,
  AdminTeam,
  AdminTeamMember,
  AdminUser,
  DataRetentionStats,
  ErrorLogEntry,
  SystemInfo,
  UploadQueueEntry,
  UploadQueueStats,
} from '../models';
import type { WorkflowRun } from '../models/workflows';
import type {
  OtelLiveParams,
  OtelLiveResponse,
  OtelLiveStatusResponse,
} from '../models/otel-live';
import type {
  BudgetBurnView,
  BudgetDto,
  BudgetEventsPage,
  BudgetInput,
  BudgetNoticesPage,
  BudgetPeriod,
  BudgetReport,
  BudgetsListResponse,
  SpendSessionsResult,
  SpendSessionsSlice,
  SpendView,
} from '../models/budgets';
import type {
  HookRepositorySummary,
  HookStateDetail,
} from '../models/hook-state';
import type { M2mAdminState, M2mLogPage } from '../models/m2m';
import type { ProfilingState } from '../models/profiling';
import type {
  BootstrapImportJobStatus,
  ExportImportJobStatus,
  ExportImportScope,
  ExportScopeSummary,
  ImportUploadSummary,
} from '../models/export-import';
import type {
  SecretFilesResponse,
  SecretKeyFilesResponse,
  SecretOkMarkInput,
  SecretOkMarkRow,
  SecretReportResponse,
  SecretScanAdminStatus,
  SessionSecretsResponse,
  TeamPatternExampleResult,
  TeamPatternTestResponse,
  TeamSecretAggregatesResponse,
  TeamSecretPatternInput,
  TeamSecretPatternsResponse,
  RepoSecretPatternsResponse,
} from '../models/secrets';
import {
  tagFiltersToParams,
  tagGroupLabel,
  type TagFilter,
} from './lib/session-tags';
import { effortLabel } from './lib/effort-split';
// Called by main.tsx once on startup so api.ts can clear React auth state on 401.
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

let logoutInProgress = false;

// Set when the user leaves on purpose (logout / "Edit email", account deletion) and cleared by the
// next sign-in (AuthContext's `setUser` with a user). While it is set:
// - a 401 from a request that was still in flight must not re-identify: in Mode 1 a cookie-less
//   `GET /auth/me` is logged in as user #1 by AutoIdentifyGuard, which would silently swap the user
//   who just signed out for somebody else;
// - `apiFetch` sends nothing: a page that is mounting while the user signs out runs its query
//   effects before React can unmount it, so its requests would go out without a session.
let signedOutByUser = false;
export function isSignedOutByUser(): boolean {
  return signedOutByUser;
}
export function markSignedIn(): void {
  signedOutByUser = false;
}

export function clearLogoutGuard(): void {
  logoutInProgress = false;
}

function navigateToLogin() {
  if (logoutInProgress) return;
  logoutInProgress = true;
  if (onUnauthorized) {
    onUnauthorized();
  }
}

export class ApiError extends Error {
  statusCode: number;
  code?: string;
  retryAfterSeconds?: number;
  /** Session rules 400: the 0-based place of the invalid rule and of the character in it. */
  invalidRule?: { index: number; position?: number };
  constructor(
    statusCode: number,
    message = '',
    code?: string,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function readApiError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => ({}))) as {
    message?: string;
    error?: string;
    ruleIndex?: number;
    position?: number;
  };
  const retryAfterHeader = res.headers.get('Retry-After');
  const error = new ApiError(
    res.status,
    body.message ?? '',
    body.error,
    retryAfterHeader ? Number(retryAfterHeader) : undefined,
  );
  if (body.ruleIndex !== undefined) {
    error.invalidRule = { index: body.ruleIndex, position: body.position };
  }
  return error;
}

/**
 * FR-6: the server answers 404 for both "no such id" and "exists but not yours" (it was 403 for
 * the latter), and 403 still means a team role that is too low. Views that showed "No access" on
 * 403 show the same for 404, so neither answer renders as a generic error.
 */
export function isNoAccessError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.statusCode === 403 || error.statusCode === 404)
  );
}

async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  if (signedOutByUser) throw new ApiError(401, 'Signed out');
  const res = await fetch(input, { ...init, credentials: 'include' });
  if (res.status === 401) {
    navigateToLogin();
    throw new ApiError(401, 'Unauthorized');
  }
  return res;
}

export async function fetchMe(): Promise<UserProfile> {
  const res = await fetch('/api/v1/auth/me', { credentials: 'include' });
  if (res.ok) return res.json() as Promise<UserProfile>;
  throw new ApiError(res.status);
}

export async function login(
  email: string,
  password: string,
): Promise<UserProfile> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.ok) return res.json() as Promise<UserProfile>;
  throw await readApiError(res);
}

/**
 * VS Code remote sign-in (2026-12-19 vscode-extension FR-12): a one-time code bound to the
 * extension's PKCE challenge and redirect, for the signed-in browser user.
 */
export async function issueVscodeCode(body: {
  codeChallenge: string;
  redirectUri: string;
  clientName: string;
}): Promise<{ code: string; expiresInSeconds: number }> {
  const res = await apiFetch('/api/v1/vscode/auth/code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.ok)
    return res.json() as Promise<{ code: string; expiresInSeconds: number }>;
  throw await readApiError(res);
}

export async function identify(email: string): Promise<UserProfile> {
  const res = await fetch('/api/v1/auth/identify', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (res.ok) return res.json() as Promise<UserProfile>;
  throw await readApiError(res);
}

export async function signup(
  email: string,
  password: string,
  passwordConfirm: string,
): Promise<UserProfile> {
  const res = await fetch('/api/v1/auth/signup', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, passwordConfirm }),
  });
  if (res.status === 201) return res.json() as Promise<UserProfile>;
  throw await readApiError(res);
}

export async function confirmEmail(token: string): Promise<UserProfile> {
  const res = await fetch('/api/v1/auth/confirm-email', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (res.ok) return res.json() as Promise<UserProfile>;
  throw await readApiError(res);
}

export async function resendConfirmation(
  email: string,
): Promise<{ email_delivery: 'sent' | 'failed' }> {
  const res = await fetch('/api/v1/auth/resend-confirmation', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (res.ok)
    return res.json() as Promise<{ email_delivery: 'sent' | 'failed' }>;
  throw await readApiError(res);
}

export async function forgotPassword(
  email: string,
): Promise<{ email_delivery: 'sent' | 'failed' }> {
  const res = await fetch('/api/v1/auth/forgot-password', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (res.ok)
    return res.json() as Promise<{ email_delivery: 'sent' | 'failed' }>;
  throw await readApiError(res);
}

export async function resetPassword(
  token: string,
  password: string,
  passwordConfirm: string,
): Promise<UserProfile> {
  const res = await fetch('/api/v1/auth/reset-password', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password, passwordConfirm }),
  });
  if (res.ok) return res.json() as Promise<UserProfile>;
  throw await readApiError(res);
}

/**
 * Deliberately uses bare `fetch` instead of `apiFetch`: `apiFetch` force-navigates
 * to the login page on any 401, and this call is made by an already-logged-in user
 * from inside a dialog. (The server answers a wrong current password with 403
 * `invalid_current_password` for the same reason.)
 */
export async function changePassword(
  currentPassword: string,
  password: string,
  passwordConfirm: string,
): Promise<ChangePasswordResult> {
  const res = await fetch('/api/v1/auth/change-password', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, password, passwordConfirm }),
  });
  if (res.ok) return res.json() as Promise<ChangePasswordResult>;
  throw await readApiError(res);
}

/**
 * Self-service account deletion. The confirmation word is
 * re-validated server-side, which is why it travels in a POST body rather than
 * as a bodyless DELETE. Answers 204 with no body on success.
 */
export async function deleteMyAccount(): Promise<void> {
  const res = await apiFetch('/api/v1/auth/delete-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: 'delete' }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  signedOutByUser = true;
}

export async function fetchAuthConfig(): Promise<AuthConfig> {
  const res = await fetch('/api/v1/auth/config', {
    credentials: 'include',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<AuthConfig>;
}

export async function logout(): Promise<void> {
  // Before the request: anything still in flight 401s as soon as the server drops the session.
  signedOutByUser = true;
  await fetch('/api/v1/auth/logout', {
    method: 'POST',
    credentials: 'include',
  });
}

export async function pingSession(): Promise<void> {
  const res = await apiFetch('/api/v1/ping');
  if (res.status !== 204) throw new ApiError(res.status);
}

/**
 * `asOf` (`YYYY-MM-DD`) returns the rates in effect on that date (D2.6); omitted means today.
 */
export async function fetchModelPricing(
  asOf?: string,
): Promise<ModelPricingMap> {
  const query = asOf ? `?asOf=${encodeURIComponent(asOf)}` : '';
  const res = await apiFetch(`/api/v1/model-pricing${query}`);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ModelPricingMap>;
}

export async function fetchAiToolVersions(
  toolName: string,
): Promise<AiToolVersionsResponse> {
  const res = await apiFetch(
    `/api/v1/ai-tool-versions/${encodeURIComponent(toolName)}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<AiToolVersionsResponse>;
}

// API Keys

export interface ApiKey {
  id: number;
  name: string;
  slug: string;
  created_at: string;
  expires_at: string | null;
  /**
   * FR-29: 1 = the old single-part key, 2 = `<slug>-<partA>-<partB>`. Absent from older servers,
   * whose keys are all format 1.
   */
  formatVersion?: 1 | 2;
}

export interface CreatedApiKey extends ApiKey {
  key: string; // shown once on creation
}

export async function fetchApiKeys(): Promise<ApiKey[]> {
  const res = await apiFetch('/api/v1/api-keys');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ApiKey[]>;
}

export async function createApiKey(
  name: string,
  expiresAt?: string,
): Promise<CreatedApiKey> {
  const body: Record<string, string> = { name };
  if (expiresAt) body['expires_at'] = expiresAt;
  const res = await apiFetch('/api/v1/api-keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 201) return res.json() as Promise<CreatedApiKey>;
  const err = (await res.json().catch(() => ({}))) as { message?: string };
  throw new ApiError(res.status, err.message ?? '');
}

export async function updateApiKey(
  id: number,
  updates: { expires_at?: string | null },
): Promise<ApiKey> {
  const res = await apiFetch(`/api/v1/api-keys/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  if (res.ok) return res.json() as Promise<ApiKey>;
  const err = (await res.json().catch(() => ({}))) as { message?: string };
  throw new ApiError(res.status, err.message ?? '');
}

export async function deleteApiKey(id: number): Promise<void> {
  const res = await apiFetch(`/api/v1/api-keys/${id}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 204) throw new ApiError(res.status);
}

// Personal access tokens

export async function fetchPersonalAccessTokens(): Promise<PersonalAccessTokensResponse> {
  const res = await apiFetch('/api/v1/personal-access-tokens');
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<PersonalAccessTokensResponse>;
}

export async function createPersonalAccessToken(
  name: string,
  expiresAt: string | null,
): Promise<CreatedPersonalAccessToken> {
  const res = await apiFetch('/api/v1/personal-access-tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, expiresAt }),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<CreatedPersonalAccessToken>;
}

export async function revokePersonalAccessToken(id: number): Promise<void> {
  const res = await apiFetch(`/api/v1/personal-access-tokens/${id}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await readApiError(res);
}

/** The OpenAPI document, a static file of the client build. */
export const API_REFERENCE_URL = '/openapi/v1.json';

export async function fetchApiReference(): Promise<OpenApiDocument> {
  const res = await fetch(API_REFERENCE_URL);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<OpenApiDocument>;
}

// Repositories (from logs)

export interface UserRepository {
  id: number;
  repoUrl: string;
}

export async function fetchMyRepositories(): Promise<UserRepository[]> {
  const res = await apiFetch('/api/v1/repositories');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<UserRepository[]>;
}

/**
 * The sessions list. `otelReason` keeps only root sessions without OTEL data whose reason (or
 * `no-status`) equals it (2026-10-30 otel-shared-receiver, API changes); null / absent = all.
 */
export async function fetchRepositorySessions(
  repoId: number,
  teamId?: number,
  branch?: string | null,
  otelReason?: OtelReasonKey | null,
): Promise<RepositorySession[]> {
  const params = new URLSearchParams();
  if (teamId != null) params.set('teamId', String(teamId));
  if (branch !== undefined) params.set('branch', branch ?? '');
  if (otelReason != null) params.set('otelReason', otelReason);
  const qs = params.toString();
  const url = qs
    ? `/api/v1/repositories/${repoId}/sessions?${qs}`
    : `/api/v1/repositories/${repoId}/sessions`;
  const res = await apiFetch(url);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<RepositorySession[]>;
}

export async function fetchRepositorySessionIds(
  repoId: number,
  teamId?: number,
  branch?: string | null,
  opts?: { hideHookSessions?: boolean; filterByUserEmail?: string },
): Promise<string[]> {
  const params = new URLSearchParams();
  if (teamId != null) params.set('teamId', String(teamId));
  if (branch !== undefined) params.set('branch', branch ?? '');
  if (opts?.hideHookSessions) params.set('hideHookSessions', 'true');
  if (opts?.filterByUserEmail) {
    params.set('filterByUserEmail', opts.filterByUserEmail);
  }
  // Cache-busting: this is polled on an interval, and an unchanged URL can be
  // served from the browser's HTTP cache instead of hitting the network.
  params.set('_ts', String(Date.now()));
  const url = `/api/v1/repositories/${repoId}/sessions/ids?${params.toString()}`;
  const res = await apiFetch(url, { cache: 'no-store' });
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<string[]>;
}

export async function fetchRepositoryBranches(
  repoId: number,
  teamId?: number,
  dateRange?: { startDate: string; endDate: string },
  /** `tag=` filters (otel-session-tags) — the Branch Summary / Cost by Branch reports. */
  tags?: readonly TagFilter[],
): Promise<BranchSummary[]> {
  const params = new URLSearchParams();
  if (teamId != null) params.set('teamId', String(teamId));
  if (dateRange) {
    params.set('startDate', dateRange.startDate);
    params.set('endDate', dateRange.endDate);
  }
  appendTagParams(params, tags);
  const qs = params.toString();
  const url = `/api/v1/repositories/${repoId}/sessions/branches${qs ? `?${qs}` : ''}`;
  const res = await apiFetch(url);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<BranchSummary[]>;
}

/**
 * Feeds `AttributeFilterPopover.tsx`'s per-attribute value lists.
 * Keyed by attribute `key`; an attribute with no session yet carrying a concrete (non-null)
 * value for it is simply absent from the record rather than mapping to `[]`.
 */
export async function fetchSessionAttributionValues(
  repoId: number,
  teamId?: number,
  dateRange?: { startDate: string; endDate: string },
): Promise<Record<string, SessionAttributionValueBucket[]>> {
  const params = new URLSearchParams();
  if (teamId != null) params.set('teamId', String(teamId));
  if (dateRange) {
    params.set('startDate', dateRange.startDate);
    params.set('endDate', dateRange.endDate);
  }
  const qs = params.toString();
  const url = `/api/v1/repositories/${repoId}/session-attribution/values${qs ? `?${qs}` : ''}`;
  const res = await apiFetch(url);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<Record<string, SessionAttributionValueBucket[]>>;
}

export async function fetchRepositorySummary(
  repoId: number,
  teamId?: number,
): Promise<RepositorySummary> {
  const url = teamId
    ? `/api/v1/repositories/${repoId}/summary?teamId=${teamId}`
    : `/api/v1/repositories/${repoId}/summary`;
  const res = await apiFetch(url);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<RepositorySummary>;
}

/**
 * FR-8 tag discovery (2026-11-24 otel-session-tags): the tag keys on the root sessions in scope
 * the caller may open, each value with its session count, plus the keys noisy on at least one of
 * those sessions. Feeds the repository-header chips and the session-list tag pickers.
 */
export async function fetchSessionTagValues(
  repoId: number,
  scope: {
    teamId?: number;
    dateRange?: { startDate: string; endDate: string };
    /** `''` = sessions with no branch. */
    branch?: string;
    userEmail?: string;
  } = {},
): Promise<SessionTagValues> {
  const params = new URLSearchParams();
  if (scope.teamId != null) params.set('teamId', String(scope.teamId));
  if (scope.dateRange) {
    params.set('startDate', scope.dateRange.startDate);
    params.set('endDate', scope.dateRange.endDate);
  }
  if (scope.branch !== undefined) params.set('branch', scope.branch);
  if (scope.userEmail) params.set('userEmail', scope.userEmail);
  const qs = params.toString();
  const url = `/api/v1/repositories/${repoId}/session-tags/values${qs ? `?${qs}` : ''}`;
  const res = await apiFetch(url);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<SessionTagValues>;
}

// Hook state

export async function fetchHookRepositories(): Promise<
  HookRepositorySummary[]
> {
  const res = await apiFetch('/api/v1/repositories/hooks');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<HookRepositorySummary[]>;
}

export async function fetchHookState(
  repoId: number,
  teamId?: number,
): Promise<HookStateDetail> {
  const url = teamId
    ? `/api/v1/repositories/${repoId}/hook-state?teamId=${teamId}`
    : `/api/v1/repositories/${repoId}/hook-state`;
  const res = await apiFetch(url);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<HookStateDetail>;
}

export interface AnalyticsQueryParams {
  teamId?: number;
  startDate: string;
  endDate: string;
  // Widened to accept `attr:<key>` for
  // `analytics/timeline`/`analytics/work-time`, both of which now validate that form
  // server-side.
  groupBy?: 'branch' | 'user' | `attr:${string}` | `tag:${string}`;
  branches?: string[];
  users?: string[];
  /** `tag=` filters (otel-session-tags): AND across keys, OR within a key. */
  tags?: readonly TagFilter[];
}

/**
 * `analytics/timeline` also groups and filters by effort level (2026-12-11
 * effort-level-per-call): `groupBy=effort` returns one row per level a session ran at, and the
 * repeatable `effort=<level|none>` keeps sessions whose dominant level matches.
 */
export interface TimelineQueryParams extends Omit<
  AnalyticsQueryParams,
  'groupBy'
> {
  groupBy?: AnalyticsQueryParams['groupBy'] | 'effort';
  /** Dominant-level filter; null = not reported. Empty / absent = no filter. */
  efforts?: readonly (string | null)[];
}

export async function fetchAnalyticsTimeline(
  repoId: number,
  params: TimelineQueryParams,
): Promise<TimelineSession[]> {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.groupBy) url.set('groupBy', params.groupBy);
  for (const e of params.efforts ?? []) {
    url.append('effort', e ?? EFFORT_NONE_PARAM);
  }
  const effortGrouped = params.groupBy === 'effort';
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  appendTagParams(url, params.tags);
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/analytics/timeline?${url.toString()}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  const raw = (await res.json()) as TimelineSession[];
  const tagGrouped = isTagGroupBy(params.groupBy);
  return raw.map((s) => {
    if (s.mcpCallsByServer == null) {
      console.error(
        `[analytics] session ${s.sessionId} is missing mcpCallsByServer — defaulting to {}`,
      );
    }
    return {
      ...s,
      ...(tagGrouped && s.group != null
        ? { group: tagGroupLabel(s.group) }
        : {}),
      // `groupBy=effort`: a null group is the not-reported level, not a missing group.
      ...(effortGrouped ? { group: effortLabel(s.group) } : {}),
      mcpCallsTotal: s.mcpCallsTotal ?? 0,
      mcpCallsByServer: s.mcpCallsByServer ?? {},
    };
  });
}

/** Appends one `tag=` per filter entry (`<key>` / `<key>:<value>`, otel-session-tags). */
function appendTagParams(
  url: URLSearchParams,
  tags: readonly TagFilter[] | undefined,
): void {
  for (const t of tagFiltersToParams(tags ?? [])) url.append('tag', t);
}

/**
 * `groupBy=tag:<key>` responses key the sessions without that tag `__untagged__`; every
 * fetcher whose groups the UI prints as-is relabels it "(untagged)" here, once.
 */
function isTagGroupBy(groupBy: string | undefined): boolean {
  return groupBy != null && groupBy.startsWith('tag:');
}

export async function fetchAnalyticsWorkTime(
  repoId: number,
  params: AnalyticsQueryParams,
): Promise<WorkTimeBucket[]> {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.groupBy) url.set('groupBy', params.groupBy);
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  appendTagParams(url, params.tags);
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/analytics/work-time?${url.toString()}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  const buckets = (await res.json()) as WorkTimeBucket[];
  if (!isTagGroupBy(params.groupBy)) return buckets;
  return buckets.map((b) =>
    b.group != null ? { ...b, group: tagGroupLabel(b.group) } : b,
  );
}

export interface ExecutiveSummaryQueryParams {
  teamId?: number;
  startDate: string;
  endDate: string;
  branches?: string[];
  users?: string[];
  /** `tag=` filters (otel-session-tags): AND across keys, OR within a key. */
  tags?: readonly TagFilter[];
  /** `split=effort`: Model Mix rows per (model, effort level) (2026-12-11). */
  splitEffort?: boolean;
}

export async function fetchExecutiveSummaryReport(
  repoId: number,
  params: ExecutiveSummaryQueryParams,
): Promise<ExecutiveSummaryReportData> {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  appendTagParams(url, params.tags);
  if (params.splitEffort) url.set('split', 'effort');
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/reports/executive-summary?${url.toString()}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ExecutiveSummaryReportData>;
}

export interface CacheReadRatioQueryParams {
  teamId?: number;
  startDate: string;
  endDate: string;
  // Widened to accept `attr:<key>`.
  groupBy?: 'branch' | 'user' | `attr:${string}` | `tag:${string}`;
  branches?: string[];
  users?: string[];
  /** `tag=` filters (otel-session-tags): AND across keys, OR within a key. */
  tags?: readonly TagFilter[];
}

export async function fetchCacheReadRatioReport(
  repoId: number,
  params: CacheReadRatioQueryParams,
): Promise<CacheReadRatioReportData> {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.groupBy) url.set('groupBy', params.groupBy);
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  appendTagParams(url, params.tags);
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/reports/cache-read-ratio?${url.toString()}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  const data = (await res.json()) as CacheReadRatioReportData;
  if (!isTagGroupBy(params.groupBy) || !data.groups) return data;
  return {
    ...data,
    groups: data.groups.map((g) => ({ ...g, group: tagGroupLabel(g.group) })),
  };
}

export interface HarnessUsageQueryParams {
  teamId?: number;
  startDate: string;
  endDate: string;
  // Widened to accept `attr:<key>`.
  groupBy?: 'branch' | 'user' | `attr:${string}` | `tag:${string}`;
  branches?: string[];
  users?: string[];
  /** `tag=` filters (otel-session-tags): AND across keys, OR within a key. */
  tags?: readonly TagFilter[];
}

export async function fetchHarnessUsageReport(
  repoId: number,
  params: HarnessUsageQueryParams,
): Promise<HarnessUsageReportData> {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.groupBy) url.set('groupBy', params.groupBy);
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  appendTagParams(url, params.tags);
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/reports/harness-usage?${url.toString()}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  const data = (await res.json()) as HarnessUsageReportData;
  if (!isTagGroupBy(params.groupBy) || !data.groups) return data;
  return {
    ...data,
    groups: data.groups.map((g) => ({ ...g, group: tagGroupLabel(g.group) })),
  };
}

// --- Change surface --------------------------------------------------------------
//
// Four fetchers, mirroring the four routes. The two session-scoped ones are split on purpose:
// the Summary tab needs only the aggregate on every session open, while
// the file rows are fetched once the Change surface tab is actually opened.

/**
 * One session tree's change-surface aggregate — the Summary tile, the three CS detectors and
 * the tab's headline all read this. An inaccessible or never-recomputed session comes back as
 * `computed: false`, which every surface renders as "no data".
 */
export async function fetchSessionChangeSurface(
  repoId: number,
  sessionId: string,
  teamId?: number,
): Promise<ChangeSurfaceAggregate> {
  const base = `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/change-surface`;
  const res = await apiFetch(teamId ? `${base}?teamId=${teamId}` : base);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ChangeSurfaceAggregate>;
}

/**
 * The per-path rows behind the tab's file tree. Capped server-side — when `truncated` is
 * `true` the tree must say "showing first N of `total` paths" rather than silently cutting.
 */
export async function fetchSessionChangeSurfaceFiles(
  repoId: number,
  sessionId: string,
  teamId?: number,
): Promise<ChangeSurfaceFilesResponse> {
  const base = `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/change-surface/files`;
  const res = await apiFetch(teamId ? `${base}?teamId=${teamId}` : base);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ChangeSurfaceFilesResponse>;
}

export interface ChangeSurfaceAnalyticsQueryParams extends AnalyticsQueryParams {
  /** `'none'` is accepted too; absent means "no grouping". */
  groupBy?: 'branch' | 'user' | `attr:${string}` | `tag:${string}`;
  /** Absent -> the server derives it from the range span. */
  bucket?: ChangeSurfaceTimelineBucket;
}

export async function fetchAnalyticsChangeSurface(
  repoId: number,
  params: ChangeSurfaceAnalyticsQueryParams,
): Promise<ChangeSurfaceTimeline> {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.groupBy) url.set('groupBy', params.groupBy);
  if (params.bucket) url.set('bucket', params.bucket);
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  appendTagParams(url, params.tags);
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/analytics/change-surface?${url.toString()}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ChangeSurfaceTimeline>;
}

export interface ChangeSurfaceReportQueryParams {
  teamId?: number;
  startDate: string;
  endDate: string;
  groupBy?: 'branch' | 'user' | `attr:${string}` | `tag:${string}`;
  branches?: string[];
  users?: string[];
  /** `tag=` filters (otel-session-tags): AND across keys, OR within a key. */
  tags?: readonly TagFilter[];
}

export async function fetchChangeSurfaceReport(
  repoId: number,
  params: ChangeSurfaceReportQueryParams,
): Promise<ChangeSurfaceReportData> {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.groupBy) url.set('groupBy', params.groupBy);
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  appendTagParams(url, params.tags);
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/reports/change-surface?${url.toString()}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ChangeSurfaceReportData>;
}

// --- OKF usage -------------------------------------------------------------------

/**
 * How one session tree read the repo's OKF knowledge bases (session OKF tab). With `teamId`
 * the server applies the team view filter (gitignored KB paths are never returned).
 */
export async function fetchSessionOkfUsage(
  repoId: number,
  sessionId: string,
  teamId?: number,
): Promise<OkfUsageResponse> {
  const base = `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/okf-usage`;
  const res = await apiFetch(teamId ? `${base}?teamId=${teamId}` : base);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<OkfUsageResponse>;
}

// --- Session effort split ----------------------------------------------------------

/**
 * The session tree's cost split by effort level and by model × level, plus the above-default
 * hint (2026-12-11 effort-level-per-call). Server-priced; the levels sum to the session cost.
 */
export async function fetchSessionEffort(
  repoId: number,
  sessionId: string,
  teamId?: number,
): Promise<SessionEffortResponse> {
  const base = `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/effort`;
  const res = await apiFetch(teamId ? `${base}?teamId=${teamId}` : base);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<SessionEffortResponse>;
}

/**
 * Why the session is visible to, or hidden from, the teams the caller owns or manages: one entry
 * per filtered repository link, an empty list for everyone else.
 */
export async function fetchSessionTeamVisibility(
  repoId: number,
  sessionId: string,
  teamId?: number,
): Promise<TeamVisibilityEntry[]> {
  const base = `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/team-visibility`;
  const res = await apiFetch(teamId ? `${base}?teamId=${teamId}` : base);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<TeamVisibilityEntry[]>;
}

export interface RepoOkfUsageQueryParams {
  teamId?: number;
  startDate: string;
  endDate: string;
  branches?: string[];
  users?: string[];
  /** Raw `<key>:<op>[:<value>]` attribute filters, one `attr=` param each. */
  attr?: string[];
  /** Bundle root to narrow to; absent or unknown means all bundles. */
  bundle?: string;
}

/** Scope/period query of the repo OKF usage route. */
function repoOkfScopeQuery(
  params: Omit<RepoOkfUsageQueryParams, 'bundle'>,
): URLSearchParams {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  for (const a of params.attr ?? []) url.append('attr', a);
  return url;
}

/** How the repo's OKF knowledge bases were read over a period (repo OKF tab). */
export async function fetchRepoOkfUsage(
  repoId: number,
  params: RepoOkfUsageQueryParams,
): Promise<OkfUsageResponse> {
  const url = repoOkfScopeQuery(params);
  if (params.bundle) url.set('bundle', params.bundle);
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/reports/okf-usage?${url.toString()}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<OkfUsageResponse>;
}

// --- OTEL tabs (2026-10-30 otel-tabs-traces) ------------------------------------

/** OTEL facts of a repository over a period (repository OTEL tab, DD-19 / DD-28). */
export async function fetchRepoOtelFacts(
  params: RepoOtelFactsParams,
  signal?: AbortSignal,
): Promise<RepoOtelFactsResponse> {
  const q = new URLSearchParams();
  if (params.teamId != null) q.set('teamId', String(params.teamId));
  q.set('from', params.from);
  q.set('to', params.to);
  for (const m of params.models ?? []) q.append('model', m);
  for (const v of params.ccVersions ?? []) q.append('ccVersion', v);
  if (params.calls) q.set('calls', params.calls);
  if (params.interval) q.set('interval', params.interval);
  if (params.stackBy) q.set('stackBy', params.stackBy);
  if (params.tz) q.set('tz', params.tz);
  if (params.splitEffort) q.set('split', 'effort');
  const res = await apiFetch(
    `/api/v1/repositories/${params.repoId}/otel/facts?${q.toString()}`,
    { signal },
  );
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<RepoOtelFactsResponse>;
}

/**
 * OTEL facts of every repository of a team over a period (team OTEL tab, DD-29). 403 for a
 * non-member and for a caller without the analytics rule.
 */
export async function fetchTeamOtelFacts(
  params: TeamOtelFactsParams,
  signal?: AbortSignal,
): Promise<TeamOtelFactsResponse> {
  const q = new URLSearchParams();
  q.set('from', params.from);
  q.set('to', params.to);
  for (const id of params.repoIds ?? []) q.append('repoId', String(id));
  for (const id of params.userIds ?? []) q.append('userId', String(id));
  for (const m of params.models ?? []) q.append('model', m);
  for (const v of params.ccVersions ?? []) q.append('ccVersion', v);
  if (params.calls) q.set('calls', params.calls);
  if (params.interval) q.set('interval', params.interval);
  if (params.stackBy) q.set('stackBy', params.stackBy);
  if (params.tz) q.set('tz', params.tz);
  if (params.splitEffort) q.set('split', 'effort');
  const res = await apiFetch(
    `/api/v1/teams/${params.teamId}/otel/facts?${q.toString()}`,
    { signal },
  );
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<TeamOtelFactsResponse>;
}

// --- OTEL Live view (2026-11-04 otel-live-view) -------------------------------------

/** Header status of the Live view: whether the caller has any live session (DD-12). */
export async function fetchOtelLiveStatus(
  signal?: AbortSignal,
): Promise<OtelLiveStatusResponse> {
  const res = await apiFetch('/api/v1/otel/live/status', { signal });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<OtelLiveStatusResponse>;
}

/**
 * The Live view snapshot: tree, the selected node's view and the details of `panel`. A
 * malformed node key or unknown `tz` → 400; an unknown / invisible key falls back to
 * `selected: 'home'` (DD-3).
 */
export async function fetchOtelLive(
  params: OtelLiveParams,
  signal?: AbortSignal,
): Promise<OtelLiveResponse> {
  const q = new URLSearchParams();
  if (params.node) q.set('node', params.node);
  if (params.panel) q.set('panel', params.panel);
  if (params.tz) q.set('tz', params.tz);
  if (params.splitEffort) q.set('split', 'effort');
  const qs = q.toString();
  const res = await apiFetch(`/api/v1/otel/live${qs ? `?${qs}` : ''}`, {
    signal,
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<OtelLiveResponse>;
}

/**
 * OTEL facts and traces of one session (session OTEL tab): a snapshot, or with `since` (the
 * previous response's cursor) only what changed after it (DD-2).
 */
export async function fetchSessionOtel(
  params: SessionOtelParams,
  signal?: AbortSignal,
): Promise<SessionOtelResponse> {
  const q = new URLSearchParams();
  if (params.teamId != null) q.set('teamId', String(params.teamId));
  if (params.interval) q.set('interval', params.interval);
  if (params.stackBy) q.set('stackBy', params.stackBy);
  if (params.tz) q.set('tz', params.tz);
  if (params.since) q.set('since', params.since);
  const qs = q.toString();
  const base = `/api/v1/repositories/${params.repoId}/sessions/${encodeURIComponent(params.sessionId)}/otel`;
  const res = await apiFetch(qs ? `${base}?${qs}` : base, { signal });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SessionOtelResponse>;
}

/**
 * OTEL coverage facts of one session tree (2026-12-10 otel-loss-waf-heal, FR-5). An older server
 * has no such route and answers 404; callers then keep today's cost hint.
 */
export async function fetchSessionOtelCoverage(
  params: { repoId: number; sessionId: string; teamId?: number },
  signal?: AbortSignal,
): Promise<SessionOtelCoverageResponse> {
  const base = `/api/v1/repositories/${params.repoId}/sessions/${encodeURIComponent(params.sessionId)}/otel-coverage`;
  const url = params.teamId != null ? `${base}?teamId=${params.teamId}` : base;
  const res = await apiFetch(url, { signal });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SessionOtelCoverageResponse>;
}

// --- Tools/MCP monitoring --------------------------------------------------------

function toolMonitoringUrl(
  repoId: number,
  path: string,
  query: URLSearchParams,
): string {
  const qs = query.toString();
  const base = `/api/v1/repositories/${repoId}/tool-monitoring/${path}`;
  return qs ? `${base}?${qs}` : base;
}

function teamQuery(teamId?: number): URLSearchParams {
  const q = new URLSearchParams();
  if (teamId != null) q.set('teamId', String(teamId));
  return q;
}

/**
 * A rejected config save. `field` (e.g. `tools[2].name`) and `code` (a `validateToolName` code,
 * or `invalid` / `too_many` / `duplicate`) come from the server's 400 body; both are undefined
 * for other statuses.
 */
export class ToolMonitorConfigSaveError extends ApiError {
  field?: string;
  constructor(statusCode: number, body: Partial<ToolMonitorConfigError>) {
    super(statusCode, body.message ?? '', body.code);
    this.field = body.field;
  }
}

/** The Monitored tools config of the caller's level: personal, or the team's with `teamId`. */
export async function fetchToolMonitoringConfig(
  repoId: number,
  teamId?: number,
): Promise<ToolMonitorConfigView> {
  const res = await apiFetch(
    toolMonitoringUrl(repoId, 'config', teamQuery(teamId)),
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ToolMonitorConfigView>;
}

/** Replaces the level's whole tool list; throws {@link ToolMonitorConfigSaveError}. */
export async function saveToolMonitoringConfig(
  repoId: number,
  body: ToolMonitorConfigBody,
  teamId?: number,
): Promise<ToolMonitorConfigView> {
  const res = await apiFetch(
    toolMonitoringUrl(repoId, 'config', teamQuery(teamId)),
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) {
    const err = (await res
      .json()
      .catch(() => ({}))) as Partial<ToolMonitorConfigError>;
    throw new ToolMonitorConfigSaveError(res.status, err);
  }
  return res.json() as Promise<ToolMonitorConfigView>;
}

export interface ToolRangeQueryParams {
  teamId?: number;
  /**
   * ISO date or date-time; absent means the server default (last 30 days, or the whole session
   * when `sessionId` is set).
   */
  from?: string;
  to?: string;
  /** A root session id: only that session tree's calls (the session's Tools/MCP tab). */
  sessionId?: string;
}

function setToolRangeParams(q: URLSearchParams, params: ToolRangeQueryParams) {
  if (params.from) q.set('from', params.from);
  if (params.to) q.set('to', params.to);
  if (params.sessionId) q.set('sessionId', params.sessionId);
}

/** The tools tree figures for a date range and scope (status / search do not apply). */
export async function fetchToolSummary(
  repoId: number,
  params: ToolRangeQueryParams,
): Promise<ToolUsageSummaryResponse> {
  const q = teamQuery(params.teamId);
  setToolRangeParams(q, params);
  const res = await apiFetch(toolMonitoringUrl(repoId, 'summary', q));
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ToolUsageSummaryResponse>;
}

export interface ToolCallsQueryParams extends ToolRangeQueryParams {
  channel?: ToolUsageChannel;
  tool?: string;
  operation?: string;
  status?: ToolCallStatus;
  /** Server-side search, at most 200 chars. */
  q?: string;
  /** 1-based. */
  page?: number;
  pageSize?: number;
}

/** One page of the calls table, newest first. */
export async function fetchToolCalls(
  repoId: number,
  params: ToolCallsQueryParams,
): Promise<ToolCallsPageResponse> {
  const q = teamQuery(params.teamId);
  setToolRangeParams(q, params);
  if (params.channel) q.set('channel', params.channel);
  if (params.tool) q.set('tool', params.tool);
  if (params.operation) q.set('operation', params.operation);
  if (params.status) q.set('status', params.status);
  if (params.q) q.set('q', params.q);
  if (params.page != null) q.set('page', String(params.page));
  if (params.pageSize != null) q.set('pageSize', String(params.pageSize));
  const res = await apiFetch(toolMonitoringUrl(repoId, 'calls', q));
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ToolCallsPageResponse>;
}

/** One call with its captured text and the deep link into its session. */
export async function fetchToolCallDetail(
  repoId: number,
  usageId: number,
  callId: string,
  teamId?: number,
): Promise<ToolCallDetailResponse> {
  const res = await apiFetch(
    toolMonitoringUrl(
      repoId,
      `calls/${usageId}/${encodeURIComponent(callId)}`,
      teamQuery(teamId),
    ),
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<ToolCallDetailResponse>;
}

export interface AttributionBreakdownQueryParams {
  teamId?: number;
  startDate: string;
  endDate: string;
  branches?: string[];
  users?: string[];
  /** `tag=` filters (otel-session-tags): AND across keys, OR within a key. */
  tags?: readonly TagFilter[];
}

export async function fetchAttributionBreakdownReport(
  repoId: number,
  params: AttributionBreakdownQueryParams,
): Promise<AttributionBreakdownReportData> {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  appendTagParams(url, params.tags);
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/reports/attribution-breakdown?${url.toString()}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<AttributionBreakdownReportData>;
}

export interface AttributionUsageQueryParams {
  teamId?: number;
  startDate: string;
  endDate: string;
  branches?: string[];
  users?: string[];
  /** `supportsAttributeFilter: false` — this report has no `attr=`
   * param; its own scope-narrowing control is this repeatable `outcome=` instead. */
  outcomes?: SessionAttributionRunOutcome[];
}

export async function fetchAttributionUsageReport(
  repoId: number,
  params: AttributionUsageQueryParams,
): Promise<AttributionUsageReportData> {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  for (const outcome of params.outcomes ?? []) {
    url.append('outcome', outcome);
  }
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/reports/attribution-usage?${url.toString()}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<AttributionUsageReportData>;
}

// --- Usage analytics ----------------------------------------------------------------

export interface UsageAnalyticsQueryParams {
  teamId?: number;
  startDate: string;
  endDate: string;
  branches?: string[];
  users?: string[];
  /** `tag=` filters (otel-session-tags): AND across keys, OR within a key. */
  tags?: readonly TagFilter[];
  /** `active-sessions` only — default 100, max 500. */
  limit?: number;
}

/**
 * Shared query-string builder for the eight usage endpoints. Each filter value is
 * individually `encodeURIComponent`d before joining on `,`, matching what the server's
 * `parseCsvParam` expects — so a branch name containing a comma survives the round trip.
 */
function usageAnalyticsQuery(params: UsageAnalyticsQueryParams): string {
  const url = new URLSearchParams();
  if (params.teamId != null) url.set('teamId', String(params.teamId));
  url.set('startDate', params.startDate);
  url.set('endDate', params.endDate);
  if (params.branches && params.branches.length > 0) {
    url.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    url.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  appendTagParams(url, params.tags);
  if (params.limit != null) url.set('limit', String(params.limit));
  return url.toString();
}

async function fetchUsageAnalytics<T>(
  repoId: number,
  path: string,
  params: UsageAnalyticsQueryParams,
): Promise<T> {
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/${path}?${usageAnalyticsQuery(params)}`,
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<T>;
}

export function fetchToolAnalytics(
  repoId: number,
  params: UsageAnalyticsQueryParams,
): Promise<ToolAnalyticsResponse> {
  return fetchUsageAnalytics(repoId, 'analytics/tools', params);
}

export function fetchTokenAnalytics(
  repoId: number,
  params: UsageAnalyticsQueryParams,
): Promise<TokenAnalyticsResponse> {
  return fetchUsageAnalytics(repoId, 'analytics/tokens', params);
}

export function fetchProductivityAnalytics(
  repoId: number,
  params: UsageAnalyticsQueryParams,
): Promise<ProductivityAnalyticsResponse> {
  return fetchUsageAnalytics(repoId, 'analytics/productivity', params);
}

export function fetchActiveSessions(
  repoId: number,
  params: UsageAnalyticsQueryParams,
): Promise<ActiveSessionsResponse> {
  return fetchUsageAnalytics(repoId, 'analytics/active-sessions', params);
}

// The report routes delegate to the same services and return the same DTOs; they exist
// separately so a report keeps its own catalog entry, URL params and PDF export.

export function fetchToolAnalyticsReport(
  repoId: number,
  params: UsageAnalyticsQueryParams,
): Promise<ToolAnalyticsResponse> {
  return fetchUsageAnalytics(repoId, 'reports/tool-analytics', params);
}

export function fetchTokenUsageReport(
  repoId: number,
  params: UsageAnalyticsQueryParams,
): Promise<TokenAnalyticsResponse> {
  return fetchUsageAnalytics(repoId, 'reports/token-usage', params);
}

export function fetchProductivityCountersReport(
  repoId: number,
  params: UsageAnalyticsQueryParams,
): Promise<ProductivityAnalyticsResponse> {
  return fetchUsageAnalytics(repoId, 'reports/productivity-counters', params);
}

export function fetchActiveSessionsReport(
  repoId: number,
  params: UsageAnalyticsQueryParams,
): Promise<ActiveSessionsResponse> {
  return fetchUsageAnalytics(repoId, 'reports/active-sessions', params);
}

/** One user's row in the Claude Code Version Usage report. */
export interface ClaudeVersionUsageRow {
  userId: number;
  userEmail: string;
  /** Root sessions in range with a known version and known reference versions. */
  sessionsChecked: number;
  /** Checked sessions whose version was below the stable release at session start. */
  outdatedSessions: number;
}

export interface ClaudeVersionUsageResponse {
  rows: ClaudeVersionUsageRow[];
}

export function fetchClaudeVersionUsageReport(
  repoId: number,
  params: UsageAnalyticsQueryParams,
): Promise<ClaudeVersionUsageResponse> {
  return fetchUsageAnalytics(repoId, 'reports/claude-versions', params);
}

export interface RepoSettingsResponse {
  effectiveConfig: RepoConfig;
  teamConfig: RepoConfig | null;
  userConfig: RepoConfig | null;
  teamId: number | null;
  canEditTeamConfig: boolean;
}

/** `teamId` lets a team member read a teammate's repo through the team's access (D4.8). */
export async function fetchRepositoryDetail(
  repoId: number,
  teamId?: number,
): Promise<RepositoryDetail> {
  const query = teamId != null ? `?teamId=${teamId}` : '';
  const res = await apiFetch(`/api/v1/repositories/${repoId}${query}`);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<RepositoryDetail>;
}

/** `teamId` (team view) resolves the settings for that team; omit it in personal view. */
export async function getRepoSettings(
  repoId: number,
  teamId?: number,
): Promise<RepoSettingsResponse> {
  const query = teamId != null ? `?teamId=${teamId}` : '';
  const res = await apiFetch(`/api/v1/repositories/${repoId}/settings${query}`);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<RepoSettingsResponse>;
}

/** `teamId` (team view) writes exactly that team's config; omit it in personal view. */
export async function putTeamConfig(
  repoId: number,
  config: RepoConfig | null,
  teamId?: number,
): Promise<RepoSettingsResponse> {
  const query = teamId != null ? `?teamId=${teamId}` : '';
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/settings/team${query}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config }),
    },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<RepoSettingsResponse>;
}

export async function putUserConfig(
  repoId: number,
  config: RepoConfig | null,
): Promise<RepoSettingsResponse> {
  const res = await apiFetch(`/api/v1/repositories/${repoId}/settings/user`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<RepoSettingsResponse>;
}

export async function deleteSession(sessionId: string): Promise<void> {
  const res = await apiFetch(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
}

export async function setSessionFavorite(
  repoId: number,
  sessionId: string,
  favorite: boolean,
  teamId?: number,
): Promise<{ isFavorite: boolean }> {
  const params = new URLSearchParams();
  if (teamId != null) params.set('teamId', String(teamId));
  const qs = params.toString();
  const url = qs
    ? `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/favorite?${qs}`
    : `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/favorite`;
  const res = await apiFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ favorite }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<{ isFavorite: boolean }>;
}

export interface SubagentStats {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /**
   * The 5-minute-TTL share of `cacheWriteTokens` (`session_stats.cache_write_5m_tokens`).
   * Absent from servers before 2026-11-23-session-logs-streaming: price the whole
   * `cacheWriteTokens` as 5m then.
   */
  cacheWrite5mTokens?: number;
  /** The 1-hour-TTL share of `cacheWriteTokens`; absent from older servers (treat as 0). */
  cacheWrite1hTokens?: number;
  /**
   * Billed web-search requests of this child session — priced **per request**, so
   * never divided by a million and never added into a token total.
   */
  webSearchRequests: number;
  /** Fast-mode **subset** of `inputTokens`, not additional tokens. */
  inputTokensFast: number;
  /** Fast-mode **subset** of `outputTokens`, not additional tokens. */
  outputTokensFast: number;
  /**
   * `Edit`/`Write`/`MultiEdit` calls in **this child's own transcript only**, never
   * including its own descendants. A count of calls, not of distinct files. Summing the whole
   * `subagentStats` map plus the root's own figure therefore yields the tree total exactly once,
   * because the map is keyed by every recursive descendant (not just depth-1 children). The same
   * holds for every counter below.
   *
   * Optional: absent when the client is served against a server predating tree-scoped code impact.
   */
  filesEditedWritten?: number;
  /**
   * Lines added by this child's own recorded diffs: the file tools (see
   * {@link SubagentStats.diffLinesCoveredCalls}) and shell commands. Optional for the same reason
   * as {@link SubagentStats.filesEditedWritten}.
   */
  linesAdded?: number;
  /** Lines removed, same source and scope as {@link SubagentStats.linesAdded}. */
  linesRemoved?: number;
  /**
   * Of this child's own `Edit`/`Write`/`MultiEdit` calls, how many carried a
   * `structuredPatch` and so contributed to `linesAdded`/`linesRemoved`. Own transcript only.
   * Optional for the same reason as {@link SubagentStats.filesEditedWritten}.
   */
  diffLinesCoveredCalls?: number;
  /**
   * This child's own `Edit`/`Write`/`MultiEdit` call count, the denominator for
   * {@link SubagentStats.diffLinesCoveredCalls}. Own transcript only. Optional for the same
   * reason as {@link SubagentStats.filesEditedWritten}.
   */
  diffLinesTotalCalls?: number;
  /** Shell calls of this child and the file changes recorded for them; see `ShellChangeCounts`. */
  shellCalls?: number;
  shellChangeCalls?: number;
  shellLinesAdded?: number;
  shellLinesRemoved?: number;
  shellFilesWithoutLines?: number;
  /**
   * OTEL-reported cost (USD) of this sub-agent, set only when the server chose it over the
   * transcript cost (old Claude Code version and OTEL reports more — FR-6). `null` otherwise;
   * absent from older servers. When non-null the UI shows it instead of `computeCost(tokens)`.
   */
  otelCostUsd?: number | null;
}

/**
 * D1 — the root session's **own** `session_stats` productivity counters (never its
 * descendants'). The tree total is this plus the sum of every `subagentStats` entry, matching
 * the server's tree rollup.
 */
export interface SessionRootStats extends ShellChangeCounts {
  filesEditedWritten: number;
  linesAdded: number;
  linesRemoved: number;
  diffLinesCoveredCalls: number;
  diffLinesTotalCalls: number;
}

/**
 * DD-1 (`docs/tasks/todo/2026-10-16-sysctx-skill-source/impl-plan.md`): the hook's self-reported
 * skill/agent/MCP/system-context inventory, read back verbatim from `harness_snapshots.body`
 * (minus its `type` discriminant). Mirrors the server's `HarnessSnapshotBody`
 * (`server/src/logs/harness-snapshot.ts`) and the hook's JSDoc `@typedef HarnessSnapshot`
 * (`harness-snapshot.js`). Kept in sync by convention — the three packages are isolated (see
 * `client.md`), so nothing imports across them.
 */
export interface HarnessSnapshotPlugin {
  id: string;
  name: string;
  marketplace: string;
  version: string;
  gitCommitSha?: string;
}

/** Hook 2.28.0+ (DD-17): a harness file's git status relative to the repository root. */
export type HarnessGitStatus =
  | 'tracked'
  | 'untracked'
  | 'ignored'
  | 'outside-repo';

export interface HarnessSnapshotSkill {
  /** Plugin entries are `<pluginName>:<name>` (DD-1). */
  name: string;
  kind: 'skill' | 'workflow' | 'command';
  /** `'org-synced'` (hook 2.28.0+): synced into `~/.claude/skills/<org>/`; bare `name`. */
  source: 'project' | 'user' | 'plugin' | 'org-synced';
  description: string;
  argumentHint?: string;
  /** File text after frontmatter; a workflow's `body` is the whole `.js` text. */
  body: string;
  /** DD-3 path, shaped per the entry's `source`. */
  path: string;
  bytes: number;
  contentHash: string;
  plugin?: HarnessSnapshotPlugin;
  /** Hook 2.28.0+ (DD-17); absent on older hooks. */
  gitStatus?: HarnessGitStatus;
}

export interface HarnessSnapshotAgent {
  name: string;
  description: string;
  body: string;
  path: string;
  bytes: number;
  contentHash: string;
  source: 'project';
  /** Hook 2.28.0+ (DD-17); absent on older hooks. */
  gitStatus?: HarnessGitStatus;
}

export interface HarnessSnapshotMcpTool {
  name: string;
  schemaSizeTokens: number;
}

export interface HarnessSnapshotMcpServer {
  name: string;
  command: string;
  args: string;
  url?: string;
  configSource?: 'project' | 'user';
  /** `undefined` — the probe never ran for this snapshot (a ref-only resend). */
  connected?: boolean;
  tools?: HarnessSnapshotMcpTool[];
}

export interface HarnessSnapshotFile {
  path: string;
  bytes: number;
  contentHash: string;
  /** Rule file contents only (DD-13's `claudeMd`); other files carry no `content`. */
  content?: string;
  /** Hook 2.28.0+ (DD-17); absent on older hooks. */
  gitStatus?: HarnessGitStatus;
}

export interface HarnessSnapshot {
  snapshotId: string;
  schemaVersion: number;
  /** Capability flag — explicitly NOT part of the DD-2 id. */
  perToolDetailSupported: boolean;
  skills: HarnessSnapshotSkill[];
  agents: HarnessSnapshotAgent[];
  mcpServers: HarnessSnapshotMcpServer[];
  systemContext: { totalBytes: number; files: HarnessSnapshotFile[] } | null;
}

export interface SessionLogsData {
  main: Record<string, unknown>[];
  subagents: {
    sessionId: string;
    /**
     * The true immediate parent session/agent's `session_id` (e.g. "agent-abc123" or the root
     * session id), or null for a depth-1 agent whose parent row predates parent linkage. This is
     * DB-authoritative (from `sessions.parent_session_id`) — a sub-agent spawned in the
     * background by another sub-agent may never write a completion event with its own agentId
     * back into its parent's own transcript once the parent session ends, so transcript content
     * (agent_progress / tool_use+toolUseResult) cannot reliably reconstruct nesting beyond depth
     * 1. Use this field, not transcript heuristics, to build the real descendant tree.
     */
    parentSessionId: string | null;
    /** `description` from the agent's `.meta.json` (via the hook); absent for an old server. */
    agentDescription?: string | null;
    /** `workflowPhase` from the agent's `.meta.json` (via the hook); absent for an old server. */
    workflowPhase?: string | null;
    logs: Record<string, unknown>[];
  }[];
  /** Token totals from session_stats for each child session, keyed by sessionId (e.g. "agent-abc123"). */
  subagentStats?: Record<string, SubagentStats>;
  /**
   * D1 — the root session's own diff/productivity counters; `null` when the root has no
   * qualifying `session_stats` row (rendered as "no diff data").
   */
  rootStats: SessionRootStats | null;
  /** Workflow runs extracted from the claude log on the server. */
  workflows?: WorkflowRun[];
  /**
   * The latest submitted Turn-End Cost Advisor result for this session, read
   * straight off `getSessionLogs()` (no separate session-detail cost/advisor
   * endpoint). `null` when the session has never had a successful evaluation (feature off,
   * below the cost threshold, still pending, or every attempt so far failed) — the Advisor tab
   * itself is hidden in that case rather than rendered empty.
   */
  turnEndAdvisor?: {
    generatedAt: string;
    summaryGeneral: string;
    costFactors: string[];
    harnessAdvice: string[];
    model: string | null;
    costUsd: number | null;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  } | null;
  /**
   * Everything the session detail attribution row needs to derive
   * its state (feature off -> failed -> unevaluated -> stale -> evaluated, in that priority
   * order) without an extra fetch. `values` is already orphan-stripped server-side.
   * `evaluatedWatermark` is the watermark `values` was last written at (`null`
   * if never evaluated); `currentWatermark` is the latest prompt watermark the server has
   * observed for this session (`null` if the combined config GET has never run for it yet) —
   * `currentWatermark > evaluatedWatermark` is the client-side "stale" signal.
   */
  sessionAttribution?: {
    enabled: boolean;
    attributes: SessionAttributionAttributeDef[];
    values: SessionAttributionValues | null;
    evaluatedWatermark: number | null;
    currentWatermark: number | null;
    lastRun: SessionAttributionLastRun | null;
  };
  /**
   * DD-12: the root session's bound harness snapshot, loaded server-side from
   * `harness_snapshots.body`. `null` when the session has no bound snapshot (old hook, or never
   * uploaded) or the owning user's row is gone — there is no fallback or backfill (DD-17).
   */
  harnessSnapshot?: HarnessSnapshot | null;
  /**
   * The root session's tags (2026-11-24 otel-session-tags); a sub-agent gets its root's tags.
   * Absent from an older server.
   */
  tags?: SessionTag[];
  /** FR-10 junk-tag verdict of the root session. Absent from an older server. */
  tagNoise?: SessionTagNoise;
}

/** One JSONL line of a stored log body. */
export type SessionLogLine = Record<string, unknown>;

/** The stored log kind of one part: the root's two logs, or one sub-agent's log. */
export type SessionLogPartType = 'claude' | 'artisyn' | 'claude-subagent';

/**
 * One stored log blob of a session tree (one `logs` row with a body). Mirrors the server's
 * `SessionLogPart` (`server/src/logs/dto/session-log-parts.dto.ts`), kept in sync by convention.
 */
export interface SessionLogPart {
  /** Root session id, or `agent-<id>` for a sub-agent. */
  sessionId: string;
  logType: SessionLogPartType;
  /** The body revision — compared for equality only; changes whenever the body changes. */
  rev: string;
  parentSessionId: string | null;
  agentDescription: string | null;
  workflowPhase: string | null;
  workflowRunId: string | null;
  /**
   * The blocks of the log in order. Absent from an older server and for a log that the server has
   * not split yet: it is then read whole.
   */
  blocks?: SessionLogBlock[];
}

/** One block of a stored log, read with {@link fetchSessionLogBlock}. */
export interface SessionLogBlock {
  /** Changes with the content of the block; also the `ETag` of its answer. */
  rev: string;
  lines: number;
  /** Size as JSON text, uncompressed. */
  bytes: number;
}

/** The lines of one block and the revision they belong to (null: the answer named none). */
export interface SessionLogBlockBody {
  rev: string | null;
  lines: SessionLogLine[];
}

/**
 * Response of `GET …/sessions/:sessionId/logs/parts`: everything `/logs` returns except the log
 * bodies, which load one part at a time with {@link fetchSessionLogPart}.
 */
export interface SessionLogPartsManifest {
  /** Root claude, root artisyn, then sub-agents by session id; parts without a body omitted. */
  parts: SessionLogPart[];
  subagentStats: Record<string, SubagentStats>;
  rootStats: SessionRootStats | null;
  workflows: WorkflowRun[];
  turnEndAdvisor: NonNullable<SessionLogsData['turnEndAdvisor']> | null;
  sessionAttribution: NonNullable<SessionLogsData['sessionAttribution']>;
  harnessSnapshot: HarnessSnapshot | null;
  /** The root session's tags (otel-session-tags); absent from an older server. */
  tags?: SessionTag[];
  /** FR-10 junk-tag verdict of the root session; absent from an older server. */
  tagNoise?: SessionTagNoise;
  /** The server has a backlog older than 30 s, so derived figures may lag behind the upload. */
  derivedLagging: boolean;
  /** The root session's OTEL liveness (the Session Map's LIVE / Replay); absent from an older server. */
  liveness?: SessionLiveness;
  /** Server clock (ISO) when the manifest was built; absent from an older server. */
  serverTime?: string;
}

function sessionLogsBase(repoId: number, sessionId: string): string {
  return `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/logs`;
}

function sessionLogPartPath(
  repoId: number,
  sessionId: string,
  part: Pick<SessionLogPart, 'sessionId' | 'logType'>,
): string {
  return `${sessionLogsBase(repoId, sessionId)}/parts/${encodeURIComponent(
    part.sessionId,
  )}/${encodeURIComponent(part.logType)}`;
}

/** The parts manifest of one session tree (no log bodies). */
export async function fetchSessionLogParts(
  repoId: number,
  sessionId: string,
  teamId?: number,
): Promise<SessionLogPartsManifest> {
  const q = new URLSearchParams();
  if (teamId != null) q.set('teamId', String(teamId));
  const qs = q.toString();
  const base = `${sessionLogsBase(repoId, sessionId)}/parts`;
  const res = await apiFetch(qs ? `${base}?${qs}` : base);
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SessionLogPartsManifest>;
}

/**
 * One part's log lines. `rev` goes into the URL as a cache-buster; the server also answers
 * `If-None-Match` with 304, which the browser cache turns back into the stored body.
 */
export async function fetchSessionLogPart(
  repoId: number,
  sessionId: string,
  part: Pick<SessionLogPart, 'sessionId' | 'logType' | 'rev'>,
  teamId?: number,
): Promise<SessionLogLine[]> {
  const q = new URLSearchParams();
  if (teamId != null) q.set('teamId', String(teamId));
  q.set('rev', part.rev);
  const res = await apiFetch(
    `${sessionLogPartPath(repoId, sessionId, part)}?${q.toString()}`,
  );
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SessionLogLine[]>;
}

/**
 * One block of a log (0-based). The caller compares `rev` with the one in the manifest: they
 * differ when the log was uploaded again in between.
 */
export async function fetchSessionLogBlock(
  repoId: number,
  sessionId: string,
  part: Pick<SessionLogPart, 'sessionId' | 'logType'>,
  blockNo: number,
  teamId?: number,
  signal?: AbortSignal,
): Promise<SessionLogBlockBody> {
  const q = new URLSearchParams();
  if (teamId != null) q.set('teamId', String(teamId));
  q.set('block', String(blockNo));
  const res = await apiFetch(
    `${sessionLogPartPath(repoId, sessionId, part)}?${q.toString()}`,
    { signal },
  );
  if (!res.ok) throw await readApiError(res);
  // A proxy may turn the tag into a weak one: W/"<rev>".
  const rev = /^(?:W\/)?"(.*)"$/.exec(res.headers.get('ETag') ?? '')?.[1];
  return { rev: rev ?? null, lines: (await res.json()) as SessionLogLine[] };
}

/** OTEL liveness of the root session, as the parts manifest reports it (the Session Map's LIVE / Replay). */
export interface SessionLiveness {
  hasOtel: boolean;
  live: boolean;
  lastActivityAt: string | null;
}

export interface ExportScopeFilters {
  teamId?: number;
  /** ISO 8601 date-time, inclusive lower bound on session start time. */
  from: string;
  /** ISO 8601 date-time, inclusive upper bound on session start time. */
  to: string;
  userId?: number;
}

export interface ExportScopeSession {
  sessionId: string;
  firstPrompt: string | null;
  startTime: string;
  endTime: string;
  userId: number;
  userEmail: string;
}

/**
 * Lists sessions in scope for the "Session Statistics Export" feature. Privileged —
 * only the repo's owner (personal view) or the team owner (team view) may call
 * this; the result bypasses the per-team access-mode restriction that the ordinary session-list
 * endpoint enforces, though it still excludes members who have not acknowledged the disclosure.
 */
export async function fetchSessionsExportScope(
  repoId: number,
  filters: ExportScopeFilters,
): Promise<ExportScopeSession[]> {
  const params = new URLSearchParams();
  if (filters.teamId != null) params.set('teamId', String(filters.teamId));
  params.set('from', filters.from);
  params.set('to', filters.to);
  if (filters.userId != null) params.set('userId', String(filters.userId));
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/sessions/export-scope?${params.toString()}`,
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<ExportScopeSession[]>;
}

export interface RecomputeAllSessionsResult {
  recomputed: number;
}

/**
 * Recomputes `session_file_stats` (scoped) and `session_stats` (unscoped) for every
 * session in this repo. Privileged — same authorization shape as
 * {@link fetchSessionsExportScope}: the repo's owner (personal view) or the team
 * owner (team view).
 */
export async function recomputeAllSessions(
  repoId: number,
  teamId?: number,
): Promise<RecomputeAllSessionsResult> {
  const url = teamId
    ? `/api/v1/repositories/${repoId}/recompute-all-sessions?teamId=${teamId}`
    : `/api/v1/repositories/${repoId}/recompute-all-sessions`;
  const res = await apiFetch(url, { method: 'POST' });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<RecomputeAllSessionsResult>;
}

/**
 * The owner removes the repository from their own list: `own-data` — other users still have
 * the URL, only the caller's sessions and data went; `repository` — nobody else had it, so the
 * whole repository went.
 */
export async function removeMyRepository(
  repoId: number,
): Promise<{ removed: 'own-data' | 'repository' }> {
  const res = await apiFetch(`/api/v1/repositories/${repoId}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<{ removed: 'own-data' | 'repository' }>;
}

// Repository Export/Import

export interface ExportImportScopeFilters {
  from?: string;
  to?: string;
  sessionIds?: string[];
}

function buildExportImportScopeQuery(
  teamId: number | undefined,
  scope: ExportImportScope,
  filters: ExportImportScopeFilters,
): string {
  const params = new URLSearchParams();
  if (teamId != null) params.set('teamId', String(teamId));
  params.set('scope', scope);
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.sessionIds && filters.sessionIds.length > 0) {
    params.set('sessionIds', filters.sessionIds.join(','));
  }
  return params.toString();
}

/** `GET :repoId/export-import/scope` — session count + approximate
 * uncompressed size preview for a scope, without creating a job row. */
export async function getExportScopeSummary(
  repoId: number,
  teamId: number | undefined,
  scope: ExportImportScope,
  filters: ExportImportScopeFilters = {},
): Promise<ExportScopeSummary> {
  const qs = buildExportImportScopeQuery(teamId, scope, filters);
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/export-import/scope?${qs}`,
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<ExportScopeSummary>;
}

/** `POST :repoId/export` — starts a background export job; returns
 * immediately (202) with the job id to poll. */
export async function startExport(
  repoId: number,
  params: {
    teamId?: number;
    scope: ExportImportScope;
    from?: string;
    to?: string;
    sessionIds?: string[];
    description?: string;
  },
): Promise<{ jobId: string }> {
  const res = await apiFetch(`/api/v1/repositories/${repoId}/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<{ jobId: string }>;
}

/** `GET :repoId/export/:jobId/status` — polls an in-progress/finished export
 * job (see {@link useExportImportJobPoll}). */
export async function getExportJobStatus(
  repoId: number,
  jobId: string,
  teamId?: number,
): Promise<ExportImportJobStatus> {
  const qs = teamId != null ? `?teamId=${teamId}` : '';
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/export/${jobId}/status${qs}`,
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<ExportImportJobStatus>;
}

/** `GET :repoId/export/:jobId/download` — streams the finished export zip
 * and triggers a browser download (blob-download pattern, mirrors
 * {@link downloadLogsArchive}). Server-side, this also unlinks the zip and
 * removes the job row once the stream completes. */
export async function downloadExportZip(
  repoId: number,
  jobId: string,
  teamId?: number,
): Promise<void> {
  const qs = teamId != null ? `?teamId=${teamId}` : '';
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/export/${jobId}/download${qs}`,
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }

  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const fileName =
    /filename="?([^"]+)"?/.exec(disposition)?.[1] ?? 'export.zip';

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** `POST :repoId/import/upload` — multipart upload of an export zip; returns
 * the staged upload's preview summary (session count/size/meta.json) for
 * confirmation before {@link confirmImport} actually writes anything. Throws
 * `ApiError` with status 422 on a malformed/unsupported zip. */
export async function uploadImportZip(
  repoId: number,
  file: File,
  teamId?: number,
): Promise<ImportUploadSummary> {
  const qs = teamId != null ? `?teamId=${teamId}` : '';
  const formData = new FormData();
  formData.append('file', file);
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/import/upload${qs}`,
    { method: 'POST', body: formData },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<ImportUploadSummary>;
}

/** `POST :repoId/import/:uploadToken/confirm` — confirms a previously staged
 * upload; starts the background import job and returns immediately (202)
 * with the job id to poll. */
export async function confirmImport(
  repoId: number,
  uploadToken: string,
  teamId?: number,
): Promise<{ jobId: string }> {
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/import/${uploadToken}/confirm`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(teamId != null ? { teamId } : {}),
    },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<{ jobId: string }>;
}

/** `GET :repoId/import/:jobId/status` — polls an in-progress/finished import
 * job (see {@link useExportImportJobPoll}). */
export async function getImportJobStatus(
  repoId: number,
  jobId: string,
  teamId?: number,
): Promise<ExportImportJobStatus> {
  const qs = teamId != null ? `?teamId=${teamId}` : '';
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/import/${jobId}/status${qs}`,
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<ExportImportJobStatus>;
}

/** `POST bootstrap-import/upload` — like {@link uploadImportZip}, but with no
 * existing target repoId: the zip's own `meta.sourceRepoUrl` is what
 * ultimately decides the target repo (resolved/created at confirm time).
 * Lets a session archive be imported onto an empty server or into a
 * brand-new personal repo. Throws `ApiError` with status 422 on a
 * malformed/unsupported zip. */
export async function uploadBootstrapImportZip(
  file: File,
): Promise<ImportUploadSummary> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await apiFetch('/api/v1/repositories/bootstrap-import/upload', {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<ImportUploadSummary>;
}

/** `POST bootstrap-import/:uploadToken/confirm` — confirms a previously
 * staged bootstrap upload; resolves/creates the target personal repo from the
 * zip's `meta.sourceRepoUrl`, starts the background import job, and returns
 * immediately (202) with the job id to poll plus the (possibly newly
 * created) target repoId and the (possibly newly created/reused) owning
 * teamId. */
export async function confirmBootstrapImport(
  uploadToken: string,
): Promise<{ jobId: string; repoId: number; teamId: number }> {
  const res = await apiFetch(
    `/api/v1/repositories/bootstrap-import/${uploadToken}/confirm`,
    { method: 'POST' },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<{
    jobId: string;
    repoId: number;
    teamId: number;
  }>;
}

/** `GET bootstrap-import/:jobId/status` — polls an in-progress/finished
 * bootstrap import job (see {@link useExportImportJobPoll}). */
export async function getBootstrapImportJobStatus(
  jobId: string,
): Promise<BootstrapImportJobStatus> {
  const res = await apiFetch(
    `/api/v1/repositories/bootstrap-import/${jobId}/status`,
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<BootstrapImportJobStatus>;
}

// Teams

export async function fetchTeams(): Promise<Team[]> {
  const res = await apiFetch('/api/v1/teams');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<Team[]>;
}

export async function createTeam(name: string): Promise<Team> {
  const res = await apiFetch('/api/v1/teams', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (res.status === 201) return res.json() as Promise<Team>;
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  throw new ApiError(res.status, body.message ?? '');
}

export async function deleteTeam(teamId: number): Promise<void> {
  const res = await apiFetch(`/api/v1/teams/${teamId}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 204) throw new ApiError(res.status);
}

export async function fetchTeamMembers(teamId: number): Promise<TeamMember[]> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/members`);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<TeamMember[]>;
}

/**
 * Partial update of one member's role flags. Every field is optional — the
 * server rejects an empty body with 400 — so a caller toggling `isManager`
 * never has to restate `canInvite`.
 */
export async function updateTeamMember(
  teamId: number,
  userId: number,
  flags: {
    canInvite?: boolean;
    isManager?: boolean;
    isAdlcTrainer?: boolean;
  },
): Promise<void> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/members/${userId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(flags),
  });
  if (!res.ok) throw new ApiError(res.status);
}

/**
 * Switches the team's access mode. Throws `ApiError(409)` carrying the server's
 * message when the team still has members besides the owner and the caller is
 * asking for `transparent` — the privacy promise those members joined under
 * cannot be revoked.
 */
export async function updateTeamAccessMode(
  teamId: number,
  accessMode: TeamAccessMode,
): Promise<Team> {
  const res = await apiFetch(`/api/v1/teams/${teamId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessMode }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<Team>;
}

/**
 * Teams the caller was added to without an Accept step and has never
 * acknowledged the access-mode disclosure for. Drives the login-time
 * disclosure gate.
 */
export async function fetchPendingDisclosures(): Promise<PendingDisclosure[]> {
  const res = await apiFetch('/api/v1/teams/pending-disclosures');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<PendingDisclosure[]>;
}

/**
 * Records that the caller read the disclosure for `teamId`.
 * `acknowledgedAccessMode` is the mode the modal actually described; the server
 * answers 400 when it no longer matches the team's live mode, so a stale modal
 * can never consent to the wrong contract.
 */
export async function acknowledgeTeamDisclosure(
  teamId: number,
  acknowledgedAccessMode: TeamAccessMode,
): Promise<void> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/acknowledge-disclosure`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acknowledgedAccessMode }),
  });
  if (!res.ok) throw await readApiError(res);
}

export async function removeTeamMember(
  teamId: number,
  userId: number,
): Promise<void> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/members/${userId}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 204) throw new ApiError(res.status);
}

export async function leaveTeam(teamId: number): Promise<void> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/leave`, {
    method: 'POST',
  });
  if (!res.ok && res.status !== 204) throw new ApiError(res.status);
}

export async function transferTeamOwnership(
  teamId: number,
  userId: number,
): Promise<void> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/transfer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId }),
  });
  if (!res.ok) throw new ApiError(res.status);
}

export async function fetchTeamRepositories(
  teamId: number,
): Promise<TeamRepository[]> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/repositories`);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<TeamRepository[]>;
}

export async function addTeamRepository(
  teamId: number,
  repoUrl: string,
): Promise<TeamRepository> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/repositories`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repoUrl }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<TeamRepository>;
}

function sessionRulesUrl(teamId: number, linkId: number): string {
  return `/api/v1/teams/${teamId}/repositories/${linkId}/session-rules`;
}

/** Replaces the policy and all rules of a team's repository link. */
export async function saveSessionRules(
  teamId: number,
  linkId: number,
  body: SessionRulesBody,
): Promise<SessionRules> {
  const res = await apiFetch(sessionRulesUrl(teamId, linkId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SessionRules>;
}

/** Counts what unsaved rules would show; saves nothing. */
export async function previewSessionRules(
  teamId: number,
  linkId: number,
  body: SessionRulesBody,
): Promise<SessionRulesPreview> {
  const res = await apiFetch(`${sessionRulesUrl(teamId, linkId)}/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SessionRulesPreview>;
}

export async function fetchSessionRulesTagValues(
  teamId: number,
  linkId: number,
): Promise<SessionRulesTagValues> {
  const res = await apiFetch(`${sessionRulesUrl(teamId, linkId)}/tag-values`);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<SessionRulesTagValues>;
}

/** FR-4: removes the team's link only; no repository, session or log of anyone is deleted. */
export async function unlinkTeamRepository(
  teamId: number,
  repoId: number,
): Promise<void> {
  const res = await apiFetch(
    `/api/v1/teams/${teamId}/repositories/${repoId}/link`,
    {
      method: 'DELETE',
    },
  );
  if (!res.ok && res.status !== 204) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
}

export async function sendInvitation(
  teamId: number,
  email: string,
  force?: boolean,
): Promise<Invitation> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/invitations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, force: force ?? false }),
  });
  if (!res.ok) {
    throw await readApiError(res);
  }
  return res.json() as Promise<Invitation>;
}

export async function cancelInvitation(
  teamId: number,
  invId: number,
): Promise<void> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/invitations/${invId}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 204) throw new ApiError(res.status);
}

/**
 * The team's pending invitations, whoever sent them: the owner and the managers only (any
 * other member gets 404). Same item shape as {@link fetchMyInvitations}.
 */
export async function fetchTeamInvitations(
  teamId: number,
): Promise<Invitation[]> {
  const res = await apiFetch(`/api/v1/teams/${teamId}/invitations`);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<Invitation[]>;
}

export async function fetchMyInvitations(): Promise<Invitation[]> {
  const res = await apiFetch('/api/v1/invitations');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<Invitation[]>;
}

/**
 * `acknowledgedAccessMode` is required by the server on `action: 'accept'` (400
 * when absent) and must still match the team's live mode — the invitee consents
 * to the contract the disclosure modal showed them, not to whatever the team
 * has drifted to since. It is ignored on `action: 'decline'`.
 */
export async function respondToInvitation(
  invId: number,
  action: 'accept' | 'decline',
  acknowledgedAccessMode?: TeamAccessMode,
): Promise<void> {
  const res = await apiFetch(`/api/v1/invitations/${invId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      acknowledgedAccessMode === undefined
        ? { action }
        : { action, acknowledgedAccessMode },
    ),
  });
  // readApiError (not a bare ApiError) so the caller can show the server's
  // reason — "Invitation is no longer pending", "Not your invitation".
  if (!res.ok) throw await readApiError(res);
}

// Admin

export async function fetchAdminRepos(): Promise<AdminRepo[]> {
  const res = await apiFetch('/api/v1/admin/repos');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<AdminRepo[]>;
}

export async function removeAdminRepo(repoId: number): Promise<void> {
  const res = await apiFetch(`/api/v1/admin/repos/${repoId}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 204) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
}

/** Deletes an orphan team link (no `repositories` row for its URL); 404 otherwise. */
export async function removeAdminOrphanTeamRepo(
  teamRepoId: number,
): Promise<void> {
  const res = await apiFetch(`/api/v1/admin/team-repos/${teamRepoId}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 204) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
}

export async function fetchAdminTeams(): Promise<AdminTeam[]> {
  const res = await apiFetch('/api/v1/admin/teams');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<AdminTeam[]>;
}

export async function fetchAdminTeamMembers(
  teamId: number,
): Promise<AdminTeamMember[]> {
  const res = await apiFetch(`/api/v1/admin/teams/${teamId}/members`);
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<AdminTeamMember[]>;
}

/** FR-8 "Set new owner" — the new owner must already be a team member (400 otherwise). */
export async function setAdminTeamOwner(
  teamId: number,
  userId: number,
): Promise<void> {
  const res = await apiFetch(`/api/v1/admin/teams/${teamId}/owner`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
}

export async function fetchAdminUsers(): Promise<AdminUser[]> {
  const res = await apiFetch('/api/v1/admin/users');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<AdminUser[]>;
}

export async function fetchSystemInfo(): Promise<SystemInfo> {
  const res = await apiFetch('/api/v1/admin/system');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<SystemInfo>;
}

/** Admin only — whether a newer official Log Hub release exists (403 for any non-admin). */
export async function fetchLogHubRelease(): Promise<LogHubReleaseState> {
  const res = await apiFetch('/api/v1/admin/log-hub-release');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<LogHubReleaseState>;
}

export function fetchProfilingState(): Promise<ProfilingState> {
  return getJson('/api/v1/admin/profiling');
}

export function fetchM2mAdminState(): Promise<M2mAdminState> {
  return getJson('/api/v1/admin/m2m');
}

export async function setM2mEnabled(enabled: boolean): Promise<M2mAdminState> {
  const res = await apiFetch('/api/v1/admin/m2m/enabled', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<M2mAdminState>;
}

/** One page of the M2M log; `before` is the `nextBefore` of the page above it. */
export function fetchM2mLog(before?: number): Promise<M2mLogPage> {
  const query = before === undefined ? '' : `?before=${before}`;
  return getJson(`/api/v1/admin/m2m/log${query}`);
}

export function fetchPatSettings(): Promise<PatAdminSettings> {
  return getJson('/api/v1/admin/pat/settings');
}

export async function updatePatSettings(
  settings: Pick<PatAdminSettings, 'enabled' | 'maxLifetimeDays'>,
): Promise<PatAdminSettings> {
  const res = await apiFetch('/api/v1/admin/pat/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<PatAdminSettings>;
}

/** One page of all users' tokens; `cursor` is the `nextCursor` of the page before it. */
export function fetchAdminPatTokens(params: {
  userId?: number;
  status?: PatStatus;
  limit?: number;
  cursor?: string;
}): Promise<AdminPatPage> {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) query.set(name, String(value));
  }
  return getJson(`/api/v1/admin/pat/tokens?${query}`);
}

export async function adminRevokePatToken(id: number): Promise<void> {
  const res = await apiFetch(`/api/v1/admin/pat/tokens/${id}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await readApiError(res);
}

export async function setUserPatAllowed(
  userId: number,
  allowed: boolean,
): Promise<void> {
  const res = await apiFetch(`/api/v1/admin/users/${userId}/pat-allowed`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ allowed }),
  });
  if (!res.ok) throw await readApiError(res);
}

export function fetchPatUsage(params: {
  from: Date;
  to: Date;
  userId?: number;
  tokenId?: number;
}): Promise<PatUsageReport> {
  const query = new URLSearchParams({
    from: params.from.toISOString(),
    to: params.to.toISOString(),
  });
  if (params.userId !== undefined) query.set('userId', String(params.userId));
  if (params.tokenId !== undefined)
    query.set('tokenId', String(params.tokenId));
  return getJson(`/api/v1/admin/pat/usage?${query}`);
}

export async function fetchDataRetention(): Promise<DataRetentionStats> {
  const res = await apiFetch('/api/v1/admin/retention');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<DataRetentionStats>;
}

export async function fetchErrorLogs(): Promise<{
  entries: ErrorLogEntry[];
}> {
  const res = await apiFetch('/api/v1/admin/error-logs');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<{ entries: ErrorLogEntry[] }>;
}

export async function downloadLogsArchive(): Promise<void> {
  const res = await apiFetch('/api/v1/admin/logs-archive');
  if (!res.ok) throw new ApiError(res.status);

  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const fileName = /filename="?([^"]+)"?/.exec(disposition)?.[1] ?? 'logs.zip';

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function fetchAdminUploadQueue(): Promise<UploadQueueEntry[]> {
  const res = await apiFetch('/api/v1/admin/upload-queue');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<UploadQueueEntry[]>;
}

export async function fetchAdminUploadQueueStats(): Promise<UploadQueueStats> {
  const res = await apiFetch('/api/v1/admin/upload-queue/stats');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<UploadQueueStats>;
}

export async function downloadUploadQueueFile(
  id: number,
  fallbackFileName: string,
): Promise<void> {
  const res = await apiFetch(`/api/v1/admin/upload-queue/${id}/file`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }

  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const fileName =
    /filename="?([^"]+)"?/.exec(disposition)?.[1] ?? fallbackFileName;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function clearBrokenUploadQueueEntries(): Promise<{
  deletedCount: number;
}> {
  const res = await apiFetch('/api/v1/admin/upload-queue/failed', {
    method: 'DELETE',
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<{ deletedCount: number }>;
}

export async function reprocessFailedUploadQueueEntries(): Promise<{
  updatedCount: number;
}> {
  const res = await apiFetch('/api/v1/admin/upload-queue/reprocess-failed', {
    method: 'POST',
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<{ updatedCount: number }>;
}

export async function updateAdminUserRole(
  userId: number,
  role: 'admin' | 'user',
): Promise<AdminUser> {
  const res = await apiFetch(`/api/v1/admin/users/${userId}/role`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<AdminUser>;
}

/**
 * Throws an `ApiError` carrying the server's `message` for a non-2xx admin model-pricing
 * response — the same error shape `updateAdminUserRole` produces.
 */
async function throwAdminModelPricingError(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  throw new ApiError(res.status, body.message ?? '');
}

/** Admin model-pricing table: every known model with its resolved source and both fetch statuses. */
export async function fetchAdminModelPricing(): Promise<AdminModelPricingResponse> {
  const res = await apiFetch('/api/v1/admin/model-pricing');
  if (!res.ok) return throwAdminModelPricingError(res);
  return res.json() as Promise<AdminModelPricingResponse>;
}

/** Sets a manual price for an unpriced or manually priced model (409 for any other state). */
export async function setAdminModelPrice(
  input: ModelPriceInput,
): Promise<AdminModelPricingRow> {
  const res = await apiFetch('/api/v1/admin/model-pricing/price', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) return throwAdminModelPricingError(res);
  return res.json() as Promise<AdminModelPricingRow>;
}

/** Sets or edits the override on a fetched/imported model (409 for manual or unpriced models). */
export async function setAdminModelOverride(
  input: ModelPriceInput,
): Promise<AdminModelPricingRow> {
  const res = await apiFetch('/api/v1/admin/model-pricing/override', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) return throwAdminModelPricingError(res);
  return res.json() as Promise<AdminModelPricingRow>;
}

/**
 * Clears an active override, restoring the fetched/imported base price. The model id goes
 * in the body because ids can contain `/`.
 */
export async function clearAdminModelOverride(
  modelId: string,
): Promise<AdminModelPricingRow> {
  const res = await apiFetch('/api/v1/admin/model-pricing/override/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ modelId }),
  });
  if (!res.ok) return throwAdminModelPricingError(res);
  return res.json() as Promise<AdminModelPricingRow>;
}

/** Runs the Anthropic pricing fetch now, outside its daily schedule. */
export async function fetchAnthropicPricingNow(): Promise<AnthropicFetchNowResult> {
  const res = await apiFetch('/api/v1/admin/model-pricing/fetch-anthropic', {
    method: 'POST',
  });
  if (!res.ok) return throwAdminModelPricingError(res);
  return res.json() as Promise<AnthropicFetchNowResult>;
}

/** Imports non-Anthropic prices from OpenRouter (502 with a message when the fetch fails). */
export async function importOpenRouterPricing(): Promise<OpenRouterImportResult> {
  const res = await apiFetch('/api/v1/admin/model-pricing/import-openrouter', {
    method: 'POST',
  });
  if (!res.ok) return throwAdminModelPricingError(res);
  return res.json() as Promise<OpenRouterImportResult>;
}

export async function renameAdminUserEmail(
  userId: number,
  email: string,
): Promise<AdminUser> {
  const res = await apiFetch(`/api/v1/admin/users/${userId}/email`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<AdminUser>;
}

/**
 * FR-13: signs the user out everywhere, stops their API keys and refuses sign-in; data is kept.
 * 409 for the caller's own account or the last active admin.
 */
export async function disableAdminUser(userId: number): Promise<void> {
  const res = await apiFetch(`/api/v1/admin/users/${userId}/disable`, {
    method: 'POST',
  });
  if (!res.ok && res.status !== 204) throw await readApiError(res);
}

export async function enableAdminUser(userId: number): Promise<void> {
  const res = await apiFetch(`/api/v1/admin/users/${userId}/enable`, {
    method: 'POST',
  });
  if (!res.ok && res.status !== 204) throw await readApiError(res);
}

/** FR-11 recovery: the user's next Cognito sign-in binds the account again. */
export async function clearAdminUserIdentityBinding(
  userId: number,
): Promise<void> {
  const res = await apiFetch(
    `/api/v1/admin/users/${userId}/clear-identity-binding`,
    { method: 'POST' },
  );
  if (!res.ok && res.status !== 204) throw await readApiError(res);
}

/**
 * Admin-side hard delete of another user. `confirmEmail` must match
 * the target's email — the server compares it case-insensitively and rejects a
 * mismatch with 400. Answers 204 with no body on success.
 */
export async function adminDeleteUser(
  userId: number,
  confirmEmail: string,
): Promise<void> {
  const res = await apiFetch(`/api/v1/admin/users/${userId}/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmEmail }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
}

export async function adminGenerateResetLink(
  userId: number,
): Promise<{ resetUrl: string }> {
  const res = await apiFetch(`/api/v1/users/${userId}/reset-password-link`, {
    method: 'POST',
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(res.status, body.message ?? '');
  }
  return res.json() as Promise<{ resetUrl: string }>;
}

export async function fetchAdminAuthConfig(): Promise<AdminAuthConfig> {
  const res = await apiFetch('/api/v1/admin/auth');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<AdminAuthConfig>;
}

export async function fetchPendingRegistrations(): Promise<
  PendingRegistration[]
> {
  const res = await apiFetch('/api/v1/admin/auth/pending-registrations');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<PendingRegistration[]>;
}

export async function resendPendingRegistration(
  id: number,
): Promise<{ email_delivery: 'sent' | 'failed' }> {
  const res = await apiFetch(
    `/api/v1/admin/auth/pending-registrations/${id}/resend`,
    { method: 'POST' },
  );
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<{ email_delivery: 'sent' | 'failed' }>;
}

/** Strict-managed only: create a password-less account and email it a set-password link. */
export async function createAdminUser(
  req: CreateAdminUserRequest,
): Promise<CreateAdminUserResponse> {
  const res = await apiFetch('/api/v1/admin/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<CreateAdminUserResponse>;
}

/** Strict-managed only: email a fresh set-password link to a password-less account. */
export async function sendPasswordLink(
  userId: number,
): Promise<{ email_delivery: 'sent' | 'failed' }> {
  const res = await apiFetch(`/api/v1/admin/users/${userId}/password-link`, {
    method: 'POST',
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<{ email_delivery: 'sent' | 'failed' }>;
}

export async function revokePendingRegistration(id: number): Promise<void> {
  const res = await apiFetch(`/api/v1/admin/auth/pending-registrations/${id}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 204) throw await readApiError(res);
}

// User settings — generic per-user key/value store, always scoped to the
// current session user. The server never interprets a name or a value.

export async function fetchUserSettings(): Promise<UserSetting[]> {
  const res = await apiFetch('/api/v1/user-settings');
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<UserSetting[]>;
}

export async function saveUserSetting(
  name: string,
  value: string,
): Promise<UserSetting> {
  const res = await apiFetch(
    `/api/v1/user-settings/${encodeURIComponent(name)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value }),
    },
  );
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<UserSetting>;
}

export async function fetchRetentionDays(): Promise<number> {
  const res = await apiFetch('/api/v1/sessions/retention-days');
  if (!res.ok) throw new ApiError(res.status);
  const body = (await res.json()) as { retentionDays: number };
  return body.retentionDays;
}

// --- Budgets, spend and budget notices (2026-11-05 budgets-threshold-alerts) -----------

/**
 * The scope of a budget / spend route: a personal repository (`{repoId}`), a team repository
 * (`{repoId, teamId}`) or a whole team (`{teamId}`).
 */
export type BudgetScopeRef =
  | { repoId: number; teamId?: number }
  | { teamId: number };

/** `R/<path>` (with `?teamId=` for a team repository) or `T/<path>`, plus the query string. */
function budgetScopeUrl(
  scope: BudgetScopeRef,
  path: string,
  q: URLSearchParams = new URLSearchParams(),
): string {
  let base: string;
  if ('repoId' in scope) {
    base = `/api/v1/repositories/${scope.repoId}/${path}`;
    if (scope.teamId != null) q.set('teamId', String(scope.teamId));
  } else {
    base = `/api/v1/teams/${scope.teamId}/${path}`;
  }
  const qs = q.toString();
  return qs ? `${base}?${qs}` : base;
}

/** The scope's budgets and whether the caller may change them; 403 for a plain member (DD-9). */
export async function fetchBudgets(
  scope: BudgetScopeRef,
): Promise<BudgetsListResponse> {
  const res = await apiFetch(budgetScopeUrl(scope, 'budgets'));
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<BudgetsListResponse>;
}

/** 400 on invalid input, 409 when the scope already has a budget of that period. */
export async function createBudget(
  scope: BudgetScopeRef,
  input: BudgetInput,
): Promise<BudgetDto> {
  const res = await apiFetch(budgetScopeUrl(scope, 'budgets'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<BudgetDto>;
}

export async function updateBudget(
  scope: BudgetScopeRef,
  budgetId: number,
  input: BudgetInput,
): Promise<BudgetDto> {
  const res = await apiFetch(budgetScopeUrl(scope, `budgets/${budgetId}`), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<BudgetDto>;
}

export async function deleteBudget(
  scope: BudgetScopeRef,
  budgetId: number,
): Promise<void> {
  const res = await apiFetch(budgetScopeUrl(scope, `budgets/${budgetId}`), {
    method: 'DELETE',
  });
  if (!res.ok) throw await readApiError(res);
}

export interface BudgetEventsQueryParams {
  budgetId?: number;
  event?: string;
  /** Event id: only older events (the previous page's `nextBefore`). */
  before?: number;
  /** 1–100, default 50. */
  limit?: number;
}

/** The scope's budget event log, newest first. */
export async function fetchBudgetEvents(
  scope: BudgetScopeRef,
  params: BudgetEventsQueryParams = {},
): Promise<BudgetEventsPage> {
  const q = new URLSearchParams();
  if (params.budgetId != null) q.set('budgetId', String(params.budgetId));
  if (params.event) q.set('event', params.event);
  if (params.before != null) q.set('before', String(params.before));
  if (params.limit != null) q.set('limit', String(params.limit));
  const res = await apiFetch(budgetScopeUrl(scope, 'budgets/events', q));
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<BudgetEventsPage>;
}

export interface SpendQueryParams {
  period: BudgetPeriod;
  /** ≤ 0: 0 is the current period, −1 the previous one. */
  offset: number;
  /** The viewer's IANA time zone, used when the scope has no budget of that period. */
  tz: string;
  /**
   * The tag key of the `tag` slice (otel-session-tags): `spend` adds that slice, and
   * `spend/sessions` needs it for `slice=tag`. Absent = no tag slice.
   */
  tagKey?: string;
  /**
   * `spend` only: split each Model-slice row by effort level (`split=effort`, 2026-12-11
   * effort-level-per-call). Absent / false = today's rows.
   */
  splitEffort?: boolean;
}

function spendQuery(params: SpendQueryParams): URLSearchParams {
  const q = new URLSearchParams();
  q.set('period', params.period);
  q.set('offset', String(params.offset));
  q.set('tz', params.tz);
  if (params.tagKey !== undefined) q.set('tagKey', params.tagKey);
  return q;
}

/** URL value of a "not reported" effort level in `effort=` params. */
export const EFFORT_NONE_PARAM = 'none';

/** The Spend tab view of one period (the DD-9 restricted view for a plain team member). */
export async function fetchSpend(
  scope: BudgetScopeRef,
  params: SpendQueryParams,
  signal?: AbortSignal,
): Promise<SpendView> {
  const q = spendQuery(params);
  if (params.splitEffort) q.set('split', 'effort');
  const res = await apiFetch(budgetScopeUrl(scope, 'spend', q), { signal });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SpendView>;
}

export interface SpendSessionsQueryParams extends SpendQueryParams {
  slice: SpendSessionsSlice;
  /** A slice row key, a `YYYY-MM-DD` / `HH` day key, or `all` for the costly list. */
  key: string;
  /**
   * With `slice=model`: only trees with a part at this level; null = not reported
   * (2026-12-11 effort-level-per-call). Undefined = every level.
   */
  effort?: string | null;
}

/** The root sessions behind a slice row, an anomaly day or the costly list (DD-20). */
export async function fetchSpendSessions(
  scope: BudgetScopeRef,
  params: SpendSessionsQueryParams,
  signal?: AbortSignal,
): Promise<SpendSessionsResult> {
  const q = spendQuery(params);
  q.set('slice', params.slice);
  q.set('key', params.key);
  if (params.effort !== undefined) {
    q.set('effort', params.effort ?? EFFORT_NONE_PARAM);
  }
  const res = await apiFetch(budgetScopeUrl(scope, 'spend/sessions', q), {
    signal,
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SpendSessionsResult>;
}

export interface BudgetBurnQueryParams {
  teamId?: number;
  /** Default: the month budget, else week, else day. */
  budgetId?: number;
  branches?: string[];
  users?: string[];
  tz: string;
}

/** Analytics › Budget burn of a repository (repository-only route). */
export async function fetchBudgetBurn(
  repoId: number,
  params: BudgetBurnQueryParams,
  signal?: AbortSignal,
): Promise<BudgetBurnView> {
  const q = new URLSearchParams();
  if (params.budgetId != null) q.set('budgetId', String(params.budgetId));
  // Same per-value encoding as `usageAnalyticsQuery` (the server's `parseCsvParam`).
  if (params.branches && params.branches.length > 0) {
    q.set(
      'branches',
      params.branches.map((b) => encodeURIComponent(b)).join(','),
    );
  }
  if (params.users && params.users.length > 0) {
    q.set('users', params.users.map((u) => encodeURIComponent(u)).join(','));
  }
  q.set('tz', params.tz);
  const res = await apiFetch(
    budgetScopeUrl(
      { repoId, teamId: params.teamId },
      'analytics/budget-burn',
      q,
    ),
    { signal },
  );
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<BudgetBurnView>;
}

export interface BudgetReportQueryParams {
  teamId?: number;
  /** ISO 8601. */
  startDate: string;
  /** ISO 8601. */
  endDate: string;
  tz: string;
  /** Split the Model top slice by effort level (`split=effort`, 2026-12-11). */
  splitEffort?: boolean;
}

/** Reports › Budget of a repository (repository-only route). */
export async function fetchBudgetReport(
  repoId: number,
  params: BudgetReportQueryParams,
): Promise<BudgetReport> {
  const q = new URLSearchParams();
  q.set('startDate', params.startDate);
  q.set('endDate', params.endDate);
  q.set('tz', params.tz);
  if (params.splitEffort) q.set('split', 'effort');
  const res = await apiFetch(
    budgetScopeUrl({ repoId, teamId: params.teamId }, 'reports/budget', q),
  );
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<BudgetReport>;
}

/** The caller's budget notices, newest first, plus the unread count (bell tray, banner). */
export async function fetchBudgetNotices(
  params: { before?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<BudgetNoticesPage> {
  const q = new URLSearchParams();
  if (params.before != null) q.set('before', String(params.before));
  if (params.limit != null) q.set('limit', String(params.limit));
  const qs = q.toString();
  const res = await apiFetch(
    qs ? `/api/v1/budget-notices?${qs}` : '/api/v1/budget-notices',
    { signal },
  );
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<BudgetNoticesPage>;
}

/** Marks the caller's own notices read (POST only, never a GET side effect). */
export async function markBudgetNoticesRead(
  body: { ids: number[] } | { all: true },
): Promise<{ unreadCount: number }> {
  const res = await apiFetch('/api/v1/budget-notices/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<{ unreadCount: number }>;
}

// ---------------------------------------------------------------------------
// Secret audit (KB `secret-audit.md` › API)
// ---------------------------------------------------------------------------

function repoSecretsUrl(repoId: number, path: string, teamId?: number) {
  const qs = teamQuery(teamId).toString();
  const base = `/api/v1/repositories/${repoId}/${path}`;
  return qs ? `${base}?${qs}` : base;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await apiFetch(url);
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<T>;
}

/** The repository audit report: the caller's own findings, grouped per secret. */
export function fetchSecretReport(
  repoId: number,
  teamId?: number,
): Promise<SecretReportResponse> {
  return getJson(repoSecretsUrl(repoId, 'secrets/report', teamId));
}

/** Key-looking files seen staged / changed in git in the caller's sessions. */
export function fetchSecretKeyFiles(
  repoId: number,
  teamId?: number,
): Promise<SecretKeyFilesResponse> {
  return getJson(repoSecretsUrl(repoId, 'secrets/key-files', teamId));
}

/** The caller's OK marks that cover findings of this repository. */
export function fetchSecretOkMarks(
  repoId: number,
  teamId?: number,
): Promise<SecretOkMarkRow[]> {
  return getJson(repoSecretsUrl(repoId, 'secrets/ok-marks', teamId));
}

export async function addSecretOkMark(
  repoId: number,
  body: SecretOkMarkInput,
  teamId?: number,
): Promise<{ id: number }> {
  const res = await apiFetch(
    repoSecretsUrl(repoId, 'secrets/ok-marks', teamId),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<{ id: number }>;
}

/** Undo of an OK mark. */
export async function deleteSecretOkMark(
  repoId: number,
  markId: number,
  teamId?: number,
): Promise<void> {
  const res = await apiFetch(
    repoSecretsUrl(repoId, `secrets/ok-marks/${markId}`, teamId),
    { method: 'DELETE' },
  );
  if (!res.ok) throw await readApiError(res);
}

/** The repository's secret-file list: custom, or the default from deny rules. */
export function fetchSecretFiles(
  repoId: number,
  teamId?: number,
): Promise<SecretFilesResponse> {
  return getJson(repoSecretsUrl(repoId, 'secret-files', teamId));
}

/** Saves an explicit secret-file list (the repo owner only, like the repo Settings PUT). */
export async function saveSecretFiles(
  repoId: number,
  patterns: string[],
): Promise<SecretFilesResponse> {
  const res = await apiFetch(repoSecretsUrl(repoId, 'secret-files'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ patterns }),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SecretFilesResponse>;
}

/** The repo owner's manual visibility: true / false, or null for the automatic check. */
export async function saveSecretVisibility(
  repoId: number,
  isPublic: boolean | null,
): Promise<SecretFilesResponse> {
  const res = await apiFetch(repoSecretsUrl(repoId, 'secret-visibility'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ isPublic }),
  });
  if (!res.ok) throw await readApiError(res);
  return res.json() as Promise<SecretFilesResponse>;
}

/** Drops the explicit list: back to the default from deny rules. */
export async function resetSecretFiles(repoId: number): Promise<void> {
  const res = await apiFetch(repoSecretsUrl(repoId, 'secret-files'), {
    method: 'DELETE',
  });
  if (!res.ok) throw await readApiError(res);
}

/** Admin only — counts of the background secret scan (403 for a non-admin). */
export function fetchSecretScanStatus(): Promise<SecretScanAdminStatus> {
  return getJson('/api/v1/admin/secret-scan');
}

/** The findings of one session tree (the session owner only; 404 for anyone else). */
export function fetchSessionSecrets(
  sessionId: string,
): Promise<SessionSecretsResponse> {
  return getJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/secrets`);
}

/** Team aggregates: current members of a `transparent` team; `perPerson` for the owner. */
export function fetchTeamSecretAggregates(
  teamId: number,
): Promise<TeamSecretAggregatesResponse> {
  return getJson(`/api/v1/teams/${teamId}/secrets/aggregates`);
}

/** The team's secret patterns (every member reads them). */
export function fetchTeamSecretPatterns(
  teamId: number,
): Promise<TeamSecretPatternsResponse> {
  return getJson(`/api/v1/teams/${teamId}/secret-patterns`);
}

/** A pattern save rejected by the safety check or a failing example (400 with `results`). */
export class SecretPatternRejectedError extends ApiError {
  results: TeamPatternExampleResult[];
  constructor(
    statusCode: number,
    body: {
      message?: string;
      error?: string;
      results?: TeamPatternExampleResult[];
    },
  ) {
    super(statusCode, body.message ?? '', body.error);
    this.results = Array.isArray(body.results) ? body.results : [];
  }
}

async function sendTeamPattern<T>(url: string, method: string, body: unknown) {
  const res = await apiFetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      message?: string;
      error?: string;
      results?: TeamPatternExampleResult[];
    };
    throw new SecretPatternRejectedError(res.status, err);
  }
  return res.json() as Promise<T>;
}

/** Dry run of a pattern: the safety check and every example, masks only. */
export function testTeamSecretPattern(
  teamId: number,
  input: TeamSecretPatternInput,
): Promise<TeamPatternTestResponse> {
  return sendTeamPattern(
    `/api/v1/teams/${teamId}/secret-patterns/test`,
    'POST',
    input,
  );
}

export function createTeamSecretPattern(
  teamId: number,
  input: TeamSecretPatternInput,
): Promise<{ id: number; version: number }> {
  return sendTeamPattern(
    `/api/v1/teams/${teamId}/secret-patterns`,
    'POST',
    input,
  );
}

export function updateTeamSecretPattern(
  teamId: number,
  patternId: number,
  input: TeamSecretPatternInput,
): Promise<{ id: number; version: number }> {
  return sendTeamPattern(
    `/api/v1/teams/${teamId}/secret-patterns/${patternId}`,
    'PUT',
    input,
  );
}

export async function deleteTeamSecretPattern(
  teamId: number,
  patternId: number,
): Promise<void> {
  const res = await apiFetch(
    `/api/v1/teams/${teamId}/secret-patterns/${patternId}`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw await readApiError(res);
}

/**
 * Where a pattern form sends its dry run and save: the team routes or the repository routes
 * (2026-12-08 secret-settings-layout). `key` tells the dry-run queries apart.
 */
export interface SecretPatternApi {
  key: string;
  /** Whose pattern it is, for the form's wording. */
  scope: 'team' | 'repo';
  test: (input: TeamSecretPatternInput) => Promise<TeamPatternTestResponse>;
  save: (
    input: TeamSecretPatternInput,
    patternId?: number,
  ) => Promise<{ id: number }>;
}

export function teamSecretPatternApi(teamId: number): SecretPatternApi {
  return {
    key: `team:${teamId}`,
    scope: 'team',
    test: (input) => testTeamSecretPattern(teamId, input),
    save: (input, patternId) =>
      patternId === undefined
        ? createTeamSecretPattern(teamId, input)
        : updateTeamSecretPattern(teamId, patternId, input),
  };
}

/** A repository's own secret patterns and the team ones that also apply (read-only). */
export function fetchRepoSecretPatterns(
  repoId: number,
  teamId?: number,
): Promise<RepoSecretPatternsResponse> {
  return getJson(repoSecretsUrl(repoId, 'secret-patterns', teamId));
}

/** Owner-only: the routes resolve the repository without a team. */
export function repoSecretPatternApi(repoId: number): SecretPatternApi {
  const base = `/api/v1/repositories/${repoId}/secret-patterns`;
  return {
    key: `repo:${repoId}`,
    scope: 'repo',
    test: (input) => sendTeamPattern(`${base}/test`, 'POST', input),
    save: (input, patternId) =>
      patternId === undefined
        ? sendTeamPattern(base, 'POST', input)
        : sendTeamPattern(`${base}/${patternId}`, 'PUT', input),
  };
}

export async function deleteRepoSecretPattern(
  repoId: number,
  patternId: number,
): Promise<void> {
  const res = await apiFetch(
    `/api/v1/repositories/${repoId}/secret-patterns/${patternId}`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw await readApiError(res);
}
