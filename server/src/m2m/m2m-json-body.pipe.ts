import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

/** A NUL character or half of a surrogate pair: PostgreSQL refuses to store either. */
const UNSTORABLE = /[\0\p{Surrogate}]/u;

function hasUnstorableText(body: unknown): boolean {
  const queue: unknown[] = [body];
  for (const value of queue) {
    if (typeof value === 'string') {
      if (UNSTORABLE.test(value)) return true;
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, item] of Object.entries(value)) {
        if (UNSTORABLE.test(key)) return true;
        queue.push(item);
      }
    }
  }
  return false;
}

/** A body whose fields the settings services check themselves, with the rules of the UI routes. */
@Injectable()
export class M2mJsonBodyPipe implements PipeTransform<unknown, unknown> {
  transform(body: unknown): unknown {
    if (hasUnstorableText(body)) {
      throw new BadRequestException({
        error: 'validation_failed',
        message: 'The body must not contain a NUL or an invalid character',
      });
    }
    return body;
  }
}
