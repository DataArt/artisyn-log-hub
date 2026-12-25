// Test timeout multiplier for slow machines: set LOG_HUB_TEST_TIMEOUT_SCALE where UI waits are
// noticeably slower (the nightly scenario workflow sets 20: it checks behaviour, not speed). Unset
// means 1, so the configured timeouts are unchanged. The stand's upload queue lease is multiplied
// too (`standEnv` in tests/scenarios/modes.ts). Erasable syntax only: Node loads this file directly.

/** The multiplier from LOG_HUB_TEST_TIMEOUT_SCALE (a number >= 1; anything else means 1). */
export function timeoutScale(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number((env.LOG_HUB_TEST_TIMEOUT_SCALE ?? '').trim());
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/** `ms` multiplied by timeoutScale(); 0 (no timeout) stays 0. */
export function scaled(ms: number, env: NodeJS.ProcessEnv = process.env): number {
  return Math.round(ms * timeoutScale(env));
}
