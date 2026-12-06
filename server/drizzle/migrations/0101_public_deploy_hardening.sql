-- Security hardening before the public deploy (task 2026-12-04-public-deploy-hardening).
--
-- Additive only:
--   * users: Cognito identity binding (idp_issuer, idp_subject) and account disable
--     (disabled_at, disabled_by) - nullable, no default, existing rows stay NULL (unbound,
--     enabled). Catalog-only change, no table rewrite.
--   * api_keys: format_version smallint NOT NULL DEFAULT 1 (a constant default is stored in the
--     catalog since PG 11 - no rewrite; every existing key is format 1) and the format-2 partB
--     hash and salt, nullable.
--   * new table team_repo_consents, backfilled with one grandfathered, consented row per
--     existing team link x current member of that team, so existing teams keep seeing exactly
--     what they see today. Size is links x members (small tables), not a heavy migration.
--   * new table security_events (empty; no FK so events outlive deleted users).
-- No existing row of any other table is updated or deleted. No function or trigger.
-- Lock profile: brief ACCESS EXCLUSIVE locks on users and api_keys (catalog-only changes);
-- the unique index on users is built on a column that is NULL everywhere.
-- Older server builds never select the new columns or tables; a downgrade leaves them unused
-- (format-2 keys created meanwhile are then rejected - release notes).
-- Re-runnable: IF NOT EXISTS everywhere, the backfill skips existing pairs.
-- Rollback: DROP TABLE security_events, team_repo_consents; ALTER TABLE api_keys DROP COLUMN
-- part_b_salt, part_b_hash, format_version; DROP INDEX uq_users_idp_subject; ALTER TABLE users
-- DROP COLUMN disabled_by, disabled_at, idp_subject, idp_issuer.

ALTER TABLE users ADD COLUMN IF NOT EXISTS idp_issuer text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS idp_subject text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_by integer REFERENCES users(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_idp_subject
  ON users (idp_issuer, idp_subject)
  WHERE idp_subject IS NOT NULL;

ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS format_version smallint NOT NULL DEFAULT 1;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS part_b_hash text;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS part_b_salt text;

CREATE TABLE IF NOT EXISTS team_repo_consents (
  id serial PRIMARY KEY,
  team_repository_id integer NOT NULL REFERENCES team_repositories(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consented_at timestamptz,
  withdrawn_at timestamptz,
  grandfathered boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT team_repo_consents_link_user_unique UNIQUE (team_repository_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_team_repo_consents_user_id ON team_repo_consents (user_id);

-- Grandfather every existing team link for every current member of its team.
INSERT INTO team_repo_consents (team_repository_id, user_id, consented_at, grandfathered)
SELECT tr.id, tm.user_id, now(), true
FROM team_repositories tr
JOIN team_members tm ON tm.team_id = tr.team_id
ON CONFLICT (team_repository_id, user_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS security_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  actor_user_id integer,
  target_user_id integer,
  ip text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_security_events_at ON security_events (at);
CREATE INDEX IF NOT EXISTS idx_security_events_target_user_id ON security_events (target_user_id);

COMMENT ON COLUMN users.idp_issuer IS 'Issuer (iss) of the ID token this account is bound to on Cognito sign-in; NULL = not bound yet (binds on the next Cognito sign-in). Cleared by the admin clear-identity-binding route.';
COMMENT ON COLUMN users.idp_subject IS 'Subject (sub) of the ID token this account is bound to; unique together with idp_issuer. A sign-in whose email matches but whose subject differs is refused (cognito_subject_mismatch).';
COMMENT ON COLUMN users.disabled_at IS 'When an admin disabled the account; NULL = enabled. A disabled user cannot sign in, their sessions are revoked and their API keys stop validating.';
COMMENT ON COLUMN users.disabled_by IS 'Admin who disabled the account (SET NULL if that admin is deleted); NULL when enabled.';
COMMENT ON COLUMN api_keys.format_version IS 'Key format: 1 = <slug>-<secret> (argon2 of the whole secret in key_hash), 2 = <slug>-<partA>-<partB> (argon2id of partA in key_hash, salted SHA3-256 of partB in part_b_hash).';
COMMENT ON COLUMN api_keys.part_b_hash IS 'Format 2 only: hex SHA3-256 of part_b_salt + partB, compared in constant time before the argon2id check of partA. NULL for format 1.';
COMMENT ON COLUMN api_keys.part_b_salt IS 'Format 2 only: random salt for part_b_hash. NULL for format 1.';
COMMENT ON TABLE team_repo_consents IS 'A team member''s answer on sharing their own sessions of one team repository link with the team. Team reads include a member''s repository only with a row here that has consented_at set and withdrawn_at NULL. Keyed by the link, so unlinking cascades the rows away and a relink asks again; rows are deleted when the member leaves the team.';
COMMENT ON COLUMN team_repo_consents.team_repository_id IS 'The team link (team_repositories.id) the answer is for.';
COMMENT ON COLUMN team_repo_consents.user_id IS 'The member whose own sessions are shared or not.';
COMMENT ON COLUMN team_repo_consents.consented_at IS 'When the member agreed to share; NULL = not agreed (pending or declined).';
COMMENT ON COLUMN team_repo_consents.withdrawn_at IS 'When the member declined or withdrew sharing; NULL = not withdrawn.';
COMMENT ON COLUMN team_repo_consents.grandfathered IS 'true = backfilled for a link and member that existed before consent was introduced: the team keeps seeing all history. false = a new consent: only sessions started at or after max(member joined_at, link added_at) are shared.';
COMMENT ON TABLE security_events IS 'Persistent security audit events (user disabled/enabled, email renamed, Cognito provider or subject refusals, identity binding cleared, API key rotated). Written by SecurityEventsService; no read route, admins query it directly. No FK, so events outlive deleted users.';
COMMENT ON COLUMN security_events.kind IS 'Event kind, e.g. user_disabled, user_enabled, email_renamed, cognito_provider_refused, cognito_subject_mismatch, idp_binding_cleared, api_key_rotated.';
COMMENT ON COLUMN security_events.actor_user_id IS 'User who caused the event (users.id at the time, no FK); NULL for anonymous or system events.';
COMMENT ON COLUMN security_events.target_user_id IS 'User the event is about (users.id at the time, no FK); NULL when none.';
COMMENT ON COLUMN security_events.ip IS 'Client IP of the request that caused the event, resolved through TRUST_PROXY; NULL when none.';
COMMENT ON COLUMN security_events.detail IS 'Event-specific details (masked; never secrets or tokens).';
