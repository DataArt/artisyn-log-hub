'use strict';
/**
 * PoC entry (d): initialises tree-sitter and both grammars, parses three shell commands and runs
 * the server's OKF access extraction over a fake transcript node.
 *
 *   node okf-demo.js            full demo output (JSON on stdout)
 *   node okf-demo.js --quiet    same work, prints only `ok` (used by the startup benchmark)
 */
const { loadShellParsers, extractOkfDetail, analyzeShellCommand } = require('./okf-runtime');

const quiet = process.argv.includes('--quiet');

const SHELL_SAMPLES = [
  ['Bash', 'cat /d/work/kb/x.md'],
  ['Bash', 'sed -n \'1,20p\' docs/kb/a.md'],
  ['PowerShell', 'Get-Content D:\\work\\kb\\x.md'],
];

/** One assistant line with the given tool_use blocks, then one user line with their results. */
function fakeNode(cwd) {
  const uses = [
    { name: 'Read', input: { file_path: 'D:\\work\\kb\\x.md' } },
    { name: 'Bash', input: { command: 'cat /d/work/kb/sub/y.md' } },
    { name: 'Bash', input: { command: 'sed -n \'1,20p\' ../kb/a.md' } },
    { name: 'PowerShell', input: { command: 'Get-Content D:\\work\\kb\\z.md' } },
    { name: 'Read', input: { file_path: 'D:\\work\\app\\README.md' } },
  ].map((u, i) => ({ type: 'tool_use', id: `toolu_${i}`, ...u }));
  return [
    { type: 'assistant', cwd, message: { content: uses } },
    {
      type: 'user',
      cwd,
      message: {
        content: uses.map((u) => ({ type: 'tool_result', tool_use_id: u.id, content: '# title\nbody\n' })),
      },
    },
  ];
}

function main() {
  const t0 = process.hrtime.bigint();
  return loadShellParsers().then((parsers) => {
    const tInit = Number(process.hrtime.bigint() - t0) / 1e6;
    const parses = SHELL_SAMPLES.map(([tool, command]) => {
      const parser = tool === 'Bash' ? parsers.bash : parsers.powershell;
      const tree = parser.parse(command);
      const sexp = tree.rootNode.toString();
      tree.delete();
      const analysis = analyzeShellCommand(parsers, tool, command);
      return { tool, command, sexp, readAccess: analysis ? analysis.readAccess : null };
    });
    const entries = fakeNode('D:\\work\\app');
    // roots = the external KB root: keys come out relative to it.
    const external = extractOkfDetail(entries, ['D:/work/kb'], parsers).seq;
    // roots = the session repo only: every external path is filtered out by resolveRepoPath.
    const repoOnly = extractOkfDetail(entries, ['D:/work/app'], parsers).seq;
    const out = {
      node: process.version,
      initMs: Number(tInit.toFixed(1)),
      parses,
      extraction: {
        rootsExternal: external.map((s) => ({ ord: s.ord, op: s.op, path: s.path, offset: s.offset, limit: s.limit })),
        rootsRepoOnly: repoOnly.map((s) => ({ op: s.op, path: s.path })),
      },
    };
    process.stdout.write(quiet ? 'ok\n' : `${JSON.stringify(out, null, 2)}\n`);
    process.exit(0);
  });
}

main().catch((err) => {
  process.stderr.write(`okf-demo error: ${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
});
