import { IsEmail, IsIn } from 'class-validator';
import { IfPresent } from './if-present';

export class UpdateM2mUserDto {
  /** New application role; unchanged when absent. */
  @IfPresent()
  @IsIn(['admin', 'user'])
  role?: 'admin' | 'user';

  /** New email address, stored in lower case; unchanged when absent. */
  @IfPresent()
  @IsEmail()
  email?: string;
}
