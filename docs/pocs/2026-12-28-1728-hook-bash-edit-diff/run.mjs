// Runs one cheap headless session: a root, a Task sub-agent and a workflow agent each append a
// line to a file through Bash. The dump hook records what PostToolUse received for each call.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const file = path.join(here, 'target.txt').replaceAll('\\', '/');
fs.rmSync(path.join(here, 'out', 'events.jsonl'), { force: true });
fs.writeFileSync(file, 'line 1\n');
const settings = {
  bashEditDiffEnabled: true,
  hooks: {
    PostToolUse: [
      {
        matcher: 'Bash',
        hooks: [{ type: 'command', command: 'node', args: [path.join(here, 'dump-hook.mjs')] }],
      },
    ],
  },
};
const cmd = (who) => `echo "${who}" >> "${file}"`;
const prompt = [
  'Do exactly these three steps, one after another, nothing else. Use a workflow for step 3.',
  `1. Run this Bash command yourself: ${cmd('root')}`,
  `2. Launch one general-purpose sub-agent whose only job is to run this Bash command: ${cmd('task')}`,
  '3. Call the Workflow tool with a script that has one agent() call whose only job is to run ' +
    `this Bash command: ${cmd('workflow')}  Then wait for it to finish.`,
].join('\n');
const settingsFile = path.join(here, 'out', 'settings.json');
fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
fs.writeFileSync(settingsFile, JSON.stringify(settings));
const r = spawnSync(
  'claude',
  ['-p', '--model', 'haiku', '--setting-sources', 'user', '--settings', settingsFile,
    '--allowedTools', 'Bash,Task,Agent,Workflow', '--output-format', 'json'],
  { cwd: here, input: prompt, encoding: 'utf8', timeout: 280_000 },
);
const res = r.stdout ? JSON.parse(r.stdout) : null;
const last = Array.isArray(res) ? res.at(-1) : res;
console.log('exit', r.status, 'cost', last?.total_cost_usd, String(last?.result ?? r.stderr).slice(0, 600));
console.log(fs.existsSync(path.join(here, 'out', 'events.jsonl')) ? fs.readFileSync(path.join(here, 'out', 'events.jsonl'), 'utf8') : 'no events');
console.log(fs.readFileSync(file, 'utf8'));
fs.rmSync(file);
