---
name: profiling-probe-check
description: "ALWAYS before a push, next to the changelog skill: checks in a subagent that the profiling probe still finds every part of the server it measures, by running scenario S-PROF-01 on the built stand, and names the missing units."
---

The probe of the profiling mode (`server/profiling/probe.cjs`) patches the server's classes by name
inside the built bundle. A renamed job method, a new job or a changed bundler switches a part of it off
without any error in the product. S-PROF-01 is what notices it. Background:
`docs/knowledgebase/profiling-mode.md`.

## Steps

1. **Start one subagent** (Agent tool, `general-purpose`) and wait for it. No build, contract, scenario
   or e2e run may be in progress at the same time. Its prompt:

   > In the repo root `<path>` run this command once, in the foreground, with a timeout of 600000 ms:
   > `npm run test:scenarios -- --mode a --only scenarios --grep "@S-PROF-01"`
   > Do not add `--dev` or `--skip-build`: the built bundle is what is checked. Judge by the exit code. Change no
   > file. Answer with one of:
   > - `OK` — exit code 0, and the output says that 1 test passed;
   > - `MISSING` — step 2 failed with a list: every `not patched: …` and `did not run: …` line, word
   >   for word;
   > - `FAILED` — any other failed step: its name and the error message;
   > - `NOT RUN` — exit code 2, a failed stand build or no test found: the message.

2. **Act on the answer:**
   - `OK` — go on with the push and say so in one line.
   - `MISSING` — do not push. Tell the user which units are missing. The usual fix is the entry in
     `server/profiling/units.cjs`:

     | Line | Meaning |
     |---|---|
     | `not patched: job <name>: <Class>.<method> not found` | the class or method was renamed: correct the entry in `JOBS` |
     | `not patched: job <name>: not in units.cjs` | a new job: add it, see "Add a job" in the KB article |
     | `not patched: upload: …` | the method that processes an upload was renamed: correct `UPLOAD` |
     | `not patched: pg`, `SchedulerRegistry`, `ExtractionThread`, `module loader of the bundle` | a library, a class or ncc changed: fix `probe.cjs` |
     | `did not run: <unit>` | it was found but not recorded: the job no longer runs on a stand, or its method is no longer the one that runs |

     After the fix run this skill again. Never remove an entry only to make the check pass.
   - `FAILED` or `NOT RUN` — do not push. Show the message; a missing Postgres or browser comes with
     the command that fixes it. Only the user can decide to push without the check.
