-- 0119_team_session_rules: a team repository link may be limited to some sessions by their tags.
--
-- 1. team_repositories.session_policy: what happens to a session that no rule of the link matches.
-- 2. team_repository_session_rules: the ordered rules (tag expressions) of a link.
-- 3. team_repository_session_matches: which root sessions match a rule of a link.
-- 4. team_session_rules_queue: links whose sessions are being checked again after a rule change.
--
-- Existing links get 'allow' and have no rules, so a team sees the same sessions as before. No
-- backfill.
--
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. ADD COLUMN with a constant default
-- is a catalog-only change; the CHECK scans team_repositories, which is small. The new foreign keys
-- lock sessions and team_repositories for a moment only, because the new tables are empty.
-- Compatibility: an older server build ignores the new tables and the column, and so shows teams
-- the sessions that the rules hide.
-- Re-runnable: every statement is guarded; COMMENT ON is idempotent.

SET LOCAL lock_timeout = '5s';

ALTER TABLE team_repositories
  ADD COLUMN IF NOT EXISTS session_policy varchar(8) NOT NULL DEFAULT 'allow';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'team_repositories_session_policy_check') THEN
    ALTER TABLE team_repositories
      ADD CONSTRAINT team_repositories_session_policy_check CHECK (session_policy IN ('allow', 'deny'));
  END IF;
END $$;

COMMENT ON COLUMN team_repositories.session_policy IS 'allow = the team sees every session of the repository except those matching a rule; deny = it sees only those matching a rule.';

CREATE TABLE IF NOT EXISTS team_repository_session_rules (
  id                 serial PRIMARY KEY,
  team_repository_id integer NOT NULL REFERENCES team_repositories(id) ON DELETE CASCADE,
  position           integer NOT NULL,
  expression         text NOT NULL,
  CONSTRAINT team_repository_session_rules_link_position_unique UNIQUE (team_repository_id, position)
);

COMMENT ON TABLE team_repository_session_rules IS 'One tag rule of a team repository link; the whole list of a link is replaced when a team manager or an M2M caller saves it.';
COMMENT ON COLUMN team_repository_session_rules.position IS 'Order of the rule within its link; the first matching rule is the one recorded for a session.';
COMMENT ON COLUMN team_repository_session_rules.expression IS 'Tag expression, e.g. env=dev and not team=*; parsed by the @loghub/session-rules package.';

CREATE TABLE IF NOT EXISTS team_repository_session_matches (
  team_repository_id integer NOT NULL REFERENCES team_repositories(id) ON DELETE CASCADE,
  session_id         integer NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  rule_id            integer NOT NULL REFERENCES team_repository_session_rules(id) ON DELETE CASCADE,
  matched_tags       jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_repository_id, session_id)
);

CREATE INDEX IF NOT EXISTS idx_team_repository_session_matches_session
  ON team_repository_session_matches (session_id);
CREATE INDEX IF NOT EXISTS idx_team_repository_session_matches_rule
  ON team_repository_session_matches (rule_id);

COMMENT ON TABLE team_repository_session_matches IS 'One root session that matches a rule of a team repository link; written when a session gets a new tag or repository, and by the rules recalculation. Whether a match shows or hides the session depends on team_repositories.session_policy.';
COMMENT ON COLUMN team_repository_session_matches.session_id IS 'Always a root session; sub-agents follow their root.';
COMMENT ON COLUMN team_repository_session_matches.rule_id IS 'The first rule of the link that matches.';
COMMENT ON COLUMN team_repository_session_matches.matched_tags IS 'Array of {key, value}: the tags of the session that made the rule match; empty when it matches only because a tag is absent.';

CREATE TABLE IF NOT EXISTS team_session_rules_queue (
  team_repository_id integer PRIMARY KEY REFERENCES team_repositories(id) ON DELETE CASCADE,
  status             varchar(16) NOT NULL DEFAULT 'pending',
  rules_version      integer NOT NULL DEFAULT 1,
  cursor_session_id  integer NOT NULL DEFAULT 0,
  attempts           integer NOT NULL DEFAULT 0,
  last_error         text,
  next_attempt_at    timestamptz NOT NULL DEFAULT now(),
  enqueued_at        timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE team_session_rules_queue IS 'One team repository link whose sessions are being checked against its changed rules in the background; no row = the rules are applied.';
COMMENT ON COLUMN team_session_rules_queue.status IS 'pending, processing or failed; a failed row is still retried.';
COMMENT ON COLUMN team_session_rules_queue.rules_version IS 'Raised by every new request, so a running recalculation notices that it is out of date.';
COMMENT ON COLUMN team_session_rules_queue.cursor_session_id IS 'Highest root session id checked so far; the team does not see sessions above it.';
