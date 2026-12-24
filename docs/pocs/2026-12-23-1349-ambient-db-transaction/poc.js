// PoC: one ambient Drizzle transaction around unchanged services. See README.md.
// Usage: DATABASE_URL=postgresql://... node poc.js
// Creates the schema poc_ambient_tx in that database and drops it at the end.
const path = require('path');
const { createRequire } = require('module');
const { AsyncLocalStorage } = require('async_hooks');

const serverRequire = createRequire(path.resolve(__dirname, '../../../server/package.json'));
const { Pool } = serverRequire('pg');
const { drizzle } = serverRequire('drizzle-orm/node-postgres');
const { sql } = serverRequire('drizzle-orm');

const SCHEMA = 'poc_ambient_tx';
const results = [];
function check(name, ok, detail) {
  results.push(ok);
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}\n`);
}

// --- the mechanism under test -------------------------------------------------------------------
const storage = new AsyncLocalStorage();

/** The injected handle: every property is read from the current transaction, else from the pool. */
function ambientDb(base) {
  return new Proxy(base, {
    get(target, prop) {
      const current = storage.getStore() ? storage.getStore().tx : target;
      const value = Reflect.get(current, prop, current);
      return typeof value === 'function' ? value.bind(current) : value;
    },
  });
}

async function runInTransaction(base, fn) {
  const callbacks = [];
  const result = await base.transaction((tx) => storage.run({ tx, callbacks }, fn));
  for (const cb of callbacks) await cb(); // outside storage.run: the callbacks see the pool
  return result;
}

/** Inside an ambient transaction: after its commit. Outside: right now, as today. */
function afterCommit(cb) {
  const store = storage.getStore();
  if (store) {
    store.callbacks.push(cb);
    return undefined;
  }
  return cb();
}

// --- stand-ins for existing services: a singleton with this.db and its own transactions ----------
class TeamsService {
  constructor(db) {
    this.db = db;
    this.background = [];
  }

  async createTeam(name) {
    const id = await this.db.transaction(async (tx) =>
      (await tx.execute(sql`INSERT INTO teams (name) VALUES (${name}) RETURNING id`)).rows[0].id);
    await this.audit(this.db, id); // a helper given this.db after the service's own transaction
    return id;
  }

  async audit(db, teamId) {
    await db.execute(sql`INSERT INTO audit (team_id) VALUES (${teamId})`);
  }

  async count() {
    return Number((await this.db.execute(sql`SELECT count(*) AS n FROM teams`)).rows[0].n);
  }

  /** Fire-and-forget as SecretScanService.notify / TeamRepoRecomputeService.kick do today. */
  kick(delayMs) {
    const run = new Promise((resolve) => setTimeout(resolve, delayMs)).then(() => this.count());
    this.background.push(run.then((n) => ({ n }), (err) => ({ error: err.cause ? err.cause.message : err.message })));
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    options: `-c search_path=${SCHEMA}`,
  });
  const base = drizzle(pool);
  const db = ambientDb(base);
  const teams = new TeamsService(db);
  const log = () => db.execute(sql`INSERT INTO m2m_log (action) VALUES ('team.create')`);
  const logCount = async () => Number((await base.execute(sql`SELECT count(*) AS n FROM m2m_log`)).rows[0].n);
  try {
    await base.execute(sql.raw(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA};`));
    await base.execute(sql.raw(`CREATE TABLE teams (id serial PRIMARY KEY, name text UNIQUE);
      CREATE TABLE audit (team_id int REFERENCES teams);
      CREATE TABLE m2m_log (id serial PRIMARY KEY, action text NOT NULL)`));

    await teams.createTeam('plain');
    check('without an ambient transaction nothing changes', (await teams.count()) === 1);

    await runInTransaction(base, async () => {
      await teams.createTeam('a');
      await log();
      const outside = Number((await base.execute(sql`SELECT count(*) AS n FROM teams`)).rows[0].n);
      check('uncommitted change is visible inside, not outside', (await teams.count()) === 2 && outside === 1);
    });
    check('change and log record are committed together', (await teams.count()) === 2 && (await logCount()) === 1);

    const failed = await runInTransaction(base, async () => {
      await teams.createTeam('b');
      await db.execute(sql`INSERT INTO m2m_log (action) VALUES (NULL)`);
    }).then(() => false, () => true);
    check('a failed log insert rolls the change back', failed && (await teams.count()) === 2);

    const continued = await runInTransaction(base, async () => {
      const dup = await teams.createTeam('a').then(() => null, (err) => err);
      await teams.createTeam('c');
      return dup;
    });
    const code = continued && (continued.code || (continued.cause && continued.cause.code));
    check('a nested this.db.transaction is a savepoint', code === '23505' && (await teams.count()) === 3,
      `SQLSTATE at ${continued.code ? 'err.code' : 'err.cause.code'}`);

    await Promise.all([1, 2, 3, 4].map((i) => runInTransaction(base, async () => {
      await teams.createTeam(`p${i}`);
      if (i % 2 === 0) throw new Error('rollback');
      await log();
    }).catch(() => undefined)));
    check('concurrent requests do not mix', (await teams.count()) === 5);

    await runInTransaction(base, async () => {
      teams.kick(50);
    });
    const [leaked] = await Promise.all(teams.background.splice(0));
    process.stdout.write(`INFO  fire-and-forget work started inside, run after commit: ${JSON.stringify(leaked)}\n`);

    await runInTransaction(base, async () => {
      await teams.createTeam('d');
      afterCommit(() => teams.kick(50));
    });
    const [deferred] = await Promise.all(teams.background.splice(0));
    check('the same work through afterCommit uses the pool and sees the commit', deferred.n === 6, JSON.stringify(deferred));

    let ran = false;
    await runInTransaction(base, async () => {
      afterCommit(() => { ran = true; });
      throw new Error('rollback');
    }).catch(() => undefined);
    check('afterCommit is dropped on rollback', ran === false);
  } finally {
    await base.execute(sql.raw(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`));
    await pool.end();
  }
}

main().then(
  () => process.exit(results.every(Boolean) ? 0 : 1),
  (err) => {
    process.stderr.write(`poc error: ${err.message}\n`);
    process.exit(1);
  },
);
