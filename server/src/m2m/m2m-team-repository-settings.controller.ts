import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { BudgetDto } from '../logs/budgets/budgets.types';
import {
  RepositoriesService,
  type RepoSettingsResponse,
} from '../logs/repositories.service';
import {
  TeamSessionRulesService,
  type SessionRules,
} from '../logs/session-rules/team-session-rules.service';
import { TeamRepoRecomputeService } from '../teams/team-repo-recompute.service';
import type {
  M2mBudgetBody,
  M2mRepositorySettingsBody,
  M2mSessionRulesBody,
  M2mToolMonitoringBody,
} from './dto/m2m-settings';
import { M2mAction } from './m2m-actions';
import type { M2mRequest } from './m2m-auth.middleware';
import { M2mBudgetsService, type M2mBudgets } from './m2m-budgets.service';
import { M2mCallerGuard } from './m2m-caller.guard';
import { orNotFound } from './m2m-errors';
import { M2mJsonBodyPipe } from './m2m-json-body.pipe';
import { M2mIdPipe } from './m2m-paging';
import {
  parseRepositorySettingsBody,
  repositorySettingsTarget,
} from './m2m-repository-settings';
import { M2mSettingLevelsService } from './m2m-setting-levels.service';
import { teamRepositoryNotFound } from './m2m-team';
import {
  M2mToolMonitoringService,
  type M2mToolMonitoring,
} from './m2m-tool-monitoring.service';
import { M2mWriteService } from './m2m-write.service';

/** A team's settings of one linked repository. Nobody needs to have uploaded a session for it. */
@Controller('api/m2m/v1/teams/:teamId/repositories/:id')
@UseGuards(M2mCallerGuard)
export class M2mTeamRepositorySettingsController {
  constructor(
    private readonly levels: M2mSettingLevelsService,
    private readonly repositories: RepositoriesService,
    private readonly teamRepoRecompute: TeamRepoRecomputeService,
    private readonly sessionRules: TeamSessionRulesService,
    private readonly toolMonitoring: M2mToolMonitoringService,
    private readonly budgets: M2mBudgetsService,
    private readonly writes: M2mWriteService,
  ) {}

  /**
   * Returns the team's settings of the repository: file categories, the cache-creation threshold,
   * the cost advisor and session attributes. `userConfig` is always null and `canEditTeamConfig`
   * always true. 404 `team_not_found` or `repository_not_found`.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   */
  @Get('settings')
  @M2mAction('repository-settings.read')
  async readSettings(
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
  ): Promise<RepoSettingsResponse> {
    const { repoUrl } = await this.levels.teamRepository(teamId, id)();
    return this.repositories.getTeamRepoSettings(teamId, repoUrl);
  }

  /**
   * Replaces the team's settings of the repository, or deletes them with `null`, so that the
   * defaults apply. A change makes the server recalculate the team's statistics of the repository in
   * the background; `recomputePending` in the list of repositories tells when it is done. Equal
   * settings change nothing.
   *
   * 400 for invalid settings. 404 `team_not_found` or `repository_not_found`.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   */
  @Put('settings')
  @M2mAction('repository-settings.update')
  saveSettings(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
    @Body(M2mJsonBodyPipe) body: M2mRepositorySettingsBody,
  ): Promise<RepoSettingsResponse> {
    const open = this.levels.teamRepository(teamId, id);
    return this.writes.run(req, 'repository-settings.update', async () => {
      const { label, repoUrl } = await open(req);
      const config = parseRepositorySettingsBody(body);
      const changed = await this.repositories.storeTeamConfig(
        teamId,
        repoUrl,
        config,
      );
      if (changed) await this.teamRepoRecompute.enqueue(id);
      return {
        result: await this.repositories.getTeamRepoSettings(teamId, repoUrl),
        target: repositorySettingsTarget(label, config),
        changed,
      };
    });
  }

  /**
   * Returns which sessions of the repository the team sees: a policy and rules on session tags.
   * `status` is `applying` while the existing sessions are checked after a change; until then the team
   * does not see the unchecked ones. 404 `team_not_found` or `repository_not_found`.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   */
  @Get('session-rules')
  @M2mAction('session-rules.read')
  async readSessionRules(
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
  ): Promise<SessionRules> {
    await this.levels.teamRepository(teamId, id)();
    return orNotFound(teamRepositoryNotFound(), () =>
      this.sessionRules.read(id),
    );
  }

  /**
   * Replaces the policy and all rules. After a change the server checks the existing sessions in the
   * background. An equal policy with equal rules changes nothing.
   *
   * 400 for an invalid body; for an invalid expression `ruleIndex` is its place in `rules` and
   * `position` the character, both counted from 0. 404 `team_not_found` or `repository_not_found`.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   */
  @Put('session-rules')
  @M2mAction('session-rules.update')
  saveSessionRules(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
    @Body(M2mJsonBodyPipe) body: M2mSessionRulesBody,
  ): Promise<SessionRules> {
    const open = this.levels.teamRepository(teamId, id);
    return this.writes.run(req, 'session-rules.update', async () => {
      const { label } = await open(req);
      const { value, changed } = await orNotFound(
        teamRepositoryNotFound(),
        () => this.sessionRules.save(id, body),
      );
      const { defaultPolicy, rules } = value;
      const count = `${rules.length} rule${rules.length === 1 ? '' : 's'}`;
      return {
        result: value,
        target: `${label} (${defaultPolicy} all, ${count})`,
        changed,
      };
    });
  }

  /**
   * Returns the command-line tools whose calls are recorded for the team's members in this
   * repository. What the hooks last reported is left out. 404 `team_not_found` or
   * `repository_not_found`.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   */
  @Get('tool-monitoring')
  @M2mAction('tool-monitoring.read')
  readToolMonitoring(
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
  ): Promise<M2mToolMonitoring> {
    return this.toolMonitoring.read(this.levels.teamRepository(teamId, id));
  }

  /**
   * Replaces the team's list of monitored tools. An equal list changes nothing.
   *
   * 400 for an invalid list, with the place in `field` and the reason in `code`. 404
   * `team_not_found` or `repository_not_found`.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   */
  @Put('tool-monitoring')
  @M2mAction('tool-monitoring.update')
  saveToolMonitoring(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
    @Body(M2mJsonBodyPipe) body: M2mToolMonitoringBody,
  ): Promise<M2mToolMonitoring> {
    const open = this.levels.teamRepository(teamId, id);
    return this.toolMonitoring.save(req, open, body);
  }

  /**
   * Lists the budgets for the sessions of the team's members in this repository. The money spent
   * is left out. 404 `team_not_found` or `repository_not_found`.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   */
  @Get('budgets')
  @M2mAction('budget.list')
  listBudgets(
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
  ): Promise<M2mBudgets> {
    return this.budgets.list(this.levels.teamRepository(teamId, id));
  }

  /**
   * Creates a budget of the team for this repository. 409 `budget_exists` with the budget in
   * `existing` when there is one for this period length; nothing is changed. 404 `team_not_found` or
   * `repository_not_found`.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   */
  @Post('budgets')
  @M2mAction('budget.create')
  createBudget(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
    @Body(M2mJsonBodyPipe) body: M2mBudgetBody,
  ): Promise<BudgetDto> {
    const open = this.levels.teamRepository(teamId, id);
    return this.budgets.create(req, open, body);
  }

  /**
   * Replaces all fields of a budget of the team for this repository. Values equal to the stored
   * ones change nothing.
   *
   * 404 `team_not_found`, `repository_not_found` or `budget_not_found`. 409 `budget_exists` with the
   * other budget in `existing` when there is one for the new period length.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   * @param budgetId Id of the budget, from the list of the budgets of this repository.
   */
  @Put('budgets/:budgetId')
  @M2mAction('budget.update')
  updateBudget(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
    @Param('budgetId', M2mIdPipe) budgetId: number,
    @Body(M2mJsonBodyPipe) body: M2mBudgetBody,
  ): Promise<BudgetDto> {
    const open = this.levels.teamRepository(teamId, id);
    return this.budgets.update(req, open, budgetId, body);
  }

  /**
   * Deletes a budget of the team for this repository. Its event log stays. 404 `team_not_found`,
   * `repository_not_found` or `budget_not_found`.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   * @param budgetId Id of the budget, from the list of the budgets of this repository.
   */
  @Delete('budgets/:budgetId')
  @HttpCode(204)
  @M2mAction('budget.delete')
  deleteBudget(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
    @Param('budgetId', M2mIdPipe) budgetId: number,
  ): Promise<void> {
    const open = this.levels.teamRepository(teamId, id);
    return this.budgets.remove(req, open, budgetId);
  }
}
