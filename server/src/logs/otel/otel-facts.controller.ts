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
import type { TeamScope } from '../team-scope';
import { isValidOtelTimeZone } from './otel-classify';
import type { OtelCoverageResponse } from './otel-coverage';
import type { OtelReadScope } from './otel-facts-read.sql';
import { OTEL_MAX_PERIOD_DAYS } from './otel-facts.constants';
import { OtelFactsReader } from './otel-facts.reader';
import type {
  OtelCallsFilter,
  OtelSplit,
  RepoOtelFactsQuery,
  RepoOtelFactsResponse,
  RepoOtelStackBy,
  SessionOtelQuery,
  SessionOtelResponse,
  SessionOtelStackBy,
} from './otel-facts.types';
import {
  REPO_OTEL_FACTS_EXAMPLE,
  SESSION_OTEL_EXAMPLE,
  SESSION_OTEL_COVERAGE_EXAMPLE,
} from './otel.api-examples';
import {
  PatReadable,
  type PatReadableQueryParameter,
} from '../../pat/pat-readable.decorator';

const DAY_MS = 86_400_000;
const CALLS_FILTERS: readonly OtelCallsFilter[] = [
  'all',
  'hidden',
  'transcript',
];
const REPO_INTERVALS = ['auto', '5m', '1h', '1d'] as const;
const SESSION_INTERVALS = ['auto', '5m', '1h'] as const;
const REPO_STACK_BY: readonly RepoOtelStackBy[] = [
  'structure',
  'querySource',
  'model',
  'ccVersion',
  'skill',
  'mcpServer',
  'effort',
  'speed',
  'model_effort',
];
const SESSION_STACK_BY: readonly SessionOtelStackBy[] = [
  'structure',
  'querySource',
  'model',
  'skill',
  'mcpServer',
  'effort',
  'speed',
  'model_effort',
];
/** Opt-in `split=` values (2026-12-11 effort-level-per-call); absent / empty = unsplit. */
const SPLITS: readonly OtelSplit[] = ['effort'];

/** The optional `split` parameter: `effort`, or null (unsplit) when absent or empty. */
export function splitParam(raw: RawQuery): OtelSplit | null {
  const value = single(raw, 'split');
  if (value === undefined || value === '') return null;
  return enumParam(raw, 'split', SPLITS, 'effort');
}
/** Upper bounds on free-text parameters. */
const TEXT_MAX_CHARS = 255;
const TZ_MAX_CHARS = 64;
const CURSOR_MAX_CHARS = 64;
/** Most values one repeatable filter (`model`, `ccVersion`) may carry. */
const FILTER_MAX_VALUES = 100;

export type RawQuery = Record<string, unknown>;

/** The `tz` of the OTEL routes, for the API reference. */
export const OTEL_TZ_PARAMETER: PatReadableQueryParameter = {
  description:
    'IANA time zone, such as `Europe/Berlin`, in which chart buckets start.',
  schema: { type: 'string', default: 'UTC', maxLength: TZ_MAX_CHARS },
};

const OTEL_TEAM_ID_PARAMETER: PatReadableQueryParameter = {
  schema: { type: 'integer', minimum: 1 },
};

/** The query that the facts of a repository and of a team share, for the API reference. */
export const OTEL_FACTS_QUERY: Record<string, PatReadableQueryParameter> = {
  from: {
    description: 'Start of the period, ISO 8601, inclusive.',
    schema: { type: 'string' },
    required: true,
  },
  to: {
    description:
      'End of the period, ISO 8601; must be after `from` and at most 93 days later. A date without a time means midnight UTC, so that day is not included.',
    schema: { type: 'string' },
    required: true,
  },
  model: {
    description:
      'Keeps the calls of this model, by exact name. Can be repeated, up to 100 values: any of them matches. Without it: all models.',
    schema: { type: 'array', items: { type: 'string' } },
  },
  ccVersion: {
    description:
      'Keeps the calls made by this version of Claude Code. Can be repeated, up to 100 values: any of them matches. Without it: all versions.',
    schema: { type: 'array', items: { type: 'string' } },
  },
  calls: {
    description:
      '`transcript` keeps the calls of the main thread and of sub-agents, `hidden` the utility calls that Claude Code makes beside them, such as for a session title.',
    schema: { type: 'string', enum: CALLS_FILTERS, default: 'all' },
  },
  interval: {
    description:
      'Length of one chart bucket. `auto` follows from the period: `5m` up to one day, `1h` up to 14 days, else `1d`.',
    schema: { type: 'string', enum: REPO_INTERVALS, default: 'auto' },
  },
  tz: OTEL_TZ_PARAMETER,
  split: {
    description:
      '`effort` splits the rows of `flows` by effort level. Without it: not split.',
    schema: { type: 'string', enum: SPLITS },
  },
};

/** A single-valued query parameter (a repeated one is a 400). */
export function single(raw: RawQuery, name: string): string | undefined {
  const value = raw[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new BadRequestException(`${name} must be given once`);
  }
  return value;
}

/**
 * A repeatable filter: `name=a&name=b` (Express 5's simple parser gives a string or an array)
 * and the bracket form `name[]=a` are both accepted; empty values are ignored.
 */
export function repeatable(raw: RawQuery, name: string): string[] {
  const values: string[] = [];
  for (const key of [name, `${name}[]`]) {
    const value = raw[key];
    if (value === undefined) continue;
    const list = Array.isArray(value) ? (value as unknown[]) : [value];
    for (const item of list) {
      if (typeof item !== 'string') {
        throw new BadRequestException(`${name} must be a list of strings`);
      }
      if (item.length > TEXT_MAX_CHARS) {
        throw new BadRequestException(
          `${name} values must be at most ${TEXT_MAX_CHARS} characters`,
        );
      }
      if (item !== '') values.push(item);
    }
  }
  if (values.length > FILTER_MAX_VALUES) {
    throw new BadRequestException(
      `${name} takes at most ${FILTER_MAX_VALUES} values`,
    );
  }
  return [...new Set(values)];
}

export function enumParam<T extends string>(
  raw: RawQuery,
  name: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const value = single(raw, name);
  if (value === undefined || value === '') return fallback;
  if (!(allowed as readonly string[]).includes(value)) {
    throw new BadRequestException(
      `${name} must be one of ${allowed.join(', ')}`,
    );
  }
  return value as T;
}

function requiredDate(raw: RawQuery, name: string): Date {
  const value = single(raw, name);
  if (value === undefined || value === '') {
    throw new BadRequestException(`${name} is required`);
  }
  const date = new Date(value);
  if (isNaN(date.getTime())) {
    throw new BadRequestException(`${name} must be a valid ISO 8601 date`);
  }
  return date;
}

/** IANA time zone (DD-18): default `UTC`, an unknown name is a 400. */
export function tzParam(raw: RawQuery): string {
  const value = single(raw, 'tz');
  if (value === undefined || value === '') return 'UTC';
  if (value.length > TZ_MAX_CHARS || !isValidOtelTimeZone(value)) {
    throw new BadRequestException('tz must be a valid IANA time zone name');
  }
  return value;
}

/** Optional positive `teamId` (as on the Tools/MCP routes). */
function teamIdParam(raw: RawQuery): number | undefined {
  const value = single(raw, 'teamId');
  if (value === undefined || value === '') return undefined;
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id <= 0) {
    throw new BadRequestException('teamId must be a positive integer');
  }
  return id;
}

/** The repository facts query (API changes): validated before any access check. */
export function parseRepoOtelFactsQuery(raw: RawQuery): RepoOtelFactsQuery {
  const from = requiredDate(raw, 'from');
  const to = requiredDate(raw, 'to');
  if (to.getTime() <= from.getTime()) {
    throw new BadRequestException('to must be after from');
  }
  if (to.getTime() - from.getTime() > OTEL_MAX_PERIOD_DAYS * DAY_MS) {
    throw new BadRequestException(
      `the period must be at most ${OTEL_MAX_PERIOD_DAYS} days`,
    );
  }
  return {
    from,
    to,
    models: repeatable(raw, 'model'),
    ccVersions: repeatable(raw, 'ccVersion'),
    calls: enumParam(raw, 'calls', CALLS_FILTERS, 'all'),
    interval: enumParam(raw, 'interval', REPO_INTERVALS, 'auto'),
    stackBy: enumParam(raw, 'stackBy', REPO_STACK_BY, 'structure'),
    tz: tzParam(raw),
    teamId: teamIdParam(raw) ?? null,
    split: splitParam(raw),
  };
}

/** The session OTEL query (API changes). */
export function parseSessionOtelQuery(raw: RawQuery): SessionOtelQuery {
  const since = single(raw, 'since');
  if (since !== undefined && since.length > CURSOR_MAX_CHARS) {
    throw new BadRequestException(
      `since must be at most ${CURSOR_MAX_CHARS} characters`,
    );
  }
  return {
    interval: enumParam(raw, 'interval', SESSION_INTERVALS, 'auto'),
    stackBy: enumParam(raw, 'stackBy', SESSION_STACK_BY, 'structure'),
    tz: tzParam(raw),
    since: since === undefined || since === '' ? null : since,
    teamId: teamIdParam(raw) ?? null,
  };
}

/**
 * The OTEL tab routes of the repository and session views (2026-10-30 otel-tabs-traces, DD-6,
 * DD-19). Cookie-session auth; no GET mutates anything.
 *
 * - `GET :repoId/otel/facts` — the repository tab. With `teamId` (team context) it is refused
 *   with 403 when the caller's team scope does not allow analytics, the gate of
 *   `usage-analytics.controller.ts` (FR-34); without `teamId` (the personal view) there is no
 *   gate.
 * - `GET :repoId/sessions/:sessionId/otel` — the session tab, snapshot or `since=` delta. It
 *   follows the session's usual visibility (no analytics gate); a session outside the scope
 *   answers with an empty response, never 404.
 * - `GET :repoId/sessions/:sessionId/otel-coverage` — the session's OTEL coverage facts
 *   (2026-12-10 otel-loss-waf-heal, FR-5), same scope as the session tab; a session that is
 *   unknown or outside the scope is a 404 (only the optional `teamId` is read from the query).
 */
@Controller('api/v1/repositories')
@UseGuards(SessionAuthGuard)
export class OtelFactsController {
  constructor(
    private readonly repositoriesService: RepositoriesService,
    private readonly reader: OtelFactsReader,
  ) {}

  /**
   * The repo scope both routes resolve — a private copy of `ToolMonitoringController`'s
   * `resolveReadScope` (DD-6), calling the same three `RepositoriesService` methods:
   * `assertRepoAccess` 403s a repository the caller cannot reach, `resolveRepoIds` widens a team
   * view to every member's row for the URL, and `resolveTeamScope` gives the owner row filter
   * and the masking scope.
   */
  private async resolveReadScope(
    user: AuthUser,
    repoId: number,
    teamId: number | undefined,
  ): Promise<{ scope: OtelReadScope; teamScope: TeamScope }> {
    const repo = await this.repositoriesService.assertRepoAccess(
      user,
      repoId,
      teamId,
    );
    const [teamScope, repoIds] = await Promise.all([
      this.repositoriesService.resolveTeamScope(user, teamId),
      this.repositoriesService.resolveRepoIds(repoId, repo.repoUrl, teamId),
    ]);
    return { scope: { repoIds, teamScope }, teamScope };
  }

  /**
   * What Claude Code itself reported about its API calls through OpenTelemetry in a period: cost
   * and tokens as a chart, totals compared with the period before, and the same calls by model,
   * user, branch, source and session. Costs are those that Claude Code reported, so they can differ
   * from the costs Log Hub computes from transcripts. Only sessions with OpenTelemetry data are in
   * the numbers; `coverage` tells how many have none. Deleted sessions are left out.
   *
   * Calls are assigned to the period by their own time, not by the start of the session, in steps
   * of 5 minutes. Calls of sub-agents count for the session that started them.
   *
   * Without `teamId`: your own sessions in the repository, which must be yours. With `teamId`: the
   * sessions of the team's members in it; in a team with restricted access only its owner and
   * managers may read them, other members get a 403, and the sessions of members who have not yet
   * acknowledged that the team can see them are left out. A repository or team you have no access
   * to is a 404.
   */
  @Get(':repoId/otel/facts')
  @PatReadable({
    summary: 'OpenTelemetry facts of a repository',
    tag: 'OpenTelemetry',
    query: {
      ...OTEL_FACTS_QUERY,
      stackBy: {
        description:
          'What the chart buckets are split by; `structure` is main thread, sub-agent or hidden utility call, `model_effort` is the model together with the effort level.',
        schema: { type: 'string', enum: REPO_STACK_BY, default: 'structure' },
      },
      teamId: OTEL_TEAM_ID_PARAMETER,
    },
    example: REPO_OTEL_FACTS_EXAMPLE,
  })
  async getRepoOtelFacts(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Query() raw: RawQuery,
  ): Promise<RepoOtelFactsResponse> {
    const query = parseRepoOtelFactsQuery(raw);
    const user = req.user as AuthUser;
    const teamId = query.teamId ?? undefined;
    const { scope, teamScope } = await this.resolveReadScope(
      user,
      repoId,
      teamId,
    );
    if (teamId !== undefined && !teamScope.analyticsAllowed) {
      throw new ForbiddenException();
    }
    return this.reader.getRepoOtelFacts({
      scope,
      query,
      requesterUserId: user.id,
    });
  }

  /**
   * Every API call and every trace span that Claude Code reported for one session and its
   * sub-agents through OpenTelemetry, with totals and a chart. For a running session, ask again
   * with `since` to get only what has changed.
   *
   * The id of a sub-agent session gives the data of the whole session it belongs to. A session that
   * is unknown, that you may not see or that has no OpenTelemetry data is not an error: the answer
   * is empty and `status.hasOtel` is false. Only a repository or team you have no access to is a
   * 404.
   */
  @Get(':repoId/sessions/:sessionId/otel')
  @PatReadable({
    summary: 'OpenTelemetry data of a session',
    tag: 'OpenTelemetry',
    query: {
      interval: {
        description:
          'Length of one chart bucket. `auto` is `5m` for a session of up to one day, else `1h`.',
        schema: { type: 'string', enum: SESSION_INTERVALS, default: 'auto' },
      },
      stackBy: {
        description:
          'What the chart buckets are split by; `structure` is main thread, sub-agent or hidden utility call, `model_effort` is the model together with the effort level.',
        schema: {
          type: 'string',
          enum: SESSION_STACK_BY,
          default: 'structure',
        },
      },
      tz: OTEL_TZ_PARAMETER,
      since: {
        description:
          'The `cursor` of an earlier answer: returns only what has changed since then, with `full: false`. Without it, or with a cursor the server does not know: everything.',
        schema: { type: 'string', maxLength: CURSOR_MAX_CHARS },
      },
      teamId: OTEL_TEAM_ID_PARAMETER,
    },
    example: SESSION_OTEL_EXAMPLE,
  })
  async getSessionOtel(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Param('sessionId') sessionId: string,
    @Query() raw: RawQuery,
  ): Promise<SessionOtelResponse> {
    if (sessionId.length === 0 || sessionId.length > TEXT_MAX_CHARS) {
      throw new BadRequestException('sessionId is invalid');
    }
    const query = parseSessionOtelQuery(raw);
    const user = req.user as AuthUser;
    const { scope } = await this.resolveReadScope(
      user,
      repoId,
      query.teamId ?? undefined,
    );
    return this.reader.getSessionOtel({
      scope,
      sessionId,
      query,
      requesterUserId: user.id,
    });
  }

  /**
   * Compares the transcripts of a session and its sub-agents with its OpenTelemetry data: how many
   * API calls the transcripts hold that the telemetry does not, and what they cost. It explains why
   * the cost computed by Log Hub is higher than the one Claude Code reported.
   *
   * A session that is unknown, or that you may not see, is a 404.
   */
  @Get(':repoId/sessions/:sessionId/otel-coverage')
  @PatReadable({
    summary: 'How much OpenTelemetry data a session has',
    tag: 'OpenTelemetry',
    query: { teamId: OTEL_TEAM_ID_PARAMETER },
    example: SESSION_OTEL_COVERAGE_EXAMPLE,
  })
  async getSessionOtelCoverage(
    @Req() req: Request,
    @Param('repoId', ParseIntPipe) repoId: number,
    @Param('sessionId') sessionId: string,
    @Query() raw: RawQuery,
  ): Promise<OtelCoverageResponse> {
    if (sessionId.length === 0 || sessionId.length > TEXT_MAX_CHARS) {
      throw new BadRequestException('sessionId is invalid');
    }
    const teamId = teamIdParam(raw);
    const user = req.user as AuthUser;
    const { scope } = await this.resolveReadScope(user, repoId, teamId);
    const coverage = await this.reader.getSessionOtelCoverage({
      scope,
      sessionId,
    });
    if (coverage === null) throw new NotFoundException();
    return coverage;
  }
}
