---
type: "PoC"
title: "Claude Code 2.1.349: Project Plugin Auto-Load and Per-Try api_request"
description: "Docker check of two Claude Code 2.1.349 changes against 2.1.348 and 2.1.351: does a fresh clone still load a plugin from a repo-local directory marketplace, and what api_request / request_status / request_id / llm_request look like for failed and cancelled tries."
tags: ["poc", "claude-code", "otel", "plugin", "installer"]
generated: { by: "claude-opus-5-5", at: "2026-12-17T13:30:00+04:00" }
---

# PoC: Claude Code 2.1.349 — plugin auto-load and per-try `api_request`

Task: [2026-12-17-cc-2-1-349-compat](../../tasks/todo/2026-12-17-cc-2-1-349-compat/requirements.md)

## Questions

1. Claude Code 2.1.349 says a plugin from project `enabledPlugins` is no longer downloaded at startup
   when only the project declares its marketplace. Does a teammate who only cloned a repo with
   Log Hub's layout (directory marketplace committed in the repo, `extraKnownMarketplaces` +
   `enabledPlugins` in the committed `.claude/settings.json`) still get the plugin loaded?
2. 2.1.349 emits `api_request` per try with a new `request_status`. For a retried, failed or
   cancelled request: how many `api_request` events, do tries share a `request_id`, what does
   `request_status` hold, and how does the `claude_code.llm_request` span relate to them?

## How to run

Needs Docker and a logged-in Claude Code on the host (the run copies the host's Claude
credentials file into the container, read-only mount; nothing is written back).

```sh
node run.js build 2.1.351            # also 2.1.348 for the "before" picture
node run.js plugin 2.1.351           # claude -p in a fresh clone, then marketplace add + plugin install
node run.js plugin-tty 2.1.351       # interactive session (pseudo-TTY) in a trusted fresh clone
node run.js otel 2.1.351 ok ""       # baseline
node run.js otel 2.1.351 retry "529,529"
node run.js otel 2.1.351 failed "400"
node run.js otel 2.1.351 cut "cut"   # stream broken after the first chunk, Claude Code retries
node run.js otel 2.1.351 stall "stall" 60   # stream stalls, process gets SIGINT after 60 s
node analyze.js runs/2.1.351/cut     # api_request / llm_request summary of one run
```

`image/fault-proxy.js` sits on `ANTHROPIC_BASE_URL` and injects faults into `POST /v1/messages`;
`image/collector.js` dumps every OTLP/HTTP JSON body; `sample-repo/` is a repo template with a probe
plugin whose `SessionStart` hook writes a line. Results go to the gitignored `runs/`.

## Result

### 1. Plugin auto-load — no regression for Log Hub's layout

| Claude Code | `claude -p`, fresh clone | interactive, trusted fresh clone | after `marketplace add` + `plugin install --scope project` |
|---|---|---|---|
| 2.1.348 | not loaded | **loaded** (first session) | loaded |
| 2.1.351 | not loaded | **loaded** (first session) | loaded |

- The 2.1.349 change is about *downloading* a project-declared marketplace; Log Hub's marketplace is
  a directory inside the repo, so nothing is downloaded and the interactive first session still
  registers it (`known_marketplaces.json` gets the repo path) and loads the plugin.
- `claude -p` in a never-opened clone does not load it on either version (pre-existing, not 2.1.349).
- `marketplace add` + `plugin install --scope project` changes no committed file (`git status`
  clean) when the settings already carry the keys.

### 2. Per-try `api_request` — new events for broken tries, distinct `request_id`s

| Run | 2.1.348 | 2.1.351 |
|---|---|---|
| `529,529` then ok (no body received) | 1 `api_request` (the success), span `attempt=3` | same — errors before any response body emit no `api_request` |
| `400` then ok | 1 `api_request` | same |
| `cut` (first chunk, then connection reset; CC retries) | 1 `api_request` (the retry); the broken try is **not reported** | **2** `api_request`: the broken try with `request_status: "failed"` and its own cost (shape: ~0.04 USD, output 8 tokens), then the retry without `request_status` |
| `stall` + SIGINT | no `api_request`; span with `error_class: "aborted"`, no tokens | 1 `api_request` with `request_status: "cancelled"` and cost; span `error_class: "aborted"` with tokens |

- Every try has its **own `request_id`** (it is the API's `request-id` response header, one per HTTP
  request), so a `request_id`-keyed upsert does not merge tries.
- The broken try's `request_id` never appears in the transcript (the transcript only holds the
  successful retry), so today's classifier would label its cost `hidden`.
- **The `llm_request` span sums all tries** on 2.1.351: in the `cut` run the span carries the
  retry's `request_id` but `input/output/cache` tokens and `cost_usd` equal the sum of both
  `api_request` events (shape: 0.038 + 0.016 = 0.054). On 2.1.348 the span equals the single event.
  Anything that joins span cost to `api_request` cost by `request_id`, or adds both, is off on
  2.1.349+.
- `attempt` on the span stays `1` for the stream-break retry (it counts only HTTP-error retries).
