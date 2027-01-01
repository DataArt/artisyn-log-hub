/**
 * The transcript part of the "session time span" rule and the rule itself: how the span of the
 * `artisyn` log and the last answer of the `claude` transcript make the session's start and end.
 * Documented, with its worked examples, in
 * `docs/knowledgebase/algorithms/session-time-span.md`.
 */
import type { ArtisynTimeSpan } from './artisyn-extractor';
import type { LineSource } from './body-blocks/line-source';
import { extractAlone, type LineExtractor } from './body-blocks/shared-walk';
import { isSidechain } from './session-list-flags';

/** The model Claude Code writes on an assistant line that no API response stands behind. */
const SYNTHETIC_MODEL = '<synthetic>';

function isSynthetic(rec: Record<string, unknown>): boolean {
  const message = rec['message'];
  return (
    typeof message === 'object' &&
    message !== null &&
    'model' in message &&
    message.model === SYNTHETIC_MODEL
  );
}

/**
 * ISO time of the last answer of a root transcript, `null` if it has none. An answer is a
 * main-thread `assistant` line with a valid timestamp, whatever its content. A `<synthetic>` line
 * counts only when it reports an API error, because that one follows a real request.
 */
export function extractLastAnswer(lines: LineSource): string | null {
  return extractAlone(lines, lastAnswerExtractor());
}

/** {@link extractLastAnswer} for a shared pass. */
export function lastAnswerExtractor(): LineExtractor<string | null> {
  let lastTs: number | null = null;

  const readLine = (line: object): void => {
    const rec = line as Record<string, unknown>;
    if (rec['type'] !== 'assistant' || isSidechain(rec)) return;
    if (isSynthetic(rec) && rec['isApiErrorMessage'] !== true) return;
    const ts = rec['timestamp'];
    if (typeof ts !== 'string') return;
    const ms = Date.parse(ts);
    if (isNaN(ms)) return;
    lastTs = Math.max(lastTs ?? ms, ms);
  };

  return {
    consumer: { kinds: ['assistant'], line: readLine },
    result() {
      return lastTs === null ? null : new Date(lastTs).toISOString();
    },
  };
}

/**
 * The session's span. The end is the later of the last activity and the last answer; opening or
 * closing the session sets it only when there is neither. The start is never later than the end.
 * An `artisyn` log without any timestamped line gives no span, even with a `lastAnswer`.
 */
export function combineSessionSpan(
  span: ArtisynTimeSpan,
  lastAnswer: string | null,
): { startTime: string | null; endTime: string | null } {
  const { startTime, activityEndTime, lifecycleEndTime } = span;
  if (activityEndTime === null && lifecycleEndTime === null) {
    return { startTime: null, endTime: null };
  }
  const endTime = later(activityEndTime, lastAnswer) ?? lifecycleEndTime;
  const startsAfterEnd =
    startTime !== null &&
    endTime !== null &&
    Date.parse(startTime) > Date.parse(endTime);
  return { startTime: startsAfterEnd ? endTime : startTime, endTime };
}

function later(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return a ?? b;
  return Date.parse(b) > Date.parse(a) ? b : a;
}
