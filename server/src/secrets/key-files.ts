/**
 * FR-9 key-file detector of the secret audit (algorithm doc
 * `docs/knowledgebase/algorithms/secret-detection.md`, Rules › 7): a key-named file that
 * `git status` lists as staged, modified or renamed. Reads only paths and status letters, never a
 * file's content. The git-status texts come from `extractFields` (`gitStatusTexts`): the
 * `prompt_snapshot` system prompt, the `session_context` attachment and `git status` output in a
 * shell `tool_result`.
 */

/** The FR-9 name patterns, as the UI lists them. */
export const KEY_FILE_PATTERNS: readonly string[] = [
  '*.key',
  '*.pem',
  '*.p12',
  '*.pfx',
  '*.jks',
  '*.keystore',
  '*.ppk',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'pat.*',
];

/** Status letters that count (FR-9); untracked `??`, ignored `!!`, deleted, copied do not. */
export type KeyFileStatus = 'A' | 'AM' | 'M' | 'R';

export interface KeyFile {
  /** The path as `git status` prints it (repo-relative), quotes removed. */
  path: string;
  status: KeyFileStatus;
  /** What the name looks like: the matching pattern, or `SSH private key` for `id_*`. */
  looksLike: string;
  /** A `.pem` named like a certificate / CA bundle / chain: probably public. */
  certBundle?: true;
}

/** A `*.pem` whose name says bundle, CA, chain or cert: probably a public certificate file. */
export function isCertBundleName(path: string): boolean {
  const name = (path.replace(/\\/g, '/').split('/').pop() ?? '').toLowerCase();
  if (!name.endsWith('.pem')) return false;
  const stem = name.slice(0, -4);
  return (
    /bundle|chain|cert/.test(stem) ||
    /(?:^|[^a-z])ca(?:[^a-z]|$)|^ca/.test(stem)
  );
}

const SSH_KEY_NAMES = new Set(['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']);
const KEY_EXTENSIONS = [
  '.key',
  '.pem',
  '.p12',
  '.pfx',
  '.jks',
  '.keystore',
  '.ppk',
];

/** `looksLike` of a key-named path, or null when the name matches no FR-9 pattern. */
export function keyFileLooksLike(path: string): string | null {
  const name = (path.replace(/\\/g, '/').split('/').pop() ?? '').toLowerCase();
  if (name.startsWith('pat.') && name.length > 4) return 'pat.*';
  if (SSH_KEY_NAMES.has(name)) return 'SSH private key';
  for (const ext of KEY_EXTENSIONS) {
    if (name.length > ext.length && name.endsWith(ext)) return `*${ext}`;
  }
  return null;
}

function unquote(p: string): string {
  const t = p.trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"')
    ? t.slice(1, -1)
    : t;
}

/** A rename `old -> new` names the new path. */
function renamedTarget(p: string): string {
  const i = p.lastIndexOf(' -> ');
  return i >= 0 ? p.slice(i + 4) : p;
}

/** Status from the two porcelain letters, or null when the entry does not count. */
function porcelainStatus(x: string, y: string): KeyFileStatus | null {
  if (x === 'A') return y === 'M' ? 'AM' : y === ' ' ? 'A' : null;
  if (x === 'R') return 'R';
  if ((x === 'M' && (y === ' ' || y === 'M')) || (x === ' ' && y === 'M'))
    return 'M';
  return null;
}

const PORCELAIN_LINE = /^([ MADRCU?!])([ MADRCU?!]) (.+)$/;
const LONG_LINE = /^\s+(new file|modified|renamed):\s+(.+)$/;

/**
 * Key files in one git-status text (short / porcelain `XY path` lines, or the long form with
 * `new file:` / `modified:` / `renamed:`). In a Claude Code `gitStatus` block only the lines after
 * `Status:` and before `Recent commits:` are read. One entry per path, in first-seen order; a
 * path listed both as a new file and as modified is `AM`.
 */
export function detectKeyFiles(gitStatusText: string): KeyFile[] {
  let lines = gitStatusText.split(/\r?\n/);
  const statusAt = lines.findIndex((l) => l.trim() === 'Status:');
  if (statusAt >= 0) {
    lines = lines.slice(statusAt + 1);
    const end = lines.findIndex((l) => l.trim() === 'Recent commits:');
    if (end >= 0) lines = lines.slice(0, end);
  }
  const byPath = new Map<string, KeyFile>();
  const add = (rawPath: string, status: KeyFileStatus): void => {
    const path = unquote(renamedTarget(unquote(rawPath)));
    const looksLike = keyFileLooksLike(path);
    if (looksLike === null) return;
    const prev = byPath.get(path);
    if (prev === undefined) {
      byPath.set(path, {
        path,
        status,
        looksLike,
        ...(isCertBundleName(path) ? { certBundle: true as const } : {}),
      });
    } else if (
      (prev.status === 'A' && status === 'M') ||
      (prev.status === 'M' && status === 'A')
    ) {
      prev.status = 'AM';
    }
  };
  for (const line of lines) {
    // git warnings (`warning: in the working copy of '…'`) name files but are no status line.
    if (/^\s*(?:warning|hint|error|fatal):/i.test(line)) continue;
    const long = LONG_LINE.exec(line);
    if (long) {
      const kind = long[1];
      add(long[2], kind === 'new file' ? 'A' : kind === 'renamed' ? 'R' : 'M');
      continue;
    }
    const short = PORCELAIN_LINE.exec(line);
    if (short) {
      const status = porcelainStatus(short[1], short[2]);
      if (status !== null) add(short[3], status);
    }
  }
  return [...byPath.values()];
}
