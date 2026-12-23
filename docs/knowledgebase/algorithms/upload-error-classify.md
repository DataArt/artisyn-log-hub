---
type: "Algorithm"
title: "Upload error classification: retry, store, warn"
description: "When the upload queue fails to ingest a staged file, three things depend on *why*: whether the row is worth another attempt, what short message is stored and shown, and whether the uploader is told \"your hook sent a broken file\" or that Log Hub could not process a good one."
tags: [algorithm]
generated: { by: "claude-code", at: "2026-12-23T23:30:00+04:00" }
reviewed: 2026-11-02
reviewer: ai
---

# Upload error classification: retry, store, warn

## Purpose

When the upload queue fails to ingest a staged file, three things depend on *why*: whether the row
is worth another attempt, what short message is stored and shown, and whether the uploader is told
"your hook sent a broken file" or that Log Hub could not process a good one. Before this rule the queue stored
`err.message` verbatim — for a database error that is Drizzle's `Failed query: <SQL>\nparams:
<values>`, kilobytes long, full of the uploader's local paths, and silent about the real cause
(a Postgres deadlock, in the case that prompted it), which sits in `err.cause`.

## Code

- Implementation: `server/src/logs/upload-error.ts` (`classifyUploadError`,
  `finalErrorMessage`, `formatServerSideFailure`, `formatFailedUploadWarning`,
  `shortenStoredErrorMessage`).
- Callers behind "Where the result is visible" (not part of the rule):
  `upload-queue-scheduler.service.ts` (retry or fail the row, log the details) and
  `upload-queue.service.ts` (`getPendingWarnings`, the `warnings` of `POST /api/v2/logs`) and
  `upload-queue-admin.service.ts` (`errorMessage` of the admin list).
- Twins: none.
- Test: `server/src/logs/upload-error.algo.spec.ts`.

## Rules

**Classification (`classifyUploadError`).** The `kind` is stored as `error_kind`: `file` (the body
is broken), `server` (Log Hub failed on a good file, the hook is asked to send it again) or
`refused` (the file is good, but this server cannot process it now; sending it again does not help,
so the file is kept for a retry by an admin). `retry` says that another attempt may succeed.

1. The first of these in the `cause` chain (the error itself included, at most 5 levels) makes the
   row `refused`:
   - `LineTooLongError` (a line over `LOGS_MAX_LINE_MB`): no retry, the summary is its message;
   - `ExtractionThreadCrash` (a crash or the heap limit of the extraction thread): retry, summary
     `processing stopped`, the crash message only in `logDetail`;
   - `code` `ENOSPC` or SQLSTATE `53100` (full disk of the server or the database): retry, summary
     `no free disk space`, `logDetail` = `code=<code> <message>`.
2. The Postgres error is the first object in the `cause` chain (the error itself included, at
   most 5 levels) whose `code` is a five-character SQLSTATE (`[0-9A-Z]{5}`).
3. With a Postgres error, `kind` is:
   - `file` for a data exception (class `22`, e.g. `22001` value too long) — a value in the body
     the column cannot hold;
   - `server` for anything else, with `retry` for `40P01` (deadlock), `40001` (serialization
     failure), `55P03` (lock not available), any `08xxx` (connection) and `57P01`–`57P03` (backend
     shut down).
4. The summary of a Postgres error is `database error <code>[ (<constraint>)]: <message>`, using
   only the first line of the Postgres message. `logDetail` is `code=<code>` followed by
   `detail=`, `constraint=`, `table=`, `column=` for each of those fields that is a non-empty string.
5. Without a Postgres error, an error with a string Node `code` (`ENOENT`, `EACCES`, …) is
   `server`, summary = first line of its message, `logDetail` = `code=<code>`.
6. Otherwise a message starting with `Failed query:` (a Drizzle wrapper with no SQLSTATE in its
   causes) is `server` with the summary `database query failed`.
7. Anything else (NDJSON rejected, no valid lines, …) is `file`, summary = first line of the message.
8. Every summary is one line, at most 300 characters (cut to 299 plus `…`).

**Failure text (`formatServerSideFailure`, `formatFailedUploadWarning`).**

9. The stored message is shortened first: `quarantined: lease lost <n> times` (written by earlier
   versions) → `worker stopped <n> times`; empty → `unknown error`; a legacy `Failed query: …` →
   `database query failed`; otherwise its first line, at most 300 characters.
10. The file is not to blame when `error_kind` is `server` or `refused`, when `error_kind` is NULL
    (written before the column existed) and the stored message starts with `Failed query:`, or when
    the message starts with `quarantined: lease lost`. The text is ``Session `<id>`: transcript of
    <n> MB could not be processed (<short>). The file is kept, an admin can retry it.`` The size is
    the row's `size_bytes` with at most one decimal and at least 0.1; the last sentence is left out
    when the staged file is gone.
11. Every other row keeps the old text, `Hook uploaded broken file: <file> — <short>`.

**Final message (`finalErrorMessage`).**

12. After the last attempt `processing stopped` becomes `processing stopped <n> times`, any other
    retried `server` error gets `(after <n> attempts)`; the rest stays as it is.

**Retry (scheduler, not a pure function — described for completeness, checked by the code).** An
error with `retry` sends the row back to `pending` with `attempts + 1` until
`UPLOAD_QUEUE_MAX_ATTEMPTS` (default 5); the claim skips such a row for `attempts × 2` seconds. The
last attempt marks it `failed` with its `kind`. An error without `retry` fails at once. A row whose
worker lost its lease that many times becomes `refused` with `worker stopped <n> times`.

## Where the result is visible

- The Upload Queue admin tab (the failure text, or `error_message` for a broken file) and the admin Error Logs tab (the log line with
  `logDetail`, the attempt number and `kind`).
- The hook's `broken-upload-file` recommendation on the Hook state page, built from the warning.

## Examples

Rows (25): [`docs/algorithm-examples/upload-error-classify.json`](../../algorithm-examples/upload-error-classify.json) — test data for the table test; the rules above are enough to understand the algorithm.
