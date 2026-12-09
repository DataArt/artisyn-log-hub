import { Injectable } from '@nestjs/common';
import { TeamManagerOrNotFoundGuard } from '../common/guards/team-manager.guard';

/**
 * Admits the owner or a `manager` of `:teamId` (the team's co-owners, 2026-12-09) to the team
 * secret-pattern write routes. Unlike the shared `TeamManagerGuard`, a current member who is
 * neither gets the same 404 as an outsider: the secret-audit routes answer 404, never 403
 * (KB `secret-audit.md` › API).
 */
@Injectable()
export class SecretPatternOwnerGuard extends TeamManagerOrNotFoundGuard {}
