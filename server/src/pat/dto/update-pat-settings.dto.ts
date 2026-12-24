import { IsBoolean, IsInt, Min, ValidateIf } from 'class-validator';

export class UpdatePatSettingsDto {
  /** `true` lets the users an admin has allowed create and use tokens; `false` refuses every token. */
  @IsBoolean()
  enabled: boolean;

  /** Longest life of a token in days, counted from its creation; null = no maximum. */
  @ValidateIf((dto: UpdatePatSettingsDto) => dto.maxLifetimeDays !== null)
  @IsInt()
  @Min(1)
  maxLifetimeDays: number | null;
}
