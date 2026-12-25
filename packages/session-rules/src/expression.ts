// The tag expression of a team-repository session rule: its tree, the breakage guards and the
// lexical rules the parser and the printer must agree on. The language is described in
// docs/knowledgebase/algorithms/session-tag-rules.md.

/** A parsed expression. The parser gives `and` / `or` at least two items, none of the same `op`. */
export type TagExpr =
  /** `value: null` is `key=*`: the key is present with any value. */
  | { op: 'tag'; key: string; value: string | null }
  | { op: 'not'; expr: TagExpr }
  | { op: 'and' | 'or'; items: TagExpr[] };

/** The tags of one root session: every value seen for each key. */
export type TagSet = ReadonlyMap<string, ReadonlySet<string>>;

export interface TagPair {
  key: string;
  value: string;
}

// Breakage guards, far above honest use.
/** Longest expression text, in UTF-16 units. */
export const MAX_EXPRESSION_LENGTH = 10_000;
/** Deepest nesting; every open `(` and every `not` in front of a term is one level. */
export const MAX_NESTING_LEVELS = 100;
/** Most rules one team-repository link may have (enforced by whoever saves the list). */
export const MAX_RULES_PER_LINK = 200;

export type Keyword = 'and' | 'or' | 'not';

/** The keyword a bare word stands for (any letter case), or null. */
export function keywordOf(word: string): Keyword | null {
  const lower = word.toLowerCase();
  return lower === 'and' || lower === 'or' || lower === 'not' ? lower : null;
}

/** One character (code point) that may stand in a key or value without quotes. */
export function isBareChar(char: string): boolean {
  return /^[\p{L}\p{N}._\-/:]$/u.test(char);
}
