---
type: "Reference"
title: "Competitive watch — sources"
description: "The competitor sources the morning-check skill watches (GitHub releases, blogs, docs, changelogs, search queries) with the date each was last checked."
tags:
  - competitive-research
generated: { by: "agent:morning-check", at: "2027-01-01T16:13:12+04:00" }
---

# Sources

`Last checked` is the date (YYYY-MM-DD) the source was last read by the morning check; `—` means
never. Everything published before **2026-11-01** is covered by the parity study
(`docs/product-kb/competitive-research/`), so the first check of a source only looks at items after that date.

Kinds: `gh-releases` — read `https://api.github.com/repos/<owner>/<repo>/releases` (or the
releases page); `blog` / `docs` / `changelog` — read the page and look for posts or entries newer
than the last check; `search` — a web search query, newest results first.

## Tool sources

| Id | Tool | Kind | URL | Last checked |
|---|---|---|---|---|
| anthropic-analytics | Anthropic built-in analytics | docs | https://code.claude.com/docs/en/analytics | 2027-01-01 |
| anthropic-costs | Anthropic built-in analytics | docs | https://code.claude.com/docs/en/costs | 2027-01-01 |
| ccusage | ccusage | gh-releases | https://github.com/ccusage/ccusage | 2027-01-01 |
| cc-usage-monitor | Claude Code Usage Monitor | gh-releases | https://github.com/Maciek-roboblog/Claude-Code-Usage-Monitor | 2027-01-01 |
| ccboard | ccboard | gh-releases | https://github.com/FlorianBruniaux/ccboard | 2027-01-01 |
| claude-hindsight | Claude Hindsight | gh-releases | https://github.com/codestz/claude-hindsight | 2027-01-01 |
| agents-observe | agents-observe | gh-releases | https://github.com/simple10/agents-observe | 2027-01-01 |
| disler-mao | Multi-Agent Observability (disler) | gh-releases | https://github.com/disler/claude-code-hooks-multi-agent-observability | 2027-01-01 |
| claude-code-otel | claude-code-otel | gh-releases | https://github.com/ColeMurray/claude-code-otel | 2027-01-01 |
| grafana-cloud | Grafana Cloud integration | docs | https://grafana.com/docs/grafana-cloud/monitor-infrastructure/integrations/integration-reference/integration-claude-code/ | 2027-01-01 |
| langfuse-plugin | Langfuse + Claude Code plugin | gh-releases | https://github.com/langfuse/Claude-Observability-Plugin | 2027-01-01 |
| langfuse-changelog | Langfuse | changelog | https://langfuse.com/changelog | 2027-01-01 |
| datadog-blog | Datadog Agent Console | blog | https://www.datadoghq.com/blog/claude-code-monitoring/ | 2027-01-01 |
| datadog-docs | Datadog Agent Console | docs | https://docs.datadoghq.com/ai_agents_console | 2027-01-01 |
| dynatrace-blog | Dynatrace Claude Code monitoring | blog | https://www.dynatrace.com/news/blog/dynatrace-expands-ai-coding-agent-monitoring/ | 2027-01-01 |
| coralogix-docs | Coralogix Code Agents | docs | https://coralogix.com/docs/user-guides/ai/code-agents/ | 2027-01-01 |
| jellyfish-blog | Jellyfish AI Impact | blog | https://jellyfish.co/blog/ai-impact-claude-code/ | 2027-01-01 |
| grafana-agento11y | Grafana Cloud AI Observability (agento11y) | docs | https://grafana.com/docs/grafana-cloud/machine-learning/ai-observability/guides/instrument-coding-agents/ | 2027-01-01 |
| newrelic-ai-coding | New Relic AI Coding Observability | blog | https://newrelic.com/press-release/20260608 | 2027-01-01 |
| cc-agent-monitor | Claude Code Agent Monitor (hoangsonww) | gh-releases | https://github.com/hoangsonww/Claude-Code-Agent-Monitor | 2027-01-01 |
| phuryn-claude-usage | claude-usage (phuryn) | gh-releases | https://github.com/phuryn/claude-usage | 2027-01-01 |
| cc-lens | cc-lens | gh-releases | https://github.com/Arindam200/cc-lens | 2027-01-01 |
| anthropic-gateway | Anthropic Claude apps gateway | docs | https://code.claude.com/docs/en/claude-apps-gateway | 2027-01-01 |
| honeyhive-coding | HoneyHive for Coding Agents | blog | https://www.honeyhive.ai/post/honeyhive-for-coding-agents | 2027-01-01 |
| openlit-coding | OpenLIT coding agents | docs | https://docs.openlit.io/latest/openlit/coding-agents/overview | 2027-01-01 |
| revenium-cc | Revenium AI Coding Dashboard | docs | https://docs.revenium.io/claude-code-dashboard | 2027-01-01 |
| superbased-observer | SuperBased Observer | gh-releases | https://github.com/superbasedapp/observer | 2027-01-01 |
| braintrust-coding | Braintrust Coding Agent Insights | blog | https://www.braintrust.dev/articles/best-coding-agent-observability-tools | 2027-01-01 |
| speakeasy-control-plane | Speakeasy AI Control Plane | blog | https://www.speakeasy.com/blog/track-claude-code-usage | 2027-01-01 |
| agentsview | AgentsView | docs | https://www.agentsview.io/ | 2027-01-01 |
| agentsview-releases | AgentsView | gh-releases | https://github.com/kenn-io/agentsview | 2027-01-01 |
| dash0-coding | Dash0 AI Coding Insights | blog | https://www.dash0.com/blog/introducing-agentic-engineering-intelligence-stop-guessing-what-your-coding-agents-deliver | 2027-01-01 |
| newrelic-preflight | New Relic Preflight (AI Coding Observability renamed) | blog | https://newrelic.com/blog/news/introducing-ai-coding-observability | 2027-01-01 |
| opik-coding | Opik (Comet) coding agents Cost Intelligence | docs | https://www.comet.com/docs/opik/integrations/coding-agents | 2027-01-01 |
| faros-blog | Faros AI (Faros Desktop, Token Engineering Platform) | blog | https://www.faros.ai/blog | 2027-01-01 |
| aws-cloudwatch-cai | Amazon CloudWatch Coding Agent Insights | docs | https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/coding-agents-insights.html | 2027-01-01 |
| ai-observer | AI Observer (tobilg) | gh-releases | https://github.com/tobilg/ai-observer | 2027-01-01 |
| cloudbyte | CloudByte AI | docs | https://www.cloudbyte.ai/integrations/claude-code | 2027-01-01 |
| anthropic-monitoring | Anthropic Claude Code OTEL telemetry (events / metrics reference) | docs | https://code.claude.com/docs/en/monitoring-usage | 2027-01-01 |
| tokendoctor | tokendoctor (localixai) | docs | https://github.com/localixai/tokendoctor (now redirects to `localixai/plugins`, releases tagged `tokendoctor-vX.Y.Z` since v0.7.0, 2026-11-26; docs at https://tokendoctor.localix.ai/docs) | 2027-01-01 |
| retrysight | RetrySight (self-hosted, tiered repos; the Analytics tier is `arkaprava/retrysight-tier-2-analytics`) | gh-releases | https://github.com/arkaprava/retrysight-tier-1-core | 2027-01-01 |
| tokentab | TokenTab (getsupertab, Claude Code plugin in the `getsupertab/claude-marketplace` repo) | docs | https://github.com/getsupertab/claude-marketplace/blob/main/plugins/tokentab/README.md | 2027-01-01 |
| costgauge | CostGauge (Seramys, self-hosted cost governance for 43 coding tools) | gh-releases | https://github.com/Seramys/costgauge | 2026-12-07 |
| grafana-agento11y-oss | agento11y (Grafana Labs, open-source local CLI + app, Apache 2.0; blog 2026-12-02: https://grafana.com/blog/agento11y-open-source-safety-and-observability-for-local-coding-agents-by-grafana-labs/) | gh-releases | https://github.com/grafana/agento11y (monorepo; the CLI is tagged `plugins/agento11y/vX.Y.Z`) | 2027-01-01 |
| coding-sh | coding.sh (jackulau, local-first observability + evals, MIT, npm `coding.sh`; docs https://coding.sh/docs, changelog https://coding.sh/changelog) | gh-releases | https://github.com/jackulau/coding.sh | 2027-01-01 |
| tokenkitty | Tokenkitty (open-source self-hosted team dashboard of AI coding agent spend, Go, Apache 2.0, alpha; Homebrew tap `tokenkitty/homebrew-tap`) | gh-releases | https://github.com/tokenkitty/tokenkitty | 2027-01-01 |
| span-auspex | Span Auspex (developer intelligence platform; on-device trace agent for Claude Code, Cursor, Codex, Copilot, OpenCode; spend by team / repo / model / work type, sessions linked to PRs) | blog | https://www.span.app/blog (first post: https://www.span.app/blog/building-auspex) | 2027-01-01 |
| quesma | Quesma (Quesma Shipper: Claude Code / Codex session transcripts via local files + OTEL, planned FOCUS billing join) | blog | https://quesma.com/blog/ (first post: https://quesma.com/blog/collect-session-transcripts-opentelemetry/) | 2027-01-01 |
| procgent-cost-estimator | Procgent AI Cost Estimator (commercial company dashboard; Claude Code plugin links each turn to its ticket, pseudonymised developer, managed-settings rollout; no public site found yet) | docs | https://github.com/Procgent/cost-estimator-plugin (no releases yet; read the README and commits) | 2027-01-01 |
| agent-telemetry | agent-telemetry (niradler, OTLP gateway with on-machine privacy filter for Claude Code / Codex CLI / OpenCode; local SQLite / DuckDB or company OTel Collector + ClickHouse + Grafana; Go, MIT) | gh-releases | https://github.com/niradler/agent-telemetry | 2027-01-01 |
| cardo-flash | cardo-flash (amanachenko, self-hosted measurement of an organisation's own Claude Code skills, commands and MCP servers; Go, SQLite, Apache 2.0) | gh-releases | https://github.com/amanachenko/cardo-flash (read the README and commits too) | 2027-01-01 |
| prtab | prtab (gmaique, self-hosted Claude Code cost per pull request from OTEL + GitHub; Go, SQLite, MIT) | gh-releases | https://github.com/gmaique/prtab (read the README and commits too) | 2027-01-01 |
| luxtokens | luxtokens (Luxardo Labs, self-hosted Claude Code usage and spend across machines from OTEL; TimescaleDB, AGPL-3.0, single account) | gh-releases | https://github.com/luxardolabs/luxtokens (read the README and commits too) | 2027-01-01 |
| quantext | Quantext (maxsoldev, local per-call context viewer for Claude Code sessions; TypeScript, Apache 2.0) | gh-releases | https://github.com/maxsoldev/quantext (read the README and commits too) | 2027-01-01 |
| marple | marple (yoavaa, Claude Code plugin: agent-hours and tokens per PR, recurring delays across sessions; TypeScript, MIT) | gh-releases | https://github.com/yoavaa/marple (no releases yet; read the README and commits) | 2027-01-01 |
| traceagent | TraceAgent (ramanakoushik, self-hosted team observability of Claude Code / Gemini CLI / OpenCode sessions from hooks + OTLP, redaction on the machine, alerts on risky actions, replay; Go, Next.js, PostgreSQL) | gh-releases | https://github.com/ramanakoushik/TraceAgent (no releases yet; read the README and commits) | 2027-01-01 |
| agentlens | AgentLens (the-peretz, self-hosted team dashboard of Claude Code / Claude Desktop from native OTEL: cost per pull request, seats, MCP health, scheduled reports, SCIM; measurements only, no transcripts; Python, PostgreSQL, Apache 2.0) | gh-releases | https://github.com/the-peretz/AgentLens | 2027-01-01 |
| scry | scry (Amorphic Labs, self-hosted single-machine observability of full Claude Code / Codex / Antigravity / Grok Build sessions, monitors, SQL + MCP; Rust, ClickHouse, Apache 2.0, public alpha) | gh-releases | https://github.com/Amorphic-Labs/scry | 2027-01-01 |
| ixway | Ixway (Ixway Labs, self-hosted AI gateway for coding agents, apps and teams: session replay, waste pricing; Elixir, AGPL-3.0; docs https://docs.ixway.ai) | gh-releases | https://github.com/Ixway-Labs/ixway | 2027-01-01 |
| mcpd | mcpd (loruorg, self-hosted or hosted OTEL tracing server with a Claude Code / Codex plugin that records each turn with its content; SSO, SCIM, evals, alerts; Rust, Apache 2.0) | gh-releases | https://github.com/loruorg/mcpd (plugin: https://github.com/loruorg/mcpd-coding-agents, read its README and commits too) | 2027-01-01 |
| tokentracker-dotnet | TokenTracker (Dev-Ansibytecode, self-hosted Claude Code usage dashboard for teams on .NET and SQL Server, from OTEL metrics and a CLI hook; counts only, MIT) | gh-releases | https://github.com/Dev-Ansibytecode/TokenTracker (read the README and commits too) | 2027-01-01 |

Note (2027-01-01): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: JSON returns 403 and two `site:reddit.com/r/ClaudeAI` WebSearches returned no reddit.com page (one old redlib mirror), so it stays at 2026-12-02. GitHub releases and commits read via `gh api`; docs / blog pages and blog indexes read via a Node fetch script and scanned for 2026-12-30..2027-01-01 dates (undated pages can hide a change; Span posts carry no reliable date; the Revenium docs space was re-synced on 2026-12-31, page not compared). `https://grafana.com/blog/` returns 403; the Grafana docs pages were read. Coralogix lists its pages in https://coralogix.com/docs/llms.txt and serves each one as `.md` with `last_updated`: read the `code-agents/evals/` pages too. Blog index links not in the seen log were opened to read their publish date. `q-new-github` was run as 25 GitHub repository searches (`created:>=2026-12-30`, top 100 by stars per query, so seven queries with more than 100 hits were cut) plus the WebSearch query; about 55 READMEs were read (first part only), the rest filtered by description. HN also read with broad queries. Some new repositories offer "free" Claude builds or "full version" installers of known tools: do not open.

Note (2026-12-30): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: two `site:reddit.com/r/ClaudeAI` WebSearches returned no reddit.com page (only old redlib mirrors), so it stays at 2026-12-02. GitHub releases and commits read via `gh api`; docs / blog pages and blog indexes read via a Node fetch script and scanned for 2026-12-27..30 dates (undated pages can hide a change; the Revenium page was modified on 2026-12-28, not compared with the earlier text). Blog index links not in the seen log were opened to read their publish date. `q-new-github` was run as 24 GitHub repository searches (`created:>=2026-12-27`, top 100 by stars per query, so seven queries with more than 100 hits were cut) plus the WebSearch query; about 40 READMEs were read (first part only), the rest filtered by description. HN also read with broad queries.

Note (2026-12-27): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: two `site:reddit.com/r/ClaudeAI` WebSearches returned no reddit.com page, so it stays at 2026-12-02. The OpenLIT coding-agents page now redirects to the general agents page: the Claude Code hook and CLI were removed from the repository on 2026-12-26 (openlit PR 2367), so watch https://docs.openlit.io/latest/openlit/observability/agents/overview and the repository instead. GitHub releases and commits read via `gh api`; docs / blog pages and blog indexes read via a Node fetch script and scanned for 2026-12-26..27 dates (undated pages can hide a change; Span posts carry no readable date). Blog index links not in the seen log were opened to read their publish date. `q-new-github` was run as 22 GitHub repository searches (`created:>=2026-12-26`, top 100 by stars per query, so the "codex usage" query was cut) plus the WebSearch query; about 35 READMEs were read (first part only), the rest judged by description. HN also read with broad queries. The sslip.io "free trading signals" spam link appears again in new repositories: do not open.

Note (2026-12-26): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: JSON returns 403 and two `site:reddit.com/r/ClaudeAI` WebSearches returned no reddit.com page, so it stays at 2026-12-02. GitHub releases and commits read via `gh api`; docs / blog pages and blog indexes read via a Node fetch script and scanned for 2026-12-24..26 dates (undated pages can hide a change; the Revenium docs space was re-synced on 2026-12-25, page not compared). Blog index links not in the seen log were also opened to read their publish date, which found CloudByte posts missed by earlier checks. `q-new-github` was run as GitHub repository searches (`created:>=2026-12-24`, top 100 by stars per query, so five broad queries were cut) plus the WebSearch query; HN also read with broad queries. The sslip.io "free trading signals" spam link appears again in new repositories: do not open.

Note (2026-12-25): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: JSON returns 403 and two `site:reddit.com/r/ClaudeAI` WebSearches returned no reddit.com page, so it stays at 2026-12-02. GitHub releases and commits read via `gh api`; docs / blog pages and blog indexes read via a Node fetch script and scanned for 2026-12-23..25 dates (pages without dates, such as CloudByte, HoneyHive and the Grafana and AWS docs, can hide an undated change). The Revenium docs space was re-synced on 2026-12-25; the dashboard page was not compared with the earlier text. Every Span blog page is stamped "Dec 18, 2026" (site publish date), so that date does not show when a post appeared. `q-new-github` was run as GitHub repository searches (`created:>=2026-12-24`) plus the WebSearch query; HN also read with broad queries. Some new GitHub repositories carry a "free trading signals" link to an sslip.io address in the description or README: spam, do not open.

Note (2026-12-24): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: three `site:reddit.com/r/ClaudeAI` WebSearches returned no reddit.com page, so it stays at 2026-12-02. GitHub releases and commits read via `gh api`; docs / blog pages and blog indexes read via a Node fetch script and scanned for 2026-12-22..24 dates (pages without dates, such as CloudByte and the Grafana and AWS docs, can hide an undated change). The Revenium docs space was re-synced on 2026-12-24, but the dashboard page is still dated 2026-12-18. `q-new-github` was run as GitHub repository searches (`created:>=2026-12-22`) plus the WebSearch query; HN also read with broad queries.

Note (2026-12-23): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: JSON returns 403 and two `site:reddit.com/r/ClaudeAI` WebSearches returned no reddit.com page, so it stays at 2026-12-02. GitHub releases read via `gh api`; docs / blog pages read via curl and scanned for 2026-12-21..23 dates (pages without dates, such as CloudByte and the Grafana and AWS docs, can hide an undated change). The Revenium docs space was re-synced on 2026-12-22, but the dashboard page itself is still dated 2026-12-18. `q-new-github` was run as GitHub repository searches (`created:>=2026-12-21`) plus the WebSearch query; HN also read with broad queries. The HoneyHive index is now `/blog` (Webflow, no dates in the list; open a post to see its date).

Note (2026-12-21): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: the `site:reddit.com/r/ClaudeAI` WebSearches returned only Product Hunt, dev.to, Indie Hackers, news and forum pages, so it stays at 2026-12-02. GitHub releases read via `gh api`; docs / blog pages read via curl (Claude Code pages as `.md`, Datadog via `/blog/index.xml`) and scanned for 2026-12-17..21 dates; Anthropic docs show no version marker above 2.1.349. `q-new-github` was run as GitHub repository searches (`created:>=2026-12-17`) plus the WebSearch query; HN also read with broad `claude`, `token usage`, `coding agent`, `Claude Code token`, `agent spend`, `Claude tokens`, `Claude limits`, `Claude Code` queries.

Note (2026-12-17): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: the `site:reddit.com/r/ClaudeAI` WebSearches returned only Product Hunt, dev.to, PyPI and aggregator pages and WebFetch refuses reddit.com, so it stays at 2026-12-02 (one r/ClaudeAI post was seen through HN). `grafana.com/blog/index.xml` returns 403; agento11y read via its GitHub releases. GitHub releases read via `gh api`; docs / blog pages read via fetch and scanned for 2026-12-16..17 dates. `q-new-github` was run as GitHub repository searches (`created:>=2026-12-16`) plus the WebSearch query; HN also read with broad `claude`, `token usage`, `coding agent`, `Claude Code token`, `agent spend`, `Claude tokens` queries.

Note (2026-12-16): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: JSON and `/new/.rss` return 403 and the `site:reddit.com/r/ClaudeAI` WebSearches returned only Product Hunt, dev.to, PyPI and aggregator pages, so it stays at 2026-12-02. GitHub releases read via `gh api`; docs / blog pages read via curl (Claude Code pages as `.md`, Datadog via `/blog/index.xml`) and scanned for 2026-12-14..16 dates. `q-new-github` was run as GitHub repository searches (`created:>=2026-12-14`) plus the WebSearch query; HN also read with broad `claude`, `token usage`, `coding agent`, `Claude Code token`, `agent spend` queries.

Note (2026-12-14): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: three `site:reddit.com/r/ClaudeAI` WebSearches returned only blogs, Product Hunt, Google / Cursor forums and items already seen, so it stays at 2026-12-02. GitHub releases read via `gh api`; docs / blog pages read via curl (Claude Code pages as `.md`) and scanned for 2026-12-11..14 dates, indexes with hits re-read via WebFetch. `q-new-github` was run as GitHub repository searches (`created:>=2026-12-11`) plus the WebSearch query; HN also read with broad `claude`, `token usage`, `coding agent` queries.

Note (2026-12-11): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: the `site:reddit.com/r/ClaudeAI` WebSearches returned only mirrors, extensions, aggregators and old threads, so it stays at 2026-12-02. GitHub releases were read via `gh api` (two repos needed a smaller page size). Changelog-only docs were checked for `2.1.342`+ markers in their `.md` versions; no change. Blog indexes with fixed-post sources (New Relic, HoneyHive, Jellyfish, Dynatrace, Braintrust, Dash0, Faros) were read as indexes. `q-new-github` was run as GitHub repository searches (`created:>=2026-12-10`) plus the WebSearch query; HN was also read with a broad `claude` query.

Note (2026-12-10): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: the `site:reddit.com/r/ClaudeAI` WebSearches returned only mirrors, aggregators, browser extensions and items already seen, so it stays at 2026-12-02. HN was also read with a broader `claude` query filtered for cost / usage words. `q-new-github` was run as a GitHub repository search (`created:>=2026-12-09`) plus the WebSearch query. Script-rendered blog indexes (Datadog, New Relic, HoneyHive, Jellyfish, AgentsView, CloudByte) were read via curl and showed no post dated 2026-12-09 or later.

Note (2026-12-09): `costgauge` still 404 (stays 2026-12-07). Reddit still unread: the four `site:reddit.com/r/ClaudeAI` WebSearches returned only mirrors, extensions, aggregators and items already seen, so it stays at 2026-12-02. `anthropic-monitoring` was read in full as markdown (`curl https://code.claude.com/docs/en/monitoring-usage.md`) and grepped for version markers. The Datadog /blog/ index again rendered no "Latest Articles" list; the featured list and the fixed post were read. `q-new-github` was run as GitHub repository searches (`created:>=2026-12-08`) plus the WebSearch query.

Note (2026-12-08): `costgauge` failed: `Seramys/costgauge` now returns 404 (repo deleted or made private; not found by GitHub search), so its `Last checked` stays at 2026-12-07. Reddit still unread: every `site:reddit.com/r/ClaudeAI` WebSearch returned only mirrors, extensions and secondary write-ups, so it stays at 2026-12-02. `anthropic-monitoring` was read only up to ~100k of 188k characters. The Speakeasy /blog/ index still 404s; the fixed post was read.

Note (2026-12-07): Reddit still unread (JSON 403; `site:` WebSearch returned only mirrors, extensions and old threads), so `Last checked` stays at 2026-12-02. A Playwright (headless Chromium) retry also failed: `search.json` 403, `/r/ClaudeAI/search/` and `/r/ClaudeAI/new/` land on a JS challenge that ends in "You've been blocked by network security" (403), `old.reddit.com` redirects to login (403), `/new/.rss` 404 — anonymous automated access is blocked, a logged-in browser session would be needed. `datadog-blog` left at 2026-12-05: the fixed post was not re-read and the /blog/ index rendered without its "Latest Articles" list (only one new Datadog post found via the featured list). The Speakeasy /blog/ index returns 404; the fixed post was read.

Note (2026-12-05): Reddit still unread: JSON returns 403 and every `site:reddit.com/r/ClaudeAI` WebSearch returned only mirrors and write-ups already in the seen log, so `Last checked` stays at 2026-12-02. `tokendoctor.localix.ai/docs` now redirects to `plugins.localix.ai/docs` (releases read via the `localixai/plugins` API instead).

Note (2026-12-04): Reddit again unread: every `site:reddit.com/r/ClaudeAI` WebSearch returned only mirrors and secondary write-ups (all already in the seen log), so `Last checked` stays at 2026-12-02.

Note (2026-12-03): Reddit JSON / RSS / old.reddit return 403 and `site:reddit.com/r/ClaudeAI` WebSearch returned only mirrors, no reddit.com posts, so Reddit was effectively unread that day and its `Last checked` stays at 2026-12-02.

Note (2026-11-05): `https://langfuse.com/changelog` returns 404 to WebFetch but 200 to `curl`; read
it with `curl -s https://langfuse.com/changelog` and grep the `/changelog/<date>-<slug>` links.

## Search queries

Run each with WebSearch; keep results published after `Last checked` (or after 2026-11-01).

| Id | Query | Last checked |
|---|---|---|
| q-cost-monitoring | Claude Code cost monitoring dashboard | 2027-01-01 |
| q-cost-optimization | reduce Claude Code token cost blog | 2027-01-01 |
| q-otel-observability | Claude Code OpenTelemetry observability | 2027-01-01 |
| q-team-usage | Claude Code team usage analytics tool | 2027-01-01 |
| q-agent-observability | AI coding agent observability new tool | 2027-01-01 |
| q-new-github | github Claude Code usage tracker new | 2027-01-01 |

## Community sources

Noisy by nature. Everything on topic that is not a clear competitor feature goes to the `misc`
relevance ("may be interesting") instead of being dropped. If a site blocks the fetch, fall back
to WebSearch with `site:` (e.g. `site:reddit.com/r/ClaudeAI Claude Code cost`) and say so.

| Id | Where | Kind | How to read | Last checked |
|---|---|---|---|---|
| hn | Hacker News | community | `https://hn.algolia.com/api/v1/search_by_date?tags=story&query=<q>` for each of: `Claude Code cost`, `Claude Code usage`, `Claude Code observability`, `Claude Code telemetry`, `AI coding agent cost` | 2027-01-01 |
| reddit-claudeai | Reddit r/ClaudeAI | community | Reddit blocks anonymous fetches (HTTP 403, checked 2026-11-05), so use WebSearch `site:reddit.com/r/ClaudeAI <q>` for each of: `Claude Code cost`, `usage tracker`, `token usage`, `monitoring`, `dashboard`; try `https://www.reddit.com/r/ClaudeAI/search.json?restrict_sr=1&sort=new&t=week&q=<q>` first only if WebFetch is known to work there | 2026-12-02 |
