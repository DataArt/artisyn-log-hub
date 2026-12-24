import { Controller, Get, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readBuildInfo } from '../common/build-info';
import { M2mAction } from './m2m-actions';
import type { M2mCaller } from './m2m-auth.middleware';
import { CurrentM2mCaller } from './m2m-caller.decorator';
import { M2mCallerGuard } from './m2m-caller.guard';

export interface M2mStatus {
  /**
   * Version of the Log Hub server, e.g. `1.4.0`; `dev` on a server run from source, `unknown` when
   * the build carries no version. It is not the version of the hook installer.
   */
  version: string;
  /**
   * How people sign in to this server: `none`, `password`, `password-confirm`, `azure-oauth`,
   * `strict-managed` or `cognito-oauth`. It decides how a user created through this API signs in
   * for the first time.
   */
  authMode: string;
  /** Version of this API, the `v1` of its path. Within a version nothing is removed or changed. */
  apiVersion: 1;
  /** The non-secret id of the token this call was made with: the 8 characters after `lhm_`. */
  tokenId: string;
}

@Controller('api/m2m/v1')
@UseGuards(M2mCallerGuard)
export class M2mStatusController {
  constructor(private readonly config: ConfigService) {}

  /**
   * Tells the platform that its token works and which server it talks to. Changes nothing. Like
   * every M2M route it answers 404 `m2m_not_configured` when the server has no M2M token, 401
   * `m2m_token_invalid` for a missing or wrong token, 429 `m2m_throttled` after too many wrong
   * tokens from one address, and 403 `m2m_disabled` while an admin has turned the M2M API off.
   */
  @Get('status')
  @M2mAction('status.read')
  getStatus(@CurrentM2mCaller() caller: M2mCaller): M2mStatus {
    return {
      version: readBuildInfo().version,
      authMode: this.config.getOrThrow<string>('AUTH_MODE'),
      apiVersion: 1,
      tokenId: caller.tokenId,
    };
  }
}
