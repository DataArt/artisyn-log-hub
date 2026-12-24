import {
  ForbiddenException,
  Injectable,
  Logger,
  NestMiddleware,
  UnauthorizedException,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ApiKeyFailThrottle } from '../api-keys/api-key-fail-throttle';
import { clientIp } from '../auth/client-ip';
import { TooManyRequestsException } from '../auth/exceptions/too-many-requests.exception';
import { requestSourceKey } from '../common/bounded-counter';
import {
  setErrorAnswerHook,
  type ErrorAnswer,
} from '../common/error-answer-hook';
import type { M2mActionId } from './m2m-actions';
import { m2mErrorCode, m2mNotConfigured } from './m2m-errors';
import { m2mRequestText } from './m2m-log-text';
import { M2mLogService } from './m2m-log.service';
import { M2mSwitchService } from './m2m-switch.service';
import { M2mTokenService } from './m2m-token.service';

/** The only place a request may carry the M2M token. */
export const M2M_TOKEN_HEADER = 'X-LogHub-M2M-Token';

const M2M_TOKEN_HEADER_LOWER = M2M_TOKEN_HEADER.toLowerCase();

/**
 * Every path of the M2M API, unknown ones included. `AppModule` applies the token check to it and
 * keeps session, passport and the other credentials away from it.
 */
export const M2M_ROUTES = 'api/m2m{/*path}';

/** Who makes an M2M call. There is no user behind it: `req.user` stays unset. */
export interface M2mCaller {
  tokenId: string;
  /** Client address, through `TRUST_PROXY`. */
  ip: string;
  /** False until `M2mCallerGuard` ran: the call failed before its route was found. */
  routeMatched?: boolean;
  /** The action of the matched route. */
  action?: M2mActionId;
  /**
   * What the call is about, for the record of its failure, e.g. `Payments → transparent`. A handler
   * may set it as soon as it knows it; otherwise the record has the method and path.
   */
  target?: string;
}

export type M2mRequest = Request & { m2m?: M2mCaller };

const logger = new Logger('M2mTokenThrottle');
const callLogger = new Logger('M2mCalls');

/**
 * Failed M2M tokens per source, apart from the failed API keys: a platform with a wrong token
 * never blocks the hook keys behind the same address. Per worker.
 */
const m2mTokenFailThrottle = new ApiKeyFailThrottle(
  (line) => logger.warn(line),
  'M2M tokens',
);

/**
 * Checks the M2M token before any body middleware runs. Order of the answers: 404
 * `m2m_not_configured`, 401 `m2m_token_invalid` or 429 `m2m_throttled`, 403 `m2m_disabled`.
 * As with API keys, only a wrong token counts against the throttle, a missing one does not, and a
 * valid token is never throttled. The unread body of a refused call is discarded, never parsed
 * (see `ApiKeyPrecheckMiddleware` for why the connection stays open).
 *
 * It also sees to the log: refused calls are counted here, and a call it lets through is recorded
 * if any later step fails, from the body parser to the handler.
 */
@Injectable()
export class M2mAuthMiddleware implements NestMiddleware {
  constructor(
    private readonly tokens: M2mTokenService,
    private readonly m2mSwitch: M2mSwitchService,
    private readonly log: M2mLogService,
  ) {}

  async use(
    req: M2mRequest,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const caller = await this.authenticate(req);
      req.m2m = caller;
      setErrorAnswerHook(req, (answer) =>
        this.recordFailure(req, caller, answer),
      );
    } catch (err) {
      req.resume();
      throw err;
    }
    next();
  }

  private async authenticate(req: Request): Promise<M2mCaller> {
    if (!this.tokens.configured) {
      throw m2mNotConfigured();
    }
    const ip = clientIp(req);
    const rawToken = req.headers[M2M_TOKEN_HEADER_LOWER];
    if (typeof rawToken !== 'string' || rawToken === '') {
      this.log.recordRefused('missing_token', ip);
      throw invalidToken(`The ${M2M_TOKEN_HEADER} header is missing`);
    }
    const tokenId = await this.tokens.verify(rawToken);
    if (tokenId === null) {
      const verdict = m2mTokenFailThrottle.recordFailure(requestSourceKey(req));
      this.log.recordRefused(
        verdict.throttled ? 'throttled' : 'wrong_token',
        ip,
      );
      if (verdict.throttled) {
        throw new TooManyRequestsException(verdict.retryAfterSeconds, {
          aggregatedLog: true,
          error: 'm2m_throttled',
        });
      }
      throw invalidToken('The M2M token is wrong');
    }
    if (!(await this.m2mSwitch.isEnabled())) {
      this.log.recordRefused('m2m_disabled', ip, tokenId);
      throw new ForbiddenException({
        error: 'm2m_disabled',
        message: 'The M2M API is turned off by an admin of this server',
      });
    }
    return { tokenId, ip };
  }

  /**
   * The one place that records a failed call with a valid token, before it is answered. Returns the
   * stable error code of the answer. When the record cannot be written, the caller still gets the
   * answer: nothing was changed.
   */
  private async recordFailure(
    req: Request,
    caller: M2mCaller,
    answer: ErrorAnswer,
  ): Promise<string> {
    const errorCode = m2mErrorCode(answer, caller.routeMatched === true);
    try {
      await this.log.recordFailure({
        ip: caller.ip,
        tokenId: caller.tokenId,
        action: caller.action ?? null,
        target: caller.target ?? m2mRequestText(req.method, req.originalUrl),
        status: answer.status,
        errorCode,
      });
    } catch (err) {
      callLogger.error(
        'A failed M2M call could not be recorded',
        err instanceof Error ? err.stack : String(err),
      );
    }
    return errorCode;
  }
}

function invalidToken(message: string): UnauthorizedException {
  return new UnauthorizedException({ error: 'm2m_token_invalid', message });
}
