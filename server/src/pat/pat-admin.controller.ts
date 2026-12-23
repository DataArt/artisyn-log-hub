import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { AdminGuard } from '../common/guards/admin.guard';
import { CookieSessionGuard } from './cookie-session.guard';
import { SetPatAllowedDto } from './dto/set-pat-allowed.dto';
import { UpdatePatSettingsDto } from './dto/update-pat-settings.dto';
import { DateTimePipe, IdPipe, OptionalIdPipe } from './pat-input';
import { PatPolicyService } from './pat-policy.service';
import {
  PAT_STATUSES,
  PatTokensService,
  type AdminPatPage,
  type PatStatus,
} from './pat-tokens.service';
import {
  PatUsageReportService,
  type PatUsageReport,
} from './pat-usage-report.service';

const TOKENS_PAGE = { default: 50, max: 200 };

/** The rules for personal access tokens that are in force now. */
export interface PatAdminSettings {
  /** Whether tokens are on; always `false` while the environment forces them off. */
  enabled: boolean;
  /** `PAT_ENABLED=false` is set on the server, so tokens cannot be turned on here. */
  forcedOffByEnv: boolean;
  /**
   * Longest life of a token in days: the smaller of the admin's maximum and `envMaxLifetimeDays`.
   * Null = no maximum.
   */
  maxLifetimeDays: number | null;
  /** `PAT_MAX_LIFETIME_DAYS` of the server, the highest maximum an admin can set; null = not set. */
  envMaxLifetimeDays: number | null;
}

type AuthUser = { id: number };

/** Admin control of all personal access tokens. */
@Controller('api/v1/admin')
@UseGuards(SessionAuthGuard, AdminGuard, CookieSessionGuard)
export class PatAdminController {
  constructor(
    private readonly policy: PatPolicyService,
    private readonly tokens: PatTokensService,
    private readonly usage: PatUsageReportService,
  ) {}

  /** Whether personal access tokens are on, and how long they may live. For admins only. */
  @Get('pat/settings')
  async getSettings(): Promise<PatAdminSettings> {
    const policy = await this.policy.current();
    return {
      enabled: policy.enabled,
      forcedOffByEnv: policy.forcedOff,
      maxLifetimeDays: policy.maxLifetimeDays,
      envMaxLifetimeDays: policy.envMaxLifetimeDays,
    };
  }

  /**
   * Replaces both settings, from the next request on. A lower maximum also shortens existing
   * tokens. Turning tokens off refuses them without revoking any. Returns the new settings.
   *
   * 409 `pat_forced_off` when turning tokens on against the environment. 400
   * `pat_max_lifetime_above_env` when the maximum is above the environment's, or null while the
   * environment sets one. For admins only.
   */
  @Put('pat/settings')
  async updateSettings(
    @Req() req: Request,
    @Body() dto: UpdatePatSettingsDto,
  ): Promise<PatAdminSettings> {
    await this.policy.save(
      { enabled: dto.enabled, maxLifetimeDays: dto.maxLifetimeDays },
      (req.user as AuthUser).id,
    );
    return this.getSettings();
  }

  /**
   * The tokens of all users, newest first, never their values. Revoked and expired tokens stay for
   * the data retention period. For admins only.
   *
   * @param userId Only tokens of this user.
   * @param status Only tokens in this state: `active`, `expired` or `revoked`.
   * @param limit Tokens per page, 1 to 200, 50 by default. A larger value gives 200.
   * @param cursor The `nextCursor` of the previous page. Without it the newest tokens are returned.
   */
  @Get('pat/tokens')
  listTokens(
    @Query('userId', new OptionalIdPipe('userId')) userId?: number,
    @Query('status', new ParseEnumPipe(PAT_STATUSES, { optional: true }))
    status?: PatStatus,
    @Query('limit', new OptionalIdPipe('limit')) limit?: number,
    @Query('cursor', new OptionalIdPipe('cursor')) cursor?: number,
  ): Promise<AdminPatPage> {
    return this.tokens.listAll({
      userId,
      status,
      beforeId: cursor,
      limit: Math.min(TOKENS_PAGE.max, limit ?? TOKENS_PAGE.default),
    });
  }

  /**
   * Revokes a token of any user for good, from the next request on. Revoking it again changes
   * nothing. 404 for an unknown token. For admins only.
   *
   * @param id Id of the token.
   */
  @Delete('pat/tokens/:id')
  @HttpCode(204)
  revokeToken(@Param('id', IdPipe) id: number): Promise<void> {
    return this.tokens.revoke(id);
  }

  /**
   * Allows a user to create and use tokens, or stops it, from the next request on. Stopping revokes
   * nothing: the tokens work again once the user is allowed again. It has an effect only while
   * tokens are on for the server. 404 for an unknown user. For admins only.
   *
   * @param userId Id of the user.
   */
  @Put('users/:id/pat-allowed')
  async setUserAllowed(
    @Param('id', IdPipe) userId: number,
    @Body() dto: SetPatAllowedDto,
  ): Promise<{ userId: number; allowed: boolean }> {
    await this.tokens.setUserAllowed(userId, dto.allowed);
    return { userId, allowed: dto.allowed };
  }

  /**
   * Requests made with personal access tokens per hour, up to a minute late. Requests with an
   * unknown token are not counted, and the counts of a deleted token are gone. 400 when `from` is
   * not before `to`. For admins only.
   *
   * @param from Start of the period, ISO 8601 with a time zone; the hour it falls into is counted
   *   whole. A time before the data retention period is moved to its start.
   * @param to End of the period, ISO 8601 with a time zone.
   * @param userId Only requests with tokens of this user.
   * @param tokenId Only requests with this token.
   */
  @Get('pat/usage')
  getUsage(
    @Query('from', new DateTimePipe('from')) from: Date,
    @Query('to', new DateTimePipe('to')) to: Date,
    @Query('userId', new OptionalIdPipe('userId')) userId?: number,
    @Query('tokenId', new OptionalIdPipe('tokenId')) tokenId?: number,
  ): Promise<PatUsageReport> {
    if (from >= to) {
      throw new BadRequestException('from must be before to');
    }
    return this.usage.report({ from, to, userId, tokenId });
  }
}
