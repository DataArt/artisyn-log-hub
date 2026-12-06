---
type: "Research"
title: "PoC: secret scan of Claude Code transcripts with secretlint"
description: "Can a JS library (secretlint) scan Claude Code transcripts fast enough, classify each finding by where it sits (prompt, into a tool, tool output, file read), and what does it miss."
tags: [poc, secrets, transcripts, secretlint]
generated: { by: "claude:opus-5.5", at: "2026-12-06T21:30:00+04:00" }
---

# PoC: secret scan of Claude Code transcripts

Task: [`2026-12-06-transcript-secret-audit`](../../tasks/todo/2026-12-06-transcript-secret-audit/requirements.md)
(idea "Transcript secret/credential audit" in
[`gap-closing-plan.md`](../../product-kb/competitive-research/gap-closing-plan.md)).

## Questions

1. Is a pure-JS library (secretlint, MIT) fast enough to scan transcripts on the server?
2. Can every finding be attributed to its **source** in the transcript — user prompt, a value the model
   sent **into** a tool (Bash / MCP / file write), a tool's output, a file read — and can the same
   secret be followed across sources?
3. What does the recommended rule preset miss?
4. Is a no-dependency regex set cheap enough for the hook to check a prompt before it is sent?

## How to run (from this folder)

```sh
npm ci
node make-fixture.cjs                                   # synthetic transcript with random fake keys -> out/fixture/
node scan.cjs --root out/fixture --out out/fixture-report.json
node scan.cjs                                           # all of ~/.claude/projects (or $CLAUDE_CONFIG_DIR/projects)
node summarize.cjs out/report.json --examples           # source x rule tables, per-secret travel, cross-check
node generic-breakdown.cjs                              # entropy breakdown of generic "token=..." hits
node jira-probe.cjs                                     # "jira" next to a token assignment
```

`out/` is ignored: reports hold masks (`ghp_…5A (len 40)`) and per-run HMAC fingerprints, never values.
Tool details (file path, first 120 chars of a command) are kept in the report with the found value
replaced by `[SECRET]`.

How `scan.cjs` works: each JSONL line is parsed; every string field is labelled with a source
(`prompt`, `injected-meta`, `model-text`, `into:<family>` for a `tool_use` input, `out-of:<family>`
for a `tool_result` resolved through `tool_use_id`, `other:<type>`); families are `shell`, `mcp`,
`file-read`, `file-write`, `web`, `subagent`. The local-only `toolUseResult` duplicate is skipped.
All fields of one transcript are concatenated with an offset map and linted in **one** `lintSource`
call, so a finding maps back to its field.

## Result

Corpus: one developer's `~/.claude/projects` — 3 159 transcripts, 3 138 MB, 425 k lines, 7 852 prompts.

1. **Speed — yes.** Whole corpus in 30–43 s end to end (JSON parse included); the secretlint part is
   ~13 s, **≈ 245 MB/s**. One lint call per transcript with an offset map is the right shape.
2. **Attribution — yes.** On the fixture every finding got the right source (`prompt`,
   `out-of:file-read Read application.properties`, `into:mcp mcp__jira__create_issue`), and the same
   GitHub token read from a file and then sent into an MCP call got one fingerprint, so "read from
   file → sent to MCP" is visible. On the real corpus: 58 findings / 18 distinct values; sources:
   `out-of:shell` 17, `other:attachment` 16, `into:file-write` 8, `into:shell` 4, `out-of:file-read` 2,
   `model-text` 2, … — **no provider key in any user prompt**. Rules that fired: `basicauth`,
   `database-connection-string` (local dev `postgres://…` strings), `aws` (account ids and two key ids,
   one a fake value typed during this very PoC session), `github` (fake, same session). The current
   session showing up proves the scan sees live transcripts.
3. **Gaps of `rule-preset-recommend` (v13.1.0, ~28 rules):**
   - the AWS rule ignores a bare Access Key ID unless `enableIDScanRule: true` (default `false`);
   - no JWT, no Google API key (`AIza…`, 1 distinct value missed), no Jira / Confluence Data Center
     PAT, Azure DevOps PAT, YouTrack `perm:` token, Log Hub API key — need custom rules. A Jira DC PAT
     can be matched precisely: base64 of `<numeric id>:<random>`, validated by decoding;
   - `privatekey` needs the whole PEM body; 14 cross-check hits were bare `BEGIN … PRIVATE KEY` headers
     (mentions in code / docs), correctly not reported;
   - a generic `token=` / `password=` regex finds 284 distinct values secretlint does not report; only
     15 look credential-like (entropy ≥ 4, length ≥ 20, mixed case + digits), and the 43-char
     `token=` ones are all from one project and travel through Playwright MCP — the app's own test
     invite / reset-link tokens. Generic rules must stay a separate, noisy tier.
   - PAT-specific patterns (GitHub fine-grained, GitLab, Azure DevOps, Atlassian, YouTrack, npm,
     Jira DC) found nothing in this corpus; "jira" near a token assignment: 9 hits, all placeholders.
   Other transcript stores on the same machine were scanned too: the Claude sandbox home
   (`docker-dev/claude-home/projects`, 7 transcripts) and AgentBook laptop home volumes (2
   transcripts, scanned in a throw-away `node` container with the volume mounted read-only) — no
   findings. The local corpus only
   spans the last 30 days (Claude Code's default `cleanupPeriodDays`), so an older leak can only be
   found in a Log Hub server copy.
   A server copy was checked too: one session pulled read-only from a Log Hub instance
   (`BEGIN READ ONLY`, `claude` + `claude-subagent` bodies of the session tree), in which an Atlassian
   API token kept in a `pat.key` file was used by a generated script. The scan found nothing, and
   that is right: the transcript holds only the 5–6 char prefix `ATATT3` (`head -c 6`, `wc -c`), the
   script reads the file at run time. Two lessons: (a) "a secret file was handled" is not a finding;
   (b) the session's own git-status context showed the key file **staged** (`AM pat.key`, not
   ignored) — a cheap, separate detector ("key-named file staged / tracked in git", as gitleaks'
   `key-file` path rule) would have flagged the real risk, which no content rule sees.
   Known content gap: a password written in prose or a Markdown table ("Login … password `…`") has no
   `key=value` shape and passes both secretlint and the generic regex.
4. **Hook prompt check — yes.** Seven precise regexes over every prompt: average 19 µs, max 4 ms.

## Consequences for the feature

- Server-side scan with secretlint + a small set of custom rules (list above) is viable; no binary.
- Severity by source works as designed: `prompt` and `into:shell` / `into:mcp` (secret sent **into** a
  tool) are separate, visible categories; `out-of:file-read` alone is informational.
- Repo-level "secret files" setting (defaulting from Claude Code `permissions.deny` `Read(...)` rules)
  can use the `out-of:file-read` detail (path) the scan already extracts.
- A test/fixture value suppression ("this is mine / OK") is needed from day one: most real-corpus
  findings are local dev connection strings and the app's own test tokens.
- Claude Code deletes local transcripts after `cleanupPeriodDays`; the server copy in Log Hub is the
  longer record, so the server, not a local CLI, is the place to answer "did a secret ever leak".
