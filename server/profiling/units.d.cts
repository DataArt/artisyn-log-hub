/** Types of `units.cjs` for the TypeScript scenario. Keep in sync with the `.cjs` exports. */

/** Class and method that is one run. */
export type UnitTarget = [className: string, method: string];

/** By interval name. */
export const JOBS: Record<string, UnitTarget>;
export const UPLOAD: UnitTarget;
/** `<kind> <name>` of every unit that must have run after the profiling scenario. */
export const EXPECTED_UNITS: string[];
