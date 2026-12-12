-- 0112_okf_external_snapshots: OKF knowledge bases outside the session repository
-- (2026-12-11 okf-external-kb-bundles).
--
-- 1. New table okf_external_snapshots: one row per (owner, content id) of an
--    `okf-external-snapshot` artisyn line, stored verbatim in `body`, with the bundle key, the
--    time the hook took it, the file count and the stub reason as plain columns so the read side
--    can pick the newest snapshot per key without reading bodies.
-- 2. New table session_okf_external_bundles: the grow-only binding of a ROOT session to the
--    latest snapshot of every external bundle key it reported. The in-repo binding
--    (sessions.okf_snapshot_id) is untouched.
--
-- Additive, no backfill: sessions uploaded before this migration never had external bundles,
-- so both tables start empty and no existing row is read or rewritten.
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. CREATE TABLE with an FK takes a
-- brief SHARE ROW EXCLUSIVE lock on users / sessions; the new tables are empty, so their keys
-- and indexes build instantly. Migrations run at startup before the server takes traffic.
-- Compatibility: an older server build ignores both tables (and skips the new line type).
-- Re-runnable: every statement is guarded (IF NOT EXISTS; COMMENT ON is idempotent).
-- Rollback: DROP TABLE session_okf_external_bundles; DROP TABLE okf_external_snapshots.

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS okf_external_snapshots (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id text NOT NULL,
  bundle_key text NOT NULL,
  taken_at timestamptz NOT NULL,
  file_count integer NOT NULL,
  omitted text,
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT okf_external_snapshots_pkey PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS session_okf_external_bundles (
  session_id integer NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  bundle_key text NOT NULL,
  user_id integer NOT NULL,
  snapshot_id text NOT NULL,
  bound_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_okf_external_bundles_pkey PRIMARY KEY (session_id, bundle_key)
);

CREATE INDEX IF NOT EXISTS idx_session_okf_external_bundles_bundle_key
  ON session_okf_external_bundles (bundle_key);
CREATE INDEX IF NOT EXISTS idx_session_okf_external_bundles_user_snapshot
  ON session_okf_external_bundles (user_id, snapshot_id);

COMMENT ON TABLE okf_external_snapshots IS 'One hook-reported snapshot of an OKF knowledge base outside the session repository (an okf-external-snapshot artisyn line), per owning user and content id, stored verbatim by the log ingest / import. Deleted when no session_okf_external_bundles row points to it any more.';
COMMENT ON COLUMN okf_external_snapshots.id IS 'Content id computed by the hook (64 lowercase hex, sha256 of the canonical body); only format-validated by the server.';
COMMENT ON COLUMN okf_external_snapshots.bundle_key IS 'Normalised absolute path of the external knowledge-base root on the uploader''s machine, forward slashes, upper-case drive letter; also its display label.';
COMMENT ON COLUMN okf_external_snapshots.taken_at IS 'When the hook built the snapshot (not part of the content id).';
COMMENT ON COLUMN okf_external_snapshots.file_count IS 'Number of files over all bundles of the body; 0 for a stub.';
COMMENT ON COLUMN okf_external_snapshots.omitted IS 'Stub reason when the files were left out: max-files (over the per-bundle file cap) or max-bundles (over the per-session root cap). NULL = a full snapshot.';
COMMENT ON COLUMN okf_external_snapshots.body IS 'The okf-external-snapshot line without its type field, stored verbatim.';
COMMENT ON TABLE session_okf_external_bundles IS 'Grow-only binding of a root session to the latest snapshot of each external OKF knowledge base it reported, written by the log ingest / import; a newer upload of the same key moves the binding and deletes the replaced snapshot when unreferenced.';
COMMENT ON COLUMN session_okf_external_bundles.bundle_key IS 'The external knowledge-base key (okf_external_snapshots.bundle_key) as first bound for this session.';
COMMENT ON COLUMN session_okf_external_bundles.user_id IS 'Owner of the bound snapshot row (okf_external_snapshots.user_id); no FK, looked up with snapshot_id.';
COMMENT ON COLUMN session_okf_external_bundles.snapshot_id IS 'Id of the bound okf_external_snapshots row; no FK, the orphan sweep and the replace step delete snapshots by this pair.';
