type AnyRecord = Record<string, unknown>;

/**
 * A transcript line as the extractors need it. `toolUseResult` repeats the text of the tool
 * result and, for an edit, the whole original file, about half of a transcript; only the fields
 * that an extractor reads stay. A new field read by an extractor of `writeClaudeDerived` or of a
 * background job (`TranscriptExtraction`) must be added here.
 *
 * Takes any JSON value: a line of a body can also be a bare number, string or `null`.
 */
export function lightTranscriptLine(line: object): object {
  if (line === null || typeof line !== 'object') return line;
  const result = (line as AnyRecord)['toolUseResult'];
  // Without an object the extractors only tell whether there is a value.
  if (result === undefined || result === null) return line;
  if (typeof result !== 'object' || Array.isArray(result)) {
    return { ...line, toolUseResult: true };
  }
  const full = result as AnyRecord;
  return {
    ...line,
    toolUseResult: {
      agentId: full['agentId'],
      interrupted: full['interrupted'],
      durationMs: full['durationMs'],
      totalDurationMs: full['totalDurationMs'],
      type: full['type'],
      content: full['type'] === 'create' ? full['content'] : undefined,
      structuredPatch: full['structuredPatch'],
      bashEditDiff: full['bashEditDiff'],
      workflowName: full['workflowName'],
    },
  };
}
