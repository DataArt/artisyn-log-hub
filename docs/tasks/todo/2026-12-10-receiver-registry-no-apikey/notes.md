# Notes — Receiver Registry Without the API Key

## 2026-12-10 — moved from requirements.md

Original raw idea:

> Hook: stop persisting the Log Hub API key outside the repo config. The shared OTEL receiver
> writes each session's realtime target {serverUrl, apiKey} in plain text to
> ~/.artisyn/otel/registry.json; an agent read that file and the key landed in the session
> transcript, which was uploaded to Log Hub (user report). Fix: the receiver persists a path
> to the repo config holding the key instead of the key itself (refreshed on every register / hook
> interaction, in case the repo folder moved), and resolves the key from that config when it needs
> it; the installer adds Claude Code Read deny rules for the key files (log-hub.local.json,
> registry.json). Out of scope: redacting keys from transcripts, encryption at rest, per-machine
> server keys.

Owner-decision log (each decision is now stated in requirements.md):

- **2026-12-10:** Out of scope by owner decision: redacting keys from transcripts before upload
  (would have to be systemic, for every kind of key — maybe later), encryption at rest, per-machine
  scoped server keys. Read deny rules do not stop an agent's `Bash` `cat`; they only cover the
  `Read` tool.
- **2026-12-10:** Owner decision: the tracked `.artisyn/config/log-hub.json` gets no deny rule
  and is not touched. The new hook stops sending `realtime.apiKey` to the receiver; an older
  receiver is replaced on install / update instead (FR-8), losing in-flight OTEL records is fine.
- **2026-12-10:** Owner decision: a new-hook `SessionStart` replaces an older shared receiver
  (FR-8), because old hooks keep spawning their own older copy; the hook re-adds the deny rules on
  every `SessionStart` — there is no reason to remove them.
- `normalizeRealtime` in the previous-release receiver was verified to drop unknown realtime
  fields, so a register carrying `keyPath` is not rejected.
