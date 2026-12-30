/** Values loaded on first use and reused for equal arguments. */
export interface LazyByKey<A extends readonly unknown[], V> {
  get(...args: A): Promise<V>;
  /** Forgets every value; the next `get` loads again. */
  clear(): void;
}

/**
 * Shares the result of `load` between calls with equal arguments (compared as JSON, so pass only
 * plain values, in one canonical form). A failed load is forgotten: the next call tries again.
 *
 * For one claimed batch or one tick of a background job: create it there, after the claim, and
 * let it go with the batch. Nothing expires, so a longer life would hide configuration changes.
 * The callers get the same object; do not change it.
 */
export function lazyByKey<A extends readonly unknown[], V>(
  load: (...args: A) => Promise<V>,
): LazyByKey<A, V> {
  const loaded = new Map<string, Promise<V>>();
  return {
    get(...args: A): Promise<V> {
      const key = JSON.stringify(args);
      const known = loaded.get(key);
      if (known !== undefined) return known;
      const value = load(...args);
      loaded.set(key, value);
      value.catch(() => {
        if (loaded.get(key) === value) loaded.delete(key);
      });
      return value;
    },
    clear: () => loaded.clear(),
  };
}
