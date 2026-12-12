'use strict';
// PoC entry (c2): the real upload entry plus the OKF runtime bundled in, WASM not loaded on --self-check.
require('./okf-runtime');
require('../../../../hook/.claude/telemetry_tool/send-logs-hook.js');
