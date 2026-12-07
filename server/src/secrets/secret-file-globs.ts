/**
 * The repo secret-file list of the secret audit (FR-12; algorithm doc
 * `docs/knowledgebase/algorithms/secret-detection.md`, Rules › 9): Claude Code `Read(...)` globs
 * matched against the path a file-read tool read.
 *
 * The scan does not know where the repository root is on the reader's machine, so a relative
 * glob matches at any directory boundary of the path (`./.env` matches `/w/repo/.env` and
 * `/w/repo/sub/.env`). That only adds `info` findings, never hides one.
 */

/** `Read(<glob>)` → `<glob>`; a bare glob is returned trimmed. */
export function unwrapReadRule(rule: string): string {
  const t = rule.trim();
  const m = /^Read\((.*)\)$/s.exec(t);
  return (m ? m[1] : t).trim();
}

function escapeRe(s: string): string {
  return s.replace(/[.+^$()|\\]/g, '\\$&');
}

/** Glob body → regex source: `**` any depth, `*` / `?` inside one segment, `{a,b}`, `[…]`. */
function globBody(glob: string): string {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          out += '(?:.*/)?';
        } else {
          out += '.*';
        }
      } else {
        out += '[^/]*';
      }
    } else if (c === '?') {
      out += '[^/]';
    } else if (c === '{') {
      const close = glob.indexOf('}', i);
      if (close < 0) {
        out += '\\{';
      } else {
        out += `(?:${glob
          .slice(i + 1, close)
          .split(',')
          .map(globBody)
          .join('|')})`;
        i = close;
      }
    } else if (c === '[') {
      const close = glob.indexOf(']', i + 1);
      if (close < 0) out += '\\[';
      else {
        out += glob.slice(i, close + 1).replace(/\\/g, '\\\\');
        i = close;
      }
    } else if (c === '}' || c === ']') {
      out += `\\${c}`;
    } else {
      out += escapeRe(c);
    }
  }
  return out;
}

/** Home directory prefixes `~` stands for. */
const HOME = '(?:~|(?:[a-z]:)?/(?:home|Users)/[^/]+|/root)';

/** Compiles one secret-file glob; null for an empty one. */
export function secretFileGlobRegex(rule: string): RegExp | null {
  let glob = unwrapReadRule(rule).replace(/\\/g, '/');
  if (glob.length === 0) return null;
  if (glob.endsWith('/')) glob += '**';
  let prefix: string;
  if (glob.startsWith('//')) {
    prefix = '^(?:[a-z]:)?';
    glob = glob.slice(1);
  } else if (glob.startsWith('~/')) {
    prefix = `^${HOME}`;
    glob = glob.slice(1);
  } else {
    // Relative to the settings / project root, which the scan does not know: any boundary.
    glob = glob.replace(/^\.\//, '').replace(/^\//, '');
    prefix = '(?:^|/)';
  }
  return new RegExp(`${prefix}${globBody(glob)}$`, 'i');
}

/** True when `filePath` (any OS separators) matches one of the globs. */
export function matchesSecretFileGlobs(
  filePath: string,
  globs: readonly string[],
): boolean {
  const p = filePath.replace(/\\/g, '/');
  for (const g of globs) {
    const re = secretFileGlobRegex(g);
    if (re !== null && re.test(p)) return true;
  }
  return false;
}
