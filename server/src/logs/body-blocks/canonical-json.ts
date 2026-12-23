/**
 * Canonical JSON of a transcript line (algorithm `log-body-blocks`,
 * `docs/knowledgebase/algorithms/log-body-blocks.md`): object keys sorted at every level.
 *
 * `jsonb` returns the keys of an object in its own order, so a checksum over plain
 * `JSON.stringify` would differ between an upload and the same line read back from the database.
 */

function setKey(
  out: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (key === '__proto__') {
    // A plain assignment would set the prototype and lose the key.
    Object.defineProperty(out, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return;
  }
  out[key] = value;
}

/** The value with sorted object keys; a part that is already sorted is returned as it is. */
function sortKeys(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    let copy: unknown[] | null = null;
    for (let i = 0; i < items.length; i++) {
      const sorted = sortKeys(items[i]);
      if (sorted !== items[i]) {
        copy ??= items.slice();
        copy[i] = sorted;
      }
    }
    return copy ?? items;
  }
  const source = value as Record<string, unknown>;
  const keys = Object.keys(source);
  let changed = false;
  for (let i = 1; i < keys.length && !changed; i++) {
    changed = keys[i - 1] > keys[i];
  }
  if (changed) keys.sort();
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const sorted = sortKeys(source[key]);
    if (sorted !== source[key]) changed = true;
    setKey(out, key, sorted);
  }
  return changed ? out : source;
}

/** JSON text of a parsed line that does not depend on the order of its keys. */
export function canonicalJson(line: unknown): string {
  return JSON.stringify(sortKeys(line));
}
