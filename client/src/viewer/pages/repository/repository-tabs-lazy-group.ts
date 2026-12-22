/**
 * Barrel for the lazily loaded repository tabs: one `import()` specifier, so Rollup emits them as a
 * single chunk instead of one chunk per tab (Code splitting in
 * `docs/knowledgebase/client-routing-and-layout.md`). `RepoToolsTab` is also the session
 * Tools/MCP tab (`session-lazy-tabs.ts`), which loads it through this barrel too.
 *
 * `ReportsPanel` is deliberately not here: it carries the PDF and zip export libraries (~1.4 MB),
 * so it keeps its own `import()` and these light tabs never download them.
 */
export { RepositoryAnalytics } from './analytics/RepositoryAnalytics';
export { RepoToolsTab } from './tools/RepoToolsTab';
export { RepoOkfTab } from './okf/RepoOkfTab';
export { RepoOtelTab } from './otel/RepoOtelTab';
// The Live view modal shares this chunk: it carries Recharts and the OTEL tab code it reuses
// (2026-11-04 otel-live-view, DD-17).
export { LiveModal } from '../../live/LiveModal';
// The bare `#/embed/live` page the VS Code extension frames (2026-12-19 vscode-extension): the same
// Live workspace, so no own chunk (the 10 `import()` targets stay).
export { EmbedLivePage } from '../../live/EmbedLivePage';
// The bare `#/embed/sessions` page of the extension's Sessions view: the same chunk, no new target.
export { EmbedSessionsPage } from './EmbedSessionsPage';
// The Spend tab (2026-11-05 budgets-threshold-alerts, DD-16); also the team page's Spend tab.
export { SpendTab } from '../spend/SpendTab';
// The secret audit (2026-12-06 transcript-secret-audit): the repo Secrets tab, Settings › Secret
// files and the team Settings › Secret patterns section.
export { RepoSecretsTab } from './secrets/RepoSecretsTab';
export { SecretFilesSettings } from './secrets/SecretFilesSettings';
export { TeamSecretPatternsSection } from '../teams/secret-patterns/TeamSecretPatternsSection';
// Team › Secrets (2026-12-08 secret-settings-layout): the team aggregates, moved out of the repo
// Secrets tab.
export { TeamSecretAggregates } from './secrets/TeamSecretAggregates';
