-- 0120_shell_file_changes: lines and files changed by shell commands count as changes.
--
-- 1. session_stats: five counters of shell calls and of the file changes recorded for them.
-- 2. session_stats.shell_calls is filled for the stored sessions from session_tool_stats.
-- 3. Session trees whose transcripts may hold recorded shell changes are put into
--    session_reextract_queue; the server extracts their stats again in the background.
--
-- Backfill size: only trees with a node that called Bash or PowerShell under Claude Code 2.1.269
-- or later, the first version that records the changes. The drain takes one tree per transaction,
-- under the rebuild load governor, and goes on after a restart. requested_at lies in the future:
-- a tree queued by a new upload goes first (that upload sets now()), newer sessions come before
-- older ones, and a waiting tree is not reported as lagging. Until its turn a tree shows the same
-- figures as before this migration. No data is deleted.
--
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. ADD COLUMN with a constant default
-- is a catalog-only change. The UPDATE touches one small row per session that called a shell.
-- Compatibility: an older server build ignores the columns.
-- Re-runnable: every statement is guarded or gives the same result again.

SET LOCAL lock_timeout = '5s';

ALTER TABLE session_stats
  ADD COLUMN IF NOT EXISTS shell_calls               integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shell_change_calls        integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shell_lines_added         integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shell_lines_removed       integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shell_files_without_lines integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN session_stats.lines_added IS 'Lines added by the recorded diffs of Edit / Write / MultiEdit calls and of shell commands; shell_lines_added is a part of it.';
COMMENT ON COLUMN session_stats.lines_removed IS 'Lines removed by the same diffs; shell_lines_removed is a part of it.';
COMMENT ON COLUMN session_stats.shell_calls IS 'Bash and PowerShell calls of this session.';
COMMENT ON COLUMN session_stats.shell_change_calls IS 'Shell calls with recorded file changes. 0 can also mean that Claude Code recorded none (bashEditDiffEnabled is off).';
COMMENT ON COLUMN session_stats.shell_files_without_lines IS 'Files changed by shell commands without a recorded diff, counted once per call; their lines are unknown.';
COMMENT ON COLUMN session_reextract_queue.requested_at IS 'Time of the latest request; an old value marks the session''s derived figures as lagging. A time in 2099 = history backfill, taken after all new requests.';

UPDATE session_stats ss
SET shell_calls = t.calls
FROM (
  SELECT session_id, SUM(calls)::int AS calls
  FROM session_tool_stats
  WHERE tool_name IN ('Bash', 'PowerShell')
  GROUP BY session_id
) t
WHERE t.session_id = ss.session_id
  AND ss.shell_calls IS DISTINCT FROM t.calls;

WITH RECURSIVE walk AS (
  SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, 0 AS depth
  FROM session_stats ss
  JOIN sessions s ON s.id = ss.session_id
  WHERE ss.shell_calls > 0
    AND NOT s.deleted
    AND CASE
          WHEN ss.claude_version ~ '^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}'
          THEN string_to_array(substring(ss.claude_version from '^[0-9]+\.[0-9]+\.[0-9]+'), '.')::int[]
               >= ARRAY[2, 1, 269]
          ELSE false
        END
  UNION ALL
  SELECT w.start_id, p.id, p.parent_session_id, w.depth + 1
  FROM walk w
  JOIN sessions p ON p.session_id = w.parent_session_id
  WHERE w.depth < 50
),
roots AS (
  SELECT DISTINCT ON (start_id) cur_id AS root_id
  FROM walk
  ORDER BY start_id, depth DESC, cur_id
)
INSERT INTO session_reextract_queue (session_pk, requested_at)
SELECT DISTINCT root_id, TIMESTAMPTZ '2100-01-01 00:00:00+00' - make_interval(secs => root_id)
FROM roots
ON CONFLICT (session_pk) DO NOTHING;
