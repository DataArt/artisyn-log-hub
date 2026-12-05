import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ApiKeysService } from './api-keys.service';

/**
 * Where the precheck leaves the authenticated key owner for `ApiKeyAuthGuard`. A symbol, so no
 * header, query or body value can ever set it.
 */
const PRECHECKED_USER_ID = Symbol('apiKeyPrecheckedUserId');

type PrecheckedRequest = Request & { [PRECHECKED_USER_ID]?: number };

/** The key owner the precheck already authenticated for this request, if any. */
export function getPrecheckedApiKeyUserId(req: Request): number | undefined {
  return (req as PrecheckedRequest)[PRECHECKED_USER_ID];
}

/**
 * FR-7: authenticates `x-api-key` on the log-ingest and hook-API routes before any body
 * middleware runs. Registered in `AppModule` ahead of the gzip inflater and the body parsers,
 * so an anonymous or bad-key request is answered 401 (or 429 for a source over the failed-key
 * limit) without its body being inflated or parsed. The unread body is discarded (`req.resume()`,
 * as body-parser does on a refused body), never buffered. No `Connection: close` here: closing
 * the socket while the client is still sending a large body resets the connection (RST), and the
 * client then sees ECONNRESET instead of the 401.
 *
 * `ApiKeyAuthGuard` reuses the stored result instead of validating the key a second time.
 * Throwing here reaches the global exception filter through Nest's middleware proxy, the
 * same path `throwMiddlewareErrors` relies on.
 */
@Injectable()
export class ApiKeyPrecheckMiddleware implements NestMiddleware {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  async use(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = await this.apiKeysService.authenticateRequest(req);
      (req as PrecheckedRequest)[PRECHECKED_USER_ID] = userId;
    } catch (err) {
      req.resume();
      throw err;
    }
    next();
  }
}
