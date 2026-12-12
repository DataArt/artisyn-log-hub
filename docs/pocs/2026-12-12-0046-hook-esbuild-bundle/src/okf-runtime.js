'use strict';
/**
 * PoC: the hook-side OKF runtime — the server's OKF access extraction plus a tree-sitter loader
 * that finds the WASM files in `wasm/` next to the bundle output.
 *
 * Bundled by esbuild into one CommonJS file. `web-tree-sitter` is `require`d inside
 * `loadShellParsers()` only, so an entry point that bundles this module but never calls it does
 * not evaluate the runtime's JS and never touches a `.wasm` file (FR-17).
 */
const fs = require('fs');
const path = require('path');
// The server source itself (TypeScript, ESM) — esbuild converts it; `@loghub/bash-view` is aliased
// to `packages/bash-view/src/index.ts` in build.js.
const { extractOkfDetail } = require('../../../../server/src/logs/okf/okf-access-extractor.ts');
const { analyzeShellCommand } = require('@loghub/bash-view');

/** Absolute path of one WASM file: `<bundle dir>/wasm/<name>`. */
function wasmPath(name) {
  // In the bundle `__dirname` is the folder of the bundle file (esbuild keeps the CJS global).
  return path.join(__dirname, 'wasm', name);
}

function makeParser(Parser, Query, language, label) {
  const parser = new Parser();
  parser.setLanguage(language);
  const queries = new Map();
  const parse = (src) => {
    const tree = parser.parse(src);
    if (!tree) throw new Error(`${label}: parse returned no tree`);
    return tree;
  };
  return {
    parse,
    highlight(text, querySource) {
      let query = queries.get(querySource);
      if (!query) {
        query = new Query(language, querySource);
        queries.set(querySource, query);
      }
      const tree = parse(text);
      try {
        return query.captures(tree.rootNode).map((c) => ({
          name: c.name,
          start: c.node.startIndex,
          end: c.node.endIndex,
        }));
      } finally {
        tree.delete();
      }
    },
  };
}

let cached = null;

/** Both shell parsers; loads the runtime and the two grammars once per process. */
function loadShellParsers() {
  if (!cached) {
    cached = (async () => {
      // Short-lived process: keep WASM on the Liftoff baseline compiler. Without this, V8's
      // background TurboFan compile of the ~2.5 MB of grammars holds process exit for ~250 ms
      // (the JS work itself ends at ~45 ms). Both flags are needed and must be set before the
      // first WASM compile; `--liftoff-only` set at runtime has no effect.
      // POC_WASM_DEFAULT=1 keeps V8's defaults (to measure the difference).
      if (process.env.POC_WASM_DEFAULT !== '1') {
        const v8 = require('v8');
        v8.setFlagsFromString('--no-wasm-tier-up');
        v8.setFlagsFromString('--no-wasm-dynamic-tiering');
      }
      const { Parser, Language, Query } = require('web-tree-sitter');
      const runtimeWasm = wasmPath('web-tree-sitter.wasm');
      await Parser.init({ locateFile: () => runtimeWasm });
      // Grammars as bytes: given a path, Language.load reads it through import('fs/promises').
      const bash = await Language.load(fs.readFileSync(wasmPath('tree-sitter-bash.wasm')));
      const ps = await Language.load(fs.readFileSync(wasmPath('tree-sitter-powershell.wasm')));
      return {
        bash: makeParser(Parser, Query, bash, 'tree-sitter-bash'),
        powershell: makeParser(Parser, Query, ps, 'tree-sitter-powershell'),
      };
    })();
  }
  return cached;
}

module.exports = { loadShellParsers, extractOkfDetail, analyzeShellCommand, wasmPath };
