import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminGuard } from '../common/guards/admin.guard';
import { ErrorLogsModule } from '../error-logs/error-logs.module';
import { LogsModule } from '../logs/logs.module';
import { MailModule } from '../mail/mail.module';
import { SessionsModule } from '../sessions/sessions.module';
import { SystemInfoModule } from '../system-info/system-info.module';
import { TeamsModule } from '../teams/teams.module';
import { UsersModule } from '../users/users.module';
import { AdminController } from './admin.controller';
import { AdminPanelController } from './admin-panel.controller';
import { AdminService } from './admin.service';
import { AdminUserProvisioningController } from './admin-user-provisioning.controller';
import { UploadQueueAdminService } from './upload-queue-admin.service';
import { UploadQueueStatsService } from './upload-queue-stats.service';

@Module({
  imports: [
    UsersModule,
    SystemInfoModule,
    ErrorLogsModule,
    LogsModule,
    MailModule,
    AuthModule,
    SessionsModule,
    TeamsModule,
  ],
  controllers: [
    AdminController,
    AdminPanelController,
    AdminUserProvisioningController,
  ],
  providers: [
    AdminGuard,
    AdminService,
    UploadQueueAdminService,
    UploadQueueStatsService,
  ],
  exports: [AdminService],
})
export class AdminModule {}
