# Sizing guide, memory-aware worker count, self-clearing upload warnings

- The server now picks its number of worker processes from memory as well as CPUs (one per
  512 MiB at most), so a 1 GB machine runs one worker instead of swapping; `LOGHUB_WORKERS` sets
  it outright. New help page "Sizing the server" with load-test results and recommendations.
- A failed upload no longer keeps the hook's "broken upload" recommendation on forever: once the
  same file arrives again successfully, the failure and its warning are cleared automatically.
- Hook 3.5.1 no longer warns on every session that the server is plain `http://` (the installer
  still says so once at install time; `requireHttps` still refuses it).
- A request body that is not valid JSON gets a plain "Malformed JSON body" error instead of the
  parser's internal message.
- New `scripts/load-test/` tool simulates real developers and viewers against a running Log Hub
  for capacity planning.
