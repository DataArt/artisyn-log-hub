#!/usr/bin/env node
'use strict';

/**
 * Bundles the server's real extractors twice into dist/: `asis.js` (unchanged sources) and
 * `slim.js` (the same sources with the PATCHES below applied while bundling). A patch whose anchor
 * is missing or not unique fails the build. The repository sources are not touched.
 */

const fs = require('fs');
const path = require('path');

const SERVER = path.resolve(__dirname, '../../../server');
const esbuild = require(path.join(SERVER, 'node_modules', 'esbuild'));

const SLIM = JSON.stringify(path.join(__dirname, 'slim.js'));

const PATCHES = {
  'turn-walk.ts': [
    [`  lines.forEach((line, lineIndex) => {`, `  require(${SLIM}).only(lines, ['attachment']).forEach((line: unknown, lineIndex: number) => {`],
    [
      `    if (rec !== null) records.push(rec);`,
      `    if (rec !== null) records.push(require(${SLIM}).slimTurnRecord(rec));`,
    ],
  ],
  'session-list-flags.ts': [
    [`asRecord(lines[index])`, `asRecord(lines.at(index))`],
    [`  lines.forEach((line, index) => {`, `  require(${SLIM}).only(lines, ['assistant']).forEach((line: unknown, index: number) => {`],
  ],
  'background-mcp.ts': [
    [`  for (const line of lines) {`, `  for (const line of require(${SLIM}).only(lines, ['user-text', 'queue-operation'])) {`],
  ],
  'workflow-extractor.ts': [
    [
      `  const workflowCalls: WorkflowCall[] = [];

  for (const evt of events) {`,
      `  const workflowCalls: WorkflowCall[] = [];

  for (const evt of require(${SLIM}).only(events, ['assistant'])) {`,
    ],
    [
      `  const enqueueMap = new Map<string, TaskNotification>();

  for (const evt of events) {`,
      `  const enqueueMap = new Map<string, TaskNotification>();

  for (const evt of require(${SLIM}).only(events, ['queue-operation'])) {`,
    ],
  ],
  'claude-extractor.ts': [
    [`  lines.forEach((line, lineIndex) => {`, `  require(${SLIM}).only(lines, ['assistant']).forEach((line: object, lineIndex: number) => {`],
    [
      `    if (rec !== null) records.push(rec);`,
      `    if (rec !== null) records.push(require(${SLIM}).slimHarnessRecord(rec));`,
    ],
    [
      `              text: flattenToolResultText(b['content']),`,
      `              text: b['is_error'] === true ? require(${SLIM}).own(flattenToolResultText(b['content'])) : '',`,
    ],
    [
      `              toolUseResult,
              denialKind,`,
      `              toolUseResult: require(${SLIM}).slimToolUseResult(toolUseResult, countPatchLines),
              denialKind,`,
    ],
    [
      `        countPatchLines(result?.toolUseResult ?? null) ??`,
      `        ((result?.toolUseResult as any)?.patchCounts ?? null) ??`,
    ],
  ],
  'okf-access-extractor.ts': [
    [
      `  const visible = entries.filter((line) => {
    const rec = line as AnyRecord;
    return isSubagentLog || rec['isSidechain'] !== true;
  });`,
      `  let lineIndex = -1;
  const visible = {
    *[Symbol.iterator]() {
      lineIndex = -1;
      for (const line of entries) {
        lineIndex += 1;
        if (isSubagentLog || (line as AnyRecord)['isSidechain'] !== true) yield line;
      }
    },
  };
  const isNewQueries: any[] = [];
  let priorLength = 0;`,
    ],
    [
      `        text: toolResultText(b['content']),
        isError: b['is_error'] === true,
      });`,
      `        text: require(${SLIM}).own(toolResultText(b['content']).trim().slice(0, 32)),
        lineIndex,
        isError: b['is_error'] === true,
      } as any);`,
    ],
    [
      `      prior += userLineText(content);
      continue;`,
      `      for (const piece of require(${SLIM}).priorPieces(rec, toolResultText)) priorLength += piece.length;
      continue;`,
    ],
    [
      `        prior += \`\${asString(b['text']) ?? ''}\\n\`;`,
      `        priorLength += (asString(b['text']) ?? '').length + 1;`,
    ],
    [
      `        const text = result?.text ?? '';`,
      `        let text = '';
        if (result !== undefined) {
          const at = (entries as any).at((result as any).lineIndex);
          const block = at.message.content.find((x: any) => x?.type === 'tool_result' && x.tool_use_id === id);
          text = toolResultText(block.content);
        }`,
    ],
    [
      `          const isNew = isNewPointer(span.text, prior);`,
      `          const isNew = false;`,
    ],
    [
      `          if (isNew) newPointers.push(p);`,
      `          isNewQueries.push({ text: require(${SLIM}).own(span.text), pos: priorLength, p, newPointers });`,
    ],
    [
      `  // DD-P5: choose each span's pointer and its followed flag now that every touch is known.`,
      `  require(${SLIM}).resolveIsNew(isNewQueries, visible, toolResultText).forEach((isNew: boolean, i: number) => {
    if (!isNew) return;
    const q = isNewQueries[i];
    if (q.p.row !== null) q.p.row.isNew = true;
    q.newPointers.push(q.p);
  });`,
    ],
  ],
};

function patchPlugin() {
  const applied = new Set();
  return {
    name: 'slim-patches',
    setup(build) {
      build.onLoad({ filter: /\.ts$/ }, (args) => {
        const edits = PATCHES[path.basename(args.path)];
        if (!edits) return undefined;
        let source = fs.readFileSync(args.path, 'utf8').replace(/\r\n/g, '\n');
        for (const [from, to] of edits) {
          if (source.split(from).length !== 2) {
            throw new Error(`patch anchor not unique/missing in ${path.basename(args.path)}: ${from}`);
          }
          source = source.replace(from, () => to);
        }
        applied.add(path.basename(args.path));
        return { contents: source, loader: 'ts' };
      });
      build.onEnd(() => {
        const missed = Object.keys(PATCHES).filter((f) => !applied.has(f));
        if (missed.length > 0) throw new Error(`patched files not bundled: ${missed.join(', ')}`);
      });
    },
  };
}

async function main() {
  const common = {
    entryPoints: [path.join(__dirname, 'entry.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    nodePaths: [path.join(SERVER, 'node_modules')],
    external: ['@nestjs/*', 'web-tree-sitter', 'tree-sitter-*', 'drizzle-orm', 'drizzle-orm/*', 'pg'],
    tsconfigRaw: '{"compilerOptions":{"experimentalDecorators":true}}',
    logLevel: 'warning',
  };
  await esbuild.build({ ...common, outfile: path.join(__dirname, 'dist', 'asis.js') });
  await esbuild.build({
    ...common,
    outfile: path.join(__dirname, 'dist', 'slim.js'),
    plugins: [patchPlugin()],
  });
}

main().catch((err) => {
  process.stderr.write(`build failed: ${err.message}\n`);
  process.exit(1);
});
