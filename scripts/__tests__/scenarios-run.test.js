'use strict';

// Pure logic of the scenario runner scripts/scenarios/run.mjs (impl-plan DD C7, C14): argument
// parsing, the per-mode Playwright passes (two-pass mode B) and the dev-state fingerprints.
// Nothing here starts a stand, runs Playwright or connects to Postgres.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, describe, before } = require('node:test');

let run;

before(async () => {
  run = await import('../scenarios/run.mjs');
});

describe('parseArgs', () => {
  test('defaults: every mode, scenarios, corpus and contract steps, build on', () => {
    assert.deepEqual(run.parseArgs([]), {
      modes: ['a', 'b', 'c', 'd', 'e'],
      grep: null,
      skipBuild: false,
      dev: false,
      sequential: false,
      only: ['scenarios', 'corpus', 'contract'],
    });
  });

  test('reads --mode, --grep, --skip-build, --dev, --sequential and --only in both spellings', () => {
    const opts = run.parseArgs(['--mode', 'c,a', '--grep=@S-AUTH-01', '--skip-build', '--dev', '--sequential', '--only', 'scenarios']);
    assert.deepEqual(opts, { modes: ['a', 'c'], grep: '@S-AUTH-01', skipBuild: true, dev: true, sequential: true, only: ['scenarios'] });
  });

  test('passGroups: one group per mode in order, so modes run at the same time; --sequential keeps one group', () => {
    const passes = run.standPasses({ modes: ['a', 'b', 'c'], only: ['scenarios', 'corpus'], workers: 6 });
    const labels = (groups) => groups.map((g) => g.map((p) => p.pass.label));
    assert.deepEqual(labels(run.passGroups(passes)), [['a'], ['b-main', 'b-backoff'], ['c']]);
    assert.deepEqual(labels(run.passGroups(passes, { sequential: true })), [['a', 'b-main', 'b-backoff', 'c']]);
    assert.deepEqual(run.passGroups([]), []);
    assert.deepEqual(run.passGroups([], { sequential: true }), []);
  });

  test('--dev: a part counts as ready once rebuilt after the last edit, or after the grace period without a rebuild', () => {
    const editedAt = Date.parse('2026-11-25T10:00:00Z');
    const part = (state, startedIso) => ({ state, buildStartedAt: startedIso });
    assert.equal(run.devPartReady(part('building', '2026-11-25T10:00:01Z'), editedAt, editedAt + 2000), false);
    assert.equal(run.devPartReady(part('ready', '2026-11-25T10:00:01Z'), editedAt, editedAt + 2000), true);
    assert.equal(run.devPartReady(part('ready', '2026-11-25T09:59:00Z'), editedAt, editedAt + 2000), false);
    assert.equal(run.devPartReady(part('ready', '2026-11-25T09:59:00Z'), editedAt, editedAt + run.DEV_REBUILD_GRACE_MS + 1), true);
    assert.equal(run.devPartReady(undefined, editedAt, editedAt), false);
  });

  test('the corpus step is available; an unknown step is an error', () => {
    assert.deepEqual(run.parseArgs(['--only', 'scenarios,corpus']).only, ['scenarios', 'corpus']);
    assert.deepEqual(run.parseArgs(['--only', 'corpus']).only, ['corpus']);
    assert.throws(() => run.parseArgs(['--only', 'tours']), /Unknown step/);
  });

  test('the contract step is available on its own and next to scenarios', () => {
    assert.deepEqual(run.parseArgs(['--only', 'contract']).only, ['contract']);
    assert.deepEqual(run.parseArgs(['--only=scenarios,contract']).only, ['scenarios', 'contract']);
  });

  test('rejects unknown modes, flags and missing values', () => {
    assert.deepEqual(run.parseArgs(['--mode', 'd']).modes, ['d']);
    assert.deepEqual(run.parseArgs(['--mode', 'e']).modes, ['e']);
    assert.throws(() => run.parseArgs(['--mode', 'f']), /Unknown stand mode/);
    assert.throws(() => run.parseArgs(['--verbose']), /Unknown argument/);
    assert.throws(() => run.parseArgs(['--grep']), /requires a value/);
  });
});

describe('contractCommand', () => {
  test('runs npm run test:contract in server/ with the runner DATABASE_URL', () => {
    const cmd = run.contractCommand('postgresql://u:p@db:5432/x');
    assert.equal(cmd.command, 'npm run test:contract');
    assert.equal(cmd.cwd, path.join(path.resolve(__dirname, '..', '..'), 'server'));
    assert.equal(cmd.env.DATABASE_URL, 'postgresql://u:p@db:5432/x');
  });
});

describe('resolveWorkers', () => {
  test('SCENARIOS_WORKERS wins; else 2 under a timeout scale > 1; else 6', () => {
    assert.equal(run.resolveWorkers({}), 6);
    assert.equal(run.resolveWorkers({ SCENARIOS_WORKERS: '6' }), 6);
    assert.equal(run.resolveWorkers({ SCENARIOS_WORKERS: '1', LOG_HUB_TEST_TIMEOUT_SCALE: '5' }), 1);
    assert.equal(run.resolveWorkers({ LOG_HUB_TEST_TIMEOUT_SCALE: '5' }), 2);
    assert.equal(run.resolveWorkers({ LOG_HUB_TEST_TIMEOUT_SCALE: '1' }), 6);
    assert.equal(run.resolveWorkers({ LOG_HUB_TEST_TIMEOUT_SCALE: 'abc' }), 6);
    assert.equal(run.resolveWorkers({ SCENARIOS_WORKERS: '' }), 6);
  });

  test('an invalid SCENARIOS_WORKERS is a usage error', () => {
    for (const bad of ['0', '-2', '1.5', 'four', '3x']) {
      assert.throws(() => run.resolveWorkers({ SCENARIOS_WORKERS: bad }), /SCENARIOS_WORKERS must be a positive integer/);
    }
  });
});

describe('modePasses', () => {
  const MODE_A_PARALLEL = '@S-HOOK-01 receiver realtime @mode-a';
  const MODE_A_SERIAL = '@S-ADM-01 admin panel @mode-a @mode-c @serial';

  test('mode a: one pass, a parallel invocation with N workers and two 1-worker serial ones, each on a stand of its own', () => {
    assert.deepEqual(run.modePasses('a', null, { workers: 4 }), [
      {
        label: 'a',
        standPerInvocation: true,
        invocations: [
          { label: 'a', projects: ['mode-a'], args: [], workers: 4, skipWhenEmpty: false },
          { label: 'a-serial', projects: ['mode-a-serial'], args: [], workers: 1, skipWhenEmpty: true },
          { label: 'a-serial-hook', projects: ['mode-a-serial-hook'], args: [], workers: 1, skipWhenEmpty: true },
        ],
      },
    ]);
  });

  test('mode a on a small machine: all serial tests share one stand and one worker', () => {
    const [pass] = run.modePasses('a', null, { corpus: true, workers: run.SCALED_WORKERS });
    assert.deepEqual(pass.invocations.map((i) => [i.label, i.projects, i.workers]), [
      ['a', ['mode-a', 'corpus'], 2],
      ['a-serial', ['mode-a-serial', 'corpus-serial', 'mode-a-serial-hook'], 1],
    ]);
  });

  test('mode a with corpus: both invocations add the matching corpus project', () => {
    const [pass] = run.modePasses('a', null, { corpus: true, workers: 3 });
    assert.deepEqual(pass.invocations.map((i) => [i.label, i.projects, i.workers]), [
      ['a', ['mode-a', 'corpus'], 3],
      ['a-serial', ['mode-a-serial', 'corpus-serial'], 1],
      ['a-serial-hook', ['mode-a-serial-hook'], 1],
    ]);
    assert.deepEqual(run.modePasses('c', null, { corpus: true })[0].invocations[0].projects, ['mode-c']);
  });

  test('mode a with a grep that hits only a parallel test: the serial half matches nothing (skipped)', () => {
    const [pass] = run.modePasses('a', '@S-HOOK-01', { workers: 4 });
    const [par, ser] = pass.invocations;
    assert.deepEqual(par.args, ['--grep', '@S-HOOK-01']);
    assert.equal(par.skipWhenEmpty, true);
    const serRe = new RegExp(ser.args[1]);
    assert.equal(serRe.test(MODE_A_PARALLEL), false);
    assert.equal(ser.skipWhenEmpty, true);
    assert.deepEqual(run.planInvocations(pass.invocations, [1, 0, 0]), {
      run: [par],
      rows: [{ label: 'a-serial', status: 'skipped', code: 0 }, { label: 'a-serial-hook', status: 'skipped', code: 0 }],
    });
  });

  test('mode a with a grep that hits only an @serial test: the lookahead form, the parallel half skipped', () => {
    const [pass] = run.modePasses('a', '@S-ADM-0[12]', { workers: 4 });
    const [par, ser] = pass.invocations;
    assert.deepEqual(ser.args, ['--grep', '(?=.*@serial\\b)(?=.*(?:@S-ADM-0[12]))']);
    const serRe = new RegExp(ser.args[1]);
    assert.equal(serRe.test(MODE_A_SERIAL), true);
    assert.equal(serRe.test(MODE_A_PARALLEL), false);
    assert.equal(serRe.test('@S-ADM-03 other @mode-a @serial'), false);
    assert.deepEqual(run.planInvocations(pass.invocations, [0, 1, 0]), {
      run: [ser],
      rows: [{ label: 'a', status: 'skipped', code: 0 }, { label: 'a-serial-hook', status: 'skipped', code: 0 }],
    });
  });

  test('a split pass whose grep matches nothing in either half fails as no-tests', () => {
    const [pass] = run.modePasses('a', '@S-NOPE', { workers: 4 });
    assert.deepEqual(run.planInvocations(pass.invocations, [0, 0, 0]), {
      run: [],
      rows: [
        { label: 'a', status: 'no-tests', code: 1 },
        { label: 'a-serial', status: 'skipped', code: 0 },
        { label: 'a-serial-hook', status: 'skipped', code: 0 },
      ],
    });
  });

  test('mode c: the same parallel + @serial split as mode a, each on a stand of its own', () => {
    assert.deepEqual(run.modePasses('c', 'X', { workers: 4 }), [
      {
        label: 'c',
        standPerInvocation: true,
        invocations: [
          { label: 'c', projects: ['mode-c'], args: ['--grep', 'X'], workers: 4, skipWhenEmpty: true },
          { label: 'c-serial', projects: ['mode-c-serial'], args: ['--grep', '(?=.*@serial\\b)(?=.*(?:X))'], workers: 1, skipWhenEmpty: true },
        ],
      },
    ]);
  });

  test('modes b, d, e keep a single invocation with 1 worker', () => {
    for (const mode of ['b', 'd', 'e']) {
      for (const pass of run.modePasses(mode, null, { workers: 4 })) {
        assert.equal(pass.invocations.length, 1);
        assert.equal(pass.invocations[0].workers, 1);
      }
    }
  });

  test('mode b: everything but @backoff, then only @backoff on a fresh stand', () => {
    const [main, backoff] = run.modePasses('b').map((p) => p.invocations[0]);
    assert.deepEqual(main.args, ['--grep-invert', '@backoff\\b']);
    assert.deepEqual(backoff.args, ['--grep', '@backoff\\b']);
    assert.equal(backoff.skipWhenEmpty, true);
    assert.deepEqual(run.planInvocations([backoff], [0]), { run: [], rows: [{ label: 'b-backoff', status: 'skipped', code: 0 }] });
  });

  test('mode d: one pass, no @backoff split', () => {
    assert.deepEqual(run.modePasses('d', '@S-AUTH-11'), [
      { label: 'd', invocations: [{ label: 'd', projects: ['mode-d'], args: ['--grep', '@S-AUTH-11'], workers: 1 }] },
    ]);
  });

  test('mode b with --grep: the backoff pass must match both the user grep and the tag', () => {
    const [main, backoff] = run.modePasses('b', '@S-AUTH-0[36]').map((p) => p.invocations[0]);
    assert.deepEqual(main.args, ['--grep', '@S-AUTH-0[36]', '--grep-invert', '@backoff\\b']);
    const re = new RegExp(backoff.args[1]);
    assert.equal(re.test('@S-AUTH-03 wrong password @mode-b @backoff'), true);
    assert.equal(re.test('@S-AUTH-01 signup @mode-b'), false);
    assert.equal(re.test('@S-AUTH-09 something @mode-b @backoff'), false);
  });

  test('playwrightArgs passes the worker count', () => {
    const [par, ser] = run.modePasses('a', null, { workers: 4 })[0].invocations;
    const args = run.playwrightArgs(par);
    assert.deepEqual(args.slice(args.indexOf('--project')), ['--project', 'mode-a', '--workers', '4']);
    assert.deepEqual(run.playwrightArgs(ser).slice(-2), ['--workers', '1']);
  });
});

describe('standPasses', () => {
  const labels = (passes) =>
    passes.map(({ mode, pass }) => `${mode}:${pass.label}:${pass.invocations.map((i) => `${i.label}=${i.projects.join('+')}`).join(',')}`);

  test('scenarios,corpus over a,b,c: corpus rides on the mode-A pass', () => {
    const passes = run.standPasses({ modes: ['a', 'b', 'c'], grep: null, only: ['scenarios', 'corpus'] });
    assert.deepEqual(labels(passes), [
      'a:a:a=mode-a+corpus,a-serial=mode-a-serial+corpus-serial,a-serial-hook=mode-a-serial-hook',
      'b:b-main:b-main=mode-b',
      'b:b-backoff:b-backoff=mode-b',
      'c:c:c=mode-c,c-serial=mode-c-serial',
    ]);
  });

  test('corpus without mode A or without scenarios gets a mode-A stand of its own, same layout', () => {
    assert.deepEqual(labels(run.standPasses({ modes: ['c'], grep: null, only: ['scenarios', 'corpus'] })), [
      'c:c:c=mode-c,c-serial=mode-c-serial',
      'a:corpus:corpus=corpus,corpus-serial=corpus-serial',
    ]);
    const [{ pass }] = run.standPasses({ modes: ['a', 'b'], grep: 'X', only: ['corpus'], workers: 2 });
    assert.equal(pass.standPerInvocation, true);
    assert.deepEqual(pass.invocations.map((i) => [i.label, i.workers, i.args]), [
      ['corpus', 2, ['--grep', 'X']],
      ['corpus-serial', 1, ['--grep', '(?=.*@serial\\b)(?=.*(?:X))']],
    ]);
  });

  test('contract only needs no stand pass', () => {
    assert.deepEqual(run.standPasses({ modes: ['a'], grep: null, only: ['contract'] }), []);
  });
});

describe('fingerprints (DD C14)', () => {
  test('dirFingerprint changes with content and with mtime, and reports a missing dir', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scn-run-test-'));
    try {
      assert.deepEqual(run.dirFingerprint(path.join(dir, 'nope')), { missing: true });
      fs.mkdirSync(path.join(dir, 'sub'));
      fs.writeFileSync(path.join(dir, 'sub', 'a.txt'), 'one');
      const first = run.dirFingerprint(dir);
      assert.deepEqual(Object.keys(first.mtimes), ['sub/a.txt']);
      assert.deepEqual(run.diffFingerprints('static', first, run.dirFingerprint(dir)), []);

      fs.writeFileSync(path.join(dir, 'sub', 'a.txt'), 'two');
      const t = new Date(Date.now() - 60_000);
      fs.utimesSync(path.join(dir, 'sub', 'a.txt'), t, t);
      const second = run.dirFingerprint(dir);
      assert.notEqual(second.hash, first.hash);
      assert.match(run.diffFingerprints('static', first, second).join('\n'), /sub\/a\.txt changed/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('contentDrift ignores an mtime-only rewrite but not a content change', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scn-run-test-'));
    try {
      const file = path.join(dir, 'installer-version.json');
      fs.writeFileSync(file, '{"version":"1.0.0"}\n');
      const t = new Date(Date.now() - 60_000);
      fs.utimesSync(file, t, t);
      const first = run.dirFingerprint(dir);
      fs.writeFileSync(file, '{"version":"1.0.0"}\n');
      const rewritten = run.dirFingerprint(dir);
      assert.notDeepEqual(rewritten.mtimes, first.mtimes);
      assert.deepEqual(run.contentDrift('static', first, rewritten), []);
      fs.writeFileSync(file, '{"version":"2.0.0"}\n');
      assert.notDeepEqual(run.contentDrift('static', first, run.dirFingerprint(dir)), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('diffFingerprints names tables whose row count or presence changed', () => {
    const before = { tables: [['users', '2'], ['logs', '5']] };
    const after = { tables: [['users', '3'], ['logs', '5'], ['__drizzle_migrations', '70']] };
    const diff = run.diffFingerprints('dev DB', before, after);
    assert.deepEqual(diff, ['dev DB: users rows 2 -> rows 3', 'dev DB: __drizzle_migrations absent -> rows 70']);
    assert.deepEqual(run.diffFingerprints('dev DB', before, { tables: [['users', '2'], ['logs', '5']] }), []);
  });
});
