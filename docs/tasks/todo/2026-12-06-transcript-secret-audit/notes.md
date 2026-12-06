---
type: "Note"
title: "Secret Leak Audit in Session Transcripts — notes"
description: "Evidence trail for the secret leak audit task: PoC measurements and the real-session observation behind FR-6 and FR-9."
---

# Notes: Secret Leak Audit in Session Transcripts

## 2026-12-07 — Evidence (moved from requirements.md)

PoC `docs/pocs/2026-12-06-2022-transcript-secret-scan/` — 3 159 transcripts / 3.1 GB in
30–43 s (secretlint part ≈ 245 MB/s, one `lintSource` call per transcript with an offset map back to
each field); source attribution and fingerprint travel ("read from file → sent into MCP") verified on
a fixture; gaps of `rule-preset-recommend` v13.1.0 listed there. A real session with an Atlassian
token in `pat.key` showed (a) handling a secret file is not a finding when only metadata reaches the
transcript, (b) the real risk was the key file staged in git — visible only from git context.
