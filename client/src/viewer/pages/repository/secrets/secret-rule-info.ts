/**
 * What a finding's rule, mask and git status letters mean, in words (pure helpers of the secret
 * audit views). The rule catalog `secret-rule-info.json` has an entry for every rule id the
 * engine can emit — the server algorithm row SD-318 fails when one is missing.
 */
import catalog from './secret-rule-info.json';

export interface RuleInfo {
  /** Human name of what was found: "Atlassian Cloud API token". */
  title: string;
  /** What the rule detects, what such a secret is for and what someone holding it can do. */
  about: string;
}

const RULES: Record<string, RuleInfo> = catalog;

/** The catalog entry of a rule id (`team.<id>` → `team`, `repo.<id>` → `repo`), or a fallback. */
export function ruleInfo(ruleId: string): RuleInfo {
  const hit =
    RULES[ruleId] ??
    (ruleId.startsWith('team.')
      ? RULES['team']
      : ruleId.startsWith('repo.')
        ? RULES['repo']
        : undefined);
  if (hit) return hit;
  return {
    title: `A value matching rule ${ruleId}`,
    about: `Found by the rule ${ruleId}. No description is available for it.`,
  };
}

/** The parts of a value mask `ATAT…9D (len 192)`; null for a mask of another shape. */
export function maskParts(
  mask: string,
): { head: string; tail: string; len: number } | null {
  const m = /^(.+)…(.+) \(len (\d+)\)$/.exec(mask);
  return m ? { head: m[1], tail: m[2], len: Number(m[3]) } : null;
}

/**
 * The mask in words: "value starts with `ATAT`, ends with `9D`, 192 characters"; a short value
 * (`<rule> (len 9)`) → "a 9-character value (too short to show any of it)"; a private key mask is
 * already words.
 */
export function maskSentence(mask: string): string {
  const p = maskParts(mask);
  if (p)
    return `value starts with \`${p.head}\`, ends with \`${p.tail}\`, ${p.len} characters`;
  const short = /\(len (\d+)\)$/.exec(mask);
  if (short) return `too short to show — ${short[1]} characters`;
  return mask;
}

/** The mask for a sentence: "ATAT…9D, 192 chars". */
export function maskShort(mask: string): string {
  const p = maskParts(mask);
  if (p) return `${p.head}…${p.tail}, ${p.len} chars`;
  const short = /\(len (\d+)\)$/.exec(mask);
  if (short) return `${short[1]} chars`;
  return mask;
}

/** A finding source (FR-5) in words, for chips; the raw id stays in the tooltip. */
const SOURCE_WORDS: Record<string, string> = {
  prompt: 'your prompt',
  'into:shell': 'sent to a shell command',
  'into:mcp': 'sent to an MCP server',
  'into:file-write': 'written to a file',
  'into:file-read': 'in a file search',
  'into:web': 'sent to the web',
  'into:subagent': 'passed to a sub-agent',
  'into:other': 'sent to a tool',
  'out-of:shell': 'shell output',
  'out-of:mcp': 'MCP answer',
  'out-of:file-read': 'file read',
  'out-of:file-write': 'file write result',
  'out-of:web': 'web page',
  'out-of:subagent': "sub-agent's answer",
  'out-of:other': 'tool output',
  'file-read': 'attached file',
  'model-text': "Claude's reply",
  'injected-meta': 'context Claude Code added',
  attachment: 'attachment',
  other: 'other transcript content',
};

export function sourceWords(source: string): string {
  return SOURCE_WORDS[source] ?? source;
}

/** git status letters in words. */
export const GIT_STATUS_WORDS: Record<string, string> = {
  A: 'A = added to the index, not committed yet',
  M: 'M = committed earlier and modified',
  AM: 'AM = added to the index, then modified again',
  R: 'R = renamed in the index',
};

/** Where a key file's git status came from, by the finding's source. */
export function gitStatusOrigin(source: string | null | undefined): string {
  if (source === 'injected-meta')
    return 'the git status Claude Code put into the session context at start (system prompt)';
  if (source === 'out-of:shell')
    return 'the output of a `git status` command Claude ran';
  if (source === 'attachment')
    return 'the git status Claude Code attached to the session';
  return 'the git status Claude Code saw';
}
