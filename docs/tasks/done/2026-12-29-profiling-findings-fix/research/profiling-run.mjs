#!/usr/bin/env node
// One-off profiling run of 2026-12-29-profiling-findings-fix, chunk 12: runs the workload of
// profiling-workload.ts (stand `workload`; its header says how to bundle it) or a set of scenarios on
// stands with LOGHUB_PROFILING=1, leaves each stand idle until the probe has written its findings, and
// merges the findings of all stands.
//
//   node docs/tasks/done/2026-12-29-profiling-findings-fix/research/profiling-run.mjs <label> <stand dir> [name,...]
//
// <stand dir>: tmp/scenarios/stand for the new code (npm run test:scenarios builds it), a folder with
// the files of an image's /app/dist for the old code. [name,...]: only these stands of PLAN; the result
// of `workload` alone is the final run.
// Output: tmp/perf-findings/<label>.findings.json (the input of the perf-findings script) and
// tmp/perf-findings/<label>.units.json (every unit that ran, and what the probe did not find).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { restartStand, startStand, stopStand } from '../../../../../scripts/scenarios/stand.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');
const OUT_DIR = path.join(ROOT, 'tmp', 'perf-findings');
/** The probe writes once a minute; the idle OTEL step runs every 6 s on a stand. */
const IDLE_MS = 80_000;

const PLAN = {
  // The upload limit of a stand is below the long transcript of the workload.
  workload: { mode: 'c', env: { LOGS_MAX_BODY_MB: '50' }, module: path.join(ROOT, 'tmp', 'profiling-workload.mjs') },
  main: {
    mode: 'a',
    workers: 6,
    projects: ['mode-a'],
    grep: '@S-(ACC|ANLT|BUDG|COST|INGEST|NAV|OTEL|REPO|REPT|SESS|SLIFE|TEAM)-',
  },
  serial: { mode: 'a', workers: 1, projects: ['mode-a-serial'], grep: '@S-(SECRETS-01|REPO-11)' },
  hook: { mode: 'a', workers: 1, projects: ['mode-a-serial-hook'], grep: '@S-HOOK-09' },
  password: { mode: 'c', workers: 4, projects: ['mode-c'], grep: '@S-(REPO-03|REPO-07|REPO-09)' },
};

function runPlaywright(name, { mode, workers, projects, grep }, stand) {
  const args = [
    path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '-c', 'playwright.scenarios.config.ts',
    ...projects.flatMap((project) => ['--project', project]), '--grep', grep, '--workers', String(workers), '--reporter', 'list',
  ];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: ROOT,
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true,
      env: {
        ...process.env, STAND_URL: stand.url, STAND_MODE: mode, STAND_SCHEMA: stand.schema, STAND_STATIC_DIR: stand.staticDir,
        STAND_ENTRY: stand.entry, STAND_COVERAGE_DIR: '', STAND_RUN_DIR: stand.runDir, STAND_ADMIN_EMAIL: '', STAND_REPORT_LABEL: `prof-${name}`,
      },
    });
    child.on('error', () => resolve(1));
    child.on('close', (code) => resolve(code ?? 1));
  });
}

/** Prepares the data with the mode off, so only the workload itself is profiled. */
async function runWorkload({ module, env }, stand) {
  const { Workload } = await import(pathToFileURL(module).href);
  const workload = new Workload(stand);
  try {
    await workload.prepare();
    await restartStand(stand, { extraEnv: { ...env, LOGHUB_PROFILING: '1' } });
    await workload.run();
    return 0;
  } finally {
    await workload.close();
  }
}

async function main() {
  const [label, standDir, names] = process.argv.slice(2);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(label ?? '') || !standDir) throw new Error('usage: profiling-run.mjs <label> <stand dir> [name,...]');
  const merged = path.join(OUT_DIR, `${label}-files`);
  fs.mkdirSync(merged, { recursive: true });
  for (const name of names ? names.split(',') : Object.keys(PLAN)) {
    const plan = PLAN[name];
    if (!plan) throw new Error(`unknown stand "${name}" (${Object.keys(PLAN).join(', ')})`);
    const stand = await startStand({ mode: plan.mode, standDir: path.resolve(standDir), extraEnv: plan.module ? plan.env : { LOGHUB_PROFILING: '1' }, coverage: false });
    try {
      console.log(`[profiling] ${label}/${name}: ${stand.url} ${stand.runDir}`);
      const code = plan.module ? await runWorkload(plan, stand) : await runPlaywright(name, plan, stand);
      console.log(`[profiling] ${label}/${name}: exit ${code}; idle for ${IDLE_MS / 1000} s`);
      await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
      const perf = path.join(stand.runDir, 'logs', 'perf');
      // The last part of a probe file name is the worker number: it keeps the stands apart here.
      const index = Object.keys(PLAN).indexOf(name);
      for (const file of fs.readdirSync(perf)) fs.copyFileSync(path.join(perf, file), path.join(merged, file.replace(/-(\d+)\.jsonl$/, `-${index}$1.jsonl`)));
    } finally {
      await stopStand(stand);
    }
  }

  const findings = execFileSync(process.execPath, [path.join(ROOT, 'server', 'profiling', 'aggregate-findings.cjs'), merged], { encoding: 'utf8', maxBuffer: 1 << 28 });
  fs.writeFileSync(path.join(OUT_DIR, `${label}.findings.json`), findings, 'utf8');
  const lines = fs.readdirSync(merged).filter((file) => file.startsWith('units-'))
    .flatMap((file) => fs.readFileSync(path.join(merged, file), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)));
  const distinct = (key) => [...new Set(lines.flatMap((line) => (line[key] ? [line[key]] : [])))].sort();
  fs.writeFileSync(path.join(OUT_DIR, `${label}.units.json`), JSON.stringify({ units: distinct('unit'), missing: distinct('missing') }, null, 2), 'utf8');
  console.log(`[profiling] ${label}: ${JSON.parse(findings).length} findings, ${distinct('unit').length} units, missing: ${distinct('missing').join(', ') || 'none'}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    process.stderr.write(`profiling-run error: ${err.stack}\n`);
    process.exit(1);
  },
);
