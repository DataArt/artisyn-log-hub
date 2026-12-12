#!/usr/bin/env node
'use strict';
/**
 * Runs one hook event against hook/build/ with `trace-spawns.js` preloaded, in the throw-away git
 * repo and isolated HOME that `bench.js` created under ./work/ (run bench.js once first).
 *
 * Usage: node trace-run.js [PostToolUse|PostToolUseFailure|PermissionRequest|SubagentStart|PostToolBatch]
 */
const path = require('path');
const { spawnSync } = require('child_process');

const eventName = process.argv[2] || 'PostToolUse';
const work = path.join(__dirname, 'work');
const project = path.join(work, 'project');
const home = path.join(work, 'home');
// Installed layout, as on a user's machine: <repo>/.artisyn/marketplace/plugins/log-hub-hooks/scripts/
// (the hook finds its project root from its own path there). Maps kept for --enable-source-maps.
const build = path.join(__dirname, '..', '..', '..', 'hook', 'build');
const scripts = path.join(project, '.artisyn', 'marketplace', 'plugins', 'log-hub-hooks', 'scripts');
require('fs').cpSync(build, scripts, { recursive: true });
const hook = path.join(scripts, 'lifecycle-hook.js');

const payload = JSON.stringify({
  hook_event_name: eventName, session_id: '00000000-0000-4000-8000-000000000001', cwd: project,
  tool_name: 'Read', tool_use_id: 'toolu_poc', tool_input: { file_path: path.join(project, 'a.txt') },
});
const env = {
  PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
  HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
};
if (process.env.POC_MEMO_GIT) env.POC_MEMO_GIT = process.env.POC_MEMO_GIT;

const t = Date.now();
const r = spawnSync(process.execPath,
  ['--enable-source-maps', '-r', path.join(__dirname, 'trace-spawns.js'), hook],
  { cwd: project, env, input: payload, encoding: 'utf8', windowsHide: true });
process.stdout.write(`${eventName}: exit ${r.status}, ${Date.now() - t} ms wall\n${r.stderr}`);
process.exit(0);
