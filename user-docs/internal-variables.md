# Internal variables (do not change)

The server also reads a few environment variables that are **not settings**. Log Hub's own tests set
some of them; the server, its Docker image or the install kit set the others. They are listed here
only so that you know they exist and can recognise them in a configuration review.

**Do not set or change any of them on a real server.** Leave the first group unset. The variables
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
