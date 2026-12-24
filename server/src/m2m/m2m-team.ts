import type {
  TeamAccessMode,
  TeamRow,
  TeamsService,
} from '../teams/teams.service';
import { m2mNotFound, orNotFound } from './m2m-errors';

export interface M2mTeam {
  id: number;
  /** Name of the team, unique on the server, upper and lower case being different. */
  name: string;
  /** User id of the owner, who is also a member. */
  ownerId: number;
  /** Email address of the owner. */
  ownerEmail: string;
  /**
   * Who sees the members' sessions. `transparent`: every member sees all of them. `restricted`: a
   * plain member sees only their own; the owner, managers and ADLC trainers see those of the
   * members who have acknowledged the disclosure.
   */
  accessMode: TeamAccessMode;
  /** Time the team was created, ISO 8601. */
  createdAt: string;
}

export type M2mTeamRow = Awaited<
  ReturnType<TeamsService['listAllTeams']>
>[number];

export function toM2mTeam(row: M2mTeamRow): M2mTeam {
  return {
    id: row.id,
    name: row.name,
    ownerId: row.ownerId,
    ownerEmail: row.ownerEmail,
    accessMode: row.accessMode,
    createdAt: row.createdAt.toISOString(),
  };
}

function teamNotFound() {
  return m2mNotFound('team_not_found', 'There is no such team');
}

/** The team, or 404 `team_not_found`. */
export async function requireTeam(
  teams: TeamsService,
  teamId: number,
): Promise<M2mTeamRow> {
  const [team] = await teams.listAllTeams({ teamId, limit: 1 });
  if (team === undefined) throw teamNotFound();
  return team;
}

/**
 * The team, locked until the transaction of the call ends, or 404 `team_not_found`. Every changing
 * team call starts with it, so what it checks about the team stays true until its commit.
 */
export function lockTeam(
  teams: TeamsService,
  teamId: number,
): Promise<TeamRow> {
  return orNotFound(teamNotFound(), () => teams.lockTeam(teamId));
}

export type M2mTeamLinkRow = Awaited<
  ReturnType<TeamsService['listTeamLinks']>
>[number];

export function teamRepositoryNotFound() {
  return m2mNotFound(
    'repository_not_found',
    'The team has no such linked repository',
  );
}

/** The link of a repository to the team, or 404 `repository_not_found`. */
export async function requireTeamLink(
  teams: TeamsService,
  teamId: number,
  linkId: number,
): Promise<M2mTeamLinkRow> {
  const [link] = await teams.listTeamLinks(teamId, { linkId, limit: 1 });
  if (link === undefined) throw teamRepositoryNotFound();
  return link;
}
