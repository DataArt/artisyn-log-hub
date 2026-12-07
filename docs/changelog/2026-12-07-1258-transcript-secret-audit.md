# Secret leak audit in session transcripts

- Log Hub now scans uploaded Claude Code transcripts in the background for keys, tokens,
  passwords and private keys, and shows where each one came from and where it went (prompt,
  shell, MCP call, file read). Only a mask and a fingerprint are stored, never the value.
- Every finding opens with a plain-language diagnosis — what was found, what happened to it and
  what to do — plus where it was found (e.g. `accountId · 24 hex` in a command's JSON output), so a
  likely false positive explains itself. JWTs can be decoded (issuer, audience, expiry) without
  showing the token.
- Key files staged in git are graded by risk: local-only repository (low), repository with a
  remote (critical), public remote (critical with a red banner). Visibility of GitHub / GitLab /
  Bitbucket repositories is checked in the background (can be turned off, or set by hand).
- New Secrets tab for the repository (findings, "marked OK", key files) and for each session
  (owner only, right after Summary with a red dot while a leak is open); findings are marked at
  their line in Logs, with a strip above the log while a finding is open, and a secret sent to an
  MCP server shows as a red card.
- Per-repository list of secret files (defaults to the project's `permissions.deny` `Read(...)`
  rules), team secret patterns with a test-on-save check, per-team aggregates for transparent
  teams, and a Secret scan status card on Admin › System.
- Hook 3.6.0 reports the project's `Read(...)` deny rules; user and local settings are never
  uploaded.
