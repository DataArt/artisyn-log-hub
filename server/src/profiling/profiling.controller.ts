import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  UseGuards,
  type CanActivate,
} from '@nestjs/common';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { AdminGuard } from '../common/guards/admin.guard';
import { TabSummaryDto } from './dto/tab-summary.dto';
import { profilingBridge, type Finding } from './profiling-bridge';

export interface ProfilingState {
  /** Whether the server runs in the profiling mode. */
  enabled: boolean;
  /** Last seen first; empty while the mode is off. */
  findings: Finding[];
}

/** A guard, so that with the mode off a malformed body gets 404 as well. */
class ProfilingOnGuard implements CanActivate {
  canActivate(): boolean {
    if (!profilingBridge()) throw new NotFoundException();
    return true;
  }
}

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;

/** False for anything that may carry an id or a query: only templates are stored. */
function isApiRouteTemplate(route: string): boolean {
  return (
    /^[A-Z]+ \/api\/[\w./:*{}()-]*$/.test(route) &&
    !UUID.test(route) &&
    !route.split('/').some((segment) => /^\d+$/.test(segment))
  );
}

@Controller('api/v1/perf')
@UseGuards(SessionAuthGuard, ProfilingOnGuard)
export class TabSummaryController {
  /** What the browser probe measured in session tabs. 404 while the profiling mode is off. */
  @Post('tab-summary')
  @HttpCode(204)
  record(@Body() { records }: TabSummaryDto): void {
    profilingBridge()?.recordTabs(
      records.map(({ tab, requests, walks }) => ({
        tab,
        requests: requests.filter(({ route }) => isApiRouteTemplate(route)),
        walks,
      })),
    );
  }
}

@Controller('api/v1/admin/profiling')
@UseGuards(SessionAuthGuard, AdminGuard)
export class ProfilingAdminController {
  /** The findings of all days on disk, merged over the cluster workers. For admins only. */
  @Get()
  getState(): ProfilingState {
    const bridge = profilingBridge();
    return {
      enabled: bridge !== undefined,
      findings: bridge?.findings() ?? [],
    };
  }
}
