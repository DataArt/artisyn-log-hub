'use strict';

/**
 * Small copies of transcript records for the extractors that keep records after the walk.
 * Each keeps only the fields that extractor reads later. `own` breaks V8's sliced strings: a
 * `slice()` of a long string keeps the whole parent string alive.
 */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (s) => (typeof s === 'string' ? JSON.parse(JSON.stringify(s)) : s);

/** For walkTurns: enough for isQualifyingUserEvent, token sums, compaction and file paths. */
function slimTurnRecord(rec) {
  const out = {
    type: rec.type,
    subtype: rec.subtype,
    uuid: rec.uuid,
    parentUuid: rec.parentUuid,
    isMeta: rec.isMeta,
    isSidechain: rec.isSidechain,
    toolUseResult:
      isObj(rec.toolUseResult) && rec.toolUseResult.agentId != null
        ? { agentId: 1 }
        : undefined,
    compactMetadata: isObj(rec.compactMetadata) ? {} : undefined,
  };
  if (!isObj(rec.message)) return out;
  const { id, usage, content } = rec.message;
  let slim = content;
  if (typeof content === 'string') {
    const head = content.trimStart().slice(0, 32);
    slim = content.length === 0 ? '' : own(head) || ' ';
  } else if (Array.isArray(content)) {
    slim = content.map((b) =>
      isObj(b)
        ? {
            type: b.type,
            name: b.name,
            input: isObj(b.input)
              ? { file_path: b.input.file_path, pattern: b.input.pattern }
              : undefined,
          }
        : null,
    );
  }
  out.message = { id, usage, content: slim };
  return out;
}

/** For extractHarnessSkillAndRuleUsage: Skill calls, their meta children, nested_memory rules. */
function slimHarnessRecord(rec) {
  const out = {
    type: rec.type,
    uuid: rec.uuid,
    parentUuid: rec.parentUuid,
    isMeta: rec.isMeta,
    isSidechain: rec.isSidechain,
  };
  if (isObj(rec.attachment) && rec.attachment.type === 'nested_memory') {
    out.attachment = rec.attachment;
  }
  const content = isObj(rec.message) ? rec.message.content : undefined;
  if (rec.isMeta === true) {
    out.message = { content };
  } else if (Array.isArray(content)) {
    out.message = {
      content: content
        .filter(
          (b) =>
            isObj(b) &&
            (b.type === 'tool_result' ||
              (b.type === 'tool_use' && b.name === 'Skill')),
        )
        .map((b) =>
          b.type === 'tool_result'
            ? { type: b.type, tool_use_id: b.tool_use_id }
            : { type: b.type, name: b.name, id: b.id, input: b.input },
        ),
    };
  }
  return out;
}

/** For extractClaudeStats' toolResults: the patch is reduced to its line counts at once. */
function slimToolUseResult(result, countPatchLines) {
  if (result === null) return null;
  return {
    interrupted: result.interrupted,
    durationMs: result.durationMs,
    totalDurationMs: result.totalDurationMs,
    type: result.type,
    patchCounts: countPatchLines(result),
  };
}

/**
 * The line as the extractors need it: `toolUseResult` repeats the text of the result (and the whole
 * original file of an edit), which no extractor reads, so only the fields they do read stay.
 */
function lightRecord(rec) {
  const full = rec.toolUseResult;
  if (full === undefined) return rec;
  const out = { ...rec };
  if (!isObj(full)) {
    delete out.toolUseResult;
    return out;
  }
  out.toolUseResult = {
    agentId: full.agentId,
    interrupted: full.interrupted,
    durationMs: full.durationMs,
    totalDurationMs: full.totalDurationMs,
    type: full.type,
    content: full.type === 'create' ? full.content : undefined,
    structuredPatch: full.structuredPatch,
    workflowName: full.workflowName,
  };
  return out;
}

/** The kind of a line for `only`: its type, with user lines of plain text told apart. */
function kindOf(rec) {
  if (rec.type !== 'user') return typeof rec.type === 'string' ? rec.type : '?';
  return typeof rec.message?.content === 'string' ? 'user-text' : 'user';
}

/** Lines of the given kinds for a pass that skips all others anyway; an array is passed through. */
function only(lines, kinds) {
  return Array.isArray(lines) || !lines.kinds ? lines : lines.only(kinds);
}

/** Text a line adds to extractOkfDetail's `prior`, as the original builds it, piece by piece. */
function* priorPieces(rec, toolResultText) {
  const content = isObj(rec.message) ? rec.message.content : undefined;
  if (rec.type === 'user') {
    if (typeof content === 'string') yield content;
    else if (Array.isArray(content)) {
      for (const b of content) {
        if (!isObj(b)) continue;
        if (b.type === 'text') yield `${typeof b.text === 'string' ? b.text : ''}\n`;
        else if (b.type === 'tool_result') yield `${toolResultText(b.content)}\n`;
      }
    }
  } else if (rec.type === 'assistant' && Array.isArray(content)) {
    for (const b of content) {
      if (isObj(b) && b.type === 'text') {
        yield `${typeof b.text === 'string' ? b.text : ''}\n`;
      }
    }
  }
}

/**
 * Replaces `prior.includes(text)`: for every query `{ text, pos }` tells whether `text` occurs in
 * the first `pos` characters of the session's text, reading that text once in pieces.
 */
function resolveIsNew(queries, lines, toolResultText) {
  const open = new Map();
  let maxLen = 0;
  for (const q of queries) {
    open.set(q.text, null);
    maxLen = Math.max(maxLen, q.text.length);
  }
  const firstEnd = new Map();
  let tail = '';
  let pos = 0;
  if (open.size > 0) {
    outer: for (const rec of lines) {
      for (const piece of priorPieces(rec, toolResultText)) {
        const window = tail + piece;
        const base = pos - tail.length;
        for (const text of open.keys()) {
          const at = window.indexOf(text);
          if (at === -1) continue;
          firstEnd.set(text, base + at + text.length);
          open.delete(text);
        }
        pos += piece.length;
        tail = maxLen > 1 ? own(window.slice(-(maxLen - 1))) : '';
        if (open.size === 0) break outer;
      }
    }
  }
  return queries.map((q) => !(firstEnd.get(q.text) <= q.pos));
}

module.exports = {
  own,
  lightRecord,
  kindOf,
  only,
  slimTurnRecord,
  slimHarnessRecord,
  slimToolUseResult,
  priorPieces,
  resolveIsNew,
};
