import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { CookieSessionGuard } from './cookie-session.guard';
import { CreatePatDto } from './dto/create-pat.dto';
import { IdPipe } from './pat-input';
import {
  PatTokensService,
  type CreatedPat,
  type UserPats,
} from './pat-tokens.service';

type AuthUser = { id: number };

/** The signed-in user's own tokens. No access token or VS Code token can manage them. */
@Controller('api/v1/personal-access-tokens')
@UseGuards(SessionAuthGuard, CookieSessionGuard)
export class PersonalAccessTokensController {
  constructor(private readonly tokens: PatTokensService) {}

  /** The user's personal access tokens, never their values, and whether tokens can be used now. */
  @Get()
  list(@Req() req: Request): Promise<UserPats> {
    return this.tokens.listOwn((req.user as AuthUser).id);
  }

  /**
   * Creates a read-only token that acts as the user. The answer is the only place where its value
   * appears.
   *
   * 403 `pat_disabled` or `pat_user_not_allowed`. 400 `expiry_in_past`, or `pat_lifetime_exceeded`
   * when the token would outlive the server's maximum, which includes a token without expiry.
   * 409 `pat_name_taken` when a token of the user that is not revoked has the name.
   */
  @Post()
  @HttpCode(201)
  create(@Req() req: Request, @Body() dto: CreatePatDto): Promise<CreatedPat> {
    return this.tokens.create(
      (req.user as AuthUser).id,
      dto.name,
      dto.expiresAt === null ? null : new Date(dto.expiresAt),
    );
  }

  /**
   * Revokes one of the user's tokens for good, from the next request on; also while tokens are
   * turned off. Revoking it again changes nothing. 404 for an unknown token or another user's.
   *
   * @param id Id of the token.
   */
  @Delete(':id')
  @HttpCode(204)
  revoke(@Req() req: Request, @Param('id', IdPipe) id: number): Promise<void> {
    return this.tokens.revoke(id, (req.user as AuthUser).id);
  }
}
