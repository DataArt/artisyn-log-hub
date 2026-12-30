import {
  lineKind,
  type LineKind,
  type LineSource,
  UNKNOWN_KIND,
} from './line-source';

/** One reader of a {@link walkShared} pass. */
export interface LineConsumer {
  /** The kinds it reads, as `LineSource.only` takes them; `null` = all lines. */
  readonly kinds: readonly LineKind[] | null;
  /**
   * `index` is the position in the whole body. `'done'` ends the pass for this consumer. It must
   * not keep the line or a long text of it.
   */
  line(line: object, index: number): void | 'done';
}

/** An extractor that can share its pass; `result` is called once, after the pass. */
export interface LineExtractor<R> {
  readonly consumer: LineConsumer;
  result(): R;
}

function wants(consumer: LineConsumer, kind: LineKind): boolean {
  return (
    consumer.kinds === null ||
    kind === UNKNOWN_KIND ||
    consumer.kinds.includes(kind)
  );
}

function wantedKinds(
  consumers: readonly LineConsumer[],
): ReadonlySet<LineKind> | null {
  const wanted = new Set<LineKind>([UNKNOWN_KIND]);
  for (const { kinds } of consumers) {
    if (kinds === null) return null;
    for (const kind of kinds) wanted.add(kind);
  }
  return wanted;
}

/**
 * One pass over the lines for several consumers. Each sees exactly the lines that
 * `lines.only(kinds)` gives it, in order. A line that no active consumer wants is not parsed, and
 * the pass ends when all of them are done.
 */
export function walkShared(
  lines: LineSource,
  consumers: readonly LineConsumer[],
): void {
  let active = consumers;
  let from = 0;
  while (active.length > 0 && from < lines.length) {
    const wanted = wantedKinds(active);
    // The active consumers of each kind met so far.
    const readers = new Map<LineKind, readonly LineConsumer[]>();
    let restartAt = lines.length;
    for (const [index, line] of lines.walk(wanted, from)) {
      const kind = lineKind(line);
      let targets = readers.get(kind);
      if (targets === undefined) {
        targets = active.filter((consumer) => wants(consumer, kind));
        readers.set(kind, targets);
      }
      const before = active;
      for (const consumer of targets) {
        if (consumer.line(line, index) === 'done') {
          active = active.filter((other) => other !== consumer);
        }
      }
      if (active === before) continue;
      readers.clear();
      // The walk goes on as it is unless fewer kinds are wanted now.
      if (active.length === 0 || wantedKinds(active)?.size !== wanted?.size) {
        restartAt = index + 1;
        break;
      }
    }
    from = restartAt;
  }
}

/** Runs one extractor in a pass of its own. */
export function extractAlone<R>(
  lines: LineSource,
  extractor: LineExtractor<R>,
): R {
  walkShared(lines, [extractor.consumer]);
  return extractor.result();
}
