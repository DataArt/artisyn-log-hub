import { Injectable, NestMiddleware } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isEmail } from 'class-validator';
import type { NextFunction, Request, Response } from 'express';
import { UsersService } from '../users/users.service';
import { isLocalhostRequest } from './utils/localhost.util';

/**
 * Mode 1 identity hint: the email a VS Code webview frame (the Log Hub extension) is signed in
 * as. Twin of the client's header constant — registered in
 * docs/knowledgebase/twins-and-cross-cutting-rules.md; change both together.
 */
export const IDENTIFY_AS_HEADER = 'X-LogHub-Identify-As';

const IDENTIFY_AS_HEADER_LOWER = IDENTIFY_AS_HEADER.toLowerCase();

/** True when the request carries the identity hint header at all (any value). */
export function hasIdentifyHint(req: Request): boolean {
  return req.headers[IDENTIFY_AS_HEADER_LOWER] !== undefined;
}

/**
 * Honours `X-LogHub-Identify-As: <email>` for one request. A session cookie never sticks inside
 * a VS Code webview frame (`SameSite=Lax`), so the extension's frame names its user on every
 * request instead.
 *
 * Acts only when all hold: `AUTH_MODE=none`, a localhost request (the same gate as `identify`),
 * not already authenticated, and a valid email naming an existing enabled user. Then the user is
 * logged in for this request only (`session: false`: no session is written, no cookie is set).
 * It never creates a user — the extension calls `POST /auth/identify` first — and never accepts
 * invitations (identify did). A header naming no enabled user leaves the request
 * unauthenticated, and `AutoIdentifyGuard` then skips its fallback, so the frame never shows
 * another person's data. Without the header nothing changes.
 *
 * Registered in `AppModule` right after session/passport, so it runs before every guard.
 */
@Injectable()
export class IdentifyHintMiddleware implements NestMiddleware {
  constructor(
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
  ) {}

  async use(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      await this.apply(req);
      next();
    } catch (err) {
      next(err);
    }
  }

  private async apply(req: Request): Promise<void> {
    const raw = req.headers[IDENTIFY_AS_HEADER_LOWER];
    if (typeof raw !== 'string') return;
    if (this.configService.get<string>('AUTH_MODE') !== 'none') return;
    if (!isLocalhostRequest(req)) return;
    if (req.isAuthenticated()) return;
    const email = raw.trim();
    if (!isEmail(email)) return;

    const user = await this.usersService.findByEmail(email);
    if (!user || user.disabledAt !== null) return;

    await new Promise<void>((resolve, reject) =>
      req.logIn(user, { session: false }, (err) =>
        err ? reject(err as Error) : resolve(),
      ),
    );
  }
}
