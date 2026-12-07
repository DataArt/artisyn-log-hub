/**
 * Table test for docs/knowledgebase/algorithms/cognito-claims.md: `email` rows run
 * `extractCognitoEmail` (a refusal is compared as `{ refused: true }`, its log text is not pinned);
 * `name` rows run `extractCognitoDisplayName`.
 */
import { loadExamples } from '../../../../scripts/algo-docs/load-examples.cjs';
import {
  extractCognitoDisplayName,
  extractCognitoEmail,
} from './cognito-claims';
import { parseNameClaims } from './cognito-config';

type ClaimsInput =
  | {
      kind: 'email';
      emailClaim: string;
      fallback: boolean;
      claims: Record<string, unknown>;
    }
  | {
      kind: 'name';
      /** Raw `COGNITO_NAME_CLAIMS`; absent = unset. */
      nameClaims?: string;
      claims: Record<string, unknown>;
    };

function evaluate(input: ClaimsInput): Record<string, unknown> {
  if (input.kind === 'name') {
    return {
      name: extractCognitoDisplayName(
        input.claims,
        parseNameClaims(input.nameClaims),
      ),
    };
  }
  const result = extractCognitoEmail(
    input.claims,
    input.emailClaim,
    input.fallback,
  );
  return 'email' in result ? { email: result.email } : { refused: true };
}

const rows = loadExamples<ClaimsInput, Record<string, unknown>>(
  'cognito-claims',
);

it.each(rows)('$id', ({ input, expected }) => {
  expect(evaluate(input)).toEqual(expected);
});
