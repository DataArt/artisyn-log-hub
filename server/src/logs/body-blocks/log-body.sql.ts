/**
 * SQL fragments over stored bodies, for queries that work on log lines or body sizes in the
 * database. They give the same answer for a body in `log_blocks` and for one that is still in
 * `logs.body`. Each takes the alias of a `logs` row of the surrounding query and returns plain SQL
 * text, because the startup backfills run without Drizzle; put it in a query with `sql.raw`.
 */

/**
 * The blocks of a log, for `CROSS JOIN LATERAL <this> AS b`: `block_no`, `first_line`,
 * `line_count` and `body`, a JSON array of lines. A body that is not an array has none. A line of
 * `jsonb_array_elements(b.body) WITH ORDINALITY AS t(line, no)` is line `b.first_line + t.no` of
 * the whole body, counted from 1.
 *
 * `OFFSET 0` keeps the planner from merging it into the query: it could then join the view as a
 * whole, which reads every old body of the database, because it does not count the cost of reading
 * large values.
 */
export function logBlocksText(log: string): string {
  return `(
    SELECT v.block_no, v.first_line, v.line_count, v.body
    FROM log_body_blocks v
    WHERE v.log_id = ${log}.id
    OFFSET 0
  )`;
}

/** Whether a log has no body in either place. Reads no body. */
export function logBodyMissingText(log: string): string {
  return `(${log}.body IS NULL AND ${log}.body_block_count IS NULL)`;
}

/** Number of lines of a body, NULL when it is not an array. Reads no block. */
export function logLineCountText(log: string): string {
  return `(CASE
    WHEN ${log}.body IS NULL THEN COALESCE((
      SELECT lb.first_line + lb.line_count FROM log_blocks lb
      WHERE lb.log_id = ${log}.id AND lb.block_no = ${log}.body_block_count - 1
    ), 0)
    WHEN jsonb_typeof(${log}.body) = 'array' THEN jsonb_array_length(${log}.body)
  END)`;
}

/**
 * Stored size of a body in bytes, after compression by the database; the gzip parts are not
 * counted. `pg_column_size` does not read the values themselves, so this stays fast for large
 * bodies, unlike a query through the view.
 */
export function logStoredBytesText(log: string): string {
  return `(COALESCE(pg_column_size(${log}.body), 0) + COALESCE((
    SELECT SUM(pg_column_size(lb.body)) FROM log_blocks lb WHERE lb.log_id = ${log}.id
  ), 0))`;
}

/**
 * Size of a body as JSON text. For an old body this is the length of its `jsonb` text (", "
 * between the lines), added up line by line: its text as one value can take the database down.
 */
export function logTextBytesText(log: string): string {
  return `(CASE
    WHEN ${log}.body IS NULL THEN COALESCE((
      SELECT SUM(lb.bytes) FROM log_blocks lb WHERE lb.log_id = ${log}.id
    ), 0)
    WHEN jsonb_typeof(${log}.body) = 'array' THEN COALESCE((
      SELECT SUM(octet_length(e.line::text) + 2)
      FROM jsonb_array_elements(${log}.body) AS e(line)
    ), 0)
    ELSE 0
  END)`;
}
