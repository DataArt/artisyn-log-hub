import * as path from 'node:path';
import { run } from './exec.ts';

const GIT_TIMEOUT_MS = 5_000;

async function git(args: string[], cwd: string): Promise<string | null> {
  const result = await run('git', args, { cwd, timeoutMs: GIT_TIMEOUT_MS });
  const out = result.stdout.trim();
  return result.ok && out !== '' ? out : null;
}

/** `git rev-parse --show-toplevel` of `dir` (the folder the hook installer runs in), or `null` outside git. */
export async function gitTopLevel(dir: string): Promise<string | null> {
  const top = await git(['rev-parse', '--show-toplevel'], dir);
  return top === null ? null : path.normalize(top);
}

/**
 * Remove `user[:password]@` from a URL-scheme remote; scp-like remotes are returned unchanged.
 * Twin of the hook's `stripRemoteUserinfo` (`hook/.claude/telemetry_tool/git-context.js`), listed
 * in `docs/knowledgebase/twins-and-cross-cutting-rules.md`.
 */
export function stripRemoteUserinfo(url: string): string {
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(url);
  if (!scheme) return url;
  const rest = url.slice(scheme[0].length);
  const authorityEnd = rest.search(/[/?#]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  const at = authority.lastIndexOf('@');
  if (at === -1) return url;
  return scheme[0] + rest.slice(at + 1);
}

/**
 * The raw repository value the hook sends for `dir` (twin of the hook's `getGitContext`:
 * `remote || root`): the `origin` remote, else the first remote, with userinfo stripped; with no
 * remote the main repo root from `--git-common-dir`, so a linked worktree resolves to the main
 * checkout. `null` outside git. The server maps it to a repository in
 * `GET /api/v1/repositories/lookup`.
 */
export async function rawRepoValue(dir: string): Promise<string | null> {
  const commonDir = await git(['rev-parse', '--git-common-dir'], dir);
  if (commonDir === null) return null;
  let remote = await git(['remote', 'get-url', 'origin'], dir);
  if (remote === null) {
    const first = (await git(['remote'], dir))?.split('\n')[0]?.trim();
    remote = first ? await git(['remote', 'get-url', first], dir) : null;
  }
  if (remote !== null) {
    const stripped = stripRemoteUserinfo(remote);
    if (stripped !== '') return stripped;
  }
  return path.normalize(path.dirname(path.resolve(dir, commonDir)));
}
