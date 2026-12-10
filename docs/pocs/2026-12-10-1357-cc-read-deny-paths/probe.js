'use strict';
// SessionStart hook probe: records CLAUDE_PROJECT_DIR and the stdin `cwd` into the file named by argv[2].
const fs = require('fs');

let input = {};
try { input = JSON.parse(fs.readFileSync(process.stdin.fd, 'utf8')); } catch (e) { input = {}; }
try {
  fs.writeFileSync(process.argv[2], JSON.stringify({
    CLAUDE_PROJECT_DIR: process.env.CLAUDE_PROJECT_DIR || null,
    stdinCwd: input.cwd || null,
    processCwd: process.cwd(),
  }, null, 2));
} catch (e) {
  process.stderr.write(String(e) + '\n');
}
process.exit(0);
