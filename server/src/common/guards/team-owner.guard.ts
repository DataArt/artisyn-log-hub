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
 * Admits the owner of `:teamId`. An unknown team, a non-numeric id and a team the caller is not
 * a member of answer the same 404 (FR-6); a member who is not the owner keeps 403 (a role
 * refusal the client relies on).
 */
@Injectable()
export class TeamOwnerGuard implements CanActivate {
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
      const members = await this.db
        .select({ userId: schema.teamMembers.userId })
        .from(schema.teamMembers)
        .where(
          and(
            eq(schema.teamMembers.teamId, teamId),
            eq(schema.teamMembers.userId, user.id),
          ),
        );
      if (members.length === 0) {
        throw teamNotFound();
      }
      throw new ForbiddenException();
    }

    (request as Request & { team: typeof team }).team = team;
    return true;
  }
}
