/**
 * own-stand.ts — a stand a scenario starts for itself, next to the runner's: with its own env values
 * and with restarts on the same schema and port, for behaviour that belongs to the server's start
 * (an env variable missing, malformed or changed; a setting that must survive a restart).
 *
 * It is the same server build as the runner's stand (STAND_ENTRY), run by the same code
 * (scripts/scenarios/stand.mjs) in this Playwright worker. Always `stop()` it in a fixture teardown;
 * when the worker is killed before that, the runner ends it together with its own stand.
 */
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { test as base } from '../fixtures';
import { MODES, type StandMode } from '../modes';
import { REPO_ROOT } from './hook-process';

/** Env values on top of those of the mode (tests/scenarios/modes.ts); null unsets a variable. */
export type StandEnvOverrides = Record<string, string | null>;

/** What this file uses of the object `startStand` returns. */
interface RunningStand {
  url: string;
  schema: string;
  runDir: string;
  logFile: string;
  coverageDir: string | null;
}

interface StandModule {
  startStand(options: {
    mode: StandMode;
    extraEnv: StandEnvOverrides;
    ownerRunDir: string;
    standDir: string;
    entryFile: string;
    coverage: boolean;
    heapMb?: number;
  }): Promise<RunningStand>;
  killStand(stand: RunningStand): Promise<void>;
  restartStand(stand: RunningStand, options: { extraEnv?: StandEnvOverrides }): Promise<void>;
  stopStand(stand: RunningStand): Promise<void>;
}

export interface OwnStandOptions {
  /** V8 heap limit of the server process and of its extraction thread, in MB. */
  heapMb?: number;
}

export interface OwnStand {
  url: string;
  schema: string;
  runDir: string;
  /** Everything the server has printed since the first start. */
  readLog(): string;
  /**
   * Starts the server again on the same data and address. `env` replaces the values given before;
   * without it they stay. Rejects with the end of the server's log when the server does not start;
   * it can then be restarted with other values.
   */
  restart(env?: StandEnvOverrides): Promise<void>;
  /** Kills the server, as a crash would. Its data stays; `restart` starts it again. */
  kill(): Promise<void>;
  /** Ends the server and drops its schema. */
  stop(): Promise<void>;
}

function runnerEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set — run the scenario suite through npm run test:scenarios.`);
  return value;
}

/** Moves the coverage profiles of a stopped stand to those of the runner's stand, which reports them. */
function handOverCoverage(coverageDir: string, runnerCoverageDir: string): void {
  const profiles = path.join(coverageDir, 'v8');
  for (const name of fs.readdirSync(profiles)) {
    fs.copyFileSync(path.join(profiles, name), path.join(runnerCoverageDir, 'v8', name));
  }
  fs.rmSync(coverageDir, { recursive: true, force: true });
}

export async function startOwnStand(
  mode: StandMode,
  env: StandEnvOverrides = {},
  { heapMb }: OwnStandOptions = {},
): Promise<OwnStand> {
  const entry = runnerEnv('STAND_ENTRY');
  const runnerCoverageDir = process.env.STAND_COVERAGE_DIR ?? '';
  // A computed specifier: the module is plain JavaScript without types.
  const moduleUrl = pathToFileURL(path.join(REPO_ROOT, 'scripts', 'scenarios', 'stand.mjs')).href;
  const stands: StandModule = await import(moduleUrl);
  const stand = await stands.startStand({
    mode,
    extraEnv: env,
    ownerRunDir: runnerEnv('STAND_RUN_DIR'),
    standDir: path.dirname(entry),
    entryFile: path.basename(entry),
    coverage: runnerCoverageDir !== '',
    heapMb,
  });
  return {
    url: stand.url,
    schema: stand.schema,
    runDir: stand.runDir,
    readLog: () => fs.readFileSync(stand.logFile, 'utf8'),
    restart: (extraEnv) => stands.restartStand(stand, { extraEnv }),
    kill: () => stands.killStand(stand),
    async stop() {
      await stands.stopStand(stand);
      if (stand.coverageDir) handOverCoverage(stand.coverageDir, runnerCoverageDir);
    },
  };
}

/**
 * `test` with a stand of its own per worker: every fixture (`db`, `api`, `users`, `page`) works on
 * it, and `ownStand` restarts it. For the modes without an identity provider.
 */
export function ownStandTest(mode: 'a' | 'b' | 'c', env: StandEnvOverrides = {}, options: OwnStandOptions = {}) {
  return base.extend<object, { ownStand: OwnStand }>({
    ownStand: [
      async ({}, use) => {
        const own = await startOwnStand(mode, env, options);
        try {
          await use(own);
        } finally {
          await own.stop();
        }
      },
      { scope: 'worker', timeout: 180_000 },
    ],
    stand: [
      async ({ ownStand }, use) => {
        await use({
          url: ownStand.url,
          mode,
          authMode: MODES[mode].authMode,
          schema: ownStand.schema,
          runDir: ownStand.runDir,
          adminEmail: '',
          oidc: null,
        });
      },
      { scope: 'worker' },
    ],
    baseURL: async ({ stand }, use) => {
      await use(stand.url);
    },
  });
}
