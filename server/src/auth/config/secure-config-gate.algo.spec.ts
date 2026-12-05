/**
 * Table test for docs/knowledgebase/algorithms/secure-config-gate.md: `gate` rows run
 * `checkSecureConfig` over the row's env and compare the messages; `limit` rows run
 * `resolveLimit` for the named limit. The env is passed explicitly, so process.env is untouched.
 */
import { loadExamples } from '../../../../scripts/algo-docs/load-examples.cjs';
import {
  LIMIT_NAMES,
  resolveLimit,
  type LimitName,
} from '../../common/secure-config';
import { checkSecureConfig } from './secure-config-gate';

type SecureConfigInput =
  | { check: 'gate'; env: Record<string, string> }
  | { check: 'limit'; name: string; env: Record<string, string> };

type SecureConfigExpected = { errors: string[] } | { value: number };

const rows = loadExamples<SecureConfigInput, SecureConfigExpected>(
  'secure-config-gate',
);

function isLimitName(name: string): name is LimitName {
  return (LIMIT_NAMES as string[]).includes(name);
}

describe('secure-config-gate', () => {
  it.each(rows)('$id', ({ input, expected }) => {
    if (input.check === 'gate') {
      expect({ errors: checkSecureConfig(input.env) }).toEqual(expected);
      return;
    }
    if (!isLimitName(input.name)) {
      throw new Error(`unknown limit name in rows: ${input.name}`);
    }
    expect({ value: resolveLimit(input.name, input.env) }).toEqual(expected);
  });
});
