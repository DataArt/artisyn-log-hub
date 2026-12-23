import { AsyncLocalStorage } from 'async_hooks';
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DrizzleDb } from './database.module';

type DeferredWork = () => void | Promise<void>;

interface AmbientTransaction {
  tx: DrizzleDb;
  /** The transaction this one is a savepoint of. */
  parent: AmbientTransaction | undefined;
  deferred: DeferredWork[];
  /** Set once `fn` has settled: whatever still runs in this context must not use `tx`. */
  finished: boolean;
}

const storage = new AsyncLocalStorage<AmbientTransaction>();
const logger = new Logger('AmbientTransaction');

/** The pool-backed handle `runInTransaction` opens its transactions on. */
let poolDb: DrizzleDb | null = null;

function activeTransaction(): AmbientTransaction | undefined {
  let current = storage.getStore();
  while (current?.finished) current = current.parent;
  return current;
}

/**
 * Wraps the pool-backed Drizzle handle into the one services inject. Every property is read from
 * the transaction of the surrounding `runInTransaction`, else from the pool, so a service that
 * holds `this.db` joins the transaction without a `tx` parameter; its own `this.db.transaction`
 * then becomes a savepoint (and its isolation settings are ignored).
 */
export function createAmbientDb(base: DrizzleDb): DrizzleDb {
  poolDb = base;
  return new Proxy(base, {
    get(target, prop): unknown {
      const source = activeTransaction()?.tx ?? target;
      const value: unknown = Reflect.get(source, prop, source);
      // Bound, so a query builder keeps the handle it was created on.
      return typeof value === 'function' && prop !== 'constructor'
        ? value.bind(source)
        : value;
    },
  });
}

/**
 * Runs `fn` with every injected Drizzle handle inside one transaction, commits, then awaits the
 * work registered with `afterCommit`, in order, before it returns. An error from `fn` rolls
 * everything back, drops the deferred work and is rethrown. A failing deferred step is only
 * logged: the change is already stored.
 *
 * After a failed statement PostgreSQL refuses every further query of the transaction, so a unique
 * violation caught outside a savepoint still fails the whole call.
 *
 * A nested call is a savepoint of the outer one and hands its deferred work to it.
 */
export async function runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
  const parent = activeTransaction();
  const db = parent?.tx ?? poolDb;
  if (db === null) throw new Error('The database module is not initialised');

  const deferred: DeferredWork[] = [];
  const result = await db.transaction(async (tx) => {
    const current: AmbientTransaction = {
      tx,
      parent,
      deferred,
      finished: false,
    };
    let value: T;
    try {
      value = await storage.run(current, fn);
    } finally {
      current.finished = true;
    }
    // COMMIT of an aborted transaction is a silent ROLLBACK. When `fn` swallowed a failed
    // statement this query fails, so the lost change is reported instead.
    await tx.execute(sql`SELECT 1`);
    return value;
  });

  if (parent !== undefined) {
    parent.deferred.push(...deferred);
    return result;
  }
  for (const work of deferred) {
    try {
      await work();
    } catch (err) {
      logger.error(
        `After-commit step failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : undefined,
      );
    }
  }
  return result;
}

/**
 * For work that must not happen before the change is stored: background kicks, cache
 * invalidation, log lines. Outside `runInTransaction` it runs `fn` at once and its errors reach
 * the caller. Inside, it only registers `fn` and resolves; `fn` then runs on the pool after the
 * commit, or never on a rollback.
 */
export async function afterCommit(fn: DeferredWork): Promise<void> {
  const current = activeTransaction();
  if (current !== undefined) {
    current.deferred.push(fn);
    return;
  }
  await fn();
}
