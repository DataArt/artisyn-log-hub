import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { TeamsService } from '../teams/teams.service';
import { M2mRepoUrlDto } from './dto/m2m-repo-url.dto';
import { M2mAction } from './m2m-actions';
import type { M2mRequest } from './m2m-auth.middleware';
import { M2mCallerGuard } from './m2m-caller.guard';
import {
  M2mCursorPipe,
  M2mIdPipe,
  M2mLimitPipe,
  m2mPage,
  type M2mPage,
} from './m2m-paging';
import { remoteRepoUrl } from './m2m-repo-url';
import {
  lockTeam,
  requireTeam,
  requireTeamLink,
  teamRepositoryNotFound,
  type M2mTeamLinkRow,
} from './m2m-team';
import { M2mWriteService } from './m2m-write.service';

/** The link of a repository address to a team. */
export interface M2mTeamRepository {
  /** Id of the link. The same repository has another id in another team. */
  id: number;
  teamId: number;
  /**
   * Address in the stored form, `https://<host>/<path>` without credentials and `.git`, whichever
   * form was sent. A repository without a git remote, linked in the UI, is `<email>/<local path>`.
   */
  repoUrl: string;
  /** Time the repository was linked, ISO 8601. */
  addedAt: string;
  /** Whether the server is still recalculating the team's statistics of this repository. */
  recomputePending: boolean;
}

function toM2mTeamRepository(row: M2mTeamLinkRow): M2mTeamRepository {
  return {
    id: row.id,
    teamId: row.teamId,
    repoUrl: row.repoUrl,
    addedAt: row.addedAt.toISOString(),
    recomputePending: row.recomputePending,
  };
}

@Controller('api/m2m/v1/teams/:teamId/repositories')
@UseGuards(M2mCallerGuard)
export class M2mTeamRepositoriesController {
  constructor(
    private readonly teams: TeamsService,
    private readonly writes: M2mWriteService,
  ) {}

  /**
   * Lists the repositories linked to a team, the earliest link first. 404 `team_not_found`.
   *
   * @param teamId Id of the team.
   * @param limit Repositories per page, 1 to 200, 50 by default. Another value answers 400.
   * @param cursor The `nextCursor` of the previous page. Without it the first page is returned.
   */
  @Get()
  @M2mAction('repository.list')
  async list(
    @Param('teamId', M2mIdPipe) teamId: number,
    @Query('limit', M2mLimitPipe) limit: number,
    @Query('cursor', M2mCursorPipe) cursor?: number,
  ): Promise<M2mPage<M2mTeamRepository>> {
    await requireTeam(this.teams, teamId);
    return m2mPage(
      { afterId: cursor, limit },
      (page) => this.teams.listTeamLinks(teamId, page),
      toM2mTeamRepository,
    );
  }

  /**
   * Links a repository to a team, so that the team sees the sessions its members upload for it.
   * Nobody needs to have uploaded one yet. A new link answers 201; a repository that is already
   * linked, also when it was sent in another form of the same address, answers 200 with the
   * existing link and changes nothing.
   *
   * 404 `team_not_found`. 400 `repo_url_not_remote` for a local path or another address without a
   * git remote.
   *
   * @param teamId Id of the team.
   */
  @Post()
  @M2mAction('repository.link')
  async link(
    @Req() req: M2mRequest,
    @Res({ passthrough: true }) res: Response,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Body() dto: M2mRepoUrlDto,
  ): Promise<M2mTeamRepository> {
    const repoUrl = remoteRepoUrl(dto.repoUrl);
    this.writes.setTarget(req, repoUrl);
    return this.writes.run(req, 'repository.link', async () => {
      const { name } = await lockTeam(this.teams, teamId);
      const target = `${name} → ${repoUrl}`;
      this.writes.setTarget(req, target);
      const { link, created } = await this.teams.linkRepository(
        teamId,
        repoUrl,
        { requireMemberData: false },
      );
      if (link === undefined) throw teamRepositoryNotFound();
      if (!created) res.status(HttpStatus.OK);
      const row = await requireTeamLink(this.teams, teamId, link.id);
      return { result: toM2mTeamRepository(row), target, changed: created };
    });
  }

  /**
   * Unlinks a repository from a team, together with the team's settings and budgets for it. The
   * members keep their own repositories and all sessions. 404 `team_not_found` or
   * `repository_not_found`.
   *
   * @param teamId Id of the team.
   * @param id Id of the link, from the list of the team's repositories.
   */
  @Delete(':id')
  @HttpCode(204)
  @M2mAction('repository.unlink')
  unlink(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('id', M2mIdPipe) id: number,
  ): Promise<void> {
    return this.writes.run(req, 'repository.unlink', async () => {
      const { name } = await lockTeam(this.teams, teamId);
      this.writes.setTarget(req, name);
      const { repoUrl } = await requireTeamLink(this.teams, teamId, id);
      const target = `${name} → ${repoUrl}`;
      this.writes.setTarget(req, target);
      await this.teams.unlinkTeamRepository(teamId, id);
      return { result: undefined, target, changed: true };
    });
  }
}
