-- 0107_repo_secret_patterns: a repository's own secret regex patterns (2026-12-08
-- secret-settings-layout). Keyed like repo_secret_files by (user_id, repo_url), the natural key of
-- a repositories row, so a repository merge keeps them. Only a regex is stored, never a secret.
--
-- New table only: no existing table, column or row is changed and no data is transformed.
-- Lock profile: CREATE TABLE with an FK takes a brief SHARE ROW EXCLUSIVE lock on users; the new
-- table is empty, so its index builds instantly. Migrations run at startup before the server takes
-- traffic.
-- Compatibility: an older server build ignores this table.
-- Re-runnable: every statement is guarded (IF NOT EXISTS; COMMENT ON is idempotent).
-- Rollback: DROP TABLE repo_secret_patterns (its findings are re-derived by the next scan).

CREATE TABLE IF NOT EXISTS repo_secret_patterns (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo_url text NOT NULL,
  name varchar(120) NOT NULL,
  regex text NOT NULL,
  severity varchar(12) NOT NULL,
  examples_match text[] NOT NULL,
  examples_no_match text[] NOT NULL DEFAULT '{}',
  disabled_reason varchar(40),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT repo_secret_patterns_repo_name_unique UNIQUE (user_id, repo_url, name),
  CONSTRAINT repo_secret_patterns_regex_length_check CHECK (char_length(regex) <= 1000)
);

COMMENT ON TABLE repo_secret_patterns IS 'A repository owner''s own secret regex patterns, scanned on top of the built-in rules and team patterns in that owner''s transcripts linked to the repository URL. Only the regex is stored, never a secret value.';
COMMENT ON COLUMN repo_secret_patterns.id IS 'Pattern id; findings carry it as rule id repo.<id>.';
COMMENT ON COLUMN repo_secret_patterns.user_id IS 'The repository owner (repositories.user_id) who manages the pattern.';
COMMENT ON COLUMN repo_secret_patterns.repo_url IS 'Repository URL (repositories.repo_url); with user_id the natural key of the repositories row.';
COMMENT ON COLUMN repo_secret_patterns.name IS 'Pattern name shown in the settings; unique per repository.';
COMMENT ON COLUMN repo_secret_patterns.regex IS 'JavaScript regular expression (flag g), at most 1000 characters, checked for nested quantifiers and backreferences on save.';
COMMENT ON COLUMN repo_secret_patterns.severity IS 'Severity of a finding of this pattern: critical, high, medium, low or info.';
COMMENT ON COLUMN repo_secret_patterns.examples_match IS 'Examples the regex must match (checked on save; at least one).';
COMMENT ON COLUMN repo_secret_patterns.examples_no_match IS 'Examples the regex must not match (checked on save).';
COMMENT ON COLUMN repo_secret_patterns.disabled_reason IS 'Why the scan skips the pattern (time-limit when it hit the per-transcript time limit); NULL = enabled. Saving the pattern clears it.';
COMMENT ON COLUMN repo_secret_patterns.updated_at IS 'Last change of the pattern.';
