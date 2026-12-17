'use strict';
const fs = require('fs');
fs.appendFileSync('/out/probe.jsonl', JSON.stringify({ at: new Date().toISOString(), event: 'SessionStart' }) + '\n');
process.exit(0);
