/**
 * Built-in custom rules of the secret audit beyond secretlint's recommend preset: Group 0 and 1
 * (precise formats), Group 2 (context detectors) and Group 3 (keyword detectors) of
 * `docs/tasks/.../secret-rules.md`, documented in
 * `docs/knowledgebase/algorithms/secret-detection.md`.
 *
 * Every rule returns the range of the **value** inside the field text (the named group `v`), never
 * the value itself; the engine masks and fingerprints it.
 */
import { crc32 } from 'zlib';
import type { ScanField, SecretCategory, SecretSeverity } from './secret-types';
import { assignedNameBefore, isIdLikeName } from './secret-context';
import { shannonEntropy } from './secret-mask';

/**
 * Merge rank: when several hits overlap, the lowest rank wins (then the longer range, then the
 * earlier rule). Group 0/1/preset beat Group 2, which beats Group 3.
 */
export const RANK = {
  privateKey: 0,
  specific: 1,
  precise: 2,
  generic: 3,
  context: 4,
  keyword: 5,
} as const;

/** One raw hit of a rule inside one field. */
export interface RuleHit {
  ruleId: string;
  category: SecretCategory;
  rank: number;
  start: number;
  end: number;
  /** Severity levels to subtract from the source severity (low confidence). */
  severityDrop: number;
  /** A mask that replaces the value mask (private keys). */
  mask?: string;
  /** The string to fingerprint instead of the raw value (private keys: the body only). */
  fpValue?: string;
  /** A fixed severity instead of the source severity (a team pattern's own severity). */
  severity?: SecretSeverity;
  /** The team pattern of a `team` hit. */
  teamPatternId?: number;
  /** The keyword that let a Group 3 keyword hit through. */
  keyword?: string;
}

export interface FieldRule {
  id: string;
  scan(field: ScanField): RuleHit[];
}

interface RegexRuleSpec {
  id: string;
  category: 'precise' | 'context' | 'keyword';
  rank?: number;
  /** Regex source; must contain the named group `v` (the value). */
  re: string;
  flags?: string;
  /** The rule runs only when the text contains one of these (cheap pre-filter). */
  hint?: readonly string[];
  /** Like `hint`, case-insensitive. */
  hintCi?: readonly string[];
  when?: (field: ScanField) => boolean;
  check?: (value: string, field: ScanField) => boolean;
  /** Keyword rules: one of these must appear within {@link KEYWORD_WINDOW} chars before the value. */
  keywords?: readonly string[];
  minLength?: number;
  minEntropy?: number;
  /** The value must contain a letter and a digit. */
  mixed?: boolean;
  severityDrop?: number;
}

/**
 * `name = value` rules: their value must be at least {@link ASSIGNMENT_MIN_LENGTH} chars and hold
 * no quote or comma (those matched JSON-array fragments and JS code, not a value).
 */
export const ASSIGNMENT_RULES: ReadonlySet<string> = new Set([
  'npmrc-auth',
  'nuget-cleartext-password',
  'pypirc-password',
  'context.pkcs12-password',
  'context.db-password',
  'context.cli-credential-write',
  'context.shell-assignment',
  'context.env-dump',
]);
export const ASSIGNMENT_MIN_LENGTH = 8;

export function assignmentValueOk(value: string): boolean {
  return value.length >= ASSIGNMENT_MIN_LENGTH && !/["',]/.test(value);
}

/** Chars before a keyword rule's value in which the keyword must appear. */
export const KEYWORD_WINDOW = 40;
/** Length floor of a Group 2 value. */
export const CONTEXT_MIN_LENGTH = 8;
/** Entropy floor (bits/char) of Group 2 detectors 2 and 3. */
export const CONTEXT_MIN_ENTROPY = 3.5;

const LB = String.raw`(?<![\w-])`;
const RB = String.raw`(?![\w-])`;
/** A quote, optionally JSON-escaped (`\"` inside a `tool_use` input). */
const Q = String.raw`\\?["']`;
/** A line start: text start, a real line break or a literal `\n`. */
const LS = String.raw`(?:^|\n|\\n)`;
/**
 * The rest of the same command line, lazily: stops at a real line break and at a literal `\n`
 * (a `tool_use` input is JSON-encoded), so a context rule's command word must be on the value's
 * own line.
 */
const SAME_LINE = String.raw`(?:(?!\\n)[^\n])*?`;
/** A shell value: stops at whitespace, quotes, a backslash and shell metacharacters. */
const SHV = String.raw`[^\s'"\`;&|\\$<>(){}]+`;

function regexRule(spec: RegexRuleSpec): FieldRule {
  const re = new RegExp(spec.re, `gd${spec.flags ?? ''}`);
  const category: SecretCategory = spec.category;
  const rank =
    spec.rank ??
    (spec.category === 'context'
      ? RANK.context
      : spec.category === 'keyword'
        ? RANK.keyword
        : RANK.precise);
  const severityDrop = spec.severityDrop ?? (category === 'keyword' ? 1 : 0);
  return {
    id: spec.id,
    scan(field) {
      const text = field.text;
      if (spec.when && !spec.when(field)) return [];
      if (spec.hint && !spec.hint.some((h) => text.includes(h))) return [];
      if (spec.hintCi) {
        const lower = text.toLowerCase();
        if (!spec.hintCi.some((h) => lower.includes(h))) return [];
      }
      const hits: RuleHit[] = [];
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        const idx = m.indices?.groups?.v;
        if (!idx) continue;
        const [start, end] = idx;
        const value = text.slice(start, end);
        if (spec.minLength !== undefined && value.length < spec.minLength)
          continue;
        if (
          spec.minEntropy !== undefined &&
          shannonEntropy(value) < spec.minEntropy
        )
          continue;
        if (spec.mixed && !(/[A-Za-z]/.test(value) && /\d/.test(value)))
          continue;
        if (ASSIGNMENT_RULES.has(spec.id) && !assignmentValueOk(value))
          continue;
        let keyword: string | undefined;
        if (spec.keywords) {
          const before = text
            .slice(Math.max(0, start - KEYWORD_WINDOW), start)
            .toLowerCase();
          keyword = spec.keywords.find((k) => before.includes(k.toLowerCase()));
          if (keyword === undefined) continue;
        }
        if (spec.check && !spec.check(value, field)) continue;
        hits.push({
          ruleId: spec.id,
          category,
          rank,
          start,
          end,
          severityDrop,
          ...(keyword !== undefined ? { keyword } : {}),
        });
      }
      return hits;
    },
  };
}

/** A precise token: `<prefix-and-body>` bounded by non-token characters. */
function token(id: string, body: string, extra: Partial<RegexRuleSpec> = {}) {
  return regexRule({
    id,
    category: 'precise',
    re: `${LB}(?<v>${body})${RB}`,
    ...extra,
  });
}

// ---- helpers used by checks ------------------------------------------------------------------

function base64UrlJson(part: string): unknown {
  try {
    const json = Buffer.from(part, 'base64url').toString('utf8');
    return JSON.parse(json) as unknown;
  } catch {
    return undefined;
  }
}

function isJwt(value: string): boolean {
  const header = base64UrlJson(value.split('.')[0]);
  return typeof header === 'object' && header !== null;
}

function isServiceRoleJwt(value: string): boolean {
  const payload = base64UrlJson(value.split('.')[1] ?? '');
  return (
    typeof payload === 'object' &&
    payload !== null &&
    Reflect.get(payload, 'role') === 'service_role'
  );
}

/** Jira / Confluence DC PAT: 44 base64 chars decoding to `<numeric id>:<random>`. */
function isJiraDcPat(value: string): boolean {
  const decoded = Buffer.from(value, 'base64').toString('latin1');
  return /^\d{6,}:/.test(decoded);
}

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Base62 of a non-negative integer, left-padded with `0` to `width`. */
function base62(n: number, width: number): string {
  let s = '';
  let v = n;
  while (v > 0) {
    s = BASE62[v % 62] + s;
    v = Math.floor(v / 62);
  }
  return s.padStart(width, '0');
}

/**
 * GitHub classic token checksum: `gh[pousr]_` + 30 random chars + 6 chars that are the base62
 * CRC32 of the 30 random chars. Returns null when the value is not of that shape.
 */
export function githubChecksumOk(value: string): boolean | null {
  const m = /^gh[pousr]_([A-Za-z0-9]{30})([A-Za-z0-9]{6})$/.exec(value);
  if (!m) return null;
  return base62(crc32(m[1]) >>> 0, 6) === m[2];
}

/** Secret-like env / variable name (detectors 2 and 8). */
export function isSecretName(name: string): boolean {
  return name
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .some(
      (seg) =>
        seg === 'PAT' ||
        /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)$/.test(seg),
    );
}

const isShellOut = (f: ScanField) => f.source === 'out-of:shell';

// ---- Group 0 -----------------------------------------------------------------------------------

const GROUP0: FieldRule[] = [
  regexRule({
    id: 'supabase-service-role',
    category: 'precise',
    rank: RANK.specific,
    re: `${LB}(?<v>eyJ[\\w-]{10,}\\.eyJ[\\w-]{10,}\\.[\\w-]{10,})${RB}`,
    hint: ['eyJ'],
    check: (v) => isJwt(v) && isServiceRoleJwt(v),
  }),
  regexRule({
    id: 'kubernetes-token',
    category: 'precise',
    rank: RANK.specific,
    re: `token:\\s*(?:${Q})?(?<v>eyJ[\\w-]{10,}\\.eyJ[\\w-]{10,}\\.[\\w-]{10,})${RB}`,
    hint: ['token:'],
    check: (v) => isJwt(v),
  }),
  regexRule({
    id: 'jwt',
    category: 'precise',
    rank: RANK.generic,
    re: `${LB}(?<v>eyJ[\\w-]{10,}\\.eyJ[\\w-]{10,}\\.[\\w-]{10,})${RB}`,
    hint: ['eyJ'],
    check: (v) => isJwt(v),
  }),
  token('google-api-key', 'AIza[\\w-]{35}', { hint: ['AIza'] }),
  regexRule({
    id: 'jira-dc-pat',
    category: 'precise',
    re: '(?<![A-Za-z0-9+/])(?<v>[MNO][A-Za-z0-9+/]{43})(?![A-Za-z0-9+/=])',
    check: isJiraDcPat,
  }),
  regexRule({
    id: 'azure-devops-pat',
    category: 'precise',
    re: '(?<![A-Za-z0-9])(?<v>[A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4})(?![A-Za-z0-9])',
    hint: ['AZDO'],
  }),
  regexRule({
    id: 'azure-devops-pat-legacy',
    category: 'precise',
    re: '(?<![A-Za-z0-9])(?<v>[a-z2-7]{52})(?![A-Za-z0-9])',
    mixed: true,
    minEntropy: 4,
  }),
  token(
    'youtrack-token',
    'perm[:-][A-Za-z0-9+/=_-]+\\.[A-Za-z0-9+/=_-]+\\.[A-Za-z0-9]{20,}',
    { hint: ['perm:', 'perm-'] },
  ),
  regexRule({
    id: 'atlassian-api-token',
    category: 'precise',
    re: '(?<![\\w-])(?<v>AT[AC]TT3[A-Za-z0-9_\\-=]{150,})(?![\\w=-])',
    hint: ['ATATT3', 'ATCTT3'],
  }),
  regexRule({
    id: 'loghub-api-key',
    category: 'precise',
    re: '(?<![a-z0-9-])(?<v>[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26})(?![a-z0-9-])',
    check: (v) =>
      v
        .split('-')
        .slice(1)
        .every((part) => /\d/.test(part)),
  }),
];

// ---- Group 1 -----------------------------------------------------------------------------------

const GROUP1: FieldRule[] = [
  token('anthropic-admin-key', 'sk-ant-admin01-[\\w-]{93}AA', {
    hint: ['sk-ant-admin01-'],
  }),
  token('anthropic-oauth-token', 'sk-ant-oat01-[\\w-]{80,128}', {
    hint: ['sk-ant-oat01-'],
  }),
  token('xai-api-key', 'xai-[0-9a-zA-Z_]{80}', { hint: ['xai-'] }),
  token('openrouter-api-key', 'sk-or-v1-[0-9a-f]{64}', { hint: ['sk-or-v1-'] }),
  token('replicate-api-token', 'r8_[0-9A-Za-z_-]{37}', { hint: ['r8_'] }),
  token('perplexity-api-key', 'pplx-[a-zA-Z0-9]{48}', { hint: ['pplx-'] }),
  token('huggingface-org-token', 'api_org_[A-Za-z]{34}', {
    hint: ['api_org_'],
  }),
  token('langsmith-api-key', 'lsv2_(?:pt|sk)_[a-f0-9]{32}_[a-f0-9]{10}', {
    hint: ['lsv2_'],
  }),
  token(
    'gitlab-token',
    '(?:gldt|glrt|glft|glsoat|glffct|glimt|glagent|gloas)-[\\w-]{20,}|glcbt-(?:[0-9a-fA-F]{1,5}_)?[\\w-]{20,}|glptt-[0-9a-f]{40}|GR1348941[\\w-]{20}',
    { hint: ['gl', 'GR1348941'] },
  ),
  regexRule({
    id: 'gitlab-routable-pat',
    category: 'precise',
    re: `${LB}(?<v>glpat-[\\w-]{27,300}\\.[0-9a-z]{2}[0-9a-z]{7})${RB}`,
    hint: ['glpat-'],
  }),
  token('pypi-token', 'pypi-AgEIcHlwaS5vcmc[\\w-]{50,1000}', {
    hint: ['pypi-AgEIcHlwaS5vcmc'],
  }),
  token('docker-oauth-token', 'dckr_oat_[\\w-]{32}', { hint: ['dckr_oat_'] }),
  regexRule({
    id: 'npmrc-auth',
    category: 'precise',
    re: `//[^\\s:]+/:_(?:authToken|auth|password)\\s*=\\s*(?<v>[^\\s'"\\\\]+)`,
    hint: [':_auth', ':_password'],
  }),
  regexRule({
    id: 'docker-config-auth',
    category: 'precise',
    re: `${Q}auth${Q}\\s*:\\s*${Q}(?<v>[A-Za-z0-9+/=]{8,})${Q}`,
    hint: ['auths'],
  }),
  regexRule({
    id: 'azure-entra-client-secret',
    category: 'precise',
    re: '(?<![\\w~.-])(?<v>[a-zA-Z0-9_~.]{3}\\dQ~[a-zA-Z0-9_~.-]{31,34})(?![\\w~.-])',
    hint: ['Q~'],
  }),
  regexRule({
    id: 'azure-storage-connection-string',
    category: 'precise',
    re: 'DefaultEndpointsProtocol=https?;AccountName=[^;\\s]+;AccountKey=(?<v>[A-Za-z0-9+/]{86}==)',
    hint: ['AccountKey='],
  }),
  regexRule({
    id: 'azure-sas-token',
    category: 'precise',
    re: `[?&]sv=\\d{4}-\\d{2}-\\d{2}&[^\\s"'<>]*?\\bsig=(?<v>[A-Za-z0-9%+/=]{10,})`,
    hint: ['sig='],
  }),
  regexRule({
    id: 'azure-app-configuration',
    category: 'precise',
    re: 'Endpoint=https://[^;\\s]+\\.azconfig\\.io;Id=[^;\\s]+;Secret=(?<v>[A-Za-z0-9+/=]{20,})',
    hint: ['azconfig.io'],
  }),
  token('google-oauth-client-secret', 'GOCSPX-[A-Za-z0-9_-]{28}', {
    hint: ['GOCSPX-'],
  }),
  regexRule({
    id: 'google-oauth-access-token',
    category: 'precise',
    re: `${LB}(?<v>ya29\\.[A-Za-z0-9_-]{10,})${RB}`,
    hint: ['ya29.'],
  }),
  regexRule({
    id: 'google-adc-refresh-token',
    category: 'precise',
    re: `${Q}refresh_token${Q}\\s*:\\s*${Q}(?<v>[^"'\\\\\\s]{10,})${Q}`,
    hint: ['authorized_user'],
  }),
  token('digitalocean-token', 'do[por]_v1_[a-f0-9]{64}', { hint: ['_v1_'] }),
  token(
    'terraform-cloud-token',
    '[a-z0-9]{14}\\.atlasv1\\.[a-z0-9_=-]{60,70}',
    {
      hint: ['.atlasv1.'],
    },
  ),
  token('supabase-token', 'sbp_[a-z0-9]{40}|sb_secret_[A-Za-z0-9_-]{30,}', {
    hint: ['sbp_', 'sb_secret_'],
  }),
  token('doppler-token', 'dp\\.pt\\.[a-zA-Z0-9]{43}', { hint: ['dp.pt.'] }),
  token('pulumi-token', 'pul-[a-f0-9]{40}', { hint: ['pul-'] }),
  regexRule({
    id: 'flyio-token',
    category: 'precise',
    re: `${LB}(?<v>fo1_[\\w-]{43}|fm[12][ar]?_[A-Za-z0-9+/]{100,}={0,3})(?![\\w+/=-])`,
    hint: ['fo1_', 'fm1', 'fm2'],
  }),
  token('heroku-api-key', 'HRKU-AA[0-9a-zA-Z_-]{58}', { hint: ['HRKU-'] }),
  token('openshift-token', 'sha256~[\\w-]{43}', { hint: ['sha256~'] }),
  regexRule({
    id: 'planetscale-token',
    category: 'precise',
    re: `${LB}(?<v>pscale_(?:tkn|oauth|pw)_[\\w=.-]{32,64})(?![\\w=.-])`,
    hint: ['pscale_'],
  }),
  token(
    'age-secret-key',
    'AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}',
    {
      hint: ['AGE-SECRET-KEY-1'],
    },
  ),
  token('alibaba-access-key-id', 'LTAI[a-zA-Z0-9]{20}', { hint: ['LTAI'] }),
  token('stripe-webhook-secret', 'whsec_[A-Za-z0-9]{32,}', {
    hint: ['whsec_'],
  }),
  regexRule({
    id: 'slack-workflow-webhook',
    category: 'precise',
    re: 'hooks\\.slack\\.com/(?:workflows|triggers)/(?<v>[A-Za-z0-9+/]{43,56})(?![A-Za-z0-9+/])',
    hint: ['hooks.slack.com/'],
  }),
  regexRule({
    id: 'discord-webhook',
    category: 'precise',
    re: 'https://discord(?:app)?\\.com/api/webhooks/\\d{17,19}/(?<v>[\\w-]{68})(?![\\w-])',
    hint: ['/api/webhooks/'],
  }),
  regexRule({
    id: 'telegram-bot-token',
    category: 'precise',
    re: '(?<![\\w-])(?<v>\\d{8,10}:A[\\w-]{34})(?![\\w-])',
    hint: [':A'],
  }),
  token('notion-legacy-token', 'secret_[A-Za-z0-9]{43}', {
    hintCi: ['notion'],
  }),
  token(
    'sentry-token',
    'sntryu_[a-f0-9]{64}|sntrys_eyJpYXQiO[A-Za-z0-9+/=_]{50,}',
    { hint: ['sntryu_', 'sntrys_'] },
  ),
  token('newrelic-key', 'NRAK-[A-Z0-9]{27}|NRII-[\\w-]{32}|NRJS-[a-f0-9]{19}', {
    hint: ['NRAK-', 'NRII-', 'NRJS-'],
  }),
  regexRule({
    id: 'grafana-legacy-key',
    category: 'precise',
    re: `${LB}(?<v>eyJrIjoi[A-Za-z0-9]{70,400}={0,3})(?![\\w=-])`,
    hint: ['eyJrIjoi'],
  }),
  token('dynatrace-token', 'dt0c01\\.[A-Z0-9]{24}\\.[A-Z0-9]{64}', {
    hint: ['dt0c01.'],
  }),
  token('postman-api-key', 'PMAK-[a-f0-9]{24}-[a-f0-9]{34}', {
    hint: ['PMAK-'],
  }),
  token('airtable-pat', 'pat[A-Za-z0-9]{14}\\.[a-f0-9]{64}', {
    hint: ['pat'],
  }),
  token('twilio-api-key', 'SK[0-9a-fA-F]{32}', { hint: ['SK'] }),
  token('brevo-api-key', 'xkeysib-[a-f0-9]{64}-[a-z0-9]{16}', {
    hint: ['xkeysib-'],
  }),
  token(
    'sourcegraph-token',
    'sgp_(?:[a-f0-9]{16}|local)_[a-f0-9]{40}|sgp_[a-f0-9]{40}',
    { hint: ['sgp_'] },
  ),
  token('rubygems-api-key', 'rubygems_[a-f0-9]{48}', { hint: ['rubygems_'] }),
  token('clojars-token', 'CLOJARS_[a-z0-9]{60}', { hint: ['CLOJARS_'] }),
  token(
    'harness-token',
    '(?:pat|sat)\\.[\\w-]{22}\\.[A-Za-z0-9]{24}\\.[A-Za-z0-9]{20}',
    { hint: ['pat.', 'sat.'] },
  ),
  regexRule({
    id: 'kubernetes-client-key',
    category: 'precise',
    re: 'client-key-data:\\s*(?<v>[A-Za-z0-9+/=]{100,})',
    hint: ['client-key-data:'],
  }),
  kubernetesSecretRule(),
  regexRule({
    id: 'aws-session-token',
    category: 'precise',
    re: `aws_session_token${Q}?\\s*[=:]\\s*(?:${Q})?(?<v>[A-Za-z0-9/+=]{100,})`,
    flags: 'i',
    hintCi: ['aws_session_token'],
  }),
  regexRule({
    id: 'nuget-cleartext-password',
    category: 'precise',
    re: `<add\\s+key=${Q}ClearTextPassword${Q}\\s+value=${Q}(?<v>[^"'\\\\]+)${Q}`,
    hint: ['ClearTextPassword'],
  }),
  regexRule({
    id: 'pypirc-password',
    category: 'precise',
    re: `${LS}[ \\t]*password[ \\t]*[=:][ \\t]*(?<v>[^\\s\\\\]+)`,
    hint: ['[pypi]', '[testpypi]'],
  }),
];

/** `kind: Secret` manifest: every `name: <base64>` line under `data:` is a value. */
function kubernetesSecretRule(): FieldRule {
  const kind = /kind:\s*Secret\b/;
  const data = /(?:^|\n|\\n)data:/;
  const line = new RegExp(
    String.raw`(?:\n|\\n)[ \t]+(?<name>[\w.-]+):[ \t]*(?<v>[A-Za-z0-9+/]{8,}={0,2})[ \t]*(?=\r?\n|\\n|$)`,
    'gd',
  );
  /** The end of the `data:` block: the next line that is not indented. */
  const blockEnd = /(?:\r?\n|\\n)(?=[^ \t\r\n\\])/;
  return {
    id: 'kubernetes-secret-manifest',
    scan(field) {
      const text = field.text;
      if (!kind.test(text)) return [];
      const d = data.exec(text);
      if (!d) return [];
      const hits: RuleHit[] = [];
      const after = text.slice(d.index + d[0].length);
      const end = blockEnd.exec(after);
      const block = text.slice(
        d.index,
        end ? d.index + d[0].length + end.index : text.length,
      );
      for (const m of block.matchAll(line)) {
        const idx = m.indices?.groups?.v;
        if (!idx) continue;
        if (isIdLikeName(m.groups?.name ?? '')) continue;
        hits.push({
          ruleId: 'kubernetes-secret-manifest',
          category: 'precise',
          rank: RANK.precise,
          start: d.index + idx[0],
          end: d.index + idx[1],
          severityDrop: 0,
        });
      }
      return hits;
    },
  };
}

// ---- Group 2: context detectors ------------------------------------------------------------------

const TOKEN_PRINTING_CLI =
  /(?:^|[\s;&|(])(?:gh\s+auth\s+token|glab\s+auth\s+status\b[^\n]*\s-t\b|az\s+account\s+get-access-token|gcloud\s+auth\s+(?:application-default\s+)?print-access-token|aws\s+sts\s+get-session-token|aws\s+configure\s+get\s+\S*secret\S*|vault\s+print\s+token|npm\s+token\s+create|op\s+read)\b/i;

const ENV_DUMP_CLI =
  /^\s*(?:env|printenv|set|(?:Get-ChildItem|gci|dir|ls)\s+env:|docker\s+inspect\b|kubectl\s+get\s+secrets?\b.*-o\s*yaml|heroku\s+config\b)/i;

const CREDENTIAL_FILE_PATTERNS: readonly RegExp[] = [
  /(?:^|\/)\.ssh\/id_[^/]*$/,
  /(?:^|\/)(?:~|home\/[^/]+|Users\/[^/]+|root)\/(?:\.aws\/credentials|\.kube\/config|\.docker\/config\.json|\.npmrc|\.pypirc|\.netrc|_netrc|\.git-credentials|\.config\/gh\/hosts\.yml)$/i,
  /\.(?:pem|p12|pfx)$/i,
];

/** Detector 9: a built-in credential file (FR-12 default list extension). */
export function isCredentialFile(filePath: string): boolean {
  const p = filePath.replace(/\\/g, '/');
  if (/\.pub$/i.test(p)) return false;
  return CREDENTIAL_FILE_PATTERNS.some((re) => re.test(p));
}

const GROUP2: FieldRule[] = [
  // 1. curl auth headers and -u user:pass
  regexRule({
    id: 'context.curl-auth',
    category: 'context',
    re: String.raw`\b(?:curl|wget|http|https|xh|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b${SAME_LINE}-H\s*(?:\\?["'])?\s*(?:Authorization:\s*(?:Bearer|Basic|Token)\s+|X-Api-Key:\s*)(?<v>[A-Za-z0-9._~+/=:-]+)`,
    flags: 'i',
    hintCi: ['curl'],
    minLength: CONTEXT_MIN_LENGTH,
  }),
  regexRule({
    id: 'context.curl-auth',
    category: 'context',
    re: String.raw`\b(?:curl|wget)\b${SAME_LINE}\s(?:-u|--user)\s+(?:\\?["'])?[^\s:'"\\]+:(?<v>[^\s'"\\]+)`,
    hintCi: ['curl'],
    minLength: CONTEXT_MIN_LENGTH,
  }),
  // 3. DB password on a command line
  regexRule({
    id: 'context.db-password',
    category: 'context',
    re: String.raw`(?:\bmysql(?:dump)?\b[^\n;&|]*?\s(?:-p|--password=)|\b(?:PGPASSWORD|MYSQL_PWD)=(?:\\?["'])?|\bsqlcmd\b[^\n;&|]*?\s-P\s*|\bmongo(?:sh)?\b[^\n;&|]*?\s(?:-p|--password)[\s=]+|\bredis-cli\b[^\n;&|]*?\s-a\s+)(?<v>${SHV})`,
    minLength: CONTEXT_MIN_LENGTH,
    minEntropy: CONTEXT_MIN_ENTROPY,
  }),
  // 2. secret-named assignment in a shell command
  regexRule({
    id: 'context.shell-assignment',
    category: 'context',
    re: String.raw`(?:^|[\s;&|(]|\\n)(?:export\s+|set\s+|setx\s+|\$env:)(?<name>[A-Za-z_][A-Za-z0-9_]*)(?:\s*=\s*|\s+)(?:\\?["'])?(?<v>${SHV})`,
    minLength: CONTEXT_MIN_LENGTH,
    minEntropy: CONTEXT_MIN_ENTROPY,
  }),
  regexRule({
    id: 'context.shell-assignment',
    category: 'context',
    re: String.raw`(?:^|[;&|(]|\n|\\n)\s*(?<name>[A-Za-z_][A-Za-z0-9_]*)=(?:\\?["'])?(?<v>${SHV})(?:\\?["'])?[ \t]+[A-Za-z.\/]`,
    minLength: CONTEXT_MIN_LENGTH,
    minEntropy: CONTEXT_MIN_ENTROPY,
  }),
  // 4. git URL with credentials (a command, or `git remote -v` output)
  regexRule({
    id: 'context.git-credentials-url',
    category: 'context',
    re: String.raw`\bgit\s+(?:clone|push|pull|fetch|remote\s+add|remote\s+set-url)\b[^\n;&|]*?https?://[^\s:@/'"\\]+:(?<v>[^\s@/'"\\]+)@`,
    minLength: CONTEXT_MIN_LENGTH,
  }),
  regexRule({
    id: 'context.git-credentials-url',
    category: 'context',
    re: String.raw`(?:^|\n)\S+\s+https?://[^\s:@/]+:(?<v>[^\s@/]+)@\S+\s+\((?:fetch|push)\)`,
    when: isShellOut,
    minLength: CONTEXT_MIN_LENGTH,
  }),
  // 5. secret-named MCP argument
  regexRule({
    id: 'context.mcp-argument',
    category: 'context',
    re: String.raw`\\?"(?:api_key|apikey|api-key|token|access_token|password|secret|client_secret|authorization)\\?"\s*:\s*\\?"(?:Bearer\s+|Basic\s+|Token\s+)?(?<v>[^"\\]+)\\?"`,
    flags: 'i',
    when: (f) => f.source === 'into:mcp',
    minLength: 12,
  }),
  // 6. output of a token-printing CLI
  regexRule({
    id: 'context.token-cli-output',
    category: 'context',
    re: String.raw`^\s*(?<v>[^\s]+)\s*$`,
    when: (f) =>
      isShellOut(f) && !!f.command && TOKEN_PRINTING_CLI.test(f.command),
    minLength: CONTEXT_MIN_LENGTH,
  }),
  regexRule({
    id: 'context.token-cli-output',
    category: 'context',
    re: String.raw`(?:accessToken|SecretAccessKey|SessionToken|Token)["']?\s*[:=|]\s*["']?(?<v>[A-Za-z0-9._~+/=-]{16,})`,
    when: (f) =>
      isShellOut(f) && !!f.command && TOKEN_PRINTING_CLI.test(f.command),
  }),
  // 7. credential written through a CLI
  regexRule({
    id: 'context.cli-credential-write',
    category: 'context',
    re: String.raw`(?:\baws\s+configure\s+set\s+(?:\S+\.)?aws_secret_access_key\s+|\bdocker\s+login\b[^\n;&|]*?\s(?:-p|--password)[\s=]+|\bnpm\s+config\s+set\s+//\S+:_authToken[\s=]+|\bkubectl\s+create\s+secret\b[^\n;&|]*?--from-literal=[^=\s]+=)(?:\\?["'])?(?<v>${SHV})`,
    minLength: CONTEXT_MIN_LENGTH,
  }),
  // 8. environment dump
  regexRule({
    id: 'context.env-dump',
    category: 'context',
    re: String.raw`(?:^|\n|")(?<name>[A-Za-z_][A-Za-z0-9_]*)(?:=|:[ \t]+|[ \t]{2,})(?<v>[^\s"]+)`,
    when: (f) => isShellOut(f) && !!f.command && ENV_DUMP_CLI.test(f.command),
    minLength: CONTEXT_MIN_LENGTH,
  }),
  // 10. PKCS#12 password
  regexRule({
    id: 'context.pkcs12-password',
    category: 'context',
    re: String.raw`\bopenssl\b${SAME_LINE}-pass(?:in|out|word)?\s+pass:(?<v>${SHV})`,
    hintCi: ['.pfx', '.p12'],
    minLength: CONTEXT_MIN_LENGTH,
  }),
];

/** Detectors 2 and 8 need the secret-like NAME of their match. */
const NAMED_RULES = new Set(['context.shell-assignment', 'context.env-dump']);

// ---- Group 3: keyword detectors ------------------------------------------------------------------

function keyword(
  id: string,
  keywords: readonly string[],
  value: string,
  mixed = true,
  check?: (value: string) => boolean,
): FieldRule {
  return regexRule({
    id: `keyword.${id}`,
    category: 'keyword',
    re: `${LB}(?<v>${value})${RB}`,
    hintCi: keywords.map((k) => k.toLowerCase()),
    keywords,
    mixed,
    ...(check ? { check } : {}),
  });
}

const GROUP3: FieldRule[] = [
  keyword('mistral', ['mistral', 'MISTRAL_API_KEY'], '[A-Za-z0-9]{32}'),
  keyword(
    'cohere',
    ['cohere', 'CO_API_KEY', 'COHERE_API_KEY'],
    '[A-Za-z0-9]{40}',
  ),
  keyword('deepseek', ['deepseek', 'DEEPSEEK_API_KEY'], 'sk-[a-z0-9]{32}'),
  keyword('together', ['together', 'TOGETHER_API_KEY'], '[a-f0-9]{64}'),
  keyword(
    'fireworks',
    ['fireworks', 'FIREWORKS_API_KEY'],
    'fw_[a-zA-Z0-9]{20,40}',
  ),
  keyword('elevenlabs', ['elevenlabs', 'ELEVEN_API_KEY'], 'sk_[a-f0-9]{48}'),
  keyword(
    'datadog',
    ['datadog', 'DD_API_KEY', 'DD_APP_KEY'],
    '[a-z0-9]{32,40}',
  ),
  keyword('jfrog', ['jfrog', 'artifactory'], '[a-z0-9]{73}|[a-z0-9]{64}'),
  keyword('bitbucket', ['bitbucket'], '[a-z0-9=_-]{64}|[a-z0-9]{32}'),
  keyword('netlify', ['netlify', 'NETLIFY_AUTH_TOKEN'], '[a-z0-9=_-]{40,46}'),
  keyword('mailgun', ['mailgun'], 'key-[a-f0-9]{32}'),
  keyword(
    'cloudflare',
    ['cloudflare', 'CF_API_KEY'],
    '[a-f0-9]{37}|[\\w-]{40}',
  ),
  keyword(
    'atlassian',
    ['jira', 'confluence', 'atlassian'],
    '[a-z0-9]{20}[a-f0-9]{4}',
    true,
    // An all-hex value is an id (a Jira accountId is 24 hex); a random token of this shape is
    // all-hex with p ≈ 3e-9.
    (v) => /[g-z]/.test(v),
  ),
  keyword(
    'discord-bot',
    ['discord'],
    '[\\w-]{24}\\.[\\w-]{6}\\.[\\w-]{27}',
    false,
  ),
];

/** Every built-in custom rule, in merge tie-break order. */
export const CUSTOM_RULES: readonly FieldRule[] = [
  ...GROUP0,
  ...GROUP1,
  ...GROUP2,
  ...GROUP3,
];

/**
 * Runs every custom rule over one field. Detectors 2 and 8 keep a hit only when the matched name
 * is secret-like; the name is re-read from the text right before the value.
 */
export function scanCustomRules(field: ScanField): RuleHit[] {
  const hits: RuleHit[] = [];
  for (const rule of CUSTOM_RULES) {
    for (const hit of rule.scan(field)) {
      if (
        NAMED_RULES.has(hit.ruleId) &&
        (!nameBeforeIsSecret(field.text, hit.start) ||
          isPathValue(field.text.slice(hit.start, hit.end)))
      )
        continue;
      hits.push(hit);
    }
  }
  return hits;
}

/**
 * The identifier that ends right before `= / : / spaces / quote` in front of `start` is
 * secret-like and does not name a file or directory (`*_FILE`, `*_PATH`, `*_DIR`).
 */
function nameBeforeIsSecret(text: string, start: number): boolean {
  const name = assignedNameBefore(text, start);
  return (
    name !== null && isSecretName(name) && !/_(?:FILE|PATH|DIR)$/i.test(name)
  );
}

/** A value that is a path: `~/`, `/`, `./`, `../`, or a drive letter `X:\` / `X:/`. */
export function isPathValue(value: string): boolean {
  return /^(?:~\/|\/|\.\.?\/|[A-Za-z]:[\\/])/.test(value);
}
