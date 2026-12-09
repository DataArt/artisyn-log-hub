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

/**
 * Admits an app admin, or the owner or a `manager` of any team (a team's co-owners,
 * 2026-12-09). Everyone else gets 403.
 */
@Injectable()
export class AdminOrTeamOwnerGuard implements CanActivate {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const user = request.user as { id: number; role: string } | undefined;

    if (!user) {
      throw new ForbiddenException();
    }

    if (user.role === 'admin') {
      return true;
    }

    const teams = await this.db
      .select({ id: schema.teams.id })
      .from(schema.teams)
      .where(eq(schema.teams.ownerId, user.id))
      .limit(1);

    if (teams.length > 0) {
      return true;
    }

    const managed = await this.db
      .select({ teamId: schema.teamMembers.teamId })
      .from(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.userId, user.id),
          eq(schema.teamMembers.isManager, true),
        ),
      )
      .limit(1);

    if (managed.length > 0) {
      return true;
    }

    throw new ForbiddenException();
  }
}
