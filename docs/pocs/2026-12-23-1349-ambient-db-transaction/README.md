---
type: "PoC"
title: "One ambient Drizzle transaction around unchanged services"
description: "Can an M2M call run existing services and its log record in one transaction without passing tx through every method? Yes: the injected handle resolves to the current transaction through AsyncLocalStorage; background work has to be deferred to after the commit."
tags:
  - database
  - drizzle
  - transactions
  - m2m
generated: { by: "claude-code", at: "2026-12-23T14:00:00+04:00" }
---

# PoC: one ambient Drizzle transaction

**Task:** [2026-12-23-m2m-platform-token](../../tasks/todo/2026-12-23-m2m-platform-token/requirements.md)
(a change and its log record are committed in one transaction).

**Question:** the services an M2M call uses hold the injected `this.db` and open their own
transactions. Can they all join one outer transaction without a `tx` parameter in every method, and
what breaks?

## How to run

Needs `npm install` done in `server/` and any PostgreSQL. The script creates the schema
`poc_ambient_tx` and drops it at the end.

```
DATABASE_URL=postgresql://<user>:<password>@<host>:<port>/<db> node poc.js
```

## Result

**Yes.** The injected handle becomes a small proxy that reads every property from the current
transaction, when there is one, and from the pool otherwise. All checks pass on PostgreSQL 18.7 with
the server's `drizzle-orm` and `pg`:

- without an outer transaction nothing changes;
- a service's own `this.db.transaction` becomes a savepoint; reads through `this.db` see the
  uncommitted change, other connections do not;
- a failed log insert rolls the change back; concurrent calls do not mix.

Two things to know:

- **Fire-and-forget work must be deferred.** Work started inside keeps the transaction's handle and,
  after the commit, silently runs on a connection already returned to the pool. An `afterCommit`
  helper solves it: inside a transaction the callback waits for the commit and then uses the pool;
  outside it runs at once, as today. It is dropped on a rollback.
- **SQLSTATE is in `err.cause.code`**, not `err.code`. The unique-violation checks of
  `admin.service.ts` and `users.service.ts` look only at `err.code`, so they miss it.
