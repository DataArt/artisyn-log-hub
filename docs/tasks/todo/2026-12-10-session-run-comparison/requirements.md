---
type: "Task"
title: "Compare Sessions of Repeated Task Runs"
description: "Let a user compare sessions that ran the same task (e.g. many re-runs on a test stand with an isolated context) to see how duration and token usage differ and where in the workflow the runs diverge, instead of analysing custom logs by hand."
---

# 2026-12-10: Compare Sessions of Repeated Task Runs

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** client, server
**Owner:** denis.tsyplakov
**Created:** 2026-12-10
**Tracker:** GH-234 https://github.com/DataArt/artisyn-log-hub/issues/234

## Description

Raw idea from a user (verbatim, Russian):

> и функционала сравнения двух сессий.
> у меня есть стенд, на котором я могу ре-ранить одну задачу много раз с рестартом и изолированным
> контекстом и сейчас это кастомные логи анализируются для репорта, как меняется время и
> использование токенов и в какиех местах воркфлоу нестабильное

(English: "...and a feature to compare two sessions. I have a stand where I can re-run one task many
times, with a restart and an isolated context; today custom logs are analysed for a report on how
time and token usage change and in which places the workflow is unstable.")

The user's use case is a benchmark-like loop: the same task is run repeatedly from a clean state,
and the question is how stable the agent's workflow is across runs — time, tokens, and the points
where runs take different paths. Log Hub already records these sessions; it should answer that
question itself so the custom log analysis is no longer needed.

A related idea — an MCP server so an agent can query this data — is scratched separately as
`2026-12-10-loghub-mcp-server`.

## Functional Requirements

- FR-1: A user can pick two sessions and open a comparison view of them.
- FR-2: The comparison shows, for each session side by side, its total duration and token usage,
  and the difference between them.
- FR-3: The comparison aligns the two sessions' workflows step by step and marks where they diverge
  (one run took a step the other did not, or took it in a different order), and how time and tokens
  differ per aligned step.
- FR-4: The comparison works for sessions that ran the same task repeatedly, each from a restart and
  an isolated context (no shared conversation history between runs).

## Acceptance Criteria

- [ ] AC-1 (FR-1): from the session list, a user selects two sessions and opens a comparison of
  exactly those two.
- [ ] AC-2 (FR-2): the comparison shows each session's duration and token usage, equal to what each
  session's own page shows, plus their difference.
- [ ] AC-3 (FR-3): for two runs of the same task where one run makes an extra tool call, the
  comparison marks that step as present in one run only; aligned steps show their per-step time and
  token difference.
- [ ] AC-4 (FR-4): two sessions of the same task started in separate, fresh Claude Code processes can
  be compared without any manual linking of the runs.

## Open Questions

- Two sessions only, or N runs of the same task at once (the user re-runs "many times" — a stability
  report over a whole series may matter more than a pairwise diff)?
- What is a "step" for alignment: a user prompt / turn, a tool call, a subagent, a skill invocation?
- How are runs of "the same task" recognised: the same first prompt, a user-chosen label/tag, or
  only by manual selection?
- Should the comparison (or a series report) be exportable, so it can replace the user's current
  custom report?
- Is cost needed next to tokens, and per model?

## Notes

<!-- Append timestamped notes here as work progresses -->
