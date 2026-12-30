'use strict';
/**
 * What the probe has to find in the server. Class and method names are internal names of the server:
 * after a rename the probe writes the unit as `missing`, and the entry has to be changed here.
 */

/**
 * Every interval name given to `SchedulerRegistry.addInterval`, with the class and the method that
 * is one run of the job. The method must return the promise of that run, also when the run is
 * started by a nudge and not by the timer.
 */
const JOBS = {
  'ai-tool-version-check': ['AiToolVersionsScheduler', 'tick'],
  'budget-threshold-tick': ['BudgetThresholdScheduler', 'tick'],
  'deleted-session-cleanup-tick': ['DeletedSessionCleanupService', 'runPass'],
  'export-import-job-cleanup-tick': ['ExportImportJobCleanupScheduler', 'tick'],
  'ingest-tmp-sweep': ['IngestTempFiles', 'sweep'],
  'log-blocks-migration-tick': ['LogBlocksMigrationService', 'runPass'],
  'log-body-gz-tick': ['LogBodyGzService', 'runPasses'],
  'log-hub-release-check': ['LogHubReleaseScheduler', 'tick'],
  'log-retention-tick': ['LogRetentionService', 'tick'],
  'model-pricing-fetch': ['ModelPricingScheduler', 'tick'],
  'otel-projection-tick': ['OtelProjectionService', 'tick'],
  'part-cache-sweep': ['PartCacheService', 'sweep'],
  'pat-usage-flush': ['PatUsageService', 'writePending'],
  'repo-visibility-tick': ['RepoVisibilityService', 'pass'],
  'secret-scan-tick': ['SecretScanService', 'runPasses'],
  'session-cost-recompute-tick': ['SessionCostRecomputeService', 'startDrain'],
  'session-reextract-tick': ['SessionReextractService', 'runPasses'],
  'session-retention-tick': ['SessionRetentionService', 'tick'],
  'shell-figures-backfill-tick': ['ShellFiguresBackfillService', 'runPass'],
  'team-repo-recompute-tick': ['TeamRepoRecomputeService', 'drain'],
  'team-session-rules-tick': ['TeamSessionRulesQueueService', 'drain'],
  'tool-usage-rebuild-tick': ['ToolUsageRebuildService', 'runPasses'],
  'turn-end-advisor-orphan-cleanup-tick': ['TurnEndAdvisorOrphanCleanupScheduler', 'tick'],
  'upload-queue-tick': ['UploadQueueSchedulerService', 'tick'],
  'workflows-backfill-tick': ['WorkflowsBackfillService', 'drain'],
};

/** One processed upload; the first argument is the queue row. */
const UPLOAD = ['UploadQueueSchedulerService', 'processRow'];

/**
 * Units that must also have run after the profiling scenario: its API calls, uploads and tabs, and
 * the jobs that run at start or tick within seconds on a stand.
 */
const EXPECTED_UNITS = [
  'api GET /api/v1/auth/config',
  'api GET /api/v1/repositories/:repoId/sessions',
  'api POST /api/v2/logs',
  'upload claude',
  'tab page-load',
  'tab summary',
  'tab logs',
  'job budget-threshold-tick',
  'job deleted-session-cleanup-tick',
  'job export-import-job-cleanup-tick',
  'job ingest-tmp-sweep',
  'job log-blocks-migration-tick',
  'job log-body-gz-tick',
  'job log-retention-tick',
  'job otel-projection-tick',
  'job part-cache-sweep',
  'job pat-usage-flush',
  'job secret-scan-tick',
  'job session-cost-recompute-tick',
  'job session-reextract-tick',
  'job session-retention-tick',
  'job shell-figures-backfill-tick',
  'job team-repo-recompute-tick',
  'job team-session-rules-tick',
  'job tool-usage-rebuild-tick',
  'job upload-queue-tick',
  'job workflows-backfill-tick',
];

module.exports = { EXPECTED_UNITS, JOBS, UPLOAD };
