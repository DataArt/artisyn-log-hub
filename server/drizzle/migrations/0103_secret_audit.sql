-- Secret leak audit in session transcripts: six new tables.
--
-- secret_scan_state            one row per claude / claude-subagent transcript (logs row): scan
--                              progress, config key and the claim lease of the background scan.
-- secret_findings              derived detections (masks and fingerprints only, never a value),
--                              rebuilt by the scan job; not exported.
-- secret_ok_marks              a user's "OK" marks (one occurrence, one secret, or one file).
-- repo_secret_files            a user's per-repository secret-file glob list (no row = default).
-- team_secret_patterns         team-owned custom regex patterns.
-- team_secret_pattern_versions one counter per team, bumped on every pattern change.
--
-- New tables only: no existing table, column or row is changed and no data is transformed. The
-- scan backfill (application code, after start) only inserts secret_scan_state rows.
-- Lock profile: CREATE TABLE with FKs takes a brief SHARE ROW EXCLUSIVE lock on the referenced
-- tables (logs, sessions, users, teams); all new tables are empty, so their indexes build
-- instantly. Migrations run at startup before the server takes traffic.
-- Compatibility: an older server build ignores these tables.
-- Re-runnable: every statement is guarded (IF NOT EXISTS; COMMENT ON is idempotent).
-- Rollback: DROP the six tables (findings and marks are lost; findings are re-derived by a scan).

CREATE TABLE IF NOT EXISTS secret_scan_state (
  log_id integer PRIMARY KEY REFERENCES logs(id) ON DELETE CASCADE,
  session_id integer NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  pending boolean NOT NULL DEFAULT true,
  config_key varchar(64),
  scanned_body_rev bigint,
  rule_set_version integer,
  fp_key_id varchar(16),
  lines_scanned integer NOT NULL DEFAULT 0,
  open_tool_uses jsonb NOT NULL DEFAULT '{}'::jsonb,
  has_git_status boolean NOT NULL DEFAULT false,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  scanned_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_secret_scan_state_pending_lease
  ON secret_scan_state (lease_until) WHERE pending;
CREATE INDEX IF NOT EXISTS idx_secret_scan_state_session_id
  ON secret_scan_state (session_id);

CREATE TABLE IF NOT EXISTS team_secret_patterns (
  id serial PRIMARY KEY,
  team_id integer NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name varchar(120) NOT NULL,
  regex text NOT NULL,
  severity varchar(12) NOT NULL,
  examples_match text[] NOT NULL,
  examples_no_match text[] NOT NULL DEFAULT '{}',
  disabled_reason varchar(40),
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT team_secret_patterns_team_name_unique UNIQUE (team_id, name),
  CONSTRAINT team_secret_patterns_regex_length_check CHECK (char_length(regex) <= 1000)
);

CREATE TABLE IF NOT EXISTS team_secret_pattern_versions (
  team_id integer PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS secret_findings (
  id bigserial PRIMARY KEY,
  log_id integer NOT NULL REFERENCES logs(id) ON DELETE CASCADE,
  session_id integer NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  user_id integer NOT NULL,
  occurrence_key varchar(64) NOT NULL,
  rule_id varchar(120) NOT NULL,
  category varchar(24) NOT NULL,
  severity varchar(12) NOT NULL,
  source varchar(40) NOT NULL,
  tool_name text,
  mcp_server text,
  tool_use_id varchar(120),
  message_id varchar(120),
  sub_agent_id varchar(120),
  line integer NOT NULL,
  occurred_at timestamptz,
  location text,
  file_path text,
  mask varchar(120) NOT NULL,
  fingerprint char(64),
  team_pattern_id integer REFERENCES team_secret_patterns(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT secret_findings_log_occurrence_unique UNIQUE (log_id, occurrence_key)
);

CREATE INDEX IF NOT EXISTS idx_secret_findings_fingerprint
  ON secret_findings (fingerprint);
CREATE INDEX IF NOT EXISTS idx_secret_findings_session_id
  ON secret_findings (session_id);
CREATE INDEX IF NOT EXISTS idx_secret_findings_user_id
  ON secret_findings (user_id);
-- Serves the ON DELETE SET NULL of a deleted team pattern without a full scan.
CREATE INDEX IF NOT EXISTS idx_secret_findings_team_pattern_id
  ON secret_findings (team_pattern_id) WHERE team_pattern_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS secret_ok_marks (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope varchar(8) NOT NULL,
  occurrence_key varchar(64),
  fingerprint char(64),
  repo_url text,
  file_path text,
  sources text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT secret_ok_marks_scope_check CHECK (scope IN ('finding', 'secret', 'file')),
  CONSTRAINT secret_ok_marks_target_check CHECK (
    (scope = 'finding' AND occurrence_key IS NOT NULL AND fingerprint IS NULL
      AND repo_url IS NULL AND file_path IS NULL)
    OR (scope = 'secret' AND fingerprint IS NOT NULL AND occurrence_key IS NULL
      AND repo_url IS NULL AND file_path IS NULL)
    OR (scope = 'file' AND repo_url IS NOT NULL AND file_path IS NOT NULL
      AND occurrence_key IS NULL AND fingerprint IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_secret_ok_marks_user_id
  ON secret_ok_marks (user_id);

CREATE TABLE IF NOT EXISTS repo_secret_files (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo_url text NOT NULL,
  patterns text[] NOT NULL,
  updated_by integer REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT repo_secret_files_pkey PRIMARY KEY (user_id, repo_url)
);

-- secret_scan_state
COMMENT ON TABLE secret_scan_state IS 'Scan progress of one claude / claude-subagent transcript (logs row) for the secret audit; inserted as pending on ingest and by the backfill, claimed and updated by SecretScanService.';
COMMENT ON COLUMN secret_scan_state.log_id IS 'The scanned transcript (logs row); one state row per transcript.';
COMMENT ON COLUMN secret_scan_state.session_id IS 'Session of the transcript, for per-session reads and the soft-delete purge.';
COMMENT ON COLUMN secret_scan_state.pending IS 'True while the transcript waits for a scan (new lines, a changed config key or a forced re-scan).';
COMMENT ON COLUMN secret_scan_state.config_key IS 'Hash of everything the findings depend on (rule set version, fingerprint key id, team patterns, secret-file globs) at the last scan; NULL = never scanned. A different key forces a full re-scan.';
COMMENT ON COLUMN secret_scan_state.scanned_body_rev IS 'logs.body_rev at the last scan; a different value marks the row pending again.';
COMMENT ON COLUMN secret_scan_state.rule_set_version IS 'Built-in detection rule set version used by the last scan; NULL = never scanned.';
COMMENT ON COLUMN secret_scan_state.fp_key_id IS 'First 16 hex chars of SHA-256 over the fingerprint HMAC key used by the last scan; NULL = never scanned.';
COMMENT ON COLUMN secret_scan_state.lines_scanned IS 'Number of logs.body array elements already scanned; an append scan starts here, 0 forces a full scan.';
COMMENT ON COLUMN secret_scan_state.open_tool_uses IS 'Map tool_use_id -> tool call info of tool calls whose result was not seen yet, so an append scan can attribute a later tool_result.';
COMMENT ON COLUMN secret_scan_state.has_git_status IS 'True when the scanned transcript contained a git status (for the key-file "git status known for X of Y" line).';
COMMENT ON COLUMN secret_scan_state.lease_until IS 'Claim lease of a running scan; NULL or past = free to claim.';
COMMENT ON COLUMN secret_scan_state.attempts IS 'Failed scan attempts since the last success; drives the retry backoff, the row is never dropped.';
COMMENT ON COLUMN secret_scan_state.last_error IS 'Error class of the last failed scan only, never a message that could carry a value; NULL after a success.';
COMMENT ON COLUMN secret_scan_state.scanned_at IS 'When the last successful scan finished; NULL = never scanned.';

-- secret_findings
COMMENT ON TABLE secret_findings IS 'One detected secret occurrence in a transcript line, written by SecretScanService (derived data: rebuilt on a full re-scan, never exported). Holds a mask and a keyed fingerprint, never the value. The repository comes from log_repositories at read time.';
COMMENT ON COLUMN secret_findings.id IS 'Surrogate key.';
COMMENT ON COLUMN secret_findings.log_id IS 'Transcript (logs row) the finding was found in.';
COMMENT ON COLUMN secret_findings.session_id IS 'Session of the transcript.';
COMMENT ON COLUMN secret_findings.user_id IS 'Owner of the session (copied for per-user reads; no FK, the session cascade removes the row).';
COMMENT ON COLUMN secret_findings.occurrence_key IS 'Stable hash of log id + line + field index + rule + range start; holds no secret-derived part, so it survives a re-scan and a key change. Target of finding-scope OK marks.';
COMMENT ON COLUMN secret_findings.rule_id IS 'Detection rule id (secretlint preset rule, built-in rule or team:<pattern id>).';
COMMENT ON COLUMN secret_findings.category IS 'preset | precise | private-key | context | keyword | team | key-file | secret-file-read.';
COMMENT ON COLUMN secret_findings.severity IS 'critical | high | medium | low | info.';
COMMENT ON COLUMN secret_findings.source IS 'Where the value travelled, e.g. prompt, into:shell, into:mcp, out-of:file-read, out-of:other.';
COMMENT ON COLUMN secret_findings.tool_name IS 'Tool of the call the value went into or came out of; NULL for non-tool sources.';
COMMENT ON COLUMN secret_findings.mcp_server IS 'MCP server name taken from an mcp__<server>__<tool> tool name; NULL otherwise.';
COMMENT ON COLUMN secret_findings.tool_use_id IS 'tool_use id of the related tool call; NULL when none.';
COMMENT ON COLUMN secret_findings.message_id IS 'Transcript message id of the line (used by the Logs line markers); NULL when the line has none.';
COMMENT ON COLUMN secret_findings.sub_agent_id IS 'Sub-agent id when the line belongs to a sub-agent; NULL otherwise.';
COMMENT ON COLUMN secret_findings.line IS 'Index of the line in the stored logs.body array (what the Logs view addresses), not the original file line.';
COMMENT ON COLUMN secret_findings.occurred_at IS 'Timestamp of the transcript line; NULL when the line has none.';
COMMENT ON COLUMN secret_findings.location IS 'Short context of the occurrence (e.g. a command or field) with the value replaced by a placeholder; NULL when none.';
COMMENT ON COLUMN secret_findings.file_path IS 'Repo-relative file path for file-related findings (file read, key file); NULL otherwise.';
COMMENT ON COLUMN secret_findings.mask IS 'Masked value: at most 4 leading and 2 trailing chars plus the length, or rule and length only, or a private key header and body length.';
COMMENT ON COLUMN secret_findings.fingerprint IS 'HMAC-SHA256 hex of the value keyed by server_secrets secret_fp_key; links occurrences of one secret. NULL for key-file and secret-file-read findings. Never leaves the server (the API shows its first 16 chars).';
COMMENT ON COLUMN secret_findings.team_pattern_id IS 'Team pattern that matched for category team; NULL otherwise or when the pattern was deleted.';
COMMENT ON COLUMN secret_findings.created_at IS 'When the scan wrote the row.';

-- secret_ok_marks
COMMENT ON TABLE secret_ok_marks IS 'A user''s "OK" mark on secret audit findings of their own sessions; written by the secret audit API. Whether a finding is OK is computed at read time.';
COMMENT ON COLUMN secret_ok_marks.id IS 'Surrogate key.';
COMMENT ON COLUMN secret_ok_marks.user_id IS 'User who made the mark (owner of the sessions involved).';
COMMENT ON COLUMN secret_ok_marks.scope IS 'finding (one occurrence by occurrence_key) | secret (one fingerprint, for the listed sources) | file (one repo_url + file_path).';
COMMENT ON COLUMN secret_ok_marks.occurrence_key IS 'Target of a finding-scope mark; NULL for other scopes.';
COMMENT ON COLUMN secret_ok_marks.fingerprint IS 'Target of a secret-scope mark (secret_findings.fingerprint); NULL for other scopes.';
COMMENT ON COLUMN secret_ok_marks.repo_url IS 'Repository URL of a file-scope mark; set only together with file_path.';
COMMENT ON COLUMN secret_ok_marks.file_path IS 'Repo-relative path of a file-scope mark; NULL for other scopes.';
COMMENT ON COLUMN secret_ok_marks.sources IS 'Sources the secret had when a secret-scope mark was made; a finding from another source is open again. NULL for other scopes.';
COMMENT ON COLUMN secret_ok_marks.created_at IS 'When the mark was made.';

-- repo_secret_files
COMMENT ON TABLE repo_secret_files IS 'A user''s custom secret-file glob list for one repository, written by the secret-files settings API. No row = default (Read(...) deny rules from the newest harness snapshot of the owner''s sessions).';
COMMENT ON COLUMN repo_secret_files.user_id IS 'Owner of the repositories row.';
COMMENT ON COLUMN repo_secret_files.repo_url IS 'Repository URL, the natural key of a repositories row, so a repository merge keeps the setting.';
COMMENT ON COLUMN repo_secret_files.patterns IS 'Claude Code Read(...) glob patterns of secret files.';
COMMENT ON COLUMN repo_secret_files.updated_by IS 'User who last saved the list; NULL when that user was deleted.';
COMMENT ON COLUMN repo_secret_files.updated_at IS 'When the list was last saved.';

-- team_secret_patterns
COMMENT ON TABLE team_secret_patterns IS 'A custom secret regex pattern of a team, managed by the team owner through the team secret-patterns API and run by SecretScanService on members'' sessions in the team''s repositories.';
COMMENT ON COLUMN team_secret_patterns.id IS 'Surrogate key.';
COMMENT ON COLUMN team_secret_patterns.team_id IS 'Owning team.';
COMMENT ON COLUMN team_secret_patterns.name IS 'Display name, unique per team.';
COMMENT ON COLUMN team_secret_patterns.regex IS 'JavaScript regex source (at most 1000 chars), checked for nested quantifiers and backreferences on save.';
COMMENT ON COLUMN team_secret_patterns.severity IS 'critical | high | medium | low | info.';
COMMENT ON COLUMN team_secret_patterns.examples_match IS 'Made-up example values the pattern must match, as typed by the team owner and shown to members.';
COMMENT ON COLUMN team_secret_patterns.examples_no_match IS 'Made-up example values the pattern must not match.';
COMMENT ON COLUMN team_secret_patterns.disabled_reason IS 'Why the scan stopped running the pattern (time-limit); NULL = enabled. Cleared by an edit.';
COMMENT ON COLUMN team_secret_patterns.created_by IS 'User who created the pattern; NULL when that user was deleted.';
COMMENT ON COLUMN team_secret_patterns.updated_at IS 'When the pattern was last saved or disabled.';

-- team_secret_pattern_versions
COMMENT ON TABLE team_secret_pattern_versions IS 'Pattern-set version counter of one team, bumped on every pattern create / update / delete / disable (a deleted pattern leaves no row to count); part of the scan config key.';
COMMENT ON COLUMN team_secret_pattern_versions.team_id IS 'The team.';
COMMENT ON COLUMN team_secret_pattern_versions.version IS 'Monotonic counter of pattern changes; 0 = never changed.';
