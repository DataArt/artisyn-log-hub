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
  type RepositoryRow,
} from '../logs/repositories.service';
import {
  SecretAuditService,
  parseSecretFilesInput,
} from '../secrets/secret-audit.service';
import type {
  RepoSecretPatternsResponse,
  SecretFilesResponse,
} from '../secrets/secret-audit.types';
import { parseVisibilityInput } from '../secrets/secret-repo-exposure.sql';
import { SecretRepoPatternsService } from '../secrets/secret-repo-patterns.service';
import type {
  M2mBudgetBody,
  M2mRepositorySettingsBody,
  M2mSecretFilesBody,
  M2mSecretPatternBody,
  M2mSecretVisibilityBody,
  M2mToolMonitoringBody,
} from './dto/m2m-settings';
import { M2mAction } from './m2m-actions';
import type { M2mRequest } from './m2m-auth.middleware';
import { M2mBudgetsService, type M2mBudgets } from './m2m-budgets.service';
import { M2mCallerGuard } from './m2m-caller.guard';
import { M2mJsonBodyPipe } from './m2m-json-body.pipe';
import { M2mIdPipe } from './m2m-paging';
import {
  parseRepositorySettingsBody,
  repositorySettingsTarget,
} from './m2m-repository-settings';
import {
  M2mSecretPatternsService,
  type M2mPatternSet,
} from './m2m-secret-patterns.service';
import {
  M2mSettingLevelsService,
  type OpenLevel,
} from './m2m-setting-levels.service';
import {
  M2mToolMonitoringService,
  type M2mToolMonitoring,
} from './m2m-tool-monitoring.service';
import { M2mWriteService } from './m2m-write.service';

export interface M2mSavedRepositoryPattern {
  /** Id of the pattern. */
  id: number;
}

export type M2mSecretFiles = Pick<
  SecretFilesResponse,
  'patterns' | 'source' | 'visibility' | 'canEdit'
>;

/** The settings of a user's own repository. */
@Controller('api/m2m/v1/users/:userId/repositories/:repoId')
@UseGuards(M2mCallerGuard)
export class M2mUserRepositorySettingsController {
  constructor(
    private readonly levels: M2mSettingLevelsService,
    private readonly repositories: RepositoriesService,
    private readonly toolMonitoring: M2mToolMonitoringService,
    private readonly budgets: M2mBudgetsService,
    private readonly patterns: M2mSecretPatternsService,
    private readonly secretAudit: SecretAuditService,
    private readonly repoPatterns: SecretRepoPatternsService,
    private readonly writes: M2mWriteService,
  ) {}

  /**
   * Returns the settings of the repository as its owner sees them: the user's own ones and those of
   * the user's team that links it, with the ones in force. 404 `user_not_found` or
   * `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Get('settings')
  @M2mAction('repository-settings.read')
  async readSettings(
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
  ): Promise<RepoSettingsResponse> {
    await this.levels.userRepository(userId, repoId)();
    return this.repositories.getRepoSettings(userId, repoId);
  }

  /**
   * Replaces the user's own settings of the repository, or deletes them with `null`, so that those
   * of the user's team or the defaults apply. The team's settings are not changed. A change is
   * answered only after the user's statistics of the repository are recalculated, which can take
   * long when it has many sessions. Equal settings change nothing.
   *
   * 400 for invalid settings. 404 `user_not_found` or `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Put('settings')
  @M2mAction('repository-settings.update')
  saveSettings(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
    @Body(M2mJsonBodyPipe) body: M2mRepositorySettingsBody,
  ): Promise<RepoSettingsResponse> {
    const open = this.levels.userRepository(userId, repoId);
    return this.writes.run(req, 'repository-settings.update', async () => {
      const { label } = await open(req);
      const config = parseRepositorySettingsBody(body);
      const changed = await this.repositories.storeUserConfig(
        userId,
        repoId,
        config,
      );
      return {
        result: await this.repositories.getRepoSettings(userId, repoId),
        target: repositorySettingsTarget(label, config),
        changed,
      };
    });
  }

  /**
   * Returns the command-line tools whose calls are recorded for the user in this repository by the
   * user's own list. The lists of the user's teams apply too and are not included. What the hook
   * last reported is left out. 404 `user_not_found` or `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Get('tool-monitoring')
  @M2mAction('tool-monitoring.read')
  readToolMonitoring(
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
  ): Promise<M2mToolMonitoring> {
    return this.toolMonitoring.read(this.levels.userRepository(userId, repoId));
  }

  /**
   * Replaces the user's own list of monitored tools. An equal list changes nothing.
   *
   * 400 for an invalid list, with the place in `field` and the reason in `code`. 404
   * `user_not_found` or `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Put('tool-monitoring')
  @M2mAction('tool-monitoring.update')
  saveToolMonitoring(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
    @Body(M2mJsonBodyPipe) body: M2mToolMonitoringBody,
  ): Promise<M2mToolMonitoring> {
    const open = this.levels.userRepository(userId, repoId);
    return this.toolMonitoring.save(req, open, body);
  }

  /**
   * Lists the user's own budgets for this repository. Budgets of teams are left out, and so is the
   * money spent. 404 `user_not_found` or `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Get('budgets')
  @M2mAction('budget.list')
  listBudgets(
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
  ): Promise<M2mBudgets> {
    return this.budgets.list(this.levels.userRepository(userId, repoId));
  }

  /**
   * Creates a budget for the user's own sessions in this repository. 409 `budget_exists` with the
   * budget in `existing` when there is one for this period length; nothing is changed. 404
   * `user_not_found` or `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Post('budgets')
  @M2mAction('budget.create')
  createBudget(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
    @Body(M2mJsonBodyPipe) body: M2mBudgetBody,
  ): Promise<BudgetDto> {
    const open = this.levels.userRepository(userId, repoId);
    return this.budgets.create(req, open, body);
  }

  /**
   * Replaces all fields of the user's budget for this repository. Values equal to the stored ones
   * change nothing.
   *
   * 404 `user_not_found`, `repository_not_found` or `budget_not_found`. 409 `budget_exists` with the
   * other budget in `existing` when there is one for the new period length.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   * @param budgetId Id of the budget, from the list of the budgets of this repository.
   */
  @Put('budgets/:budgetId')
  @M2mAction('budget.update')
  updateBudget(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
    @Param('budgetId', M2mIdPipe) budgetId: number,
    @Body(M2mJsonBodyPipe) body: M2mBudgetBody,
  ): Promise<BudgetDto> {
    const open = this.levels.userRepository(userId, repoId);
    return this.budgets.update(req, open, budgetId, body);
  }

  /**
   * Deletes the user's budget for this repository. Its event log stays. 404 `user_not_found`,
   * `repository_not_found` or `budget_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   * @param budgetId Id of the budget, from the list of the budgets of this repository.
   */
  @Delete('budgets/:budgetId')
  @HttpCode(204)
  @M2mAction('budget.delete')
  deleteBudget(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
    @Param('budgetId', M2mIdPipe) budgetId: number,
  ): Promise<void> {
    const open = this.levels.userRepository(userId, repoId);
    return this.budgets.remove(req, open, budgetId);
  }

  /**
   * Returns the repository's own secret patterns and those of the user's teams that link it. The
   * scan looks for both, besides the built-in ones, in the transcripts of the user's sessions in
   * this repository. 404 `user_not_found` or `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Get('secret-patterns')
  @M2mAction('secret-pattern.list')
  async listPatterns(
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
  ): Promise<RepoSecretPatternsResponse> {
    const { repo } = await this.levels.userRepository(userId, repoId)();
    return this.repoPatterns.list(userId, repo);
  }

  /**
   * Creates a secret pattern of the repository and has the user's transcripts in it scanned again.
   *
   * 400 `validation_failed` when the regular expression is not allowed or an example does not
   * behave as stated; `results` then has the outcome of every example, as far as they were run. 409
   * `pattern_exists` with the pattern in `existing` when the repository has one with this name. 404
   * `user_not_found` or `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Post('secret-patterns')
  @M2mAction('secret-pattern.create')
  createPattern(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
    @Body(M2mJsonBodyPipe) body: M2mSecretPatternBody,
  ): Promise<M2mSavedRepositoryPattern> {
    return this.patterns.create(req, this.patternSet(userId, repoId), body);
  }

  /**
   * Replaces all fields of a secret pattern of the repository, turns it on again if the scan had
   * disabled it, and has the user's transcripts in it scanned again. Values equal to those of an
   * enabled pattern change nothing.
   *
   * 400 as for a new pattern. 404 `user_not_found`, `repository_not_found` or `pattern_not_found`,
   * the last one also for a pattern of a team. 409 `pattern_exists` with the other pattern in
   * `existing` when the new name is taken.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   * @param patternId Id of the pattern, from `patterns` in the list of the repository's patterns.
   */
  @Put('secret-patterns/:patternId')
  @M2mAction('secret-pattern.update')
  updatePattern(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
    @Param('patternId', M2mIdPipe) patternId: number,
    @Body(M2mJsonBodyPipe) body: M2mSecretPatternBody,
  ): Promise<M2mSavedRepositoryPattern> {
    const open = this.patternSet(userId, repoId);
    return this.patterns.update(req, open, patternId, body);
  }

  /**
   * Deletes a secret pattern of the repository and has the user's transcripts in it scanned again,
   * which removes what only this pattern found. 404 `user_not_found`, `repository_not_found` or
   * `pattern_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   * @param patternId Id of the pattern, from `patterns` in the list of the repository's patterns.
   */
  @Delete('secret-patterns/:patternId')
  @HttpCode(204)
  @M2mAction('secret-pattern.delete')
  deletePattern(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
    @Param('patternId', M2mIdPipe) patternId: number,
  ): Promise<void> {
    const open = this.patternSet(userId, repoId);
    return this.patterns.remove(req, open, patternId);
  }

  /**
   * Returns the files of the repository that hold secrets, so that the scan reports when the agent
   * reads one of them, and whether the repository is public. The session a default list was taken
   * from and the hook version are left out. 404 `user_not_found` or `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Get('secret-files')
  @M2mAction('secret-files.read')
  async readSecretFiles(
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
  ): Promise<M2mSecretFiles> {
    const { repo } = await this.levels.userRepository(userId, repoId)();
    return this.loadSecretFiles(repo);
  }

  /**
   * Replaces the list of secret files, also a default one, and has the user's transcripts in the
   * repository scanned again. A list equal to the saved one changes nothing.
   *
   * 400 for an invalid list. 404 `user_not_found` or `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Put('secret-files')
  @M2mAction('secret-files.update')
  saveSecretFiles(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
    @Body(M2mJsonBodyPipe) body: M2mSecretFilesBody,
  ): Promise<M2mSecretFiles> {
    const open = this.levels.userRepository(userId, repoId);
    return this.writes.run(req, 'secret-files.update', async () => {
      const { label, repo } = await open(req);
      const patterns = parseSecretFilesInput(body);
      const before = await this.loadSecretFiles(repo);
      const changed =
        before.source !== 'custom' ||
        before.patterns.length !== patterns.length ||
        before.patterns.some((pattern, i) => pattern !== patterns[i]);
      if (changed)
        await this.secretAudit.storeSecretFiles(repo, null, patterns);
      return {
        result: changed ? await this.loadSecretFiles(repo) : before,
        target: label,
        changed,
      };
    });
  }

  /**
   * Deletes the saved list of secret files, so that the default one applies again. Without a saved
   * list nothing changes, and the answer is the same. 404 `user_not_found` or
   * `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Delete('secret-files')
  @HttpCode(204)
  @M2mAction('secret-files.reset')
  resetSecretFiles(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
  ): Promise<void> {
    const open = this.levels.userRepository(userId, repoId);
    return this.writes.run(req, 'secret-files.reset', async () => {
      const { label, repo } = await open(req);
      const changed = await this.secretAudit.deleteSecretFiles(repo);
      return { result: undefined, target: label, changed };
    });
  }

  /**
   * States whether the repository is public, which makes a key file in it a critical finding. The
   * statement goes before the server's own check. The value already stored changes nothing.
   *
   * 400 when `isPublic` is missing or not true, false or null. 404 `user_not_found` or
   * `repository_not_found`.
   *
   * @param userId Id of the user.
   * @param repoId Id of the repository, from the list of the user's repositories.
   */
  @Put('secret-visibility')
  @M2mAction('secret-visibility.update')
  saveVisibility(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('repoId', M2mIdPipe) repoId: number,
    @Body(M2mJsonBodyPipe) body: M2mSecretVisibilityBody,
  ): Promise<M2mSecretFiles> {
    const open = this.levels.userRepository(userId, repoId);
    return this.writes.run(req, 'secret-visibility.update', async () => {
      const { label, repo } = await open(req);
      const isPublic = parseVisibilityInput(body);
      const changed = await this.secretAudit.storeVisibility(repo, isPublic);
      const stated =
        isPublic === null
          ? 'checked by the server'
          : isPublic
            ? 'public'
            : 'not public';
      return {
        result: await this.loadSecretFiles(repo),
        target: `${label} (${stated})`,
        changed,
      };
    });
  }

  private async loadSecretFiles(repo: RepositoryRow): Promise<M2mSecretFiles> {
    const { patterns, source, visibility, canEdit } =
      await this.secretAudit.getSecretFiles(repo.userId, repo);
    return { patterns, source, visibility, canEdit };
  }

  private patternSet(
    userId: number,
    repoId: number,
  ): OpenLevel<M2mPatternSet<M2mSavedRepositoryPattern>> {
    const repository = this.levels.userRepository(userId, repoId);
    const service = this.repoPatterns;
    return async (lockFor) => {
      const { label, repo } = await repository(lockFor);
      return {
        label,
        list: async () => (await service.list(userId, repo)).patterns,
        create: (body) => service.create(repo, body),
        update: (id, body) => service.update(repo, id, body),
        remove: (id) => service.remove(repo, id),
        unchanged: (id) => Promise.resolve({ id }),
      };
    };
  }
}
