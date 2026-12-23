import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { ServerSettingsService } from '../server-settings/server-settings.service';
import {
  isPatForcedOff,
  PAT_MAX_LIFETIME_DAYS_ENV,
  patEnvMaxLifetimeDays,
} from './pat-env';

/** The `server_settings` key of the admin's PAT settings. */
export const PAT_SETTING_KEY = 'pat';

/** What the admin set; stored as it is, without the environment limits. */
export interface PatSetting {
  enabled: boolean;
  /** Longest life of a token in days; null = no maximum. */
  maxLifetimeDays: number | null;
}

/** Applies while no admin has saved the settings. */
export const DEFAULT_PAT_SETTING: PatSetting = {
  enabled: false,
  maxLifetimeDays: 365,
};

/** The admin's settings combined with the environment: the rules in force. */
export interface PatPolicy {
  /** False also when the environment forces PATs off. */
  enabled: boolean;
  /** `PAT_ENABLED=false` is set, so the admin's switch has no effect. */
  forcedOff: boolean;
  /** The smaller of the admin's maximum and the environment's; null = neither is set. */
  maxLifetimeDays: number | null;
  envMaxLifetimeDays: number | null;
}

/** Combines a stored setting with the environment, for a caller that has already read the row. */
export function resolvePatPolicy(setting: PatSetting): PatPolicy {
  const forcedOff = isPatForcedOff();
  const envMaxLifetimeDays = patEnvMaxLifetimeDays();
  const maximums = [setting.maxLifetimeDays, envMaxLifetimeDays].filter(
    (days) => days !== null,
  );
  return {
    enabled: setting.enabled && !forcedOff,
    forcedOff,
    maxLifetimeDays: maximums.length > 0 ? Math.min(...maximums) : null,
    envMaxLifetimeDays,
  };
}

/** Whether personal access tokens are on, and how long they may live. */
@Injectable()
export class PatPolicyService {
  constructor(private readonly settings: ServerSettingsService) {}

  /** Read from the DB on every call, so a change takes effect at once in every worker. */
  async current(): Promise<PatPolicy> {
    return resolvePatPolicy(
      await this.settings.get<PatSetting>(PAT_SETTING_KEY, DEFAULT_PAT_SETTING),
    );
  }

  /** Stores the settings of the admin `userId`; refuses what the environment would overrule. */
  async save(setting: PatSetting, userId: number): Promise<void> {
    if (setting.enabled && isPatForcedOff()) {
      throw new ConflictException({
        error: 'pat_forced_off',
        message:
          'Personal access tokens are forced off by the server environment (PAT_ENABLED)',
      });
    }
    const envMax = patEnvMaxLifetimeDays();
    if (
      envMax !== null &&
      (setting.maxLifetimeDays === null || setting.maxLifetimeDays > envMax)
    ) {
      throw new BadRequestException({
        error: 'pat_max_lifetime_above_env',
        message: `The maximum lifetime cannot be above ${envMax} days, the limit of the server environment (${PAT_MAX_LIFETIME_DAYS_ENV})`,
      });
    }
    await this.settings.set(PAT_SETTING_KEY, setting, userId);
  }
}
