/**
 * Sensitive files for the severity floor of the secret audit (algorithm doc
 * `secret-detection.md` rule 4): a value read from a file on the repository's secret-file list,
 * a key-named file, a `.env` or a known credential file — or printed from one by a shell command
 * (`cat .env`, `grep TOKEN .env`) — is at least `high`.
 */
import { keyFileLooksLike } from './key-files';
import { matchesSecretFileGlobs } from './secret-file-globs';
import { isCredentialFile } from './secret-rules';
import type { ScanField } from './secret-types';

/** `.env`, `.env.local`, `prod.env`: a dotenv file. */
const DOTENV = /(?:^|[\\/])(?:\.env(?:\.[^\\/]*)?|[^\\/]+\.env)$/i;

/**
 * A file named like a secrets store: `credentials.json`, `secrets.yaml`, `.secrets`,
 * `password.txt` — the whole base name is the word (plus an extension), so code such as
 * `secret-scan.ts` is not one.
 */
const SECRET_NAMED =
  /(?:^|[\\/])\.?(?:credentials?|secrets?|passwords?)(?:\.[A-Za-z0-9]+)?$/i;

/** True when the path names a file whose content is secret by nature or by the repo's list. */
export function isSensitiveFile(
  path: string,
  secretFileGlobs: readonly string[],
): boolean {
  if (path.length === 0) return false;
  return (
    DOTENV.test(path) ||
    SECRET_NAMED.test(path) ||
    isCredentialFile(path) ||
    keyFileLooksLike(path) !== null ||
    matchesSecretFileGlobs(path, secretFileGlobs)
  );
}

/** Shell commands that print a file's content. */
const READERS = new Set([
  'cat',
  'type',
  'more',
  'less',
  'head',
  'tail',
  'grep',
  'egrep',
  'rg',
  'findstr',
  'sed',
  'awk',
  'get-content',
  'gc',
  'bat',
  'strings',
  'xxd',
  'od',
  'select-string',
  'sls',
  'jq',
  'yq',
  'nl',
  'tac',
]);

/** Words that run the next word as the command: `sudo cat`, `exec cat`. */
const PREFIXES = new Set(['sudo', 'command', 'exec', 'nice', 'time', 'doas']);

/** A segment of a shell command (`;`, `&`, `|` separated) runs a reader on a sensitive file. */
export function commandReadsSensitiveFile(
  command: string,
  secretFileGlobs: readonly string[],
  depth = 0,
): boolean {
  // A command quoted inside another (`ssh host 'cat .env'`, `bash -c "grep … .env"`).
  if (depth < 3) {
    for (const q of command.matchAll(/"([^"]*)"|'([^']*)'/g)) {
      const inner = q[1] ?? q[2] ?? '';
      if (
        /\s/.test(inner) &&
        commandReadsSensitiveFile(inner, secretFileGlobs, depth + 1)
      )
        return true;
    }
  }
  for (const segment of command.split(/[;&|\n]+/)) {
    const raw: string[] = segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
    const tokens: string[] = raw.map((t) => t.replace(/^["']|["']$/g, ''));
    while (tokens.length > 1 && PREFIXES.has((tokens[0] ?? '').toLowerCase()))
      tokens.shift();
    const verb = (tokens[0] ?? '').split(/[\\/]/).pop()?.toLowerCase() ?? '';
    if (!READERS.has(verb)) continue;
    if (
      tokens
        .slice(1)
        .some((t) => !t.startsWith('-') && isSensitiveFile(t, secretFileGlobs))
    )
      return true;
  }
  return false;
}

/** The field shows the content of a sensitive file (rule 4 floor `high`). */
export function fieldFromSensitiveFile(
  field: ScanField,
  secretFileGlobs: readonly string[],
): boolean {
  if (
    (field.source === 'out-of:file-read' || field.source === 'file-read') &&
    field.filePath
  )
    return isSensitiveFile(field.filePath, secretFileGlobs);
  if (field.source === 'out-of:shell' && field.command)
    return commandReadsSensitiveFile(field.command, secretFileGlobs);
  return false;
}
