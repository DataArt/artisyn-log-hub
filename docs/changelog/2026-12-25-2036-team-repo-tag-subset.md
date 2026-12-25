# Show a team only some sessions of a repository

- A team owner or manager can limit which sessions of a linked repository the team sees, with rules over the sessions' OpenTelemetry tags, for example `env=stand and not team.name=payments`. The default policy is "allow all" or "deny all"; existing links stay "allow all".
- The rules apply to all team views: sessions, analytics, reports, spend and budgets, OTEL, Live, tool monitoring, secrets and export. Personal views do not change.
- A "Team rule" tile on the session's Summary tab shows owners and managers which rule lets the session into the team.
- The rules can also be set through the M2M API.
