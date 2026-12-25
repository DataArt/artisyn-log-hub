---
type: "Reference"
title: "Product Design Principles"
description: "Cross-cutting product rules every feature follows: show, don't limit — non-breaking anti-patterns are surfaced, not silently capped; observe, don't block — Log Hub never blocks the agent, containment is a sandbox outside it; not a patch advisor — Log Hub does not warn about security patches of Claude Code, Node.js, the OS or other user software."
tags: ["principles", "product", "ux", "limits", "sandbox", "security", "cve"]
generated:
  by: "claude-opus-5-6"
  at: "2026-12-25T18:00:00+04:00"
---

# Product Design Principles

Rules that apply to every feature. Read before designing limits, caps, validation or filtering of
user-provided data.

## 1. Show, don't limit

If the user does something that is an anti-pattern but does not break Log Hub — too many tags, a
volatile value used as a label, a noisy config, an unusually large session — Log Hub **does not
silently cap, drop or hide it. It shows it**, with a warning that says what is wrong and how to fix
it at the source.

Why: Log Hub exists to make what happens in AI sessions visible. A tight cap hides exactly the
misconfiguration the user needs to see; the data just looks "a bit short" and nobody learns why.
A warning turns the anti-pattern into something the user can act on.

How to apply:

- **Hard limits only as breakage guards.** A limit is legitimate when exceeding it would break
  storage, an index, a request or the UI (a btree row-size limit, a runaway writer). Set it far
  above any honest use (orders of magnitude, not "a comfortable number"), and say in the code /
  requirements that it is a guard, not a cleanliness rule.
- **When a guard does trigger, say so.** Hitting a limit is itself shown to the user ("only the
  first N stored"), never silent.
- **Detect the anti-pattern, don't prevent it.** Add a cheap read-time check (e.g. "this key has
  > 10 values in one session — looks like a changing value") and surface it where the user looks
  at the data.
- **The warning names the fix**, in the user's terms (which setting / file / env var to change).

Example: session tags (task `2026-11-24-otel-session-tags`) — the per-session cap is 500 pairs as a
runaway guard; a key with many values in one session is flagged as noisy in the session header and
the pickers, instead of the originally proposed cap of 20.

## 2. Observe, don't block

Log Hub **never blocks, denies or rewrites** what an agent does. The hook only observes: no
`PreToolUse` deny, no `permissionDecision`, no masking of tool arguments before a call runs. Budgets
follow the same rule — crossing one sends a notice, never a stop.

Why (owner decision, 2026-12-07): a guard that runs **inside** the agent's own loop is advisory at
best. It sees the call the agent chose to show it — a script launch, not the commands inside the
script; `echo … | bash`, an alias, a variable or a generated file all slip past a pattern rule. An
agent that "wants" to get around it, or simply finds another route to the same goal, will. Real
containment has to sit **outside** the agent: a sandbox / container, an isolated workspace, scoped
credentials and least-privilege access, network policy — and Claude Code's own permission system for
what it can enforce. Log Hub's job is to make what happened visible and analysable, so those outer
boundaries can be designed and tuned from evidence.

How to apply:

- **Do not add blocking guards to the hook** (deny packs, pre-execution secret masking, "dangerous
  command" interception), not even opt-in, without an explicit owner decision that revisits this
  principle.
- **Detect and report instead.** Risky actions, leaked secrets, destructive commands are found and
  shown after the fact (e.g. the transcript secret audit), with a pointer to the outer control that
  would prevent them.
- **In competitive analysis, a competitor's blocking feature is "out of scope by design", not a
  gap** (example: Grafana agento11y guards, 2026-12-07).
- User-facing wording: the site's Questions page, "Does it stop anything?".

## 3. Not a patch advisor

Log Hub **does not warn users about security patches or vulnerabilities in the software on their
machines**: Claude Code, Node.js, the operating system, and so on. It keeps no table of CVEs and does
not match session versions against one.

Why (owner decision, 2026-12-25): tracking vulnerabilities and rolling out patches is the job of the
vendor's update channel and of the organisation's patch management and vulnerability scanners. It is
not a function of Log Hub, which makes AI sessions visible.

How to apply:

- **Do not add CVE or "update urgently" warnings** for third-party software to the UI, the reports or
  the hook. Dropped on this ground: the warning about CVE-2026-88968 in Claude Code (part B of task
  `2026-12-01-sec-fixes-cc-cve-warning`, GH-185).
- **Log Hub's own dependencies are a different matter.** Vulnerabilities in what Log Hub ships are
  fixed in Log Hub, and its CI scans keep looking for them.
- **The Claude Code version is the limit: check it, but go no deeper.** The "Outdated Claude Code
  version" finding and the "Claude Code Version Usage" report stay. They compare a session's version
  with the published releases and make no security claim
  ([Claude Code Version Check](../knowledgebase/claude-version-check.md)).
- **Older than this decision:** the hook and the installer warn about an end-of-life or unpatched
  Node.js ([Node Version Check](../knowledgebase/algorithms/node-version-check.md)). The decision did
  not say whether that warning stays; do not take it as a precedent for new ones.
