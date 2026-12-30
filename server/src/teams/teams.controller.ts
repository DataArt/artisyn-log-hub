import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { TeamAccessGuard } from '../common/guards/team-access.guard';
import {
  TeamManagerGuard,
  TeamManagerOrNotFoundGuard,
} from '../common/guards/team-manager.guard';
import { TeamOwnerGuard } from '../common/guards/team-owner.guard';
import {
  TeamSessionRulesService,
  type SessionRules,
  type SessionRulesPreview,
  type SessionRulesTagValues,
} from '../logs/session-rules/team-session-rules.service';
import { AcknowledgeDisclosureDto } from './dto/acknowledge-disclosure.dto';
import { AddRepoDto } from './dto/add-repo.dto';
import { CreateTeamDto } from './dto/create-team.dto';
import { InviteMemberDto } from './dto/invite-member.dto';
import { TransferOwnershipDto } from './dto/transfer-ownership.dto';
import { UpdateMemberDto } from './dto/update-member.dto';
import { UpdateTeamDto } from './dto/update-team.dto';
import { TeamsService, type TeamRow } from './teams.service';
import { PatReadable } from '../pat/pat-readable.decorator';
import {
  TEAMS_EXAMPLE,
  PENDING_DISCLOSURES_EXAMPLE,
  TEAM_EXAMPLE,
  TEAM_MEMBERS_EXAMPLE,
  TEAM_REPOSITORIES_EXAMPLE,
  TEAM_INVITATIONS_EXAMPLE,
} from './teams.api-examples';

type AuthUser = { id: number; role: 'admin' | 'user' };

@Controller('api/v1/teams')
@UseGuards(SessionAuthGuard)
export class TeamsController {
  constructor(
    private readonly teamsService: TeamsService,
    private readonly sessionRules: TeamSessionRulesService,
  ) {}

  @Post()
  @HttpCode(201)
  createTeam(@Req() req: Request, @Body() dto: CreateTeamDto) {
    const user = req.user as AuthUser;
    return this.teamsService.createTeam(user.id, dto.name);
  }

  /** Returns the teams you are a member of, in no particular order. */
  @Get()
  @PatReadable({
    summary: 'Your teams',
    tag: 'Teams',
    example: TEAMS_EXAMPLE,
  })
  listTeams(@Req() req: Request) {
    const user = req.user as AuthUser;
    return this.teamsService.listTeams(user.id);
  }

  // MUST stay declared before `@Get(':teamId')` below — Nest matches routes in
  // declaration order, so a later literal would be swallowed by the parametric
  // route and rejected by its `ParseIntPipe` with a 400.
  /**
   * Returns your teams for which you have not yet confirmed having read who can see your sessions,
   * ordered by team id. This happens when you were added to a team without an invitation. In a team
   * with restricted access, others see your sessions only after you confirm.
   */
  @Get('pending-disclosures')
  @PatReadable({
    summary: 'Your pending team disclosures',
    tag: 'Teams',
    example: PENDING_DISCLOSURES_EXAMPLE,
  })
  listPendingDisclosures(@Req() req: Request) {
    const user = req.user as AuthUser;
    return this.teamsService.listPendingDisclosures(user.id);
  }

  /**
   * Returns one of your teams with your role in it: `myIsManager` and `myIsAdlcTrainer` are always
   * present. A team you are not a member of is a 404.
   */
  @Get(':teamId')
  @PatReadable({
    summary: 'One team',
    tag: 'Teams',
    example: TEAM_EXAMPLE,
  })
  @UseGuards(TeamAccessGuard)
  getTeam(@Req() req: Request, @Param('teamId', ParseIntPipe) teamId: number) {
    const user = req.user as AuthUser;
    return this.teamsService.getTeam(teamId, user.id);
  }

  @Patch(':teamId')
  @UseGuards(TeamManagerGuard)
  updateTeam(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Body() dto: UpdateTeamDto,
  ) {
    return this.teamsService.updateTeam(teamId, dto);
  }

  @Delete(':teamId')
  @HttpCode(204)
  @UseGuards(TeamOwnerGuard)
  async deleteTeam(@Param('teamId', ParseIntPipe) teamId: number) {
    await this.teamsService.deleteTeam(teamId);
  }

  /**
   * Returns all members of a team with their roles, in no particular order. A team you are not a
   * member of is a 404.
   */
  @Get(':teamId/members')
  @PatReadable({
    summary: 'Members of a team',
    tag: 'Teams',
    operationId: 'getTeamMembers',
    example: TEAM_MEMBERS_EXAMPLE,
  })
  @UseGuards(TeamAccessGuard)
  getMembers(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
  ) {
    const user = req.user as AuthUser;
    // Set by TeamAccessGuard.
    const { team } = req as Request & { team: TeamRow };
    return this.teamsService.getMembers(teamId, user, team);
  }

  @Patch(':teamId/members/:userId')
  @UseGuards(TeamManagerGuard)
  updateMember(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('userId', ParseIntPipe) userId: number,
    @Body() dto: UpdateMemberDto,
  ) {
    const user = req.user as AuthUser;
    return this.teamsService.updateMember(
      teamId,
      userId,
      {
        canInvite: dto.canInvite,
        isManager: dto.isManager,
        isAdlcTrainer: dto.isAdlcTrainer,
      },
      user.id,
    );
  }

  @Delete(':teamId/members/:userId')
  @HttpCode(204)
  @UseGuards(TeamManagerGuard)
  async removeMember(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('userId', ParseIntPipe) userId: number,
  ) {
    const user = req.user as AuthUser;
    await this.teamsService.removeMember(teamId, userId, user.id);
  }

  @Post(':teamId/acknowledge-disclosure')
  @HttpCode(200)
  @UseGuards(TeamAccessGuard)
  acknowledgeDisclosure(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Body() dto: AcknowledgeDisclosureDto,
  ) {
    const user = req.user as AuthUser;
    return this.teamsService.acknowledgeDisclosure(
      teamId,
      user.id,
      dto.acknowledgedAccessMode,
    );
  }

  @Post(':teamId/leave')
  @HttpCode(204)
  async leaveTeam(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
  ) {
    const user = req.user as AuthUser;
    await this.teamsService.leaveTeam(teamId, user.id);
  }

  @Post(':teamId/transfer')
  @UseGuards(TeamOwnerGuard)
  transferOwnership(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Body() dto: TransferOwnershipDto,
  ) {
    const user = req.user as AuthUser;
    return this.teamsService.transferOwnership(teamId, user.id, dto.userId);
  }

  /**
   * Returns the repositories of a team, ordered by `repoUrl`. A team you are not a member of is a
   * 404.
   */
  @Get(':teamId/repositories')
  @PatReadable({
    summary: 'Repositories of a team',
    tag: 'Teams',
    example: TEAM_REPOSITORIES_EXAMPLE,
  })
  @UseGuards(TeamAccessGuard)
  getTeamRepositories(@Param('teamId', ParseIntPipe) teamId: number) {
    return this.teamsService.getTeamRepositories(teamId);
  }

  @Post(':teamId/repositories')
  @HttpCode(201)
  @UseGuards(TeamManagerGuard)
  addTeamRepository(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Body() dto: AddRepoDto,
  ) {
    const user = req.user as AuthUser;
    return this.teamsService.addTeamRepository(teamId, dto.repoUrl, user.id);
  }

  /** Replaces the policy and all session rules of the link; equal ones change nothing. */
  @Put(':teamId/repositories/:linkId/session-rules')
  @UseGuards(TeamManagerGuard)
  async saveSessionRules(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('linkId', ParseIntPipe) linkId: number,
    @Body() body: unknown,
  ): Promise<SessionRules> {
    await this.teamsService.assertTeamLink(teamId, linkId);
    return (await this.sessionRules.save(linkId, body)).value;
  }

  /** How many sessions of the last 30 days the team would see with the rules of the body. */
  @Post(':teamId/repositories/:linkId/session-rules/preview')
  @HttpCode(200)
  @UseGuards(TeamManagerGuard)
  async previewSessionRules(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('linkId', ParseIntPipe) linkId: number,
    @Body() body: unknown,
  ): Promise<SessionRulesPreview> {
    await this.teamsService.assertTeamLink(teamId, linkId);
    return this.sessionRules.preview(linkId, body);
  }

  /** The tags a rule can be built from. */
  @Get(':teamId/repositories/:linkId/session-rules/tag-values')
  @UseGuards(TeamManagerGuard)
  async getSessionRulesTagValues(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('linkId', ParseIntPipe) linkId: number,
  ): Promise<SessionRulesTagValues> {
    await this.teamsService.assertTeamLink(teamId, linkId);
    return this.sessionRules.tagValues(linkId);
  }

  @Delete(':teamId/repositories/:repoId/link')
  @HttpCode(204)
  @UseGuards(TeamManagerGuard)
  async unlinkTeamRepository(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('repoId', ParseIntPipe) repoId: number,
  ) {
    await this.teamsService.unlinkTeamRepository(teamId, repoId);
  }

  @Delete(':teamId/repositories/:repoId')
  @HttpCode(204)
  @UseGuards(TeamManagerGuard)
  async removeTeamRepository(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('repoId', ParseIntPipe) repoId: number,
  ) {
    await this.teamsService.removeTeamRepository(teamId, repoId);
  }

  // The team's pending invitations, whoever sent them — the Invitations tab of the owner and
  // the managers. Same item shape as `GET /invitations`. Any other member gets the same 404 as
  // an outsider.
  /**
   * Returns the invitations to a team that have not been answered yet, whoever sent them, the
   * oldest first. Only for the owner and the managers; any other member gets a 404, the same as for
   * an unknown team.
   */
  @Get(':teamId/invitations')
  @PatReadable({
    summary: 'Pending invitations of a team',
    tag: 'Teams',
    example: TEAM_INVITATIONS_EXAMPLE,
  })
  @UseGuards(TeamManagerOrNotFoundGuard)
  listTeamInvitations(@Param('teamId', ParseIntPipe) teamId: number) {
    return this.teamsService.listTeamInvitations(teamId);
  }

  @Post(':teamId/invitations')
  @HttpCode(201)
  @UseGuards(TeamAccessGuard)
  sendInvitation(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Body() dto: InviteMemberDto,
  ) {
    const user = req.user as AuthUser;
    return this.teamsService.sendInvitation(
      teamId,
      user.id,
      dto.email,
      dto.force,
    );
  }

  @Delete(':teamId/invitations/:invId')
  @HttpCode(204)
  @UseGuards(TeamAccessGuard)
  async cancelInvitation(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('invId', ParseIntPipe) invId: number,
  ) {
    const user = req.user as AuthUser;
    await this.teamsService.cancelInvitation(teamId, invId, user.id);
  }
}
