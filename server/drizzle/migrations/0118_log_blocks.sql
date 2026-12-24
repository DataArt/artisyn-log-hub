-- 0118_log_blocks: log bodies stored in blocks of about 4 MB instead of one jsonb value per log.
--
-- 1. log_blocks: one row per block of a body.
-- 2. logs: body may be NULL (stored in blocks), body_block_count tells whether a body has moved.
-- 3. logs_body_guard(): clearing body keeps body_rev and body_sha256, so moving a body to blocks
--    does not look like a new upload.
-- 4. log_body_blocks: a view that returns the blocks, or a body that has not moved as one block.
-- 5. idx_logs_body_gz_pending is dropped: the compressed copy is kept per block now.
--
-- No statement breakpoints: the file runs as one multi-statement query in one transaction, so the
-- plpgsql $$ body below is safe.
--
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. The ALTER TABLE statements are
-- catalog-only. The index on logs reads only the row headers and small columns, never the bodies,
-- which are stored out of line. No body is read, rewritten or moved here: a background job of the
-- server moves the old bodies after the start.
-- Compatibility: a server build that does not know blocks cannot read a moved body, so going back
-- to an earlier version needs the database backup made before the upgrade.
-- Re-runnable: IF NOT EXISTS / IF EXISTS / CREATE OR REPLACE throughout; COMMENT ON is idempotent.

SET LOCAL lock_timeout = '5s';

-- log_blocks --------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS log_blocks (
  log_id        integer NOT NULL REFERENCES logs(id) ON DELETE CASCADE,
  block_no      integer NOT NULL,
  first_line    integer NOT NULL,
  line_count    integer NOT NULL,
  bytes         integer NOT NULL,
  checksum      varchar(64) NOT NULL,
  body          jsonb NOT NULL,
  gz            bytea,
  gz_crc32      bigint,
  gz_text_bytes integer,
  PRIMARY KEY (log_id, block_no)
);
ALTER TABLE log_blocks ALTER COLUMN gz SET STORAGE EXTERNAL;

CREATE INDEX IF NOT EXISTS idx_log_blocks_gz_pending ON log_blocks (log_id, block_no)
  WHERE gz IS NULL;

COMMENT ON TABLE log_blocks IS 'One block (about 4 MB of whole lines) of a log body; written by the body-blocks module of the server. Read bodies through the view log_body_blocks, which also covers bodies that have not moved here yet';
COMMENT ON COLUMN log_blocks.block_no IS 'Position of the block in the body, from 0 without gaps';
COMMENT ON COLUMN log_blocks.first_line IS '0-based index in the whole body of the first line of the block';
COMMENT ON COLUMN log_blocks.bytes IS 'UTF-8 size of the canonical JSON array of the block (object keys sorted at every level), not the stored size';
COMMENT ON COLUMN log_blocks.checksum IS 'sha256 hex of the canonical JSON array of the block; an unchanged block is not written again';
COMMENT ON COLUMN log_blocks.body IS 'JSON array of the lines of the block';
COMMENT ON COLUMN log_blocks.gz IS 'Raw deflate part of the block; the parts of all blocks are joined into one gzip stream of the whole body. NULL = not compressed yet; set together with gz_crc32 and gz_text_bytes. Storage EXTERNAL (already compressed)';
COMMENT ON COLUMN log_blocks.gz_crc32 IS 'CRC-32 (unsigned) of the text compressed in gz';
COMMENT ON COLUMN log_blocks.gz_text_bytes IS 'UTF-8 size of the text compressed in gz';

-- logs --------------------------------------------------------------------------------------

ALTER TABLE logs ALTER COLUMN body DROP NOT NULL;
ALTER TABLE logs ADD COLUMN IF NOT EXISTS body_block_count integer;

DROP INDEX IF EXISTS idx_logs_body_gz_pending;
CREATE INDEX IF NOT EXISTS idx_logs_body_blocks_pending ON logs (body_rev DESC NULLS LAST, id)
  WHERE body_block_count IS NULL;

CREATE OR REPLACE FUNCTION logs_body_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.body IS NULL THEN
    RETURN NEW;
  END IF;
  NEW.body_rev := nextval('logs_body_rev_seq');
  IF TG_OP = 'UPDATE'
     AND NEW.body_sha256 IS NOT DISTINCT FROM OLD.body_sha256
     AND NEW.body_received_at IS NOT DISTINCT FROM OLD.body_received_at THEN
    NEW.body_sha256 := NULL;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION logs_body_guard() IS 'Trigger function for logs: sets body_rev from logs_body_rev_seq on every write of a non-NULL body and on every insert, and clears body_sha256 on an UPDATE that changes neither body_sha256 nor body_received_at (a writer that does not know the hash). An UPDATE that sets body to NULL changes neither: the writer of the blocks sets body_rev itself';
COMMENT ON COLUMN logs.body IS 'JSON array of the uploaded lines; for claude-otel a normalised summary, not raw OTLP. NULL = the body is stored in log_blocks; read both through the view log_body_blocks';
COMMENT ON COLUMN logs.body_block_count IS 'Number of log_blocks rows of the body; NULL = the body has not moved to blocks and is still in the column body. 0 with a non-NULL body = an old body that is not a JSON array and stays there';
COMMENT ON COLUMN logs.body_rev IS 'Body revision from logs_body_rev_seq, changed by every upload that writes the body: by the logs_body_guard trigger for the column body, by the block writer for log_blocks. Moving a body to blocks keeps it. NULL on rows written before it until one is assigned. Compare only for equality or order (the sequence has gaps)';
COMMENT ON COLUMN logs.body_gz IS 'Legacy: gzip of body::text from versions that stored the body in one piece; no longer written, cleared when the body moves to log_blocks';
COMMENT ON COLUMN logs.body_gz_rev IS 'Legacy: body_rev the gzip copy in body_gz was built from; cleared together with body_gz';

-- log_body_blocks ---------------------------------------------------------------------------

-- Driven from logs, with the two places of a body in a LATERAL subquery: a filter or a join on
-- log_id then selects the logs rows by index before any old body is read. A plain UNION ALL of the
-- two tables would read every old body of the database when it is joined.
CREATE OR REPLACE VIEW log_body_blocks AS
SELECT l.id AS log_id, x.block_no, x.first_line, x.line_count, x.body
FROM logs l
CROSS JOIN LATERAL (
  SELECT b.block_no, b.first_line, b.line_count, b.body
  FROM log_blocks b
  WHERE b.log_id = l.id
  UNION ALL
  SELECT 0, 0, jsonb_array_length(l.body), l.body
  WHERE l.body IS NOT NULL AND jsonb_typeof(l.body) = 'array'
) x;

COMMENT ON VIEW log_body_blocks IS 'Every log body as blocks of lines: the rows of log_blocks, plus each JSON array still in logs.body as a single block 0. Always filter or join by log_id: an old body is read whole to check its type';
