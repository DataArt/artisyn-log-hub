import { BadRequestException, PipeTransform } from '@nestjs/common';
import { isISO8601, ValidateBy } from 'class-validator';

/** Largest value of a PostgreSQL `integer`, the type of every id. */
const MAX_ID = 2_147_483_647;

const DATE_TIME_WITH_ZONE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** An ISO 8601 date and time with a time zone, from 1970 to 9999; null for anything else. */
function parseDateTime(value: unknown): Date | null {
  if (
    typeof value !== 'string' ||
    !DATE_TIME_WITH_ZONE.test(value) ||
    !isISO8601(value, { strict: true })
  ) {
    return null;
  }
  const date = new Date(value);
  return date.getTime() >= 0 && date.getUTCFullYear() <= 9999 ? date : null;
}

function dateTimeMessage(name: string): string {
  return `${name} must be a date and time with a time zone, e.g. 2027-12-31T00:00:00Z`;
}

/** Validates a body field that {@link parseDateTime} can read. */
export function IsDateTimeWithZone(): PropertyDecorator {
  return ValidateBy({
    name: 'isDateTimeWithZone',
    validator: {
      validate: (value) => parseDateTime(value) !== null,
      defaultMessage: (args) => dateTimeMessage(args?.property ?? 'The value'),
    },
  });
}

/** A required date and time in the query. */
export class DateTimePipe implements PipeTransform<unknown, Date> {
  constructor(private readonly name: string) {}

  transform(value: unknown): Date {
    const date = parseDateTime(value);
    if (date === null)
      throw new BadRequestException(dateTimeMessage(this.name));
    return date;
  }
}

function parseId(value: unknown, name: string): number {
  const id =
    typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : 0;
  if (id < 1 || id > MAX_ID) {
    throw new BadRequestException(`${name} is not valid`);
  }
  return id;
}

/** An id in the path. */
export class IdPipe implements PipeTransform<unknown, number> {
  transform(value: unknown): number {
    return parseId(value, 'The id in the path');
  }
}

/** An optional id in the query. */
export class OptionalIdPipe implements PipeTransform<
  unknown,
  number | undefined
> {
  constructor(private readonly name: string) {}

  transform(value: unknown): number | undefined {
    return value === undefined ? undefined : parseId(value, this.name);
  }
}
