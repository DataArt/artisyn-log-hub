import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { AuthModule } from '../auth/auth.module';
import { LogsModule } from '../logs/logs.module';
import { MailModule } from '../mail/mail.module';
import { SecretAuditModule } from '../secrets/secret-audit.module';
import { ServerSettingsModule } from '../server-settings/server-settings.module';
import { TeamsModule } from '../teams/teams.module';
import { UsersModule } from '../users/users.module';
import { M2mAdminController } from './m2m-admin.controller';
import { M2mApiKeysController } from './m2m-api-keys.controller';
import { M2mBudgetsService } from './m2m-budgets.service';
import { M2mLogModule } from './m2m-log.module';
import { M2mSecretPatternsService } from './m2m-secret-patterns.service';
import { M2mSettingLevelsService } from './m2m-setting-levels.service';
import { M2mStatusController } from './m2m-status.controller';
import { M2mSwitchService } from './m2m-switch.service';
import { M2mTeamMembersController } from './m2m-team-members.controller';
import { M2mTeamRepositoriesController } from './m2m-team-repositories.controller';
import { M2mTeamRepositorySettingsController } from './m2m-team-repository-settings.controller';
import { M2mTeamSettingsController } from './m2m-team-settings.controller';
import { M2mTeamsController } from './m2m-teams.controller';
import { M2mTokenService } from './m2m-token.service';
import { M2mToolMonitoringService } from './m2m-tool-monitoring.service';
import { M2mUserRepositoriesController } from './m2m-user-repositories.controller';
import { M2mUserRepositorySettingsController } from './m2m-user-repository-settings.controller';
import { M2mUsersController } from './m2m-users.controller';
import { M2mWriteService } from './m2m-write.service';

/**
 * The M2M API (`/api/m2m/v1`): an external platform configures this installation with a token
 * whose hash is in `M2M_TOKEN_HASHES`. `AppModule` applies `M2mAuthMiddleware` to its routes. The
 * admin routes (`/api/v1/admin/m2m`) are ordinary session routes.
 */
@Module({
  imports: [
    ServerSettingsModule,
    M2mLogModule,
    AdminModule,
    ApiKeysModule,
    AuthModule,
    LogsModule,
    MailModule,
    SecretAuditModule,
    TeamsModule,
    UsersModule,
  ],
  controllers: [
    M2mStatusController,
    M2mUsersController,
    M2mApiKeysController,
    M2mUserRepositoriesController,
    M2mUserRepositorySettingsController,
    M2mTeamsController,
    M2mTeamMembersController,
    M2mTeamRepositoriesController,
    M2mTeamSettingsController,
    M2mTeamRepositorySettingsController,
    M2mAdminController,
  ],
  providers: [
    M2mTokenService,
    M2mSwitchService,
    M2mWriteService,
    M2mSettingLevelsService,
    M2mBudgetsService,
    M2mToolMonitoringService,
    M2mSecretPatternsService,
  ],
  exports: [M2mTokenService, M2mSwitchService, M2mLogModule],
})
export class M2mModule {}
