import type { TagExpr, TagPair, TagSet } from './expression.ts';

/** Whether the session's tags satisfy the expression. Keys and values are compared exactly. */
export function matchTagExpression(expr: TagExpr, tags: TagSet): boolean {
  switch (expr.op) {
    case 'tag': {
      const values = tags.get(expr.key);
      if (values === undefined) return false;
      return expr.value === null ? values.size > 0 : values.has(expr.value);
    }
    case 'not':
      return !matchTagExpression(expr.expr, tags);
    case 'and':
      return expr.items.every((item) => matchTagExpression(item, tags));
    case 'or':
      return expr.items.some((item) => matchTagExpression(item, tags));
  }
}

/** The present tags that make `expr` evaluate to `outcome`, in the order the expression names them. */
function supportingTags(expr: TagExpr, tags: TagSet, outcome: boolean): TagPair[] {
  if (matchTagExpression(expr, tags) !== outcome) return [];
  switch (expr.op) {
    case 'tag': {
      // A false test is supported by the absence of a tag: there is nothing to name.
      if (!outcome) return [];
      const { key, value } = expr;
      const values = value === null ? [...(tags.get(key) ?? [])].sort() : [value];
      return values.map((present) => ({ key, value: present }));
    }
    case 'not':
      return supportingTags(expr.expr, tags, !outcome);
    case 'and':
    case 'or':
      return expr.items.flatMap((item) => supportingTags(item, tags, outcome));
  }
}

/**
 * The session's tags that made the expression match, each once. Empty when it does not match, and
 * when it matches only because `not` found a tag absent.
 */
export function testedTags(expr: TagExpr, tags: TagSet): TagPair[] {
  const unique = new Map<string, TagPair>();
  for (const pair of supportingTags(expr, tags, true)) {
    const id = JSON.stringify([pair.key, pair.value]);
    if (!unique.has(id)) unique.set(id, pair);
  }
  return [...unique.values()];
}

/** The first of a link's rules that matches the session, with the tags that made it match. */
export function firstMatch(
  exprs: readonly TagExpr[],
  tags: TagSet,
): { index: number; tags: TagPair[] } | null {
  const index = exprs.findIndex((expr) => matchTagExpression(expr, tags));
  return index === -1 ? null : { index, tags: testedTags(exprs[index], tags) };
}
