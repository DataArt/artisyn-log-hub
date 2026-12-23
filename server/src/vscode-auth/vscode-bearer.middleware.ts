import {
  Injectable,
  NestMiddleware,
  UnauthorizedException,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { apiKeyFailThrottle } from '../api-keys/api-key-fail-throttle';
import { requestSourceKey } from '../common/bounded-counter';
import { presentedPat } from '../pat/pat-token';
import { UsersService } from '../users/users.service';

/** `res.locals` key holding the id of the VS Code token a request was signed in with. */
export const VSCODE_TOKEN_LOCAL = 'vscodeTokenKeyId';

/** `Authorization: Bearer <token>` → the token; anything else → null. */
export function bearerToken(req: Request): string | null {
  const raw = req.headers.authorization;
  if (typeof raw !== 'string') return null;
  const m = /^Bearer\s+(\S{6,512})\s*$/i.exec(raw);
  return m ? m[1] : null;
}

/**
 * Signs one request in with a VS Code token (FR-12 of 2026-12-19-vscode-extension): the extension's
 * own API calls and its embedded frames, where no session cookie sticks, send
 * `Authorization: Bearer <token>`. Acts only when the request is not already authenticated and
 * the token is a valid, unexpired `vscode` API key of an enabled user; then the user is logged in
 * for this request only (`session: false`: no session is written, no cookie is set). A hook key is
 * never accepted here. A token that fails counts against the failed-key throttle and leaves the
 * request unauthenticated (the guards answer 401). Every auth mode. A personal access token
 * (`lhp_…`) is not its business: `PatMiddleware` has already answered or signed that request in.
 *
 * Registered in `AppModule` right after session/passport, next to `IdentifyHintMiddleware`.
 */
@Injectable()
export class VscodeBearerMiddleware implements NestMiddleware {
  constructor(
    private readonly apiKeys: ApiKeysService,
    private readonly users: UsersService,
  ) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await this.apply(req, res);
      next();
    } catch (err) {
      next(err);
    }
  }

  private async apply(req: Request, res: Response): Promise<void> {
    const token = bearerToken(req);
    if (token === null || req.isAuthenticated()) return;
    if (presentedPat(req) !== null) return;
    let key: { userId: number; keyId: number };
    try {
      key = await this.apiKeys.validateVscodeToken(token);
    } catch (err) {
      if (!(err instanceof UnauthorizedException)) throw err;
      apiKeyFailThrottle.recordFailure(requestSourceKey(req));
      return;
    }
    const user = await this.users.findById(key.userId);
    if (!user || user.disabledAt !== null) return;
    await new Promise<void>((resolve, reject) =>
      req.logIn(user, { session: false }, (err) =>
        err ? reject(err as Error) : resolve(),
      ),
    );
    res.locals[VSCODE_TOKEN_LOCAL] = key.keyId;
  }
}
