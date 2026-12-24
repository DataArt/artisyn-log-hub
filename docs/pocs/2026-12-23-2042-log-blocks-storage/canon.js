'use strict';

/** The value with object keys in sorted order at every level; an already sorted part is reused. */
function sortKeys(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    let copy = null;
    for (let i = 0; i < v.length; i++) {
      const s = sortKeys(v[i]);
      if (s !== v[i]) (copy ??= v.slice())[i] = s;
    }
    return copy ?? v;
  }
  const keys = Object.keys(v);
  let sorted = true;
  for (let i = 1; i < keys.length && sorted; i++) sorted = keys[i - 1] < keys[i];
  if (!sorted) keys.sort();
  let changed = !sorted;
  const out = {};
  for (const k of keys) {
    const s = sortKeys(v[k]);
    if (s !== v[k]) changed = true;
    out[k] = s;
  }
  return changed ? out : v;
}

/** JSON of a line that does not depend on the order of its keys (jsonb changes that order). */
const canonical = (v) => JSON.stringify(sortKeys(v));

module.exports = { canonical };
