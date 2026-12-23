/**
 * Table test for docs/knowledgebase/algorithms/upload-error-classify.md: `classify` rows run
 * against `classifyUploadError` (the row's `error` is rebuilt as an `Error` with its `cause`
 * chain and `code`), `warning` rows against `formatFailedUploadWarning`, `final` rows against
 * `finalErrorMessage`. Only the fields a row
 * pins are compared.
 */
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import { LineTooLongError } from './body-blocks/line-reader';
import { ExtractionThreadCrash } from './extraction/extraction-thread.service';
import {
  classifyUploadError,
  type FailedUploadRow,
  finalErrorMessage,
  formatFailedUploadWarning,
} from './upload-error';

interface ErrorSpec {
  /** An error class of the ingest; `message` is then the crash reason. */
  type?: 'thread-crash';
  line?: { lineNo: number; bytes: number; maxBytes: number; label: string };
  message: string;
  code?: string;
  cause?: ErrorSpec;
  detail?: string;
  constraint?: string;
  table?: string;
}

type Input =
  | { fn: 'classify'; error: ErrorSpec; repeat?: number }
  | { fn: 'final'; error: ErrorSpec; attempts: number }
  | { fn: 'warning'; row: FailedUploadRow; fileKept: boolean };

const rows = loadExamples<Input, Record<string, unknown>>(
  'upload-error-classify',
);

function buildError(spec: ErrorSpec, repeat = 0): Error {
  if (spec.type === 'thread-crash') {
    return new ExtractionThreadCrash(spec.message);
  }
  if (spec.line !== undefined) {
    return new LineTooLongError(spec.line.lineNo, spec.line.bytes, spec.line);
  }
  const message = repeat > 0 ? spec.message.repeat(repeat) : spec.message;
  const err = new Error(message) as Error & Record<string, unknown>;
  for (const key of ['code', 'detail', 'constraint', 'table'] as const) {
    if (spec[key] !== undefined) err[key] = spec[key];
  }
  if (spec.cause) err.cause = buildError(spec.cause);
  return err;
}

it.each(rows)('$id', ({ input, expected }) => {
  if (input.fn === 'warning') {
    expect(formatFailedUploadWarning(input.row, input.fileKept)).toBe(
      expected.warning,
    );
    return;
  }
  if (input.fn === 'final') {
    const classified = classifyUploadError(buildError(input.error));
    expect(finalErrorMessage(classified, input.attempts)).toBe(
      expected.message,
    );
    return;
  }
  const actual = classifyUploadError(buildError(input.error, input.repeat));
  for (const key of [
    'kind',
    'retry',
    'code',
    'summary',
    'logDetail',
  ] as const) {
    if (key in expected) expect(actual[key]).toEqual(expected[key]);
  }
  if ('summaryLength' in expected) {
    expect(actual.summary).toHaveLength(Number(expected.summaryLength));
  }
  if ('summaryEndsWith' in expected) {
    expect(actual.summary.endsWith(String(expected.summaryEndsWith))).toBe(
      true,
    );
  }
});
