// A worker-thread entry with the server's real extractors, built by ncc next to the server bundle.
import { parentPort } from 'node:worker_threads';
import { extractClaudeStats } from '../../../server/src/logs/claude-extractor';
import { extractOkfDetail } from '../../../server/src/logs/okf/okf-access-extractor';
import { getServerShellParsers } from '../../../server/src/logs/okf/server-shell-parsers';
import { walkTurns } from '../../../server/src/logs/turn-walk';

void getServerShellParsers().then((parsers) => {
  parentPort?.postMessage({ ready: parsers.bash !== null && parsers.powershell !== null });
  parentPort?.on('message', (lines: object[]) => {
    const stats = extractClaudeStats(lines, '', false, new Map());
    const walk = walkTurns(lines, false);
    parentPort?.postMessage({ stats, walk, okf: typeof extractOkfDetail });
  });
});
