-- Drops the two tables that the unreleased migration 0101 (public deploy hardening) created and
-- that were removed from that task on 2026-12-05: team_repo_consents (FR-5, per-member consent
-- for showing a member's sessions on a repository to a team) and security_events (security
-- events are now only written to the app log, not stored in the DB).
--
-- 0101 was never part of a release, so only dev databases and pre-release test servers hold
-- these tables; no released server version reads them. Nothing else references them (no FK
-- points at either table), so dropping them touches no other data. Dropping a table also drops
-- its indexes (idx_team_repo_consents_user_id, idx_security_events_at,
-- idx_security_events_target_user_id).
-- Lock profile: a brief ACCESS EXCLUSIVE lock on each dropped table only.
-- Re-runnable: IF EXISTS. Rollback: re-run the CREATE TABLE / CREATE INDEX statements of 0101.

DROP TABLE IF EXISTS team_repo_consents;
DROP TABLE IF EXISTS security_events;
