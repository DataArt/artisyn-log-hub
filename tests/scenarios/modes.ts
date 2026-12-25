// Stand modes for the scenario suite: ONE table shared by the runner (scripts/scenarios/*.mjs)
// and the Playwright fixtures. See docs/tasks/.../impl-plan.md, DD C2 and DD C4.
//
// Loaded directly by Node's built-in type stripping from the .mjs scripts and from
// scripts/__tests__/scenarios-stand.test.js, so this file uses erasable syntax only
// (no enum, no namespace, no parameter properties) and imports nothing.

export type StandMode = 'a' | 'b' | 'c' | 'd' | 'e';

export type AuthMode = 'none' | 'password' | 'password-confirm' | 'strict-managed' | 'cognito-oauth';

export interface ModeSpec {
  mode: StandMode;
  authMode: AuthMode;
  nodeEnv: 'test' | 'production';
  /** True when the mode needs Mailpit (signup confirmation / set-password emails). */
  needsMailpit: boolean;
  /**
   * True when startStand stops the stand once after its first health check and starts it again on
   * the same schema (mode D: proves the second start of strict-managed sends no bootstrap email;
   * mode E: the stand demotes the bootstrap admin between the starts, so the second start promotes it).
   */
  restartOnce?: boolean;
  /** True when the stand runs the in-process mock OIDC provider (tests/scenarios/helpers/mock-oidc.ts). */
  needsMockOidc?: boolean;
}

export const STAND_MODES: readonly StandMode[] = ['a', 'b', 'c', 'd', 'e'];

export const MODES: Readonly<Record<StandMode, ModeSpec>> = {
  a: { mode: 'a', authMode: 'none', nodeEnv: 'test', needsMailpit: false },
  b: { mode: 'b', authMode: 'password-confirm', nodeEnv: 'production', needsMailpit: true },
  c: { mode: 'c', authMode: 'password', nodeEnv: 'test', needsMailpit: false },
  d: { mode: 'd', authMode: 'strict-managed', nodeEnv: 'production', needsMailpit: true, restartOnce: true },
  e: {
    mode: 'e',
    authMode: 'cognito-oauth',
    nodeEnv: 'production',
    needsMailpit: false,
    restartOnce: true,
    needsMockOidc: true,
  },
};

/** Mode E: the provider label / `identity_provider` the stand configures (COGNITO_IDENTITY_PROVIDER). */
export const MODE_E_IDENTITY_PROVIDER = 'MyIdP';
/** Mode E: ALLOWED_EMAIL_DOMAINS — the scenario domain only, so another domain is refused (AC11). */
export const MODE_E_ALLOWED_EMAIL_DOMAINS = 'arrakis.test';
/** Mode E: COGNITO_ALLOWED_PROVIDERS — the configured provider plus a second federated one (FR-34). */
export const MODE_E_ALLOWED_PROVIDERS = [MODE_E_IDENTITY_PROVIDER, 'Partner'] as const;

/** Fast-tick env (DD C4): schedulers tick in milliseconds, nothing reaches the network. */
export const FAST_TICK_ENV: Readonly<Record<string, string>> = {
  UPLOAD_QUEUE_INTERVAL_MS: '50',
  // Not as low as the ticks: a job without progress for this long is stopped, and one step of a 6 MB
  // body takes over 150 ms when the stands of all modes run at once (S-INGEST-03 step 14).
  UPLOAD_QUEUE_LEASE_TIMEOUT_MS: '1000',
  UPLOAD_QUEUE_PARTIAL_UPLOAD_SWEEP_INTERVAL_MS: '200',
  SESSION_RETENTION_CHECK_INTERVAL_MS: '50',
  SESSION_COST_RECOMPUTE_INTERVAL_MS: '50',
  // Budget threshold job (server/src/logs/budgets/budget-threshold.scheduler.ts): a scenario
  // sees a crossed threshold's notice / email shortly after it creates or lowers a budget.
  BUDGET_CHECK_INTERVAL_MS: '200',
  // s-repo-11 step 20 waits for several export/import cleanup sweeps (default 5 min).
  EXPORT_IMPORT_CLEANUP_INTERVAL_MS: '2000',
  AI_TOOL_VERSION_CHECK_ENABLED: 'false',
  MODEL_PRICING_FETCH_ENABLED: 'false',
  LOG_HUB_RELEASE_CHECK_ENABLED: 'false',
};

/**
 * Auth rate limits raised: every scenario signs up its
 * users from 127.0.0.1, and the default 5 signups per IP per 15 min would 429 the suite.
 */
export const SUITE_LIMITS_ENV: Readonly<Record<string, string>> = {
  AUTH_RATE_LIMIT_POINTS: '1000',
  // FR-29 failed-key throttle (default 30 per source per 10 min): every scenario's wrong, revoked
  // and expired keys come from 127.0.0.1 too. Still low enough for a burst step to reach it.
  API_KEY_FAIL_LIMIT: '1000',
};

/**
 * The M2M token every stand accepts (M2M_TOKEN_HASHES): a test value used nowhere else. The pair was
 * made by one run of the generator in m2m/, so neither half can be changed alone. Scenarios on a
 * shared stand may call the M2M API with it but must not use its on/off switch.
 */
export const STAND_M2M_TOKEN = 'lhm_ffd68c47-8csm36q459b8hb9updshshcll4-7e781r25uk9aarofwngtzwnrz7';
export const STAND_M2M_TOKEN_HASH =
  'v1.ffd68c47.371d69cbb4817a3f565b401d0b112f27.cc49617d35b85788d278cf256e100629725a7036463cb49d106af7f1acf27c62.JGFyZ29uMmlkJHY9MTkkbT0xOSx0PTIscD0xJHBESHovR1BSZm1veEhzaTFQMUxzVFEkNTM5aXdndThrTGhmQXZsckRsbXN3YmVlUXJmdEVMTzgzR2lERzlLYjRRQQ';

/** Neutral identity domain for every scenario user and address (DD 2). */
export const SCENARIO_EMAIL_DOMAIN = 'arrakis.test';
export const DEFAULT_ADMIN_CONTACT_EMAIL = `admin@${SCENARIO_EMAIL_DOMAIN}`;
export const DEFAULT_SMTP_FROM = `noreply@${SCENARIO_EMAIL_DOMAIN}`;

export const DEFAULT_DATABASE_URL = 'postgresql://postgres:pw@localhost:5432/postgres';
export const DEFAULT_MAILPIT_URL = 'http://localhost:8025';
// An IP literal, not localhost: nodemailer resolves SMTP_HOST with real DNS queries
// (resolve4/resolve6) under a 5 s deadline, and on some hosts that query for
// "localhost" times out, aborting the mode-b stand at startup.
export const DEFAULT_MAILPIT_SMTP = '127.0.0.1:1025';

export function isStandMode(value: string): value is StandMode {
  return value === 'a' || value === 'b' || value === 'c' || value === 'd' || value === 'e';
}

/** Parses `--mode a,b,c,d,e` style lists; throws on an unknown mode. Order and duplicates normalised. */
export function parseModes(list: string): StandMode[] {
  const wanted = new Set(
    list
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  for (const m of wanted) {
    if (!isStandMode(m)) throw new Error(`Unknown stand mode "${m}" (expected a, b, c, d or e)`);
  }
  return STAND_MODES.filter((m) => wanted.has(m));
}

/** Splits `host:port` (MAILPIT_SMTP). */
export function parseHostPort(value: string): { host: string; port: string } {
  const idx = value.lastIndexOf(':');
  if (idx <= 0 || idx === value.length - 1) {
    throw new Error(`Expected host:port, got "${value}"`);
  }
  const host = value.slice(0, idx);
  const port = value.slice(idx + 1);
  if (!/^\d+$/.test(port)) throw new Error(`Expected a numeric port in "${value}"`);
  return { host, port };
}

export interface StandEnvInput {
  mode: StandMode;
  port: number;
  databaseUrl: string;
  schema: string;
  /** Process working dir of the stand: tmp/scenarios/run-<runId>/<mode>/. */
  runDir: string;
  /** Path joiner of the caller (node:path join); keeps this module import-free. */
  joinPath: (...parts: string[]) => string;
  /** Required in modes B, D and E: random 48 bytes hex, fresh per run. */
  sessionSecret?: string;
  mailpitSmtp?: string;
  /**
   * ADMIN_CONTACT_EMAIL of modes B, D and E (default admin@arrakis.test). Mode D passes a per-run
   * address (admin-d-<runId>@arrakis.test): the strict-managed bootstrap admin, so Mailpit holds
   * exactly one bootstrap email for it. Mode E passes admin-e-<runId>@arrakis.test, the
   * cognito-oauth bootstrap admin.
   */
  adminContactEmail?: string;
  /** Defaults to the stand URL. */
  publicBaseUrl?: string;
  /** Required in mode E: the running mock OIDC provider and the per-run client credentials. */
  cognito?: StandCognitoInput;
  /** Multiplier of the server's own deadlines (LOG_HUB_TEST_TIMEOUT_SCALE), default 1. */
  timeoutScale?: number;
}

export interface StandCognitoInput {
  /** COGNITO_ISSUER: `<mock url>/<pool id>`. */
  issuer: string;
  /** COGNITO_DOMAIN: the mock's base URL. */
  domain: string;
  clientId: string;
  clientSecret: string;
}

/** `http://127.0.0.1:<port>` — the stand's base URL (STAND_URL). */
export function standUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}

/**
 * The application environment for one stand process (DD C2 + DD C4). Contains only the
 * app's own variables; the caller adds the OS essentials (PATH etc.). CLUSTER_MODE is not set
 * here, so the stand is one process without fork — unless the runner opts into cluster mode
 * (`SCENARIOS_STAND_WORKERS`, scripts/scenarios/stand.mjs).
 */
export function standEnv(input: StandEnvInput): Record<string, string> {
  const spec = MODES[input.mode];
  if (!spec) throw new Error(`Unknown stand mode "${String(input.mode)}"`);
  const url = standUrl(input.port);
  const env: Record<string, string> = {
    ...FAST_TICK_ENV,
    ...SUITE_LIMITS_ENV,
    // The one deadline among the fast ticks; a machine with one slow CPU needs even more.
    UPLOAD_QUEUE_LEASE_TIMEOUT_MS: String(
      Math.round(Number(FAST_TICK_ENV.UPLOAD_QUEUE_LEASE_TIMEOUT_MS) * (input.timeoutScale ?? 1)),
    ),
    // Wall-clock limit of one secret pattern (production default 50 ms). A good pattern that meets
    // a CPU stall is switched off for good, so a slow machine needs a wider limit.
    SECRET_PATTERN_TIME_LIMIT_MS: String(Math.round(50 * (input.timeoutScale ?? 1))),
    AUTH_MODE: spec.authMode,
    // The stand server runs from server/dist-scn/, so it would load the developer's
    // server/.env.local with override and replace AUTH_MODE / SMTP_* above (CI has no such file).
    SKIP_ENV_LOCAL: '1',
    NODE_ENV: spec.nodeEnv,
    PORT: String(input.port),
    DATABASE_URL: input.databaseUrl,
    E2E_DB_SCHEMA: input.schema,
    PUBLIC_BASE_URL: input.publicBaseUrl || url,
    // The admin panel has its M2M tab in every mode, and scenarios can create users ahead of time.
    M2M_TOKEN_HASHES: STAND_M2M_TOKEN_HASH,
    LOGS_MAX_BODY_MB: '2',
    // libuv's pool (fs, gzip, crypto) defaults to 4 threads; parallel test workers make the stand
    // gzip, hash and stage many uploads at once, so it gets 8 (the stand's CPU budget).
    UV_THREADPOOL_SIZE: '8',
    // The Tools/MCP rebuild drain (DD-7) runs every second, so a scenario sees the derived
    // `session_tool_usage` rows shortly after its upload instead of after the 15 s default.
    TOOL_USAGE_REBUILD_INTERVAL_MS: '1000',
    // The OTEL projection drain (DD-16) ticks every 500 ms (production default 5 s), so a scenario
    // sees the projected otel_* rows within a step; the tick is guarded against overlap (inFlight).
    OTEL_PROJECTION_INTERVAL_MS: '500',
    // Counts of personal-access-token requests reach the DB every 500 ms (production default 30 s).
    PAT_USAGE_FLUSH_INTERVAL_MS: '500',
    // 2026-11-23 session-logs-streaming: the gzip-copy builder, the workflows backfill and the
    // transcript re-extract drain tick every second (default 15 s), so S-INGEST-02 / S-SESS-03
    // see them converge within a step.
    LOG_BODY_GZ_INTERVAL_MS: '1000',
    // The move of old log bodies to blocks looks for work every second (default 5 min).
    LOG_BLOCKS_MIGRATION_INTERVAL_MS: '1000',
    WORKFLOWS_BACKFILL_INTERVAL_MS: '1000',
    SESSION_REEXTRACT_INTERVAL_MS: '1000',
    // The deleted-session cleanup drain (DD-28) runs every second (default 60 s), so S-SLIFE-07
    // sees a live child of a deleted root soft-deleted within a step.
    DELETED_SESSION_CLEANUP_INTERVAL_MS: '1000',
    // The session part cache sweep (DD-14) runs every second (default 60 s), so S-SESS-03 sees
    // TTL and cap evictions within a step.
    SESSION_PART_CACHE_SWEEP_INTERVAL_MS: '1000',
    // The secret scan drain (2026-12-06-transcript-secret-audit) polls every second (default
    // 30 s); an upload already nudges it, this covers re-scans after a team or setting change.
    SECRET_SCAN_INTERVAL_MS: '1000',
    // The repository visibility check is an outbound request: never from the stand.
    SECRET_REPO_VISIBILITY_CHECK: 'off',
    // The rebuild governor (DD-15) paces every drain and the upload queue by CPU load. A
    // parallel suite on a busy host would otherwise pause them for up to 5 min; on the stand the
    // pause is capped at 2 s and the slowdown at 200 ms, so scenarios never wait on it.
    REBUILD_HARD_CAP_MS: '2000',
    REBUILD_MAX_DELAY_MS: '200',
    REBUILD_LOAD_SAMPLE_MS: '500',
    // The stand is plain http on 127.0.0.1; the server defaults to Secure cookies, which the
    // browser and request contexts would then never send back. .env.defaults is not copied.
    COOKIE_SECURE: 'false',
    UPLOAD_QUEUE_DIR: input.joinPath(input.runDir, 'upload-queue'),
    EXPORT_IMPORT_DIR: input.joinPath(input.runDir, 'export-import'),
  };
  // Mode C caps the session part cache at 1 MB (DD-14), so S-SESS-03 can drive the size cap;
  // mode A keeps the 1 GB default so its cache-hit steps are never disturbed by eviction.
  if (input.mode === 'c') env.SESSION_PART_CACHE_MAX_MB = '1';
  // FR-35: the stand trusts its own loopback as a proxy, so a request that says
  // `X-Forwarded-Proto: https` is a Secure request and gets the `__Host-loghub.sid` cookie
  // (S-PLAT-01 step 8). Every other request — the browser, the hook — sends no such header and
  // keeps the plain-http `connect.sid`, as before.
  if (input.mode === 'a' || input.mode === 'c') env.TRUST_PROXY = 'loopback';
  // Mode D (strict-managed) shares mode B's production + SMTP env; its ADMIN_CONTACT_EMAIL is the
  // bootstrap admin the stand creates and emails on its first start.
  if (input.mode === 'b' || input.mode === 'd') {
    if (!input.sessionSecret || !/^[0-9a-f]{96}$/.test(input.sessionSecret)) {
      throw new Error(`Mode ${input.mode} needs sessionSecret: 48 random bytes as hex`);
    }
    const smtp = parseHostPort(input.mailpitSmtp || DEFAULT_MAILPIT_SMTP);
    env.PASSWORD_POLICY = 'long';
    env.SESSION_SECRET = input.sessionSecret;
    env.SMTP_HOST = smtp.host;
    env.SMTP_PORT = smtp.port;
    env.SMTP_FROM = DEFAULT_SMTP_FROM;
    env.ADMIN_CONTACT_EMAIL = input.adminContactEmail || DEFAULT_ADMIN_CONTACT_EMAIL;
  }
  // Mode E (cognito-oauth): production without SMTP; every COGNITO_* URL points at the stand's mock
  // OIDC provider (loopback http, which startup validation accepts) or back at the stand itself.
  // ADMIN_CONTACT_EMAIL is the per-run bootstrap admin; COGNITO_SCOPES stays unset (default
  // `openid email profile`). COGNITO_EMAIL_CLAIM names a custom claim, so the scenarios cover a
  // custom claim winning over `email` and the off-by-default fallback; the default `email` claim
  // is covered by the cognito-claims algorithm rows.
  if (input.mode === 'e') {
    if (!input.sessionSecret || !/^[0-9a-f]{96}$/.test(input.sessionSecret)) {
      throw new Error('Mode e needs sessionSecret: 48 random bytes as hex');
    }
    const cognito = input.cognito;
    if (!cognito || !cognito.issuer || !cognito.domain || !cognito.clientId || !cognito.clientSecret) {
      throw new Error('Mode e needs cognito: { issuer, domain, clientId, clientSecret } of the mock OIDC provider');
    }
    const base = (input.publicBaseUrl || url).replace(/\/+$/, '');
    env.SESSION_SECRET = input.sessionSecret;
    env.ADMIN_CONTACT_EMAIL = input.adminContactEmail || DEFAULT_ADMIN_CONTACT_EMAIL;
    env.ALLOWED_EMAIL_DOMAINS = MODE_E_ALLOWED_EMAIL_DOMAINS;
    env.COGNITO_ISSUER = cognito.issuer;
    env.COGNITO_DOMAIN = cognito.domain;
    env.COGNITO_CLIENT_ID = cognito.clientId;
    env.COGNITO_CLIENT_SECRET = cognito.clientSecret;
    env.COGNITO_REDIRECT_URI = `${base}/api/v1/auth/cognito/callback`;
    env.COGNITO_LOGOUT_URI = `${base}/`;
    env.COGNITO_IDENTITY_PROVIDER = MODE_E_IDENTITY_PROVIDER;
    env.COGNITO_EMAIL_CLAIM = 'custom:work_email';
    // FR-34 (2026-12-04 public-deploy-hardening): only the two federated providers sign in, and
    // Partner may only vouch for partner.test — a Partner user with an arrakis.test address is
    // refused, while a MyIdP user still meets ALLOWED_EMAIL_DOMAINS first (S-AUTH-10 step 12).
    env.COGNITO_ALLOWED_PROVIDERS = MODE_E_ALLOWED_PROVIDERS.join(',');
    env.COGNITO_PROVIDER_EMAIL_DOMAINS = 'Partner:partner.test';
  }
  return env;
}
