import { Injectable } from '@nestjs/common';
import {
  TOOL_MONITOR_DENYLIST,
  ToolMonitorConfigService,
  parseToolMonitorConfigBody,
} from '../logs/tool-monitoring/tool-monitor-config.service';
import type { ToolMonitorLevel } from '../logs/tool-monitoring/tool-monitoring.types';
import type { M2mMonitoredTool } from './dto/m2m-settings';
import type { M2mRequest } from './m2m-auth.middleware';
import type {
  M2mRepositoryLevel,
  OpenLevel,
} from './m2m-setting-levels.service';
import { M2mWriteService } from './m2m-write.service';

export interface M2mToolMonitoringTool extends M2mMonitoredTool {
  /**
   * Where the tool is enabled for the owner of the team or repository: `personal` is their own list
   * for this repository, `team` that of any of their teams that links it.
   */
  levels: ToolMonitorLevel[];
}

export interface M2mToolMonitoring {
  /** Whose list it is: `team`, or `personal` for a user's repository. */
  level: ToolMonitorLevel;
  /** Always true: the token may change the list. */
  canEdit: boolean;
  /**
   * True while this list stops the monitoring. It then stops for every tool of the people it applies
   * to, those of their other lists for this repository included.
   */
  paused: boolean;
  /** The list of this level in its stored order. */
  tools: M2mToolMonitoringTool[];
  /** Names that are refused: shells, shell builtins and the tools Claude Code or the hook need. */
  denylist: string[];
}

/** The tool-monitoring calls, the same for a team's repository and a user's repository. */
@Injectable()
export class M2mToolMonitoringService {
  constructor(
    private readonly configs: ToolMonitorConfigService,
    private readonly writes: M2mWriteService,
  ) {}

  async read(open: OpenLevel<M2mRepositoryLevel>): Promise<M2mToolMonitoring> {
    return this.view(await open());
  }

  save(
    req: M2mRequest,
    open: OpenLevel<M2mRepositoryLevel>,
    body: unknown,
  ): Promise<M2mToolMonitoring> {
    return this.writes.run(req, 'tool-monitoring.update', async () => {
      const level = await open(req);
      const config = parseToolMonitorConfigBody(body);
      const count = `${config.tools.length} tool${config.tools.length === 1 ? '' : 's'}`;
      const target = `${level.label} (${count}${config.paused ? ', paused' : ''})`;
      const changed = await this.configs.storeLevelConfig(
        level.toolMonitoring,
        config,
      );
      return { result: await this.view(level), target, changed };
    });
  }

  private async view(level: M2mRepositoryLevel): Promise<M2mToolMonitoring> {
    const { config, levels } = await this.configs.readLevelView(
      level.viewerId,
      level.toolMonitoring,
    );
    return {
      level: level.toolMonitoring.level,
      canEdit: true,
      paused: config.paused,
      tools: config.tools.map(({ name, enabled, capture }, i) => ({
        name,
        enabled,
        capture,
        levels: levels[i],
      })),
      denylist: TOOL_MONITOR_DENYLIST,
    };
  }
}
