---
type: "PoC"
title: "Where the load time of a 500 MB session goes, and what two changes give"
description: "Browser and Node measurements of opening a 500 MB session: the quadratic log parser takes most of the time; a linear parser and cut log lines bring the Logs tab from about 35 s to about 2 s on a local network."
tags:
  - client
  - logs
  - performance
generated: { by: "claude-code", at: "2026-12-24T03:20:00+04:00" }
---

# PoC: load time of a 500 MB session

**Task:** [2026-12-24-logs-tab-digest-research](../../tasks/done/2026-12-24-logs-tab-digest-research/requirements.md).

## Questions

1. What takes the time when a very large session is opened?
2. What does a parser without the quadratic loops give?
3. How large is a log whose long texts are cut ("skeleton"), and how fast does the UI open with it?

## Result

One synthetic transcript of 500 MB (44,993 lines, 118 blocks, 666 prompts on screen), stand of
`scripts/load-test/large-transcript.js`, headless Chromium, server on the same machine. Time from
opening the page until the log is complete and the main thread is quiet.

| Logs tab | Time | JS heap | Log data received |
|---|---|---|---|
| Today | 37.3, 34.3, 35.1 s | about 620 MB | 152 MB (gzip) |
| Linear parser | 6.6, 6.7, 7.1 s | about 640 MB | 152 MB (gzip) |
| Linear parser and skeleton | 2.2, 2.1, 2.1 s | about 170 MB | 31 MB not compressed, 7.3 MB as gzip |

Two single runs of today's client before the series took 61.4 s and 24.9 s, so it varies a lot; the
other two variants do not.

| Summary tab (one run each) | Time |
|---|---|
| Today | 13.7 s |
| Linear parser | 5.1 s |
| Linear parser and skeleton | 0.9 s |

- **The parser is the cause.** In the 61.4 s run `parseSessionLogs` and the memos around it took about
  51 s, 34 s of it in one task that blocks the tab. Layout and style took 0.6 s and garbage collection
  0.4 s, so a virtualised list, a web worker and one parse instead of two bring little after the fix.
- **The fix is small.** For each prompt the parser walks all lines about 15 times. `transforms.js` gives
  these loops the lines of that prompt instead. The turns are equal at 50 and 200 MB (hash of all turns).

| Node, `parse-bench.js` | 50 MB | 200 MB | 500 MB |
|---|---|---|---|
| `parseSessionLogs` today | 161 ms | 1,638 ms | 8,744 ms |
| `parseSessionLogs` linear | 49 ms | 149 ms | 409 ms |
| Skeleton, JSON / gzip | 2.5 / 0.6 MB | 11.5 / 2.9 MB | 29 / 7.3 MB |

A skeleton keeps every line and every prompt in full. Texts of answers, tool inputs and tool results are
cut to 300 characters, and of `toolUseResult` only the small fields stay. Making it from 500 MB of
parsed lines takes about 0.1 s.

## Since then

The parser fix is in the product (`eventsOfUuids` in `log-parser.ts`), so `parse-bench.js` and
`profile-tab.js` now show the same time with and without `linear`. To repeat the old figures, run them on
the source before the fix. The skeleton is the task
[2026-12-24-light-transcript-copy](../../tasks/todo/2026-12-24-light-transcript-copy/requirements.md).

## Not covered

- Figures computed from a skeleton are **not** equal to today's: sizes of results, lines changed and full
  commands come from the texts that were cut. The real thing has to carry these numbers.
- The network: the server was local. 152 MB takes at least 12 s at 100 Mbit/s, 7.3 MB takes 0.6 s.
- The skeleton size depends mostly on the number of lines, about 650 bytes each. A real log with many short
  lines gives a larger share than the 6% of this generator.
- Attachments, which the generator does not make and `skeletonLine` does not cut. They are a large part of
  real transcripts, so with these rules the copy of a real log is much larger.
- Sessions with many sub-agent logs, the Raw logs tab and the charts.
- The browser took the skeleton blocks from memory, not from the server.

## How to run

From this folder; Docker, the client's `node_modules` and the repository's Playwright are needed.

```bash
node --max-old-space-size=12000 parse-bench.js 50,200,500
node ../../../scripts/load-test/large-transcript.js check --image <image> --sizes 500 --keep
node build-client.js
node profile-tab.js <base url> <repo id> <session id> logs load-test@example.com [linear] [skeleton]
```

`--keep` leaves two containers `loghub-large-*` running; remove them afterwards. The consent dialog of a
new user must be accepted once; the load tool does it.
