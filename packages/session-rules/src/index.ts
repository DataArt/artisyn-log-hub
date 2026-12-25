// Tag expressions of team-repository session rules, shared by the Log Hub server and client; tested
// from docs/knowledgebase/algorithms/session-tag-rules.md.

export {
  MAX_EXPRESSION_LENGTH,
  MAX_NESTING_LEVELS,
  MAX_RULES_PER_LINK,
  type TagExpr,
  type TagPair,
  type TagSet,
} from './expression.ts';
export { firstMatch, matchTagExpression, testedTags } from './match.ts';
export { parseTagExpression, type ParseResult } from './parse.ts';
export { printTagExpression } from './print.ts';
