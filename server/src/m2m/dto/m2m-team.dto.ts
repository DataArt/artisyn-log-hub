import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import type { TeamAccessMode } from '../../teams/teams.service';
import { IfPresent } from './if-present';

/** The unique index on the name holds at most about 2700 bytes, and a character takes up to 4. */
const MAX_NAME_LENGTH = 500;
// PostgreSQL cannot store a NUL character.
const NO_NUL = /^[^\0]*$/;
const NO_NUL_MESSAGE = { message: 'name must not contain a NUL character' };

export class CreateM2mTeamDto {
  /** Name of the team, unique on the server, at most 500 characters. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_NAME_LENGTH)
  @Matches(NO_NUL, NO_NUL_MESSAGE)
  name: string;

  /** Email address of the existing user who will own the team; case does not matter. */
  @IsEmail()
  ownerEmail: string;

  /**
   * Who sees the members' sessions, `restricted` by default. `transparent`: every member sees all
   * of them. `restricted`: only the owner, managers and ADLC trainers see those of others. A team
   * with members besides its owner can no longer become `transparent`.
   */
  @IfPresent()
  @IsIn(['transparent', 'restricted'])
  accessMode?: TeamAccessMode;
}

export class UpdateM2mTeamDto {
  /** New name, unique on the server, at most 500 characters; unchanged when absent. */
  @IfPresent()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_NAME_LENGTH)
  @Matches(NO_NUL, NO_NUL_MESSAGE)
  name?: string;

  /**
   * New access mode; unchanged when absent. `transparent` is refused while the team has members
   * besides its owner.
   */
  @IfPresent()
  @IsIn(['transparent', 'restricted'])
  accessMode?: TeamAccessMode;
}

export class TransferM2mTeamDto {
  /** Email address of the current member who becomes the owner; case does not matter. */
  @IsEmail()
  ownerEmail: string;
}
