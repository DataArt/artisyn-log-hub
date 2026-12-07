# Secret audit: one place per scope

- The team's secret counts over all its repositories moved to a new **Team → Secrets** tab; a repository's **Secrets** tab now shows only that repository, also inside a team, and links to the team totals.
- Repository **Settings → Secret files** is now **Settings → Secrets** (visibility, files Claude must not read, key formats). The repository owner edits it from a team's view of the repository too, not only from My Repos.
- A repository can have its own **key formats** (regexes with the team patterns' save check, severity and time limit), including a personal repository outside any team; only the regex is stored, never a key. The team patterns that also apply are listed read-only next to them.
