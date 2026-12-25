---
type: "Task Notes"
title: "Notes: Team Repository Link Limited to Sessions by Tag"
description: "Background moved out of requirements.md: the original request and the owner's first reaction."
---

# Notes: Team Repository Link Limited to Sessions by Tag

## 2026-12-25: original request (moved from the requirements Description)

Raw idea, from a colleague's request: a team-repo link may carry a session tag selector (`key=value`
from `OTEL_RESOURCE_ATTRIBUTES` session tags, e.g. `env=stand`), so the team sees only the matching
sessions of that repository. The allow / deny rules in `requirements.md` (FR-1 to FR-3) replaced this
single selector.

Owner's concern: sounds interesting but fragile (the tag is set per machine in
`.claude/settings.local.json`, sessions without the tag, a tag that changes mid-session, OTEL not
reaching the server, untagged history) — needs a short discussion with the requester before design.
