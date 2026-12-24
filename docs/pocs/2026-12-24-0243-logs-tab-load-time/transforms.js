'use strict';

/** The two changes under test: the parser without the quadratic loops, and the cut log lines. */

function replaceOnce(source, from, to) {
  if (source.split(from).length !== 2) throw new Error(`anchor not found once: ${from}`);
  return source.replace(from, () => to);
}

/** The parser with the per-prompt loops over the lines of the prompt only. */
function linearParser(source) {
  let text = source.replaceAll('\r\n', '\n');
  if (text.includes('function buildUuidPositions(')) return source; // the product has the fix now
  const start = text.indexOf('  for (const userEvent of qualifyingEvents) {');
  const end = text.indexOf('  // Post-turn: permission events');
  if (start < 0 || end < start) throw new Error('the loop over the prompts was not found');
  let loop = text.slice(start, end);
  loop = loop
    .replaceAll('of events)', 'of turnEvents)')
    .replaceAll('(events, uuidSet', '(turnEvents, uuidSet')
    .replaceAll('(events, { uuidSet })', '(turnEvents, { uuidSet })')
    .replaceAll('\n      events,\n      uuidSet,', '\n      turnEvents,\n      uuidSet,');
  loop = replaceOnce(
    loop,
    '    // Separate, tighter-bounded uuid set',
    `    const turnEvents = [...uuidSet]
      .flatMap((id) => positions.get(id) ?? [])
      .sort((a, b) => a - b)
      .map((i) => events[i]);

    // Separate, tighter-bounded uuid set`,
  );
  const index = `  const positions = new Map<string, number[]>();
  events.forEach((e, i) => {
    if (!e.uuid) return;
    const list = positions.get(e.uuid);
    if (list) list.push(i);
    else positions.set(e.uuid, [i]);
  });
`;
  text = text.slice(0, start) + index + loop + text.slice(end);
  return text;
}

const CUT = 300;
const cut = (s) => (s.length <= CUT ? s : `${s.slice(0, CUT)}…`);
function cutDeep(value) {
  if (typeof value === 'string') return cut(value);
  if (Array.isArray(value)) return value.map(cutDeep);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cutDeep(v)]));
  }
  return value;
}

/** Every line stays; the text of tool calls, results and answers is cut, a prompt stays whole. */
function skeletonLine(line) {
  const { toolUseResult, message, ...rest } = line;
  const out = { ...rest };
  if (message !== undefined) {
    out.message = typeof message.content === 'string' ? message : { ...message, content: cutDeep(message.content) };
  }
  if (toolUseResult !== undefined && toolUseResult !== null && typeof toolUseResult === 'object') {
    const { agentId, durationMs, totalDurationMs, totalTokens, usage, interrupted, type } = toolUseResult;
    out.toolUseResult = { agentId, durationMs, totalDurationMs, totalTokens, usage, interrupted, type };
  } else if (toolUseResult !== undefined) {
    out.toolUseResult = cutDeep(toolUseResult);
  }
  return out;
}

module.exports = { linearParser, skeletonLine };
