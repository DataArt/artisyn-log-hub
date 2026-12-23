import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AdminService } from '../admin/admin.service';
import { TeamsService } from '../teams/teams.service';
import {
  CreateM2mTeamDto,
  TransferM2mTeamDto,
  UpdateM2mTeamDto,
} from './dto/m2m-team.dto';
import { M2mAction } from './m2m-actions';
import type { M2mRequest } from './m2m-auth.middleware';
import { M2mCallerGuard } from './m2m-caller.guard';
import { createUnlessExists } from './m2m-create';
import { m2mConflict } from './m2m-errors';
import {
  M2mCursorPipe,
  M2mFilterPipe,
  M2mIdPipe,
  M2mLimitPipe,
  m2mPage,
  type M2mPage,
} from './m2m-paging';
import { lockTeam, requireTeam, toM2mTeam, type M2mTeam } from './m2m-team';
import { requireAccountByEmail } from './m2m-user';
import { M2mWriteService } from './m2m-write.service';

@Controller('api/m2m/v1/teams')
@UseGuards(M2mCallerGuard)
export class M2mTeamsController {
  constructor(
    private readonly admin: AdminService,
    private readonly teams: TeamsService,
    private readonly writes: M2mWriteService,
  ) {}

  /**
   * Lists all teams of the server, whoever created them, oldest first.
   *
   * @param name Return only the team with exactly this name, upper and lower case being different.
   *   The list is empty when there is none.
   * @param limit Teams per page, 1 to 200, 50 by default. Another value answers 400.
   * @param cursor The `nextCursor` of the previous page. Without it the first page is returned.
   */
  @Get()
  @M2mAction('team.list')
  list(
    @Query('limit', M2mLimitPipe) limit: number,
    @Query('cursor', M2mCursorPipe) cursor?: number,
    @Query('name', M2mFilterPipe) name?: string,
  ): Promise<M2mPage<M2mTeam>> {
    return m2mPage(
      { afterId: cursor, limit },
      (page) => this.teams.listAllTeams({ ...page, name }),
      toM2mTeam,
    );
  }

  /**
   * Returns one team. 404 `team_not_found` for an unknown id.
   *
   * @param teamId Id of the team.
   */
  @Get(':teamId')
  @M2mAction('team.read')
  async read(@Param('teamId', M2mIdPipe) teamId: number): Promise<M2mTeam> {
    return toM2mTeam(await requireTeam(this.teams, teamId));
  }

  /**
   * Creates a team that belongs to an existing user. The owner becomes its first member and needs
   * no disclosure acknowledgement.
   *
   * 409 `team_exists` with the team in `existing` when the name is taken, whatever its owner and
   * access mode are; nothing is changed. 404 `user_not_found` when no user has `ownerEmail`.
   */
  @Post()
  @M2mAction('team.create')
  create(
    @Req() req: M2mRequest,
    @Body() dto: CreateM2mTeamDto,
  ): Promise<M2mTeam> {
    const { name, accessMode = 'restricted' } = dto;
    const ownerEmail = dto.ownerEmail.toLowerCase();
    const target = `${name} (${ownerEmail}, ${accessMode})`;
    this.writes.setTarget(req, target);

    return createUnlessExists(
      () => this.refuseNameTaken(name),
      () =>
        this.writes.run(req, 'team.create', async () => {
          const owner = await requireAccountByEmail(this.admin, ownerEmail);
          const { id } = await this.teams.createTeam(
            owner.id,
            name,
            accessMode,
          );
          const team = await requireTeam(this.teams, id);
          return { result: toM2mTeam(team), target, changed: true };
        }),
    );
  }

  /**
   * Changes the name, the access mode or both; either all changes are stored or none. Values equal
   * to the stored ones change nothing.
   *
   * 400 when neither field is given. 404 `team_not_found`. 409 `team_exists` with the other team in
   * `existing` when the name is taken. 409 `team_has_members` for a change to `transparent` while
   * the team has members besides its owner: they joined on the promise that plain members do not see
   * their sessions.
   *
   * @param teamId Id of the team.
   */
  @Patch(':teamId')
  @M2mAction('team.update')
  async update(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Body() dto: UpdateM2mTeamDto = {},
  ): Promise<M2mTeam> {
    const { name, accessMode } = dto;
    if (name === undefined && accessMode === undefined) {
      throw new BadRequestException({
        error: 'validation_failed',
        message: 'At least one of name and accessMode must be given',
      });
    }
    const wanted = [name, accessMode].filter((value) => value !== undefined);
    const before = await requireTeam(this.teams, teamId);
    this.writes.setTarget(req, `${before.name} → ${wanted.join(', ')}`);

    return createUnlessExists(
      async () => {
        if (name !== undefined) await this.refuseNameTaken(name, teamId);
      },
      () =>
        this.writes.run(req, 'team.update', async () => {
          const team = await lockTeam(this.teams, teamId);
          const updates = {
            name: name === team.name ? undefined : name,
            accessMode: accessMode === team.accessMode ? undefined : accessMode,
          };
          if (
            updates.accessMode === 'transparent' &&
            (await this.teams.hasMembersBesidesOwner(team))
          ) {
            throw m2mConflict(
              'team_has_members',
              'A team with members besides its owner cannot become transparent',
            );
          }
          const changed =
            updates.name !== undefined || updates.accessMode !== undefined;
          if (changed) await this.teams.updateTeam(teamId, updates);
          return {
            result: toM2mTeam(await requireTeam(this.teams, teamId)),
            target: `${team.name} → ${wanted.join(', ')}`,
            changed,
          };
        }),
    );
  }

  /**
   * Makes another current member the owner. The previous owner stays a member. Naming the current
   * owner changes nothing.
   *
   * 404 `team_not_found`, or `user_not_found` when no user has `ownerEmail`. 409
   * `new_owner_not_member` when that user is not a member of the team: add them first.
   *
   * @param teamId Id of the team.
   */
  @Post(':teamId/transfer-ownership')
  @HttpCode(200)
  @M2mAction('team.transfer-ownership')
  transferOwnership(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Body() dto: TransferM2mTeamDto,
  ): Promise<M2mTeam> {
    const ownerEmail = dto.ownerEmail.toLowerCase();
    return this.writes.run(req, 'team.transfer-ownership', async () => {
      const team = await lockTeam(this.teams, teamId);
      const target = `${team.name} → ${ownerEmail}`;
      this.writes.setTarget(req, target);
      const owner = await requireAccountByEmail(this.admin, ownerEmail);

      const changed = owner.id !== team.ownerId;
      if (changed) {
        const [member] = await this.teams.listMembers(teamId, {
          userId: owner.id,
          limit: 1,
        });
        if (member === undefined) {
          throw m2mConflict(
            'new_owner_not_member',
            'The new owner must be a member of the team',
          );
        }
        await this.teams.transferOwnership(teamId, team.ownerId, owner.id);
      }
      const after = await requireTeam(this.teams, teamId);
      return { result: toM2mTeam(after), target, changed };
    });
  }

  /**
   * Deletes a team with its memberships, repository links, budgets and settings, and cancels its
   * pending invitations. The members' accounts, repositories and sessions stay. 404
   * `team_not_found`.
   *
   * @param teamId Id of the team.
   */
  @Delete(':teamId')
  @HttpCode(204)
  @M2mAction('team.delete')
  remove(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
  ): Promise<void> {
    return this.writes.run(req, 'team.delete', async () => {
      const { name } = await lockTeam(this.teams, teamId);
      this.writes.setTarget(req, name);
      await this.teams.deleteTeam(teamId);
      return { result: undefined, target: name, changed: true };
    });
  }

  /** `exceptTeamId` is the team being renamed: its own name is not taken. */
  private async refuseNameTaken(
    name: string,
    exceptTeamId?: number,
  ): Promise<void> {
    const [existing] = await this.teams.listAllTeams({ name, limit: 1 });
    if (existing === undefined || existing.id === exceptTeamId) return;
    throw m2mConflict(
      'team_exists',
      'A team with this name already exists',
      toM2mTeam(existing),
    );
  }
}
