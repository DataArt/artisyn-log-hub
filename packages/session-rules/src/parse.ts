import {
  isBareChar,
  type Keyword,
  keywordOf,
  MAX_EXPRESSION_LENGTH,
  MAX_NESTING_LEVELS,
  type TagExpr,
} from './expression.ts';

export type ParseResult =
  | { ok: true; expr: TagExpr }
  /** `position` is the 0-based offset of the offending character (the text length at the end). */
  | { ok: false; message: string; position: number };

type Token =
  | { type: '(' | ')' | '=' | 'end'; start: number }
  | { type: '*'; start: number }
  | { type: 'keyword'; keyword: Keyword; text: string; start: number }
  | { type: 'word'; text: string; start: number };

/** Unwinds the recursive descent; never leaves `parseTagExpression`. */
class ExpressionError extends Error {
  readonly position: number;

  constructor(message: string, position: number) {
    super(message);
    this.position = position;
  }
}

/** Reads the token at or after `from`; tokens are read on demand, so the leftmost error wins. */
function readToken(text: string, from: number): { token: Token; end: number } {
  let start = from;
  while (start < text.length && /\s/.test(text.charAt(start))) start++;
  if (start >= text.length) return { token: { type: 'end', start: text.length }, end: text.length };

  const first = text.charAt(start);
  if (first === '(' || first === ')' || first === '=' || first === '*') {
    return { token: { type: first, start }, end: start + 1 };
  }
  if (first === '"') return readQuoted(text, start);

  let end = start;
  while (end < text.length) {
    const char = String.fromCodePoint(text.codePointAt(end) ?? 0);
    if (!isBareChar(char)) {
      if (end > start) break;
      throw new ExpressionError(
        `Unexpected character "${char}"; write a key or value with special characters in double quotes`,
        start,
      );
    }
    end += char.length;
  }
  const word = text.slice(start, end);
  const keyword = keywordOf(word);
  return {
    token: keyword
      ? { type: 'keyword', keyword, text: word, start }
      : { type: 'word', text: word, start },
    end,
  };
}

function readQuoted(text: string, start: number): { token: Token; end: number } {
  let value = '';
  for (let i = start + 1; i < text.length; i++) {
    const char = text.charAt(i);
    if (char === '"') return { token: { type: 'word', text: value, start }, end: i + 1 };
    if (char === '\0') {
      // PostgreSQL text cannot hold it, so neither a tag nor a stored rule can.
      throw new ExpressionError('A null character is not allowed', i);
    }
    if (char !== '\\') {
      value += char;
      continue;
    }
    const escaped = text.charAt(i + 1);
    if (escaped !== '"' && escaped !== '\\') {
      throw new ExpressionError('Only \\" and \\\\ are allowed after a backslash', i);
    }
    value += escaped;
    i++;
  }
  throw new ExpressionError('Closing double quote is missing', start);
}

class Parser {
  private readonly text: string;
  private token: Token;
  private end: number;
  private depth = 0;

  constructor(text: string) {
    this.text = text;
    const first = readToken(text, 0);
    this.token = first.token;
    this.end = first.end;
  }

  parse(): TagExpr {
    if (this.at('end')) throw new ExpressionError('Expression is empty', 0);
    const expr = this.chain('or');
    if (this.at(')')) this.fail('Unexpected ")"');
    if (!this.at('end')) this.fail('Expected "and" or "or"');
    return expr;
  }

  private fail(message: string): never {
    throw new ExpressionError(message, this.token.start);
  }

  private advance(): void {
    const next = readToken(this.text, this.end);
    this.token = next.token;
    this.end = next.end;
  }

  private at(type: Token['type']): boolean {
    return this.token.type === type;
  }

  private atKeyword(keyword: Keyword): boolean {
    return this.token.type === 'keyword' && this.token.keyword === keyword;
  }

  /** `a or b or ...` of `and` chains, or `a and b and ...` of terms. */
  private chain(op: 'and' | 'or'): TagExpr {
    const operand = (): TagExpr => (op === 'or' ? this.chain('and') : this.term());
    const first = operand();
    if (!this.atKeyword(op)) return first;

    const items: TagExpr[] = [];
    // Parentheses around the same operator change nothing, so `a and (b and c)` is one list.
    const add = (expr: TagExpr): void => {
      if (expr.op === op) for (const item of expr.items) items.push(item);
      else items.push(expr);
    };
    add(first);
    while (this.atKeyword(op)) {
      this.advance();
      add(operand());
    }
    return { op, items };
  }

  private term(): TagExpr {
    if (this.atKeyword('not')) {
      this.enter();
      this.advance();
      const expr = this.term();
      this.depth--;
      return { op: 'not', expr };
    }
    if (this.at('(')) {
      this.enter();
      this.advance();
      const expr = this.chain('or');
      if (!this.at(')')) this.fail('Expected "and", "or" or ")"');
      this.advance();
      this.depth--;
      return expr;
    }
    return this.tagTest();
  }

  private enter(): void {
    this.depth++;
    if (this.depth > MAX_NESTING_LEVELS) {
      this.fail(`Expression must have at most ${MAX_NESTING_LEVELS} nesting levels`);
    }
  }

  private tagTest(): TagExpr {
    const key = this.token;
    if (key.type !== 'word') this.fail('Expected a tag key');
    if (key.text === '') this.fail('Tag key is empty');
    this.advance();
    if (!this.at('=')) this.fail(`Expected "=" after the tag key "${key.text}"`);
    this.advance();

    const value = this.token;
    if (value.type === 'keyword') {
      this.fail(`Expected a tag value; write "${value.text}" in double quotes to use it as one`);
    }
    if (value.type !== 'word' && value.type !== '*') {
      this.fail(`Expected a value or * after "${key.text}="`);
    }
    this.advance();
    return { op: 'tag', key: key.text, value: value.type === '*' ? null : value.text };
  }
}

/** Parses the text of a rule; an invalid one gives a message and a position, never an exception. */
export function parseTagExpression(text: string): ParseResult {
  if (text.length > MAX_EXPRESSION_LENGTH) {
    return {
      ok: false,
      message: `Expression must be at most ${MAX_EXPRESSION_LENGTH} characters`,
      position: MAX_EXPRESSION_LENGTH,
    };
  }
  try {
    return { ok: true, expr: new Parser(text).parse() };
  } catch (error) {
    if (!(error instanceof ExpressionError)) throw error;
    return { ok: false, message: error.message, position: error.position };
  }
}
