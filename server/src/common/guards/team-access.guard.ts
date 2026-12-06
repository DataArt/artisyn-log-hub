import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Request } from 'express';
import { DRIZZLE } from '../../database/database.constants';
import type { DrizzleDb } from '../../database/database.module';
import * as schema from '../../database/schema';

/** Largest `serial` value: a `:teamId` above it can name no row. */
const MAX_SERIAL_ID = 2_147_483_647;

/**
 * FR-6 / SEC-66: the `:teamId` route param as a team id, or `null` when it cannot name a team
 * (non-numeric, zero, negative, out of the `serial` range). Guards run before the route's
 * `ParseIntPipe`, so without this a non-numeric id reached the DB as `NaN` and answered 500.
 */
export function parseTeamIdParam(raw: string | undefined): number | null {
  if (raw === undefined || !/^[1-9][0-9]{0,9}$/.test(raw)) return null;
  const id = Number(raw);
  return id <= MAX_SERIAL_ID ? id : null;
}

/** FR-6: the one answer for an unknown team and for a team the caller is not a member of. */
export function teamNotFound(): NotFoundException {
  return new NotFoundException('Team not found');
}

/**
 * Admits current members of `:teamId`. An unknown team, a non-numeric id and a team the caller
 * is not a member of all answer the same 404 (FR-6), so the answer never tells whether the team
 * exists.
 */
@Injectable()
export class TeamAccessGuard implements CanActivate {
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

    // Membership is the whole rule — the app admin role grants no bypass
    // (an admin manages teams only through the admin panel).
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

    // Attach team to request for downstream use
    (request as Request & { team: typeof team }).team = team;
    return true;
  }
}
