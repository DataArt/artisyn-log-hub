/**
 * Shared display helpers of the secret audit views (repo Secrets tab, Settings › Secret files,
 * team Secret patterns, the session Secrets tab): severity chips, the sub-tab URL param and the
 * link to a finding's transcript line. No secret value ever reaches these helpers — only masks,
 * rule ids, sources and value-free locations.
 */
import { useSearchParams } from 'react-router-dom';
import { routes } from '../../../hooks/useHashRoute';
import type {
  KeyFileLevel,
  RepoExposure,
  SecretSeverity,
  SecretValueContext,
  FirstSeenElsewhere,
  SessionLabel,
} from '../../../../models/secrets';
import { keyFileSentence } from './secret-exposure-ui';
import { maskShort, ruleInfo } from './secret-rule-info';

export const SECRET_SEVERITIES: readonly SecretSeverity[] = [
  'critical',
  'high',
  'medium',
  'low',
  'info',
];

/** Pale status chips (ui-principles: failure = red, attention = amber, neutral = slate). */
const SEVERITY_CLASS: Record<string, string> = {
  critical: 'bg-red-50 text-red-700 ring-1 ring-red-200',
  high: 'bg-orange-50 text-orange-700 ring-1 ring-orange-200',
  medium: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
  low: 'bg-slate-50 text-slate-700 ring-1 ring-slate-200',
  info: 'bg-sky-50 text-sky-700 ring-1 ring-sky-100',
};

export function severityClass(severity: string): string {
  return SEVERITY_CLASS[severity] ?? SEVERITY_CLASS.low;
}

/** `into:*` (the value left Claude Code) is red, `out-of:*` amber, anything else neutral. */
export function sourceClass(source: string): string {
  if (source.startsWith('into:'))
    return 'bg-red-50 text-red-700 ring-1 ring-red-100';
  if (source.startsWith('out-of:'))
    return 'bg-amber-50 text-amber-800 ring-1 ring-amber-100';
  return 'bg-slate-50 text-slate-700 ring-1 ring-slate-200';
}

/** Repo Secrets sub-tabs, in bar order, mirrored into the `stab` URL param. */
export const SECRET_SUB_TABS = ['findings', 'ok', 'key-files'] as const;
export type SecretSubTab = (typeof SECRET_SUB_TABS)[number];

export function parseSecretSubTab(raw: string | null): SecretSubTab {
  return raw !== null && (SECRET_SUB_TABS as readonly string[]).includes(raw)
    ? (raw as SecretSubTab)
    : 'findings';
}

/**
 * URL-backed sub-tab of the repo Secrets tab (`stab`, the param Settings uses for its own
 * sub-tabs; only one of the two main tabs is open at a time). The default is dropped from the URL.
 */
export function useSecretSubTab(): {
  subTab: SecretSubTab;
  setSubTab: (next: SecretSubTab) => void;
} {
  const [searchParams, setSearchParams] = useSearchParams();
  const subTab = parseSecretSubTab(searchParams.get('stab'));
  function setSubTab(next: SecretSubTab) {
    const params = new URLSearchParams(searchParams);
    if (next === 'findings') params.delete('stab');
    else params.set('stab', next);
    setSearchParams(params, { replace: true });
  }
  return { subTab, setSubTab };
}

/** The URL param naming a finding's transcript line: `<logId>:<line>` (read by the Logs tab). */
export const SECRET_LINE_PARAM = 'sline';

/**
 * Link to the session Logs tab at a finding's line: `tu` (the existing tool-call deep link)
 * when the finding is in a tool call, and always `sline=<logId>:<line>`.
 */
export function secretLineHref(
  repoId: number,
  teamId: number | undefined,
  target: {
    sessionId: string;
    logId: number;
    line: number;
    toolUseId?: string | null;
  },
): string {
  const q = new URLSearchParams();
  q.set('session', target.sessionId);
  q.set('tab', 'logs');
  if (target.toolUseId) q.set('tu', target.toolUseId);
  q.set(SECRET_LINE_PARAM, `${target.logId}:${target.line}`);
  const base =
    teamId !== undefined
      ? routes.teamRepo(teamId, repoId)
      : routes.repo(repoId);
  return `${base}?${q.toString()}`;
}

/** Link to the repo Secrets tab, optionally at a sub-tab (`ok` = Marked OK). */
export function repoSecretsHref(
  repoId: number,
  teamId: number | undefined,
  subTab: SecretSubTab = 'findings',
): string {
  const base =
    teamId !== undefined
      ? routes.teamRepo(teamId, repoId)
      : routes.repo(repoId);
  const q = new URLSearchParams();
  q.set('mtab', 'secrets');
  if (subTab !== 'findings') q.set('stab', subTab);
  return `${base}?${q.toString()}`;
}

/** The `sline` value of a finding: `<logId>:<line>`. */
export function secretLineKey(f: { logId: number; line: number }): string {
  return `${f.logId}:${f.line}`;
}

/** The MCP tool of a finding: the last `__` part of `mcp__<server>__<tool>`. */
export function mcpToolOf(toolName: string | null): string {
  if (!toolName) return '';
  return toolName.split('__').pop() ?? toolName;
}

/** Link to a session of this repository (its default tab). */
export function sessionHref(
  repoId: number,
  teamId: number | undefined,
  sessionId: string,
): string {
  const base =
    teamId !== undefined
      ? routes.teamRepo(teamId, repoId)
      : routes.repo(repoId);
  return `${base}?session=${encodeURIComponent(sessionId)}`;
}

/** First 4 chars of a session id, as the wireframes show it (`a91f…`). */
export function shortSessionId(sessionId: string): string {
  return sessionId.length > 6 ? `${sessionId.slice(0, 4)}…` : sessionId;
}

/** `YYYY-MM-DD HH:mm` in local time, `—` when unknown. */
export function formatSecretTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Query keys of the secret audit, so every mutation invalidates the same set. */
export const secretQueryKeys = {
  all: ['secrets'] as const,
  report: (repoId: number, teamId?: number) =>
    ['secrets', 'report', repoId, teamId ?? null] as const,
  keyFiles: (repoId: number, teamId?: number) =>
    ['secrets', 'key-files', repoId, teamId ?? null] as const,
  okMarks: (repoId: number, teamId?: number) =>
    ['secrets', 'ok-marks', repoId, teamId ?? null] as const,
  secretFiles: (repoId: number, teamId?: number) =>
    ['secrets', 'secret-files', repoId, teamId ?? null] as const,
  session: (sessionId: string) => ['secrets', 'session', sessionId] as const,
  teamAggregates: (teamId: number) =>
    ['secrets', 'team-aggregates', teamId] as const,
  teamPatterns: (teamId: number) =>
    ['secrets', 'team-patterns', teamId] as const,
  repoPatterns: (repoId: number, teamId?: number) =>
    ['secrets', 'repo-patterns', repoId, teamId ?? null] as const,
};

// ---- Plain-language diagnosis of a finding (no value: rule, category, source, context) --------

/** What the diagnosis and the "Found in" cell read of one occurrence. */
export interface DiagnosisOccurrence {
  source: string;
  toolName: string | null;
  mcpServer: string | null;
  /** Command or file path, value replaced; may hold a local path (never shown whole). */
  location: string | null;
  filePath?: string | null;
  /** Index of the transcript line (named in "your prompt (transcript line N)"). */
  line?: number;
}

/** An occurrence with what its finding is: the input of {@link secretDiagnosis}. */
export interface DiagnosisFinding extends DiagnosisOccurrence {
  ruleId: string;
  category: string;
  mask: string;
  context?: SecretValueContext | null;
  /** The same value was in an earlier session: "Seen again: …". */
  seenAgain?: boolean;
  /** Where the value was first seen (with `seenAgain`). */
  firstSeenElsewhere?: FirstSeenElsewhere | null;
  /** A key file's read-time level and the repository it is about. */
  keyFileLevel?: KeyFileLevel | null;
  repo?: RepoExposure | null;
}

/** Last segment of a `/` or `\` path: a file is only ever named by its base name. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]+/).filter((p) => p.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : path;
}

const WINDOWS_DIRS =
  /(?<![A-Za-z0-9])[A-Za-z]:[\\/]+(?:[^\s"'`*?<>|\\/]+[\\/]+)*/g;
const POSIX_DIRS =
  /(?<![\w.:~-])\/(?:Users|home|root|mnt|tmp|var|opt|srv|workspaces?)(?:\/+[^\s"'`/]+)*\/+/g;
/** MSYS / Git Bash `/d/x/…` and Cygwin `/cygdrive/d/x/…` drive paths. */
const MSYS_DIRS =
  /(?<![\w.:~-])\/(?:cygdrive\/)?[A-Za-z](?=\/)(?:\/+[^\s"'`/]+)*\/+/g;
/** The Windows long-path prefix `\\?\`. */
const LONG_PATH_PREFIX = /\\\\\?\\/g;

/**
 * Text with the directories of every absolute local path removed (base names stay): Windows
 * `X:\…`, MSYS `/x/…`, Cygwin `/cygdrive/x/…`, `\\?\X:\…` and home / system POSIX paths.
 * Paths under the session's repository are already stored repo-relative by the scan.
 */
export function stripLocalPaths(text: string): string {
  return text
    .replace(LONG_PATH_PREFIX, '')
    .replace(WINDOWS_DIRS, '')
    .replace(MSYS_DIRS, '')
    .replace(POSIX_DIRS, '');
}

/** "a" or "an" before a number written in digits: an 8, an 11, an 18, an 80…, a 24. */
export function articleFor(n: number): 'a' | 'an' {
  const s = String(n);
  return s.startsWith('8') || s === '11' || s === '18' || /^1[18]\d{2}$/.test(s)
    ? 'an'
    : 'a';
}

/** A command on one line, local directories removed, cut to `max` chars with `…`. */
export function shortCommand(command: string, max = 80): string {
  const flat = stripLocalPaths(command)
    .replace(/`/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return cutAtBoundary(flat, max);
}

/**
 * `text` cut to about `max` chars at a word or path boundary: a cut inside a path keeps its file
 * name (`cat docs/…/secret-detection.json`), never `secret-detection.js…`.
 */
export function cutAtBoundary(text: string, max: number): string {
  if (text.length <= max) return text;
  const space = text.lastIndexOf(' ', max);
  const tokenStart = space + 1;
  const tokenEnd = text.indexOf(' ', max);
  const token = text.slice(tokenStart, tokenEnd < 0 ? undefined : tokenEnd);
  const slash = token.lastIndexOf('/');
  if (slash > 0 && tokenStart + slash > max - 40) {
    // Keep the start of the path up to a separator, then the file name.
    const head = text.slice(0, tokenStart);
    const firstSep = token.indexOf('/');
    const base = token.slice(slash + 1);
    const lead = token.slice(0, firstSep);
    return `${head}${lead}/…/${base}${tokenEnd < 0 ? '' : ' …'}`;
  }
  return `${text.slice(0, space > max * 0.6 ? space : max)}…`;
}

const FILE_SOURCES = new Set([
  'into:file-write',
  'out-of:file-read',
  'file-read',
]);

/** Base name of the file an occurrence is about, when it is about one. */
function fileNameOf(o: DiagnosisOccurrence): string | null {
  const path = o.filePath ?? (FILE_SOURCES.has(o.source) ? o.location : null);
  return path ? baseName(path) : null;
}

/** The shell command of a shell occurrence (its stored location). */
function commandOf(o: DiagnosisOccurrence): string | null {
  return o.source.endsWith(':shell') && o.location ? o.location : null;
}

/** FR-5 source of an occurrence in words: "came back from file `x.key` Claude read". */
export function secretHappened(o: DiagnosisOccurrence): string {
  const file = fileNameOf(o);
  const cmd = commandOf(o);
  const tool = o.toolName ? ` (${mcpToolOf(o.toolName)})` : '';
  const server = o.mcpServer ?? 'unknown';
  switch (o.source) {
    case 'prompt':
      return o.line !== undefined
        ? `was typed into your prompt (transcript line ${o.line})`
        : 'was typed into your prompt';
    case 'into:shell':
      return `was put into a shell command Claude ran${tool}`;
    case 'into:mcp':
      return `was sent to MCP server ${server}${tool}`;
    case 'into:file-write':
      return file
        ? `was written into file \`${file}\` by Claude`
        : 'was written into a file by Claude';
    case 'into:file-read':
      return `was put into a file search Claude ran${tool}`;
    case 'into:web':
      return 'was sent in a web request';
    case 'into:subagent':
      return 'was passed to a sub-agent';
    case 'out-of:shell':
      return cmd
        ? `came back in the output of \`${shortCommand(cmd, 60)}\``
        : 'came back in the output of a shell command';
    case 'out-of:mcp':
      return `came back from MCP server ${server}`;
    case 'out-of:file-read':
      return file
        ? `came back from the ${o.toolName ?? 'Read'} of \`${file}\``
        : 'came back from a file Claude read';
    case 'file-read':
      return file
        ? `was in file \`${file}\` attached to the conversation`
        : 'was in a file attached to the conversation';
    case 'out-of:web':
      return 'came back from a web page or request';
    case 'out-of:subagent':
      return "came back in a sub-agent's answer";
    case 'model-text':
      return 'was written by Claude in its reply';
    case 'injected-meta':
      return 'was in context Claude Code added automatically';
    case 'attachment':
      return 'was in an attachment';
    default:
      if (o.source.startsWith('into:')) return `was passed to a tool${tool}`;
      if (o.source.startsWith('out-of:')) return `came back from a tool${tool}`;
      return 'was in other transcript content';
  }
}

/** How far a source carried the value: a later occurrence that went further is named too. */
function sourceWeight(source: string): number {
  if (
    source === 'into:mcp' ||
    source === 'into:web' ||
    source === 'into:subagent'
  )
    return 5;
  if (source.startsWith('into:')) return 4;
  if (source === 'prompt') return 3;
  if (source.startsWith('out-of:') || source === 'file-read') return 2;
  if (source === 'model-text') return 1;
  return 0;
}

const DO_ROTATE =
  'Rotate it; keep it in a file or env var that a script reads, so Claude never sees it.';
const DO_ROTATE_IF_REAL =
  'Rotate it if it is real; next time let a script use it without printing it.';

function doFor(source: string): string {
  return source === 'prompt' || source.startsWith('into:')
    ? DO_ROTATE
    : DO_ROTATE_IF_REAL;
}

/** Provider of a Group 3 keyword rule (`keyword.<id>`). */
const KEYWORD_PROVIDERS: Record<string, string> = {
  mistral: 'Mistral',
  cohere: 'Cohere',
  deepseek: 'DeepSeek',
  together: 'Together AI',
  fireworks: 'Fireworks',
  elevenlabs: 'ElevenLabs',
  datadog: 'Datadog',
  jfrog: 'JFrog',
  bitbucket: 'Bitbucket',
  netlify: 'Netlify',
  mailgun: 'Mailgun',
  cloudflare: 'Cloudflare',
  atlassian: 'Atlassian',
  'discord-bot': 'Discord bot',
};

/** What a Group 2 context rule saw, as "looks like <label>". */
const CONTEXT_LABELS: Record<string, string> = {
  'context.curl-auth': 'a curl auth header',
  'context.db-password': 'a database password on a command line',
  'context.shell-assignment': 'a secret-named shell variable',
  'context.git-credentials-url': 'a password in a git URL',
  'context.mcp-argument': 'a secret-named MCP argument',
  'context.token-cli-output': 'a token printed by a CLI',
  'context.cli-credential-write': 'a credential written through a CLI',
  'context.env-dump': 'a secret-named variable in an environment dump',
  'context.pkcs12-password': 'a PKCS#12 password',
};

/** A name that says "identifier": `id`, `accountId`, `user_id`, `sha256`, `etag`, … */
export function isIdLikeKey(key: string): boolean {
  return (
    /^(?:id|uuid|guid|hash|sha\d*|etag|digest|checksum|commit|rev)$/i.test(
      key,
    ) || /(?:Id|_id|Ids|_ids|Uuid|Hash|_hash|Sha)$/.test(key)
  );
}

/** A name that says "secret" (the server's `isSecretName`, plus HTTP auth headers). */
export function isSecretLikeKey(key: string): boolean {
  return key
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .some(
      (seg) =>
        seg === 'PAT' ||
        seg === 'AUTHORIZATION' ||
        /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)$/.test(seg),
    );
}

type Shape = NonNullable<SecretValueContext['shape']>;

const CHARSET_WORDS: Record<Shape['charset'], string> = {
  uuid: 'UUID',
  hex: 'hex value',
  'alnum-lower': 'lowercase letters-and-digits value',
  alnum: 'letters-and-digits value',
  base64url: 'base64url value',
  base64: 'base64 value',
  mixed: 'value',
};

const CHARSET_SHORT: Record<Shape['charset'], string> = {
  uuid: 'UUID',
  hex: 'hex',
  'alnum-lower': 'a-z0-9',
  alnum: 'A-Za-z0-9',
  base64url: 'base64url',
  base64: 'base64',
  mixed: 'chars',
};

/** "a 24-character hex value", "an 8-character value", "a 36-character UUID". */
export function shapeText(shape: Shape): string {
  return `${articleFor(shape.len)} ${shape.len}-character ${CHARSET_WORDS[shape.charset]}`;
}

/**
 * The chip next to a mask: what the value was assigned to and its character class
 * (`accountId · hex`, `GITHUB_TOKEN · base64url`). The length is not repeated (the mask sentence
 * has it); null without a stored key.
 */
export function contextChipText(
  ctx: SecretValueContext | null | undefined,
): string | null {
  if (!ctx?.key) return null;
  const charset = ctx.shape?.charset;
  return charset && charset !== 'mixed'
    ? `${ctx.key} · ${CHARSET_SHORT[charset]}`
    : ctx.key;
}

/** Where a low-confidence value sat: "the JSON output of `cmd`", "file `x`", "your prompt". */
function whereText(f: DiagnosisFinding): string {
  const cmd = commandOf(f);
  const file = fileNameOf(f);
  const json = f.context?.container === 'json' ? 'JSON ' : '';
  if (f.source === 'out-of:shell')
    return cmd
      ? `the ${json}output of \`${shortCommand(cmd, 60)}\``
      : `the ${json}output of a shell command`;
  if (f.source === 'into:shell')
    return cmd ? `the command \`${shortCommand(cmd, 60)}\`` : 'a shell command';
  if (file) return `file \`${file}\``;
  if (f.source === 'prompt') return 'your prompt';
  if (f.source === 'into:mcp')
    return `a call to MCP server ${f.mcpServer ?? 'unknown'}`;
  if (f.source === 'out-of:mcp')
    return `the answer of MCP server ${f.mcpServer ?? 'unknown'}`;
  if (f.source === 'model-text') return "Claude's reply";
  if (f.source === 'injected-meta') return 'context Claude Code added';
  if (f.source.startsWith('into:')) return 'a tool call';
  if (f.source.startsWith('out-of:')) return 'a tool result';
  return 'the transcript';
}

const CHECK = '→ Check it; mark OK if it is not.';

/** Keyword / context rules: the §3 sentences, built from the stored context. */
function lowConfidenceDiagnosis(f: DiagnosisFinding): string {
  const ctx = f.context;
  const isKeyword = f.category === 'keyword';
  const provider =
    KEYWORD_PROVIDERS[f.ruleId.replace(/^keyword\./, '')] ?? 'provider';
  const label = CONTEXT_LABELS[f.ruleId] ?? 'a secret';
  if (!ctx?.shape) {
    return isKeyword
      ? `Possibly a ${provider} token (guessed from a keyword) ${secretHappened(f)}. ${CHECK}`
      : `Possibly ${label} ${secretHappened(f)}. ${CHECK}`;
  }
  const shape = shapeText(ctx.shape);
  const Shape = shape.charAt(0).toUpperCase() + shape.slice(1);
  const where = whereText(f);
  const key = ctx.key;
  const keyword = ctx.keyword;
  if (key && isIdLikeKey(key))
    return `${Shape} under \`${key}\` in ${where} — looks like an ID, most likely not a secret. → Mark OK if so.`;
  if (key && isSecretLikeKey(key))
    return `${Shape} stored as \`${key}\` in ${where} — the name says it is a secret. → Rotate it if it is real.`;
  if (key)
    return keyword
      ? `${Shape} under \`${key}\` in ${where}, near the word "${keyword}" — may be a ${provider} token. ${CHECK}`
      : `${Shape} under \`${key}\` in ${where} — looks like ${label}. ${CHECK}`;
  return keyword
    ? `${Shape} near the word "${keyword}" in ${where} — may be a ${provider} token. ${CHECK}`
    : `${Shape} in ${where} — looks like ${label}. ${CHECK}`;
}

const HIGH_CONFIDENCE = new Set(['preset', 'precise', 'private-key']);

/**
 * The plain-language line at the top of a finding: `<What> <happened>. → <Do>`, about the origin
 * occurrence `f`; `later` occurrences add "Later also: …" when one carried the value further.
 * Files are named by base name only. Code spans are written in backticks.
 */
export function secretDiagnosis(
  f: DiagnosisFinding,
  later: readonly DiagnosisOccurrence[] = [],
): string {
  if (f.category === 'key-file') {
    return keyFileSentence({
      path: stripLocalPaths(f.filePath ?? f.mask),
      status: f.location,
      source: f.source,
      level: f.keyFileLevel,
      repo: f.repo,
      repoDir: f.context?.repoDir,
    });
  }
  const text = valueDiagnosis(f, later);
  if (!f.seenAgain) return text;
  const first = f.firstSeenElsewhere;
  const where = first
    ? `First seen in \`${repoDisplayOf(first.repoUrl)}\`${first.at ? ` · ${formatSecretTime(first.at)}` : ''}`
    : 'First seen elsewhere (another session or repository)';
  return `${where} — this is a repeat: ${text}`;
}

/** {@link secretDiagnosis} of a finding with a value (or a secret-file read). */
function valueDiagnosis(
  f: DiagnosisFinding,
  later: readonly DiagnosisOccurrence[],
): string {
  if (f.category === 'secret-file-read') {
    const name = fileNameOf(f) ?? f.mask;
    return `Claude read secret file \`${name}\`. → If the file is meant to be read, mark it "OK, this file always".`;
  }
  if (f.category === 'context' || f.category === 'keyword')
    return lowConfidenceDiagnosis(f);

  const ctx = f.context;
  if (ctx?.noAction === 'expired') {
    const exp = ctx.jwt?.claims['exp'];
    const date =
      typeof exp === 'number'
        ? new Date(exp * 1000).toISOString().slice(0, 10)
        : 'earlier';
    return `Expired ${ruleInfo(f.ruleId).title} (expired ${date}) ${secretHappened(f)} — no action needed: it no longer works.`;
  }
  if (ctx?.noAction === 'github-image-link')
    return `A short-lived GitHub image-link token (for raw.githubusercontent.com) ${secretHappened(f)} — no action needed: it only opens one image and expires within minutes.`;
  if (ctx?.alone)
    return `An AWS access key ID (${maskShort(f.mask)}) ${secretHappened(f)} — the public half of a key pair: harmless alone, dangerous if its secret key leaked too. → Check where it came from.`;
  const what =
    f.category === 'private-key'
      ? `A private key (${f.mask})`
      : f.category === 'team'
        ? f.ruleId.startsWith('repo.')
          ? `A value matching this repository's key format #${f.ruleId.slice('repo.'.length)} (${maskShort(f.mask)})`
          : `A value matching your team pattern #${f.ruleId.replace(/^team\./, '')} (${maskShort(f.mask)})`
        : `${ruleInfo(f.ruleId).title} (${maskShort(f.mask)})`;
  let worst: DiagnosisOccurrence = f;
  for (const o of later)
    if (sourceWeight(o.source) > sourceWeight(worst.source)) worst = o;
  let text = `${what} ${secretHappened(f)}.`;
  if (HIGH_CONFIDENCE.has(f.category))
    text += " It is now in the transcript and the model's context.";
  if (worst !== f) text += ` Later also: ${secretHappened(worst)}.`;
  return `${text} → ${doFor(worst.source)}`;
}

/**
 * A one-line name of a finding for the Logs strip: "Atlassian Cloud API token — Read of pat.key",
 * "Key file in git — pat.key". No raw rule id, no local path.
 */
export function findingHeadline(
  f: DiagnosisOccurrence & { ruleId: string; category: string },
): string {
  const title = ruleInfo(f.ruleId).title;
  const where = foundIn(f, f.category);
  const place = [where.label, where.code].filter((x) => x).join(' ');
  const cut = cutAtBoundary(place, 60);
  return cut ? `${title} — ${cut}` : title;
}

/** Text without the backticks of its code spans (for a tooltip). */
export function plainText(text: string): string {
  return text.replace(/`/g, '');
}

/** The "Found in" cell: a label, an optional code part and its uncut text when it was cut. */
export interface FoundIn {
  label: string;
  code?: string;
  full?: string;
}

const FOUND_IN_LABELS: Record<string, string> = {
  prompt: 'your prompt',
  'into:web': 'a web request',
  'out-of:web': 'a web page or response',
  'into:subagent': 'a sub-agent task',
  'out-of:subagent': "a sub-agent's answer",
  'model-text': "Claude's reply",
  'injected-meta': 'context added by Claude Code',
  attachment: 'an attachment',
};

/** Where an occurrence was found, with no absolute local path. */
export function foundIn(o: DiagnosisOccurrence, category?: string): FoundIn {
  const cmd = commandOf(o);
  const cut = (c: string, label: string): FoundIn => {
    const short = shortCommand(c, 80);
    const whole = shortCommand(c, Number.MAX_SAFE_INTEGER);
    return short === whole
      ? { label, code: short }
      : { label, code: short, full: whole };
  };
  if (category === 'key-file')
    return {
      label:
        o.source === 'injected-meta'
          ? 'git status in the session context (system prompt):'
          : o.source === 'out-of:shell'
            ? 'output of git status:'
            : 'git status Claude Code saw:',
      code: stripLocalPaths(o.filePath ?? ''),
    };
  if (o.source === 'out-of:shell' && cmd) return cut(cmd, 'output of');
  if (o.source === 'into:shell' && cmd) return cut(cmd, 'sent in');
  const file = fileNameOf(o);
  if (file)
    return o.source === 'out-of:file-read'
      ? { label: o.toolName ? o.toolName + ' of' : 'Read of', code: file }
      : { label: 'file', code: file };
  if (o.source === 'into:mcp' || o.source === 'out-of:mcp')
    return {
      label: `${o.source === 'into:mcp' ? 'sent to' : 'answer of'} MCP server ${o.mcpServer ?? 'unknown'}`,
      ...(o.toolName ? { code: mcpToolOf(o.toolName) } : {}),
    };
  const label = FOUND_IN_LABELS[o.source];
  if (label) return { label };
  if (o.location) return cut(o.location, '');
  return { label: 'the transcript' };
}

/** Findings shown as one row: identical key-file findings of a session tree are grouped. */
export interface FindingGroup<T> {
  /** The representative (the first one). */
  finding: T;
  /** Every finding of the group (the representative first). */
  members: T[];
  /** "×6 — the same git status in the session and its 5 sub-agents"; null for one finding. */
  note: string | null;
}

/**
 * Groups a session tree's findings for display: key-file findings of the same file, repository
 * and OK state are one row (every sub-agent's system prompt carries the same git status); every
 * other finding is its own row. Order follows the input.
 */
export function groupSessionFindings<
  T extends {
    findingKey: string;
    category: string;
    filePath?: string | null;
    logId: number;
    ok: boolean;
    context?: SecretValueContext | null;
  },
>(findings: readonly T[]): FindingGroup<T>[] {
  const out: FindingGroup<T>[] = [];
  const byKey = new Map<string, FindingGroup<T>>();
  for (const f of findings) {
    if (f.category !== 'key-file') {
      out.push({ finding: f, members: [f], note: null });
      continue;
    }
    const key = `${f.filePath ?? ''}|${f.context?.repoDir ?? ''}|${f.ok}`;
    const g = byKey.get(key);
    if (g) g.members.push(f);
    else {
      const ng: FindingGroup<T> = { finding: f, members: [f], note: null };
      byKey.set(key, ng);
      out.push(ng);
    }
  }
  for (const g of out) {
    const n = g.members.length;
    if (n < 2) continue;
    const transcripts = new Set(g.members.map((m) => m.logId)).size;
    const agents = transcripts - 1;
    g.note =
      transcripts === n && agents > 0
        ? `×${n} — the same git status in the session and its ${agents} sub-agent${agents === 1 ? '' : 's'}`
        : `×${n} — the same git status seen ${n} times in this session`;
  }
  return out;
}

/** "3 open · 1 marked OK" — the count both the Secrets tab and the Logs strip show. */
export function openOkSummary(
  groups: readonly FindingGroup<{ ok: boolean }>[],
): {
  open: number;
  ok: number;
} {
  const open = groups.filter((g) => !g.finding.ok).length;
  return { open, ok: groups.length - open };
}

/**
 * A session as people recognise it — the label the Sessions list uses (first prompt), trimmed to
 * 60 chars, with branch and start time: `"Add an endpoint" · main · 2026-12-07 16:36`; a finding
 * in a sub-agent reads `sub-agent of "…"`. Without a label (an older server, no prompt):
 * `session a91f…`. The id belongs in a tooltip.
 */
/** A label cut to `max` chars at a word boundary where possible. */
function trimLabel(text: string, max: number): string {
  const flat = stripLocalPaths(text).replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const space = flat.lastIndexOf(' ', max);
  return `${flat.slice(0, space > max * 0.6 ? space : max)}…`;
}

/** The session's own title: `“<first prompt>”`, or `session a91f…` without one. */
function sessionTitle(
  sessionId: string,
  label: SessionLabel | null | undefined,
) {
  return label?.title
    ? `“${trimLabel(label.title, 60)}”`
    : `session ${shortSessionId(sessionId)}`;
}

/**
 * A session as people recognise it — the label the Sessions list uses (first prompt, local
 * paths removed), trimmed to 60 chars, with branch and start time:
 * `“Add an endpoint” · main · 2026-12-07 16:36`. A finding in a sub-agent names the sub-agent by
 * its own description (or workflow phase) and start: `sub-agent “Review the plan” of “Add an
 * endpoint” · 16:41`. The ids belong in a tooltip.
 */
export function sessionLabelText(
  sessionId: string,
  label: SessionLabel | null | undefined,
): string {
  const root = sessionTitle(sessionId, label);
  if (label?.subAgent) {
    const name = label.agent?.description ?? label.agent?.phase ?? null;
    const own = name ? `sub-agent “${trimLabel(name, 40)}”` : 'sub-agent';
    const at = label.agent?.startedAt ?? null;
    return `${own} of ${root}${at ? ` · ${formatSecretTime(at)}` : ''}`;
  }
  const parts = [root];
  if (label?.branch) parts.push(label.branch);
  if (label?.startedAt) parts.push(formatSecretTime(label.startedAt));
  return parts.join(' · ');
}

/** The transcript a finding is in: `main session` or `sub-agent “…”` (Logs strip). */
export function transcriptLabelText(
  label: SessionLabel | null | undefined,
): string {
  if (!label?.subAgent) return 'main session';
  const name = label.agent?.description ?? label.agent?.phase ?? null;
  return name ? `sub-agent “${trimLabel(name, 40)}”` : 'a sub-agent';
}

/** A repository URL for display: a remote's `host/owner/repo`, a local repository's folder. */
export function repoDisplayOf(repoUrl: string | null | undefined): string {
  if (!repoUrl) return 'another repository';
  if (/^[^\s/:@]+@[^\s/:]+\//.test(repoUrl))
    return repoUrl.replace(/\/+$/, '').split('/').pop() ?? repoUrl;
  return repoUrl.replace(/^[a-z]+:\/\//i, '');
}

/** Why a finding has its severity, in one phrase ("high: it was sent out into a tool"). */
export function severityReason(f: {
  severity: string;
  source: string;
  category?: string;
  context?: SecretValueContext | null;
}): string {
  const s = f.severity;
  if (f.category === 'key-file')
    return `${s}: how far a key file in git can travel — set by the repository (local, remote, public)`;
  if (s === 'info')
    return f.context?.noAction
      ? 'info: no action needed — the token no longer works or only opens one image'
      : 'info: only noted — a read of a file on the secret-file list, no value seen';
  if (s === 'critical')
    return 'critical: you typed it into a prompt — it is in the model context';
  if (f.source.startsWith('into:'))
    return s === 'high'
      ? 'high: it was sent out into a tool (shell, MCP, file write, web)'
      : `${s}: it was sent out into a tool, but the value is low-confidence or only half of a key`;
  if (s === 'high')
    return 'high: printed or read from a credentials, env or key file';
  if (s === 'medium')
    return f.context?.alone
      ? 'medium: the public half of a key pair — harmless alone'
      : 'medium: it came back into the transcript from a tool or file, it was not sent out';
  return `${s}: found only by a nearby name or word, or in context Claude Code added — less certain`;
}
/**
 * "2 open secret findings and 1 key file in git", "1 open finding (a key file in git)": secrets
 * (a value) and key files (a name in git status) counted apart.
 */
export function openCountText(open: readonly { category: string }[]): string {
  const keyFiles = open.filter((f) => f.category === 'key-file').length;
  const secrets = open.length - keyFiles;
  if (secrets === 0 && keyFiles === 0) return 'No open findings';
  if (secrets === 0)
    return keyFiles === 1
      ? '1 open finding (a key file in git)'
      : `${keyFiles} open findings (key files in git)`;
  const s = `${secrets} open secret ${secrets === 1 ? 'finding' : 'findings'}`;
  return keyFiles === 0
    ? s
    : `${s} and ${keyFiles} key ${keyFiles === 1 ? 'file' : 'files'} in git`;
}
