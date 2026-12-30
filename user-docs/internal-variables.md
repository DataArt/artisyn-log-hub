# Internal variables (do not change)

The server also reads a few environment variables that are **not settings**. Log Hub's own tests set
some of them; the server, its Docker image or the install kit set the others. They are listed here
only so that you know they exist and can recognise them in a configuration review.

**Do not set or change any of them on a real server.** Leave the first group unset. The one exception
is the [profiling mode](#profiling-mode), which is safe to turn on for a while. The variables
you may change are in [Server settings](server-configuration.md).

## Only for Log Hub's own tests

None of these belongs in the `.env` of an installation. If you find one there, remove the line and
restart the app (`docker compose up -d`). If it was `E2E_DB_SCHEMA`, make a backup first: data
recorded while it was set may be in that other schema.

| Variable | What it does | What happens on a real server |
|---|---|---|
| `E2E_DB_SCHEMA` | Makes the server work in a separate database schema, so that a test run does not touch other data. | The server does not use your existing data: it looks empty or does not start. |
| `SKIP_ENV_LOCAL` | `1` makes the server ignore a developer's `.env.local` file. | Settings from such a file, sign-in mode included, silently stop applying. A release install has no such file. |
| `SESSION_COST_RECOMPUTE_INLINE` | `true` makes a model price change wait until all affected session costs are recalculated. | Saving a price can take very long, and the recalculation no longer gives way to normal load. |
| `TEAM_REPO_RECOMPUTE_INLINE` | `true` makes adding a repository to a team, or changing its session rules, wait for the recalculation of the team figures. | These actions can take very long. |
| `PAT_USAGE_FLUSH_INTERVAL_MS` | Shortens the time (30 seconds) after which the use of access tokens is written to the database. | More database writes, no benefit. |

## Set by the server, the image or the install kit

These have a value on a running server. Leave it as it is.

| Variable | Set by | What it is for |
|---|---|---|
| `NODE_APP_INSTANCE` | the server | Number of each worker process, used in log file names and in the system information. |
| `CLUSTER_MODE` | the image | Starts the main process that runs the worker processes. |
| `PGDATA` | `docker-compose.yml` | Folder of the database files inside the database container. With another value the database starts empty. |
| `UPLOAD_QUEUE_DIR`, `EXPORT_IMPORT_DIR` | not set; the defaults match the folders mounted in `docker-compose.yml` | Folders of waiting uploads and of export and import files. With another value the files land inside the container and are lost when it is recreated. |
| `DB_USER`, `DB_PASSWORD` | not set in a release install, where `DATABASE_URL` carries both | Database login of a source checkout. |

## Profiling mode

| Variable | Default | What it does |
|---|---|---|
| `LOGHUB_PROFILING` | not set = off | `1` makes the server record inefficient operations of Log Hub itself. Any other value leaves the mode off. |

The mode is for the people who develop Log Hub. You need it only when they ask you for its results.

**What it records.** Log Hub looks for wasted work in its own requests, uploads, background jobs and
session tabs: the same database query many times in one request, a file read twice, a request sent
twice, a session log processed twice, a job that repeats the same work. It writes the shape of a query
without its values, the kind of a file without its path, the address pattern of a request without ids,
and counts and times. It records no session content and no user names, and sends nothing outside your
server.

**Turn it on** in a release install: add `LOGHUB_PROFILING=1` to `.env` and run
`docker compose up -d`. To turn it off, remove the line and run the command again.

**While it is on:**

- an admin sees the results in **Admin → Profiling**; the tab is hidden while the mode is off;
- the results are also in the folder `logs/perf/`, next to the server's logs. Files older than 14 days
  are deleted while the mode is on. After you turn it off, the last files stay until you delete them;
- the server does some extra work for every request, so turn the mode off when you have the results.

**If you start the server without the image's own start command**, the variable alone does nothing. This
is the case when your deployment replaces the command with `node index.js`, or runs the server without
Docker. Load the probe yourself, from the folder that holds `index.js`:

```sh
LOGHUB_PROFILING=1 node --require ./profiling/probe.cjs index.js
```

The variable must be in the environment of the process. A `.env` file that only the server itself reads
is read too late.
