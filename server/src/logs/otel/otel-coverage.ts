/**
 * OTEL coverage of one session tree (2026-12-10 otel-loss-waf-heal, FR-5): which transcript API
 * calls the OTEL telemetry is missing, so the cost hint can explain a calculated cost above the
 * telemetry cost. Pure classification — the SQL that loads the input is `otel-coverage.sql.ts`.
 *
 * Algorithm doc: docs/knowledgebase/algorithms/otel-coverage.md (rows
 * docs/algorithm-examples/otel-coverage.json, test `otel-coverage.algo.spec.ts`).
 */

/** One transcript API call of the tree (a deduplicated `session_request_ids` row). */
export interface OtelCoverageCall {
  requestId: string;
  /** ISO time of the call's first transcript line; null = written before migration 0110. */
  callAt: string | null;
  /**
   * The call's cost in integer USD micros (decimal string), priced per call at the owning
   * session's model and the root's price date; null when the model has no price (counts as 0).
   */
  costUsdMicros: string | null;
  /** The root has an `otel_calls` row for this request id with the chunk bit. */
  confirmed: boolean;
  /** The root has `otel_calls` rows for this request id, none with the chunk bit. */
  realtimeOnly: boolean;
}

export interface OtelCoverageInput {
  calls: OtelCoverageCall[];
  /** ISO; the earliest `otel_calls.event_time` of the root, null when it has none. */
  otelStartAt: string | null;
  /** `otel_failed_chunks` records of the tree whose `user_id` is the tree owner's. */
  failedOtelChunks: number;
}

/** A number of API calls and their cost. */
export interface OtelCoverageBucket {
  /** Number of API calls, those of sub-agents included. */
  calls: number;
  /**
   * Cost of these calls as Log Hub computes it from the transcript, in millionths of a US dollar,
   * as a decimal string. Calls of a model without a price count as 0.
   */
  costUsdMicros: string;
}

/** What the OpenTelemetry data of a session is missing. */
export interface OtelCoverageFacts {
  /** Time of the first API call reported through OpenTelemetry, ISO 8601. Null when none was. */
  otelStartAt: string | null;
  /** Time of the first API call in the transcripts of the session and its sub-agents, ISO 8601. */
  firstTranscriptCallAt: string;
  /**
   * API calls that are in the transcripts and not in the final upload of OpenTelemetry data. Each
   * is in one of the two groups.
   */
  transcriptCallsMissingFromOtel: {
    /** Calls made before the first reported one; all missing calls when none was reported. */
    beforeOtelStart: OtelCoverageBucket;
    /**
     * Calls made after the first reported one, and all those that only the live channel has sent so
     * far.
     */
    afterOtelStart: OtelCoverageBucket;
  };
  /**
   * Set when the telemetry simply started later than the session: calls are missing from its
   * beginning and no upload failed. Null otherwise.
   */
  otelStartedLate: {
    /** Time of the first API call reported through OpenTelemetry, ISO 8601. */
    otelStartAt: string;
    /** Time of the first API call in the transcripts, ISO 8601. */
    firstCallAt: string;
  } | null;
  /**
   * Calls that the live channel has sent and the final upload has not confirmed. They are part of
   * `afterOtelStart`, not in addition to it.
   */
  unconfirmedRealtimeCalls: OtelCoverageBucket;
  /**
   * Uploads of OpenTelemetry data of this session that Log Hub could not process. Above 0, calls
   * may be missing for that reason.
   */
  failedOtelChunks: number;
}

/** The comparison of the transcripts of a session with its OpenTelemetry data. */
export interface OtelCoverageResponse {
  /**
   * Null when no comparison is possible: the transcripts hold no API calls, or some calls lack a
   * time because an older version of Log Hub stored them.
   */
  facts: OtelCoverageFacts | null;
}

function micros(value: string | null): bigint {
  if (value === null || value === '') return 0n;
  return BigInt(value);
}

/**
 * Sorts the tree's transcript calls into the disjoint coverage facts.
 *
 * - No calls, or any call without a call time → null (no facts unless complete).
 * - A confirmed call is covered and counts nowhere.
 * - Any other call is missing. A realtime-only call is always `afterOtelStart` (OTEL saw it)
 *   and also counts in `unconfirmedRealtimeCalls`. A call OTEL never saw is `beforeOtelStart`
 *   when OTEL never started or the call is earlier than the OTEL start, else `afterOtelStart`.
 */
export function computeOtelCoverage(
  input: OtelCoverageInput,
): OtelCoverageFacts | null {
  const { calls } = input;
  if (calls.length === 0) return null;
  let firstMs = Infinity;
  const callMs: number[] = [];
  for (const c of calls) {
    if (c.callAt === null) return null;
    const ms = Date.parse(c.callAt);
    if (Number.isNaN(ms)) return null;
    callMs.push(ms);
    if (ms < firstMs) firstMs = ms;
  }
  const parsedStart =
    input.otelStartAt === null ? NaN : Date.parse(input.otelStartAt);
  const startMs = Number.isNaN(parsedStart) ? null : parsedStart;
  const otelStartAt = startMs === null ? null : new Date(startMs).toISOString();

  let beforeCalls = 0;
  let beforeCost = 0n;
  let afterCalls = 0;
  let afterCost = 0n;
  let rtCalls = 0;
  let rtCost = 0n;
  for (let i = 0; i < calls.length; i += 1) {
    const c = calls[i];
    if (c.confirmed) continue;
    const cost = micros(c.costUsdMicros);
    if (c.realtimeOnly) {
      afterCalls += 1;
      afterCost += cost;
      rtCalls += 1;
      rtCost += cost;
      continue;
    }
    if (startMs === null || callMs[i] < startMs) {
      beforeCalls += 1;
      beforeCost += cost;
    } else {
      afterCalls += 1;
      afterCost += cost;
    }
  }

  const firstTranscriptCallAt = new Date(firstMs).toISOString();
  return {
    otelStartAt,
    firstTranscriptCallAt,
    transcriptCallsMissingFromOtel: {
      beforeOtelStart: {
        calls: beforeCalls,
        costUsdMicros: String(beforeCost),
      },
      afterOtelStart: { calls: afterCalls, costUsdMicros: String(afterCost) },
    },
    otelStartedLate:
      beforeCalls > 0 && input.failedOtelChunks === 0 && otelStartAt !== null
        ? { otelStartAt, firstCallAt: firstTranscriptCallAt }
        : null,
    unconfirmedRealtimeCalls: { calls: rtCalls, costUsdMicros: String(rtCost) },
    failedOtelChunks: input.failedOtelChunks,
  };
}
