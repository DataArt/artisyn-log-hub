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
import type { TeamSecretPatternSet } from '../secrets/secret-audit.types';
import { SecretTeamService } from '../secrets/secret-team.service';
import type { M2mBudgetBody, M2mSecretPatternBody } from './dto/m2m-settings';
import { M2mAction } from './m2m-actions';
import type { M2mRequest } from './m2m-auth.middleware';
import { M2mBudgetsService, type M2mBudgets } from './m2m-budgets.service';
import { M2mCallerGuard } from './m2m-caller.guard';
import { M2mJsonBodyPipe } from './m2m-json-body.pipe';
import { M2mIdPipe } from './m2m-paging';
import {
  M2mSecretPatternsService,
  type M2mPatternSet,
} from './m2m-secret-patterns.service';
import {
  M2mSettingLevelsService,
  type OpenLevel,
} from './m2m-setting-levels.service';

export interface M2mSavedTeamPattern {
  /** Id of the pattern. */
  id: number;
  /** Version of the team's patterns after the call. */
  version: number;
}

/** Settings that apply to a whole team. */
@Controller('api/m2m/v1/teams/:teamId')
@UseGuards(M2mCallerGuard)
export class M2mTeamSettingsController {
  constructor(
    private readonly levels: M2mSettingLevelsService,
    private readonly budgets: M2mBudgetsService,
    private readonly patterns: M2mSecretPatternsService,
    private readonly secretTeam: SecretTeamService,
  ) {}

  /**
   * Lists the budgets for the sessions of the team's members in all its repositories. Budgets of a
   * single repository are left out, and so is the money spent. 404 `team_not_found`.
   *
   * @param teamId Id of the team.
   */
  @Get('budgets')
  @M2mAction('budget.list')
  listBudgets(@Param('teamId', M2mIdPipe) teamId: number): Promise<M2mBudgets> {
    return this.budgets.list(this.levels.team(teamId));
  }

  /**
   * Creates a budget for all repositories of the team. 409 `budget_exists` with the budget in
   * `existing` when the team has one for this period length; nothing is changed. 404
   * `team_not_found`.
   *
   * @param teamId Id of the team.
   */
  @Post('budgets')
  @M2mAction('budget.create')
  createBudget(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Body(M2mJsonBodyPipe) body: M2mBudgetBody,
  ): Promise<BudgetDto> {
    return this.budgets.create(req, this.levels.team(teamId), body);
  }

  /**
   * Replaces all fields of a budget of the team. Values equal to the stored ones change nothing.
   *
   * 404 `team_not_found` or `budget_not_found`. 409 `budget_exists` with the other budget in
   * `existing` when the team has one for the new period length.
   *
   * @param teamId Id of the team.
   * @param budgetId Id of the budget, from the list of the team's budgets.
   */
  @Put('budgets/:budgetId')
  @M2mAction('budget.update')
  updateBudget(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('budgetId', M2mIdPipe) budgetId: number,
    @Body(M2mJsonBodyPipe) body: M2mBudgetBody,
  ): Promise<BudgetDto> {
    return this.budgets.update(req, this.levels.team(teamId), budgetId, body);
  }

  /**
   * Deletes a budget of the team. Its event log stays. 404 `team_not_found` or `budget_not_found`.
   *
   * @param teamId Id of the team.
   * @param budgetId Id of the budget, from the list of the team's budgets.
   */
  @Delete('budgets/:budgetId')
  @HttpCode(204)
  @M2mAction('budget.delete')
  deleteBudget(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('budgetId', M2mIdPipe) budgetId: number,
  ): Promise<void> {
    return this.budgets.remove(req, this.levels.team(teamId), budgetId);
  }

  /**
   * Returns the team's own secret patterns. The scan looks for them, besides the built-in ones, in
   * the transcripts of the members' sessions in the team's repositories. 404 `team_not_found`.
   *
   * @param teamId Id of the team.
   */
  @Get('secret-patterns')
  @M2mAction('secret-pattern.list')
  async listPatterns(
    @Param('teamId', M2mIdPipe) teamId: number,
  ): Promise<TeamSecretPatternSet> {
    await this.levels.team(teamId)();
    return this.secretTeam.loadPatternSet(teamId);
  }

  /**
   * Creates a secret pattern of the team and has the transcripts concerned scanned again.
   *
   * 400 `validation_failed` when the regular expression is not allowed or an example does not
   * behave as stated; `results` then has the outcome of every example, as far as they were run. 409
   * `pattern_exists` with the pattern in `existing` when the name is taken. 404 `team_not_found`.
   *
   * @param teamId Id of the team.
   */
  @Post('secret-patterns')
  @M2mAction('secret-pattern.create')
  createPattern(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Body(M2mJsonBodyPipe) body: M2mSecretPatternBody,
  ): Promise<M2mSavedTeamPattern> {
    return this.patterns.create(req, this.patternSet(teamId), body);
  }

  /**
   * Replaces all fields of a secret pattern of the team, turns it on again if the scan had disabled
   * it, and has the transcripts concerned scanned again. Values equal to those of an enabled
   * pattern change nothing.
   *
   * 400 as for a new pattern. 404 `team_not_found` or `pattern_not_found`. 409 `pattern_exists` with
   * the other pattern in `existing` when the new name is taken.
   *
   * @param teamId Id of the team.
   * @param patternId Id of the pattern, from the list of the team's patterns.
   */
  @Put('secret-patterns/:patternId')
  @M2mAction('secret-pattern.update')
  updatePattern(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('patternId', M2mIdPipe) patternId: number,
    @Body(M2mJsonBodyPipe) body: M2mSecretPatternBody,
  ): Promise<M2mSavedTeamPattern> {
    return this.patterns.update(req, this.patternSet(teamId), patternId, body);
  }

  /**
   * Deletes a secret pattern of the team and has the transcripts concerned scanned again, which
   * removes what only this pattern found. 404 `team_not_found` or `pattern_not_found`.
   *
   * @param teamId Id of the team.
   * @param patternId Id of the pattern, from the list of the team's patterns.
   */
  @Delete('secret-patterns/:patternId')
  @HttpCode(204)
  @M2mAction('secret-pattern.delete')
  deletePattern(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('patternId', M2mIdPipe) patternId: number,
  ): Promise<void> {
    return this.patterns.remove(req, this.patternSet(teamId), patternId);
  }

  private patternSet(
    teamId: number,
  ): OpenLevel<M2mPatternSet<M2mSavedTeamPattern>> {
    const team = this.levels.team(teamId);
    const service = this.secretTeam;
    return async (lockFor) => {
      const { label } = await team(lockFor);
      return {
        label,
        list: async () => (await service.loadPatternSet(teamId)).patterns,
        create: (body) => service.createPattern(teamId, null, body),
        update: (id, body) => service.updatePattern(teamId, id, body),
        remove: (id) => service.deletePattern(teamId, id),
        unchanged: async (id) => {
          const { version } = await service.loadPatternSet(teamId);
          return { id, version };
        },
      };
    };
  }
}
