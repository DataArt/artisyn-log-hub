import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { TeamOwnerGuard } from '../common/guards/team-owner.guard';
import { teamNotFound } from '../common/guards/team-access.guard';

/**
 * Admits the owner of `:teamId` to the team secret-pattern write routes. Unlike the shared
 * `TeamOwnerGuard`, a current member who is not the owner gets the same 404 as an outsider:
 * the secret-audit routes answer 404, never 403 (KB `secret-audit.md` › API).
 */
@Injectable()
export class SecretPatternOwnerGuard extends TeamOwnerGuard {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      return await super.canActivate(context);
    } catch (err) {
      const request = context.switchToHttp().getRequest<Request>();
      if (err instanceof ForbiddenException && request.user) {
        throw teamNotFound();
      }
      throw err;
    }
  }
}
