/**
 * secrets.ts — the secret audit (2026-12-06-transcript-secret-audit) from a scenario's side:
 * fake secret values generated at run time, transcript lines that carry them in the shapes the
 * scanner attributes (prompt, Bash call, Read result, MCP call, `git status` output), and pollers
 * for the background scan.
 *
 * No literal key is ever written into the repository: every value is built here from random bytes
 * when the scenario runs (the gitleaks pre-commit scan has nothing to find, no allowlist entry).
 */
import { randomBytes } from 'crypto';
import type { APIRequestContext } from '@playwright/test';
import { expect } from '@playwright/test';

/** Upper-case letters and the digits 2–7: what an AWS access key id is made of. */
const AWS_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const LOWER_ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';

function randomFrom(alphabet: string, length: number): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

/** Random chars that never spell the AWS documentation marker the scanner drops. */
function randomNoExample(alphabet: string, length: number): string {
  for (;;) {
    const s = randomFrom(alphabet, length);
    if (!/EXAMPLE/i.test(s)) return s;
  }
}

/** A fake AWS access key id (`AKIA` + 16 chars): the preset rule matches it. */
export function fakeAwsKeyId(): string {
  return ['AK', 'IA', randomNoExample(AWS_ALPHABET, 16)].join('');
}

const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();

function crc32(text: string): number {
  let c = 0xffffffff;
  for (const byte of Buffer.from(text, 'utf8')) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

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
 * A fake GitHub classic token with a valid checksum: `ghp_` + 30 random chars + the base62 CRC32
 * of those 30 chars, so the scanner keeps its full severity.
 */
export function fakeGithubToken(): string {
  const body = randomNoExample(BASE62, 30);
  return ['gh', 'p_', body, base62(crc32(body), 6)].join('');
}

/** A value of a made-up team token format `<prefix>_live_<24 lower alnum>`. */
export function fakeTeamToken(prefix: string): string {
  return `${prefix}_live_${randomFrom(LOWER_ALNUM, 24)}`;
}

// ---------------------------------------------------------------------------------------------
// transcript lines (Claude Code's JSONL shapes)
// ---------------------------------------------------------------------------------------------

export interface TranscriptClock {
  /** ISO time `s` seconds after the session start. */
  at(s: number): string;
}

export function transcriptClock(start: Date = new Date(Date.now() - 30 * 60_000)): TranscriptClock {
  return { at: (s: number) => new Date(start.getTime() + s * 1000).toISOString() };
}

interface LineBase {
  sessionId: string;
  cwd: string;
  clock: TranscriptClock;
  /** Seconds after the start. */
  t: number;
}

const USAGE = { input_tokens: 120, output_tokens: 30 };

/** A typed user prompt. */
export function promptLine(b: LineBase & { uuid: string; text: string }): object {
  return {
    type: 'user',
    uuid: b.uuid,
    sessionId: b.sessionId,
    cwd: b.cwd,
    gitBranch: 'main',
    timestamp: b.clock.at(b.t),
    message: { role: 'user', content: b.text },
  };
}

/** An assistant line with one `tool_use`. */
export function toolUseLine(b: LineBase & { messageId: string; toolUseId: string; name: string; input: object }): object {
  return {
    type: 'assistant',
    uuid: `${b.messageId}-u`,
    sessionId: b.sessionId,
    cwd: b.cwd,
    timestamp: b.clock.at(b.t),
    message: {
      id: b.messageId,
      role: 'assistant',
      model: 'claude-sonnet-4-6',
      usage: USAGE,
      content: [{ type: 'tool_use', id: b.toolUseId, name: b.name, input: b.input }],
    },
  };
}

/** The user line carrying a `tool_result`. */
export function toolResultLine(b: LineBase & { uuid: string; toolUseId: string; text: string; toolUseResult?: object }): object {
  return {
    type: 'user',
    uuid: b.uuid,
    sessionId: b.sessionId,
    cwd: b.cwd,
    timestamp: b.clock.at(b.t),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: b.toolUseId, content: [{ type: 'text', text: b.text }] }] },
    ...(b.toolUseResult ? { toolUseResult: b.toolUseResult } : {}),
  };
}

/** A plain assistant answer. */
export function answerLine(b: LineBase & { messageId: string; text: string }): object {
  return {
    type: 'assistant',
    uuid: `${b.messageId}-u`,
    sessionId: b.sessionId,
    cwd: b.cwd,
    timestamp: b.clock.at(b.t),
    message: { id: b.messageId, role: 'assistant', model: 'claude-sonnet-4-6', usage: USAGE, content: [{ type: 'text', text: b.text }] },
  };
}

// ---------------------------------------------------------------------------------------------
// API shapes (the parts a scenario reads) and pollers
// ---------------------------------------------------------------------------------------------

export interface SecretFinding {
  findingKey: string;
  sessionId: string;
  logId: number;
  line: number;
  toolUseId: string | null;
  toolName: string | null;
  mcpServer: string | null;
  source: string;
  severity: string;
  location: string | null;
  ok: boolean;
  secretId: string | null;
  ruleId: string;
  category: string;
  mask: string;
}

export interface SessionSecrets {
  status: 'scanned' | 'pending';
  ruleSetVersion: number;
  openCount: number;
  okCount: number;
  findings: SecretFinding[];
}

export interface SecretReport {
  scan: { ruleSetVersion: number; scannedSessions: number; totalSessions: number; pendingSessions: number };
  tiles: { critical: number; sentIntoTool: number; outOfTool: number; keyword: number; info: number };
  secrets: Array<{
    secretId: string | null;
    ruleId: string;
    category: string;
    severity: string;
    mask: string;
    origin: { source: string; sessionId: string; line: number };
    sources: string[];
    occurrences: SecretFinding[];
    others: { people: number; sessions: number };
  }>;
  okCount: number;
}

export interface KeyFiles {
  sessionsWithGitStatus: number;
  totalSessions: number;
  files: Array<{
    path: string;
    status: string;
    looksLike: string;
    sessions: number;
    ok: boolean;
    findingKey: string;
    level?: string;
    severity?: string;
  }>;
  repo?: { kind: 'local' | 'remote'; display: string; isPublic: boolean | null; source: string | null };
}

export interface OkMark {
  id: number;
  scope: 'finding' | 'secret' | 'file';
  ruleId: string | null;
  mask: string | null;
  filePath: string | null;
  sessions: number;
}

async function json<T>(res: { status(): number; text(): Promise<string> }, what: string): Promise<T> {
  const body = await res.text();
  expect(res.status(), `${what}: ${body.slice(0, 300)}`).toBe(200);
  return JSON.parse(body) as T;
}

export async function sessionSecrets(api: APIRequestContext, sessionId: string): Promise<SessionSecrets> {
  return json<SessionSecrets>(await api.get(`/api/v1/sessions/${encodeURIComponent(sessionId)}/secrets`), `GET secrets of ${sessionId}`);
}

export async function secretReport(api: APIRequestContext, repoId: number, teamId?: number): Promise<SecretReport> {
  const res = await api.get(`/api/v1/repositories/${repoId}/secrets/report`, { params: teamId === undefined ? {} : { teamId } });
  return json<SecretReport>(res, `GET secret report of repo ${repoId}`);
}

export async function keyFiles(api: APIRequestContext, repoId: number): Promise<KeyFiles> {
  return json<KeyFiles>(await api.get(`/api/v1/repositories/${repoId}/secrets/key-files`), `GET key files of repo ${repoId}`);
}

export async function okMarks(api: APIRequestContext, repoId: number): Promise<OkMark[]> {
  return json<OkMark[]>(await api.get(`/api/v1/repositories/${repoId}/secrets/ok-marks`), `GET ok marks of repo ${repoId}`);
}

/**
 * Polls the session's findings until the scan is done for it (`scanned`) and `until` holds —
 * the scan runs in the background, after the upload queue has stored the body.
 */
export async function waitForSessionSecrets(
  api: APIRequestContext,
  sessionId: string,
  until: (s: SessionSecrets) => boolean = () => true,
  timeoutMs = 60_000,
): Promise<SessionSecrets> {
  let last: SessionSecrets | null = null;
  await expect
    .poll(
      async () => {
        last = await sessionSecrets(api, sessionId);
        return last.status === 'scanned' && until(last);
      },
      { message: `secret scan of ${sessionId}`, timeout: timeoutMs, intervals: [250, 500, 1000] },
    )
    .toBe(true);
  return last!;
}

/** Every given value that occurs in `text` (empty = none leaked). */
export function leakedValues(text: string, values: readonly string[]): string[] {
  return values.filter((v) => text.includes(v));
}
