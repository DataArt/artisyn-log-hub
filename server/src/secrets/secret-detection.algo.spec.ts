/**
 * Table test for docs/knowledgebase/algorithms/secret-detection.md. Every secret-looking value in
 * the rows file is stored as an array of parts that this test joins (inside a transcript line or
 * an expected validation result: `{"$join": [parts]}`), so no literal fake key sits in the repo.
 *
 * Row kinds, by input:
 * - `fields`: `detectSecrets` over the given fields;
 * - `lines`: `extractFields` line by line (the open-call map carried, and JSON round-tripped at
 *   `appendAt` as the scan state does), then `detectSecrets` over the fields of the lines from
 *   `appendAt` on, and `detectKeyFiles` over their git-status texts;
 * - `gitStatus`: `detectKeyFiles` alone;
 * - `teamPattern`: `validateTeamPattern`;
 * - `repoUrl`: `visibilityProbeTarget` (the anonymous endpoint, or null);
 * - `probe`: `visibilityFromResponse` (an answer → public / private / unknown + reason);
 * - `keyFile`: `repoExposureOf` + `keyFileLevel` (the read-time level of a key file);
 * - `backoff`: `nextCheckDelayMinutes` (when the visibility check runs again);
 * - `ruleCatalog`: every rule id the engine can emit has an entry in the client's rule
 *   explanation catalog (`client/…/secrets/secret-rule-info.json`).
 */
import { readFileSync } from 'fs';
import { join as joinPath } from 'path';
import { creator as presetRecommend } from '@secretlint/secretlint-rule-preset-recommend';
import { CUSTOM_RULES } from './secret-rules';
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import { detectKeyFiles, type KeyFile } from './key-files';
import {
  keyFileLevel,
  matchOtherRepo,
  nextCheckDelayMinutes,
  repoExposureOf,
  visibilityFromResponse,
  visibilityProbeTarget,
  type ProbeHost,
  type ProbeResponse,
  type RepoExposure,
} from './repo-visibility';
import { detectSecrets } from './secret-detection';
import type { ScanField, SecretSource, TeamPatternSpec } from './secret-types';
import { validateTeamPattern } from './team-patterns';
import { extractFields, type OpenToolUseMap } from './transcript-fields';

type Text = string | string[];

interface FieldInput {
  text: Text;
  source: SecretSource;
  toolName?: string;
  mcpServer?: string;
  filePath?: string;
  command?: Text;
}

interface TeamPatternRowInput {
  regex: string;
  examplesMatch: Text[];
  examplesNoMatch?: Text[];
}

interface DetectInput {
  fields?: FieldInput[];
  lines?: unknown[];
  /** Lines before this index are an earlier append: extracted, not detected. */
  appendAt?: number;
  gitStatus?: Text;
  teamPattern?: TeamPatternRowInput;
  teamPatterns?: TeamPatternSpec[];
  secretFileGlobs?: string[];
  /** Hex HMAC key; rows without it use 32 zero bytes. */
  fpKey?: string;
  repoUrl?: string;
  ruleCatalog?: true;
  backoff?: { visibility: 'public' | 'private' | 'unknown'; failures: number };
  probe?: { host: ProbeHost; response: ProbeResponse };
  keyFile?: {
    context: { repoDir?: string; certBundle?: boolean } | null;
    repoUrl: string;
    manual?: boolean | null;
    probe?: RepoExposure['probe'];
    /** The owner's repository URLs, to map `context.repoDir` (`matchOtherRepo`). */
    ownerRepoUrls?: string[];
  };
}

interface DetectExpected {
  detections?: Record<string, unknown>[];
  fields?: Record<string, unknown>[];
  keyFiles?: KeyFile[];
  openToolUseIds?: string[];
  validation?: Record<string, unknown>;
  /** The line's git-status texts with their repository directory (`extractFields`). */
  gitStatus?: Record<string, unknown>[];
  probe?: unknown;
  visibility?: Record<string, unknown>;
  level?: Record<string, unknown>;
  /** Rule ids with no catalog entry. */
  missing?: string[];
  delayMinutes?: number;
}

/** Ids the engine emits besides `CUSTOM_RULES` and the preset (`team.<id>` is one entry `team`). */
const FIXED_RULE_IDS = [
  'private-key',
  'key-file',
  'secret-file-read',
  'context.credential-file-read',
  'team',
  'repo',
];
const PRESET_PREFIX = '@secretlint/secretlint-rule-';
const PRESET_SKIPPED = new Set(['filter-comments']);

/** Every rule id the engine can emit. */
function emittableRuleIds(): string[] {
  const ids = new Set<string>(FIXED_RULE_IDS);
  for (const r of CUSTOM_RULES) ids.add(r.id);
  for (const rule of presetRecommend.rules) {
    const short = rule.meta.id.replace(PRESET_PREFIX, '');
    if (PRESET_SKIPPED.has(short)) continue;
    for (const messageId of Object.keys(rule.messages ?? {})) {
      ids.add(`preset.${short}.${messageId}`);
    }
  }
  return [...ids].sort();
}

const join = (t: Text): string => (Array.isArray(t) ? t.join('') : t);

/** Replaces every `{"$join": [parts]}` with the joined string. */
function joinDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(joinDeep);
  if (v !== null && typeof v === 'object') {
    const r = v as Record<string, unknown>;
    const parts = r['$join'];
    if (Array.isArray(parts) && Object.keys(r).length === 1) {
      return parts.join('');
    }
    return Object.fromEntries(
      Object.entries(r).map(([k, x]) => [k, joinDeep(x)]),
    );
  }
  return v;
}

/** {@link joinDeep} over the values of an object (an expected `validation`: its examples echo values). */
function joinDeepRecord(r: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(r).map(([k, x]) => [k, joinDeep(x)]),
  );
}

function toField(f: FieldInput): ScanField {
  return {
    text: join(f.text),
    source: f.source,
    ...(f.toolName !== undefined ? { toolName: f.toolName } : {}),
    ...(f.mcpServer !== undefined ? { mcpServer: f.mcpServer } : {}),
    ...(f.filePath !== undefined ? { filePath: f.filePath } : {}),
    ...(f.command !== undefined ? { command: join(f.command) } : {}),
  };
}

function fromLines(input: DetectInput): {
  fields: ScanField[];
  gitStatusTexts: string[];
  gitStatus: Record<string, unknown>[];
  open: OpenToolUseMap;
} {
  const lines = (input.lines ?? []).map(joinDeep);
  const appendAt = input.appendAt ?? 0;
  let open: OpenToolUseMap = {};
  const fields: ScanField[] = [];
  const gitStatusTexts: string[] = [];
  const gitStatus: Record<string, unknown>[] = [];
  lines.forEach((line, i) => {
    if (i === appendAt && appendAt > 0) {
      // The scan state stores the map as jsonb between appends.
      open = JSON.parse(JSON.stringify(open)) as OpenToolUseMap;
    }
    const r = extractFields(line, i, open);
    open = r.openToolUses;
    if (i >= appendAt) {
      fields.push(...r.fields);
      gitStatusTexts.push(...r.gitStatusTexts);
      gitStatus.push(...r.gitStatus.map((g) => ({ ...g })));
    }
  });
  return { fields, gitStatusTexts, gitStatus, open };
}

const rows = loadExamples<DetectInput, DetectExpected>('secret-detection');

describe('secret-detection', () => {
  it.each(rows)('$id', async ({ input, expected }) => {
    if (input.backoff) {
      expect(
        nextCheckDelayMinutes(input.backoff.visibility, input.backoff.failures),
      ).toBe(expected.delayMinutes);
      return;
    }
    if (input.ruleCatalog) {
      const catalog = JSON.parse(
        readFileSync(
          joinPath(
            __dirname,
            '../../../client/src/viewer/pages/repository/secrets/secret-rule-info.json',
          ),
          'utf8',
        ),
      ) as Record<string, { title?: string; about?: string }>;
      const missing = emittableRuleIds().filter(
        (id) => !catalog[id]?.title || !catalog[id]?.about,
      );
      expect(missing).toEqual(expected.missing ?? []);
      return;
    }
    if (input.repoUrl !== undefined) {
      expect(visibilityProbeTarget(input.repoUrl)).toEqual(expected.probe);
      return;
    }
    if (input.probe) {
      expect(
        visibilityFromResponse(input.probe.host, input.probe.response),
      ).toEqual(expected.visibility);
      return;
    }
    if (input.keyFile) {
      const k = input.keyFile;
      const repo = repoExposureOf(k.repoUrl, k.manual ?? null, k.probe ?? null);
      const otherUrl =
        k.context?.repoDir && k.ownerRepoUrls
          ? matchOtherRepo(k.context.repoDir, k.ownerRepoUrls)
          : null;
      const other = otherUrl ? repoExposureOf(otherUrl, null, null) : null;
      expect({
        ...keyFileLevel(k.context, repo, other),
        isPublic: repo.isPublic,
      }).toEqual(expected.level);
      return;
    }
    if (input.teamPattern) {
      const v = validateTeamPattern({
        regex: input.teamPattern.regex,
        examplesMatch: input.teamPattern.examplesMatch.map(join),
        examplesNoMatch: (input.teamPattern.examplesNoMatch ?? []).map(join),
      });
      expect(v).toEqual(
        expect.objectContaining(joinDeepRecord(expected.validation ?? {})),
      );
      if (v.ok) expect(v.error).toBeUndefined();
      for (const r of v.results) {
        // Masks only: a mask never repeats the example's matched characters beyond head/tail.
        if (r.mask !== null) expect(r.mask).toMatch(/\(len \d+\)$/);
      }
      return;
    }
    if (input.gitStatus !== undefined) {
      expect(detectKeyFiles(join(input.gitStatus))).toEqual(
        expected.keyFiles ?? [],
      );
      return;
    }

    let fields: ScanField[];
    if (input.lines) {
      const r = fromLines(input);
      fields = r.fields;
      if (expected.keyFiles) {
        expect(r.gitStatusTexts.flatMap((t) => detectKeyFiles(t))).toEqual(
          expected.keyFiles,
        );
      }
      if (expected.gitStatus) {
        expect(
          r.gitStatus.map((g) => ({ repoDir: null, ...g, text: undefined })),
        ).toEqual(
          expected.gitStatus.map((g) => ({
            repoDir: null,
            ...g,
            text: undefined,
          })),
        );
      }
      if (expected.openToolUseIds) {
        expect(Object.keys(r.open)).toEqual(expected.openToolUseIds);
      }
      if (expected.fields) {
        expect(fields).toHaveLength(expected.fields.length);
        expected.fields.forEach((want, i) => {
          expect(fields[i]).toEqual(expect.objectContaining(want));
        });
      }
    } else {
      fields = (input.fields ?? []).map(toField);
    }

    const fpKey = Buffer.from(input.fpKey ?? '00'.repeat(32), 'hex');
    const detections = await detectSecrets(fields, {
      fpKey,
      ...(input.teamPatterns ? { teamPatterns: input.teamPatterns } : {}),
      ...(input.secretFileGlobs
        ? { secretFileGlobs: input.secretFileGlobs }
        : {}),
    });

    if (expected.detections) {
      expect(detections).toHaveLength(expected.detections.length);
      expected.detections.forEach((want, i) => {
        expect(detections[i]).toEqual(expect.objectContaining(want));
      });
    }

    for (const d of detections) {
      // No value ever leaves the engine: the found text is in no returned string.
      const value = fields[d.fieldIndex].text.slice(d.range[0], d.range[1]);
      if (value.length > 0) {
        expect(JSON.stringify(d)).not.toContain(
          JSON.stringify(value).slice(1, -1),
        );
      }
      if (d.fingerprint !== null) {
        expect(d.fingerprint).toMatch(/^[0-9a-f]{64}$/);
        expect(d.secretId).toBe(d.fingerprint.slice(0, 16));
      }
    }
  });
});
