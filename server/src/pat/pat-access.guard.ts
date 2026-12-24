import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PAT_READABLE_KEY } from './pat-readable.decorator';
import type { PatRequest } from './pat.middleware';

/**
 * Global: holds a request signed in with a personal access token to the GET handlers marked
 * `@PatReadable`. A route added later is refused until someone marks it.
 */
@Injectable()
export class PatAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<PatRequest>();
    if (req.pat === undefined) return true;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      req.patRefused = true;
      throw new ForbiddenException({
        error: 'pat_read_only',
        message: 'A personal access token can only read',
      });
    }
    if (
      this.reflector.get<unknown>(PAT_READABLE_KEY, context.getHandler()) ===
      undefined
    ) {
      req.patRefused = true;
      throw new ForbiddenException({
        error: 'pat_route_not_allowed',
        message: 'This route is not available to personal access tokens',
      });
    }
    return true;
  }
}
