import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

const LIMIT = { default: 50, max: 200 };
/** Largest value of a PostgreSQL `integer`, the type of every id. */
const MAX_ID = 2_147_483_647;

/** One page of a list, in ascending order of the ids: users, teams and keys oldest first. */
export interface M2mPage<T> {
  items: T[];
  /** Pass it as `cursor` to get the next page; null on the last page. */
  nextCursor: string | null;
}

export interface M2mPageRequest {
  /** Only rows with a larger id. */
  afterId: number | undefined;
  limit: number;
}

/**
 * Reads one page of rows in ascending id order. `read` gets a limit one above the page size: the
 * extra row only tells that there is a next page.
 */
export async function m2mPage<Row extends { id: number }, Item>(
  page: M2mPageRequest,
  read: (page: M2mPageRequest) => Promise<Row[]>,
  toItem: (row: Row) => Item,
): Promise<M2mPage<Item>> {
  const rows = await read({ ...page, limit: page.limit + 1 });
  const items = rows.slice(0, page.limit);
  const last = items.at(-1);
  return {
    items: items.map(toItem),
    nextCursor:
      rows.length > page.limit && last !== undefined
        ? Buffer.from(String(last.id)).toString('base64url')
        : null,
  };
}

function parseId(text: string): number | null {
  if (!/^[1-9]\d{0,9}$/.test(text)) return null;
  const id = Number(text);
  return id <= MAX_ID ? id : null;
}

function invalid(message: string): BadRequestException {
  return new BadRequestException({ error: 'validation_failed', message });
}

/** An id in the path. */
@Injectable()
export class M2mIdPipe implements PipeTransform<string, number> {
  transform(value: string): number {
    const id = parseId(value);
    if (id === null) throw invalid('An id in the path is not valid');
    return id;
  }
}

/** The query parameter `limit`. */
@Injectable()
export class M2mLimitPipe implements PipeTransform<unknown, number> {
  transform(value: unknown): number {
    if (value === undefined) return LIMIT.default;
    const limit = typeof value === 'string' ? parseId(value) : null;
    if (limit === null || limit > LIMIT.max) {
      throw invalid(`limit must be a whole number from 1 to ${LIMIT.max}`);
    }
    return limit;
  }
}

/** The query parameter `cursor`; gives the id after which the page starts. */
@Injectable()
export class M2mCursorPipe implements PipeTransform<
  unknown,
  number | undefined
> {
  transform(value: unknown): number | undefined {
    if (value === undefined) return undefined;
    const id =
      typeof value === 'string'
        ? parseId(Buffer.from(value, 'base64url').toString('latin1'))
        : null;
    if (id === null) {
      throw invalid('cursor must be the nextCursor of the previous page');
    }
    return id;
  }
}

/** An exact text filter in the query, such as `email`. */
@Injectable()
export class M2mFilterPipe implements PipeTransform<
  unknown,
  string | undefined
> {
  transform(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    // PostgreSQL cannot store a NUL character, and refuses to compare with one.
    if (typeof value !== 'string' || value.includes('\0')) {
      throw invalid('A filter must be given once, as text');
    }
    return value;
  }
}
