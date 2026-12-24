# Personal Access Tokens and an API for Your Own Scripts

- A user can create a personal access token and read their Log Hub data from scripts and other tools. A token only reads, and it sees what its owner sees.
- Tokens are off until an admin turns them on and allows them for a user. The admin sets the longest lifetime, sees all tokens with their usage by hour, and can revoke any of them.
- A new **API reference** page describes every route a token can read, with examples. It works offline and without signing in.
- The hook plugin (5.3.0) brings its first skill, `loghub-api`: ask Claude Code a question about your sessions, costs or tokens, and it connects to Log Hub and works out the answer.
