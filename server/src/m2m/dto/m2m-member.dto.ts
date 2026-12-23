import { IsBoolean, IsEmail, IsIn } from 'class-validator';
import type { TeamAccessMode } from '../../teams/teams.service';
import { IfPresent } from './if-present';

/** Absent fields stay as they are; for a new member the flags are then `false`. */
export class UpdateM2mMemberDto {
  /** Whether the member may invite people to the team. */
  @IfPresent()
  @IsBoolean()
  canInvite?: boolean;

  /**
   * Whether the member manages the team as the owner does, except for deleting it and transferring
   * its ownership. A manager also sees the team's sessions and analytics.
   */
  @IfPresent()
  @IsBoolean()
  isManager?: boolean;

  /**
   * Whether the member is an ADLC trainer, who in a `restricted` team sees the sessions of the
   * members, but not the team analytics.
   */
  @IfPresent()
  @IsBoolean()
  isAdlcTrainer?: boolean;

  /**
   * The access mode whose disclosure the person was shown and agreed to. It must be the current
   * mode of the team. It records the person's acknowledgement, so send it only with their consent.
   */
  @IfPresent()
  @IsIn(['transparent', 'restricted'])
  acknowledgedAccessMode?: TeamAccessMode;
}

export class AddM2mMemberDto extends UpdateM2mMemberDto {
  /** Email address of the existing user to add; case does not matter. */
  @IsEmail()
  email: string;
}
