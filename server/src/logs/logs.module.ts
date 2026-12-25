import {
  forwardRef,
  MiddlewareConsumer,
  Module,
  NestModule,
} from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import * as express from 'express';
import { AiToolVersionsModule } from '../ai-tool-versions/ai-tool-versions.module';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { LOG_INGEST_ROUTES } from '../common/body-limits';
import { throwMiddlewareErrors } from '../common/middleware-errors';
import { getLogsBodyLimit } from '../common/logs-body-limit';
import { INGEST_BODY_TYPES } from './gzip-sniff.middleware';
import { MailModule } from '../mail/mail.module';
import { SessionsModule } from '../sessions/sessions.module';
import { TeamsModule } from '../teams/teams.module';
import { ActiveSessionsService } from './analytics/active-sessions.service';
import { ClaudeVersionUsageService } from './analytics/claude-version-usage.service';
import { ProductivityAnalyticsService } from './analytics/productivity-analytics.service';
import { TokenAnalyticsService } from './analytics/token-analytics.service';
import { ToolAnalyticsService } from './analytics/tool-analytics.service';
import { UsageAnalyticsController } from './analytics/usage-analytics.controller';
import { BudgetAccessService } from './budgets/budget-access.service';
import { BudgetNoticesController } from './budgets/budget-notices.controller';
import { BudgetNoticesService } from './budgets/budget-notices.service';
import { BudgetThresholdScheduler } from './budgets/budget-threshold.scheduler';
import {
  RepositoryBudgetsController,
  TeamBudgetsController,
} from './budgets/budgets.controller';
import { BudgetsService } from './budgets/budgets.service';
import { SpendService } from './budgets/spend.service';
import { ChangeSurfaceAggregateService } from './change-surface/change-surface-aggregate.service';
import { ChangeSurfaceService } from './change-surface/change-surface.service';
import { ExportImportJobCleanupScheduler } from './export-import-job-cleanup.scheduler';
import { ExportImportJobsService } from './export-import-jobs.service';
import { HookStateService } from './hook-state.service';
import { LogsController } from './logs.controller';
import { LogsV2Controller } from './logs-v2.controller';
import { LogsService } from './logs.service';
import { LogBlocksMigrationService } from './log-blocks-migration.service';
import { LogBodyGzService } from './log-body-gz.service';
import { ModelPricingController } from './model-pricing.controller';
import { OkfFactsController } from './okf/okf-facts.controller';
import { OkfFactsService } from './okf/okf-facts.service';
import { OkfUsageService } from './okf/okf-usage.service';
import { SessionEffortService } from './session-effort.service';
import { OtelFactsController } from './otel/otel-facts.controller';
import { OtelFactsReader } from './otel/otel-facts.reader';
import { OtelLiveController } from './otel/otel-live.controller';
import { OtelLiveReader } from './otel/otel-live.reader';
import { OtelTeamFactsController } from './otel/otel-team-facts.controller';
import { OtelRealtimeController } from './otel/otel-realtime.controller';
import { OtelRealtimeService } from './otel/otel-realtime.service';
import { OtelProjectionService } from './otel/otel-projection.service';
import { RepoBackfillService } from './repo-backfill.service';
import { RepositoriesController } from './repositories.controller';
import { RepositoriesService } from './repositories.service';
import { RepositoryExportImportController } from './repository-export-import.controller';
import { RepositoryExportImportService } from './repository-export-import.service';
import { AttributionBreakdownService } from './reports/attribution-breakdown.service';
import { AttributionUsageService } from './reports/attribution-usage.service';
import { CacheReadRatioService } from './reports/cache-read-ratio.service';
import { ChangeSurfaceReportService } from './reports/change-surface-report.service';
import { ExtractionThread } from './extraction/extraction-thread.service';
import { ExecutiveSummaryService } from './reports/executive-summary.service';
import { HarnessUsageService } from './reports/harness-usage.service';
import { ReportsController } from './reports/reports.controller';
import { SessionAttributionModule } from './session-attribution/session-attribution.module';
import { SessionCostRecomputeService } from './session-cost/session-cost-recompute.service';
import { SessionLogsDeltaService } from './session-logs-delta.service';
import { SessionLogsStreamService } from './session-logs-stream.service';
import { SessionLogPartsService } from './session-log-parts.service';
import { SessionReextractService } from './session-reextract.service';
import { TeamSessionRulesQueueService } from './session-rules/team-session-rules-queue.service';
import { TeamSessionRulesService } from './session-rules/team-session-rules.service';
import { ToolMonitorConfigService } from './tool-monitoring/tool-monitor-config.service';
import { ToolMonitoringHookController } from './tool-monitoring/tool-monitoring-hook.controller';
import { ToolMonitoringController } from './tool-monitoring/tool-monitoring.controller';
import { ToolUsageRebuildService } from './tool-monitoring/tool-usage-rebuild.service';
import { LogStreamLimiter } from './streaming/log-stream-limiter';
import { ShellFiguresBackfillService } from './okf/shell-figures-backfill.service';
import { UploadQueueSchedulerService } from './upload-queue-scheduler.service';
import { UploadQueueService } from './upload-queue.service';
import { RepositoryRemovalService } from './repository-removal.service';
import { TranscriptWorkflows } from './transcript-workflows';
import { WorkflowsBackfillService } from './workflows-backfill.service';

@Module({
  imports: [
    // Claude Code version usage report reads the release history via AiToolVersionsService.
    AiToolVersionsModule,
    ApiKeysModule,
    // Budget threshold notices email the recipients (BudgetNoticesService → MailService).
    MailModule,
    ScheduleModule.forRoot(),
    forwardRef(() => TeamsModule),
    // RepositoriesController's getRepositorySessions()/
    // session-attribution/values need SessionAttributionService (resolveDefinitions() for
    // attr= filter validation + orphan stripping). SessionAttributionModule itself
    // forwardRef()s back to this module for RepositoriesService, so both sides use
    // forwardRef() to break the cycle — same shape Nest expects for any circular module pair.
    forwardRef(() => SessionAttributionModule),
    // SessionTombstoneService (DD-27 of 2026-11-23-session-logs-streaming) for the ingest
    // paths. SessionsModule imports this module back for UploadQueueService, hence forwardRef.
    forwardRef(() => SessionsModule),
  ],
  controllers: [
    LogsController,
    LogsV2Controller,
    ModelPricingController,
    OkfFactsController,
    RepositoriesController,
    RepositoryExportImportController,
    ReportsController,
    UsageAnalyticsController,
    // Tools/MCP monitoring (DD-24): the tab's UI routes and the hook's config route.
    ToolMonitoringController,
    ToolMonitoringHookController,
    // OTEL tabs (2026-10-30 otel-tabs-traces): the hook's realtime ingest route (DD-17).
    OtelRealtimeController,
    // OTEL tabs: the repository / session tab read routes (DD-6, DD-19).
    OtelFactsController,
    OtelTeamFactsController,
    // OTEL Live view (2026-11-04 otel-live-view): header status + live tree routes.
    OtelLiveController,
    // Budgets (2026-11-05 budgets-threshold-alerts): repository / team budget + Spend routes
    // and the caller's notice tray.
    RepositoryBudgetsController,
    TeamBudgetsController,
    BudgetNoticesController,
  ],
  providers: [
    LogsService,
    RepositoriesService,
    RepositoryRemovalService,
    RepoBackfillService,
    HookStateService,
    UploadQueueService,
    UploadQueueSchedulerService,
    RepositoryExportImportService,
    ExportImportJobsService,
    ExportImportJobCleanupScheduler,
    ExecutiveSummaryService,
    CacheReadRatioService,
    HarnessUsageService,
    AttributionBreakdownService,
    AttributionUsageService,
    // Usage analytics — shared by the four analytics/* routes and the four reports/*
    // routes, so both return byte-identical DTOs.
    ToolAnalyticsService,
    TokenAnalyticsService,
    ProductivityAnalyticsService,
    ActiveSessionsService,
    // Claude Code version usage — shared by analytics/claude-versions and its reports/ twin.
    ClaudeVersionUsageService,
    // Change surface — one metric definition, three readers: the session tab/summary
    // (ChangeSurfaceService), the shared multi-session fold behind both the report and the
    // analytics chart (ChangeSurfaceAggregateService), and the report assembled on top of
    // that same fold, so the two can never disagree.
    ChangeSurfaceService,
    ChangeSurfaceAggregateService,
    ChangeSurfaceReportService,
    // Stored session costs: sweeps stale session_costs rows (pricing changes, moved
    // top-ancestor price dates) and serves the pricing writers' drain signal.
    SessionCostRecomputeService,
    // OKF (knowledge base) usage — the session tab and repo report (OkfUsageService) and
    // the API-key facts route (OkfFactsService).
    OkfUsageService,
    OkfFactsService,
    // Per-(model, effort level) split of a session tree (the session Info tab).
    SessionEffortService,
    // Tools/MCP monitoring (DD-24): registered here rather than in a module of its own, which
    // would cycle with this module's RepositoriesService.
    ToolMonitorConfigService,
    // Background drain that rebuilds stale session_tool_usage trees (DD-7); LogsService nudges
    // it after each ingest commit.
    ToolUsageRebuildService,
    // Re-extracts commit / PR counts and OKF accesses of nodes with PowerShell calls stored
    // under an older OKF extractor (DD-19 of 2026-11-22-bash-tab-powershell).
    ShellFiguresBackfillService,
    // OTEL tabs: synchronous realtime ingest behind OtelRealtimeController (DD-17).
    OtelRealtimeService,
    // OTEL tabs: background drain projecting logs_otel chunks into the OTEL facts, draining the
    // reclassification queue and cleaning up deleted roots (DD-16).
    OtelProjectionService,
    // OTEL tabs: the read model behind OtelFactsController (DD-2 reader rule, DD-22 masking).
    OtelFactsReader,
    // OTEL Live view: the read model behind OtelLiveController (DD-4, DD-11, DD-12).
    OtelLiveReader,
    // Session Map: incremental session logs behind GET …/logs/delta (session-map DD-7).
    SessionLogsDeltaService,
    // Per-worker FIFO limit on concurrent session-log body streams (2026-11-23
    // session-logs-streaming DD-3).
    LogStreamLimiter,
    // Streams legacy /logs and /logs/delta one block at a time (2026-11-23
    // session-logs-streaming DD-1, DD-4, DD-7).
    SessionLogsStreamService,
    // The session-log parts API: manifest and one part's (pre-compressed) body (2026-11-23
    // session-logs-streaming DD-11, DD-12, DD-14).
    SessionLogPartsService,
    // Fills session_stats.workflows of sessions stored before migration 0096 (2026-11-23
    // session-logs-streaming DD-6), governed by RebuildGovernor.
    WorkflowsBackfillService,
    TranscriptWorkflows,
    // Fills the gzip parts of the log body blocks that lack them, one block at a time (2026-11-23
    // session-logs-streaming DD-10), governed.
    LogBodyGzService,
    // Moves the log bodies of earlier versions to blocks, in one worker of the cluster. Governed.
    LogBlocksMigrationService,
    // Re-extracts a tree's transcript stats after its artisyn edit records changed (2026-11-23
    // session-logs-streaming DD-22); LogsService nudges it after the ingest commit. Governed.
    SessionReextractService,
    // Checks the sessions of a team's repository link again after its session rules changed. Governed.
    TeamSessionRulesQueueService,
    // Session rules of a team's repository link, for the teams and M2M controllers.
    TeamSessionRulesService,
    // One worker thread per process for the synchronous transcript extractors.
    ExtractionThread,
    // Budgets: scope access (DD-2), CRUD + event log, the caller-independent spend read model
    // shared by Spend / report / burn / job, the notices, and the threshold job (DD-14).
    BudgetAccessService,
    BudgetsService,
    SpendService,
    BudgetNoticesService,
    BudgetThresholdScheduler,
  ],
  exports: [
    RepositoriesService,
    RepositoryRemovalService,
    HookStateService,
    UploadQueueService,
    BudgetsService,
    ToolMonitorConfigService,
    TeamSessionRulesQueueService,
    TeamSessionRulesService,
  ],
})
export class LogsModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // The log-ingest routes are excluded from the global GLOBAL_BODY_LIMIT parsers in
    // app.module.ts and read their body here as raw bytes, capped at the logs limit on the
    // wire. Root-module middleware (`readIngestEncodingHeader`) runs first and removes
    // `Content-Encoding`, so body-parser never inflates (FR-11 of 2026-12-10-otel-loss-waf-heal;
    // not `inflate: false`, which answers 415 to every declared encoding). The controller
    // validates and stages the bytes as received.
    // throwMiddlewareErrors keeps a parser's 413/400 from being rewritten to 404.
    const limit = getLogsBodyLimit();
    consumer
      .apply(
        throwMiddlewareErrors(
          express.raw({ type: [...INGEST_BODY_TYPES], limit }),
        ),
      )
      .forRoutes(...LOG_INGEST_ROUTES);
  }
}
