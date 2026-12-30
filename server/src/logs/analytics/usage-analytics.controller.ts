import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { SessionAuthGuard } from '../../auth/guards/session-auth.guard';
import {
  buildAttributeTypeLookup,
  normalizeRepeatableParam,
  parseAttributeFilters,
  type ParsedAttributeFilter,
  validateAttributeFilterTypes,
} from '../attribute-filter.sql';
import { BudgetAccessService } from '../budgets/budget-access.service';
import { assertPositiveTeamId } from '../budgets/budget-query';
import type { BudgetBurnView } from '../budgets/budgets.types';
import { SpendService } from '../budgets/spend.service';
import { RepositoriesService } from '../repositories.service';
import type { AuthUser } from '../repositories.service';
import { SessionAttributionService } from '../session-attribution/session-attribution.service';
import { parseTagFilters } from '../tag-filter.sql';
import { ActiveSessionsService } from './active-sessions.service';
import { ClaudeVersionUsageService } from './claude-version-usage.service';
import {
  parseActiveSessionsLimit,
  parseAnalyticsQuery,
  parseCsvParam,
} from './analytics-query';
import { ProductivityAnalyticsService } from './productivity-analytics.service';
import type { AnalyticsScope } from './scoped-sessions.sql';
import { TokenAnalyticsService } from './token-analytics.service';
import { ToolAnalyticsService } from './tool-analytics.service';
import type {
  ActiveSessionsResponse,
  ClaudeVersionUsageResponse,
  ProductivityAnalyticsResponse,
  TokenAnalyticsResponse,
  ToolAnalyticsResponse,
} from './usage-analytics.types';
import { REQUIRED_PERIOD } from '../../pat/api-parameters';
import { PatReadable } from '../../pat/pat-readable.decorator';
import {
  TOOL_ANALYTICS_EXAMPLE,
  TOKEN_ANALYTICS_EXAMPLE,
  PRODUCTIVITY_ANALYTICS_EXAMPLE,
  ACTIVE_SESSIONS_EXAMPLE,
  CLAUDE_VERSION_USAGE_EXAMPLE,
  BUDGET_BURN_EXAMPLE,
} from './usage-analytics.api-examples';

/**
 * The four repository-scope usage-analytics endpoints.
 *
 * A separate controller because `repositories.controller.ts` is already ~2,050 lines. Guard,
 * ownership assertion and team-visibility resolution are identical to
 * `reports.controller.ts` — the four `reports/*` counterparts delegate to these same services
 * and return these same DTOs, so a report can never disagree with its analytics view.
 */
@Controller('api/v1/repositories')
@UseGuards(SessionAuthGuard)
export class UsageAnalyticsController {
  constructor(
    private readonly repositoriesService: RepositoriesService,
    private readonly sessionAttributionService: SessionAttributionService,
    private readonly toolAnalyticsService: ToolAnalyticsService,
    private readonly tokenAnalyticsService: TokenAnalyticsService,
    private readonly productivityAnalyticsService: ProductivityAnalyticsService,
    private readonly activeSessionsService: ActiveSessionsService,
    private readonly claudeVersionUsageService: ClaudeVersionUsageService,
    private readonly budgetAccess: BudgetAccessService,
    private readonly spendService: SpendService,
  ) {}

  /**
   * Returns how often each tool was called, how often it failed and how long it took, and which
   * categories of files were read, each with its activity over the period. Counts the sessions that
   * started in the period, sub-agents included; deleted sessions and those without a prompt or a
   * transcript are left out. In a team with restricted access only the owner and the managers may
   * call it with `teamId`; anyone else gets a 403.
   */
  @Get(':repoId/analytics/tools')
  @PatReadable({
    summary: 'Tool usage in a repository',
    tag: 'Analytics',
    query: REQUIRED_PERIOD,
    example: TOOL_ANALYTICS_EXAMPLE,
  })
  async getToolAnalytics(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('branches') branches?: string,
    @Query('users') users?: string,
    @Query('attr') attr?: string | string[],
    @Query('tag') tag?: string | string[],
  ): Promise<ToolAnalyticsResponse> {
    const { repoIds, scope } = await this.resolveScope(req, repoId, {
      teamId,
      startDate,
      endDate,
      branches,
      users,
      attr,
      tag,
    });
    return this.toolAnalyticsService.build(repoIds, scope, { activity: true });
  }

  /**
   * Returns the tokens used, in total, by service tier and by day. Counts the sessions that started
   * in the period, sub-agents included; deleted sessions and those without a prompt or a transcript
   * are left out. In a team with restricted access only the owner and the managers may call it with
   * `teamId`; anyone else gets a 403.
   */
  @Get(':repoId/analytics/tokens')
  @PatReadable({
    summary: 'Token usage in a repository',
    tag: 'Analytics',
    query: REQUIRED_PERIOD,
    example: TOKEN_ANALYTICS_EXAMPLE,
  })
  async getTokenAnalytics(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('branches') branches?: string,
    @Query('users') users?: string,
    @Query('attr') attr?: string | string[],
    @Query('tag') tag?: string | string[],
  ): Promise<TokenAnalyticsResponse> {
    const { repoIds, scope } = await this.resolveScope(req, repoId, {
      teamId,
      startDate,
      endDate,
      branches,
      users,
      attr,
      tag,
    });
    return this.tokenAnalyticsService.build(repoIds, scope);
  }

  /**
   * Returns lines added and removed, commits and pull requests, in total and by day. Counts the
   * sessions that started in the period, sub-agents included; deleted sessions and those without a
   * prompt or a transcript are left out. In a team with restricted access only the owner and the
   * managers may call it with `teamId`; anyone else gets a 403.
   */
  @Get(':repoId/analytics/productivity')
  @PatReadable({
    summary: 'Productivity counters of a repository',
    tag: 'Analytics',
    query: REQUIRED_PERIOD,
    example: PRODUCTIVITY_ANALYTICS_EXAMPLE,
  })
  async getProductivityAnalytics(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('branches') branches?: string,
    @Query('users') users?: string,
    @Query('attr') attr?: string | string[],
    @Query('tag') tag?: string | string[],
  ): Promise<ProductivityAnalyticsResponse> {
    const { repoIds, scope } = await this.resolveScope(req, repoId, {
      teamId,
      startDate,
      endDate,
      branches,
      users,
      attr,
      tag,
    });
    return this.productivityAnalyticsService.build(repoIds, scope);
  }

  /**
   * Returns the sessions of the period with their main figures, the last active first. "Active"
   * means that the session started in the period, not that it is running now. Deleted sessions and
   * those without a prompt or a transcript are left out. In a team with restricted access only the
   * owner and the managers may call it with `teamId`; anyone else gets a 403.
   *
   * @param limit Most sessions to return, 1 to 500; another number is a 400. Default: 100.
   */
  @Get(':repoId/analytics/active-sessions')
  @PatReadable({
    summary: 'Active sessions of a repository',
    tag: 'Analytics',
    query: REQUIRED_PERIOD,
    example: ACTIVE_SESSIONS_EXAMPLE,
  })
  async getActiveSessions(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('branches') branches?: string,
    @Query('users') users?: string,
    @Query('attr') attr?: string | string[],
    @Query('tag') tag?: string | string[],
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<ActiveSessionsResponse> {
    const { repoIds, scope } = await this.resolveScope(req, repoId, {
      teamId,
      startDate,
      endDate,
      branches,
      users,
      attr,
      tag,
    });
    return this.activeSessionsService.build(
      repoIds,
      scope,
      parseActiveSessionsLimit(limit),
    );
  }

  /**
   * Returns, for each user, how many sessions ran a version of Claude Code older than the stable
   * release of that moment. Counts the sessions that started in the period, without sub-agents;
   * deleted sessions and those without a prompt or a transcript are left out. Users without a
   * session that could be checked are left out. In a team with restricted access only the owner and
   * the managers may call it with `teamId`; anyone else gets a 403.
   */
  @Get(':repoId/analytics/claude-versions')
  @PatReadable({
    summary: 'Claude Code versions used in a repository',
    tag: 'Analytics',
    query: REQUIRED_PERIOD,
    example: CLAUDE_VERSION_USAGE_EXAMPLE,
  })
  async getClaudeVersionUsage(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('branches') branches?: string,
    @Query('users') users?: string,
    @Query('attr') attr?: string | string[],
    @Query('tag') tag?: string | string[],
  ): Promise<ClaudeVersionUsageResponse> {
    const { repoIds, scope } = await this.resolveScope(req, repoId, {
      teamId,
      startDate,
      endDate,
      branches,
      users,
      attr,
      tag,
    });
    return this.claudeVersionUsageService.build(repoIds, scope);
  }

  // Budget burn (2026-11-05 budgets-threshold-alerts, DD-19): the cumulative spend line of one
  // budget's current period. Same gate as the other `analytics/*` routes (`assertRepoAccess`,
  // then 403 for a team view without `analyticsAllowed`); the data comes from `SpendService`
  // only, so it always agrees with the Spend tab. `branches` / `users` narrow only the line.
  /**
   * Returns the spend of the current period of one budget as a growing line, with a forecast and
   * the period before it. Without a budget: the spend of the running calendar month. The `branches`
   * and `users` filters change only the lines, not the totals. In a team with restricted access
   * only the owner and the managers may call it with `teamId`; anyone else gets a 403.
   *
   * @param budgetId Id of a budget, from the budget list of the same repository; another id is a
   *   404. Without it: the first budget there is, in the order month, week, day.
   * @param tz IANA time zone, such as `Europe/Berlin`, in which the month starts and ends when
   *   the repository has no budget. Always needed: a missing or unknown zone is a 400. A budget is
   *   always computed in its own time zone.
   */
  @Get(':repoId/analytics/budget-burn')
  @PatReadable({
    summary: 'Cumulative spend in the current period of a budget',
    tag: 'Analytics',
    query: { tz: { required: true } },
    example: BUDGET_BURN_EXAMPLE,
  })
  async getBudgetBurn(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query('teamId', new ParseIntPipe({ optional: true })) teamId?: number,
    @Query('budgetId', new ParseIntPipe({ optional: true })) budgetId?: number,
    @Query('branches') branches?: string,
    @Query('users') users?: string,
    @Query('tz') tz?: string,
  ): Promise<BudgetBurnView> {
    assertPositiveTeamId(teamId);
    const user = req.user as AuthUser;
    const access = await this.budgetAccess.resolveRepoScope(
      user,
      repoId,
      teamId,
    );
    if (teamId !== undefined && !access.teamScope.analyticsAllowed) {
      throw new ForbiddenException();
    }
    return this.spendService.getBudgetBurn(access, user.id, {
      budgetId,
      branches: parseCsvParam(branches),
      users: parseCsvParam(users),
      tz: tz ?? '',
    });
  }

  /**
   * Validates the shared query params and resolves the repositories and visibility scope the
   * caller is entitled to — `assertRepoAccess` throws 403 for a repo the user cannot reach, and
   * `resolveTeamScope` decides which members' sessions a team query may see.
   *
   * Analytics is gated once, here, for all four routes — in a
   * `restricted` team only the team owner and a `manager` may read it, so a plain member and
   * an `adlc trainer` without `manager` get a 403 rather than a silently self-scoped chart.
   * The gate is deliberately keyed on `teamId !== undefined`: the personal view is always the
   * caller's own data and is never gated.
   *
   * Also parses+validates the repeatable `attr=<key>:<op>:<value>`
   * filter against this repo's resolved attribute definitions and splices
   * it into the returned `AnalyticsScope`, which `loadScopedRootSessions()` applies for all
   * four of these routes.
   */
  private async resolveScope(
    req: Request,
    repoId: number,
    raw: {
      teamId?: number;
      startDate?: string;
      endDate?: string;
      branches?: string;
      users?: string;
      attr?: string | string[];
      tag?: string | string[];
    },
  ): Promise<{ repoIds: number[]; scope: AnalyticsScope }> {
    const query = parseAnalyticsQuery(raw);
    // `tag=<key>[:<value>]` (2026-11-24 otel-session-tags): shape-only parse, 400 on an
    // empty key, before any DB work. Tag keys are free-form, so nothing is validated against
    // definitions; `loadScopedRootSessions()` applies them.
    const tagFilters = parseTagFilters(raw.tag);
    const user = req.user as AuthUser;

    const repo = await this.repositoriesService.assertRepoAccess(
      user,
      repoId,
      query.teamId,
    );
    const repoIds = await this.repositoriesService.resolveRepoIds(
      repoId,
      repo.repoUrl,
      query.teamId,
    );
    const teamScope = await this.repositoriesService.resolveTeamScope(
      user,
      query.teamId,
    );
    if (query.teamId !== undefined && !teamScope.analyticsAllowed) {
      throw new ForbiddenException();
    }

    const attributeFilters = await this.resolveAttributeFilters(
      user.id,
      repo.repoUrl,
      raw.attr,
      query.teamId,
    );

    return {
      repoIds,
      scope: {
        teamId: query.teamId,
        requesterUserId: user.id,
        scope: teamScope,
        startDate: query.startDate,
        endDate: query.endDate,
        branches: query.branches,
        users: query.users,
        attributeFilters,
        tagFilters,
      },
    };
  }

  /**
   * Shared by both this controller and `ReportsController`'s identical `resolveUsageScope()` —
   * parses the repeatable `attr=` param and 400s an operator/type mismatch against the repo's
   * resolved attribute definitions. Resolving definitions unconditionally
   * (not only when `attr=` is present) mirrors `getRepositorySessions()`'s own choice in
   * `repositories.controller.ts`, for the same reason: cheap, and keeps this one call site the
   * only place that decides "unknown key" for this route family.
   */
  private async resolveAttributeFilters(
    userId: number,
    repoUrl: string,
    attrParam: string | string[] | undefined,
    teamId?: number,
  ): Promise<ParsedAttributeFilter[]> {
    const filters = parseAttributeFilters(normalizeRepeatableParam(attrParam));
    if (filters.length === 0) return filters;

    const { attributes } =
      await this.sessionAttributionService.resolveDefinitions(
        userId,
        repoUrl,
        teamId,
      );
    validateAttributeFilterTypes(filters, buildAttributeTypeLookup(attributes));
    return filters;
  }
}
