import { isBareChar, keywordOf, type TagExpr } from './expression.ts';

/** Binding strength of each operator; an operand that binds weaker needs parentheses. */
const STRENGTH: Readonly<Record<TagExpr['op'], number>> = { or: 1, and: 2, not: 3, tag: 4 };

function printWord(word: string): string {
  const bare = word !== '' && keywordOf(word) === null && Array.from(word).every(isBareChar);
  return bare ? word : `"${word.replace(/["\\]/g, '\\$&')}"`;
}

/** A group of one term, which a constructor can build, is that term. */
function unwrap(expr: TagExpr): TagExpr {
  const only = 'items' in expr && expr.items.length === 1 ? expr.items[0] : undefined;
  return only === undefined ? expr : unwrap(only);
}

function printOperand(operand: TagExpr, parent: 'and' | 'or' | 'not'): string {
  const expr = unwrap(operand);
  const text = printTagExpression(expr);
  return STRENGTH[expr.op] < STRENGTH[parent] ? `(${text})` : text;
}

/**
 * The canonical text of an expression: lower-case operators, single spaces, parentheses and quotes
 * only where the parser needs them. Parsing the text gives the same tree back.
 */
export function printTagExpression(root: TagExpr): string {
  const expr = unwrap(root);
  switch (expr.op) {
    case 'tag':
      return `${printWord(expr.key)}=${expr.value === null ? '*' : printWord(expr.value)}`;
    case 'not':
      return `not ${printOperand(expr.expr, 'not')}`;
    case 'and':
    case 'or': {
      const { op, items } = expr;
      return items.map((item) => printOperand(item, op)).join(` ${op} `);
    }
  }
}
