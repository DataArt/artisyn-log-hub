import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { SessionAuthGuard } from '../../auth/guards/session-auth.guard';
import type { AuthUser } from '../repositories.service';
import {
  OTEL_TZ_PARAMETER,
  single,
  splitParam,
  tzParam,
  type RawQuery,
} from './otel-facts.controller';
import { OtelLiveReader } from './otel-live.reader';
import type {
  OtelLiveResponse,
  OtelLiveStatusResponse,
} from './otel-live.types';
import {
  OTEL_LIVE_STATUS_EXAMPLE,
  OTEL_LIVE_EXAMPLE,
} from './otel.api-examples';
import { PatReadable } from '../../pat/pat-readable.decorator';

/** Upper bound on a node key (`agent:<root>:<255-char agent id>@<team>` fits well inside). */
const NODE_KEY_MAX_CHARS = 320;

/** An optional node-key parameter: empty = absent, too long = 400 (grammar is the reader's). */
function nodeKeyParam(raw: RawQuery, name: string): string | undefined {
  const value = single(raw, name);
  if (value === undefined || value === '') return undefined;
  if (value.length > NODE_KEY_MAX_CHARS) {
    throw new BadRequestException(`${name} is not a valid live node key`);
  }
  return value;
}

/**
 * OTEL Live view (2026-11-04 otel-live-view): the header status and the live tree. Both routes
 * are user-wide — the caller's own sessions plus every team they belong to, each filtered by its
 * team scope — so they take no repository or team id.
 */
@Controller('api/v1/otel/live')
@UseGuards(SessionAuthGuard)
export class OtelLiveController {
  constructor(private readonly reader: OtelLiveReader) {}

  // Declared before `@Get()` so the literal path is matched first.
  /**
   * How many sessions are running right now, and what they have cost so far. A session or agent is
   * live when its OpenTelemetry data shows activity in the last 10 minutes; sessions that send no
   * such data are not seen.
   *
   * Covers your own sessions and those of the teams you are a member of. In a team with restricted
   * access where you are neither the owner nor a manager, only your own sessions count. As its
   * owner or a manager you see those of the members who have acknowledged that the team can see
   * them. Deleted sessions and sessions without a repository are left out.
   */
  @Get('status')
  @PatReadable({
    summary: 'Status of the live view',
    tag: 'OpenTelemetry',
    operationId: 'getOtelLiveStatus',
    example: OTEL_LIVE_STATUS_EXAMPLE,
  })
  async getStatus(@Req() req: Request): Promise<OtelLiveStatusResponse> {
    return this.reader.getStatus(req.user as AuthUser);
  }

  /**
   * The sessions that are running right now as a tree: teams, repositories, sessions and agents,
   * with the cost of each; and for one node of the tree its activity over the last 2 hours. It is
   * built from OpenTelemetry data, so sessions that send none are not in it.
   *
   * Covers your own sessions and those of the teams you are a member of. In a team with restricted
   * access where you are neither the owner nor a manager, only your own sessions are shown. As its
   * owner or a manager you see those of the members who have acknowledged that the team can see
   * them. Deleted sessions and sessions without a repository are left out. A session or agent is
   * live when it had activity in the last 10 minutes; those that ended within the last 2 hours stay
   * in the tree with `live: false`. What you name in `node` or `panel` stays longer: a session or
   * agent up to 24 hours after its last activity, a team or repository even when nothing runs in
   * it.
   */
  @Get()
  @PatReadable({
    summary: 'Live tree of running sessions',
    tag: 'OpenTelemetry',
    operationId: 'getOtelLive',
    query: {
      node: {
        description:
          'Which node of the tree to show in `view`: `home` (everything), `team:<team id>`, `noteam` (your sessions that no team of yours shows), `repo:<repoId>` with the `repoId` of a repository node of this answer (in a team it can differ from your own repository id), `session:<rootId>` or `agent:<rootId>:<agent id>`, or the `key` of a node in the answer, which ends in `@<team id>` or `@noteam` to name one of several places in the tree. A node that is not there any more, or that you may not see, is replaced by `home`; a text that is no such key is a 400.',
        schema: {
          type: 'string',
          default: 'home',
          maxLength: NODE_KEY_MAX_CHARS,
        },
      },
      panel: {
        description:
          'Which node to describe in `details`, in the same format as `node`. Without it, or when that node is not available, `details` is null; a text that is no such key is a 400.',
        schema: { type: 'string', maxLength: NODE_KEY_MAX_CHARS },
      },
      tz: {
        ...OTEL_TZ_PARAMETER,
        description:
          'IANA time zone, such as `Europe/Berlin`. It is only repeated in the answer: all buckets here are 5 minutes long and the same in every time zone.',
      },
      split: {
        description:
          '`effort` splits `buckets` and `flows` of `view` and `topModels` of `details` by effort level. Without it: not split.',
        schema: { type: 'string', enum: ['effort'] },
      },
    },
    example: OTEL_LIVE_EXAMPLE,
  })
  async getLive(
    @Req() req: Request,
    @Query() raw: RawQuery,
  ): Promise<OtelLiveResponse> {
    const node = nodeKeyParam(raw, 'node') ?? 'home';
    const panel = nodeKeyParam(raw, 'panel');
    const tz = tzParam(raw);
    const split = splitParam(raw);
    return this.reader.getLive(req.user as AuthUser, {
      node,
      panel,
      tz,
      splitEffort: split === 'effort',
    });
  }
}
