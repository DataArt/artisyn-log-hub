import { IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { IsDateTimeWithZone } from '../pat-input';

export class CreatePatDto {
  /**
   * Name of the token, at most 255 characters, unique among the user's tokens that are not revoked.
   * Spaces around it are removed.
   */
  @IsString()
  @MaxLength(255)
  @Matches(/\S/, { message: 'name must not be empty' })
  // PostgreSQL cannot store a NUL character.
  @Matches(/^[^\0]*$/, { message: 'name must not contain a NUL character' })
  name: string;

  /**
   * Time from which the token is refused: ISO 8601 with a time zone, in the future. Null = no
   * expiry, which is possible only while the server has no maximum lifetime.
   */
  @ValidateIf((dto: CreatePatDto) => dto.expiresAt !== null)
  @IsDateTimeWithZone()
  expiresAt: string | null;
}
