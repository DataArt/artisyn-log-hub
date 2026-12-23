// The server's real ingest code, bundled by build.js (as is, and with the slim-record patches).
export {
  DEFAULT_FILE_CATEGORIES,
  extractClaudeStats,
  extractFileStatsByCategory,
} from '../../../server/src/logs/claude-extractor';
export { walkTurns } from '../../../server/src/logs/turn-walk';
export { extractOkfDetail } from '../../../server/src/logs/okf/okf-access-extractor';
export { getServerShellParsers } from '../../../server/src/logs/okf/server-shell-parsers';
export {
  parseNdjsonLinesTolerant,
  stripNullChars,
} from '../../../server/src/logs/ndjson-parser';
export { stripBinaryPayloads } from '../../../packages/binary-stub/src/index';
