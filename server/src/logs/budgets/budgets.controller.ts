/**
 * Budget and Spend routes (2026-11-05 budgets-threshold-alerts). Two controllers over one set of
 * services, one per scope family (DD-2):
 *
 * - `api/v1/repositories/:repoId/...` — the personal `repo` scope, or the `team-repo` scope with
 *   `?teamId=T`;
 * - `api/v1/teams/:teamId/...` — the whole-team `team` scope.
 *
 * Access is resolved once per request by `BudgetAccessService` (`ScopeAccess`): mutating routes
 * need `canManage` (owner, or team owner / manager), the budgets list, the event log and
 * `spend/sessions` need `fullView`; `spend` answers every member, with the DD-9 restricted view
 * for a caller without `fullView`. Literal segments (`budgets/events`, `spend/sessions`) are
 * declared before `budgets/:budgetId`.
 */
import {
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
import { SessionAuthGuard } from '../../auth/guards/session-auth.guard';
import type { AuthUser } from '../repositories.service';
import { BudgetAccessService } from './budget-access.service';
import {
  assertPositiveTeamId,
  parseEffortSplit,
  parseSpendPeriodQuery,
  parseSpendSessionsEffort,
  parseSpendSessionsSlice,
  parseSpendTagKey,
} from './budget-query';
import type { ScopeAccess } from './budget-scope';
import { BudgetsService, type BudgetEventsPage } from './budgets.service';
import type {
  BudgetDto,
  SpendSessionsResult,
  SpendView,
} from './budgets.types';
import { SpendService } from './spend.service';
import {
  REPO_BUDGETS_EXAMPLE,
  BUDGET_EVENTS_EXAMPLE,
  SPEND_SESSIONS_EXAMPLE,
  REPO_SPEND_EXAMPLE,
  TEAM_BUDGETS_EXAMPLE,
  TEAM_BUDGET_EVENTS_EXAMPLE,
  TEAM_SPEND_SESSIONS_EXAMPLE,
  TEAM_SPEND_EXAMPLE,
} from './budgets.api-examples';
import {
  PatReadable,
  type PatReadableQueryParameter,
} from '../../pat/pat-readable.decorator';

interface SpendRawQuery {
  period?: string;
  offset?: string;
  tz?: string;
  /** Adds a `tag` slice by this session tag key (2026-11-24 otel-session-tags). */
  tagKey?: string;
  /** `effort` splits each Model-slice row by effort level (2026-12-11 effort-level-per-call). */
  split?: string;
}

interface SpendSessionsRawQuery extends SpendRawQuery {
  slice?: string;
  key?: string;
  /** With `slice=model`: only trees with a part at this level (`none` = not reported). */
  effort?: string;
}

/** The query of the spend routes, for the API reference. */
const SPEND_QUERY: Record<string, PatReadableQueryParameter> = {
  period: {
    description:
      'Length of the period: a calendar day, a week from Monday or a calendar month. When the repository or team has a budget of this length, the period and its time zone are those of the budget.',
    schema: {
      type: 'string',
      enum: ['day', 'week', 'month'],
      default: 'month',
    },
  },
  offset: {
    description:
      'Which period: 0 is the one that is running now, -1 the one before it, and so on back to -400; a lower number is read as -400. A positive number is a 400.',
    schema: { type: 'integer', maximum: 0, default: 0 },
  },
  tz: {
    description:
      'IANA time zone, such as `Europe/Berlin`, in which the period starts and ends. The time zone of a budget of the same length wins over it.',
    schema: { type: 'string' },
    required: true,
  },
};

const SPEND_VIEW_QUERY: Record<string, PatReadableQueryParameter> = {
  ...SPEND_QUERY,
  tagKey: {
    description:
      'Key of a session tag, from `tagKeys` of the answer: adds a slice with the spend by the values of this tag. A session with several values counts in the row of each. Without it: no such slice.',
    schema: { type: 'string' },
  },
  split: {
    description:
      '`effort` splits every model of the model slice into one row per effort level. Without it: one row per model.',
    schema: { type: 'string', enum: ['effort'] },
  },
};

const SPEND_SESSIONS_QUERY: Record<string, PatReadableQueryParameter> = {
  ...SPEND_QUERY,
  slice: {
    description:
      'Which list to open: a slice of the spend answer (`model`, `user`, `repo`, `branch`, `subagent`, `skill`, `mcp`, `tag`), one `day`, or the unusually `costly` sessions.',
    schema: {
      type: 'string',
      enum: [
        'model',
        'user',
        'repo',
        'branch',
        'subagent',
        'skill',
        'mcp',
        'tag',
        'day',
        'costly',
      ],
    },
    required: true,
  },
  key: {
    description:
      'Which row of the list: the `key` of a slice row in the spend answer. With `slice=day`: the day as `YYYY-MM-DD`, or the hour as `HH` when `period` is `day`. With `slice=costly`: `all`, or `2` or `3` for one level. A key that matches nothing gives an empty list.',
    schema: { type: 'string' },
    required: true,
  },
  tagKey: {
    description:
      'Key of the session tag. Required with `slice=tag`, otherwise ignored.',
    schema: { type: 'string' },
  },
  effort: {
    description:
      'Only with `slice=model`: keeps the sessions that used the model at this effort level. `none` stands for calls that reported no level. Without it: all levels.',
    schema: { type: 'string' },
  },
};

interface BudgetsListResponse {
  /** The budgets, the oldest first: at most one per period length. Empty when none is set. */
  budgets: BudgetDto[];
  /**
   * Whether you may create, change and delete these budgets in the Log Hub UI: true for your own
   * repository and for the owner and the managers of a team. An access token can only read them.
   */
  canManage: boolean;
}

/** The scope-independent half of every route: given a resolved `ScopeAccess`, do the work. */
class BudgetRoutes {
  constructor(
    private readonly access: BudgetAccessService,
    private readonly budgets: BudgetsService,
    private readonly spend: SpendService,
  ) {}

  async list(access: ScopeAccess): Promise<BudgetsListResponse> {
    this.access.assertFullView(access);
    return {
      budgets: await this.budgets.list(access.scope),
      canManage: access.canManage,
    };
  }

  async create(
    access: ScopeAccess,
    user: AuthUser,
    body: unknown,
  ): Promise<BudgetDto> {
    this.access.assertCanManage(access);
    const actor = await this.budgets.actorOf(user);
    return this.budgets.create(access.scope, actor, body);
  }

  async update(
    access: ScopeAccess,
    user: AuthUser,
    budgetId: number,
    body: unknown,
  ): Promise<BudgetDto> {
    this.access.assertCanManage(access);
    const actor = await this.budgets.actorOf(user);
    return this.budgets.update(access.scope, actor, budgetId, body);
  }

  async remove(
    access: ScopeAccess,
    user: AuthUser,
    budgetId: number,
  ): Promise<void> {
    this.access.assertCanManage(access);
    const actor = await this.budgets.actorOf(user);
    await this.budgets.delete(access.scope, actor, budgetId);
  }

  events(
    access: ScopeAccess,
    q: { budgetId?: number; event?: string; before?: number; limit?: number },
  ): Promise<BudgetEventsPage> {
    this.access.assertFullView(access);
    return this.budgets.listEvents(access.scope, {
      budgetId: q.budgetId,
      event: q.event === '' ? undefined : q.event,
      before: q.before,
      limit: q.limit,
    });
  }

  spendView(
    access: ScopeAccess,
    user: AuthUser,
    raw: SpendRawQuery,
  ): Promise<SpendView> {
    return this.spend.getSpendView(access, user.id, {
      ...parseSpendPeriodQuery(raw),
      tagKey: parseSpendTagKey(raw.tagKey),
      splitEffort: parseEffortSplit(raw.split),
    });
  }

  spendSessions(
    access: ScopeAccess,
    user: AuthUser,
    raw: SpendSessionsRawQuery,
  ): Promise<SpendSessionsResult> {
    this.access.assertFullView(access);
    const slice = parseSpendSessionsSlice(raw.slice);
    return this.spend.getSpendSessions(access, user.id, {
      ...parseSpendPeriodQuery(raw),
      slice,
      key: raw.key ?? '',
      tagKey: parseSpendTagKey(raw.tagKey),
      effort: parseSpendSessionsEffort(raw.effort, slice),
    });
  }
}

@Controller('api/v1/repositories')
@UseGuards(SessionAuthGuard)
export class RepositoryBudgetsController {
  private readonly routes: BudgetRoutes;

  constructor(
    private readonly budgetAccess: BudgetAccessService,
    budgetsService: BudgetsService,
    spendService: SpendService,
  ) {
    this.routes = new BudgetRoutes(budgetAccess, budgetsService, spendService);
  }

  private resolve(
    req: Request,
    repoId: number,
    teamId: number | undefined,
  ): Promise<ScopeAccess> {
    assertPositiveTeamId(teamId);
    return this.budgetAccess.resolveRepoScope(
      req.user as AuthUser,
      repoId,
      teamId,
    );
  }

  /**
   * The budgets set for one repository. Without `teamId`: your own budgets for your sessions in it.
   * With `teamId`: the budgets of the team for this repository; a budget for the whole team is not
   * among them.
   *
   * A repository or team you have no access to is a 404. In a team with restricted access only its
   * owner and managers may read this; other members get a 403.
   */
  @Get(':repoId/budgets')
  @PatReadable({
    summary: 'Budgets of a repository',
    tag: 'Budgets',
    operationId: 'listRepositoryBudgets',
    example: REPO_BUDGETS_EXAMPLE,
  })
  async listBudgets(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<BudgetsListResponse> {
    return this.routes.list(await this.resolve(req, repoId, teamId));
  }

  /**
   * What happened to the budgets, newest first: created, edited and deleted budgets, thresholds
   * that the spend crossed, and the emails sent about them. Events of a deleted budget stay in the
   * list, but the filter `budgetId` no longer finds them. When the repository or team itself is
   * removed from Log Hub, or the repository from the team, its budgets go with all their events.
   * Without `teamId`: those of your own budgets for this repository. With `teamId`: those of the
   * team's budgets for it.
   *
   * A repository or team you have no access to is a 404. In a team with restricted access only its
   * owner and managers may read this; other members get a 403.
   *
   * @param limit Most events to return, 1 to 100; a number outside is moved to the nearest of the
   *   two. Default: 50.
   */
  @Get(':repoId/budgets/events')
  @PatReadable({
    summary: 'Budget events of a repository',
    tag: 'Budgets',
    operationId: 'listRepositoryBudgetEvents',
    example: BUDGET_EVENTS_EXAMPLE,
  })
  async listBudgetEvents(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
    @Query('budgetId', new ParseIntPipe({ optional: true })) budgetId?: number,
    @Query('event') event?: string,
    @Query('before', new ParseIntPipe({ optional: true })) before?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<BudgetEventsPage> {
    return this.routes.events(await this.resolve(req, repoId, teamId), {
      budgetId,
      event,
      before,
      limit,
    });
  }

  @Post(':repoId/budgets')
  async createBudget(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Body() body: unknown,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<BudgetDto> {
    const access = await this.resolve(req, repoId, teamId);
    return this.routes.create(access, req.user as AuthUser, body);
  }

  @Put(':repoId/budgets/:budgetId')
  async updateBudget(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Param('budgetId', ParseIntPipe) budgetId: number,
    @Body() body: unknown,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<BudgetDto> {
    const access = await this.resolve(req, repoId, teamId);
    return this.routes.update(access, req.user as AuthUser, budgetId, body);
  }

  @Delete(':repoId/budgets/:budgetId')
  @HttpCode(204)
  async deleteBudget(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Param('budgetId', ParseIntPipe) budgetId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<void> {
    const access = await this.resolve(req, repoId, teamId);
    await this.routes.remove(access, req.user as AuthUser, budgetId);
  }

  /**
   * The sessions that make up one row of the spend answer, or one of its days, costliest first and
   * at most 200. The amount of a session is its whole cost, not only the part that belongs to the
   * row.
   *
   * Without `teamId`: your own sessions in the repository, which must be yours. With `teamId`: the
   * sessions of the team's members in it. A repository or team you have no access to is a 404. In a
   * team with restricted access only its owner and managers may read this; other members get a 403.
   * In such a team the sessions of members who have not yet acknowledged that the team can see them
   * are left out.
   */
  @Get(':repoId/spend/sessions')
  @PatReadable({
    summary: 'Sessions behind the spend of a repository',
    tag: 'Budgets',
    operationId: 'getRepositorySpendSessions',
    query: SPEND_SESSIONS_QUERY,
    example: SPEND_SESSIONS_EXAMPLE,
  })
  async getSpendSessions(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query() raw: SpendSessionsRawQuery,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<SpendSessionsResult> {
    const access = await this.resolve(req, repoId, teamId);
    return this.routes.spendSessions(access, req.user as AuthUser, raw);
  }

  /**
   * The cost of the sessions of one period, compared with the budget of that length if there is
   * one: a forecast, the course by day or hour, and the spend by model, user, repository, branch,
   * sub-agent, skill and MCP server.
   *
   * Without `teamId`: your own sessions in the repository, which must be yours. With `teamId`: the
   * sessions of the team's members in it. A repository or team you have no access to is a 404.
   *
   * A session counts whole, with its sub-agents and utility calls, in the period in which it
   * started. Deleted sessions and sessions without a prompt are left out. Amounts are in millionths
   * of a US dollar. A member of a team with restricted access who is not its owner or a manager
   * gets only the own spend: `restricted` is true and most other fields are empty. In such a team
   * the sessions of members who have not yet acknowledged that the team can see them are left out.
   */
  @Get(':repoId/spend')
  @PatReadable({
    summary: 'Spend of a repository',
    tag: 'Budgets',
    operationId: 'getRepositorySpend',
    query: SPEND_VIEW_QUERY,
    example: REPO_SPEND_EXAMPLE,
  })
  async getSpend(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query() raw: SpendRawQuery,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
  ): Promise<SpendView> {
    const access = await this.resolve(req, repoId, teamId);
    return this.routes.spendView(access, req.user as AuthUser, raw);
  }
}

@Controller('api/v1/teams')
@UseGuards(SessionAuthGuard)
export class TeamBudgetsController {
  private readonly routes: BudgetRoutes;

  constructor(
    private readonly budgetAccess: BudgetAccessService,
    budgetsService: BudgetsService,
    spendService: SpendService,
  ) {
    this.routes = new BudgetRoutes(budgetAccess, budgetsService, spendService);
  }

  private resolve(req: Request, teamId: number): Promise<ScopeAccess> {
    return this.budgetAccess.resolveTeamScope(req.user as AuthUser, teamId);
  }

  /**
   * The budgets set for a whole team, across all its repositories. Budgets of the team for a single
   * repository are not among them: read those with the budgets of that repository.
   *
   * A team you are not a member of is a 404. In a team with restricted access only its owner and
   * managers may read this; other members get a 403.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. You must be a member of the team.
   */
  @Get(':teamId/budgets')
  @PatReadable({
    summary: 'Budgets of a team',
    tag: 'Budgets',
    operationId: 'listTeamBudgets',
    example: TEAM_BUDGETS_EXAMPLE,
  })
  async listBudgets(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
  ): Promise<BudgetsListResponse> {
    return this.routes.list(await this.resolve(req, teamId));
  }

  /**
   * What happened to the budgets, newest first: created, edited and deleted budgets, thresholds
   * that the spend crossed, and the emails sent about them. Events of a deleted budget stay in the
   * list, but the filter `budgetId` no longer finds them. When the repository or team itself is
   * removed from Log Hub, or the repository from the team, its budgets go with all their events.
   * Only the budgets for the whole team, not those for a single repository.
   *
   * A team you are not a member of is a 404. In a team with restricted access only its owner and
   * managers may read this; other members get a 403.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. You must be a member of the team.
   *
   * @param limit Most events to return, 1 to 100; a number outside is moved to the nearest of the
   *   two. Default: 50.
   */
  @Get(':teamId/budgets/events')
  @PatReadable({
    summary: 'Budget events of a team',
    tag: 'Budgets',
    operationId: 'listTeamBudgetEvents',
    example: TEAM_BUDGET_EVENTS_EXAMPLE,
  })
  async listBudgetEvents(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Query('budgetId', new ParseIntPipe({ optional: true })) budgetId?: number,
    @Query('event') event?: string,
    @Query('before', new ParseIntPipe({ optional: true })) before?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<BudgetEventsPage> {
    return this.routes.events(await this.resolve(req, teamId), {
      budgetId,
      event,
      before,
      limit,
    });
  }

  @Post(':teamId/budgets')
  async createBudget(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Body() body: unknown,
  ): Promise<BudgetDto> {
    const access = await this.resolve(req, teamId);
    return this.routes.create(access, req.user as AuthUser, body);
  }

  @Put(':teamId/budgets/:budgetId')
  async updateBudget(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('budgetId', ParseIntPipe) budgetId: number,
    @Body() body: unknown,
  ): Promise<BudgetDto> {
    const access = await this.resolve(req, teamId);
    return this.routes.update(access, req.user as AuthUser, budgetId, body);
  }

  @Delete(':teamId/budgets/:budgetId')
  @HttpCode(204)
  async deleteBudget(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('budgetId', ParseIntPipe) budgetId: number,
  ): Promise<void> {
    const access = await this.resolve(req, teamId);
    await this.routes.remove(access, req.user as AuthUser, budgetId);
  }

  /**
   * The sessions that make up one row of the spend answer, or one of its days, costliest first and
   * at most 200. The amount of a session is its whole cost, not only the part that belongs to the
   * row.
   *
   * Covers the sessions of the team's members in all its repositories. A team you are not a member
   * of is a 404. In a team with restricted access only its owner and managers may read this; other
   * members get a 403. In such a team the sessions of members who have not yet acknowledged that
   * the team can see them are left out.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. You must be a member of the team.
   */
  @Get(':teamId/spend/sessions')
  @PatReadable({
    summary: 'Sessions behind the spend of a team',
    tag: 'Budgets',
    operationId: 'getTeamSpendSessions',
    query: SPEND_SESSIONS_QUERY,
    example: TEAM_SPEND_SESSIONS_EXAMPLE,
  })
  async getSpendSessions(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Query() raw: SpendSessionsRawQuery,
  ): Promise<SpendSessionsResult> {
    const access = await this.resolve(req, teamId);
    return this.routes.spendSessions(access, req.user as AuthUser, raw);
  }

  /**
   * The cost of the sessions of one period, compared with the budget of that length if there is
   * one: a forecast, the course by day or hour, and the spend by model, user, repository, branch,
   * sub-agent, skill and MCP server.
   *
   * Covers the sessions of the team's members in all its repositories; a session in several of them
   * counts once. A team you are not a member of is a 404.
   *
   * A session counts whole, with its sub-agents and utility calls, in the period in which it
   * started. Deleted sessions and sessions without a prompt are left out. Amounts are in millionths
   * of a US dollar. A member of a team with restricted access who is not its owner or a manager
   * gets only the own spend: `restricted` is true and most other fields are empty. In such a team
   * the sessions of members who have not yet acknowledged that the team can see them are left out.
   *
   * @param teamId Team id, from `GET /api/v1/teams`. You must be a member of the team.
   */
  @Get(':teamId/spend')
  @PatReadable({
    summary: 'Spend of a team',
    tag: 'Budgets',
    operationId: 'getTeamSpend',
    query: SPEND_VIEW_QUERY,
    example: TEAM_SPEND_EXAMPLE,
  })
  async getSpend(
    @Req() req: Request,
    @Param('teamId', ParseIntPipe) teamId: number,
    @Query() raw: SpendRawQuery,
  ): Promise<SpendView> {
    const access = await this.resolve(req, teamId);
    return this.routes.spendView(access, req.user as AuthUser, raw);
  }
}
