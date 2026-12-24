import { Module } from '@nestjs/common';
import { TeamAccessGuard } from '../common/guards/team-access.guard';
import { SecretPatternOwnerGuard } from './secret-pattern-owner.guard';
import { LogsModule } from '../logs/logs.module';
import {
  SecretRepoController,
  SecretSessionController,
  SecretTeamController,
} from './secret-audit.controller';
import { SecretAuditService } from './secret-audit.service';
import {
  SecretScanAdminController,
  SecretScanAdminService,
} from './secret-scan-admin';
import { SecretRepoPatternsService } from './secret-repo-patterns.service';
import { SecretTeamService } from './secret-team.service';

/**
 * The secret audit API (KB `secret-audit.md` › API): repository report / key files / OK marks /
 * secret-file setting, the session findings and the team aggregates and patterns. The scan job
 * itself lives in the global `SecretScanModule`.
 */
@Module({
  imports: [LogsModule],
  controllers: [
    SecretRepoController,
    SecretSessionController,
    SecretTeamController,
    SecretScanAdminController,
  ],
  providers: [
    SecretAuditService,
    SecretScanAdminService,
    SecretTeamService,
    SecretRepoPatternsService,
    TeamAccessGuard,
    SecretPatternOwnerGuard,
  ],
  exports: [SecretAuditService, SecretTeamService, SecretRepoPatternsService],
})
export class SecretAuditModule {}
