import { Injectable } from '@nestjs/common';
import { AdminService } from '../admin/admin.service';
import type { BudgetScope } from '../logs/budgets/budget-scope';
import {
  RepositoriesService,
  type RepositoryRow,
} from '../logs/repositories.service';
import type { ToolMonitorConfigOwner } from '../logs/tool-monitoring/tool-monitor-config.service';
import { TeamsService } from '../teams/teams.service';
import type { M2mRequest } from './m2m-auth.middleware';
import { m2mNotFound } from './m2m-errors';
import { lockTeam, requireTeam, requireTeamLink } from './m2m-team';
import { requireAccount } from './m2m-user';
import { M2mWriteService } from './m2m-write.service';

/** What a group of settings belongs to: a team, a team's repository or a user's repository. */
export interface M2mSettingLevel {
  /** Names it in the log, e.g. `Payments → https://github.com/acme/api`. */
  label: string;
  budgetScope: BudgetScope;
}

/** A level that is one repository. */
export interface M2mRepositoryLevel extends M2mSettingLevel {
  toolMonitoring: ToolMonitorConfigOwner;
  /** The owner of the team or repository: M2M sees what this user sees in the UI. */
  viewerId: number;
}

/**
 * Finds a level, or answers 404. With `lockFor`, the request of a changing call, it also locks the
 * level until the transaction ends, so equal calls run one after another, and names it in the record
 * of a failure.
 */
export type OpenLevel<Level> = (lockFor?: M2mRequest) => Promise<Level>;

@Injectable()
export class M2mSettingLevelsService {
  constructor(
    private readonly admin: AdminService,
    private readonly teams: TeamsService,
    private readonly repositories: RepositoriesService,
    private readonly writes: M2mWriteService,
  ) {}

  team(teamId: number): OpenLevel<M2mSettingLevel> {
    return async (lockFor) => {
      const { name } = await this.findTeam(teamId, lockFor);
      return { label: name, budgetScope: { kind: 'team', teamId } };
    };
  }

  /** `linkId` is the id of the link: nobody needs to have uploaded the repository. */
  teamRepository(
    teamId: number,
    linkId: number,
  ): OpenLevel<M2mRepositoryLevel & { repoUrl: string }> {
    return async (lockFor) => {
      const { name, ownerId } = await this.findTeam(teamId, lockFor);
      const { repoUrl } = await requireTeamLink(this.teams, teamId, linkId);
      const label = `${name} → ${repoUrl}`;
      if (lockFor) this.writes.setTarget(lockFor, label);
      return {
        label,
        repoUrl,
        viewerId: ownerId,
        budgetScope: { kind: 'team-repo', teamId, repoUrl },
        toolMonitoring: { level: 'team', teamId, repoUrl },
      };
    };
  }

  userRepository(
    userId: number,
    repoId: number,
  ): OpenLevel<M2mRepositoryLevel & { repo: RepositoryRow }> {
    return async (lockFor) => {
      const { email } = await requireAccount(this.admin, userId);
      if (lockFor) this.writes.setTarget(lockFor, email);
      const repo = await this.repositories.findPersonalRepo(userId, repoId, {
        lock: lockFor !== undefined,
      });
      if (repo === null) {
        throw m2mNotFound(
          'repository_not_found',
          'The user has no such repository',
        );
      }
      const { repoUrl } = repo;
      const label = `${email} → ${repoUrl}`;
      if (lockFor) this.writes.setTarget(lockFor, label);
      return {
        label,
        repo,
        viewerId: userId,
        budgetScope: { kind: 'repo', userId, repoUrl },
        toolMonitoring: { level: 'personal', userId, repoId, repoUrl },
      };
    };
  }

  private async findTeam(
    teamId: number,
    lockFor: M2mRequest | undefined,
  ): Promise<{ name: string; ownerId: number }> {
    if (lockFor === undefined) return requireTeam(this.teams, teamId);
    const team = await lockTeam(this.teams, teamId);
    this.writes.setTarget(lockFor, team.name);
    return team;
  }
}
