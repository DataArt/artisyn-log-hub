import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { M2M_ACTION_METADATA, type M2mActionId } from './m2m-actions';
import type { M2mRequest } from './m2m-auth.middleware';

/**
 * Required on every M2M controller. `M2mAuthMiddleware` has already checked the token; this guard
 * keeps a route closed if the middleware was ever not applied to it, and notes the action of the
 * route (`@M2mAction`) for the record of a failed call.
 */
@Injectable()
export class M2mCallerGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<M2mRequest>();
    if (request.m2m === undefined) {
      throw new UnauthorizedException({
        error: 'm2m_token_invalid',
        message: 'The M2M token was not checked',
      });
    }
    request.m2m.action = this.reflector.get<M2mActionId | undefined>(
      M2M_ACTION_METADATA,
      context.getHandler(),
    );
    request.m2m.routeMatched = true;
    return true;
  }
}
