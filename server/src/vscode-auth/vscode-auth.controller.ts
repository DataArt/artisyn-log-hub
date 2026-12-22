import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { apiKeyFailThrottle } from '../api-keys/api-key-fail-throttle';
import { TooManyRequestsException } from '../auth/exceptions/too-many-requests.exception';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { requestSourceKey } from '../common/bounded-counter';
import { UsersService } from '../users/users.service';
import { VSCODE_TOKEN_LOCAL } from './vscode-bearer.middleware';
import {
  CODE_TTL_MS,
  challengeMatches,
  cleanClientName,
  isAllowedRedirect,
  isPkceValue,
  newNonce,
  signCode,
  tokenName,
  verifyCode,
} from './vscode-auth.util';

export class VscodeCodeRequestDto {
  @IsString()
  @MaxLength(128)
  codeChallenge: string;

  @IsString()
  @MaxLength(512)
  redirectUri: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  clientName?: string;
}

export class VscodeTokenRequestDto {
  @IsString()
  @MaxLength(2048)
  code: string;

  @IsString()
  @MaxLength(128)
  codeVerifier: string;

  @IsString()
  @MaxLength(512)
  redirectUri: string;
}

const BAD_EXCHANGE = 'invalid, expired or already used sign-in code';

/**
 * VS Code remote sign-in (FR-12 of 2026-12-19-vscode-extension), gcloud-style: the extension opens
 * `#/vscode/authorize` in the user's browser, where the signed-in user allows it; the page asks
 * `POST code` for a one-time code bound to the extension's PKCE challenge and redirect and hands it
 * back (loopback / `vscode://` redirect, or shown for pasting). The extension then calls
 * `POST token` with the verifier and gets a `vscode` API key, which signs its requests in as the
 * user (`Authorization: Bearer`, {@link VscodeBearerMiddleware}). Every auth mode; the token is
 * listed and revoked in My API Keys.
 */
@Controller('api/v1/vscode/auth')
export class VscodeAuthController {
  constructor(
    private readonly apiKeys: ApiKeysService,
    private readonly users: UsersService,
    private readonly config: ConfigService,
  ) {}

  private secret(): string {
    const secret = this.config.get<string>('SESSION_SECRET');
    if (!secret) throw new Error('SESSION_SECRET is not set');
    return secret;
  }

  /** A browser session (not a VS Code token) asks for a one-time code. */
  @Post('code')
  @HttpCode(201)
  @UseGuards(SessionAuthGuard)
  issueCode(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: VscodeCodeRequestDto,
  ): { code: string; expiresInSeconds: number } {
    if (res.locals[VSCODE_TOKEN_LOCAL] !== undefined) {
      throw new ForbiddenException('sign in to the web UI to allow VS Code');
    }
    if (!isPkceValue(dto.codeChallenge) || dto.codeChallenge.length !== 43) {
      throw new BadRequestException(
        'codeChallenge must be a PKCE S256 challenge',
      );
    }
    if (!isAllowedRedirect(dto.redirectUri)) {
      throw new BadRequestException(
        'redirectUri must be a loopback address, the extension URI or the paste fallback',
      );
    }
    const user = req.user as { id: number };
    const code = signCode(this.secret(), {
      u: user.id,
      c: dto.codeChallenge,
      r: dto.redirectUri,
      n: cleanClientName(dto.clientName),
      o: newNonce(),
      e: Date.now() + CODE_TTL_MS,
    });
    return { code, expiresInSeconds: CODE_TTL_MS / 1000 };
  }

  /** The extension exchanges the code and its PKCE verifier for a `vscode` API key. */
  @Post('token')
  @HttpCode(201)
  async exchange(
    @Req() req: Request,
    @Body() dto: VscodeTokenRequestDto,
  ): Promise<{ token: string; keyId: number; keyName: string; email: string }> {
    const fail = (): never => {
      const verdict = apiKeyFailThrottle.recordFailure(requestSourceKey(req));
      if (verdict.throttled) {
        throw new TooManyRequestsException(verdict.retryAfterSeconds, {
          aggregatedLog: true,
        });
      }
      throw new BadRequestException(BAD_EXCHANGE);
    };
    const payload = verifyCode(this.secret(), dto.code);
    if (
      payload === null ||
      payload.r !== dto.redirectUri ||
      !isPkceValue(dto.codeVerifier) ||
      !challengeMatches(dto.codeVerifier, payload.c)
    ) {
      return fail();
    }
    const user = await this.users.findById(payload.u);
    if (!user || user.disabledAt !== null) return fail();
    let created: Awaited<ReturnType<ApiKeysService['create']>>;
    try {
      created = await this.apiKeys.create(
        user.id,
        tokenName(payload),
        undefined,
        'vscode',
      );
    } catch (err) {
      // The name carries the code's nonce: a taken name means the code was already exchanged.
      if (err instanceof ConflictException) return fail();
      throw err;
    }
    return {
      token: created.key,
      keyId: created.id,
      keyName: created.name,
      email: user.email,
    };
  }
}
