/**
 * Table test for docs/knowledgebase/algorithms/otel-facts.md: every row of the doc's examples
 * block runs against the real classification, event-time, call-key, bucket, interval, time-zone,
 * extraction and query-source functions.
 */
import { loadExamples } from '../../../../scripts/algo-docs/load-examples.cjs';
import { TRANSCRIPT_QUERY_SOURCES } from '../otel-cost.sql';
import {
  bucketStart5m,
  classifyOtelCall,
  isOtelCallProvisional,
  isValidOtelTimeZone,
  pickOtelInterval,
  reclassCoveredSeq,
  type OtelClassifyInput,
} from './otel-classify';
import type { OtelIntervalScope } from './otel-facts.types';
import {
  OTEL_VISIBLE_QUERY_SOURCES,
  lookupQuerySource,
} from './otel-query-source-dictionary';
import {
  extractOtelAccount,
  extractOtelCalls,
  extractOtelSpans,
  extractOtelTags,
  otelCallKey,
  resolveOtelEventTime,
  sanitizeOtelBaseUrl,
} from './otel-records';

type FactsInput =
  | ({ kind: 'classify' } & OtelClassifyInput)
  | { kind: 'provisional'; firstSeq: number; transcriptSeq: number | null }
  | {
      kind: 'reclassSeq';
      queuedSeq: number | null;
      transcriptSeq: number | null;
      stateSeq: number;
    }
  | { kind: 'eventTime'; line: unknown }
  | {
      kind: 'callKey';
      calls: Array<{ requestId: string | null; record: unknown }>;
    }
  | { kind: 'bucket5m'; time: string }
  | { kind: 'interval'; from: string; to: string; scope: OtelIntervalScope }
  | { kind: 'tz'; tz: string }
  | { kind: 'calls'; lines: unknown[] }
  | { kind: 'spans'; lines: unknown[] }
  | { kind: 'account'; lines: unknown[] }
  | { kind: 'tags'; lines: unknown[] }
  | { kind: 'baseUrl'; raw: unknown }
  | { kind: 'dictionary' }
  | { kind: 'querySource'; name: string };

const rows = loadExamples<FactsInput, Record<string, unknown>>('otel-facts');

const iso = (d: Date | null) => (d === null ? null : d.toISOString());

/**
 * Expands the doc's `{"$repeat": [char, count]}` placeholder into a long string, and
 * `{"$concat": [part, ...]}` into the joined (expanded) parts, and
 * `{"$attrs": [prefix, count, value]}` into the object `{ prefix1: value, …, prefixN: value }`.
 */
function expandRepeat(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(expandRepeat);
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const attrs = obj['$attrs'];
    if (Array.isArray(attrs) && Object.keys(obj).length === 1) {
      const count = Number(attrs[1]);
      return Object.fromEntries(
        Array.from({ length: count }, (_, i) => [
          `${String(attrs[0])}${i + 1}`,
          attrs[2],
        ]),
      );
    }
    const repeat = obj['$repeat'];
    if (Array.isArray(repeat) && Object.keys(obj).length === 1) {
      return String(repeat[0]).repeat(Number(repeat[1]));
    }
    const concat = obj['$concat'];
    if (Array.isArray(concat) && Object.keys(obj).length === 1) {
      return concat.map((part) => String(expandRepeat(part))).join('');
    }
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, expandRepeat(v)]),
    );
  }
  return value;
}

it.each(rows)('$id', ({ input, expected }) => {
  switch (input.kind) {
    case 'classify': {
      expect({
        structure: classifyOtelCall({
          inTree: input.inTree,
          inSubagentTranscript: input.inSubagentTranscript,
          querySource: input.querySource,
          treeHasRequestIds: input.treeHasRequestIds,
          provisional: input.provisional,
          requestStatus: input.requestStatus,
        }),
      }).toEqual(expected);
      return;
    }
    case 'provisional':
      expect({
        provisional: isOtelCallProvisional(input.firstSeq, input.transcriptSeq),
      }).toEqual(expected);
      return;
    case 'reclassSeq':
      expect({
        coveredSeq: reclassCoveredSeq(
          input.queuedSeq,
          input.transcriptSeq,
          input.stateSeq,
        ),
      }).toEqual(expected);
      return;
    case 'eventTime':
      expect({ eventTime: iso(resolveOtelEventTime(input.line)) }).toEqual(
        expected,
      );
      return;
    case 'callKey':
      expect({
        keys: input.calls.map((c) => otelCallKey(c.requestId, c.record)),
      }).toEqual(expected);
      return;
    case 'bucket5m':
      expect({
        bucketStart: bucketStart5m(new Date(input.time)).toISOString(),
      }).toEqual(expected);
      return;
    case 'interval':
      expect({
        interval: pickOtelInterval(
          new Date(input.from),
          new Date(input.to),
          input.scope,
        ),
      }).toEqual(expected);
      return;
    case 'tz':
      expect({ valid: isValidOtelTimeZone(input.tz) }).toEqual(expected);
      return;
    case 'calls': {
      const calls = extractOtelCalls(
        expandRepeat(input.lines) as unknown[],
      ).map((c) => ({
        ...c,
        eventTime: c.eventTime.toISOString(),
        costUsdMicros:
          c.costUsdMicros === null ? null : c.costUsdMicros.toString(),
      }));
      expect({ calls }).toMatchObject(
        expandRepeat(expected) as Record<string, unknown>,
      );
      return;
    }
    case 'spans': {
      const result = extractOtelSpans(expandRepeat(input.lines) as unknown[]);
      const spans = result.spans.map((s) => ({
        ...s,
        startTime: s.startTime.toISOString(),
        endTime: iso(s.endTime),
      }));
      expect({ spans, skipped: result.skipped }).toMatchObject(
        expandRepeat(expected) as Record<string, unknown>,
      );
      return;
    }
    case 'account': {
      const account = extractOtelAccount(
        expandRepeat(input.lines) as unknown[],
      );
      expect({
        account:
          account === null
            ? null
            : { ...account, eventAt: account.eventAt.toISOString() },
      }).toEqual(expected);
      return;
    }
    case 'tags': {
      const tags = extractOtelTags(expandRepeat(input.lines) as unknown[]);
      expect({
        count: tags.length,
        tags,
        first: tags[0] ?? null,
        last: tags[tags.length - 1] ?? null,
      }).toMatchObject(expandRepeat(expected) as Record<string, unknown>);
      return;
    }
    case 'baseUrl':
      expect({ url: sanitizeOtelBaseUrl(expandRepeat(input.raw)) }).toEqual(
        expandRepeat(expected),
      );
      return;
    case 'dictionary':
      expect({
        visible: [...OTEL_VISIBLE_QUERY_SOURCES],
        transcript: [...TRANSCRIPT_QUERY_SOURCES],
      }).toEqual(expected);
      return;
    case 'querySource':
      expect(lookupQuerySource(input.name)).toEqual(
        expect.objectContaining(expected),
      );
  }
});
