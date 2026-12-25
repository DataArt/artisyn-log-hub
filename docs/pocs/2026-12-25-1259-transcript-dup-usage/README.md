# PoC: duplicated usage records in transcripts

Task: [2026-12-21-transcript-dup-usage-check](../../tasks/todo/2026-12-21-transcript-dup-usage-check/requirements.md)

## Question

Does Log Hub count usage twice (or wrongly) for:

1. a compaction copy of an assistant message (top-level counters zeroed, `cache_creation` split kept);
2. a transcript made by the Agent SDK's `forkSession()`;
3. a transcript with a large tool list saved on every compaction?

## How to run

From this folder, after `npm ci` in `server/`, `client/` and `hook/`:

```
npm install --omit=optional
node build.js
node run.js
```

`build.js` bundles the real server, client and hook sources (`entry.ts`); nothing is copied or patched.
`run.js` prints the expected totals next to the result of each sum. The fork is made by the real
`forkSession()` of `@anthropic-ai/claude-agent-sdk` 0.3.358 over a synthetic parent, in a local
`claude-home/`. No model is called. The compaction copy is built by hand from the shape in ccusage issue
[#2672](https://github.com/ccusage/ccusage/issues/2672).

## Result

Cost in USD at made-up rates; bold = wrong.

| Case | Expected | Server stats | Client turns | Client `extractSubagentStats` | Hook aggregate | Hook advisor |
|---|---|---|---|---|---|---|
| 0. Parent alone (control) | 0.17842 | 0.17842 | 0.17842 | 0.17842 | 0.17842 | 0.17842 |
| 1a. Compaction copy, original in another file | 0.01130 | **0.08895** | 0.01130 | **0.08895** | **0.08895** | **0.08895** |
| 1b. Copy after its original in the same file | 0.18972 | **0.17945** | **0.26737** | **0.26737** | 0.18972 | **0.17945** |
| 2. `forkSession` copy + one own call | 0.01130 | **0.18972** | **0.18972** | **0.18972** | **0.18972** | **0.18972** |
| 3. 50 compactions with a 2000-tool list | 0.18972 | 0.18972 | 0.18972 | 0.18972 | 0.18972 | 0.18972 |

- **Case 1a:** the TTL split functions use `cache_creation` whenever it is above 0 and ignore a
  top-level total of 0. The client turns are right only because the copy belongs to no prompt.
- **Case 1b:** "last line of a message wins" lets the zeroed copy replace the real usage, so input,
  output and cache reads are lost. The client counts both lines because they share a `uuid`.
  This placement is hypothetical: the reports only show the copy in another file.
- **Case 2:** every copied response is counted again. Tool calls, prompts and request ids of the parent
  are counted too. The SDK sets the last copied line's `timestamp` to the time of the fork, so the
  parent's last prompt also gets a false work time.
- **Fork line shape (SDK 0.3.358):** new `uuid` and `sessionId`; same `message.id`, `requestId`, usage and
  (except on the last line) `timestamp`; added `forkedFrom: { sessionId, messageUuid }` and
  `requestSessionId`. ccusage describes copies without `requestId`, so do not rely on its absence.
- **Case 3:** the list was put in `compactMetadata`. The sums read only `assistant` lines, so a list on
  any other line type cannot change them. Where Claude Code before 2.1.352 really stored it was not confirmed.
