# Profiling mode that finds wasteful operations

- A new debugging mode, off by default and turned on with `LOGHUB_PROFILING=1`, finds repeated database queries, repeated file reads, repeated browser requests, repeated walks over a session log and background jobs that do the same work again without a result.
- While the mode is on, administrators see the findings in a new Profiling tab. They hold no session data and are kept on the server for 14 days.
