/**
 * Absolute floor of the `costBreakdown.mismatch` tolerance: a delta below fifty
 * cents is never a mismatch (a smaller one is noise not worth a warning).
 */
export const COST_MISMATCH_TOLERANCE_USD = 0.5;

/**
 * Relative part of the `costBreakdown.mismatch` tolerance: a delta below 1% of the telemetry
 * total is never a mismatch. It absorbs the known residual on utility calls — OTEL reports only
 * a total `cache_creation_tokens`, so they are priced at the 5m write rate even when some of
 * the write was 1h (cents per session, well under 1%).
 */
export const COST_MISMATCH_TOLERANCE_RATIO = 0.01;

/**
 * Whether the utility-inclusive calculated cost and the OTEL telemetry total disagree:
 * `true` only when both sides are present and `|calculated − telemetry|` reaches BOTH
 * {@link COST_MISMATCH_TOLERANCE_USD} and {@link COST_MISMATCH_TOLERANCE_RATIO} of the
 * telemetry total.
 *
 * Shared code, not a twin: the server exposes it as `costBreakdown.mismatch`, and the client
 * uses the same function for the OTEL-coverage verdict ("missing calls explain the difference").
 */
export function costMismatch(
  telemetry: number | null,
  calculated: number | null,
): boolean {
  if (telemetry == null || calculated == null) {
    return false;
  }
  const delta = Math.abs(calculated - telemetry);
  return (
    delta >= COST_MISMATCH_TOLERANCE_USD &&
    delta >= Math.abs(telemetry) * COST_MISMATCH_TOLERANCE_RATIO
  );
}
