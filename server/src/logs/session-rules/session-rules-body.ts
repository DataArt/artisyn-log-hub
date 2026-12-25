import { BadRequestException } from '@nestjs/common';
import {
  MAX_RULES_PER_LINK,
  parseTagExpression,
  type TagExpr,
} from '@loghub/session-rules';
import type { SessionPolicy } from './session-rules-writer';

/** The checked policy and rules of a request. */
export interface SessionRulesInput {
  defaultPolicy: SessionPolicy;
  /** In list order; `expression` is the text as it was sent. */
  rules: { expression: string; expr: TagExpr }[];
}

/** Half of a surrogate pair, which PostgreSQL cannot store. */
const LONE_SURROGATE = /\p{Surrogate}/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks the body `{ defaultPolicy, rules: { expression }[] }` of the session-rules routes of the UI
 * and of the M2M API. The first problem is a 400; for an invalid expression it carries `ruleIndex`
 * (the 0-based place in `rules`) and `position` (the 0-based character offset in the expression).
 */
export function parseSessionRulesBody(body: unknown): SessionRulesInput {
  if (!isRecord(body)) {
    throw new BadRequestException('The body must be an object');
  }
  const { defaultPolicy, rules } = body;
  if (defaultPolicy !== 'allow' && defaultPolicy !== 'deny') {
    throw new BadRequestException("defaultPolicy must be 'allow' or 'deny'");
  }
  if (!Array.isArray(rules)) {
    throw new BadRequestException('rules must be an array');
  }
  if (rules.length > MAX_RULES_PER_LINK) {
    throw new BadRequestException(
      `rules must have at most ${MAX_RULES_PER_LINK} items`,
    );
  }
  return {
    defaultPolicy,
    rules: rules.map((rule: unknown, ruleIndex) => {
      const expression = isRecord(rule) ? rule['expression'] : undefined;
      if (typeof expression !== 'string') {
        throw new BadRequestException(
          `rules[${ruleIndex}].expression must be a string`,
        );
      }
      const invalidAt = expression.search(LONE_SURROGATE);
      if (invalidAt !== -1) {
        throw new BadRequestException({
          message: 'An invalid character is not allowed',
          ruleIndex,
          position: invalidAt,
        });
      }
      const parsed = parseTagExpression(expression);
      if (!parsed.ok) {
        const { message, position } = parsed;
        throw new BadRequestException({ message, ruleIndex, position });
      }
      return { expression, expr: parsed.expr };
    }),
  };
}
