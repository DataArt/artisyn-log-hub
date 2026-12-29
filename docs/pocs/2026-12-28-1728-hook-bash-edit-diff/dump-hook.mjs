// PostToolUse hook: records only the shape of the shell result, never its content.
import fs from 'node:fs';
import path from 'node:path';

const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const diff = input.tool_response?.bashEditDiff;
const row = {
  tool: input.tool_name,
  agentType: input.agent_type ?? null,
  isSubagent: Boolean(input.agent_id),
  responseType: typeof input.tool_response,
  permissionMode: input.permission_mode ?? null,
  hasDiff: diff !== undefined,
  diffKeys: diff ? Object.keys(diff) : null,
  files: diff?.files?.map((f) => ({
    keys: Object.keys(f),
    lines: f.hunks?.flatMap((h) => h.lines).filter((l) => /^[+-]/.test(l)).length,
  })),
  changedFiles: diff?.changedFiles?.length,
};
const out = path.join(import.meta.dirname, 'out');
fs.mkdirSync(out, { recursive: true });
fs.appendFileSync(path.join(out, 'events.jsonl'), JSON.stringify(row) + '\n');
