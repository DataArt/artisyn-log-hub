import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ServerSettingsModule } from '../server-settings/server-settings.module';
import { PatAccessGuard } from './pat-access.guard';
import { PatAdminController } from './pat-admin.controller';
import { PatAuthService } from './pat-auth.service';
import { PatPolicyService } from './pat-policy.service';
import { PatRetentionService } from './pat-retention.service';
import { PatTokensService } from './pat-tokens.service';
import { PatUsageReportService } from './pat-usage-report.service';
import { PatUsageService } from './pat-usage.service';
import { PersonalAccessTokensController } from './personal-access-tokens.controller';

/** Personal access tokens (PATs): read-only API access as the user who created the token. */
@Module({
  imports: [ServerSettingsModule],
  controllers: [PersonalAccessTokensController, PatAdminController],
  providers: [
    PatPolicyService,
    PatAuthService,
    PatUsageService,
    PatRetentionService,
    PatTokensService,
    PatUsageReportService,
    { provide: APP_GUARD, useClass: PatAccessGuard },
  ],
  exports: [
    PatPolicyService,
    PatAuthService,
    PatUsageService,
    PatRetentionService,
  ],
})
export class PatModule {}
