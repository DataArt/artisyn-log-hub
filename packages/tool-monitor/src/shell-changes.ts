// What a shell command changed in the repository, read from the file diff that Claude Code records
// next to the result of a Bash call (`bashEditDiff`). Shared by the server (transcript) and the
// hook (`PostToolUse` payload). Rules and table test:
// docs/knowledgebase/algorithms/shell-file-changes.md.

export type ShellChangeKind = 'added' | 'modified' | 'deleted';

export interface ShellFileChange {
  filePath: string;
  /** Null when Claude Code named the file but recorded no diff of it. */
  added: number | null;
  removed: number | null;
  changeKind: ShellChangeKind;
}

export interface ShellChanges {
  files: ShellFileChange[];
  /** Changed files that Claude Code counted but did not name. */
  unnamedFiles: number;
}

type AnyRecord = Record<string, unknown>;

function asRecord(value: unknown): AnyRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as AnyRecord)
    : null;
}

function asPath(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function pathList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => asPath(v) !== null) : [];
}

function asCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/** `+` / `-` lines of the hunks; null when there is not one readable hunk. */
function countHunks(hunks: unknown): { added: number; removed: number } | null {
  if (!Array.isArray(hunks)) return null;
  let added = 0;
  let removed = 0;
  let readable = false;
  for (const hunk of hunks) {
    const lines = asRecord(hunk)?.['lines'];
    if (!Array.isArray(lines)) continue;
    readable = true;
    for (const line of lines) {
      if (typeof line !== 'string') continue;
      if (line.startsWith('+')) added += 1;
      else if (line.startsWith('-')) removed += 1;
    }
  }
  return readable ? { added, removed } : null;
}

/**
 * The changes recorded for one shell call, or null when none are: no diff was taken, Claude Code
 * skipped it for a git command that moves the working tree, or nothing changed. The diff format is
 * a public beta of Claude Code, so an unknown shape also gives null.
 */
export function readShellChanges(toolResult: unknown): ShellChanges | null {
  const diff = asRecord(asRecord(toolResult)?.['bashEditDiff']);
  if (diff === null || Boolean(diff['skipped'])) return null;

  const created = new Set(pathList(diff['createdFiles']));
  const deleted = new Set(pathList(diff['deletedFiles']));
  const files = new Map<string, ShellFileChange>();

  for (const entry of Array.isArray(diff['files']) ? diff['files'] : []) {
    const file = asRecord(entry);
    const filePath = asPath(file?.['filePath']);
    if (file === null || filePath === null || files.has(filePath)) continue;
    const counts = countHunks(file['hunks']);
    files.set(filePath, {
      filePath,
      added: counts?.added ?? null,
      removed: counts?.removed ?? null,
      changeKind:
        file['deleted'] === true || deleted.has(filePath)
          ? 'deleted'
          : file['created'] === true || created.has(filePath)
            ? 'added'
            : 'modified',
    });
  }

  let namedWithoutDiff = 0;
  for (const filePath of [...pathList(diff['changedFiles']), ...created, ...deleted]) {
    if (files.has(filePath)) continue;
    namedWithoutDiff += 1;
    files.set(filePath, {
      filePath,
      added: null,
      removed: null,
      changeKind: deleted.has(filePath) ? 'deleted' : created.has(filePath) ? 'added' : 'modified',
    });
  }

  const unnamedFiles = Math.max(0, (asCount(diff['moreFiles']) ?? 0) - namedWithoutDiff);
  return files.size === 0 && unnamedFiles === 0
    ? null
    : { files: [...files.values()], unnamedFiles };
}

/** Checks a `ShellChanges` value that came over the wire (the hook's `shell_result`). */
export function parseShellChanges(value: unknown): ShellChanges | null {
  const record = asRecord(value);
  if (record === null) return null;
  const files: ShellFileChange[] = [];
  for (const entry of Array.isArray(record['files']) ? record['files'] : []) {
    const file = asRecord(entry);
    const filePath = asPath(file?.['filePath']);
    if (file === null || filePath === null) continue;
    const added = asCount(file['added']);
    const removed = asCount(file['removed']);
    const known = added !== null && removed !== null;
    const kind = file['changeKind'];
    files.push({
      filePath,
      added: known ? added : null,
      removed: known ? removed : null,
      changeKind: kind === 'added' || kind === 'deleted' ? kind : 'modified',
    });
  }
  const unnamedFiles = asCount(record['unnamedFiles']) ?? 0;
  return files.length === 0 && unnamedFiles === 0 ? null : { files, unnamedFiles };
}
