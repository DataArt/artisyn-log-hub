import { IsBoolean } from 'class-validator';

export class SetPatAllowedDto {
  /** `true` lets the user create and use tokens, `false` refuses them without revoking any. */
  @IsBoolean()
  allowed: boolean;
}
