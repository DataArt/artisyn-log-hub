---
type: "Schema Reference"
title: "DB Schema - Code Location and Structure"
description: "Drizzle schema location, DI wiring, how to add a table (hand-written SQL migration with COMMENT ON, then npm run db:state), never `drizzle-kit generate`, and Drizzle limitations."
tags:
  - database
  - drizzle
generated: { by: "claude-code", at: "2026-12-23T18:00:00+04:00" }
---

# DB Schema — Code Location and Structure

**First stop for a table or column name: [`db_state.sql`](db_state.sql)** (generated DDL with
table and column comments). Grep it before writing a query or a review finding that names a
column — do not guess (`sessions` has no `created_at`, for example), and do not query
`information_schema`. The schema code is `server/src/database/schema/index.ts` — not
`server/src/db/…` or `server/src/database/schema.ts`.

## Source of truth

All table and enum definitions live in a single file:

```
server/src/database/schema/index.ts
```

This is a **Drizzle ORM** schema using `drizzle-orm/pg-core`. There are no entity classes, decorators, or separate model files — everything is in that one file.

## How it is wired up

`DatabaseModule` (`server/src/database/database.module.ts`) imports `* as schema` from `./schema/index` and passes it to `drizzle(pool, { schema })`. This makes all tables available for type-safe queries via the `DRIZZLE` injection token (type alias `DrizzleDb`).

Inject the DB in any service:

```ts
constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}
```

`DRIZZLE` and `PG_POOL` constants are in `server/src/database/database.constants.ts`.

### Ambient transaction

`runInTransaction(fn)` (`server/src/database/ambient-transaction.ts`) runs `fn` with every injected
`DRIZZLE` handle inside one transaction, with no `tx` parameter. A service's own `this.db.transaction`
becomes a savepoint, a nested `runInTransaction` too. Code that uses `PG_POOL` directly stays outside.

- Work that must not run before the commit goes through `afterCommit(fn)`: background kicks, cache
  invalidation, log lines. Outside a transaction it runs at once; a rollback drops it. Fire-and-forget
  work started directly would run on the transaction's connection and see uncommitted rows.
- Inside a transaction `afterCommit` only registers the work and resolves at once.
  `runInTransaction` awaits all of it after the commit, in order, before it returns; a failing step is
  logged and does not fail the call. A nested `runInTransaction` hands its work to the outer one.
- Today only the M2M API (`M2mWriteService.run`, so a change and its `m2m_log` row commit together),
  its switch and the API-key rotation open one. A service they call must follow the `afterCommit` rule.
- After a failed statement PostgreSQL refuses every further query of the transaction. Read what an
  error answer needs before the insert, or after the rollback.
- Recognise a unique violation with `isUniqueViolation` (`server/src/database/unique-violation.ts`):
  Drizzle puts the SQLSTATE in `err.cause.code`.

## What the schema file exports

The file exports every `pgTable`, the `pgEnum`s and the jsonb column types. For the
current tables, columns, keys, indexes and per-table comments read the generated
[`db_state.sql`](db_state.sql); for cross-table behaviour read [db-tables.md](db-tables.md).

## Adding or changing a table

1. Edit `server/src/database/schema/index.ts`.
2. **Hand-write** a new migration SQL file in `server/drizzle/migrations/` (pattern: `NNNN_<short-description>.sql`) and register it in `meta/_journal.json`. See "Do not run `drizzle-kit generate`" below — do not let it write this file for you.
3. Run `npm run migrations:lock` (from `server/`) to append the new migration's row to `meta/migrations.lock.json`, then `npm run migrate` to apply. Never edit an already committed migration — the pre-commit hook, `npm run test:scripts` and the startup check (below) reject it.
4. Give a new table a `COMMENT ON TABLE` (and non-obvious columns a `COMMENT ON COLUMN`) in the same migration.
5. After the new migration is applied to the dev DB, follow the `db-state-update` skill (`.claude/skills/db-state-update/`): run `npm run db:state` and commit the regenerated `docs/knowledgebase/db_state.sql`; update `db-tables.md` only when a cross-table rule changes.

Do **not** rely on Drizzle's `push` command in production — only SQL migration files are applied on startup.

### How migrations run at startup

`initializeDatabase()` (`server/src/database/database-init.ts`) is the single entry point for database setup.
`server/src/main.ts` awaits it **before** `NestFactory.create()`, the contract suite's global setup
(`server/test/contract/setup/global-setup.ts`) awaits it before compiling its test module, and `npm run migrate`
(`server/src/database/migrate.ts`) calls the same function. Because no Nest provider exists yet while it runs, no
scheduler, timer or `onModuleInit` hook can query a half-migrated schema.

In order, it validates the migration files and checks each one against its row in
`meta/migrations.lock.json` (`verifyMigrationFilesAgainstLock`, `server/src/database/migration-lock-check.ts`),
optionally resets the schema (`migrate:reset`, refused in production), then, under a Postgres advisory lock
(`pg_advisory_lock(MIGRATION_LOCK_KEY)`), checks that every row of `__drizzle_migrations` maps by `created_at` to a
journal entry whose `acceptedHashes` contain its hash (`verifyAppliedMigrations`) — drizzle itself never re-checks
applied hashes — and runs the migrations. A mismatch throws and the server does not start; there is no bypass.
When several cluster workers start at once, exactly one migrates and the others wait for the lock and then find
nothing left to apply. `SESSION_SECRET` resolution runs under the same lock, so all workers agree on one value.

Rules that follow from this:

- A new startup-time schema or data step goes **inside `initializeDatabase()`** as another sequential step, not in
  a Nest lifecycle hook, which runs after providers are constructed.
- A new entry point other than `main.ts` that boots `AppModule` must call `initializeDatabase()` first, or it runs
  against an unmigrated database.

### Do not run `drizzle-kit generate` — write migrations by hand

Every migration in this repo (`0001` through the latest) is **hand-written plain SQL** — uppercase keywords, unquoted identifiers, `CREATE TABLE/INDEX IF NOT EXISTS` guards (see any file in `server/drizzle/migrations/`, e.g. `0029_team_session_visibility_setting.sql` or `0037_export_import_jobs_fk_indexes.sql`). Nobody runs `npx drizzle-kit generate` as part of the normal workflow, and **running it will produce a broken migration**:

- `drizzle-kit generate` doesn't read your migration `.sql` files or the live database. It diffs the current `schema/index.ts` against the **most recent** `meta/NNNN_snapshot.json` file, then writes SQL for the delta plus a new snapshot.
- Only `meta/0000_snapshot.json` and `meta/_journal.json` are committed to git (verify with `git ls-files server/drizzle/migrations/meta/`) — snapshots `0001` onward were never generated/committed, because nobody has used `generate` to author a migration.
- With no `003X_snapshot.json` to diff against, `generate` falls back to `0000_snapshot.json` — the schema state *before any migration ever ran*. It then treats every table that exists today as new and emits `CREATE TABLE` for all of them (checkable: the generated snapshot's `prevId` field will match `0000_snapshot.json`'s `id`, not the true prior state).
- Applying that output would fail against a real database (tables already exist) or, if it didn't fail cleanly, would be destructive.

**If you (or an agent) accidentally run `generate` and see it emit far more than your intended change:** discard the generated `.sql` and `meta/00XX_snapshot.json`, then hand-write the migration yourself, mirroring the style of a recent migration file. Add the journal entry by hand too — copy the shape of the preceding entry in `meta/_journal.json`, bump `idx`, use any later `when` timestamp, and set `tag` to the new file's basename (without `.sql`).

This is a known repo-level gap (not something fixed by writing one more migration correctly) — the snapshot chain will keep producing this failure for anyone who tries `generate` until someone deliberately reconstructs and commits a full, continuous snapshot chain (or the team commits to always hand-writing, making `generate` permanently unnecessary).

## Drizzle limitations to know

**Partial unique indexes** — conditional indexes (`WHERE status = 'pending'`, or `WHERE team_id IS NOT NULL` / `WHERE user_id IS NOT NULL`) cannot be expressed in Drizzle's TypeScript DSL. They must be written as raw SQL in a migration file. `invitations`, `repoConfig`, and `sessionFileStats` each have such an index; each is noted with a comment directly above its table definition in `schema/index.ts` (not a single note at the bottom of the file).

**NEVER use `CREATE INDEX CONCURRENTLY` in migration files.** Drizzle's `migrate()` wraps every migration file in a `BEGIN/COMMIT` transaction. PostgreSQL forbids `CONCURRENTLY` inside any transaction block (error code `25001`) — this crashes the server on startup with a `DrizzleQueryError`. Always use `CREATE INDEX IF NOT EXISTS` (no `CONCURRENTLY`).
