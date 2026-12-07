import {
  Controller,
  Get,
  Logger,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { maskEmail } from '../../common/mask-email';
import { logSecurityEvent } from '../../common/security-event-log';
import { UsersService } from '../../users/users.service';
import { clientIp } from '../client-ip';
import {
  isEmailDomainAllowed,
  parseAllowedEmailDomains,
} from '../config/allowed-email-domains';
import { AllowedAuthModes, AuthModeGuard } from '../guards/auth-mode.guard';
import {
  CognitoAuthService,
  CognitoSignInError,
  type CognitoErrorCode,
  type CognitoVerifiedIdentity,
} from './cognito-auth.service';
import { extractCognitoDisplayName } from './cognito-claims';
import { resolveCognitoSettings } from './cognito-config';
import { oauthErrorForLog } from './cognito-policy';
import {
  clearCognitoTxCookie,
  readCognitoTx,
  setCognitoTxCookie,
} from './cognito-tx-cookie';

/**
 * The secret the `lh_cognito_tx` MAC is keyed on. `initializeDatabase()` has resolved
 * `SESSION_SECRET` before the app exists (see `requireSessionSecret` in `app.module.ts`, which
 * also gives test apps their fallback), so it is read at call time.
 */
function txSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET is not set');
  return secret;
}

/**
 * `AUTH_MODE=cognito-oauth` — sign-in through an AWS Cognito user pool
 * (OIDC authorization code + PKCE). Both routes are public and answer 404 in
 * every other mode. The registered Cognito callback URL is
 * `<base>/api/v1/auth/cognito/callback`.
 *
 * The pending sign-in lives in the signed `lh_cognito_tx` cookie (FR-30), so
 * the start route writes nothing to the DB; the session is created only by
 * `req.logIn` on a successful callback.
 */
@Controller('api/v1/auth/cognito')
export class CognitoController {
  private readonly logger = new Logger(CognitoController.name);

  constructor(
    private readonly cognitoAuthService: CognitoAuthService,
    private readonly usersService: UsersService,
    private readonly configService: ConfigService,
  ) {}

  /** Starts a sign-in: signs state/nonce/PKCE verifier into `lh_cognito_tx`, 302 to the Cognito authorize endpoint. */
  @Get()
  @AllowedAuthModes('cognito-oauth')
  @UseGuards(AuthModeGuard)
  start(@Req() req: Request, @Res() res: Response): void {
    const { url, state, nonce, codeVerifier } =
      this.cognitoAuthService.startSignIn();
    setCognitoTxCookie(req, res, { state, nonce, codeVerifier }, txSecret());
    res.redirect(url);
  }

  @Get('callback')
  @AllowedAuthModes('cognito-oauth')
  @UseGuards(AuthModeGuard)
  async callback(
    @Req() req: Request,
    @Res() res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string,
  ): Promise<void> {
    // Single use whatever the outcome; a missing, forged or expired cookie reads as null.
    const tx = readCognitoTx(req, txSecret());
    clearCognitoTxCookie(req, res);

    const fail = (reason: CognitoErrorCode, detail: string): void => {
      this.logger.warn(`Cognito sign-in failed (${reason}): ${detail}`);
      res.redirect(`/#/login?oauthError=${reason}`);
    };

    if (error !== undefined) {
      // Only an allow-listed OAuth error code (else `other`): the value and
      // error_description are attacker- or provider-chosen text.
      return fail(
        'provider',
        `authorize endpoint returned error=${oauthErrorForLog(error)}`,
      );
    }
    if (
      tx === null ||
      typeof code !== 'string' ||
      code === '' ||
      typeof state !== 'string' ||
      state !== tx.state
    ) {
      return fail(
        'state',
        tx === null
          ? 'missing, expired or forged lh_cognito_tx cookie'
          : 'missing code, or state not matching this sign-in',
      );
    }

    let identity: CognitoVerifiedIdentity;
    try {
      identity = await this.cognitoAuthService.verifiedClaimsForCode(
        code,
        tx.codeVerifier,
        tx.nonce,
      );
    } catch (err) {
      if (err instanceof CognitoSignInError) {
        if (err.providerRefusal) {
          logSecurityEvent({
            kind: 'cognito_provider_refused',
            ip: clientIp(req),
            detail: { ...err.providerRefusal },
          });
        }
        return fail(err.reason, err.message);
      }
      this.logger.error('Cognito token exchange failed', err as Error);
      return fail('token', 'unexpected error during token exchange');
    }

    const { claims, email, issuer, subject, provider } = identity;
    const allowedDomains = parseAllowedEmailDomains(
      this.configService.get<string>('ALLOWED_EMAIL_DOMAINS'),
    );
    if (!isEmailDomainAllowed(email, allowedDomains)) {
      return fail('domain', `email domain not allowed: ${maskEmail(email)}`);
    }

    const binding = await this.usersService.findOrBindIdpUser(
      email,
      issuer,
      subject,
    );
    if (binding.kind === 'mismatch') {
      logSecurityEvent({
        kind: 'cognito_subject_mismatch',
        targetUserId: binding.user.id,
        ip: clientIp(req),
        detail: { email, issuer, subject, provider },
      });
      return fail(
        'subject',
        `account ${maskEmail(email)} is bound to another identity`,
      );
    }
    const { user } = binding;
    if (user.disabledAt !== null) {
      // FR-13: an admin disabled this account; its data is kept, sign-in is refused.
      return fail('disabled', `account id=${user.id} is disabled`);
    }

    const displayName = extractCognitoDisplayName(
      claims,
      resolveCognitoSettings(this.configService).nameClaims,
    );
    if (displayName !== '' && displayName !== user.displayName) {
      await this.usersService.updateDisplayName(user.id, displayName);
      user.displayName = displayName;
    }
    await this.usersService.acceptGrantedInvitations(user.id);
    await new Promise<void>((resolve, reject) =>
      req.logIn(user, (err) => (err ? reject(err as Error) : resolve())),
    );
    res.redirect('/');
  }
}
