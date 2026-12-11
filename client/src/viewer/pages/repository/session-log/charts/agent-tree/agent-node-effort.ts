import { modelDefaultEffort } from '@loghub/pricing';
import type { AgentNode } from '../chart-data';
import { effortLevels, effortSourceText } from '../../effort';

/** One reported level of an Agent Tree node, as text for its tooltip / detail modal. */
export interface AgentNodeEffortLevel {
  effort: string;
  /** "18 calls"; `null` when not counted (the agent's log is not loaded). */
  callsText: string | null;
  /** "default medium" / "default unknown". */
  defaultText: string;
}

/** Text of a node's effort level(s) and source; `null` = no level reported, workflow or group. */
export function agentNodeEffort(
  node: AgentNode,
): { levels: AgentNodeEffortLevel[]; source: string } | null {
  if (node.isWorkflow || node.isGroup || !node.effort) return null;
  const { effort } = node;
  const levels: AgentNodeEffortLevel[] = [];
  for (const l of effortLevels(effort.mix)) {
    if (l.effort === null) continue;
    const def = modelDefaultEffort(l.model ?? (node.model || null));
    levels.push({
      effort: l.effort,
      callsText: effort.predicted
        ? null
        : `${l.calls} call${l.calls === 1 ? '' : 's'}`,
      defaultText: def !== null ? `default ${def}` : 'default unknown',
    });
  }
  if (levels.length === 0) return null;
  return {
    levels,
    source:
      node.agentId === 'main' ? 'session level' : effortSourceText(effort),
  };
}
