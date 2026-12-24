import {
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { IfPresent } from './if-present';

const DATE_TIME_WITH_ZONE = /T.*(?:Z|[+-]\d{2}:?\d{2})$/i;
const EXPIRES_AT_MESSAGE =
  'expiresAt must be a date and time with a time zone, e.g. 2027-12-31T00:00:00Z';

export class IssueM2mApiKeyDto {
  /**
   * Name of the key, unique among the user's keys, at most 1000 characters. Use one key per user
   * and machine, because the value of a key cannot be read again.
   */
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  // PostgreSQL cannot store a NUL character.
  @Matches(/^[^\0]*$/, { message: 'name must not contain a NUL character' })
  name: string;

  /**
   * Time from which the key is refused: ISO 8601 with a time zone, in the future. The key never
   * expires when it is absent or null.
   */
  @IsOptional()
  @IsISO8601({ strict: true }, { message: EXPIRES_AT_MESSAGE })
  @Matches(DATE_TIME_WITH_ZONE, { message: EXPIRES_AT_MESSAGE })
  expiresAt?: string | null;

  /** Only `hook`, the key kind for uploads, can be issued. It is also the default. */
  @IfPresent()
  @IsIn(['hook'])
  kind?: 'hook';
}

export class RotateM2mApiKeyDto {
  /**
   * Time from which the new key is refused: ISO 8601 with a time zone, in the future. The expiry
   * of the old key is kept when it is absent; null means that the new key never expires.
   */
  @IsOptional()
  @IsISO8601({ strict: true }, { message: EXPIRES_AT_MESSAGE })
  @Matches(DATE_TIME_WITH_ZONE, { message: EXPIRES_AT_MESSAGE })
  expiresAt?: string | null;
}
