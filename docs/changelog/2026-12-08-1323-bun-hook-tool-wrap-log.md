# Bun 1.4.5; hook names the tools it does not wrap

- Bun is pinned to 1.4.5 (CI workflows, the runtime and dev Dockerfiles, Work Hub's image): 1.4.5 fixes a use-after-free in HTTP/3 header decoding.
- Hook 3.6.1: when the monitored-tools list contains a tool the hook will never wrap, the session's `hook.log` line now says which one and why, e.g. `not wrapped: git (denylisted: agent), CURL (duplicate)`, instead of only "no monitored tools".
