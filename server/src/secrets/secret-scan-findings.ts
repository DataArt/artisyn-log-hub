/**
 * One scan of transcript lines into `secret_findings` rows (KB `secret-audit.md`): fields per
 * line (`extractFields`), detections (`detectSecrets`) and key files from git status
 * (`detectKeyFiles`). Pure apart from the time-limited team-pattern runner; no row holds a value.
 */
import { createHash } from 'crypto';
import type { secretFindings } from '../database/schema';
import { detectKeyFiles } from './key-files';
import { detectSecrets } from './secret-detection';
import type { DetectContext, ScanField, SecretSource } from './secret-types';
import { extractFields, type OpenToolUseMap } from './transcript-fields';

export type SecretFindingInsert = typeof secretFindings.$inferInsert;

/** Rule id of a FR-9 key-file finding; `location` holds the git status letters. */
export const KEY_FILE_RULE_ID = 'key-file';

export interface ScanTranscriptMeta {
  logId: number;
  sessionRowId: number;
  userId: number;
  /** `sessions.session_id` of a sub-agent transcript, else null. */
  subAgentId: string | null;
}

export interface ScanTranscriptResult {
  findings: SecretFindingInsert[];
  openToolUses: OpenToolUseMap;
  /** A git-status text was seen in the scanned lines. */
  hasGitStatus: boolean;
}

/** Stable id of one occurrence: log, line, field index in the line, rule, range start. */
export function occurrenceKeyOf(parts: readonly (string | number)[]): string {
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

function cut(value: string | null | undefined, max: number): string | null {
  if (value === undefined || value === null) return null;
  return value.length > max ? value.slice(0, max) : value;
}

function dateOf(value: string | undefined): Date | null {
  if (value === undefined) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function keyFileSource(lineFields: readonly ScanField[]): SecretSource {
  if (lineFields.some((f) => f.source === 'out-of:shell'))
    return 'out-of:shell';
  if (lineFields.some((f) => f.source === 'injected-meta')) {
    return 'injected-meta';
  }
  return 'attachment';
}

/**
 * Scans `lines` (elements of `logs.body` starting at index `startIndex`) with the open tool calls
 * left by the previous scan. Each field's index inside its line goes into the occurrence key, so
 * a full scan and an append scan give a line the same keys.
 */
export async function scanTranscriptLines(
  lines: readonly unknown[],
  startIndex: number,
  openToolUses: OpenToolUseMap,
  ctx: DetectContext,
  meta: ScanTranscriptMeta,
): Promise<ScanTranscriptResult> {
  const fields: ScanField[] = [];
  const localIndex: number[] = [];
  const findings: SecretFindingInsert[] = [];
  let open = openToolUses;
  let hasGitStatus = false;
  /** One key-file finding per transcript, repository and path (git status repeats per line). */
  const keyFilesSeen = new Set<string>();

  const base = {
    logId: meta.logId,
    sessionId: meta.sessionRowId,
    userId: meta.userId,
    subAgentId: cut(meta.subAgentId, 120),
  };

  lines.forEach((line, i) => {
    const lineIndex = startIndex + i;
    const extracted = extractFields(line, lineIndex, open);
    open = extracted.openToolUses;
    extracted.fields.forEach((f, k) => {
      fields.push(f);
      localIndex.push(k);
    });
    if (extracted.gitStatus.length === 0) return;
    hasGitStatus = true;
    const first = extracted.fields[0];
    const source = keyFileSource(extracted.fields);
    for (const gs of extracted.gitStatus) {
      for (const kf of detectKeyFiles(gs.text)) {
        // The key has no line: a later line (or a later append) repeating the same git status
        // hits ON CONFLICT DO NOTHING instead of adding a row.
        const keyParts = [
          meta.logId,
          KEY_FILE_RULE_ID,
          gs.repoDir ?? '',
          kf.path,
        ];
        const seenKey = keyParts.join('|');
        if (keyFilesSeen.has(seenKey)) continue;
        keyFilesSeen.add(seenKey);
        const context = {
          ...(gs.repoDir ? { repoDir: gs.repoDir } : {}),
          ...(kf.certBundle ? { certBundle: true } : {}),
        };
        findings.push({
          ...base,
          occurrenceKey: occurrenceKeyOf(keyParts),
          ruleId: KEY_FILE_RULE_ID,
          category: 'key-file',
          severity: kf.certBundle ? 'low' : 'high',
          source,
          messageId: cut(first?.messageId, 120),
          line: lineIndex,
          occurredAt: dateOf(first?.occurredAt),
          location: kf.status,
          filePath: kf.path,
          mask: cut(kf.looksLike, 120) ?? '',
          fingerprint: null,
          context: Object.keys(context).length > 0 ? context : null,
        });
      }
    }
  });

  const detections = await detectSecrets(fields, ctx);
  for (const d of detections) {
    const f = fields[d.fieldIndex];
    const line = f.line ?? startIndex;
    findings.push({
      ...base,
      occurrenceKey: occurrenceKeyOf([
        meta.logId,
        line,
        localIndex[d.fieldIndex],
        d.ruleId,
        d.range[0],
      ]),
      ruleId: cut(d.ruleId, 120) ?? '',
      category: d.category,
      severity: d.severity,
      source: cut(d.source, 40) ?? '',
      toolName: f.toolName ?? null,
      mcpServer: f.mcpServer ?? null,
      toolUseId: cut(f.toolUseId, 120),
      messageId: cut(f.messageId, 120),
      line,
      occurredAt: dateOf(f.occurredAt),
      location: d.location,
      filePath: d.filePath ?? null,
      mask: cut(d.mask, 120) ?? '',
      fingerprint: d.fingerprint,
      teamPatternId: d.teamPatternId ?? null,
      context: d.context ?? null,
    });
  }
  return { findings, openToolUses: open, hasGitStatus };
}
