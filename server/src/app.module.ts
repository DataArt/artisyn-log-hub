import {
  BeforeApplicationShutdown,
  Inject,
  MiddlewareConsumer,
  Module,
  NestModule,
} from '@nestjs/common';
import * as fs from 'fs';
import { ConfigModule } from '@nestjs/config';
import { ServeStaticModule } from '@nestjs/serve-static';
import { AdminModule } from './admin/admin.module';
import { AiToolVersionsModule } from './ai-tool-versions/ai-tool-versions.module';
import { ModelPricingModule } from './model-pricing/model-pricing.module';
import { LogHubReleaseModule } from './log-hub-release/log-hub-release.module';
import { LogRetentionModule } from './log-retention/log-retention.module';
import { ApiKeysModule } from './api-keys/api-keys.module';
import { AuthModule } from './auth/auth.module';
import { IdentifyHintMiddleware } from './auth/identify-hint.middleware';
import { VscodeAuthModule } from './vscode-auth/vscode-auth.module';
import { VscodeBearerMiddleware } from './vscode-auth/vscode-bearer.middleware';
import { validateAuthStartupConfig } from './auth/config/auth-startup-validation';
import { enforceSecureConfig } from './auth/config/secure-config-gate';
import {
  GLOBAL_BODY_LIMIT,
  GZIP_ONLY_HOOK_API_ROUTES,
  HOOK_API_BODY_LIMIT,
  HOOK_API_ROUTES,
  LOG_INGEST_ROUTES,
  OTEL_REALTIME_ROUTE,
  TAB_SUMMARY_BODY_LIMIT,
  TAB_SUMMARY_ROUTE,
} from './common/body-limits';
import { LoadGovernorModule } from './common/load-governor/load-governor.module';
import { apiGzipMinBytes, createJsonGzipMiddleware } from './common/json-gzip';
import { throwMiddlewareErrors } from './common/middleware-errors';
import { precompressedCacheHeaders } from './common/precompressed-static';
import {
  noStoreApiResponses,
  securityHeaders,
} from './common/security-headers';
import {
  LEGACY_SESSION_COOKIE,
  SECURE_SESSION_COOKIE,
  selectSessionMiddleware,
  sessionCookieSecurityFromEnv,
} from './common/session-cookie';
import { PG_POOL } from './database/database.constants';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { InstallerModule } from './installer/installer.module';
import {
  advertiseLogsEncodings,
  advertiseRealtimeEncodings,
  readIngestEncodingHeader,
  preparseOtelRealtimeBody,
  rejectUnsupportedContentEncoding,
} from './logs/gzip-sniff.middleware';
import { ApiKeyPrecheckMiddleware } from './api-keys/api-key-precheck.middleware';
import { LogsModule } from './logs/logs.module';
import { BodyBlocksModule } from './logs/body-blocks/body-blocks.module';
import { PartCacheModule } from './logs/part-cache/part-cache.module';
import { PostTurnAnalysisModule } from './logs/post-turn-analysis/post-turn-analysis.module';
import { M2M_ROUTES, M2mAuthMiddleware } from './m2m/m2m-auth.middleware';
import { M2mModule } from './m2m/m2m.module';
import { PatMiddleware } from './pat/pat.middleware';
import { PatModule } from './pat/pat.module';
import { profilingBridge } from './profiling/profiling-bridge';
import { ProfilingModule } from './profiling/profiling.module';
import { createTabProbeMiddleware } from './profiling/tab-probe.middleware';
import { RequestMetricsMiddleware } from './system-info/request-metrics.middleware';
import { SecretAuditModule } from './secrets/secret-audit.module';
import { SecretScanModule } from './secrets/secret-scan.module';
import { SessionsModule } from './sessions/sessions.module';
import { SystemInfoModule } from './system-info/system-info.module';
import { TeamsModule } from './teams/teams.module';
import { UsersModule } from './users/users.module';
import { UserSettingsModule } from './user-settings/user-settings.module';
import connectPgSimple from 'connect-pg-simple';
import { config as dotenvConfig } from 'dotenv';
import session from 'express-session';
import passport from 'passport';
import * as express from 'express';
import { join, resolve } from 'path';
import type { Pool } from 'pg';
import { randomUUID } from 'crypto';
import { requestContextStorage } from './common/request-context';

dotenvConfig(); // load .env before the guard below — ConfigModule runs later

// Local, un-committed overrides (e.g. developer-specific SMTP/Azure secrets).
// Resolved via __dirname (server/src → server/.env.local), not cwd, so behavior
// doesn't depend on where the process happens to be launched from.
// SKIP_ENV_LOCAL=1 (set by the scenario stand) ignores it: its override would replace the
// stand's own AUTH_MODE / SMTP settings with the developer's.
const envLocalPath = resolve(__dirname, '..', '.env.local');
if (process.env.SKIP_ENV_LOCAL !== '1' && fs.existsSync(envLocalPath)) {
  dotenvConfig({ path: envLocalPath, override: true });
}

if (process.env.NODE_ENV !== 'test') {
  // Public-mode gate first: validateAuthStartupConfig() defaults an unset AUTH_MODE to
  // `password`, which would hide the gate's "AUTH_MODE unset" rule. No-op without the flag.
  enforceSecureConfig();
  validateAuthStartupConfig();
}

/**
 * SESSION_SECRET guard. Runs from `configure()`, i.e. after
 * `initializeDatabase()` has resolved the secret (env → stored → generated).
 * The `test-secret-for-e2e` fallback only covers test apps built without
 * `initializeDatabase()` (`test/helpers/create-app.helper.ts`).
 */
function requireSessionSecret(): string {
  if (!process.env.SESSION_SECRET) {
    if (process.env.NODE_ENV !== 'test') {
      throw new Error(
        'SESSION_SECRET is not set — initializeDatabase() must run before the app is created',
      );
    }
    process.env.SESSION_SECRET = 'test-secret-for-e2e';
  }
  return process.env.SESSION_SECRET;
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, 'public'),
      serveRoot: '/',
      exclude: [
        '/api{/*path}',
        '/health{/*path}',
        '/static/artisyn-hooks-installer.tgz',
      ],
      // Content-hashed `assets/` output only — index.html, /favicon.svg and
      // /help/*.md keep revalidating. Runs before send's own
      // Content-Type/Cache-Control defaults, which both no-op once the header
      // is already set. See common/precompressed-static.ts.
      serveStaticOptions: { setHeaders: precompressedCacheHeaders },
    }),
    DatabaseModule,
    LoadGovernorModule,
    SecretScanModule,
    PartCacheModule,
    BodyBlocksModule,
    HealthModule,
    UsersModule,
    AuthModule,
    ApiKeysModule,
    VscodeAuthModule,
    LogsModule,
    PostTurnAnalysisModule,
    SessionsModule,
    TeamsModule,
    SecretAuditModule,
    AdminModule,
    SystemInfoModule,
    InstallerModule,
    UserSettingsModule,
    AiToolVersionsModule,
    ModelPricingModule,
    LogHubReleaseModule,
    LogRetentionModule,
    M2mModule,
    PatModule,
    ProfilingModule,
  ],
})
export class AppModule implements NestModule, BeforeApplicationShutdown {
  private pgStore: { close(): void | Promise<void> } | null = null;

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async beforeApplicationShutdown(): Promise<void> {
    // Clear connect-pg-simple's prune timer before the DB pool is ended.
    // Without this, the timer keeps firing against the already-closed pool.
    await this.pgStore?.close();
  }

  configure(consumer: MiddlewareConsumer) {
    // Must run on every request regardless of auth outcome, so it observes
    // real traffic across all routes, not just /admin/*.
    consumer.apply(RequestMetricsMiddleware).forRoutes('*');

    consumer
      .apply(
        (
          req: express.Request,
          _res: express.Response,
          next: express.NextFunction,
        ) => {
          requestContextStorage.run(
            {
              callUuid: randomUUID(),
              endpoint: req.originalUrl.split('?')[0],
            },
            next,
          );
        },
      )
      .forRoutes('*');

    const PgSession = connectPgSimple(session);
    const store = new PgSession({
      pool: this.pool,
      tableName: 'auth_sessions',
      createTableIfMissing: true,
    });
    this.pgStore = store;

    // First position: headers must be attached even when a later middleware or
    // guard short-circuits the request (401s, body-parser errors).
    consumer.apply(securityHeaders, noStoreApiResponses).forRoutes('*');

    // Profiling mode only: the browser probe and its script tag in index.html.
    const profiling = profilingBridge();
    if (profiling) {
      consumer
        .apply(createTabProbeMiddleware(profiling, join(__dirname, 'public')))
        .forRoutes('*');
    }

    // Gzip of /api JSON answers at or above API_GZIP_MIN_BYTES (wraps res.json). Registered
    // here, not in main.ts, so the contract and e2e test apps get it too.
    consumer
      .apply(createJsonGzipMiddleware({ thresholdBytes: apiGzipMinBytes() }))
      .forRoutes('*');

    // X-LogHub-Accept-Encoding (FR-10 of 2026-12-10-otel-loss-waf-heal) on every answer of the
    // ingest and realtime routes, registered ahead of the API-key precheck so its 401 / 429 and
    // every later 413 / 415 / 400 carry it too.
    consumer.apply(advertiseLogsEncodings).forRoutes(...LOG_INGEST_ROUTES);
    consumer.apply(advertiseRealtimeEncodings).forRoutes(OTEL_REALTIME_ROUTE);

    // FR-7: the ingest and hook-API routes authenticate by API key only. The key is checked
    // here, before the inflater and every body parser below, so an anonymous or bad-key
    // request gets 401 (429 over the failed-key limit) with its body never inflated or parsed;
    // ApiKeyAuthGuard reuses the result. Session and passport are excluded from these routes.
    consumer
      .apply(ApiKeyPrecheckMiddleware)
      .forRoutes(...LOG_INGEST_ROUTES, ...HOOK_API_ROUTES);

    // The M2M API authenticates by its own token only, checked here for the same reason: before any
    // body is parsed. Session, passport and the other credentials are excluded from its routes.
    consumer.apply(M2mAuthMiddleware).forRoutes(M2M_ROUTES);

    // TRUST_PROXY wins over COOKIE_SECURE when enabled: behind a reverse proxy the
    // cookie's secure flag is derived per-request from X-Forwarded-Proto
    // (`secure: 'auto'` + `proxy: true`) instead of a static env value. Off by
    // default, where the expression below stays exactly what it always was.
    const cookieSecurity = sessionCookieSecurityFromEnv();
    const behindProxy = cookieSecurity.behindProxy;
    const sessionOptions = {
      store,
      secret: requireSessionSecret(),
      resave: false,
      saveUninitialized: false,
      rolling: true,
      ...(behindProxy ? { proxy: true } : {}),
    };
    const cookieBase = {
      httpOnly: true,
      sameSite: 'lax' as const,
      maxAge: 3_600_000,
    };
    // FR-35: Secure requests use `__Host-loghub.sid` (Secure, Path=/, no Domain), every other
    // request keeps `connect.sid`; both share the one store (see common/session-cookie.ts).
    const secureSession = session({
      ...sessionOptions,
      name: SECURE_SESSION_COOKIE,
      cookie: { ...cookieBase, path: '/', secure: true },
    });
    const legacySession = session({
      ...sessionOptions,
      name: LEGACY_SESSION_COOKIE,
      cookie: {
        ...cookieBase,
        secure: behindProxy ? 'auto' : cookieSecurity.cookieSecure,
      },
    });

    // Session/passport errors (e.g. the pg session store failing) go through
    // throwMiddlewareErrors so they are not rewritten to 404 — see that helper.
    consumer
      .apply(
        throwMiddlewareErrors(
          selectSessionMiddleware(secureSession, legacySession, cookieSecurity),
        ),
        throwMiddlewareErrors(passport.initialize()),
        throwMiddlewareErrors(passport.session()),
      )
      .exclude(...LOG_INGEST_ROUTES, ...HOOK_API_ROUTES, M2M_ROUTES)
      .forRoutes('*');

    // Mode 1 identity hint (X-LogHub-Identify-As, the VS Code extension's frames): right after
    // passport, so it runs before every guard; same routes as the session middleware.
    consumer
      .apply(IdentifyHintMiddleware)
      .exclude(...LOG_INGEST_ROUTES, ...HOOK_API_ROUTES, M2M_ROUTES)
      .forRoutes('*');

    // Personal access token (Authorization: Bearer lhp_…): after the session, because the token wins
    // over a cookie sent with it; same routes as the session middleware.
    consumer
      .apply(PatMiddleware)
      .exclude(...LOG_INGEST_ROUTES, ...HOOK_API_ROUTES, M2M_ROUTES)
      .forRoutes('*');

    // VS Code sign-in token (Authorization: Bearer, FR-12 of 2026-12-19-vscode-extension): the
    // extension's API calls and frames on a remote Log Hub; same routes as the session middleware.
    consumer
      .apply(VscodeBearerMiddleware)
      .exclude(...LOG_INGEST_ROUTES, ...HOOK_API_ROUTES, M2M_ROUTES)
      .forRoutes('*');

    // Must precede the log-route body parser registered by LogsModule (root-module middleware
    // is registered first). FR-11 of 2026-12-10-otel-loss-waf-heal: header only — 415 for an
    // encoding other than zstd / gzip / identity, the declared encoding remembered for the
    // controller and `Content-Encoding` removed, so LogsModule's `express.raw()` reads the bytes
    // unchanged. Nothing is inflated on the request path; the upload-queue worker inflates.
    consumer
      .apply(throwMiddlewareErrors(readIngestEncodingHeader))
      .forRoutes(...LOG_INGEST_ROUTES);

    // Body limits. The log-ingest routes parse at
    // `getLogsBodyLimit()` in LogsModule; the hook's JSON APIs get HOOK_API_BODY_LIMIT;
    // everything else gets GLOBAL_BODY_LIMIT. Oversize bodies are answered with 413,
    // malformed ones with 400 — via throwMiddlewareErrors, which keeps serve-static's
    // error handler from rewriting either to 404.
    // The encoding rule is split per route: otel-realtime takes zstd through its own pre-parser
    // (bounded inflate + JSON parse, Content-Encoding removed), the other hook-API routes keep
    // gzip / identity and body-parser's own gzip inflation.
    consumer
      .apply(throwMiddlewareErrors(rejectUnsupportedContentEncoding))
      .forRoutes(...GZIP_ONLY_HOOK_API_ROUTES);
    consumer
      .apply(throwMiddlewareErrors(preparseOtelRealtimeBody))
      .forRoutes(OTEL_REALTIME_ROUTE);
    consumer
      .apply(
        throwMiddlewareErrors(express.json({ limit: HOOK_API_BODY_LIMIT })),
        throwMiddlewareErrors(
          express.urlencoded({ extended: true, limit: HOOK_API_BODY_LIMIT }),
        ),
        throwMiddlewareErrors(
          express.text({
            type: 'application/x-ndjson',
            limit: HOOK_API_BODY_LIMIT,
          }),
        ),
      )
      .forRoutes(...HOOK_API_ROUTES);

    consumer
      .apply(
        throwMiddlewareErrors(express.json({ limit: TAB_SUMMARY_BODY_LIMIT })),
      )
      .forRoutes(TAB_SUMMARY_ROUTE);

    consumer
      .apply(
        throwMiddlewareErrors(express.json({ limit: GLOBAL_BODY_LIMIT })),
        throwMiddlewareErrors(
          express.urlencoded({ extended: true, limit: GLOBAL_BODY_LIMIT }),
        ),
        throwMiddlewareErrors(
          express.text({
            type: 'application/x-ndjson',
            limit: GLOBAL_BODY_LIMIT,
          }),
        ),
      )
      .exclude(...LOG_INGEST_ROUTES, ...HOOK_API_ROUTES, TAB_SUMMARY_ROUTE)
      .forRoutes('*');
  }
}
