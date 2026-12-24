import {
  BadRequestException,
  Body,
  Controller,
  Get,
  ParseIntPipe,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { clientIp } from '../auth/client-ip';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { AdminGuard } from '../common/guards/admin.guard';
import { SetM2mEnabledDto } from './dto/set-m2m-enabled.dto';
import { M2M_ACTIONS, type M2mActionInfo } from './m2m-actions';
import { m2mNotConfigured } from './m2m-errors';
import { M2mLogService, type M2mLogPage } from './m2m-log.service';
import { M2mSwitchService } from './m2m-switch.service';
import { M2mTokenService } from './m2m-token.service';

const LOG_PAGE = { default: 50, max: 200 };

export interface M2mAdminState {
  /** Whether the server was started with at least one M2M token (`M2M_TOKEN_HASHES`). */
  configured: boolean;
  /**
   * The admin's switch: while it is `false`, every M2M call is refused with 403 `m2m_disabled`.
   * `true` until an admin turns it off. Without a configured token it has no effect.
   */
  enabled: boolean;
  /** Non-secret ids of the configured tokens. Empty when none is configured. */
  tokenIds: string[];
  /** Everything an M2M token can do. Empty when no token is configured. */
  actions: M2mActionInfo[];
}

type AuthUser = { id: number };

@Controller('api/v1/admin/m2m')
@UseGuards(SessionAuthGuard, AdminGuard)
export class M2mAdminController {
  constructor(
    private readonly tokens: M2mTokenService,
    private readonly m2mSwitch: M2mSwitchService,
    private readonly log: M2mLogService,
  ) {}

  /**
   * State of the M2M API, through which an external platform configures this server: the configured
   * tokens, the switch and the list of possible actions. Never the tokens or their hashes. For
   * admins only.
   */
  @Get()
  async getState(): Promise<M2mAdminState> {
    const configured = this.tokens.configured;
    return {
      configured,
      enabled: await this.m2mSwitch.isEnabled(),
      tokenIds: this.tokens.tokenIds,
      actions: configured ? [...M2M_ACTIONS] : [],
    };
  }

  /**
   * Turns the whole M2M API on or off, from the next call on and also after a restart. The change
   * is recorded in the M2M log with the admin's email and address; setting the current value again
   * changes and records nothing. Returns the new state. 404 `m2m_not_configured` when the server
   * has no M2M token. For admins only.
   */
  @Put('enabled')
  async setEnabled(
    @Req() req: Request,
    @Body() dto: SetM2mEnabledDto,
  ): Promise<M2mAdminState> {
    if (!this.tokens.configured) throw m2mNotConfigured();
    const { id } = req.user as AuthUser;
    await this.m2mSwitch.setEnabled(dto.enabled, id, clientIp(req));
    return this.getState();
  }

  /**
   * The M2M log, newest first: calls that changed something or failed, refused calls and uses of
   * the switch. Successful calls that only read or changed nothing are not recorded. Refused calls
   * appear with a delay of about 2 seconds. Records are deleted after `M2M_LOG_RETENTION_DAYS`
   * days, 365 by default. For admins only.
   *
   * @param before Return only records with a smaller id: the `nextBefore` of the previous page.
   *   Without it the newest records are returned.
   * @param limit Records per page, 1 to 200, 50 by default. A value outside the range is moved to
   *   its nearest end.
   */
  @Get('log')
  async getLog(
    @Query('before', new ParseIntPipe({ optional: true })) before?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<M2mLogPage> {
    if (before !== undefined && !Number.isSafeInteger(before)) {
      throw new BadRequestException('before is out of range');
    }
    return this.log.list(
      before,
      Math.min(LOG_PAGE.max, Math.max(1, limit ?? LOG_PAGE.default)),
    );
  }
}
