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
import { TeamsService, type TeamAccessMode } from '../teams/teams.service';
import { AddM2mMemberDto, UpdateM2mMemberDto } from './dto/m2m-member.dto';
import { M2mAction } from './m2m-actions';
import type { M2mRequest } from './m2m-auth.middleware';
import { M2mCallerGuard } from './m2m-caller.guard';
import { createUnlessExists } from './m2m-create';
import { m2mConflict, m2mNotFound } from './m2m-errors';
import {
  M2mCursorPipe,
  M2mIdPipe,
  M2mLimitPipe,
  m2mPage,
  type M2mPage,
} from './m2m-paging';
import { lockTeam, requireTeam } from './m2m-team';
import { requireAccountByEmail } from './m2m-user';
import { M2mWriteService } from './m2m-write.service';

/** A user's membership in one team. */
export interface M2mMember {
  userId: number;
  /** Email address of the user. */
  email: string;
  /** Whether this member owns the team. A team has exactly one owner. */
  isOwner: boolean;
  /** Whether the member may invite people. The owner and managers may do so without it. */
  canInvite: boolean;
  /**
   * Whether the member manages the team as the owner does, except for deleting it and transferring
   * its ownership.
   */
  isManager: boolean;
  /**
   * Whether the member is an ADLC trainer, who in a `restricted` team sees the sessions of the
   * members, but not the team analytics.
   */
  isAdlcTrainer: boolean;
  /**
   * Time the member acknowledged the disclosure of who sees their sessions, ISO 8601. While it is
   * null, the others in a `restricted` team do not see the member's sessions, and the person is
   * asked for the acknowledgement at sign-in.
   */
  disclosureAcknowledgedAt: string | null;
  /** Time the user became a member, ISO 8601. */
  joinedAt: string;
}

type MemberRow = Awaited<ReturnType<TeamsService['listMembers']>>[number];

const FLAGS = ['canInvite', 'isManager', 'isAdlcTrainer'] as const;

function toM2mMember(row: MemberRow): M2mMember {
  return {
    userId: row.userId,
    email: row.email,
    isOwner: row.isOwner,
    canInvite: row.canInvite,
    isManager: row.isManager,
    isAdlcTrainer: row.isAdlcTrainer,
    disclosureAcknowledgedAt:
      row.disclosureAcknowledgedAt?.toISOString() ?? null,
    joinedAt: row.joinedAt.toISOString(),
  };
}

/** The log text. What was asked stands before the team name, because a long text loses its end. */
function memberTarget(
  email: string,
  dto: UpdateM2mMemberDto,
  teamName: string,
): string {
  const details: string[] = FLAGS.filter((flag) => dto[flag] !== undefined).map(
    (flag) => `${flag} ${dto[flag] ? 'on' : 'off'}`,
  );
  if (dto.acknowledgedAccessMode !== undefined) {
    details.push(`${dto.acknowledgedAccessMode} mode acknowledged`);
  }
  const suffix = details.length > 0 ? ` (${details.join(', ')})` : '';
  return `${email}${suffix} → ${teamName}`;
}

/** Call it with the team locked: the mode must still be the same when the change is committed. */
function assertAcknowledgedMode(
  acknowledged: TeamAccessMode | undefined,
  team: { accessMode: TeamAccessMode },
): void {
  if (acknowledged === undefined || acknowledged === team.accessMode) return;
  throw m2mConflict(
    'access_mode_mismatch',
    `The team is ${team.accessMode}. Show the person the disclosure of that mode`,
  );
}

@Controller('api/m2m/v1/teams/:teamId/members')
@UseGuards(M2mCallerGuard)
export class M2mTeamMembersController {
  constructor(
    private readonly admin: AdminService,
    private readonly teams: TeamsService,
    private readonly writes: M2mWriteService,
  ) {}

  /**
   * Lists the members of a team, the owner included, in ascending order of their user ids. People
   * with only a pending invitation are not members. 404 `team_not_found`.
   *
   * @param teamId Id of the team.
   * @param limit Members per page, 1 to 200, 50 by default. Another value answers 400.
   * @param cursor The `nextCursor` of the previous page. Without it the first page is returned.
   */
  @Get()
  @M2mAction('member.list')
  async list(
    @Param('teamId', M2mIdPipe) teamId: number,
    @Query('limit', M2mLimitPipe) limit: number,
    @Query('cursor', M2mCursorPipe) cursor?: number,
  ): Promise<M2mPage<M2mMember>> {
    await requireTeam(this.teams, teamId);
    return m2mPage(
      { afterId: cursor, limit },
      async (page) => {
        const rows = await this.teams.listMembers(teamId, page);
        return rows.map((row) => ({ id: row.userId, row }));
      },
      ({ row }) => toM2mMember(row),
    );
  }

  /**
   * Adds an existing user to a team at once, without an invitation the person has to accept. A
   * pending invitation of the user to this team becomes accepted.
   *
   * Pass `acknowledgedAccessMode` only when the person was shown the disclosure of that mode and
   * agreed. Without it the others in a `restricted` team do not see the member's sessions until the
   * person acknowledges the disclosure at sign-in.
   *
   * 404 `team_not_found`, or `user_not_found` when no user has this email. 409 `member_exists` with
   * the membership in `existing`, whatever its flags are; nothing is changed. 409
   * `access_mode_mismatch` when the team has another access mode than the acknowledged one.
   *
   * @param teamId Id of the team.
   */
  @Post()
  @M2mAction('member.add')
  async add(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Body() dto: AddM2mMemberDto,
  ): Promise<M2mMember> {
    const { name } = await requireTeam(this.teams, teamId);
    const target = memberTarget(dto.email.toLowerCase(), dto, name);
    this.writes.setTarget(req, target);
    const { id: userId } = await requireAccountByEmail(this.admin, dto.email);

    return createUnlessExists(
      () => this.refuseExisting(teamId, userId),
      () =>
        this.writes.run(req, 'member.add', async () => {
          const team = await lockTeam(this.teams, teamId);
          assertAcknowledgedMode(dto.acknowledgedAccessMode, team);
          await this.teams.addMember(
            teamId,
            userId,
            dto,
            dto.acknowledgedAccessMode !== undefined,
          );
          const member = await this.requireMember(teamId, userId);
          return { result: toM2mMember(member), target, changed: true };
        }),
    );
  }

  /**
   * Changes the flags of a member, passes the member's disclosure acknowledgement, or both; either
   * all changes are stored or none. Values equal to the stored ones change nothing, and an earlier
   * acknowledgement keeps its time.
   *
   * 400 when no field is given. 404 `team_not_found` or `member_not_found`. 409
   * `access_mode_mismatch` when the team has another access mode than the acknowledged one.
   *
   * @param teamId Id of the team.
   * @param userId User id of the member.
   */
  @Patch(':userId')
  @M2mAction('member.update')
  update(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('userId', M2mIdPipe) userId: number,
    @Body() dto: UpdateM2mMemberDto = {},
  ): Promise<M2mMember> {
    const { acknowledgedAccessMode } = dto;
    if (
      acknowledgedAccessMode === undefined &&
      FLAGS.every((flag) => dto[flag] === undefined)
    ) {
      throw new BadRequestException({
        error: 'validation_failed',
        message: `At least one of ${FLAGS.join(', ')} and acknowledgedAccessMode must be given`,
      });
    }
    return this.writes.run(req, 'member.update', async () => {
      const team = await lockTeam(this.teams, teamId);
      this.writes.setTarget(req, team.name);
      const before = await this.requireMember(teamId, userId);
      const target = memberTarget(before.email, dto, team.name);
      this.writes.setTarget(req, target);
      assertAcknowledgedMode(acknowledgedAccessMode, team);

      const flagsChanged = FLAGS.some(
        (flag) => dto[flag] !== undefined && dto[flag] !== before[flag],
      );
      if (flagsChanged) {
        const { canInvite, isManager, isAdlcTrainer } = dto;
        await this.teams.updateMember(
          teamId,
          userId,
          { canInvite, isManager, isAdlcTrainer },
          team.ownerId,
        );
      }
      const acknowledges =
        acknowledgedAccessMode !== undefined &&
        before.disclosureAcknowledgedAt === null;
      if (acknowledges) {
        await this.teams.acknowledgeDisclosure(
          teamId,
          userId,
          acknowledgedAccessMode,
        );
      }
      const after = await this.requireMember(teamId, userId);
      return {
        result: toM2mMember(after),
        target,
        changed: flagsChanged || acknowledges,
      };
    });
  }

  /**
   * Removes a member from a team. The account, repositories and sessions of the person stay, but
   * the team no longer sees them. 404 `team_not_found` or `member_not_found`. 409
   * `owner_cannot_be_removed` for the owner: transfer the ownership first.
   *
   * @param teamId Id of the team.
   * @param userId User id of the member.
   */
  @Delete(':userId')
  @HttpCode(204)
  @M2mAction('member.remove')
  remove(
    @Req() req: M2mRequest,
    @Param('teamId', M2mIdPipe) teamId: number,
    @Param('userId', M2mIdPipe) userId: number,
  ): Promise<void> {
    return this.writes.run(req, 'member.remove', async () => {
      const team = await lockTeam(this.teams, teamId);
      this.writes.setTarget(req, team.name);
      const { email, isOwner } = await this.requireMember(teamId, userId);
      const target = `${email} → ${team.name}`;
      this.writes.setTarget(req, target);
      if (isOwner) {
        throw m2mConflict(
          'owner_cannot_be_removed',
          'The owner cannot be removed from the team. Transfer the ownership first',
        );
      }
      await this.teams.removeMember(teamId, userId, team.ownerId);
      return { result: undefined, target, changed: true };
    });
  }

  private async findMember(
    teamId: number,
    userId: number,
  ): Promise<MemberRow | undefined> {
    const [member] = await this.teams.listMembers(teamId, { userId, limit: 1 });
    return member;
  }

  private async requireMember(
    teamId: number,
    userId: number,
  ): Promise<MemberRow> {
    const member = await this.findMember(teamId, userId);
    if (member === undefined) {
      throw m2mNotFound('member_not_found', 'The team has no such member');
    }
    return member;
  }

  private async refuseExisting(teamId: number, userId: number): Promise<void> {
    const existing = await this.findMember(teamId, userId);
    if (existing === undefined) return;
    throw m2mConflict(
      'member_exists',
      'The user is already a member of the team',
      toM2mMember(existing),
    );
  }
}
