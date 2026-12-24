// Example answers of the tool version routes for the API reference (`example` of `@PatReadable`).
// All data is invented. Constants only: the generator reads them without running the code.
import type { AiToolVersionsResponse } from './ai-tool-versions.types';

export const AI_TOOL_VERSIONS_EXAMPLE: AiToolVersionsResponse = {
  toolName: 'claude-code',
  fetchedAt: '2026-11-10T06:00:00.000Z',
  history: [
    {
      versions: { latest: '2.1.308', stable: '2.1.301' },
      effectiveFrom: '2026-11-04T06:00:00.000Z',
    },
    {
      versions: { latest: '2.1.310', stable: '2.1.304' },
      effectiveFrom: '2026-11-09T06:00:00.000Z',
    },
  ],
};
