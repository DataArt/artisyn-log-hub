/**
 * Places the session's secret findings on the Logs view (FR-17): each finding goes to the
 * rendered root turn that holds its transcript line. Findings come from the server's findings
 * table (message id, tool_use id, line); nothing is re-scanned in the browser.
 *
 * Resolution, first hit wins:
 * 1. a finding in a tool call → the turn holding that `tool_use` id (any sub-agent depth,
 *    `findTurnIndexForToolUse`);
 * 2. a message id found in the root transcript → the last rendered turn starting at or before
 *    that line;
 * 3. a message id found in a sub-agent transcript → the turn that activated that agent or one
 *    of its ancestors;
 * 4. the finding's sub-agent session id (`session.agent.sessionId`) → the turn that activated it
 *    or whose workflow ran it (a workflow's agents are not loaded as sub-agent logs).
 * Such a finding's marker sits on the turn and says it is inside a collapsed agent / workflow row.
 * A finding none of these places stays in the strip only (it has no marker).
 */
import type { SessionSecretFinding } from '../../../../models/secrets';
import { markLogWalk } from '../../../lib/mark-log-walk';
import { findTurnIndexForToolUse } from '../session-log/tool-use-turn';
import type { PromptTurn } from '../session-log/types';

type LogLine = Record<string, unknown>;

function lineIds(line: LogLine): string[] {
  const ids: string[] = [];
  if (typeof line.uuid === 'string') ids.push(line.uuid);
  const message = line.message;
  if (message !== null && typeof message === 'object') {
    const id = (message as { id?: unknown }).id;
    if (typeof id === 'string') ids.push(id);
  }
  return ids;
}

function indexOfMessage(logs: readonly LogLine[], messageId: string): number {
  return logs.findIndex((l) => lineIds(l).includes(messageId));
}

/** Root-transcript position of each turn's prompt line (-1 when it cannot be found). */
function turnStarts(
  turns: readonly PromptTurn[],
  mainLogs: readonly LogLine[],
): number[] {
  return turns.map((t) => {
    const byRef = mainLogs.indexOf(t.userEvent as unknown as LogLine);
    if (byRef >= 0) return byRef;
    return t.userEvent.uuid ? indexOfMessage(mainLogs, t.userEvent.uuid) : -1;
  });
}

function turnActivating(
  turns: readonly PromptTurn[],
  agentId: string,
  agentParentMap: ReadonlyMap<string, string | null>,
): number | null {
  const chain = new Set<string>();
  let current: string | null | undefined = agentId;
  while (current && !chain.has(current)) {
    chain.add(current);
    current = agentParentMap.get(current);
  }
  const turn = turns.find(
    (t) =>
      t.agentActivations.some((a) => chain.has(a.agentId)) ||
      t.subAgents.some((s) => chain.has(s.agentId)),
  );
  return turn ? turn.index : null;
}

/**
 * `findingKey` → `index` of the rendered turn holding it. `turns` are the rendered (non
 * system-only) root turns; `mainLogs` the root transcript lines as loaded.
 */
export function resolveFindingTurns(
  findings: readonly SessionSecretFinding[],
  turns: PromptTurn[],
  mainLogs: readonly LogLine[],
  subagentLogs: Map<string, Record<string, unknown>[]>,
  agentParentMap: Map<string, string | null>,
): Map<string, number> {
  markLogWalk(mainLogs);
  const out = new Map<string, number>();
  if (turns.length === 0) return out;
  const starts = turnStarts(turns, mainLogs);
  for (const f of findings) {
    let turn: number | null = null;
    if (f.toolUseId) {
      turn = findTurnIndexForToolUse(
        turns,
        f.toolUseId,
        subagentLogs,
        agentParentMap,
      );
    }
    if (turn === null && f.messageId) {
      const pos = indexOfMessage(mainLogs, f.messageId);
      if (pos >= 0) {
        for (let i = 0; i < turns.length; i++) {
          if (starts[i] >= 0 && starts[i] <= pos) turn = turns[i].index;
        }
        if (turn === null) turn = turns[0].index;
      } else {
        for (const [agentId, logs] of subagentLogs) {
          if (indexOfMessage(logs, f.messageId) < 0) continue;
          turn = turnActivating(turns, agentId, agentParentMap);
          if (turn !== null) break;
        }
      }
    }
    // 4. A sub-agent the root transcript does not show as such (a workflow's agents): its own
    //    session id, against the agents and workflows each turn started (any nesting).
    const agentId = f.session?.agent?.sessionId;
    if (turn === null && agentId) {
      turn =
        turnActivating(turns, agentId, agentParentMap) ??
        turns.find((t) =>
          (t.workflows ?? []).some((w) => w.agentSessionIds.includes(agentId)),
        )?.index ??
        null;
    }
    if (turn !== null) out.set(f.findingKey, turn);
  }
  return out;
}
