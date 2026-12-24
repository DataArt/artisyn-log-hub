import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AdminService } from '../admin/admin.service';
import { RepositoriesService } from '../logs/repositories.service';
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
import { requireAccount } from './m2m-user';
import { M2mWriteService } from './m2m-write.service';

/** A user's own repository. Every user who works on the same address has one of their own. */
export interface M2mUserRepository {
  id: number;
  /**
   * Address in the stored form, `https://<host>/<path>` without credentials and `.git`, whichever
   * form was sent. A repository without a git remote, known from an upload, is
   * `<email>/<local path>`.
   */
  repoUrl: string;
}

function toM2mUserRepository(row: M2mUserRepository): M2mUserRepository {
  return { id: row.id, repoUrl: row.repoUrl };
}

@Controller('api/m2m/v1/users/:userId/repositories')
@UseGuards(M2mCallerGuard)
export class M2mUserRepositoriesController {
  constructor(
    private readonly admin: AdminService,
    private readonly repositories: RepositoriesService,
    private readonly writes: M2mWriteService,
  ) {}

  /**
   * Lists the user's own repositories, those without an uploaded session included, the one added
   * first at the top. Repositories the user sees only through a team are left out. 404
   * `user_not_found`.
   *
   * @param userId Id of the user.
   * @param limit Repositories per page, 1 to 200, 50 by default. Another value answers 400.
   * @param cursor The `nextCursor` of the previous page. Without it the first page is returned.
   */
  @Get()
  @M2mAction('repository.list')
  async list(
    @Param('userId', M2mIdPipe) userId: number,
    @Query('limit', M2mLimitPipe) limit: number,
    @Query('cursor', M2mCursorPipe) cursor?: number,
  ): Promise<M2mPage<M2mUserRepository>> {
    await requireAccount(this.admin, userId);
    return m2mPage(
      { afterId: cursor, limit },
      (page) => this.repositories.listPersonalRepos(userId, page),
      toM2mUserRepository,
    );
  }

  /**
   * Adds a repository to a user before anything is uploaded for it, so that the person sees it in
   * the UI and it can be configured at once. The first upload from a clone with this remote address
   * goes into the same repository. A new repository answers 201; one the user already has, also when
   * it was sent in another form of the same address, answers 200 and changes nothing.
   *
   * 404 `user_not_found`. 400 `repo_url_not_remote` for a local path or another address without a
   * git remote.
   *
   * @param userId Id of the user.
   */
  @Post()
  @M2mAction('repository.add')
  async add(
    @Req() req: M2mRequest,
    @Res({ passthrough: true }) res: Response,
    @Param('userId', M2mIdPipe) userId: number,
    @Body() dto: M2mRepoUrlDto,
  ): Promise<M2mUserRepository> {
    const repoUrl = remoteRepoUrl(dto.repoUrl);
    this.writes.setTarget(req, repoUrl);
    return this.writes.run(req, 'repository.add', async () => {
      const { email } = await requireAccount(this.admin, userId);
      const target = `${email} → ${repoUrl}`;
      this.writes.setTarget(req, target);
      const { repo, created } = await this.repositories.addPersonalRepo(
        userId,
        repoUrl,
      );
      if (!created) res.status(HttpStatus.OK);
      return { result: toM2mUserRepository(repo), target, changed: created };
    });
  }
}
