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
import { UsersService } from '../../users/users.service';
import {
  isEmailDomainAllowed,
  parseAllowedEmailDomains,
} from '../config/allowed-email-domains';
import { AllowedAuthModes, AuthModeGuard } from '../guards/auth-mode.guard';
import { CognitoAuthService, CognitoSignInError } from './cognito-auth.service';
import {
  extractCognitoDisplayName,
  extractCognitoEmail,
} from './cognito-claims';

/** Session keys of one pending sign-in; each is single-use (deleted on callback). */
const SESSION_STATE = 'cognitoState';
const SESSION_NONCE = 'cognitoNonce';
const SESSION_VERIFIER = 'cognitoCodeVerifier';

/**
 * The coarse reason a failed sign-in shows on the login page
 * (`/#/login?oauthError=<code>`); the detail goes to the server log only.
 * `email` and `domain` get their own text, the rest a generic message.
 */
type CognitoErrorCode = 'state' | 'token' | 'email' | 'domain' | 'provider';

/**
 * `AUTH_MODE=cognito-oauth` — sign-in through an AWS Cognito user pool
 * (OIDC authorization code + PKCE). Both routes are public and answer 404 in
 * every other mode. The registered Cognito callback URL is
 * `<base>/api/v1/auth/cognito/callback`.
 */
@Controller('api/v1/auth/cognito')
export class CognitoController {
  private readonly logger = new Logger(CognitoController.name);

  constructor(
    private readonly cognitoAuthService: CognitoAuthService,
    private readonly usersService: UsersService,
    private readonly configService: ConfigService,
  ) {}

  /** Starts a sign-in: stores state/nonce/PKCE verifier, 302 to the Cognito authorize endpoint. */
  @Get()
  @AllowedAuthModes('cognito-oauth')
  @UseGuards(AuthModeGuard)
  start(@Req() req: Request, @Res() res: Response): void {
    const { url, state, nonce, codeVerifier } =
      this.cognitoAuthService.startSignIn();
    const session = req.session as unknown as Record<string, unknown>;
    session[SESSION_STATE] = state;
    session[SESSION_NONCE] = nonce;
    session[SESSION_VERIFIER] = codeVerifier;
    // Save before redirecting: express-session flushes a redirect's headers
    // before its store write completes, so a provider that answers at once
    // (an existing SSO session, the scenario mock) could bring the callback
    // back first and find no state in the session.
    req.session.save((err?: unknown) => {
      if (err) {
        this.logger.warn(
          `Cognito sign-in failed (provider): session not saved: ${(err as Error).message}`,
        );
        res.redirect('/#/login?oauthError=provider');
        return;
      }
      res.redirect(url);
    });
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
    const session = req.session as unknown as Record<string, unknown>;
    const expectedState = session[SESSION_STATE];
    const expectedNonce = session[SESSION_NONCE];
    const codeVerifier = session[SESSION_VERIFIER];
    delete session[SESSION_STATE];
    delete session[SESSION_NONCE];
    delete session[SESSION_VERIFIER];

    const fail = (reason: CognitoErrorCode, detail: string): void => {
      this.logger.warn(`Cognito sign-in failed (${reason}): ${detail}`);
      res.redirect(`/#/login?oauthError=${reason}`);
    };

    if (error) {
      // Only the OAuth error code: error_description is provider free text.
      return fail('provider', `authorize endpoint returned error=${error}`);
    }
    if (
      typeof code !== 'string' ||
      code === '' ||
      typeof state !== 'string' ||
      typeof expectedState !== 'string' ||
      state !== expectedState ||
      typeof expectedNonce !== 'string' ||
      typeof codeVerifier !== 'string'
    ) {
      return fail('state', 'missing code, or state not matching this session');
    }

    let claims: Record<string, unknown>;
    try {
      claims = await this.cognitoAuthService.verifiedClaimsForCode(
        code,
        codeVerifier,
        expectedNonce,
      );
    } catch (err) {
      if (err instanceof CognitoSignInError) {
        return fail('token', err.message);
      }
      this.logger.error('Cognito token exchange failed', err as Error);
      return fail('token', 'unexpected error during token exchange');
    }

    const settings = this.cognitoAuthService.settings();
    const email = extractCognitoEmail(claims, settings.emailClaim);
    if (email === null) {
      return fail(
        'email',
        `ID token has no usable ${settings.emailClaim} or email claim`,
      );
    }

    const allowedDomains = parseAllowedEmailDomains(
      this.configService.get<string>('ALLOWED_EMAIL_DOMAINS'),
    );
    if (!isEmailDomainAllowed(email, allowedDomains)) {
      return fail('domain', `email domain not allowed: ${maskEmail(email)}`);
    }

    const user = await this.usersService.findOrCreateAutoProvisioned(email);
    const displayName = extractCognitoDisplayName(claims);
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
