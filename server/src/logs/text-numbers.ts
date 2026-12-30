/**
 * Numbers texts in the order they are first seen, so that facts per text go into plain arrays.
 *
 * Extractors of one pass that use the same keys (the message ids of a transcript) share one
 * instance: a long transcript has tens of thousands of keys, and a map per extractor would hold
 * all of them again.
 */
export class TextNumbers {
  private readonly numbers = new Map<string, number>();
  private next = 0;

  of(text: string): number {
    let number = this.numbers.get(text);
    if (number === undefined) {
      number = this.next++;
      this.numbers.set(text, number);
    }
    return number;
  }

  /** A number that no text has. */
  unnamed(): number {
    return this.next++;
  }
}

/**
 * Returns one instance per distinct text, for the few values that repeat on every line: each
 * parsed line brings its own copy.
 */
export function textInterner(): (text: string) => string {
  const known = new Map<string, string>();
  return (text) => {
    const same = known.get(text);
    if (same !== undefined) return same;
    known.set(text, text);
    return text;
  };
}
