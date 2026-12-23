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
import {
  SECRET_REPORT_EXAMPLE,
  SECRET_KEY_FILES_EXAMPLE,
  SECRET_OK_MARKS_EXAMPLE,
  SECRET_FILES_EXAMPLE,
  REPO_SECRET_PATTERNS_EXAMPLE,
  SESSION_SECRETS_EXAMPLE,
  TEAM_SECRET_AGGREGATES_EXAMPLE,
  TEAM_SECRET_PATTERNS_EXAMPLE,
} from './secret-audit.api-examples';
import { PatReadable } from '../pat/pat-readable.decorator';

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

  /**
   * Passwords, keys and tokens that were found in the transcripts of your sessions in a repository,
   * sub-agents included, each with every place it was found. Only secrets with at least one finding
   * that is not marked as OK are listed. Key files in git are not part of this report, they have
   * their own route.
   *
   * The answer never holds a found value, only a mask of it. Only your own sessions are searched,
   * also when you name the repository of another member with `teamId`. A repository or team you
   * have no access to is a 404.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. Needed when `repoId` is that of another
   * member. The team must have this repository, and you and that member must both be in the team,
   * otherwise the answer is a 404. The answer still covers only your own sessions in this
   * repository. Without it `repoId` must be one of yours.
   */
  @Get(':repoId/secrets/report')
  @PatReadable({
    summary: 'Secret audit report of a repository',
    tag: 'Secret audit',
    operationId: 'getSecretReport',
    example: SECRET_REPORT_EXAMPLE,
  })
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

  /**
   * Files with the name of a private key or certificate that `git status` showed as added, modified
   * or renamed during your sessions in a repository, so that they were about to be committed. Only
   * names are checked, never the content of a file. Files marked as OK are listed too, with
   * `ok: true`.
   *
   * Only your own sessions are searched, also when you name the repository of another member with
   * `teamId`. A repository or team you have no access to is a 404.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. Needed when `repoId` is that of another
   * member. The team must have this repository, and you and that member must both be in the team,
   * otherwise the answer is a 404. The answer still covers only your own sessions in this
   * repository. Without it `repoId` must be one of yours.
   */
  @Get(':repoId/secrets/key-files')
  @PatReadable({
    summary: 'Key files found by the secret audit of a repository',
    tag: 'Secret audit',
    operationId: 'getSecretKeyFiles',
    example: SECRET_KEY_FILES_EXAMPLE,
  })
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

  /**
   * The marks with which you declared findings to be harmless, newest first: those that cover a
   * finding of yours in this repository, and those that match no finding any more. Your marks for
   * other repositories are left out. Marks are personal, nobody else's are shown.
   *
   * A repository or team you have no access to is a 404.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. Needed when `repoId` is that of another
   * member. The team must have this repository, and you and that member must both be in the team,
   * otherwise the answer is a 404. The answer still covers only your own sessions in this
   * repository. Without it `repoId` must be one of yours.
   */
  @Get(':repoId/secrets/ok-marks')
  @PatReadable({
    summary: 'Findings of a repository marked as OK',
    tag: 'Secret audit',
    operationId: 'listSecretOkMarks',
    example: SECRET_OK_MARKS_EXAMPLE,
  })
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

  /**
   * Which files of a repository are known to hold secrets, and whether the repository is public.
   * When a session reads such a file, the secret audit reports it even if no value is recognised in
   * it.
   *
   * The settings belong to the owner of the repository entry; with `teamId` members of the team can
   * read them too. A repository or team you have no access to is a 404.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. Needed to read the settings of another member,
   * whose repository id is in `repoId`. The team must have this repository, and you and that member
   * must both be in the team, otherwise the answer is a 404. Without it `repoId` must be one of
   * yours.
   */
  @Get(':repoId/secret-files')
  @PatReadable({
    summary: 'Secret files settings of a repository',
    tag: 'Secret audit',
    example: SECRET_FILES_EXAMPLE,
  })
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

  /**
   * Regular expressions with which the secret audit finds the owner's own key formats in the
   * sessions of a repository, besides its built-in rules: the patterns of the repository and those
   * of its owner's teams. They hold no secret values.
   *
   * With `teamId` members of the team can read the patterns of a member's repository. A repository
   * or team you have no access to is a 404.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. Needed to read the settings of another member,
   * whose repository id is in `repoId`. The team must have this repository, and you and that member
   * must both be in the team, otherwise the answer is a 404. Without it `repoId` must be one of
   * yours.
   */
  @Get(':repoId/secret-patterns')
  @PatReadable({
    summary: 'Secret patterns of a repository',
    tag: 'Secret audit',
    operationId: 'listRepositorySecretPatterns',
    example: REPO_SECRET_PATTERNS_EXAMPLE,
  })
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

  /**
   * Every finding of the secret audit in one session and its sub-agents, oldest first, also those
   * marked as OK and key files in git. The answer never holds a found value, only a mask of it.
   *
   * Only for sessions you ran yourself: that of another user is a 404, also for the owner of a
   * team.
   */
  @Get(':sessionId/secrets')
  @PatReadable({
    summary: 'Secrets found in one of your sessions',
    tag: 'Secret audit',
    operationId: 'getSessionSecrets',
    example: SESSION_SECRETS_EXAMPLE,
  })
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

  /**
   * How many secrets the audit found in the sessions of a team's members in its repositories, by
   * rule and source. Numbers only: it tells nothing about single findings, their values or
   * sessions.
   *
   * In a team with restricted access only for its owner and managers; for other members, and for a
   * team you are not a member of, it is a 404. The numbers by person are only for the owner and
   * managers.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. You must be a member of the team.
   */
  @Get(':teamId/secrets/aggregates')
  @PatReadable({
    summary: 'Secret audit numbers of a team',
    tag: 'Secret audit',
    operationId: 'getTeamSecretAggregates',
    example: TEAM_SECRET_AGGREGATES_EXAMPLE,
  })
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

  /**
   * Regular expressions with which the secret audit finds a team's own key formats in the sessions
   * of its members, besides its built-in rules. They hold no secret values. Every member of the
   * team can read them; a team you are not a member of is a 404.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. You must be a member of the team.
   */
  @Get(':teamId/secret-patterns')
  @PatReadable({
    summary: 'Secret patterns of a team',
    tag: 'Secret audit',
    operationId: 'listTeamSecretPatterns',
    example: TEAM_SECRET_PATTERNS_EXAMPLE,
  })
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
