# Work Hub 0.1.0-alpha.2: dependencies updated

- Work Hub's web UI, server libraries and container images moved to current versions. This closes known vulnerabilities in the mail, JSON and URL libraries.
- New workspaces get Claude Code 2.1.352, and the git proxy moved from Alpine 3.20 to 3.25. Work Hub builds the new images on its first start after the update, which needs the network once.
