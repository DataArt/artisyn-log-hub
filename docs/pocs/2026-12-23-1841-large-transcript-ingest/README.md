---
type: "PoC"
title: "Bounded-memory ingest of a 600 MB transcript in Node"
description: "Can Node ingest a transcript of hundreds of megabytes in constant memory, with the same derived values, and how should PostgreSQL store it? Yes: under 300 MB per worker process with the real extractors after small patches; body stored in 4 MB parts."
tags:
  - ingest
  - memory
  - streaming
  - postgresql
generated: { by: "claude-code", at: "2026-12-23T19:00:00+04:00" }
---

# PoC: bounded-memory ingest of large transcripts

**Task:** [2026-12-23-large-transcript-ingest](../../tasks/done/2026-12-23-large-transcript-ingest/requirements.md)
(the choice between Node and Rust, and the storage format).

**Questions**

1. Does Node keep the memory of one ingest independent of file size, or is a Rust module needed?
2. Can the existing extractors run on a stream and give the same values (FR-6)?
3. Is a large body better stored as part rows or as one row per line?

## Answer

1. **Node is enough; no Rust.** Peak process memory is 187 to 295 MB for 350 and 600 MB files. Today's
   code needs 2.6 GB for 350 MB and cannot read 600 MB at all.
2. **Yes, without rewriting them.** The extractors walk `lines` several times. Give them an array-like
   object that re-reads a spool file on every pass, and patch the four places that keep records or
   text. All results are equal to the unchanged code.
3. **Both work; part rows fit the task better** (see below).

## How it works

- `lines.js`: the staged file is read line by line, hashed, parsed, stripped and written to a
  temporary spool file with an index of line offsets. `DiskLines` offers iteration, `forEach`, `length`
  and `at` over that file and parses one line at a time.
- `build.js` bundles the server's real extractors twice: unchanged (`asis`), and with the patches it
  lists (`slim`). The repository sources are not modified.
- `slim.js`: what the patches call. The extractors that keep data for the whole file are:
  - `walkTurns` and `extractHarnessSkillAndRuleUsage`: keep every record; now a small copy of each;
  - `extractClaudeStats`: `toolResults` keeps every `toolUseResult` (with the original file text); now
    only the patch line counts and a few fields;
  - `extractOkfDetail`: keeps the text of every tool result, and joins the whole session text into one
    string (`prior`) to test whether a pointer is new; now a line reference and one extra pass.
- A `slice()` of a long string keeps the whole string alive in V8, so a kept fragment must be copied.

## Result

Synthetic text transcripts with a largest line of 5 MB, Node 26.15.1 and PostgreSQL 18.7 in Linux
containers. "Peak" is the resident memory of the whole process (idle: about 78 MB).

| Case | Container / heap limit | Peak | Time |
|---|---|---|---|
| today, 50 MB | 4 GB / 2 GB | 719 MB | 2.3 s |
| today, 200 MB, with the insert | 4 GB / 3.5 GB | 2,889 MB | 21 s |
| today, 350 MB, without the insert | 4 GB / 2 GB | 2,642 MB | 47 s |
| today, 350 MB, insert | 4 GB / 3.5 GB | fails: `jsonb` limit of 268,435,455 bytes | |
| today, 600 MB | 4 GB / 2 GB | fails: V8 string limit | |
| unchanged extractors over the spool, 350 MB | 4 GB / 3.5 GB | 2,986 MB | 54 s |
| **stream, 50 MB** | 4 GB / 2 GB | 241 MB | 2.4 s |
| **stream, 350 MB** | 4 GB / 2 GB | 284 MB | 15 s |
| **stream, 600 MB** | 4 GB / 2 GB | 272 MB | 23 s |
| **stream, 350 MB** | 448 MB / 256 MB | 187 MB | 17 s |
| **stream, 600 MB, worker thread** | 448 MB / 256 MB | 221 MB | 31 s |
| **stream, 2,500 MB, worker thread** | 448 MB / 256 MB | 293 MB | 157 s |
| **append of 20 lines to the stored 2,500 MB** | 448 MB / 256 MB | 288 MB | 100 s |
| **three at once (350 + 350 + 600 MB)** | 1.5 GB together / 256 MB each | 270 to 295 MB each, no OOM kill | 24 s |

**Same results.** For 5, 50, 350 and 600 MB files and seven golden sessions (`tests/golden/`) the hashes
of all four extractions equal those of the unchanged code over an in-memory array.

**The extraction blocks the event loop.** It is synchronous: 13 s for 350 MB, and 15 s in one
extractor today for 200 MB. In a worker thread the main loop is never blocked for more than 50 ms, so
lease renewal and HTTP requests keep working.

**OKF is the slowest and largest step today** (44 s and most of the 2.6 GB for 350 MB); the patched one
takes 6 s.

**A very long line is the remaining limit.** A file with one 101 MB line peaked at 1,411 MB, about 13
times the line, and was killed in a 512 MB container.

### Speed

The first version (`worker.js`) was slower on small files: for 5 MB, parsing and extraction took 188 ms
against about 80 ms, because each of 12 passes parsed every line again. `bench.js` measures the whole
ingest, with the inserts, after these changes:

1. lines of every body, small or large, go to a spool file on disk and are not cached in memory (owner's
   decision);
2. the extractors get light lines: `toolUseResult` repeats the text of the result and the original file,
   and no extractor reads that. The spool of a 350 MB body shrinks to 169 MB;
3. a pass that needs one type of line does not parse the others;
4. blocks whose checksum did not change are not written.

| Body | Today | Blocks, first upload | Blocks, upload with 20 more lines |
|---|---|---|---|
| 1 MB | 35 ms | 46 ms | 48 ms (1 block of 1 written) |
| 5 MB | 176 ms | 239 ms | 136 ms (1 of 2) |
| 20 MB | 870 ms | 951 ms | 557 ms (1 of 5) |
| 50 MB | 2.7 s | 2.6 s | 1.5 s (1 of 12) |
| 350 MB, 512 MB container | not possible | 19.8 s | 11.7 s (1 of 82) |
| 2,500 MB, 448 MB container | not possible | 164 s | 106 s (1 of 585) |

Medians of 25, 11, 5 and 3 rounds in a warm process, the sizes measured side by side, each with its own
database; 350 MB is one run at a peak of 193 MB, 2,500 MB (the default `LOGS_MAX_BODY_MB`) one run at a
peak of 328 MB with a spool of 1,203 MB. PostgreSQL had 512 MB and no OOM kill in the 2,500 MB runs. "Today" for a repeated upload takes the same time as for
the first one. The spool was on a fast local disk; a slow or network disk was not measured.

Keeping the parsed lines in memory (`--budget 32`) was measured and rejected: in a separate run it took
184 ms instead of 275 ms for 5 MB and 1.3 s instead of 1.8 s for 30 MB.

The extracted values are equal to the unchanged code in every row that has both, and for all nine golden
sessions (`check-golden.js`).

### Storage (350 MB body)

| | 4 MB part rows | one row per line | one `jsonb` (200 MB body) |
|---|---|---|---|
| Rows | 82 | 30,989 | 1 |
| Write | 8.7 s | 8.7 s | 5.0 s |
| Table size | 362 MB | 341 MB | 207 MB |
| Memory of a PostgreSQL backend (sampled) | 27 MB | 36 MB | 1,103 MB |
| Read the last segment | 11 ms (one part) | 31 ms (400 lines) | whole body, 658 ms |
| Count `assistant` lines in SQL | 1.05 s | 0.56 s | 0.43 s |

Appending 20 lines to the stored 350 MB body (part rows) wrote one new row in 30 ms and 3 MB of WAL.
Reading the stored parts back and extracting again took 18 s at a peak of 224 MB, and gave the same
values as a full upload of the longer file.

Part rows are recommended: a part is a `jsonb` array like `logs.body`, so queries change from
`jsonb_array_elements(l.body)` to the same call over the parts, the Logs tab can load part by part, and
there are few rows. One row per line reads faster in SQL, but adds tens of thousands of rows per
session.

## Not covered

- gzip / zstd staged files, the compressed copy, the secret scan and the tool-usage rebuild; they need
  the same treatment, but were not measured.
- Real large transcripts: the big files are synthetic. Only the golden sessions have real shapes.
- Times come from one run each on a fast desktop, some of them in parallel; a small host is much slower.

## How to run

Needs Docker and `npm install` done in `server/`. From this folder, in a POSIX shell (in Git Bash also
`export MSYS_NO_PATHCONV=1` and use a Windows path for `REPO`):

```bash
node build.js
REPO=<absolute path of the repository>
POC=/repo/docs/pocs/2026-12-23-1841-large-transcript-ingest
docker network create poc-lti && docker volume create poc-lti-data
docker run -d --name poc-lti-db --network poc-lti --memory 512m --memory-swap 512m \
  -e POSTGRES_PASSWORD=poc postgres:18.7-alpine
docker exec -i poc-lti-db psql -U postgres <<'EOF'
CREATE TABLE log_whole(log_id int primary key, body jsonb not null);
CREATE TABLE log_parts(log_id int, first_line int, line_count int, body jsonb not null, primary key(log_id, first_line));
CREATE TABLE log_lines(log_id int, line_no int, body jsonb not null, primary key(log_id, line_no));
EOF
run() { docker run --rm --network poc-lti --memory 512m --memory-swap 512m -v "$REPO:/repo:ro" \
  -v poc-lti-data:/data -w $POC -e NODE_PATH=/repo/server/node_modules \
  -e DATABASE_URL=postgresql://postgres:poc@poc-lti-db/postgres node:26.15.1-alpine3.24 node "$@"; }

run gen.js /data/t350.jsonl 350
run --max-old-space-size=256 worker.js stream /data/t350.jsonl --store parts --thread
run --max-old-space-size=256 bench.js /data/t350.jsonl 1 --only-blocks
run --max-old-space-size=256 worker.js append /data/t350.jsonl --store parts --thread

docker rm -f -v poc-lti-db && docker volume rm poc-lti-data && docker network rm poc-lti
```

`NODE_PATH=../../../server/node_modules node check-golden.js` compares the results on the golden
sessions and needs no Docker. `worker.js` lists the other modes. `today`, `disklines` and `reference` need a larger `--memory` and
`--max-old-space-size`. For a golden session set `POC_ROOT` to the `cwd` in its file.
