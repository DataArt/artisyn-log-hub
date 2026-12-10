'use strict';

/**
 * Table test for docs/knowledgebase/algorithms/hook-upload-skip.md against `upload-skip.js`:
 * `decideUploadSkip`, `canResumePending` and `paramsSha256`; against `append-upload.js`:
 * `planAppend`, `stateAfterFull` and `chooseAppendEncoding`; and against `upload-logs.js`: the
 * "who answered" rule and the encoding ladder (plan 2026-12-10-otel-loss-waf-heal). In the rows a
 * JSON `null` stands for an absent value (`oldSize`, `v2`, `entry`). Append rows give text (`file`,
 * `state.sha256Of`); the test hashes it and checks every returned `sha256` against the file's
 * prefix.
 *
 * Twin rows (`logHubError`, `encodingRetry`) run once against `upload-logs.js` and once against the
 * receiver-local copies in `otel-receiver.js`, so the two copies cannot drift apart. In their
 * `body`, `{{pad:N}}` stands for N `x` characters, and `truncateAt` cuts the body after that many
 * characters (a body cut off by the raw-body cap).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadExamples } = require('../../../../scripts/algo-docs/load-examples.cjs');
const { decideUploadSkip, canResumePending, paramsSha256 } = require('../upload-skip');
const { planAppend, stateAfterFull, chooseAppendEncoding } = require('../append-upload');
const uploadLogs = require('../upload-logs');
const receiver = require('../otel-receiver');

const TWINS = { 'upload-logs': uploadLogs, 'otel-receiver': receiver };
const TWIN_KINDS = new Set(['logHubError', 'encodingRetry']);

const orUndefined = (v) => (v === null ? undefined : v);
const sha256Hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** The row's answer body: `{{pad:N}}` expanded, then cut at `truncateAt`. */
function rowBody(input) {
  let body = String(input.body || '').replace(/\{\{pad:(\d+)\}\}/g, (_m, n) => 'x'.repeat(Number(n)));
  if (typeof input.truncateAt === 'number') body = body.slice(0, input.truncateAt);
  return body;
}

/** One twin row against one module. */
function runTwin(mod, input) {
  switch (input.kind) {
    case 'logHubError':
      return { logHub: mod.isLogHubError(input.status, rowBody(input)) };
    case 'encodingRetry':
      return { retry: mod.encodingRetry(input.sentEncoding, input.status, rowBody(input), input.statusSet) };
    default:
      throw new Error(`unknown twin kind ${JSON.stringify(input.kind)}`);
  }
}

/** A `pending-record` row: write the record, read the raw file and the parsed record back. */
function runPendingRecord(rest) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-skip-pending-'));
  try {
    const pendingPath = path.join(dir, '.claude-logs.pending');
    const totalSize = rest.slices[rest.slices.length - 1].e;
    const rec = {
      uploadId: 'u-1', totalSize, totalChunks: rest.slices.length, nextChunkIndex: 1, slices: rest.slices, sha256: rest.sha256,
    };
    uploadLogs.writePendingUploads(dir, pendingPath, new Map([['k', rec]]), null, null);
    const raw = JSON.parse(fs.readFileSync(pendingPath, 'utf8')).entries.k;
    const read = uploadLogs.readPendingUploads(pendingPath).get('k');
    return {
      hashKeys: ['sha256', 'sha256z'].filter((k) => k in raw),
      encodings: read.slices.map((sl) => sl.enc),
      resumeSha256: read.sha256 === undefined ? null : read.sha256,
    };
  } finally {
    // Only the temp dir this row created itself.
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runRow(row) {
  const { kind, ...rest } = row.input;
  switch (kind) {
    case 'skip':
      return decideUploadSkip({ ...rest, oldSize: orUndefined(rest.oldSize), v2: orUndefined(rest.v2) });
    case 'resume':
      return { resume: canResumePending(orUndefined(rest.entry), rest.totalSize, rest.sha256) };
    case 'params':
      return { equal: paramsSha256(rest.params) === paramsSha256(rest.other) };
    case 'append': {
      const buf = Buffer.from(rest.file, 'utf8');
      const state = rest.state === null ? null : {
        bytes: rest.state.bytes,
        lines: rest.state.lines,
        sha256: sha256Hex(Buffer.from(rest.state.sha256Of, 'utf8')),
      };
      const plan = planAppend({ buf, state, appendOff: rest.appendOff, pendingChunked: rest.pendingChunked });
      const actual = { kind: plan.kind };
      if (plan.reason !== undefined) actual.reason = plan.reason;
      if (plan.startLine !== undefined) actual.startLine = plan.startLine;
      if (plan.delta !== undefined) actual.delta = plan.delta.toString('utf8');
      if (plan.newState !== undefined) {
        actual.newState = { bytes: plan.newState.bytes, lines: plan.newState.lines };
        assert.equal(plan.newState.sha256, sha256Hex(buf.subarray(0, plan.newState.bytes)), 'newState.sha256');
      }
      return actual;
    }
    case 'append-state': {
      const buf = Buffer.from(rest.file, 'utf8');
      const state = stateAfterFull(buf);
      if (state !== null) {
        assert.equal(state.sha256, sha256Hex(buf.subarray(0, state.bytes)), 'state.sha256');
      }
      return { state: state === null ? null : { bytes: state.bytes, lines: state.lines } };
    }
    case 'append-encoding':
      return { encoding: chooseAppendEncoding(rest) };
    case 'refusal': {
      const cls = uploadLogs.classifyEncodingAnswer(rest.sentEncoding, rest.status, rowBody(rest), rest.statusSet);
      return { retry: cls.retry, ...uploadLogs.refusalEffects(rest.sentEncoding, cls) };
    }
    case 'ladder':
      return { ladder: uploadLogs.encodingLadder(rest) };
    case 'ladder-next':
      return { next: uploadLogs.nextLadderEncoding(rest.ladder, rest.current, rest.tried) };
    case 'chunked-step':
      return { step: uploadLogs.chunkedEncodingStep(rest.from, rest.to) };
    case 'blocked': {
      const steps = rest.answers.map((a) => uploadLogs.classifyEncodingAnswer(a.sentEncoding, a.status, rowBody(a), rest.statusSet));
      return { blocked: uploadLogs.isBlockedLadder(steps) };
    }
    case 'ladder-success':
      return uploadLogs.ladderSuccessMemory(rest.intermediaryRefused, rest.successEncoding);
    case 'encodings-observe':
      return { entry: uploadLogs.nextServerEncodingsEntry(rest.prev, rest.answer, rest.now) };
    case 'encodings-view':
      return uploadLogs.serverEncodingsView(rest.entry, rest.now);
    case 'zstd-fcs':
      return { fcs: uploadLogs.hasZstdFrameContentSize(Buffer.from(rest.hex, 'hex')) };
    case 'zstd-own': {
      const out = uploadLogs.zstdCompressWithSize(Buffer.from(rest.text, 'utf8'));
      return { fcs: out !== null && uploadLogs.hasZstdFrameContentSize(out) };
    }
    case 'slices-fit':
      return { fit: uploadLogs.slicesFitLadder(rest.slices, rest.ladder) };
    case 'pending-record':
      return runPendingRecord(rest);
    default:
      throw new Error(`${row.id}: unknown input.kind ${JSON.stringify(kind)}`);
  }
}

const zstdOnThisNode = uploadLogs.isZstdAvailable();

for (const row of loadExamples('hook-upload-skip')) {
  if (TWIN_KINDS.has(row.input.kind)) {
    for (const [twin, mod] of Object.entries(TWINS)) {
      test(`${row.id} [${twin}]`, () => {
        assert.deepEqual(runTwin(mod, row.input), row.expected);
      });
    }
  } else if (row.input.kind === 'zstd-own' && !zstdOnThisNode) {
    test(row.id, { skip: 'this Node has no zstd (the hook sends gzip there)' }, () => {});
  } else {
    test(row.id, () => {
      assert.deepEqual(runRow(row), row.expected);
    });
  }
}
