import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { SessionAuthGuard } from '../../auth/guards/session-auth.guard';
import { RepositoriesService, type AuthUser } from '../repositories.service';
import {
  enumParam,
  OTEL_FACTS_QUERY,
  parseRepoOtelFactsQuery,
  repeatable,
  type RawQuery,
} from './otel-facts.controller';
import { OtelFactsReader } from './otel-facts.reader';
import type {
  TeamOtelFactsQuery,
  TeamOtelFactsResponse,
  TeamOtelStackBy,
} from './otel-facts.types';
import { TEAM_OTEL_FACTS_EXAMPLE } from './otel.api-examples';
import { PatReadable } from '../../pat/pat-readable.decorator';

const TEAM_STACK_BY: readonly TeamOtelStackBy[] = [
  'person',
  'repository',
  'structure',
  'model',
  'querySource',
  'skill',
  'mcpServer',
  'effort',
  'speed',
  'model_effort',
];

/** A repeatable positive-integer filter (`repoId`, `userId`); anything else is a 400. */
function idList(raw: RawQuery, name: string): number[] {
  return repeatable(raw, name).map((value) => {
    const id = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id <= 0) {
      throw new BadRequestException(`${name} values must be positive integers`);
    }
    return id;
  });
}

/**
 * The team facts query (API changes, DD-29): the repository facts' parameters plus `repoId[]`,
 * `userId[]` and the team `stackBy` (default `person`). The repository route's own `stackBy`
 * and `teamId` are not part of it (the team is in the path).
 */
export function parseTeamOtelFactsQuery(raw: RawQuery): TeamOtelFactsQuery {
  const stackBy = enumParam(raw, 'stackBy', TEAM_STACK_BY, 'person');
  const repoQuery = parseRepoOtelFactsQuery({
    ...raw,
    stackBy: undefined,
    teamId: undefined,
  });
  return {
    from: repoQuery.from,
    to: repoQuery.to,
    models: repoQuery.models,
    ccVersions: repoQuery.ccVersions,
    calls: repoQuery.calls,
    interval: repoQuery.interval,
    tz: repoQuery.tz,
    split: repoQuery.split,
    repoIds: idList(raw, 'repoId'),
    userIds: idList(raw, 'userId'),
    stackBy,
  };
}

/**
 * The team OTEL tab route (2026-10-30 otel-tabs-traces, DD-29). Cookie-session auth; no GET
 * mutates anything.
 *
 * `GET :teamId/otel/facts` — every team repository's OTEL facts over the DISTINCT scoped roots.
 * 403 for a non-member and when the caller's team scope does not allow analytics (FR-34, the
 * gate of `usage-analytics.controller.ts`): in a `restricted` team only the owner and managers
 * pass, in a `transparent` team every member does.
 */
@Controller('api/v1/teams')
@UseGuards(SessionAuthGuard)
export class OtelTeamFactsController {
  constructor(
    private readonly repositoriesService: RepositoriesService,
    private readonly reader: OtelFactsReader,
  ) {}

  /**
   * What Claude Code itself reported about its API calls through OpenTelemetry in a period: cost
   * and tokens as a chart, totals compared with the period before, and the same calls by model,
   * user, branch, source and repository. Single sessions are not listed. Costs are those that
   * Claude Code reported, so they can differ from the costs Log Hub computes from transcripts. Only
   * sessions with OpenTelemetry data are in the numbers; `coverage` tells how many have none.
   * Deleted sessions are left out.
   *
   * Calls are assigned to the period by their own time, not by the start of the session, in steps
   * of 5 minutes. Calls of sub-agents count for the session that started them. Covers the sessions
   * of the team's members in all its repositories; a session in several of them counts once in the
   * totals.
   *
   * In a team with restricted access only its owner and managers may read it, other members get a
   * 403, and the sessions of members who have not yet acknowledged that the team can see them are
   * left out. A team you are not a member of is a 404.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. You must be a member of the team.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. You must be a member of the team.
   */
  @Get(':teamId/otel/facts')
  @PatReadable({
    summary: 'OpenTelemetry facts of a team',
    tag: 'OpenTelemetry',
    query: {
      ...OTEL_FACTS_QUERY,
      stackBy: {
        description:
          'What the chart buckets are split by; `structure` is main thread, sub-agent or hidden utility call, `model_effort` is the model together with the effort level.',
        schema: { type: 'string', enum: TEAM_STACK_BY, default: 'person' },
      },
      repoId: {
        description:
          'Keeps the calls of this repository: a `repoId` from `filterOptions.repositories` of the answer. Can be repeated, up to 100 values: any of them matches. Without it: all repositories of the team.',
        schema: { type: 'array', items: { type: 'integer', minimum: 1 } },
      },
      userId: {
        description:
          'Keeps the calls of this user, by user id. Can be repeated, up to 100 values: any of them matches. Without it: every member you may see.',
        schema: { type: 'array', items: { type: 'integer', minimum: 1 } },
      },
    },
    example: TEAM_OTEL_FACTS_EXAMPLE,
  })
  async getTeamOtelFacts(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Query() raw: RawQuery,
  ): Promise<TeamOtelFactsResponse> {
    const query = parseTeamOtelFactsQuery(raw);
    const user = req.user as AuthUser;
    // FR-6: a non-member gets the same 404 as an unknown team; a member whose role does
    // not reach analytics keeps the 403 below.
    if (!(await this.reader.isTeamMember(teamId, user.id))) {
      throw new NotFoundException('Team not found');
    }
    const teamScope = await this.repositoriesService.resolveTeamScope(
      user,
      teamId,
    );
    if (!teamScope.analyticsAllowed) {
      throw new ForbiddenException();
    }
    return this.reader.getTeamOtelFacts({ teamId, teamScope, query });
  }
}
