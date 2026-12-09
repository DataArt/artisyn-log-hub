import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Request } from 'express';
import { DRIZZLE } from '../../database/database.constants';
import type { DrizzleDb } from '../../database/database.module';
import * as schema from '../../database/schema';
import { parseTeamIdParam, teamNotFound } from './team-access.guard';

/**
 * Admits the owner of `:teamId` or a `manager` member of it — the team's co-owners
 * (2026-12-09). Mirrors `TeamOwnerGuard`: an unknown team, a non-numeric id and a team the
 * caller is not a member of answer the same 404 (FR-6); a member who is neither the owner nor
 * a manager gets 403 (a role refusal). Sets `request.team` like `TeamOwnerGuard`.
 *
 * Owner-exclusive actions (delete the team, transfer ownership) stay on `TeamOwnerGuard`.
 */
@Injectable()
export class TeamManagerGuard implements CanActivate {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const user = request.user as { id: number } | undefined;
    if (!user) {
      throw new ForbiddenException();
    }
    const teamId = parseTeamIdParam(
      (request.params as Record<string, string>)['teamId'],
    );
    if (teamId === null) {
      throw teamNotFound();
    }

    const teams = await this.db
      .select()
      .from(schema.teams)
      .where(eq(schema.teams.id, teamId));
    const team = teams[0];
    if (!team) {
      throw teamNotFound();
    }

    if (team.ownerId !== user.id) {
      const [member] = await this.db
        .select({ isManager: schema.teamMembers.isManager })
        .from(schema.teamMembers)
        .where(
          and(
            eq(schema.teamMembers.teamId, teamId),
            eq(schema.teamMembers.userId, user.id),
          ),
        );
      if (!member) {
        throw teamNotFound();
      }
      if (member.isManager !== true) {
        throw new ForbiddenException();
      }
    }

    (request as Request & { team: typeof team }).team = team;
    return true;
  }
}

/**
 * `TeamManagerGuard` for routes that hide their existence from plain members: a current
 * member who is neither the owner nor a manager gets the same 404 as an outsider instead of
 * 403 (e.g. `GET /teams/:teamId/invitations`, the secret-audit team pattern writes).
 */
@Injectable()
export class TeamManagerOrNotFoundGuard extends TeamManagerGuard {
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
