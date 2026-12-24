import { Injectable } from '@nestjs/common';
import { runInTransaction } from '../database/ambient-transaction';
import { ServerSettingsService } from '../server-settings/server-settings.service';
import { M2mLogService } from './m2m-log.service';

/** The `server_settings` key of the admin's M2M switch. */
export const M2M_SETTING_KEY = 'm2m';

export interface M2mSetting {
  enabled: boolean;
}

/** The admin's on/off switch of the whole M2M API. On until an admin turns it off. */
@Injectable()
export class M2mSwitchService {
  constructor(
    private readonly settings: ServerSettingsService,
    private readonly log: M2mLogService,
  ) {}

  /** Read from the DB on every call, so a switch takes effect at once in every worker. */
  async isEnabled(): Promise<boolean> {
    const setting = await this.settings.get<M2mSetting>(M2M_SETTING_KEY, {
      enabled: true,
    });
    return setting.enabled;
  }

  /** Stores the switch together with its log record. Setting the current value does nothing. */
  async setEnabled(
    enabled: boolean,
    userId: number,
    ip: string,
  ): Promise<void> {
    await runInTransaction(async () => {
      if ((await this.isEnabled()) === enabled) return;
      const setting: M2mSetting = { enabled };
      await this.settings.set(M2M_SETTING_KEY, setting, userId);
      await this.log.recordSwitch(userId, ip, enabled);
    });
  }
}
