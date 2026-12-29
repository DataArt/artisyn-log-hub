declare global {
  /** Published by the browser probe of the profiling mode (`server/profiling/tab-probe.js`). */
  var __loghubTabProbe: { walk(lines: object): void } | undefined;
}

/**
 * Called once by every function that walks a whole session log, so that the profiling mode can see a
 * log walked more than once. Does nothing while the mode is off.
 */
export function markLogWalk(
  lines: readonly unknown[] | null | undefined,
): void {
  if (lines?.length) globalThis.__loghubTabProbe?.walk(lines);
}
