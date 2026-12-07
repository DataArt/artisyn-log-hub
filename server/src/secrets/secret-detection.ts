/**
 * The secret detection engine (algorithm doc `docs/knowledgebase/algorithms/secret-detection.md`):
 * secretlint's recommend preset plus the built-in custom rules and the FR-2a private key detector,
 * the shared filters, the most-specific-rule merge, masks and HMAC fingerprints.
 *
 * Secret values never leave this module: from secretlint only `ruleId`, `messageId` and `range`
 * are read (its `message` and `data` carry the value and are dropped right after the call), and a
 * `Detection` holds a range, a mask and a fingerprint.
 */
import { lintSource } from '@secretlint/core';
import { creator as presetRecommend } from '@secretlint/secretlint-rule-preset-recommend';
import { findPrivateKeys } from './private-keys';
import {
  fingerprintValue,
  isPlaceholder,
  isDocWord,
  isWeakUrlPassword,
  maskPrivateKey,
  maskValue,
  secretIdOf,
} from './secret-mask';
import {
  githubChecksumOk,
  isCredentialFile,
  RANK,
  scanCustomRules,
  type RuleHit,
} from './secret-rules';
import { JWT_RULES, jwtContext, jwtNoAction } from './jwt-claims';
import { relativeToCwd, valueContext } from './secret-context';
import { fieldFromSensitiveFile } from './sensitive-files';
import { matchesSecretFileGlobs } from './secret-file-globs';
import { runTeamPattern } from './team-patterns';
import type {
  Detection,
  DetectContext,
  ScanField,
  SecretSeverity,
  SecretSource,
} from './secret-types';

const PRESET_ID = '@secretlint/secretlint-rule-preset-recommend';
const RULE_PREFIX = '@secretlint/secretlint-rule-';

/** The preset config: AWS key ids on, comment-based disabling off (a transcript decides nothing). */
const SECRETLINT_CONFIG = {
  rules: [
    {
      id: PRESET_ID,
      rule: presetRecommend,
      rules: [
        {
          id: '@secretlint/secretlint-rule-aws',
          options: { enableIDScanRule: true },
        },
        { id: '@secretlint/secretlint-rule-filter-comments', disabled: true },
      ],
    },
  ],
};

/** Separator between fields in the one secretlint source. */
const FIELD_SEPARATOR = '\n';

/** Placeholder written into `location` instead of a found value. */
export const SECRET_PLACEHOLDER = '[SECRET]';
/** Longest `location` kept. */
export const LOCATION_MAX = 300;

const SEVERITIES: readonly SecretSeverity[] = [
  'critical',
  'high',
  'medium',
  'low',
];

/** FR-6 severity of a source before any lowering. */
export function sourceSeverity(source: SecretSource): SecretSeverity {
  if (source === 'prompt') return 'critical';
  if (source.startsWith('into:')) return 'high';
  if (
    source === 'injected-meta' ||
    source === 'attachment' ||
    source === 'other'
  )
    return 'low';
  return 'medium';
}

const AWS_KEY_ID_RULE = 'preset.aws.AWSAccessKeyID';
const AWS_SECRET_KEY_RULE = 'preset.aws.AWSSecretAccessKey';

/** Lowers `critical` / `high` to `medium`. */
export function atMostMedium(severity: SecretSeverity): SecretSeverity {
  return severity === 'critical' || severity === 'high' ? 'medium' : severity;
}

/** Raises `medium` / `low` to `high` (a value shown from a sensitive file, rule 4). */
export function atLeastHigh(severity: SecretSeverity): SecretSeverity {
  return severity === 'medium' || severity === 'low' ? 'high' : severity;
}

/** Lowers a severity by `drop` levels, never below `low`. */
export function lowerSeverity(
  severity: SecretSeverity,
  drop: number,
): SecretSeverity {
  if (drop <= 0 || severity === 'info') return severity;
  const i = SEVERITIES.indexOf(severity);
  return SEVERITIES[Math.min(SEVERITIES.length - 1, i + drop)];
}

/** Preset rules whose range is a whole URL: the value is narrowed to its password. */
const URL_PASSWORD_RULES = new Set(['basicauth', 'database-connection-string']);
const URL_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^:/@\s]*:(?<v>[^@\s]+)@/di;

interface PresetHit {
  ruleId: string;
  messageId: string;
  range: [number, number];
}

/** One `lintSource` call over all fields; returns only ruleId / messageId / range. */
async function runPreset(content: string): Promise<PresetHit[]> {
  if (content.length === 0) return [];
  const result = await lintSource({
    source: {
      filePath: '/virtual/transcript.txt',
      content,
      contentType: 'text',
    },
    options: { config: SECRETLINT_CONFIG },
  });
  return result.messages.map((m) => ({
    ruleId: m.ruleId,
    messageId: m.messageId,
    range: [m.range[0], m.range[1]],
  }));
}

/** Index of the field that holds `offset`, by binary search over field starts. */
function fieldAt(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Preset messages that are no secret: an AWS account id is an identifier. */
const DROPPED_PRESET_MESSAGES = new Set(['aws.AWSAccountID']);

/**
 * A preset hit as a rule hit, or null when it is dropped: a disabled message, a GitHub token
 * whose CRC32 checksum fails (a made-up token), or a URL password that holds a quote.
 */
function presetToHit(
  hit: PresetHit,
  text: string,
  base: number,
): RuleHit | null {
  const short = hit.ruleId.startsWith(RULE_PREFIX)
    ? hit.ruleId.slice(RULE_PREFIX.length)
    : hit.ruleId;
  if (DROPPED_PRESET_MESSAGES.has(`${short}.${hit.messageId}`)) return null;
  let start = hit.range[0] - base;
  let end = Math.min(hit.range[1] - base, text.length);
  if (URL_PASSWORD_RULES.has(short)) {
    const m = URL_PASSWORD.exec(text.slice(start, end));
    const idx = m?.indices?.groups?.v;
    if (idx) {
      end = start + idx[1];
      start = start + idx[0];
    }
  }
  const value = text.slice(start, end);
  if (
    URL_PASSWORD_RULES.has(short) &&
    (value.includes('"') || isWeakUrlPassword(value))
  )
    return null;
  if (short === 'github' && githubChecksumOk(value) === false) return null;
  let severityDrop = 0;
  if (short === 'stripe' && /TEST/i.test(hit.messageId)) severityDrop = 1;
  const isKey = short === 'privatekey';
  return {
    ruleId: `preset.${short}.${hit.messageId}`,
    category: isKey ? 'private-key' : 'preset',
    rank: isKey ? RANK.specific : RANK.precise,
    start,
    end,
    severityDrop,
  };
}

/** Lowest rank first, then the longer range, then the earlier hit. */
function mergeHits(hits: RuleHit[]): RuleHit[] {
  const ordered = hits
    .map((h, i) => ({ h, i }))
    .sort(
      (a, b) =>
        a.h.rank - b.h.rank ||
        b.h.end - b.h.start - (a.h.end - a.h.start) ||
        a.i - b.i,
    );
  const kept: RuleHit[] = [];
  for (const { h } of ordered) {
    if (kept.some((k) => h.start < k.end && k.start < h.end)) continue;
    kept.push(h);
  }
  return kept.sort((a, b) => a.start - b.start);
}

function replaceValues(
  s: string | undefined,
  values: readonly string[],
): string | undefined {
  if (s === undefined) return undefined;
  let out = s;
  for (const v of values) out = out.split(v).join(SECRET_PLACEHOLDER);
  return out;
}

/**
 * Finds the secrets in a set of fields (one transcript, or the new lines of one). Returns one
 * detection per value occurrence, in field order then position order.
 */
export async function detectSecrets(
  fields: readonly ScanField[],
  ctx: DetectContext,
): Promise<Detection[]> {
  const starts: number[] = [];
  let offset = 0;
  for (const f of fields) {
    starts.push(offset);
    offset += f.text.length + FIELD_SEPARATOR.length;
  }
  const preset = await runPreset(
    fields.map((f) => f.text).join(FIELD_SEPARATOR),
  );

  const perField: RuleHit[][] = fields.map(() => []);
  const teamPerField: RuleHit[][] = fields.map(() => []);
  // Team and repository patterns (FR-2b): each runs once per call in a time-limited vm; rank
  // with Group 1. A repository pattern is rule `repo.<id>` and carries no team pattern id.
  for (const pattern of ctx.teamPatterns ?? []) {
    const isRepo = pattern.scope === 'repo';
    const run = runTeamPattern(
      pattern.regex,
      fields.map((f) => f.text),
    );
    if (run.status === 'time-limit') {
      if (isRepo) ctx.onRepoPatternTimeout?.(pattern.id);
      else ctx.onTeamPatternTimeout?.(pattern.id);
      continue;
    }
    if (run.status !== 'ok') continue;
    for (const m of run.matches) {
      teamPerField[m.textIndex].push({
        ruleId: `${isRepo ? 'repo' : 'team'}.${pattern.id}`,
        category: 'team',
        rank: RANK.precise,
        start: m.start,
        end: m.end,
        severityDrop: 0,
        severity: pattern.severity,
        ...(isRepo ? {} : { teamPatternId: pattern.id }),
      });
    }
  }
  for (const hit of preset) {
    const i = fieldAt(starts, hit.range[0]);
    const text = fields[i].text;
    if (hit.range[0] - starts[i] >= text.length) continue;
    const ruleHit = presetToHit(hit, text, starts[i]);
    if (ruleHit !== null) perField[i].push(ruleHit);
  }

  const out: Detection[] = [];
  const seen = new Set<string>();
  fields.forEach((field, fieldIndex) => {
    const text = field.text;
    const hits = perField[fieldIndex];
    for (const key of findPrivateKeys(text)) {
      hits.push({
        ruleId: 'private-key',
        category: 'private-key',
        rank: RANK.privateKey,
        start: key.start,
        end: key.end,
        severityDrop: key.encrypted ? 1 : 0,
        mask: maskPrivateKey(key.keyType, key.body.length),
        fpValue: key.body,
      });
    }
    hits.push(...scanCustomRules(field), ...teamPerField[fieldIndex]);

    const kept = mergeHits(
      hits.filter(
        (h) =>
          h.end > h.start &&
          (h.category === 'private-key' ||
            !isPlaceholder(text.slice(h.start, h.end))) &&
          !(
            h.ruleId === 'context.git-credentials-url' &&
            isWeakUrlPassword(text.slice(h.start, h.end))
          ) &&
          // A name / context / keyword rule whose value is a documentation word
          // (`-u user:password`, `Bearer token`) is an example, not a secret.
          !(
            (h.category === 'context' || h.category === 'keyword') &&
            isDocWord(text.slice(h.start, h.end))
          ),
      ),
    );
    const values = kept.map((h) => text.slice(h.start, h.end));
    const rel = (s: string | undefined) =>
      s === undefined ? undefined : relativeToCwd(s, field.cwd);
    const location =
      rel(replaceValues(field.command, values)) ??
      rel(replaceValues(field.filePath, values)) ??
      null;
    const filePath = rel(replaceValues(field.filePath, values));
    const base = sourceSeverity(field.source);
    const fromSensitiveFile = fieldFromSensitiveFile(
      field,
      ctx.secretFileGlobs ?? [],
    );

    kept.forEach((h, k) => {
      const fingerprint = fingerprintValue(h.fpValue ?? values[k], ctx.fpKey);
      // One finding per (line, source, rule, value): the same value repeated in a line is noise.
      const dupKey = `${field.line !== undefined ? `L${field.line}` : `F${fieldIndex}`}|${field.source}|${h.ruleId}|${fingerprint}`;
      if (seen.has(dupKey)) return;
      seen.add(dupKey);
      const jwt = JWT_RULES.has(h.ruleId) ? jwtContext(values[k]) : null;
      const noAction = jwt ? jwtNoAction(jwt, ctx.nowMs ?? Date.now()) : null;
      // An AWS key id with no secret key next to it is the public half alone: at most medium.
      const alone =
        h.ruleId === AWS_KEY_ID_RULE &&
        !kept.some((o) => o.ruleId === AWS_SECRET_KEY_RULE);
      let severity = h.severity ?? lowerSeverity(base, h.severityDrop);
      if (fromSensitiveFile) severity = atLeastHigh(severity);
      if (alone) severity = atMostMedium(severity);
      if (noAction) severity = 'info';
      out.push({
        ruleId: h.ruleId,
        category: h.category,
        severity,
        source: field.source,
        fieldIndex,
        range: [h.start, h.end],
        mask: h.mask ?? maskValue(values[k], h.ruleId),
        secretId: secretIdOf(fingerprint),
        fingerprint,
        location: location === null ? null : location.slice(0, LOCATION_MAX),
        ...(filePath !== undefined ? { filePath } : {}),
        ...(h.teamPatternId !== undefined
          ? { teamPatternId: h.teamPatternId }
          : {}),
        context: {
          ...valueContext(text, h.start, h.end),
          ...(h.keyword !== undefined ? { keyword: h.keyword } : {}),
          ...(jwt !== null ? { jwt } : {}),
          ...(noAction ? { noAction } : {}),
          ...(alone ? { alone: true } : {}),
        },
      });
    });

    // A file read with no value found in it: informational when the path is on the repo's
    // secret-file list (rule `secret-file-read`) or a built-in credential file (detector 9).
    const isFileRead =
      field.source === 'out-of:file-read' || field.source === 'file-read';
    const onList =
      isFileRead &&
      !!field.filePath &&
      matchesSecretFileGlobs(field.filePath, ctx.secretFileGlobs ?? []);
    if (
      kept.length === 0 &&
      isFileRead &&
      field.filePath &&
      (onList || isCredentialFile(field.filePath))
    ) {
      const name = field.filePath.replace(/\\/g, '/').split('/').pop() ?? '';
      out.push({
        ruleId: onList ? 'secret-file-read' : 'context.credential-file-read',
        category: 'secret-file-read',
        severity: 'info',
        source: field.source,
        fieldIndex,
        range: [0, 0],
        mask: name,
        secretId: null,
        fingerprint: null,
        location: relativeToCwd(field.filePath, field.cwd).slice(
          0,
          LOCATION_MAX,
        ),
        filePath: relativeToCwd(field.filePath, field.cwd),
      });
    }
  });
  return out;
}
