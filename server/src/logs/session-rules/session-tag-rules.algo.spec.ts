/**
 * Table test for docs/knowledgebase/algorithms/session-tag-rules.md: the tag expressions of
 * `@loghub/session-rules` (parse, print, match, matched tags, first matching rule) against each row.
 */
import {
  firstMatch,
  matchTagExpression,
  parseTagExpression,
  printTagExpression,
  type TagExpr,
  type TagSet,
  testedTags,
} from '@loghub/session-rules';
import { loadExamples } from '../../../../scripts/algo-docs/load-examples.cjs';

type TextPart = string | [text: string, times: number];

interface RowInput {
  text?: string | TextPart[];
  expr?: TagExpr;
  rules?: string[];
  tags?: Record<string, string[]>;
}

const rows = loadExamples<RowInput, Record<string, unknown>>(
  'session-tag-rules',
);

/** The rule text of a row, as described in the doc's Examples preamble. */
function textOf(text: string | TextPart[]): string {
  if (typeof text === 'string') return text;
  return text
    .map((part) => (typeof part === 'string' ? part : part[0].repeat(part[1])))
    .join('');
}

function parsed(text: string): TagExpr {
  const result = parseTagExpression(text);
  if (!result.ok) throw new Error(`${text}: ${result.message}`);
  return result.expr;
}

function evaluate(input: RowInput): Record<string, unknown> {
  const tags: TagSet = new Map(
    Object.entries(input.tags ?? {}).map(([key, values]) => [
      key,
      new Set(values),
    ]),
  );
  if (input.rules) return { first: firstMatch(input.rules.map(parsed), tags) };
  if (input.expr) return { print: printTagExpression(input.expr) };

  const result = parseTagExpression(textOf(input.text ?? ''));
  if (!result.ok) return { ...result };
  const print = printTagExpression(result.expr);
  // Rule 6 holds for every valid row: the printed text parses back to the same tree.
  expect(parsed(print)).toEqual(result.expr);
  return {
    ...result,
    print,
    match: matchTagExpression(result.expr, tags),
    tested: testedTags(result.expr, tags),
  };
}

it.each(rows)('$id', ({ input, expected }) => {
  expect(evaluate(input)).toEqual(expect.objectContaining(expected));
});
