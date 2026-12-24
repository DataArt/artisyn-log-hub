import { Controller, Get, Inject } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorResult,
} from '@nestjs/terminus';
import { Pool } from 'pg';
import type { BuildInfo, BuildOrigin } from '../common/build-info';
import { readBuildInfo, readBuildOrigin } from '../common/build-info';
import { PG_POOL } from '../database/database.constants';
import { PatPolicyService } from '../pat/pat-policy.service';

/**
 * Features a client can detect without comparing versions (which fails on `dev` / `local`
 * builds). `vscode-embed-1`: desktop VS Code may frame the app, the server honours the
 * `X-LogHub-Identify-As` hint and serves `GET /api/v1/repositories/lookup` (the Log Hub VS Code
 * extension). `vscode-remote-1`: VS Code can sign in from another machine — `#/vscode/authorize`,
 * `POST /api/v1/vscode/auth/code` / `token` (PKCE) and `Authorization: Bearer` with a `vscode`
 * API key, also inside its frames. `vscode-sessions-1`: the client has `#/embed/sessions` (the web
 * session list the extension's Sessions view frames) and drops the top nav, repository header and
 * tab bar of a session opened with `panes=0`. `pat-1`: the server knows read-only personal access
 * tokens (`Authorization: Bearer lhp_…`); `pat.enabled` of the same answer tells whether they are
 * on. It is not for the extension, so {@link VSCODE_API_VERSION} does not count it. Additive only: never remove or rename an entry; a changed
 * contract gets a new name.
 */
export const SERVER_CAPABILITIES: readonly string[] = [
  'vscode-embed-1',
  'vscode-remote-1',
  'vscode-sessions-1',
  'pat-1',
];

/**
 * The VS Code extension API version this server speaks (`vscodeApi` in `/health/version`):
 * 1 = `vscode-embed-1`, 2 = + `vscode-remote-1`, 3 = + `vscode-sessions-1`. Bumped by one with
 * every capability added for the extension, never lowered; the extension supports every version
 * down to 0 (servers update rarely, the extension almost always). Table and rules:
 * docs/knowledgebase/vscode-extension-api-contract.md; `node scripts/check-vscode-api.js` keeps it,
 * the extension's `EXTENSION_API_VERSION` and the article in step.
 */
export const VSCODE_API_VERSION = 3;

/** How long one DB probe answers `/health` (FR-31). */
const HEALTH_DB_CACHE_MS = 5_000;

/** How long `/health/version` repeats the PAT switch before it reads it again. */
const PAT_ENABLED_CACHE_MS = 10_000;
/** The longest `/health/version` waits for the DB: the version must be readable without it. */
const PAT_ENABLED_WAIT_MS = 1_000;

@Controller('health')
export class HealthController {
  private cachedDb: { result: HealthIndicatorResult; at: number } | null = null;
  private probe: Promise<HealthIndicatorResult> | null = null;
  private patEnabled = false;
  private patReadAt: number | null = null;
  private patRead: Promise<void> | null = null;

  constructor(
    private readonly health: HealthCheckService,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly patPolicy: PatPolicyService,
  ) {}

  @Get()
  @HealthCheck()
  check() {
    return this.health.check([() => this.checkDatabase()]);
  }

  /**
   * Public (no auth) — lets the top nav show the running version to every user. `origin`
   * (from `build.origin.json`) is additive and omitted entirely when the file is absent.
   * `capabilities` (additive) names optional features a client can probe for; see
   * {@link SERVER_CAPABILITIES}; `vscodeApi` (additive) their version number,
   * {@link VSCODE_API_VERSION}. `pat.enabled` (additive): personal access tokens are on for the
   * server, up to 10 seconds late; an admin must still allow each user.
   */
  @Get('version')
  async getVersion(): Promise<
    BuildInfo & {
      origin?: BuildOrigin;
      capabilities: string[];
      vscodeApi: number;
      pat: { enabled: boolean };
    }
  > {
    const origin = readBuildOrigin();
    return {
      ...readBuildInfo(),
      ...(origin ? { origin } : {}),
      capabilities: [...SERVER_CAPABILITIES],
      vscodeApi: VSCODE_API_VERSION,
      pat: { enabled: await this.isPatEnabled() },
    };
  }

  /**
   * Whether personal access tokens are on, read by at most one query per
   * {@link PAT_ENABLED_CACHE_MS}. When the DB fails or is slow, the last known value.
   */
  private async isPatEnabled(): Promise<boolean> {
    if (
      this.patReadAt === null ||
      Date.now() - this.patReadAt >= PAT_ENABLED_CACHE_MS
    ) {
      this.patRead ??= this.readPatEnabled();
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, PAT_ENABLED_WAIT_MS);
      });
      await Promise.race([this.patRead, timeout]);
      clearTimeout(timer);
    }
    return this.patEnabled;
  }

  /** Never rejects. */
  private async readPatEnabled(): Promise<void> {
    const startedAt = Date.now();
    try {
      this.patEnabled = (await this.patPolicy.current()).enabled;
      this.patReadAt = startedAt;
    } catch {
      // `/health` reports the DB; the next call tries again.
    } finally {
      this.patRead = null;
    }
  }

  /**
   * DB status for `/health`, cached for {@link HEALTH_DB_CACHE_MS} and refreshed by at most one
   * in-flight probe (FR-31), so anonymous health polls never open a connection each.
   */
  private checkDatabase(): Promise<HealthIndicatorResult> {
    const cached = this.cachedDb;
    if (cached && Date.now() - cached.at < HEALTH_DB_CACHE_MS) {
      return Promise.resolve(cached.result);
    }
    if (this.probe === null) {
      this.probe = this.probeDatabase()
        .then((result) => {
          this.cachedDb = { result, at: Date.now() };
          return result;
        })
        .finally(() => {
          this.probe = null;
        });
    }
    return this.probe;
  }

  private async probeDatabase(): Promise<HealthIndicatorResult> {
    try {
      const client = await this.pool.connect();
      try {
        await client.query('SELECT 1');
        return { database: { status: 'up' } };
      } finally {
        client.release();
      }
    } catch {
      return { database: { status: 'down' } };
    }
  }
}
