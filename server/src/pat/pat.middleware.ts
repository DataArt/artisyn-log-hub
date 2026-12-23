import {
  Injectable,
  Logger,
  NestMiddleware,
  UnauthorizedException,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ApiKeyFailThrottle } from '../api-keys/api-key-fail-throttle';
import { TooManyRequestsException } from '../auth/exceptions/too-many-requests.exception';
import { safeLogText } from '../common/anonymous-error-log';
import { requestSourceKey } from '../common/bounded-counter';
import { resolveLimit } from '../common/secure-config';
import { PatAuthService, type PatRefusal } from './pat-auth.service';
import { presentedPat } from './pat-token';
import { PatUsageService } from './pat-usage.service';

/** The token a request was signed in with. */
export interface PatCaller {
  tokenId: number;
  userId: number;
}

export type PatRequest = Request & {
  /** Set only for a request that a valid personal access token signed in. */
  pat?: PatCaller;
  /** The PAT rules refused the request; it counts as refused in the usage. */
  patRefused?: boolean;
};

const logger = new Logger('PatThrottle');
const requestLogger = new Logger('PatRequest');

/**
 * Failed tokens per source, apart from the failed API keys: a script with a wrong token never
 * blocks the hook keys behind the same address. Per worker.
 */
const patFailThrottle = new ApiKeyFailThrottle(
  (line) => logger.warn(line),
  'personal access tokens',
);

/** Also the texts of the API reference (`api-reference.ts`). */
export const REFUSAL_MESSAGES: Record<PatRefusal, string> = {
  pat_invalid: 'This personal access token is not valid',
  pat_revoked: 'This personal access token was revoked',
  pat_expired: 'This personal access token has expired',
  pat_disabled: 'Personal access tokens are turned off on this server',
  pat_user_not_allowed:
    'An admin has not allowed personal access tokens for this user',
};

/** Seconds a client over the concurrency limit is told to wait. */
const CONCURRENCY_RETRY_AFTER_SECONDS = 1;

/**
 * Signs one request in with a personal access token (`Authorization: Bearer lhp_…`), without a
 * session. The token wins over a session cookie sent with it, so that `PatAccessGuard` also holds
 * back a write the cookie would allow. A bad token is answered here, on public routes too.
 *
 * Every accepted request holds one of `PAT_MAX_CONCURRENT_REQUESTS` slots until its response ends,
 * not until the handler returns: logs and exports are still being written then.
 *
 * Every request with a known token, refused or not, is counted and logged when its response ends.
 *
 * Registered in `AppModule` after session/passport and before `VscodeBearerMiddleware`.
 */
@Injectable()
export class PatMiddleware implements NestMiddleware {
  private active = 0;
  /** Read on first use, when the environment is loaded. */
  private limit: number | null = null;

  constructor(
    private readonly tokens: PatAuthService,
    private readonly usage: PatUsageService,
  ) {}

  async use(req: PatRequest, res: Response, next: NextFunction): Promise<void> {
    const raw = presentedPat(req);
    if (raw !== null) {
      try {
        await this.signIn(req, res, raw);
      } catch (err) {
        // The unread body is discarded, never parsed (see `ApiKeyPrecheckMiddleware`).
        req.resume();
        throw err;
      }
      // Gone while the token was checked: `close` has fired and nobody waits for an answer.
      if (res.destroyed) return;
    }
    next();
  }

  private async signIn(
    req: PatRequest,
    res: Response,
    raw: string,
  ): Promise<void> {
    const pat = await this.tokens.verify(raw);
    if (pat !== null) {
      this.recordOnEnd(req, res, { tokenId: pat.tokenId, userId: pat.user.id });
    }
    if (pat === null || pat.refusal === 'pat_invalid') {
      req.patRefused = true;
      const verdict = patFailThrottle.recordFailure(requestSourceKey(req));
      if (verdict.throttled) {
        throw new TooManyRequestsException(verdict.retryAfterSeconds, {
          aggregatedLog: true,
          error: 'pat_throttled',
        });
      }
      throw new UnauthorizedException({
        error: 'pat_invalid',
        message: REFUSAL_MESSAGES.pat_invalid,
      });
    }
    if (pat.refusal !== null) {
      req.patRefused = true;
      throw new UnauthorizedException({
        error: pat.refusal,
        message: REFUSAL_MESSAGES[pat.refusal],
      });
    }
    if (res.destroyed) return;
    this.takeSlot(req, res);
    await new Promise<void>((resolve, reject) =>
      req.logIn(pat.user, { session: false }, (err) =>
        err ? reject(err as Error) : resolve(),
      ),
    );
    req.pat = { tokenId: pat.tokenId, userId: pat.user.id };
  }

  /** Counts and logs the request once its response has ended or its client has gone. */
  private recordOnEnd(req: PatRequest, res: Response, caller: PatCaller): void {
    onResponseEnd(res, () => {
      this.usage.record(caller.tokenId, caller.userId, req.patRefused === true);
      requestLogger.log(
        `token ${caller.tokenId}, user ${caller.userId}: ${safeLogText(req.method, 16)} ${loggedPath(req)} → ${res.statusCode}` +
          (res.writableFinished ? '' : ' (client disconnected)'),
      );
    });
  }

  private takeSlot(req: PatRequest, res: Response): void {
    this.limit ??= resolveLimit('PAT_MAX_CONCURRENT_REQUESTS');
    if (this.active >= this.limit) {
      req.patRefused = true;
      throw new TooManyRequestsException(CONCURRENCY_RETRY_AFTER_SECONDS, {
        error: 'pat_too_many_requests',
      });
    }
    this.active += 1;
    onResponseEnd(res, () => {
      this.active -= 1;
    });
  }
}

/** Runs `action` once: when the response is finished or its client has disconnected. */
function onResponseEnd(res: Response, action: () => void): void {
  // Already gone: no event will come any more.
  if (res.destroyed) {
    action();
    return;
  }
  let ended = false;
  const end = (): void => {
    if (ended) return;
    ended = true;
    action();
  };
  // `close` alone comes for a client that disconnected; both come for a finished response.
  res.once('finish', end);
  res.once('close', end);
}

/** The path without its query; a token that a caller put into the path is masked. */
function loggedPath(req: Request): string {
  const [path] = req.originalUrl.split('?', 1);
  return safeLogText(path.replace(/lhp_[a-z0-9_-]*/gi, '[token]'));
}
