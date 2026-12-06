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

/** How long one DB probe answers `/health` (FR-31). */
const HEALTH_DB_CACHE_MS = 5_000;

@Controller('health')
export class HealthController {
  private cachedDb: { result: HealthIndicatorResult; at: number } | null = null;
  private probe: Promise<HealthIndicatorResult> | null = null;

  constructor(
    private readonly health: HealthCheckService,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  @Get()
  @HealthCheck()
  check() {
    return this.health.check([() => this.checkDatabase()]);
  }

  /**
   * Public (no auth) — lets the top nav show the running version to every user. `origin`
   * (from `build.origin.json`) is additive and omitted entirely when the file is absent.
   */
  @Get('version')
  getVersion(): BuildInfo & { origin?: BuildOrigin } {
    const origin = readBuildOrigin();
    return { ...readBuildInfo(), ...(origin ? { origin } : {}) };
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
