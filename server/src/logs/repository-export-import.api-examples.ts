// Example answers of the export routes for the API reference (`example` of `@PatReadable`).
// All data is invented. Constants only: the generator reads them without running the code.
import type { ScopeSummary } from './repository-export-import.service';

export const EXPORT_SCOPE_SUMMARY_EXAMPLE: ScopeSummary = {
  sessionCount: 42,
  approxUncompressedBytes: 61800000,
};

export const EXPORT_STATUS_EXAMPLE = {
  status: 'running',
  processed: 20,
  total: 42,
};
