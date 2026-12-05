/**
 * Integer env-var reader shared by the background drains, the rebuild governor, the session
 * log stream limiter and the secure-config limits (`secure-config.ts`).
 */

/** Reads `name` as a positive integer, else returns `fallback`. */
export function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isInteger(raw) && raw > 0 ? raw : fallback;
}

/**
 * Reads `raw` as a non-negative decimal integer (`0`, `64`, ` 25000 `), else returns `null`.
 * Only plain digits count: blank, signs, fractions, exponents and hex (`1e3`, `0x10`) are `null`,
 * so a typo never turns into a surprising number.
 */
export function parseNonNegativeInt(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}
