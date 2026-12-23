import { IsBoolean, IsEmail, IsIn } from 'class-validator';
import { IfPresent } from './if-present';

export class CreateM2mUserDto {
  /** Email address the person will sign in with; stored in lower case. */
  @IsEmail()
  email: string;

  /** Application role, `user` by default. The first account of an empty server must be `admin`. */
  @IfPresent()
  @IsIn(['admin', 'user'])
  role?: 'admin' | 'user';

  /**
   * Whether to email the person a link to set a password, valid for 24 hours; `false` by default.
   * The result is in `emailDelivery` of the answer.
   */
  @IfPresent()
  @IsBoolean()
  sendSetPasswordEmail?: boolean;
}
