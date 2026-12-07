-- Repository visibility for the secret audit's key-file levels.
--
-- repo_visibility_probes    the cached answer of the background visibility probe, per repo_url.
-- repo_visibility_settings  a repository owner's manual "this repository is public / private".
--
-- New tables only: no existing table, column or row is changed and no data is transformed.
-- Lock profile: CREATE TABLE with an FK takes a brief SHARE ROW EXCLUSIVE lock on users; both
-- tables are empty. Compatibility: an older server build ignores these tables.
-- Re-runnable: IF NOT EXISTS; COMMENT ON is idempotent.
-- Rollback: DROP both tables (the probe re-fills its cache; manual settings are lost).

CREATE TABLE IF NOT EXISTS repo_visibility_probes (
  repo_url text PRIMARY KEY,
  visibility varchar(8) NOT NULL,
  reason varchar(16) NOT NULL,
  checked_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS repo_visibility_settings (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo_url text NOT NULL,
  is_public boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT repo_visibility_settings_pkey PRIMARY KEY (user_id, repo_url)
);

COMMENT ON TABLE repo_visibility_probes IS 'Cached answer of RepoVisibilityService: an anonymous HTTPS check whether a github.com / gitlab.com / bitbucket.org repository is public; re-checked at most once per 24 h.';
COMMENT ON COLUMN repo_visibility_probes.visibility IS 'public | private | unknown (unknown = the check failed or could not tell; reason says why).';
COMMENT ON COLUMN repo_visibility_probes.reason IS 'Why: public, private, not-found, rate-limited, server-error, redirect, unexpected, timeout, offline.';
COMMENT ON TABLE repo_visibility_settings IS 'A repository owner''s manual visibility for the secret audit (Settings › Secret files); wins over repo_visibility_probes. No row = not set.';
