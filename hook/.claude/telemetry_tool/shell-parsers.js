'use strict';

/**
 * Claude Code Hook helper — the lazy tree-sitter loader of the upload path (hook 5.0.0+, not a
 * hook entry point).
 *
 * Gives the Bash and PowerShell parsers that the OKF access extraction (`@loghub/okf-access`,
 * `@loghub/bash-view`) takes as arguments. Only `send-logs-hook.js` requires this module, and only
 * inside a function, so no other entry point (PostToolUse, SessionStart, ...) evaluates
 * `web-tree-sitter` or touches a `.wasm` file (FR-17).
 *
 * WASM files: `wasm/` next to the bundle (`hook/build/wasm/`, the plugin's `scripts/wasm/`). When the
 * module runs from the sources (`hook/.claude/telemetry_tool/`), they come from `hook/node_modules`.
 *
 * Process exit: V8's background TurboFan compile of the ~2.5 MB of grammars holds the exit of a
 * short-lived process for 0.3–1.3 s although the parsing itself ends in ~45 ms. Both flags below,
 * set before the first WASM compile, keep WASM on the Liftoff baseline compiler (PoC
 * docs/pocs/2026-12-12-0046-hook-esbuild-bundle/). `--liftoff-only` has no effect at runtime.
 *
 * The server keeps its own loader (Nest logger, `dist/wasm`): see the plan's Architecture decisions.
 */

const fs = require('fs');
const path = require('path');

/** `[npm package, file]` of every WASM file the parsers load. */
const WASM_FILES = Object.freeze([
  ['web-tree-sitter', 'web-tree-sitter.wasm'],
  ['tree-sitter-bash', 'tree-sitter-bash.wasm'],
  ['tree-sitter-powershell', 'tree-sitter-powershell.wasm'],
]);

const V8_WASM_FLAGS = Object.freeze(['--no-wasm-tier-up', '--no-wasm-dynamic-tiering']);

/**
 * Absolute path of one WASM file: `<this script's dir>/wasm/<file>`, else (sources run)
 * `hook/node_modules/<package>/<file>`.
 * @param {string} file
 * @param {string} [baseDir]
 * @returns {string}
 */
function wasmPath(file, baseDir = __dirname) {
  const bundled = path.join(baseDir, 'wasm', file);
  if (fs.existsSync(bundled)) return bundled;
  const entry = WASM_FILES.find(([, name]) => name === file);
  const pkg = entry ? entry[0] : file.replace(/\.wasm$/, '');
  return path.join(baseDir, '..', '..', 'node_modules', pkg, file);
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

let loading = null;

/**
 * Both shell parsers; loads the runtime and the two grammars once per process. A failed load is
 * not cached, so a later call retries.
 * @returns {Promise<{ bash: object, powershell: object }>}
 */
function loadShellParsers() {
  if (!loading) {
    loading = (async () => {
      const v8 = require('v8');
      for (const flag of V8_WASM_FLAGS) v8.setFlagsFromString(flag);
      // Required here, not at the top: an entry that bundles this module but never calls it does
      // not evaluate the runtime.
      const { Parser, Language, Query } = require('web-tree-sitter');
      const runtimeWasm = wasmPath('web-tree-sitter.wasm');
      await Parser.init({ locateFile: () => runtimeWasm });
      // Grammars as bytes: given a path, Language.load reads it through import('fs/promises').
      const bash = await Language.load(fs.readFileSync(wasmPath('tree-sitter-bash.wasm')));
      const powershell = await Language.load(fs.readFileSync(wasmPath('tree-sitter-powershell.wasm')));
      return {
        bash: makeParser(Parser, Query, bash, 'tree-sitter-bash'),
        powershell: makeParser(Parser, Query, powershell, 'tree-sitter-powershell'),
      };
    })();
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}

/**
 * `node send-logs-hook.js --self-check-parsers`: loads both grammars and parses one command each.
 * Proves the WASM files ship next to the bundle and load with this `node`.
 * @returns {Promise<{ bash: string, powershell: string }>} the root node types
 */
async function selfCheckParsers() {
  const parsers = await loadShellParsers();
  const bashTree = parsers.bash.parse('cat docs/kb/index.md');
  const psTree = parsers.powershell.parse('Get-Content docs\\kb\\index.md');
  try {
    return { bash: bashTree.rootNode.type, powershell: psTree.rootNode.type };
  } finally {
    bashTree.delete();
    psTree.delete();
  }
}

module.exports = { loadShellParsers, selfCheckParsers, wasmPath, WASM_FILES, V8_WASM_FLAGS };
