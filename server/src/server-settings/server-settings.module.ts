import { Module } from '@nestjs/common';
import { ServerSettingsService } from './server-settings.service';

@Module({
  providers: [ServerSettingsService],
  exports: [ServerSettingsService],
})
export class ServerSettingsModule {}
