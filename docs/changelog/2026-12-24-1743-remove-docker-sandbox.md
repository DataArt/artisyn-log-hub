# Docker development sandbox and project-root override removed

- The Docker sandbox for running Claude Code on this repository is gone.
- Hook 5.5.0 no longer reads the `ARTISYN_PROJECT_ROOT` environment variable: a session in a linked git worktree
  always uses the configuration of the main checkout.
