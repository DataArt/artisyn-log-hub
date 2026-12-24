import { ValidateIf } from 'class-validator';

/**
 * An optional field that may be left out but not sent as `null`. `IsOptional` would also skip the
 * checks for `null`.
 */
export const IfPresent = () =>
  ValidateIf((_object, value: unknown) => value !== undefined);
