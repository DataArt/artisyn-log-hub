---
type: "Algorithm"
title: "Profiling findings: SQL shape, file role, the five anti-patterns and the merge"
description: "How the profiling mode reduces a query to its shape and a file to its role, when one unit of work is a finding (N+1, repeated read, repeated request, repeated walk, idle work), what may never be stored, and how the finding files of all days and workers become one list."
tags: [algorithm, performance, observability, privacy]
generated: { by: "claude-code", at: "2026-12-29T18:00:00+04:00" }
reviewed: no
reviewer: none
---

# Profiling findings: SQL shape, file role, the five anti-patterns and the merge

## Purpose

The profiling mode (`LOGHUB_PROFILING=1`) looks inside every API call, upload, background job and
session tab. An anti-pattern is there or it is not: there are no thresholds and no timing rules. The
same problem must get the same fingerprint on every run, day and worker, and nothing of a user's data
may reach the files.

## Code

- Rules: `server/profiling/rules.cjs` (`sqlShape`, `isTransactionControl`, `fileRole`, `roleDirs`,
  `summarizeUnit`, `evaluateUnit`).
- Merge and CLI: `server/profiling/aggregate-findings.cjs` (`mergeFindings`, `readFindings`). It
  requires no other file, because it is also run alone on a copied folder.
- Twins: none.
- Test: `server/src/profiling/profiling-findings.algo.spec.ts`.

## Rules

### SQL shape

- **S1.** Comments become a space. Block comments nest.
- **S2.** String literals (`'…'` with `''`, `E'…'` with `\'`, `B''`, `X''`, `N''`, `U&''`, `$tag$…$tag$`),
  numbers and parameters (`$1`) become `?`. A sign directly after `(`, `[` or `, ` goes with its value. A
  literal that never ends takes the rest of the text.
- **S3.** In a name, `_<digits>` that no letter or digit follows becomes `_?`. The server numbers its
  cursors (`log_body_17`), and each number would otherwise be a new shape. Other names stay as written.
- **S4.** White space becomes one space, none after `(` `[` and before `)` `]` `,`, one after `,`.
- **S5.** Lists collapse, from the inside out:
  - each row of `VALUES` becomes `(…)`, unless it holds a `SELECT`; equal rows are kept once;
  - `(…)` or `[…]` with two or more items that are all values (casts allowed) becomes `(?…)` / `[?…]`;
    `IN (…)` and `ARRAY[…]` also with one item.

The hash of a shape is the first 16 hex digits of its SHA-256.

**T1.** Transaction control is a shape that starts with `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT`,
`RELEASE`, `END`, `ABORT`, `START TRANSACTION` or `SET [LOCAL] TRANSACTION`, in any case, with no second
statement after it. It is never counted.

### File role

- **R1.** The deepest known folder that contains the file:

  | Role | Folder |
  |---|---|
  | `staged-upload` | `UPLOAD_QUEUE_DIR`, default `upload-queue` |
  | `transcript` | `ingest-tmp` in the upload folder |
  | `part-cache` | `SESSION_PART_CACHE_DIR`, default `part-cache` in the upload folder |
  | `export-import` | `EXPORT_IMPORT_DIR`, default `export-import` |

- **R2.** Otherwise `other:<extension>` in lower case, when the extension is a letter followed by at most
  nine letters or digits; else `other:none`.

### Names

These are applied to everything that is stored, even if the caller passed something else.

- **N1.** A route is `<METHOD> /path` made of letters, digits and `_ . / : * { } ( ) -`. With a UUID or an
  all-digit segment it is a raw URL: a request is then dropped, and an API unit becomes `<METHOD> unmatched`.
- **N2.** Any other unit name, and a marker name, starts with a letter, has at most 80 characters
  (letters, digits, `_ . : -`) and no UUID; else it is `unknown`.
- **N3.** A role that has none of the forms of R1 and R2 is `other:none`.

### Findings of one unit

The unit key is `<kind> <name>`, the kind being `api`, `upload`, `job` or `tab`. The fingerprint is
`<rule>|<unit key>|<detail>`. One unit gives a fingerprint at most once.

| | Rule | Found when | Detail | Evidence in the example |
|---|---|---|---|---|
| **F1** | `n-plus-one` | one shape ran more than once | hash of the shape | the shape and its count |
| **F2** | `repeated-read` | more bytes were read from a file than its size | role | the files of the role with more than one pass |
| **F3** | `repeated-request` | one request was sent more than once (`repeats > 1`) | route | the route's counts |
| **F4** | `repeated-walk` | one log array was walked more than once | `log-lines` | the number of walks |
| **F5** | `idle-work` | a job picked the same items in two runs in a row | marker name | the shapes of the run |

- F2: `passes = bytes / size`, rounded **up** to a tenth. With an unknown size (0) it is 1, or 0 when
  nothing was read. Files with the same role and the same passes are listed once.
- F3: `count` is all requests of the route, `repeats` the most identical ones; only `repeats` decides.
- F5: the two sets of ids are equal and not empty, order ignored, and neither run changed a row. "In a
  row" is per job and worker: a run that picked nothing in between starts anew. Only hashes of the sets
  are kept, in memory.
- Every example also has the unit's `dbMs`, `poolWaitMs` and `cpuMs`, when measured, rounded to a tenth.

### Merge

- **M1.** A line is skipped when it is not a JSON object, when `fingerprint`, `rule`, `unit` or `detail`
  is not a non-empty string, when `time` is not a time, or when `count` is not a whole number above 0.
  Other fields are ignored.
- **M2.** Per fingerprint: first seen is the earliest time, last seen the latest, the count the sum, the
  example that of the latest line that has one, or `null`. The order of lines and files does not matter.
- **M3.** Sorted by last seen, newest first; equal times by fingerprint.

`readFindings` reads every `findings-*.jsonl` of the folder. A missing folder gives an empty list.

## Edge cases

- Literals with quotes inside, names with digits: PF-02. A literal without an end: PF-03.
- Lists of one, several and nested items: PF-04, PF-05, PF-06. Rows with `default` and calls: PF-07.
- A numbered cursor: PF-08.
- Transaction control behind a comment, to a savepoint, and followed by a query: PF-09, PF-10, PF-11.
- Nested folders and folders with a common prefix: PF-13, PF-14, PF-17. A strange extension: PF-18.
- Exactly one pass: PF-20. Slightly more than one, and a partial read: PF-21. Unknown size: PF-22.
- Many different requests of one route: PF-23.
- Idle work after a change, with another set, empty, or not in a row: PF-26, PF-27.
- A raw URL, a query string, a path as a role: PF-28, PF-29.
- Lines out of order, several days: PF-30. A cut last line and unusable lines: PF-31. Nothing: PF-32.

## Examples

The one main key of `input` names what is checked:

- `sql`: a text; expected are its `shape` and whether it is `transactionControl`.
- `file` with `env`: a path and the folder variables, in the working directory `/app`; expected is the role.
- `unit`: one unit as the probe counted it; expected is what may be stored about it (the names rules).
- `runs`: units that end one after another in one worker; expected are the findings of each.
- `lines`: lines of finding files, as objects or as raw text; expected is the merged list.

Rows (32): [`docs/algorithm-examples/profiling-findings.json`](../../algorithm-examples/profiling-findings.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- A string literal ends at the first quote (`''` or `\'` not honoured) → PF-02.
- `IN` with one value is not collapsed, so one query has two shapes → PF-05.
- Transaction control is counted like a query → PF-19.
- `>=` instead of `>` for passes, requests or walks → PF-20, PF-24.
- `count` instead of `repeats` decides a repeated request → PF-23.
- The first known folder wins instead of the deepest → PF-13, PF-14.
- The idle rule ignores that the previous run changed a row → PF-26 (run 2).
- An empty set counts as the same work → PF-27.
- The merge takes the last line read as last seen, or the first example → PF-30 (the oldest line comes third).

## Where the result is visible

Files in `logs/perf/`, the output of `node aggregate-findings.cjs <perf dir>`, and the "Profiling" tab of
the admin page (rule, unit, detail, first seen, last seen, count, example) while the mode is on.
