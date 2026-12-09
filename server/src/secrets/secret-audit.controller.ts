import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { TeamAccessGuard } from '../common/guards/team-access.guard';
import type { teams } from '../database/schema';
import {
  RepositoriesService,
  type AuthUser,
} from '../logs/repositories.service';
import { SecretAuditService } from './secret-audit.service';
import type {
  KeyFilesResponse,
  OkMarkRow,
  RepoSecretPatternsResponse,
  SecretFilesResponse,
  SecretReportResponse,
  SessionSecretsResponse,
  TeamPatternTestResponse,
  TeamSecretAggregatesResponse,
  TeamSecretPatternsResponse,
} from './secret-audit.types';
import { SecretPatternOwnerGuard } from './secret-pattern-owner.guard';
import { SecretRepoPatternsService } from './secret-repo-patterns.service';
import { SecretTeamService, testSecretPattern } from './secret-team.service';

type TeamRow = typeof teams.$inferSelect;

function checkTeamId(teamId: number | undefined): void {
  if (teamId !== undefined && teamId <= 0) {
    throw new BadRequestException('teamId must be a positive integer');
  }
}

/**
 * Repository routes of the secret audit (KB `secret-audit.md` › API). Access is
 * `assertRepoAccess` (404, never 403); with `?teamId` a team member reaches a teammate's
 * repository row, but every detail still comes from the caller's own sessions of its URL.
 * The secret-file PUT / DELETE are owner-only, like the repo Settings PUT.
 */
@Controller('api/v1/repositories')
@UseGuards(SessionAuthGuard)
export class SecretRepoController {
  constructor(
    private readonly repositoriesService: RepositoriesService,
    private readonly secretAudit: SecretAuditService,
    private readonly repoPatterns: SecretRepoPatternsService,
  ) {}

  @Get(':repoId/secrets/report')
  async report(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<SecretReportResponse> {
    checkTeamId(teamId);
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(
      user,
      repoId,
      teamId,
    );
    return this.secretAudit.report(user.id, repo);
  }

  @Get(':repoId/secrets/key-files')
  async keyFiles(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<KeyFilesResponse> {
    checkTeamId(teamId);
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(
      user,
      repoId,
      teamId,
    );
    return this.secretAudit.keyFiles(user.id, repo);
  }

  @Get(':repoId/secrets/ok-marks')
  async listOkMarks(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<OkMarkRow[]> {
    checkTeamId(teamId);
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(
      user,
      repoId,
      teamId,
    );
    return this.secretAudit.listOkMarks(user.id, repo);
  }

  @Post(':repoId/secrets/ok-marks')
  @HttpCode(201)
  async addOkMark(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Body() body: unknown,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<{ id: number }> {
    checkTeamId(teamId);
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(
      user,
      repoId,
      teamId,
    );
    return this.secretAudit.addOkMark(user.id, repo, body);
  }

  @Delete(':repoId/secrets/ok-marks/:markId')
  @HttpCode(204)
  async deleteOkMark(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Param('markId', ParseIntPipe) markId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<void> {
    checkTeamId(teamId);
    const user = req.user as AuthUser;
    await this.repositoriesService.assertRepoAccess(user, repoId, teamId);
    await this.secretAudit.deleteOkMark(user.id, markId);
  }

  @Get(':repoId/secret-files')
  async getSecretFiles(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<SecretFilesResponse> {
    checkTeamId(teamId);
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(
      user,
      repoId,
      teamId,
    );
    return this.secretAudit.getSecretFiles(user.id, repo);
  }

  @Put(':repoId/secret-files')
  async putSecretFiles(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Body() body: unknown,
  ): Promise<SecretFilesResponse> {
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(user, repoId);
    return this.secretAudit.putSecretFiles(user.id, repo, body);
  }

  /** Owner-only: `{ isPublic: true | false | null }` (null = use the automatic check). */
  @Put(':repoId/secret-visibility')
  async putVisibility(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Body() body: unknown,
  ): Promise<SecretFilesResponse> {
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(user, repoId);
    return this.secretAudit.putVisibility(user.id, repo, body);
  }

  @Delete(':repoId/secret-files')
  @HttpCode(204)
  async deleteSecretFiles(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
  ): Promise<void> {
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(user, repoId);
    await this.secretAudit.deleteSecretFiles(repo);
  }

  // --- repository secret patterns (2026-12-08 secret-settings-layout) ---
  // GET: anyone with repository access (team members read-only); writes: the owner only.
  // `secret-patterns/test` is declared before `:patternId`.

  @Get(':repoId/secret-patterns')
  async listRepoPatterns(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<RepoSecretPatternsResponse> {
    checkTeamId(teamId);
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(
      user,
      repoId,
      teamId,
    );
    return this.repoPatterns.list(user.id, repo);
  }

  @Post(':repoId/secret-patterns/test')
  @HttpCode(200)
  async testRepoPattern(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Body() body: unknown,
  ): Promise<TeamPatternTestResponse> {
    const user = req.user as AuthUser;
    await this.repositoriesService.assertRepoAccess(user, repoId);
    return testSecretPattern(body);
  }

  @Post(':repoId/secret-patterns')
  @HttpCode(201)
  async createRepoPattern(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Body() body: unknown,
  ): Promise<{ id: number }> {
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(user, repoId);
    return this.repoPatterns.create(repo, body);
  }

  @Put(':repoId/secret-patterns/:patternId')
  async updateRepoPattern(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Param('patternId', ParseIntPipe) patternId: number,
    @Body() body: unknown,
  ): Promise<{ id: number }> {
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(user, repoId);
    return this.repoPatterns.update(repo, patternId, body);
  }

  @Delete(':repoId/secret-patterns/:patternId')
  @HttpCode(204)
  async deleteRepoPattern(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Param('patternId', ParseIntPipe) patternId: number,
  ): Promise<void> {
    const user = req.user as AuthUser;
    const repo = await this.repositoriesService.assertRepoAccess(user, repoId);
    await this.repoPatterns.remove(repo, patternId);
  }
}

/** `GET /sessions/:sessionId/secrets`: the session owner only (404 for anyone else). */
@Controller('api/v1/sessions')
@UseGuards(SessionAuthGuard)
export class SecretSessionController {
  constructor(private readonly secretAudit: SecretAuditService) {}

  @Get(':sessionId/secrets')
  sessionSecrets(
    @Req() req: Request,
    @Param('sessionId') sessionId: string,
  ): Promise<SessionSecretsResponse> {
    const user = req.user as AuthUser;
    return this.secretAudit.sessionSecrets(user.id, sessionId);
  }
}

/**
 * Team routes of the secret audit: aggregates (current members of a `transparent` team; the
 * owner and managers in both modes, also per person) and the team's secret patterns (members
 * read, the owner and managers write).
 * `secret-patterns/test` is declared before `:patternId`.
 */
@Controller('api/v1/teams')
@UseGuards(SessionAuthGuard)
export class SecretTeamController {
  constructor(
    private readonly secretTeam: SecretTeamService,
    private readonly repositoriesService: RepositoriesService,
  ) {}

  @Get(':teamId/secrets/aggregates')
  @UseGuards(TeamAccessGuard)
  async aggregates(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
  ): Promise<TeamSecretAggregatesResponse> {
    const user = req.user as AuthUser;
    const team = (req as Request & { team: TeamRow }).team;
    const canSeeTeam =
      team.ownerId === user.id ||
      (await this.repositoriesService.isTeamOwnerOrManager(teamId, user.id));
    return this.secretTeam.aggregates(teamId, team.accessMode, canSeeTeam);
  }

  @Get(':teamId/secret-patterns')
  @UseGuards(TeamAccessGuard)
  listPatterns(
    @Param('teamId', ParseIntPipe) teamId: number,
  ): Promise<TeamSecretPatternsResponse> {
    return this.secretTeam.listPatterns(teamId);
  }

  @Post(':teamId/secret-patterns/test')
  @HttpCode(200)
  @UseGuards(SecretPatternOwnerGuard)
  testPattern(
    @Param('teamId', ParseIntPipe) _teamId: number,
    @Body() body: unknown,
  ): TeamPatternTestResponse {
    return this.secretTeam.testPattern(body);
  }

  @Post(':teamId/secret-patterns')
  @HttpCode(201)
  @UseGuards(SecretPatternOwnerGuard)
  createPattern(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Body() body: unknown,
  ): Promise<{ id: number; version: number }> {
    const user = req.user as AuthUser;
    return this.secretTeam.createPattern(teamId, user.id, body);
  }

  @Put(':teamId/secret-patterns/:patternId')
  @UseGuards(SecretPatternOwnerGuard)
  updatePattern(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('patternId', ParseIntPipe) patternId: number,
    @Body() body: unknown,
  ): Promise<{ id: number; version: number }> {
    return this.secretTeam.updatePattern(teamId, patternId, body);
  }

  @Delete(':teamId/secret-patterns/:patternId')
  @HttpCode(204)
  @UseGuards(SecretPatternOwnerGuard)
  async deletePattern(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('patternId', ParseIntPipe) patternId: number,
  ): Promise<void> {
    await this.secretTeam.deletePattern(teamId, patternId);
  }
}
