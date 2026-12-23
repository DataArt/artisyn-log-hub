/** V8 always copies a substring shorter than this. */
const MIN_VIEW_LENGTH = 13;

/**
 * A copy of `text` that does not keep a longer string alive. In V8 a `slice`, `trim` or RegExp
 * match of a long string is a view of it, so one kept path can hold a tool result of megabytes.
 * Use it for every such part that outlives the line it came from.
 */
export function ownString(text: string): string {
  return text.length < MIN_VIEW_LENGTH
    ? text
    : (JSON.parse(JSON.stringify(text)) as string);
}
