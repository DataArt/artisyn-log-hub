import { IsBoolean } from 'class-validator';

export class SetM2mEnabledDto {
  /** `true` turns the M2M API on, `false` makes the server refuse every M2M call. */
  @IsBoolean()
  enabled: boolean;
}
