/**
 * The unsaved rules of the session rules dialog: the tree the constructor edits, its conversion from
 * and to the text of `@loghub/session-rules`, and what is wrong with a rule.
 */
import {
  parseTagExpression,
  printTagExpression,
  type TagExpr,
} from '@loghub/session-rules';
import type { SessionRulesTagValues } from '../../../../../models/teams';

/** One tag test; `undefined` is not chosen yet. */
export interface TermDraft {
  kind: 'term';
  id: number;
  negated: boolean;
  key: string | undefined;
  /** `null` is any value (`key=*`). */
  value: string | null | undefined;
}

/** Items joined by one operator. An operator over a single item has no effect. */
export interface GroupDraft {
  kind: 'group';
  id: number;
  negated: boolean;
  op: 'and' | 'or';
  items: DraftNode[];
}

export type DraftNode = TermDraft | GroupDraft;

export interface RuleDraft {
  id: number;
  /** The saved text, sent back as it is until the rule is edited. */
  savedText: string | undefined;
  /** The rule itself, never negated; `undefined` when the saved text cannot be parsed. */
  root: GroupDraft | undefined;
}

export interface RuleProblem {
  message: string;
  /** The term with a missing key or value. */
  termId?: number;
}

export interface TagHint {
  kind: 'never-stored' | 'not-seen';
  text: string;
}

/** Stands for a missing key or value in the printed text; it needs no quotes, unlike "…". */
const MISSING = 'loghub-missing-word';

let lastId = 0;
function nextId(): number {
  lastId += 1;
  return lastId;
}

export function blankTerm(): TermDraft {
  return {
    kind: 'term',
    id: nextId(),
    negated: false,
    key: undefined,
    value: undefined,
  };
}

function groupOf(op: 'and' | 'or', items: DraftNode[]): GroupDraft {
  return { kind: 'group', id: nextId(), negated: false, op, items };
}

/** A new group inside a group joined by `parentOp`; the other operator is what needs a group. */
export function blankGroup(parentOp: 'and' | 'or'): GroupDraft {
  return groupOf(parentOp === 'and' ? 'or' : 'and', [blankTerm()]);
}

export function blankRule(): RuleDraft {
  return {
    id: nextId(),
    savedText: undefined,
    root: groupOf('and', [blankTerm()]),
  };
}

function nodeOf(expr: TagExpr): DraftNode {
  switch (expr.op) {
    case 'tag':
      return { ...blankTerm(), key: expr.key, value: expr.value };
    case 'not': {
      const node = nodeOf(expr.expr);
      // `not not x` keeps both: the outer one becomes a group of one item.
      return {
        ...(node.negated ? groupOf('and', [node]) : node),
        negated: true,
      };
    }
    case 'and':
    case 'or':
      return groupOf(expr.op, expr.items.map(nodeOf));
  }
}

export function ruleOf(savedText: string): RuleDraft {
  const parsed = parseTagExpression(savedText);
  let root: GroupDraft | undefined;
  if (parsed.ok) {
    const node = nodeOf(parsed.expr);
    root =
      node.kind === 'group' && !node.negated ? node : groupOf('and', [node]);
  }
  return { id: nextId(), savedText, root };
}

function exprOf(node: DraftNode): TagExpr {
  const expr: TagExpr =
    node.kind === 'group'
      ? { op: node.op, items: node.items.map(exprOf) }
      : {
          op: 'tag',
          key: node.key ?? MISSING,
          value: node.value === undefined ? MISSING : node.value,
        };
  return node.negated ? { op: 'not', expr } : expr;
}

function nodeText(node: DraftNode): string {
  return printTagExpression(exprOf(node));
}

/** The rule as text; a key or value not chosen yet is "…". */
export function ruleText(rule: RuleDraft): string {
  if (rule.savedText !== undefined) return rule.savedText;
  if (rule.root === undefined) return '';
  const text = nodeText(rule.root);
  return termsOf(rule.root).some(isIncomplete)
    ? text.replaceAll(MISSING, '…')
    : text;
}

function termsOf(node: DraftNode): TermDraft[] {
  return node.kind === 'term' ? [node] : node.items.flatMap(termsOf);
}

function isIncomplete(term: TermDraft): boolean {
  return term.key === undefined || term.value === undefined;
}

/** What makes the rule impossible to save, worded to follow "Rule N ". */
export function findRuleProblem(rule: RuleDraft): RuleProblem | undefined {
  const incomplete = rule.root && termsOf(rule.root).find(isIncomplete);
  if (incomplete) {
    return {
      termId: incomplete.id,
      message:
        incomplete.key === undefined
          ? 'is not complete: pick a tag key.'
          : `is not complete: pick a value for "${incomplete.key}".`,
    };
  }
  const parsed = parseTagExpression(ruleText(rule));
  return parsed.ok
    ? undefined
    : { message: invalidRuleMessage(parsed.message, parsed.position) };
}

/** An error of the parser, here or on the server; `position` is a 0-based character offset. */
export function invalidRuleMessage(
  message: string,
  position: number | undefined,
): string {
  const place = position === undefined ? '' : ` (at character ${position + 1})`;
  return `is not valid: ${message}${place}.`;
}

/** Why Log Hub never stores a tag with this key, or `undefined` when it can. */
export function whyKeyNeverStored(
  key: string,
  tagValues: SessionRulesTagValues,
): string | undefined {
  const prefix = tagValues.ignoredKeyPrefixes.find((p) => key.startsWith(p));
  if (prefix !== undefined) return `keys that start with "${prefix}"`;
  if (key.length > tagValues.maxKeyLength) {
    return `keys longer than ${tagValues.maxKeyLength} characters`;
  }
  if (key !== key.trim()) return 'spaces around a key';
  return undefined;
}

/** The same for a value. */
export function whyValueNeverStored(
  value: string,
  tagValues: SessionRulesTagValues,
): string | undefined {
  if (value === '') return 'empty values';
  if (value.length > tagValues.maxValueLength) {
    return `values longer than ${tagValues.maxValueLength} characters`;
  }
  if (value !== value.trim()) return 'spaces around a value';
  return undefined;
}

/** The values seen for a key, the most frequent first. */
export function seenValues(
  tagValues: SessionRulesTagValues | undefined,
  key: string | undefined,
): SessionRulesTagValues['tags'][string] {
  // `Object.hasOwn`: a key can be any text, `constructor` included.
  return tagValues && key !== undefined && Object.hasOwn(tagValues.tags, key)
    ? tagValues.tags[key]
    : [];
}

/** Unseen tags named in a hint before "and N more". */
const NAMED_UNSEEN_TAGS = 3;

/** The tags of the rule that no session has yet (in one hint) or can ever have, each once. */
export function findTagHints(
  rule: RuleDraft,
  policy: 'allow' | 'deny',
  tagValues: SessionRulesTagValues,
): TagHint[] {
  if (rule.root === undefined) return [];
  const hints = new Map<string, TagHint>();
  const unseen = new Set<string>();
  let singleTagEffect: string | undefined;
  for (const term of termsOf(rule.root)) {
    const { key, value } = term;
    if (key === undefined) continue;
    const why =
      whyKeyNeverStored(key, tagValues) ??
      (typeof value === 'string'
        ? whyValueNeverStored(value, tagValues)
        : undefined);
    if (value === undefined && why === undefined) continue;

    const tag = nodeText({ ...term, negated: false }).replaceAll(MISSING, '…');
    if (why !== undefined) {
      hints.set(tag, {
        kind: 'never-stored',
        text: `Log Hub never stores ${why}, so no session can match ${tag}.`,
      });
      continue;
    }
    const seen = seenValues(tagValues, key);
    const isSeen =
      value === null
        ? seen.length > 0
        : seen.some((bucket) => bucket.value === value);
    if (isSeen) continue;
    // Only for a rule of this one tag is it certain what the tag does to a session.
    const isWholeRule =
      rule.root.items.length === 1 && rule.root.items[0] === term;
    if (isWholeRule && !term.negated) {
      singleTagEffect = `Sessions will be ${policy === 'allow' ? 'hidden' : 'visible'} as soon as they get this tag.`;
    }
    unseen.add(tag);
  }
  const notSeen = unseenTagsHint([...unseen], singleTagEffect);
  return notSeen ? [...hints.values(), notSeen] : [...hints.values()];
}

function unseenTagsHint(
  tags: string[],
  singleTagEffect: string | undefined,
): TagHint | undefined {
  if (tags.length === 0) return undefined;
  if (tags.length === 1) {
    const effect =
      singleTagEffect ??
      'The rule takes it into account as soon as a session gets it.';
    return {
      kind: 'not-seen',
      text: `${tags[0]} is not seen yet. ${effect}`,
    };
  }
  const named = tags.slice(0, NAMED_UNSEEN_TAGS).join(', ');
  const others = tags.length - NAMED_UNSEEN_TAGS;
  return {
    kind: 'not-seen',
    text: `Not seen yet: ${named}${others > 0 ? ` and ${others} more` : ''}. The rule takes them into account as soon as a session gets them.`,
  };
}
