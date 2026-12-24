# Changelog

What changed in each version of Log Hub is in its release notes:
[github.com/DataArt/artisyn-log-hub/releases](https://github.com/DataArt/artisyn-log-hub/releases).

Each release also carries the same notes as a `CHANGES.md` file next to its downloads, so you can
keep them with an offline installation.

## Recent features

- **Very large transcripts** — logs are processed, stored and shown in blocks, so a small server takes
  a transcript of several hundred megabytes, and the Logs tab shows it while it loads. Stored logs
  move to blocks in the background after the upgrade: back up first and check the free disk space.
  See [Upgrade to block storage](server-configuration.md#upgrade-to-block-storage).
- **Access tokens and a documented API** — read your Log Hub data from scripts with a personal access
  token that can only read. The API reference is part of the server. A new skill of the hook lets
  Claude Code answer questions about your data. Off until an admin turns it on. See
  [Access tokens and the API](access-tokens.md) and [Manage access tokens](access-tokens-admin.md).
- **M2M API** — a larger platform can manage users, teams, API keys, repositories and their settings
  with one token. It is off until you configure a token; admins get the **M2M** page with a switch
  and a log. See [Connect a larger platform](m2m-api.md).
- **Budgets and spend forecasts** — set a daily, weekly or monthly budget for a repository, a team
  repository or a whole team; the new **Spend** tab shows the spend against it, the forecast,
  anomaly days, cost slices and costly sessions; threshold notices arrive in the bell, a banner
  and, with SMTP, by email. Analytics gets the **Budget Burn** view and Reports the **Budget**
  report. See [Budgets](budgets.md).
