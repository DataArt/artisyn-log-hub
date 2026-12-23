import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Response } from 'express';
import { VSCODE_TOKEN_LOCAL } from '../vscode-auth/vscode-bearer.middleware';

/**
 * Refuses a request signed in with a VS Code token, so that a stolen one cannot be turned into a
 * personal access token, which would outlive it. `PatAccessGuard` refuses the access tokens
 * themselves. Use it after `SessionAuthGuard`.
 */
@Injectable()
export class CookieSessionGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const res = context.switchToHttp().getResponse<Response>();
    if (res.locals[VSCODE_TOKEN_LOCAL] === undefined) return true;
    throw new ForbiddenException({
      error: 'cookie_session_required',
      message: 'Sign in to the web UI to manage personal access tokens',
    });
  }
}
