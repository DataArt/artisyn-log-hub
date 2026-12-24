import {
  Controller,
  Get,
  NotFoundException,
  Param,
  UseGuards,
} from '@nestjs/common';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { AI_TOOLS } from './ai-tool-versions.constants';
import { AiToolVersionsService } from './ai-tool-versions.service';
import type { AiToolVersionsResponse } from './ai-tool-versions.types';
import { PatReadable } from '../pat/pat-readable.decorator';
import { AI_TOOL_VERSIONS_EXAMPLE } from './ai-tool-versions.api-examples';

/** Release-version history of known AI tools (e.g. `claude-code`). */
@Controller('api/v1/ai-tool-versions')
@UseGuards(SessionAuthGuard)
export class AiToolVersionsController {
  constructor(private readonly aiToolVersionsService: AiToolVersionsService) {}

  /**
   * Returns which versions of a tool were its `latest` and `stable` release over time. Log Hub
   * reads them from the npm registry regularly; the history starts when it first did.
   */
  @Get(':toolName')
  @PatReadable({
    summary: 'Released versions of an AI tool',
    tag: 'Reference data',
    operationId: 'getAiToolVersions',
    example: AI_TOOL_VERSIONS_EXAMPLE,
  })
  getHistory(
    @Param('toolName') toolName: string,
  ): Promise<AiToolVersionsResponse> {
    if (!Object.prototype.hasOwnProperty.call(AI_TOOLS, toolName)) {
      throw new NotFoundException(`Unknown AI tool "${toolName}"`);
    }
    return this.aiToolVersionsService.getHistory(toolName);
  }
}
