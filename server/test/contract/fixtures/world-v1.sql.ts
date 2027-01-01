// "world-v1": the contract suite's one deterministic data set
// (docs/qaa-overview/scenarios/05 §2.3, lines 340-347).
//
// Inserted with raw SQL — never through the API under test — with explicit ids and fixed dates,
// after which every serial sequence is moved to 1000, so a row the API creates during a case
// (id > 1000) is always told apart from a world row (id < 1000).
//
// Numbers are chosen to be readable: model `world-model-a` costs 1 / 2 / 0.5 / 1.25 / 2 USD per
// 1M input / output / cache-read / cache-write-5m / cache-write-1h tokens, so session w1-s01
// (1,000,000 in, 250,000 out, 200,000 cache-read, 100,000 cache-write-5m) costs exactly
// 1 + 0.5 + 0.1 + 0.125 = 1.725 USD. The per-session token totals in `session_stats` are summed
// from the very turns that make up the session's `claude` log body below.
//
// No imports from src/**: the world must not depend on the code it is checking.
import { createHash } from 'node:crypto';
import type { Queryable } from '../oracle';
import { ident } from '../oracle';

/** How `password_reset_tokens.token` stores a link token: sha256, 64 lowercase hex chars. */
function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Plain password of every world user (the policy is irrelevant: it is only ever verified). */
export const WORLD_V1_PASSWORD = 'contract-world-v1-password';

/** argon2id of `WORLD_V1_PASSWORD` (m=19, t=2, p=1 — the parameters the server hashes with). */
const PASSWORD_HASH =
  '$argon2id$v=19$m=19,t=2,p=1$6HMAknF3szeFkcUZ1A+GlA$QqYiZdC73441a+hOXcRGc9fzmkw+sqHa79szU959AZM';

/**
 * Body of s03's `claude-subagent` log: one flat line. `WORLD_V1_S03_SUBAGENT_LINE_JSONB_TEXT` is
 * that line exactly as Postgres prints `jsonb::text` (keys shorter-first, `": "` / `", "`), so a
 * registry row can derive the `/logs/delta` cursor fingerprint `left(md5(line::text), 12)`.
 */
export const WORLD_V1_S03_SUBAGENT_BODY = [
  { type: 'user', sessionId: 'w1-s03-child' },
];
export const WORLD_V1_S03_SUBAGENT_LINE_JSONB_TEXT =
  '{"type": "user", "sessionId": "w1-s03-child"}';

/**
 * The account s01's OTEL data reported (2026-11-03 otel-cost-attribution, DD-5 / DD-10), as
 * stored in `otel_session_state`; the session OTEL route returns it as `plan`.
 */
export const WORLD_V1_S01_PLAN = {
  plan: 'max',
  seatType: 'premium',
  provider: 'firstParty',
  customBaseUrl: 'https://llm-gateway.arrakis.test:8443/anthropic',
} as const;

/** Ids and natural keys of everything the world inserts; registry rows reference these. */
export const WORLD_V1 = {
  users: {
    admin: { id: 1, email: 'admin@arrakis.test', role: 'admin' },
    owner: { id: 2, email: 'owner@arrakis.test', role: 'user' },
    member: { id: 3, email: 'member@arrakis.test', role: 'user' },
    outsider: { id: 4, email: 'outsider@arrakis.test', role: 'user' },
    author: { id: 5, email: 'author@arrakis.test', role: 'user' },
    pending: { id: 6, email: 'pending@arrakis.test', role: 'user' },
    manager: { id: 7, email: 'manager@arrakis.test', role: 'user' },
    /**
     * T2's ADLC trainer without the manager flag (2026-10-30 OTEL tabs, F25, DD-29): sees the
     * team's sessions but no team analytics. Owns no repository and no log.
     */
    trainer: { id: 8, email: 'trainer@arrakis.test', role: 'user' },
    /**
     * T2's manager who is also an ADLC trainer (2026-12-09 team manager as co-owner, FR-7a):
     * the "trainer+manager" member an upgraded install already holds. Acknowledged; owns no
     * repository and no log.
     */
    comanager: { id: 9, email: 'comanager@arrakis.test', role: 'user' },
    /**
     * A plain, acknowledged T2 member that exists only to be changed or removed by the member
     * routes' rows (2026-12-09). Owns no repository and no log.
     */
    disposable: { id: 10, email: 'disposable@arrakis.test', role: 'user' },
  },
  apiKeys: {
    ownerKey: {
      id: 1,
      userId: 2,
      name: 'owner-key',
      slug: 'ownr01',
      key: 'ownr01-world01',
    },
    ownerCiKey: {
      id: 2,
      userId: 2,
      name: 'owner-ci-key',
      slug: 'ownr02',
      key: 'ownr02-world02',
    },
    memberKey: {
      id: 3,
      userId: 3,
      name: 'member-key',
      slug: 'mmbr01',
      key: 'mmbr01-world01',
    },
    authorKey: {
      id: 4,
      userId: 5,
      name: 'author-key',
      slug: 'athr01',
      key: 'athr01-world01',
    },
    /** The member's VS Code sign-in token (`kind` = `vscode`): the M2M API must never touch it. */
    memberVscodeKey: {
      id: 5,
      userId: 3,
      name: 'VS Code on arrakis',
      slug: 'mmbr02',
      key: 'mmbr02-world02',
    },
  },
  /**
   * Personal access tokens (F29). They are on for the server, without a maximum lifetime, and
   * allowed for the admin, the owner and the member. `token` is the value a client sends.
   */
  pats: {
    ownerPat: {
      id: 1,
      userId: 2,
      name: 'owner report',
      slug: 'ownp01',
      token: 'lhp_ownp01-ownp01parta000000000000000-ownp01partb000000000000000',
    },
    ownerRevokedPat: {
      id: 2,
      userId: 2,
      name: 'owner old report',
      slug: 'ownp02',
      token: 'lhp_ownp02-ownp02parta000000000000000-ownp02partb000000000000000',
    },
    memberExpiredPat: {
      id: 3,
      userId: 3,
      name: 'member report',
      slug: 'mmbp01',
      token: 'lhp_mmbp01-mmbp01parta000000000000000-mmbp01partb000000000000000',
    },
    adminPat: {
      id: 4,
      userId: 1,
      name: 'admin report',
      slug: 'admp01',
      token: 'lhp_admp01-admp01parta000000000000000-admp01partb000000000000000',
    },
    /** The author is not allowed to use tokens. */
    authorPat: {
      id: 5,
      userId: 5,
      name: 'author report',
      slug: 'athp01',
      token: 'lhp_athp01-athp01parta000000000000000-athp01partb000000000000000',
    },
  },
  teams: {
    T1: { id: 1, name: 'T1 Fremen', ownerId: 2, accessMode: 'transparent' },
    T2: { id: 2, name: 'T2 Atreides', ownerId: 2, accessMode: 'restricted' },
  },
  repos: {
    /** The main repository: owner's row, linked to T1 and T2. */
    R1: { id: 1, userId: 2, url: 'https://github.com/arrakis/spice-harvester' },
    /** Owner's repository without a single log. */
    R2: { id: 2, userId: 2, url: 'https://github.com/arrakis/empty-sietch' },
    /** The outsider's repository. */
    R3: { id: 3, userId: 4, url: 'https://github.com/harkonnen/foreign' },
    /** The author's own row for the R1 url (repository rows are per user). */
    R1author: {
      id: 4,
      userId: 5,
      url: 'https://github.com/arrakis/spice-harvester',
    },
    /** The member's own row for the R1 url. */
    R1member: {
      id: 5,
      userId: 3,
      url: 'https://github.com/arrakis/spice-harvester',
    },
    /**
     * Owner's repo used only to prove DD-11's orphan-session sweep (05 §F12 chunk 13): linked
     * to exactly one team (T1, link id 4), with one log whose session (s09) has nothing else
     * keeping it alive, so removing the team link deletes the repo, the log, the now-orphaned
     * session and (via `deleteOrphanHarnessSnapshots`) the harness_snapshots row s09 is bound to.
     */
    Rorphan: {
      id: 6,
      userId: 2,
      url: 'https://github.com/arrakis/orphan-outpost',
    },
    /**
     * T2's second repository (2026-10-30 OTEL tabs, F25, DD-29): the owner's, linked to T2 only
     * (team_repositories id 5). s04's artisyn log is linked to both R1 and Rdesert (one session
     * in two team repositories); s11 lives here only and has no git branch.
     */
    Rdesert: {
      id: 7,
      userId: 2,
      url: 'https://github.com/arrakis/deep-desert',
    },
    /**
     * The owner's sub-agent OTEL cost repository (2026-11-03 otel-cost-attribution, FR-6, F17 /
     * F20 / F21): linked to no team, so no R1 / team view changes. Two roots with one sub-agent
     * each — s12 -> s13 on Claude Code 2.1.300 (before the 2.1.307 fix: the sub-agent's OTEL
     * cost above its transcript cost is taken) and s14 -> s15 on 2.1.310 (transcript kept).
     */
    Rtwins: {
      id: 8,
      userId: 2,
      url: 'https://github.com/arrakis/twin-suns',
    },
  },
  sessions: {
    s01: { id: 1, sessionId: 'w1-s01-plain' },
    s02: { id: 2, sessionId: 'w1-s02-parent' },
    s03: { id: 3, sessionId: 'w1-s03-child' },
    s04: { id: 4, sessionId: 'w1-s04-favorite' },
    s05: { id: 5, sessionId: 'w1-s05-deleted' },
    s06: { id: 6, sessionId: 'w1-s06-member' },
    s07: { id: 7, sessionId: 'w1-s07-author' },
    s08: { id: 8, sessionId: 'w1-s08-outsider' },
    /** Rorphan's only session (05 §F12 chunk 13); see Rorphan's comment above. */
    s09: { id: 9, sessionId: 'w1-s09-orphan' },
    s10: { id: 10, sessionId: 'w1-s10-member-claude-only' },
    /** Owner's Rdesert-only session: one artisyn log without a git branch, OTEL data (F25). */
    s11: { id: 11, sessionId: 'w1-s11-desert-nobranch' },
    /** Rtwins root on Claude Code 2.1.300 (FR-6); its sub-agent is s13. */
    s12: { id: 12, sessionId: 'w1-s12-oldcc-root' },
    /** s12's sub-agent: OTEL calls on s12 with `agent_id` = `w1oldsub` exceed its transcript. */
    s13: { id: 13, sessionId: 'agent-w1oldsub' },
    /** Rtwins root on Claude Code 2.1.310 (FR-6); its sub-agent is s15. */
    s14: { id: 14, sessionId: 'w1-s14-newcc-root' },
    /** s14's sub-agent: OTEL calls on s14 with `agent_id` = `w1newsub`, ignored (new CC). */
    s15: { id: 15, sessionId: 'agent-w1newsub' },
  },
  models: {
    a: 'world-model-a',
    b: 'world-model-b',
    unpriced: 'world-model-unpriced',
    /** Priced by the Anthropic fetch (source 'anthropic'); used by no session. */
    fetched: 'world-model-fetched',
    /** An active admin override over a fetched base; used by no session. */
    overridden: 'world-model-overridden',
  },
  pendingConfirmationToken: 'world-v1-confirm-token-pending',
  /** An unused password-reset token of the author (05 §F02 reset-password). */
  authorResetToken: 'world-v1-reset-token-author',
  /** Set-password tokens of the unconfirmed `pending`: one was emailed, one was handed over. */
  pendingEmailedToken: 'world-v1-set-token-pending-emailed',
  pendingHandedOverToken: 'world-v1-set-token-pending-handed-over',
  /** DD-2 id of the harness_snapshots row s04's owner is bound to (05 §F15/F17/F18 chunk 13). */
  harnessSnapshotId: 'b'.repeat(64),
  /** DD-2 id of the harness_snapshots row bound only to the orphan session s09 (05 §F12 chunk 13). */
  harnessSnapshotIdOrphan: 'c'.repeat(64),
  /**
   * OKF snapshot id s02 (the root of the s02 -> s03 tree) is bound to (2026-10-27 OKF usage
   * tab, F15/F16/F19/F21): one bundle `docs/kb` of three files, one of them gitignored.
   */
  okfSnapshotId: 'e'.repeat(64),
  /**
   * External OKF knowledge base (2026-12-11 okf-external-kb-bundles, F16/F19/F21): s02 is also
   * bound to a snapshot of the sibling KB `/work/team-kb` (outside its repository root
   * `/work/spice-harvester`) and read its `guide.md` once.
   */
  okfExternal: {
    snapshotId: 'f'.repeat(64),
    key: '/work/team-kb',
    takenAt: '2026-01-11T09:05:00.000Z',
  },
  /**
   * `session_tool_usage` rows (T-26 Tools/MCP tab, F24): s01 holds one MCP and one CLI row, s03
   * (s02's sub-agent) one MCP row, the member's s06 one CLI row, the outsider's s08 one MCP row.
   * `callIds` are the `calls[].callId` values the registry addresses.
   */
  toolUsage: {
    tuS01Mcp: { id: 1, callA: 'w1-q1', callB: 'w1-q2' },
    tuS01Cli: { id: 2, callA: 'w1-c1' },
    tuS03Mcp: { id: 3, callA: 'w1-q3' },
    tuS06Cli: { id: 4, callA: 'w1-c2' },
    tuS08Mcp: { id: 5, callA: 'w1-g1' },
  },
  /** Export/import jobs of R1 (05 §F23); none has a file on disk. */
  jobs: {
    exportDone: { id: 'w1-job-export-done' },
    exportRunning: { id: 'w1-job-export-running' },
    importDone: { id: 'w1-job-import-done' },
    /**
     * A staged upload whose import was refused (status `error`): both confirm routes answer 404
     * with its `error_message` instead of the generic "never staged" text.
     */
    stagedError: {
      id: 'w1-staged-error.zip',
      errorMessage:
        "Import blocked: 1 session(s) in this archive conflict with another user's data: w1-x. Nothing was imported.",
    },
  },
  /**
   * Budgets (2026-11-05 budgets-threshold-alerts, F26), one per scope kind, each with its
   * `created` event (budget_events ids 1-3, same order):
   * - `budgetOwnerR1` — the owner's personal `repo` budget on R1: monthly 5.00 USD, UTC,
   *   thresholds 75 / 90 / 100. January 2026's R1 spend (s01 + s02 tree + s04 = 3.925 USD) is
   *   78.5 % of it, so 75 is crossed — the one shown notice below;
   * - `budgetT2R1` — T2's `team-repo` budget on R1: monthly 50.00 USD, Europe/Berlin,
   *   thresholds 50 / 80 / 100, created by the manager;
   * - `budgetT2` — T2's whole-team `team` budget: weekly 20.00 USD, Europe/Berlin, default
   *   thresholds, created by the owner.
   */
  budgets: {
    budgetOwnerR1: { id: 1 },
    budgetT2R1: { id: 2 },
    budgetT2: { id: 3 },
  },
  /**
   * M2M log (F28), one record per kind: a call that added a member, 14 calls with a wrong token
   * combined, and the admin turning the API on.
   */
  m2mLog: {
    call: { id: 1 },
    refused: { id: 2 },
    switchOn: { id: 3 },
  },
  /**
   * The one threshold notice (F26): `budgetOwnerR1` crossed 75 % in January 2026 (3.925 of
   * 5.00 USD), shown (not superseded), with one unread recipient row for the owner.
   */
  budgetNotices: {
    noticeOwner75: { id: 1 },
  },
} as const;

/**
 * Secret audit data (2026-12-06 transcript-secret-audit, F27); see `secretAuditStatements`.
 * Fingerprints and occurrence keys are made-up 64-hex values (no secret behind them); a
 * `secretId` is the first 16 chars of a fingerprint.
 */
export const WORLD_V1_SECRETS = {
  fpA: 'a1'.repeat(32),
  fpB: 'b2'.repeat(32),
  fpC: 'c3'.repeat(32),
  /** `secret_findings.occurrence_key` of finding id n is `findingKeys[n - 1]`. */
  findingKeys: Array.from({ length: 9 }, (_, i) =>
    (i + 1).toString(16).padStart(2, '0').repeat(32),
  ),
  patternActive: { id: 1, name: 'Fremen token' },
  patternDisabled: { id: 2, name: 'Sietch code' },
  /** The owner's repository pattern on Rdesert (no scan state there, so no re-scan on change). */
  repoPattern: { id: 1, name: 'Spice permit' },
} as const;

/**
 * Flat `name.field` -> value map for `@ref` placeholders in registry rows: `@owner.id`,
 * `@owner.email`, `@ownerKey.key`, `@R1.id`, `@T1.id`, `@s01.sessionId`, `@models.a`, ...
 */
export const WORLD_V1_REFS: Readonly<Record<string, string | number>> = (() => {
  const refs: Record<string, string | number> = {};
  const groups = [
    WORLD_V1.users,
    WORLD_V1.apiKeys,
    WORLD_V1.pats,
    WORLD_V1.teams,
    WORLD_V1.repos,
    WORLD_V1.sessions,
    WORLD_V1.jobs,
    WORLD_V1.toolUsage,
    WORLD_V1.budgets,
    WORLD_V1.budgetNotices,
  ] as const;
  for (const group of groups) {
    for (const [name, entry] of Object.entries(group)) {
      for (const [field, value] of Object.entries(
        entry as Record<string, string | number>,
      )) {
        refs[`${name}.${field}`] = value;
      }
    }
  }
  for (const [name, value] of Object.entries(WORLD_V1.models)) {
    refs[`models.${name}`] = value;
  }
  refs['pendingConfirmationToken'] = WORLD_V1.pendingConfirmationToken;
  refs['authorResetToken'] = WORLD_V1.authorResetToken;
  refs['authorResetTokenHash'] = sha256Hex(WORLD_V1.authorResetToken);
  refs['pendingEmailedToken'] = WORLD_V1.pendingEmailedToken;
  refs['pendingHandedOverToken'] = WORLD_V1.pendingHandedOverToken;
  refs['harnessSnapshotId'] = WORLD_V1.harnessSnapshotId;
  refs['harnessSnapshotIdOrphan'] = WORLD_V1.harnessSnapshotIdOrphan;
  refs['okfSnapshotId'] = WORLD_V1.okfSnapshotId;
  refs['okfExternal.snapshotId'] = WORLD_V1.okfExternal.snapshotId;
  refs['okfExternal.key'] = WORLD_V1.okfExternal.key;
  // F27: `@secrets.fpA`, `@secrets.secretIdA`, `@secrets.key3`, `@patternActive.id`, ...
  for (const k of ['fpA', 'fpB', 'fpC'] as const) {
    refs[`secrets.${k}`] = WORLD_V1_SECRETS[k];
    refs[`secrets.secretId${k.slice(2)}`] = WORLD_V1_SECRETS[k].slice(0, 16);
  }
  WORLD_V1_SECRETS.findingKeys.forEach((key, i) => {
    refs[`secrets.key${i + 1}`] = key;
  });
  for (const name of [
    'patternActive',
    'patternDisabled',
    'repoPattern',
  ] as const) {
    refs[`${name}.id`] = WORLD_V1_SECRETS[name].id;
    refs[`${name}.name`] = WORLD_V1_SECRETS[name].name;
  }
  // Every world user's password hash, so a row can prove a password-changing call replaced it.
  refs['worldPasswordHash'] = PASSWORD_HASH;
  return refs;
})();

/** Value every serial sequence is set to after loading (the next generated id is 1001). */
export const WORLD_V1_SEQUENCE_FLOOR = 1000;

/**
 * `logs.id` of every SESSIONS entry's own rows (artisyn when it has one, claude), filled while
 * the statements are built. `resetWorldV1` pins each log's `body_rev` to its id, so a part's
 * ETag (2026-11-23 session-logs-streaming DD-8/DD-12) is `"<id>"`.
 */
export const WORLD_V1_LOG_IDS: Record<
  string,
  { artisyn?: number; claude: number }
> = {};

// -------------------------------------------------------------------------------------------
// Log bodies

interface Usage {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite5m?: number;
  cacheWrite1h?: number;
}

interface Turn {
  prompt: string;
  at: string;
  answeredAt: string;
  model: string;
  usage: Usage;
  /**
   * One `Read` tool call the answer made (2026-12-11 okf-external-kb-bundles): a `tool_use`
   * block before the answer text, then a `user` line with its `tool_result`. Usage unchanged.
   */
  read?: { id: string; filePath: string; result: string };
}

interface SessionSpec {
  key: keyof typeof WORLD_V1.sessions;
  userId: number;
  repoId: number;
  repoUrl: string;
  branch: string;
  start: string;
  end: string;
  /** No artisyn log (child session / transcript-only upload). */
  noArtisyn?: boolean;
  turns: Turn[];
}

const ROOT = '/work/spice-harvester';

function artisynBody(s: SessionSpec): unknown[] {
  const sessionId = WORLD_V1.sessions[s.key].sessionId;
  const git = {
    repo: s.repoUrl,
    root: ROOT,
    worktreeRoot: ROOT,
    branch: s.branch,
    user: 'World Tester',
  };
  return [
    {
      type: 'artisyn',
      hook_event_name: 'SessionStart',
      timestamp: s.start,
      session_id: sessionId,
      git,
    },
    ...s.turns.map((t) => ({
      event: 'prompt_start',
      timestamp: t.at,
      session_id: sessionId,
      prompt: t.prompt,
      git,
    })),
    {
      type: 'artisyn',
      hook_event_name: 'SessionEnd',
      timestamp: s.end,
      session_id: sessionId,
    },
  ];
}

/**
 * `logs.activity_end_time` of an {@link artisynBody}: its last prompt, because the other lines are
 * SessionStart / SessionEnd. `end` is later: it is the last answer of the `claude` body.
 */
function activityEnd(s: SessionSpec): string | null {
  return s.turns.at(-1)?.at ?? null;
}

function claudeBody(s: SessionSpec): unknown[] {
  const sessionId = WORLD_V1.sessions[s.key].sessionId;
  const common = {
    sessionId,
    isSidechain: false,
    userType: 'external',
    entrypoint: 'cli',
    cwd: ROOT,
    gitBranch: s.branch,
    version: CLAUDE_VERSION_BY_SESSION[s.key] ?? '2.1.99',
  };
  const lines: unknown[] = [];
  s.turns.forEach((t, i) => {
    const n = i + 1;
    lines.push({
      type: 'user',
      uuid: `${s.key}-u${n}`,
      parentUuid: i === 0 ? null : `${s.key}-a${i}`,
      timestamp: t.at,
      ...common,
      promptId: `${s.key}-p${n}`,
      message: { role: 'user', content: t.prompt },
    });
    lines.push({
      type: 'assistant',
      uuid: `${s.key}-a${n}`,
      parentUuid: `${s.key}-u${n}`,
      timestamp: t.answeredAt,
      ...common,
      requestId: `req_${s.key}_${n}`,
      message: {
        id: `msg_${s.key}_${n}`,
        type: 'message',
        role: 'assistant',
        model: t.model,
        content: [
          ...(t.read
            ? [
                {
                  type: 'tool_use',
                  id: t.read.id,
                  name: 'Read',
                  input: { file_path: t.read.filePath },
                },
              ]
            : []),
          { type: 'text', text: `Done: ${t.prompt}` },
        ],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: {
          input_tokens: t.usage.input,
          output_tokens: t.usage.output,
          cache_read_input_tokens: t.usage.cacheRead ?? 0,
          cache_creation_input_tokens:
            (t.usage.cacheWrite5m ?? 0) + (t.usage.cacheWrite1h ?? 0),
          cache_creation: {
            ephemeral_5m_input_tokens: t.usage.cacheWrite5m ?? 0,
            ephemeral_1h_input_tokens: t.usage.cacheWrite1h ?? 0,
          },
          service_tier: 'standard',
        },
      },
    });
    if (t.read) {
      lines.push({
        type: 'user',
        uuid: `${s.key}-r${n}`,
        parentUuid: `${s.key}-a${n}`,
        timestamp: t.answeredAt,
        ...common,
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: t.read.id,
              content: t.read.result,
            },
          ],
        },
      });
    }
  });
  return lines;
}

function totals(s: SessionSpec) {
  const sum = (f: (u: Usage) => number) =>
    s.turns.reduce((acc, t) => acc + f(t.usage), 0);
  const cacheWrite5m = sum((u) => u.cacheWrite5m ?? 0);
  const cacheWrite1h = sum((u) => u.cacheWrite1h ?? 0);
  return {
    input: sum((u) => u.input),
    output: sum((u) => u.output),
    cacheRead: sum((u) => u.cacheRead ?? 0),
    cacheWrite: cacheWrite5m + cacheWrite1h,
    cacheWrite5m,
    cacheWrite1h,
  };
}

const R = WORLD_V1.repos;
const U = WORLD_V1.users;
const M = WORLD_V1.models;

/**
 * Minimal DD-1 `harness-snapshot` body bound to s04's owner (05 §F15/F17/F18 chunk 13): one
 * skill of each `source`, no agents/MCP/systemContext — enough to prove the read path (F17)
 * returns the stored body verbatim and the retention path (F18) deletes it with its session.
 */
const HARNESS_SNAPSHOT_BODY = {
  snapshotId: WORLD_V1.harnessSnapshotId,
  schemaVersion: 1,
  perToolDetailSupported: true,
  skills: [
    {
      name: 'deploy',
      kind: 'skill',
      source: 'project',
      description: 'Deploy the app',
      body: '# Deploy\n\nDeploy steps.',
      path: '.claude/skills/deploy/SKILL.md',
      bytes: 24,
      contentHash: '1'.repeat(64),
    },
    {
      name: 'notes',
      kind: 'skill',
      source: 'user',
      description: 'Personal scratch notes',
      body: '# Notes',
      path: '~/.claude/skills/notes/SKILL.md',
      bytes: 7,
      contentHash: '2'.repeat(64),
    },
    {
      name: 'adlc-lh:tracker',
      kind: 'skill',
      source: 'plugin',
      description: 'Task tracker',
      body: '# Tracker',
      path: 'adlc-lh@1.3.1/skills/tracker/SKILL.md',
      bytes: 9,
      contentHash: '3'.repeat(64),
      plugin: {
        id: 'adlc-lh@artisyn',
        name: 'adlc-lh',
        marketplace: 'artisyn',
        version: '1.3.1',
      },
    },
  ],
  agents: [] as unknown[],
  mcpServers: [] as unknown[],
  systemContext: null,
  // Hook 3.6.0 (2026-12-06 transcript-secret-audit): the `Read(...)` deny rules of the three
  // settings files. R1 has no custom secret-file list, so F27 reads them back as its default
  // (all three for the owner, only the `project` one for a team member).
  denyReadRules: [
    { rule: 'Read(./.env)', source: 'project' },
    { rule: 'Read(~/.aws/**)', source: 'user' },
    { rule: 'Read(./secrets/**)', source: 'local' },
  ],
};

/** Minimal DD-1 body bound only to the orphan session s09 (05 §F12 chunk 13). */
/**
 * The OKF snapshot (impl-plan DD-13) s02 is bound to: one bundle `docs/kb` with its index, a
 * scheduler article and a gitignored private article. A team view drops the ignored file
 * (DD-30); the personal view keeps it.
 *
 * OKF v0.3 (2026-11-19, hook 3.1.0 front-matter metadata): the bundle declares a title and an
 * older format (`0.2` → newer-format hint); private.md has no front matter (one "can improve"
 * article, hidden in a team view), scheduler.md is deprecated in favour of `scheduler-v2.md` (not
 * in the KB, so a team view drops the link). FR-2: the nested reserved `sub/log.md` (no front
 * matter either) is listed but never an article, and the dot-path `.drafts/wip.md` is dropped
 * from the bundle on read — so the article count stays 2.
 */
const OKF_SNAPSHOT_BODY = {
  type: 'okf-snapshot',
  okfSnapshotId: WORLD_V1.okfSnapshotId,
  schemaVersion: 1,
  bundles: [
    {
      root: 'docs/kb',
      index: 'docs/kb/index.md',
      ignored: false,
      okfVersion: '0.2',
      title: 'Contract KB',
      description: 'Scheduler notes of the contract world',
      files: [
        {
          path: 'docs/kb/.drafts/wip.md',
          ignored: false,
          size: 100,
          hash: '4'.repeat(64),
          meta: {
            frontMatter: false,
            hasGenerated: false,
            hasTimestamp: false,
          },
        },
        {
          path: 'docs/kb/index.md',
          ignored: false,
          size: 400,
          hash: '1'.repeat(64),
          meta: {
            frontMatter: true,
            hasGenerated: true,
            hasTimestamp: false,
            type: 'Index',
          },
        },
        {
          path: 'docs/kb/private.md',
          ignored: true,
          size: 800,
          hash: '2'.repeat(64),
          meta: {
            frontMatter: false,
            hasGenerated: false,
            hasTimestamp: false,
          },
        },
        {
          path: 'docs/kb/scheduler.md',
          ignored: false,
          size: 2000,
          hash: '3'.repeat(64),
          meta: {
            frontMatter: true,
            hasGenerated: true,
            hasTimestamp: false,
            type: 'Article',
            status: 'deprecated',
            superseded_by: 'scheduler-v2.md',
          },
        },
        {
          path: 'docs/kb/sub/log.md',
          ignored: false,
          size: 50,
          hash: '5'.repeat(64),
          meta: {
            frontMatter: false,
            hasGenerated: false,
            hasTimestamp: false,
          },
        },
      ],
    },
  ],
};

/**
 * The external OKF snapshot s02 is bound to (2026-12-11 okf-external-kb-bundles): the stored body
 * of an `okf-external-snapshot` line (without `type`) — one bundle at the key, in its own git
 * repository (nothing ignored), OKF 0.3, an index and one article. Paths are relative to the
 * bundle root; the read side keys them `ext:/work/team-kb/<path>`.
 */
const OKF_EXTERNAL_SNAPSHOT_BODY = {
  schemaVersion: 1,
  okfExternalSnapshotId: WORLD_V1.okfExternal.snapshotId,
  key: WORLD_V1.okfExternal.key,
  takenAt: WORLD_V1.okfExternal.takenAt,
  bundles: [
    {
      root: WORLD_V1.okfExternal.key,
      index: 'index.md',
      ignored: false,
      okfVersion: '0.3',
      title: 'Team KB',
      files: [
        {
          path: 'guide.md',
          ignored: false,
          size: 600,
          hash: '6'.repeat(64),
          meta: {
            frontMatter: true,
            hasGenerated: true,
            hasTimestamp: false,
            type: 'Article',
          },
        },
        {
          path: 'index.md',
          ignored: false,
          size: 300,
          hash: '7'.repeat(64),
          meta: {
            frontMatter: true,
            hasGenerated: true,
            hasTimestamp: false,
            type: 'Index',
          },
        },
      ],
    },
  ],
};

const HARNESS_SNAPSHOT_BODY_ORPHAN = {
  snapshotId: WORLD_V1.harnessSnapshotIdOrphan,
  schemaVersion: 1,
  perToolDetailSupported: false,
  skills: [] as unknown[],
  agents: [] as unknown[],
  mcpServers: [] as unknown[],
  systemContext: null,
};

/** Every session that has logs (w1-s05 is deleted: no logs, only its audit row). */
const SESSIONS: SessionSpec[] = [
  {
    key: 's01',
    userId: U.owner.id,
    repoId: R.R1.id,
    repoUrl: R.R1.url,
    branch: 'main',
    start: '2026-01-10T10:00:00.000Z',
    end: '2026-01-10T10:30:00.000Z',
    turns: [
      {
        prompt: 'Add a spice-yield endpoint',
        at: '2026-01-10T10:00:00.000Z',
        answeredAt: '2026-01-10T10:05:00.000Z',
        model: M.a,
        usage: { input: 400_000, output: 100_000, cacheWrite5m: 100_000 },
      },
      {
        prompt: 'Document the endpoint',
        at: '2026-01-10T10:20:00.000Z',
        answeredAt: '2026-01-10T10:30:00.000Z',
        model: M.a,
        usage: { input: 600_000, output: 150_000, cacheRead: 200_000 },
      },
    ],
  },
  {
    key: 's02',
    userId: U.owner.id,
    repoId: R.R1.id,
    repoUrl: R.R1.url,
    branch: 'main',
    start: '2026-01-11T09:00:00.000Z',
    end: '2026-01-11T09:45:00.000Z',
    turns: [
      {
        prompt: 'Refactor the harvester scheduler',
        at: '2026-01-11T09:00:00.000Z',
        answeredAt: '2026-01-11T09:45:00.000Z',
        model: M.b,
        usage: { input: 500_000, output: 50_000, cacheWrite1h: 50_000 },
        // The external KB read the OKF facts route rebuilds (51 result bytes).
        read: {
          id: 'toolu_w1_kb1',
          filePath: '/work/team-kb/guide.md',
          result: 'Team KB guide: run the harvester scheduler nightly.',
        },
      },
    ],
  },
  {
    key: 's03',
    userId: U.owner.id,
    repoId: R.R1.id,
    repoUrl: R.R1.url,
    branch: 'main',
    noArtisyn: true,
    start: '2026-01-11T09:10:00.000Z',
    end: '2026-01-11T09:20:00.000Z',
    turns: [
      {
        prompt: 'Write the scheduler health check',
        at: '2026-01-11T09:10:00.000Z',
        answeredAt: '2026-01-11T09:20:00.000Z',
        model: M.a,
        usage: { input: 200_000, output: 100_000 },
      },
    ],
  },
  {
    key: 's04',
    userId: U.owner.id,
    repoId: R.R1.id,
    repoUrl: R.R1.url,
    branch: 'feature/sandworm',
    start: '2026-01-12T14:00:00.000Z',
    end: '2026-01-12T14:20:00.000Z',
    turns: [
      {
        prompt: 'Sketch the sandworm detector',
        at: '2026-01-12T14:00:00.000Z',
        answeredAt: '2026-01-12T14:20:00.000Z',
        model: M.a,
        usage: { input: 100_000, output: 50_000, cacheRead: 400_000 },
      },
    ],
  },
  {
    key: 's06',
    userId: U.member.id,
    repoId: R.R1member.id,
    repoUrl: R.R1member.url,
    branch: 'main',
    start: '2026-01-13T08:00:00.000Z',
    end: '2026-01-13T08:15:00.000Z',
    turns: [
      {
        prompt: 'Translate the stillsuit manual',
        at: '2026-01-13T08:00:00.000Z',
        answeredAt: '2026-01-13T08:15:00.000Z',
        model: M.unpriced,
        usage: { input: 300_000, output: 30_000 },
      },
    ],
  },
  {
    key: 's10',
    userId: U.member.id,
    repoId: R.R1member.id,
    repoUrl: R.R1member.url,
    branch: 'main',
    noArtisyn: true,
    start: '2026-01-13T09:00:00.000Z',
    end: '2026-01-13T09:05:00.000Z',
    turns: [
      {
        prompt: 'Quick question about water rings',
        at: '2026-01-13T09:00:00.000Z',
        answeredAt: '2026-01-13T09:05:00.000Z',
        model: M.a,
        usage: { input: 50_000, output: 5_000 },
      },
    ],
  },
  {
    key: 's07',
    userId: U.author.id,
    repoId: R.R1author.id,
    repoUrl: R.R1author.url,
    branch: 'main',
    start: '2026-01-13T11:00:00.000Z',
    end: '2026-01-13T11:10:00.000Z',
    turns: [
      {
        prompt: 'Fix the typo in the README',
        at: '2026-01-13T11:00:00.000Z',
        answeredAt: '2026-01-13T11:10:00.000Z',
        model: M.a,
        usage: { input: 250_000, output: 25_000 },
      },
    ],
  },
  {
    key: 's08',
    userId: U.outsider.id,
    repoId: R.R3.id,
    repoUrl: R.R3.url,
    branch: 'main',
    start: '2026-01-14T16:00:00.000Z',
    end: '2026-01-14T16:05:00.000Z',
    turns: [
      {
        prompt: 'Plan the harvester raid',
        at: '2026-01-14T16:00:00.000Z',
        answeredAt: '2026-01-14T16:05:00.000Z',
        model: M.b,
        usage: { input: 100_000, output: 10_000 },
      },
    ],
  },
  // FR-6 (2026-11-03 otel-cost-attribution), Rtwins: each root costs 0.12 USD
  // (100,000 in + 10,000 out of world-model-a), each sub-agent 0.06 USD by its transcript
  // (50,000 in + 5,000 out); the OTEL calls of each sub-agent sum to 0.25 USD.
  {
    key: 's12',
    userId: U.owner.id,
    repoId: R.Rtwins.id,
    repoUrl: R.Rtwins.url,
    branch: 'main',
    start: '2026-01-16T10:00:00.000Z',
    end: '2026-01-16T10:30:00.000Z',
    turns: [
      {
        prompt: 'Map the twin-sun orbits',
        at: '2026-01-16T10:00:00.000Z',
        answeredAt: '2026-01-16T10:30:00.000Z',
        model: M.a,
        usage: { input: 100_000, output: 10_000 },
      },
    ],
  },
  {
    key: 's13',
    userId: U.owner.id,
    repoId: R.Rtwins.id,
    repoUrl: R.Rtwins.url,
    branch: 'main',
    noArtisyn: true,
    start: '2026-01-16T10:05:00.000Z',
    end: '2026-01-16T10:15:00.000Z',
    turns: [
      {
        prompt: 'Compute the eclipse calendar',
        at: '2026-01-16T10:05:00.000Z',
        answeredAt: '2026-01-16T10:15:00.000Z',
        model: M.a,
        usage: { input: 50_000, output: 5_000 },
      },
    ],
  },
  {
    key: 's14',
    userId: U.owner.id,
    repoId: R.Rtwins.id,
    repoUrl: R.Rtwins.url,
    branch: 'main',
    start: '2026-01-17T10:00:00.000Z',
    end: '2026-01-17T10:30:00.000Z',
    turns: [
      {
        prompt: 'Chart the second sun',
        at: '2026-01-17T10:00:00.000Z',
        answeredAt: '2026-01-17T10:30:00.000Z',
        model: M.a,
        usage: { input: 100_000, output: 10_000 },
      },
    ],
  },
  {
    key: 's15',
    userId: U.owner.id,
    repoId: R.Rtwins.id,
    repoUrl: R.Rtwins.url,
    branch: 'main',
    noArtisyn: true,
    start: '2026-01-17T10:05:00.000Z',
    end: '2026-01-17T10:15:00.000Z',
    turns: [
      {
        prompt: 'Measure the second sun',
        at: '2026-01-17T10:05:00.000Z',
        answeredAt: '2026-01-17T10:15:00.000Z',
        model: M.a,
        usage: { input: 50_000, output: 5_000 },
      },
    ],
  },
];

/**
 * `session_stats.claude_version` of the sessions that do not run the world's default 2.1.99
 * (FR-6: the sub-agent cost fix landed in Claude Code 2.1.307).
 */
const CLAUDE_VERSION_BY_SESSION: Partial<
  Record<keyof typeof WORLD_V1.sessions, string>
> = {
  s12: '2.1.300',
  s13: '2.1.300',
  s14: '2.1.310',
  s15: '2.1.310',
};

// -------------------------------------------------------------------------------------------
// Statements

/** A jsonb parameter (node-postgres would turn a JS array into a Postgres array otherwise). */
class Json {
  constructor(readonly value: unknown) {}
}
const json = (value: unknown) => new Json(value);

export interface WorldStatement {
  sql: string;
  params: unknown[];
}

function insert(
  table: string,
  columns: string[],
  rows: unknown[][],
): WorldStatement {
  const params: unknown[] = [];
  const tuples = rows.map((row) => {
    if (row.length !== columns.length) {
      throw new Error(
        `world-v1: ${table} row has ${row.length} values for ${columns.length} columns`,
      );
    }
    return `(${row
      .map((v) => {
        params.push(v instanceof Json ? JSON.stringify(v.value) : v);
        return `$${params.length}`;
      })
      .join(', ')})`;
  });
  return {
    sql: `INSERT INTO ${ident(table)} (${columns.map(ident).join(', ')}) VALUES ${tuples.join(', ')}`,
    params,
  };
}

/** Personal access tokens (F29): the setting, who may use them, the tokens and their usage. */
function accessTokenStatements(): WorldStatement[] {
  const P = WORLD_V1.pats;
  // [token, part A argon2id, part B SHA3-256, part B salt, expires, last used, revoked]
  const tokens = [
    [
      P.ownerPat,
      '$argon2id$v=19$m=19,t=2,p=1$FuZr1CW2wG0e6mZbFJkUDQ$kOtLknnK+riryuHA1umCHBb62Nzvp4dptRR99vdnC0U',
      '5bc5d17f248b62fd5231d055faec48c8544d1316d5b34c40e0c571c9fec124cb',
      'f5ba86bb45a7610df11e499eef9ae975',
      null,
      '2026-01-10T11:30:00.000Z',
      null,
    ],
    [
      P.ownerRevokedPat,
      '$argon2id$v=19$m=19,t=2,p=1$3NrdtMZg+oehCFsJ72JvSg$L+F6TJ8Bc/TTtxHvQWMDLxDBZuzS/fl/uO4bS1IEqEc',
      '6ac275f435f2e3fff21332e39d62dbb1c50f68526c4110a6fdf91d6656b701af',
      '14fb39178261474a73c7e28420a0d3df',
      '2099-01-01T00:00:00.000Z',
      null,
      '2026-01-05T09:00:00.000Z',
    ],
    [
      P.memberExpiredPat,
      '$argon2id$v=19$m=19,t=2,p=1$Wt7QABZ2lnEfH3paei5/Jw$pf/4u6I5ylAQVqeZlobY1BnER7xXtMoRQw3ujoP0yrs',
      'e8e1e7b2b7d2373aea09742263067aa4df1b1366b863fe37d983eaa47fad1f84',
      '70d0a25ece8e7956f09c5785b7aca472',
      '2026-02-01T00:00:00.000Z',
      '2026-01-10T10:15:00.000Z',
      null,
    ],
    [
      P.adminPat,
      '$argon2id$v=19$m=19,t=2,p=1$gag1jo55k60/oT63l1x2Kg$2w+jZmlRr6dGrQzs6+IGn9eoMvWVoJDOZtJAepK0SsI',
      'c02806eef75abc069b742e7304e0dbe9c58fc6a36a52328cefb2f3f8c4511621',
      'd993afb43525ed0e01fa02d10cc7b7a3',
      null,
      null,
      null,
    ],
    [
      P.authorPat,
      '$argon2id$v=19$m=19,t=2,p=1$u6sbwOWYkhsptXV9r6A1xA$lbyj9DaqzHYwb24Kf3305fM5GflVENFtjbaK+vY5vpI',
      '91d9ddd4e6fe15d30ec6bfb2466b7d949d308b157c497006afcd3b81b410ebe3',
      '4ebc70bfd2dd5bfde4daaed784d0dffb',
      null,
      null,
      null,
    ],
  ] as const;
  return [
    insert(
      'server_settings',
      ['key', 'value', 'updated_at', 'updated_by_user_id'],
      [
        [
          'pat',
          json({ enabled: true, maxLifetimeDays: null }),
          '2026-01-02T12:00:00.000Z',
          U.admin.id,
        ],
      ],
    ),
    {
      sql: 'UPDATE users SET pat_allowed = true WHERE id IN ($1, $2, $3)',
      params: [U.admin.id, U.owner.id, U.member.id],
    },
    insert(
      'personal_access_tokens',
      [
        'id',
        'user_id',
        'name',
        'slug',
        'part_a_hash',
        'part_b_hash',
        'part_b_salt',
        'created_at',
        'expires_at',
        'last_used_at',
        'revoked_at',
      ],
      tokens.map(
        ([t, partAHash, partBHash, partBSalt, expires, used, revoked]) => [
          t.id,
          t.userId,
          t.name,
          t.slug,
          partAHash,
          partBHash,
          partBSalt,
          '2026-01-03T08:00:00.000Z',
          expires,
          used,
          revoked,
        ],
      ),
    ),
    insert(
      'pat_usage_hourly',
      ['hour', 'token_id', 'user_id', 'request_count', 'refused_count'],
      [
        ['2026-01-10T10:00:00.000Z', P.ownerPat.id, U.owner.id, 5, 1],
        ['2026-01-10T10:00:00.000Z', P.memberExpiredPat.id, U.member.id, 3, 3],
        ['2026-01-10T11:00:00.000Z', P.ownerPat.id, U.owner.id, 7, 0],
      ],
    ),
  ];
}

function buildStatements(): WorldStatement[] {
  const out: WorldStatement[] = [];

  out.push(
    insert(
      'users',
      [
        'id',
        'email',
        'password_hash',
        'role',
        'created_at',
        'email_confirmed_at',
      ],
      [
        [
          U.admin.id,
          U.admin.email,
          PASSWORD_HASH,
          'admin',
          '2026-01-01T09:00:00.000Z',
          '2026-01-01T09:01:00.000Z',
        ],
        [
          U.owner.id,
          U.owner.email,
          PASSWORD_HASH,
          'user',
          '2026-01-01T09:10:00.000Z',
          '2026-01-01T09:11:00.000Z',
        ],
        [
          U.member.id,
          U.member.email,
          PASSWORD_HASH,
          'user',
          '2026-01-01T09:20:00.000Z',
          '2026-01-01T09:21:00.000Z',
        ],
        [
          U.outsider.id,
          U.outsider.email,
          PASSWORD_HASH,
          'user',
          '2026-01-01T09:30:00.000Z',
          '2026-01-01T09:31:00.000Z',
        ],
        [
          U.author.id,
          U.author.email,
          PASSWORD_HASH,
          'user',
          '2026-01-01T09:40:00.000Z',
          '2026-01-01T09:41:00.000Z',
        ],
        [
          U.pending.id,
          U.pending.email,
          PASSWORD_HASH,
          'user',
          '2026-01-09T12:00:00.000Z',
          null,
        ],
        [
          U.manager.id,
          U.manager.email,
          PASSWORD_HASH,
          'user',
          '2026-01-01T09:50:00.000Z',
          '2026-01-01T09:51:00.000Z',
        ],
        [
          U.trainer.id,
          U.trainer.email,
          PASSWORD_HASH,
          'user',
          '2026-01-01T09:55:00.000Z',
          '2026-01-01T09:56:00.000Z',
        ],
        [
          U.comanager.id,
          U.comanager.email,
          PASSWORD_HASH,
          'user',
          '2026-01-01T09:57:00.000Z',
          '2026-01-01T09:58:00.000Z',
        ],
        [
          U.disposable.id,
          U.disposable.email,
          PASSWORD_HASH,
          'user',
          '2026-01-01T09:58:30.000Z',
          '2026-01-01T09:59:00.000Z',
        ],
      ],
    ),
  );

  out.push(
    insert(
      'email_confirmation_tokens',
      ['id', 'user_id', 'token', 'expires_at', 'consumed_at', 'created_at'],
      [
        [
          1,
          U.pending.id,
          WORLD_V1.pendingConfirmationToken,
          '2099-01-01T00:00:00.000Z',
          null,
          '2026-01-09T12:00:00.000Z',
        ],
      ],
    ),
  );

  out.push(
    insert(
      'password_reset_tokens',
      [
        'id',
        'user_id',
        'token',
        'created_at',
        'expires_at',
        'used_at',
        'emailed',
      ],
      [
        [
          1,
          U.author.id,
          // The table stores sha256(token) as hex (migration 0094), never the token.
          sha256Hex(WORLD_V1.authorResetToken),
          '2026-01-09T13:00:00.000Z',
          '2099-01-01T00:00:00.000Z',
          null,
          false,
        ],
        [
          2,
          U.pending.id,
          sha256Hex(WORLD_V1.pendingEmailedToken),
          '2026-01-09T13:10:00.000Z',
          '2099-01-01T00:00:00.000Z',
          null,
          true,
        ],
        [
          3,
          U.pending.id,
          sha256Hex(WORLD_V1.pendingHandedOverToken),
          '2026-01-09T13:20:00.000Z',
          '2099-01-01T00:00:00.000Z',
          null,
          false,
        ],
      ],
    ),
  );

  out.push(
    insert(
      'user_settings',
      ['user_id', 'setting_name', 'setting_value'],
      [
        [U.owner.id, 'theme', 'dark'],
        [U.owner.id, 'viewer.density', 'compact'],
        [U.member.id, 'theme', 'light'],
      ],
    ),
  );

  const K = WORLD_V1.apiKeys;
  out.push(
    insert(
      'api_keys',
      [
        'id',
        'user_id',
        'name',
        'slug',
        'key_hash',
        'created_at',
        'expires_at',
        'kind',
      ],
      [
        [
          K.ownerKey.id,
          K.ownerKey.userId,
          K.ownerKey.name,
          K.ownerKey.slug,
          '$argon2id$v=19$m=19,t=2,p=1$PlWWrt8D9S5qiShfNzJOog$VbPZ7hUxMB9K6NJPvQJFBTbx0sQ7qKnKyUFgfOl82jQ',
          '2026-01-02T08:00:00.000Z',
          null,
          'hook',
        ],
        [
          K.ownerCiKey.id,
          K.ownerCiKey.userId,
          K.ownerCiKey.name,
          K.ownerCiKey.slug,
          '$argon2id$v=19$m=19,t=2,p=1$fSiP+zylxxCWt3ozloM8ig$/AeONw4i8oxa188A0uEEdo+s9KD/2O7tF0By597w9wA',
          '2026-01-02T08:30:00.000Z',
          '2099-01-01T00:00:00.000Z',
          'hook',
        ],
        [
          K.memberKey.id,
          K.memberKey.userId,
          K.memberKey.name,
          K.memberKey.slug,
          '$argon2id$v=19$m=19,t=2,p=1$8Y83UbIX+bXxX6Oq1KWw2Q$yHdqlDrh6NzrNSmiEFz3CI6v3ZTRzWcaD422Hc+d7rY',
          '2026-01-02T09:00:00.000Z',
          null,
          'hook',
        ],
        [
          K.authorKey.id,
          K.authorKey.userId,
          K.authorKey.name,
          K.authorKey.slug,
          '$argon2id$v=19$m=19,t=2,p=1$eKB9vN0hIyInN9eVPukU9Q$coVlh/+c4+tIj/RrlInP9pUk5VtW0fcJ5sP5hivv7xo',
          '2026-01-02T09:30:00.000Z',
          null,
          'hook',
        ],
        [
          K.memberVscodeKey.id,
          K.memberVscodeKey.userId,
          K.memberVscodeKey.name,
          K.memberVscodeKey.slug,
          // Nobody signs in with it, so the hash is that of another key.
          '$argon2id$v=19$m=19,t=2,p=1$8Y83UbIX+bXxX6Oq1KWw2Q$yHdqlDrh6NzrNSmiEFz3CI6v3ZTRzWcaD422Hc+d7rY',
          '2026-01-02T10:00:00.000Z',
          null,
          'vscode',
        ],
      ],
    ),
  );

  out.push(...accessTokenStatements());

  const T = WORLD_V1.teams;
  out.push(
    insert(
      'teams',
      ['id', 'name', 'owner_id', 'created_at', 'access_mode'],
      [
        [
          T.T1.id,
          T.T1.name,
          T.T1.ownerId,
          '2026-01-02T10:00:00.000Z',
          T.T1.accessMode,
        ],
        [
          T.T2.id,
          T.T2.name,
          T.T2.ownerId,
          '2026-01-02T10:30:00.000Z',
          T.T2.accessMode,
        ],
      ],
    ),
  );
  // The member sits in two teams (T1, T2) and owns three logs, so a LEFT JOIN product in an
  // admin aggregate shows up as 2 x 3 instead of the true counts (05 §F08).
  out.push(
    insert(
      'team_members',
      [
        'team_id',
        'user_id',
        'can_invite',
        'is_manager',
        'is_adlc_trainer',
        'disclosure_acknowledged_at',
        'joined_at',
      ],
      [
        [
          T.T1.id,
          U.owner.id,
          true,
          false,
          false,
          '2026-01-02T10:00:00.000Z',
          '2026-01-02T10:00:00.000Z',
        ],
        [
          T.T1.id,
          U.member.id,
          true,
          false,
          true,
          '2026-01-03T10:00:00.000Z',
          '2026-01-03T09:00:00.000Z',
        ],
        [
          T.T2.id,
          U.owner.id,
          true,
          false,
          false,
          '2026-01-02T10:30:00.000Z',
          '2026-01-02T10:30:00.000Z',
        ],
        [
          T.T2.id,
          U.member.id,
          false,
          false,
          false,
          null,
          '2026-01-03T09:30:00.000Z',
        ],
        [
          T.T2.id,
          U.manager.id,
          false,
          true,
          false,
          '2026-01-04T10:00:00.000Z',
          '2026-01-04T09:00:00.000Z',
        ],
        // ADLC trainer only (no manager flag): sees T2's sessions, never its analytics (F25).
        [
          T.T2.id,
          U.trainer.id,
          false,
          false,
          true,
          '2026-01-04T11:00:00.000Z',
          '2026-01-04T10:30:00.000Z',
        ],
        // 2026-12-09: a manager who is also an ADLC trainer (a co-owner either way) ...
        [
          T.T2.id,
          U.comanager.id,
          false,
          true,
          true,
          '2026-01-04T12:00:00.000Z',
          '2026-01-04T11:30:00.000Z',
        ],
        // ... and a plain acknowledged member, the target of the member routes' write rows.
        [
          T.T2.id,
          U.disposable.id,
          false,
          false,
          false,
          '2026-01-04T13:00:00.000Z',
          '2026-01-04T12:30:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'invitations',
      ['id', 'team_id', 'inviter_id', 'invitee_id', 'status', 'created_at'],
      [
        [
          1,
          T.T1.id,
          U.owner.id,
          U.outsider.id,
          'pending',
          '2026-01-05T10:00:00.000Z',
        ],
        [
          2,
          T.T2.id,
          U.owner.id,
          U.author.id,
          'declined',
          '2026-01-05T11:00:00.000Z',
        ],
        // 2026-12-09: T2's pending invitation, sent by its manager — listed and cancellable
        // by the owner and every manager (`GET /teams/:teamId/invitations`).
        [
          3,
          T.T2.id,
          U.manager.id,
          U.outsider.id,
          'pending',
          '2026-01-05T12:00:00.000Z',
        ],
      ],
    ),
  );

  out.push(
    insert(
      'repositories',
      [
        'id',
        'repo_url',
        'user_id',
        'max_upload_bytes',
        'hook_version',
        'hook_last_activity',
        'hook_log_tail',
        'hook_non_uploadable_logs',
        'hook_recommendations',
        'harness_inventory_reported_at',
        'harness_mcp_per_tool_supported',
      ],
      [
        [
          R.R1.id,
          R.R1.url,
          R.R1.userId,
          4096,
          '2.20.0',
          '2026-01-12T14:20:00.000Z',
          json([
            '2026-01-12T14:20:00Z upload ok w1-s04-favorite',
            '2026-01-12T14:20:01Z idle',
          ]),
          json([
            {
              file: 'C:/Users/owner/.claude/projects/huge.jsonl',
              reason: 'too-large',
            },
          ]),
          json([
            {
              rule: 'update-hook',
              message: 'A newer hook is available',
              detectedAt: '2026-01-12T14:20:00.000Z',
            },
          ]),
          '2026-01-12T14:00:00.000Z',
          true,
        ],
        [
          R.R2.id,
          R.R2.url,
          R.R2.userId,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          R.R3.id,
          R.R3.url,
          R.R3.userId,
          1024,
          '2.19.0',
          '2026-01-14T16:05:00.000Z',
          null,
          null,
          null,
          null,
          null,
        ],
        [
          R.R1author.id,
          R.R1author.url,
          R.R1author.userId,
          2048,
          '2.20.0',
          '2026-01-13T11:10:00.000Z',
          null,
          null,
          null,
          null,
          null,
        ],
        [
          R.R1member.id,
          R.R1member.url,
          R.R1member.userId,
          2048,
          '2.20.0',
          '2026-01-13T09:05:00.000Z',
          null,
          null,
          null,
          null,
          null,
        ],
        [
          R.Rorphan.id,
          R.Rorphan.url,
          R.Rorphan.userId,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          R.Rdesert.id,
          R.Rdesert.url,
          R.Rdesert.userId,
          null,
          '2.29.0',
          '2026-01-15T09:05:00.000Z',
          null,
          null,
          null,
          null,
          null,
        ],
        [
          R.Rtwins.id,
          R.Rtwins.url,
          R.Rtwins.userId,
          null,
          '2.29.0',
          '2026-01-17T10:30:00.000Z',
          null,
          null,
          null,
          null,
          null,
        ],
      ],
    ),
  );
  out.push(
    insert(
      'team_repositories',
      ['id', 'team_id', 'repo_url', 'added_at'],
      [
        [1, T.T1.id, R.R1.url, '2026-01-02T11:00:00.000Z'],
        [2, T.T2.id, R.R1.url, '2026-01-02T11:30:00.000Z'],
        [3, T.T1.id, R.R2.url, '2026-01-02T12:00:00.000Z'],
        // T1's only link to Rorphan (05 §F12 chunk 13): removing it has no other team
        // reference left, so the repo, its one log and the now-orphaned session s09 go too.
        [4, T.T1.id, R.Rorphan.url, '2026-01-02T12:15:00.000Z'],
        // T2's second repository (F25, DD-29).
        [5, T.T2.id, R.Rdesert.url, '2026-01-02T12:30:00.000Z'],
        // Nobody has a repository row for this address (F28: settings before any upload).
        [
          6,
          T.T2.id,
          'https://github.com/arrakis/unseen-sietch',
          '2026-01-02T12:45:00.000Z',
        ],
      ],
    ),
  );

  // Sessions: s05 is soft-deleted (its data is gone, only the audit row remains, exactly as
  // SessionsService.deleteSession leaves it); s03 is s02's child. harness_snapshot_id: only s04
  // (HARNESS_SNAPSHOT_BODY) and s09 (HARNESS_SNAPSHOT_BODY_ORPHAN) are bound (05 §F17/F18/F12
  // chunk 13); every other session predates the snapshot feature and stays NULL.
  // agent_description / workflow_phase (sub-agent .meta.json labels): only s03 carries them.
  // okf_extract_version (2026-11-03 OKF value signals, DD-11): only the OKF tree s02 -> s03 was
  // extracted by the current extractor (5, PowerShell calls); every other session
  // is "no OKF analysis yet".
  const S = WORLD_V1.sessions;
  out.push(
    insert(
      'sessions',
      [
        'id',
        'session_id',
        'parent_session_id',
        'workflow_run_id',
        'deleted',
        'harness_snapshot_id',
        'okf_snapshot_id',
        'agent_description',
        'workflow_phase',
        'okf_extract_version',
      ],
      [
        [
          S.s01.id,
          S.s01.sessionId,
          null,
          null,
          false,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s02.id,
          S.s02.sessionId,
          null,
          null,
          false,
          null,
          WORLD_V1.okfSnapshotId,
          null,
          null,
          5,
        ],
        [
          S.s03.id,
          S.s03.sessionId,
          S.s02.sessionId,
          null,
          false,
          null,
          null,
          'contract-desc',
          'Implement',
          5,
        ],
        [
          S.s04.id,
          S.s04.sessionId,
          null,
          null,
          false,
          WORLD_V1.harnessSnapshotId,
          null,
          null,
          null,
          null,
        ],
        [
          S.s05.id,
          S.s05.sessionId,
          null,
          null,
          true,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s06.id,
          S.s06.sessionId,
          null,
          null,
          false,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s07.id,
          S.s07.sessionId,
          null,
          null,
          false,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s08.id,
          S.s08.sessionId,
          null,
          null,
          false,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s09.id,
          S.s09.sessionId,
          null,
          null,
          false,
          WORLD_V1.harnessSnapshotIdOrphan,
          null,
          null,
          null,
          null,
        ],
        [
          S.s10.id,
          S.s10.sessionId,
          null,
          null,
          false,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s11.id,
          S.s11.sessionId,
          null,
          null,
          false,
          null,
          null,
          null,
          null,
          null,
        ],
        // FR-6 (Rtwins): two roots with one sub-agent each.
        [
          S.s12.id,
          S.s12.sessionId,
          null,
          null,
          false,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s13.id,
          S.s13.sessionId,
          S.s12.sessionId,
          null,
          false,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s14.id,
          S.s14.sessionId,
          null,
          null,
          false,
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s15.id,
          S.s15.sessionId,
          S.s14.sessionId,
          null,
          false,
          null,
          null,
          null,
          null,
          null,
        ],
      ],
    ),
  );
  out.push(
    insert(
      'deleted_session_log',
      [
        'id',
        'session_id',
        'session_pk',
        'owner_user_id',
        'deleted_by_user_id',
        'deleted_at',
        'start_time',
        'end_time',
        'work_time_ms',
        'total_cost',
      ],
      [
        [
          1,
          S.s05.sessionId,
          S.s05.id,
          U.owner.id,
          U.owner.id,
          '2026-01-09T08:00:00.000Z',
          '2026-01-08T10:00:00.000Z',
          '2026-01-08T10:10:00.000Z',
          600_000,
          '0.50000000',
        ],
      ],
    ),
  );

  // Logs: artisyn + claude per session (ids 1..), each linked to its session's repository.
  const logRows: unknown[][] = [];
  const logRepoRows: unknown[][] = [];
  const logIdBySession = WORLD_V1_LOG_IDS;
  let logId = 0;
  for (const s of SESSIONS) {
    const pk = S[s.key].id;
    const ids: { artisyn?: number; claude: number } = { claude: 0 };
    if (!s.noArtisyn) {
      logId += 1;
      ids.artisyn = logId;
      logRows.push([
        logId,
        s.end,
        s.end,
        pk,
        'artisyn',
        json(artisynBody(s)),
        s.userId,
        s.turns[0].prompt,
        s.start,
        s.end,
        s.branch,
        ROOT,
        ROOT,
        activityEnd(s),
      ]);
      logRepoRows.push([logId, s.repoId]);
    }
    logId += 1;
    ids.claude = logId;
    logRows.push([
      logId,
      s.end,
      s.end,
      pk,
      'claude',
      json(claudeBody(s)),
      s.userId,
      null,
      s.start,
      s.end,
      s.branch,
      null,
      null,
      null,
    ]);
    logRepoRows.push([logId, s.repoId]);
    logIdBySession[s.key] = ids;
  }
  // Orphan-session fixture (05 §F12 chunk 13): s09's one log, linked only to Rorphan. It is
  // not in SESSIONS (no session_stats/turns needed) — just enough for F08's admin aggregate and
  // the orphan-sweep delete path to see a real log/session to remove.
  logId += 1;
  const orphanLogId = logId;
  logRows.push([
    orphanLogId,
    '2026-01-15T10:00:00.000Z',
    '2026-01-15T10:00:00.000Z',
    S.s09.id,
    'artisyn',
    json([
      {
        type: 'artisyn',
        hook_event_name: 'SessionStart',
        timestamp: '2026-01-15T10:00:00.000Z',
        session_id: S.s09.sessionId,
      },
    ]),
    U.owner.id,
    'Orphan-session fixture',
    '2026-01-15T10:00:00.000Z',
    '2026-01-15T10:00:00.000Z',
    'main',
    ROOT,
    ROOT,
    null,
  ]);
  logRepoRows.push([orphanLogId, R.Rorphan.id]);
  // OTEL tabs (F25, DD-29): s04's logs are also linked to Rdesert, so one session sits in two
  // T2 repositories; s11's single artisyn log (no git branch -> "(unknown)" in the cost flow)
  // is linked to Rdesert only. Neither changes any R1 view.
  const s04ArtisynLogId = logIdBySession.s04.artisyn;
  if (s04ArtisynLogId === undefined) {
    throw new Error('world-v1: s04 has no artisyn log');
  }
  logRepoRows.push([s04ArtisynLogId, R.Rdesert.id]);
  // ...and its claude log too, as the hook uploads both logs of a session to its repositories.
  logRepoRows.push([logIdBySession.s04.claude, R.Rdesert.id]);
  logId += 1;
  const s11LogId = logId;
  logRows.push([
    s11LogId,
    '2026-01-15T09:05:00.000Z',
    '2026-01-15T09:05:00.000Z',
    S.s11.id,
    'artisyn',
    json([
      {
        type: 'artisyn',
        hook_event_name: 'SessionStart',
        timestamp: '2026-01-15T08:55:00.000Z',
        session_id: S.s11.sessionId,
      },
    ]),
    U.owner.id,
    'Survey the deep desert',
    '2026-01-15T08:55:00.000Z',
    '2026-01-15T09:05:00.000Z',
    null,
    null,
    null,
    null,
  ]);
  logRepoRows.push([s11LogId, R.Rdesert.id]);
  // s03's own transcript as the hook uploads a sub-agent's (log_type claude-subagent), so the
  // s02 tree has one entry in `/logs` `subagents[]` and in `/logs/delta` `newSubagents[]`
  // (2026-10-21 workflow-agent-meta-labels). Not linked to a repository: it changes no repo view.
  logId += 1;
  logRows.push([
    logId,
    '2026-01-11T09:20:00.000Z',
    '2026-01-11T09:20:00.000Z',
    S.s03.id,
    'claude-subagent',
    json(WORLD_V1_S03_SUBAGENT_BODY),
    U.owner.id,
    null,
    '2026-01-11T09:10:00.000Z',
    '2026-01-11T09:20:00.000Z',
    'main',
    null,
    null,
    null,
  ]);
  // FR-6 (Rtwins): the sub-agents s13 and s15 have their own `claude-subagent` transcript, as
  // the hook uploads them, so `/logs/delta` reports them as new sub-agents with their stats.
  // Not linked to a repository, like s03's.
  for (const sub of [S.s13, S.s15]) {
    const spec = SESSIONS.find((s) => S[s.key].id === sub.id);
    if (spec === undefined)
      throw new Error(`world-v1: no spec for ${sub.sessionId}`);
    logId += 1;
    logRows.push([
      logId,
      spec.end,
      spec.end,
      sub.id,
      'claude-subagent',
      json([{ type: 'user', sessionId: sub.sessionId }]),
      U.owner.id,
      null,
      spec.start,
      spec.end,
      'main',
      null,
      null,
      null,
    ]);
  }
  out.push(
    insert(
      'logs',
      [
        'id',
        'created_at',
        'updated_at',
        'session_id',
        'log_type',
        'body',
        'user_id',
        'first_prompt',
        'start_time',
        'end_time',
        'git_branch',
        'git_repo_root',
        'git_worktree_root',
        'activity_end_time',
      ],
      logRows,
    ),
  );
  out.push(insert('log_repositories', ['log_id', 'repo_id'], logRepoRows));

  // session_tags (2026-11-24 otel-session-tags), always on the ROOT session:
  // - `config` pairs are what migration 0099 carried over from the old hook context
  //   (jira=ARR-1 on s01, jira=ARR-2 on s04, jira=ARR-6 on the member's s06);
  // - `otel` pairs come from OTEL resource attributes: s01 feature=checkout + team.name=Fremen,
  //   and jira=ARR-1 again (both sources: reads report it once, as `otel`); s02 (root of s03)
  //   carries feature=checkout AND feature=billing (a multi-value key: fans out in
  //   `groupBy=tag:feature`); s04 feature=billing. s06 is invisible to T2's manager (the member
  //   never acknowledged T2's disclosure), so ARR-6 proves the visible-users filter.
  const sessionTagRows: Array<[number, number, string, string, string]> = [
    [1, S.s01.id, 'jira', 'ARR-1', 'config'],
    [2, S.s04.id, 'jira', 'ARR-2', 'config'],
    [3, S.s01.id, 'feature', 'checkout', 'otel'],
    [4, S.s01.id, 'team.name', 'Fremen', 'otel'],
    [5, S.s01.id, 'jira', 'ARR-1', 'otel'],
    [6, S.s02.id, 'feature', 'checkout', 'otel'],
    [7, S.s02.id, 'feature', 'billing', 'otel'],
    [8, S.s04.id, 'feature', 'billing', 'otel'],
    [9, S.s06.id, 'jira', 'ARR-6', 'config'],
  ];
  out.push(
    insert(
      'session_tags',
      ['id', 'session_id', 'key', 'value', 'source', 'created_at'],
      sessionTagRows.map((r) => [...r, '2026-01-15T00:00:00.000Z']),
    ),
  );

  // session_stats: token totals summed from the claude bodies above.
  const csBySession: Record<string, [number, number, number]> = {
    s01: [2, 2, 0],
    s03: [1, 1, 0],
  };
  // OTEL status reported by the hook's `otel-status` event (2026-10-30 otel-shared-receiver,
  // DD-28): [otel_state, otel_reason, otel_status jsonb]. Every other session has none (NULL).
  // - s02 (owner, R1, no OTEL data): none / project-only -> R1's coverage is mixed (s01, s04
  //   covered by their OTEL rows, s02 not), and the sessions `otelReason=project-only` filter
  //   keeps it; no OTEL call and state not ok -> costExcludesUtilityCalls.
  // - s04 (owner, R1 + Rdesert, OTEL data): ok, no reason.
  // - s07 (author, R1author, no OTEL data): partial / managed-endpoint -> covered by the
  //   reported state alone.
  // - s08 (outsider, R3, no OTEL data): none / receiver-down (port conflict) -> R3 has zero
  //   OTEL coverage.
  const otelStatusOf = (
    timestamp: string,
    detail: string | null,
    received: [number, number, number],
    firstAt: string | null,
    forward: 'ok' | 'degraded' | 'off',
  ) => ({
    timestamp,
    detail,
    received: {
      logs: received[0],
      metrics: received[1],
      spans: received[2],
      firstAt,
    },
    claudeVersion: '2.1.300',
    forward,
    hookVersion: '2.30.0',
    receiverVersion: '2.30.0',
  });
  const otelBySession: Record<
    string,
    [string, string | null, Record<string, unknown>]
  > = {
    s02: [
      'none',
      'project-only',
      otelStatusOf('2026-01-11T09:45:00.000Z', null, [0, 0, 0], null, 'off'),
    ],
    s04: [
      'ok',
      null,
      otelStatusOf(
        '2026-01-12T14:20:00.000Z',
        null,
        [5, 2, 0],
        '2026-01-12T14:01:00.000Z',
        'ok',
      ),
    ],
    s07: [
      'partial',
      'managed-endpoint',
      otelStatusOf(
        '2026-01-13T11:10:00.000Z',
        null,
        [3, 0, 0],
        '2026-01-13T11:01:00.000Z',
        'off',
      ),
    ],
    s08: [
      'none',
      'receiver-down',
      otelStatusOf(
        '2026-01-14T16:05:00.000Z',
        'port-conflict',
        [0, 0, 0],
        null,
        'off',
      ),
    ],
  };
  const statsRows = SESSIONS.map((s) => {
    const t = totals(s);
    const durationMs = Date.parse(s.end) - Date.parse(s.start);
    const cs = csBySession[s.key];
    const otel = otelBySession[s.key];
    return [
      S[s.key].id,
      s.turns[0].model,
      t.input,
      t.output,
      t.cacheRead,
      t.cacheWrite,
      t.cacheWrite5m,
      t.cacheWrite1h,
      durationMs,
      s.key === 's01' ? 2 : 0,
      s.key === 's01' ? 15 : 0,
      s.key === 's01' ? 15 : 0,
      s.key === 's01' ? 2 : 0,
      s.key === 's01' ? 1 : 0,
      0,
      s.turns.length,
      json({
        standard: {
          input: t.input,
          output: t.output,
          cacheRead: t.cacheRead,
          cacheCreation: t.cacheWrite,
          cacheWrite5m: t.cacheWrite5m,
          cacheWrite1h: t.cacheWrite1h,
        },
      }),
      // Shell counters (migration 0120): only s01 has recorded shell changes.
      ...(s.key === 's01' ? [6, 2, 3, 1, 4] : [0, 0, 0, 0, 0]),
      cs ? cs[0] : null,
      cs ? cs[1] : null,
      cs ? cs[2] : null,
      cs ? s.end : null,
      CLAUDE_VERSION_BY_SESSION[s.key] ?? '2.1.99',
      otel ? otel[0] : null,
      otel ? otel[1] : null,
      otel ? json(otel[2]) : null,
      s.end,
    ];
  });
  out.push(
    insert(
      'session_stats',
      [
        'session_id',
        'model',
        'input_tokens',
        'output_tokens',
        'cache_read_tokens',
        'cache_write_tokens',
        'cache_write_5m_tokens',
        'cache_write_1h_tokens',
        'work_time_ms',
        'files_edited_written',
        'lines_changed',
        'lines_added',
        'lines_removed',
        'commit_count',
        'pr_count',
        'turn_count',
        'token_by_service_tier',
        'shell_calls',
        'shell_change_calls',
        'shell_lines_added',
        'shell_lines_removed',
        'shell_files_without_lines',
        'cs_changed_files',
        'cs_folders_touched',
        'cs_outside_repo_files',
        'cs_computed_at',
        'claude_version',
        'otel_state',
        'otel_reason',
        'otel_status',
        'updated_at',
      ],
      statsRows,
    ),
  );
  out.push(
    insert(
      'session_request_ids',
      [
        'session_id',
        'request_id',
        'call_at',
        'input_tokens',
        'output_tokens',
        'cache_read_tokens',
        'cache_write_5m_tokens',
        'cache_write_1h_tokens',
        'input_tokens_fast',
        'output_tokens_fast',
        'web_search_requests',
      ],
      // Migration 0110 call facts (F25 OTEL coverage, 2026-12-10 otel-loss-waf-heal): only s01's
      // calls carry them (call time = the turn's answer time, tokens = the turn's usage); every
      // other session keeps NULL, as rows written before the migration do.
      SESSIONS.flatMap((s) =>
        s.turns.map((t, i) => {
          const base = [S[s.key].id, `req_${s.key}_${i + 1}`];
          if (s.key !== 's01') return [...base, ...Array<null>(9).fill(null)];
          const u = t.usage;
          return [
            ...base,
            t.answeredAt,
            u.input,
            u.output,
            u.cacheRead ?? 0,
            u.cacheWrite5m ?? 0,
            u.cacheWrite1h ?? 0,
            0,
            0,
            0,
          ];
        }),
      ),
    ),
  );

  out.push(
    insert(
      'session_tool_stats',
      [
        'session_id',
        'tool_name',
        'calls',
        'failures',
        'unresolved',
        'duration_covered_calls',
        'duration_ms_total',
        'duration_ms_max',
        'duration_ms_histogram',
        'duration_by_source',
        'parallel_batch_calls',
      ],
      [
        [
          S.s01.id,
          'Read',
          2,
          0,
          0,
          2,
          300,
          200,
          json([0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
          json({}),
          0,
        ],
        [
          S.s01.id,
          'Edit',
          1,
          0,
          0,
          1,
          500,
          500,
          json([0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]),
          json({}),
          0,
        ],
        [
          S.s02.id,
          'Bash',
          1,
          1,
          0,
          1,
          4000,
          4000,
          json([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
          json({}),
          0,
        ],
      ],
    ),
  );

  out.push(
    insert(
      'session_changed_paths',
      [
        'session_id',
        'path_key',
        'raw_path',
        'rel_path',
        'rel_path_key',
        'folder',
        'folder_key',
        'top_module_key',
        'depth',
        'file_kind',
        'extension',
        'outside_repo',
        'change_kind',
        'edit_calls',
        'diff_covered_calls',
        'lines_added',
        'lines_removed',
      ],
      [
        [
          S.s01.id,
          `${ROOT}/src/app.ts`,
          `${ROOT}/src/app.ts`,
          'src/app.ts',
          'src/app.ts',
          'src',
          'src',
          'src',
          2,
          'source',
          'ts',
          false,
          'modified',
          1,
          1,
          10,
          2,
        ],
        [
          S.s01.id,
          `${ROOT}/docs/readme.md`,
          `${ROOT}/docs/readme.md`,
          'docs/readme.md',
          'docs/readme.md',
          'docs',
          'docs',
          'docs',
          2,
          'docs',
          'md',
          false,
          'added',
          1,
          1,
          5,
          0,
        ],
        [
          S.s03.id,
          `${ROOT}/src/health.ts`,
          `${ROOT}/src/health.ts`,
          'src/health.ts',
          'src/health.ts',
          'src',
          'src',
          'src',
          2,
          'source',
          'ts',
          false,
          'added',
          1,
          1,
          20,
          0,
        ],
      ],
    ),
  );
  out.push(
    insert(
      'session_file_stats',
      [
        'session_id',
        'category_name',
        'file_count',
        'byte_count',
        'team_id',
        'user_id',
      ],
      [
        [S.s01.id, 'Source', 1, 300, T.T1.id, null],
        [S.s01.id, 'Docs', 1, 120, null, U.owner.id],
        // A sub-agent's reads: only a sum over the session tree sees them.
        [S.s03.id, 'Source', 2, 500, null, U.owner.id],
      ],
    ),
  );
  out.push(
    insert(
      'repo_code_inventory',
      [
        'id',
        'repo_id',
        'captured_at',
        'branch',
        'commit_sha',
        'tracked_files',
        'tracked_lines',
        'tracked_binary_files',
        'created_at',
      ],
      [
        [
          1,
          R.R1.id,
          '2026-01-09T00:00:00.000Z',
          'main',
          'a'.repeat(40),
          100,
          10_000,
          2,
          '2026-01-09T00:00:00.000Z',
        ],
      ],
    ),
  );

  // harness_snapshots: one row per owner/snapshot (05 §F15/F17/F18/F12 chunk 13). s04 is bound
  // to the first (F17-session-logs-snapshot reads it back, F18-delete-by-admin deletes it with
  // s04); s09 is bound to the second, which only the F12 orphan-sweep row ever deletes.
  out.push(
    insert(
      'harness_snapshots',
      ['id', 'user_id', 'snapshot_id', 'body', 'created_at'],
      [
        [
          1,
          U.owner.id,
          WORLD_V1.harnessSnapshotId,
          json(HARNESS_SNAPSHOT_BODY),
          '2026-01-12T14:00:00.000Z',
        ],
        [
          2,
          U.owner.id,
          WORLD_V1.harnessSnapshotIdOrphan,
          json(HARNESS_SNAPSHOT_BODY_ORPHAN),
          '2026-01-15T10:00:00.000Z',
        ],
      ],
    ),
  );

  // OKF usage (2026-10-27): s02 is bound to OKF_SNAPSHOT_BODY; the s02 -> s03 tree read the
  // bundle. s02 (main agent) read index.md first, then the gitignored private.md; its sub-agent
  // s03 read scheduler.md twice (once as a section read). No other session has OKF rows.
  out.push(
    insert(
      'okf_snapshots',
      ['id', 'user_id', 'snapshot_id', 'body', 'created_at'],
      [
        [
          1,
          U.owner.id,
          WORLD_V1.okfSnapshotId,
          json(OKF_SNAPSHOT_BODY),
          '2026-01-11T09:00:00.000Z',
        ],
      ],
    ),
  );
  // External KB (2026-12-11 okf-external-kb-bundles): s02 (the root) is bound to one external
  // snapshot of `/work/team-kb`; its read of guide.md is access row 4 below.
  out.push(
    insert(
      'okf_external_snapshots',
      [
        'user_id',
        'id',
        'bundle_key',
        'taken_at',
        'file_count',
        'omitted',
        'body',
        'created_at',
      ],
      [
        [
          U.owner.id,
          WORLD_V1.okfExternal.snapshotId,
          WORLD_V1.okfExternal.key,
          WORLD_V1.okfExternal.takenAt,
          2,
          null,
          json(OKF_EXTERNAL_SNAPSHOT_BODY),
          '2026-01-11T09:45:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'session_okf_external_bundles',
      ['session_id', 'bundle_key', 'user_id', 'snapshot_id', 'bound_at'],
      [
        [
          S.s02.id,
          WORLD_V1.okfExternal.key,
          U.owner.id,
          WORLD_V1.okfExternal.snapshotId,
          '2026-01-11T09:45:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'session_okf_access',
      [
        'id',
        'session_id',
        'path_key',
        'op',
        'after_own_edit',
        'bytes',
        'calls',
        'seq',
        'ranged_calls',
        'ranged_bytes',
        'search_hits',
      ],
      [
        [1, S.s02.id, 'docs/kb/index.md', 'read', false, 400, 1, 1, 0, 0, 0],
        [2, S.s02.id, 'docs/kb/private.md', 'read', false, 800, 1, 2, 0, 0, 0],
        // One of s03's two scheduler.md reads was a section read (FR-4).
        [
          3,
          S.s03.id,
          'docs/kb/scheduler.md',
          'read',
          false,
          1500,
          2,
          1,
          1,
          500,
          0,
        ],
        // s02's read of the external KB's guide.md: the 51 result bytes of the Read in its
        // claude body, keyed `ext:<key>/<path in bundle>`.
        [
          4,
          S.s02.id,
          'ext:/work/team-kb/guide.md',
          'read',
          false,
          51,
          1,
          3,
          0,
          0,
          0,
        ],
      ],
    ),
  );
  // OKF value signals (2026-11-03): the code-side calls (`session_okf_event`) and the pointers of
  // each KB read (`session_okf_pointer`) of the same tree; `ord` / `read_ord` share the node's
  // tool-call counter. s02's index.md read named scheduler.md (new, never followed by s02
  // itself). s03's first scheduler.md read showed two new code pointers: it then read
  // server/src/scheduler.ts (followed, a ranged read) and grepped it twice; legacy-cron.ts it
  // never touched. Its second read showed the same pointers again (not new). s02 grepped
  // server/src/.
  out.push(
    insert(
      'session_okf_event',
      [
        'id',
        'session_id',
        'ord',
        'op',
        'path',
        'range_from',
        'range_to',
        'pattern',
      ],
      [
        [1, S.s02.id, 3, 'search', 'server/src/', null, null, 'harvest'],
        [2, S.s03.id, 3, 'read', 'server/src/scheduler.ts', 10, 40, null],
        [
          3,
          S.s03.id,
          4,
          'search',
          'server/src/scheduler.ts',
          null,
          null,
          'runJob',
        ],
        // Package 3 (agent trail links): a second in-area search after reading, so s03's
        // (s03, scheduler.md) pair reaches exploredMinSearches (2) — searched after.
        [
          4,
          S.s03.id,
          5,
          'search',
          'server/src/scheduler.ts',
          null,
          null,
          'cronTick',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'session_okf_pointer',
      [
        'id',
        'session_id',
        'article_path',
        'article_hash',
        'read_ord',
        'pointer',
        'is_new',
        'followed',
        'partial',
      ],
      [
        [
          1,
          S.s02.id,
          'docs/kb/index.md',
          '1'.repeat(64),
          1,
          'docs/kb/scheduler.md',
          true,
          false,
          false,
        ],
        [
          2,
          S.s03.id,
          'docs/kb/scheduler.md',
          '3'.repeat(64),
          1,
          'server/src/scheduler.ts',
          true,
          true,
          false,
        ],
        [
          3,
          S.s03.id,
          'docs/kb/scheduler.md',
          '3'.repeat(64),
          1,
          'server/src/legacy-cron.ts',
          true,
          false,
          false,
        ],
        [
          4,
          S.s03.id,
          'docs/kb/scheduler.md',
          '3'.repeat(64),
          2,
          'server/src/scheduler.ts',
          false,
          true,
          false,
        ],
        [
          5,
          S.s03.id,
          'docs/kb/scheduler.md',
          '3'.repeat(64),
          2,
          'server/src/legacy-cron.ts',
          false,
          false,
          false,
        ],
      ],
    ),
  );

  // Tools/MCP tab (T-26, F24). The owner's personal list of R1 monitors `ce` and `kubectl`
  // (plus a disabled `old`); T1's list of R1's URL (link 1) monitors `find`; T2 has none. R1's
  // repository row carries the hook's last wrapper status (wrapper data for `ce` only). Every
  // session keeps `tool_usage_version` NULL (rebuild pending) and the contract run parks the
  // rebuild drain, so these hand-written rows are what the read routes serve.
  out.push(
    insert(
      'repo_tool_monitor_config',
      ['repo_id', 'config', 'updated_at'],
      [
        [
          R.R1.id,
          json({
            paused: false,
            tools: [
              { name: 'ce', enabled: true, capture: 'full' },
              { name: 'kubectl', enabled: true, capture: 'meta' },
              { name: 'old', enabled: false, capture: 'full' },
            ],
          }),
          '2026-01-03T12:00:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'team_repo_tool_monitor_config',
      ['team_repository_id', 'config', 'updated_at'],
      [
        [
          1,
          json({
            paused: false,
            tools: [{ name: 'find', enabled: true, capture: 'full' }],
          }),
          '2026-01-03T12:30:00.000Z',
        ],
      ],
    ),
  );
  out.push({
    sql: `UPDATE repositories SET tool_wrap_status = $1 WHERE id = $2`,
    params: [
      JSON.stringify({
        hookVersion: '2.32.2',
        os: 'win32',
        preflight: {
          ok: true,
          reason: null,
          shells: { bash: true, powershell: true },
        },
        breaker: { global: false, tools: [] },
        reportedAt: '2026-01-10T10:31:00.000Z',
        tools: { ce: { lastWrapperAt: '2026-01-10T10:03:00.000Z' } },
      }),
      R.R1.id,
    ],
  });

  const TU = WORLD_V1.toolUsage;
  /** A DD-10 call record: an MCP call of the main agent unless `over` says otherwise. */
  const toolCall = (over: Record<string, unknown>) => ({
    callId: '',
    channel: 'mcp',
    tool: '',
    operation: '',
    ts: '',
    durationMs: null,
    status: 'ok',
    hints: [],
    source: 'transcript',
    shell: null,
    exitCode: null,
    inBytes: 0,
    outBytes: 0,
    agentSawBytes: null,
    toolUseId: null,
    agentId: null,
    agentKind: 'root',
    inputPreview: '',
    real: null,
    cwd: null,
    args: null,
    signals: [],
    ...over,
  });
  /** A DD-11 per-operation aggregate. */
  const opAgg = (over: Record<string, unknown>) => ({
    calls: 1,
    errors: 0,
    killed: 0,
    noResult: 0,
    empty: 0,
    retried: 0,
    openedFile: 0,
    durationMsSum: 0,
    durationCount: 0,
    inBytesSum: 0,
    outBytesSum: 0,
    lastTs: null,
    ...over,
  });
  out.push(
    insert(
      'session_tool_usage',
      [
        'id',
        'session_id',
        'channel',
        'tool',
        'call_count',
        'first_call_at',
        'last_call_at',
        'has_wrapper_data',
        'aggregates',
        'calls',
        'outputs',
      ],
      [
        [
          TU.tuS01Mcp.id,
          S.s01.id,
          'mcp',
          'postgres',
          2,
          '2026-01-10T10:01:00.000Z',
          '2026-01-10T10:02:00.000Z',
          false,
          json({
            operations: {
              query: opAgg({
                calls: 2,
                errors: 1,
                retried: 1,
                durationMsSum: 300,
                durationCount: 2,
                inBytesSum: 80,
                outBytesSum: 560,
                lastTs: '2026-01-10T10:02:00.000Z',
              }),
            },
          }),
          json([
            toolCall({
              callId: TU.tuS01Mcp.callA,
              tool: 'postgres',
              operation: 'query',
              ts: '2026-01-10T10:01:00.000Z',
              durationMs: 100,
              inBytes: 40,
              outBytes: 500,
              agentSawBytes: 500,
              toolUseId: 'toolu_w1_q1',
              inputPreview: '{"sql":"select count(*) from harvests"}',
            }),
            toolCall({
              callId: TU.tuS01Mcp.callB,
              tool: 'postgres',
              operation: 'query',
              ts: '2026-01-10T10:02:00.000Z',
              durationMs: 200,
              status: 'error',
              inBytes: 40,
              outBytes: 60,
              agentSawBytes: 60,
              toolUseId: 'toolu_w1_q2',
              inputPreview: '{"sql":"select * from spice"}',
              signals: ['retried'],
            }),
          ]),
          json({
            [TU.tuS01Mcp.callA]: {
              input: '{"sql":"select count(*) from harvests"}',
              agentSaw: '42',
              encoding: 'utf8',
            },
            [TU.tuS01Mcp.callB]: {
              input: '{"sql":"select * from spice"}',
              agentSaw: 'relation "spice" does not exist',
              encoding: 'utf8',
            },
          }),
        ],
        [
          TU.tuS01Cli.id,
          S.s01.id,
          'cli',
          'ce',
          1,
          '2026-01-10T10:03:00.000Z',
          '2026-01-10T10:03:00.000Z',
          true,
          json({
            operations: {
              build: opAgg({
                durationMsSum: 1500,
                durationCount: 1,
                outBytesSum: 2048,
                lastTs: '2026-01-10T10:03:00.000Z',
              }),
            },
          }),
          json([
            toolCall({
              callId: TU.tuS01Cli.callA,
              channel: 'cli',
              tool: 'ce',
              operation: 'build',
              ts: '2026-01-10T10:03:00.000Z',
              durationMs: 1500,
              hints: ['cut'],
              source: 'both',
              shell: 'bash',
              exitCode: 0,
              outBytes: 2048,
              agentSawBytes: 1024,
              toolUseId: 'toolu_w1_c1',
              inputPreview: 'ce build --all | head -20',
              real: '/usr/local/bin/ce',
              cwd: ROOT,
              args: ['build', '--all'],
            }),
          ]),
          json({
            [TU.tuS01Cli.callA]: {
              input: 'ce build --all | head -20',
              stdout: 'built 12 targets',
              stderr: '',
              agentSaw: 'built 12',
              encoding: 'utf8',
            },
          }),
        ],
        [
          TU.tuS03Mcp.id,
          S.s03.id,
          'mcp',
          'postgres',
          1,
          '2026-01-11T09:12:00.000Z',
          '2026-01-11T09:12:00.000Z',
          false,
          json({
            operations: {
              schema: opAgg({
                empty: 1,
                durationMsSum: 50,
                durationCount: 1,
                inBytesSum: 20,
                outBytesSum: 300,
                lastTs: '2026-01-11T09:12:00.000Z',
              }),
            },
          }),
          json([
            toolCall({
              callId: TU.tuS03Mcp.callA,
              tool: 'postgres',
              operation: 'schema',
              ts: '2026-01-11T09:12:00.000Z',
              durationMs: 50,
              inBytes: 20,
              outBytes: 300,
              agentSawBytes: 300,
              toolUseId: 'toolu_w1_q3',
              agentId: 'agent-w1-scheduler',
              agentKind: 'subagent',
              inputPreview: '{"table":"schedules"}',
              signals: ['empty'],
            }),
          ]),
          json({
            [TU.tuS03Mcp.callA]: {
              input: '{"table":"schedules"}',
              agentSaw: '',
              encoding: 'utf8',
            },
          }),
        ],
        [
          TU.tuS06Cli.id,
          S.s06.id,
          'cli',
          'ce',
          1,
          '2026-01-13T08:05:00.000Z',
          '2026-01-13T08:05:00.000Z',
          true,
          json({
            operations: {
              test: opAgg({
                errors: 1,
                durationMsSum: 3000,
                durationCount: 1,
                outBytesSum: 400,
                lastTs: '2026-01-13T08:05:00.000Z',
              }),
            },
          }),
          json([
            toolCall({
              callId: TU.tuS06Cli.callA,
              channel: 'cli',
              tool: 'ce',
              operation: 'test',
              ts: '2026-01-13T08:05:00.000Z',
              durationMs: 3000,
              status: 'error',
              source: 'both',
              shell: 'powershell',
              exitCode: 2,
              outBytes: 400,
              agentSawBytes: 400,
              toolUseId: 'toolu_w1_c2',
              inputPreview: 'ce test',
              real: 'C:/tools/ce.exe',
              cwd: ROOT,
              args: ['test'],
            }),
          ]),
          json({
            [TU.tuS06Cli.callA]: {
              input: 'ce test',
              stdout: '',
              stderr: '2 tests failed',
              agentSaw: '2 tests failed',
              encoding: 'utf8',
            },
          }),
        ],
        [
          TU.tuS08Mcp.id,
          S.s08.id,
          'mcp',
          'github',
          1,
          '2026-01-14T16:01:00.000Z',
          '2026-01-14T16:01:00.000Z',
          false,
          json({
            operations: {
              search_issues: opAgg({
                durationMsSum: 700,
                durationCount: 1,
                outBytesSum: 900,
                lastTs: '2026-01-14T16:01:00.000Z',
              }),
            },
          }),
          json([
            toolCall({
              callId: TU.tuS08Mcp.callA,
              tool: 'github',
              operation: 'search_issues',
              ts: '2026-01-14T16:01:00.000Z',
              durationMs: 700,
              outBytes: 900,
              agentSawBytes: 900,
              toolUseId: 'toolu_w1_g1',
              inputPreview: '{"q":"harvester"}',
            }),
          ]),
          json({
            [TU.tuS08Mcp.callA]: {
              input: '{"q":"harvester"}',
              agentSaw: '[]',
              encoding: 'utf8',
            },
          }),
        ],
      ],
    ),
  );

  out.push(
    insert(
      'harness_elements',
      [
        'id',
        'repo_id',
        'kind',
        'name',
        'mcp_server',
        'mcp_connected',
        'schema_size_tokens',
        'source',
        'first_seen',
        'last_seen',
        'created_at',
      ],
      [
        [
          1,
          R.R1.id,
          'skill',
          'deploy',
          null,
          null,
          null,
          'project',
          '2026-01-10T10:00:00.000Z',
          '2026-01-12T14:00:00.000Z',
          '2026-01-10T10:00:00.000Z',
        ],
        [
          2,
          R.R1.id,
          'mcp',
          'postgres',
          null,
          true,
          1200,
          null,
          '2026-01-10T10:00:00.000Z',
          '2026-01-12T14:00:00.000Z',
          '2026-01-10T10:00:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'session_harness_usage',
      [
        'session_id',
        'kind',
        'name',
        'mcp_server',
        'uses',
        'input_tokens',
        'output_tokens',
        'is_initial',
      ],
      [
        [S.s01.id, 'skill', 'deploy', null, 1, 0, 0, null],
        [S.s01.id, 'tool', 'Read', null, 2, 1000, 200, true],
      ],
    ),
  );

  const attributes = [
    {
      key: 'ticket',
      label: 'Ticket',
      type: 'string',
      prompt: 'Which ticket is this session about?',
    },
  ];
  // T1's single team config of R1's URL lives with its link (team_repositories id 1); the
  // owner's personal override stays in repo_config.
  out.push(
    insert(
      'team_repo_config',
      ['team_repository_id', 'config', 'updated_at'],
      [
        [
          1,
          json({
            fileCategories: [{ name: 'Source', patterns: ['^src/'] }],
            highCacheCreationThreshold: 50_000,
            turnEndCostAdvisor: { enabled: true, minSessionCostUsd: 1 },
            sessionAttribution: { enabled: true, attributes },
          }),
          '2026-01-02T12:00:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'repo_config',
      ['repo_id', 'user_id', 'config', 'updated_at'],
      [
        [
          R.R1.id,
          U.owner.id,
          json({ fileCategories: [{ name: 'Docs', patterns: ['^docs/'] }] }),
          '2026-01-02T12:30:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'user_favorite_sessions',
      ['user_id', 'session_id'],
      [[U.owner.id, S.s04.id]],
    ),
  );

  out.push(
    insert(
      'session_attribution',
      ['session_id', 'prompt_watermark', 'values', 'updated_at'],
      [
        [S.s01.id, 2, json({ ticket: 'ARR-1' }), '2026-01-10T10:31:00.000Z'],
        [S.s04.id, 1, json({ ticket: 'ARR-2' }), '2026-01-12T14:21:00.000Z'],
      ],
    ),
  );
  out.push(
    insert(
      'session_attribution_runs',
      [
        'id',
        'session_id',
        'prompt_watermark',
        'eval_session_id',
        'invoking_session_id',
        'started_at',
        'finished_at',
        'outcome',
        'failure_reason',
        'model',
        'cost_usd',
        'input_tokens',
        'output_tokens',
        'cache_read_tokens',
        'cache_write_tokens',
      ],
      [
        [
          1,
          S.s01.id,
          2,
          'w1-eval-attr-1',
          S.s01.sessionId,
          '2026-01-10T10:30:30.000Z',
          '2026-01-10T10:31:00.000Z',
          'applied',
          null,
          M.a,
          '0.010000',
          10_000,
          1_000,
          0,
          0,
        ],
        [
          2,
          S.s01.id,
          1,
          'w1-eval-attr-0',
          S.s01.sessionId,
          '2026-01-10T10:06:00.000Z',
          '2026-01-10T10:07:00.000Z',
          'failed',
          'timeout',
          M.a,
          '0.002000',
          2_000,
          0,
          0,
          0,
        ],
      ],
    ),
  );
  out.push(
    insert(
      'session_prompt_watermark',
      ['session_id', 'prompt_watermark', 'updated_at'],
      [
        [S.s01.id, 2, '2026-01-10T10:30:00.000Z'],
        [S.s04.id, 1, '2026-01-12T14:20:00.000Z'],
      ],
    ),
  );
  out.push(
    insert(
      'turn_end_advisor_runs',
      [
        'id',
        'session_id',
        'user_id',
        'eval_session_id',
        'started_at',
        'finished_at',
        'outcome',
        'summary_general',
        'cost_factors',
        'harness_advice',
        'failure_reason',
        'model',
        'cost_usd',
        'input_tokens',
        'output_tokens',
        'cache_read_tokens',
        'cache_write_tokens',
        'created_at',
      ],
      [
        [
          1,
          S.s01.sessionId,
          U.owner.id,
          'w1-eval-adv-1',
          '2026-01-10T10:30:10.000Z',
          '2026-01-10T10:30:40.000Z',
          'submitted',
          'Most of the cost came from one large cache write.',
          json(['cache writes']),
          json(['trim CLAUDE.md']),
          null,
          M.a,
          '0.020000',
          20_000,
          2_000,
          0,
          0,
          '2026-01-10T10:30:40.000Z',
        ],
      ],
    ),
  );

  out.push(
    insert(
      'model_pricing',
      [
        'model_id',
        'price_in',
        'price_out',
        'price_cache_r',
        'price_cache_w',
        'price_cache_w_5m',
        'price_cache_w_1h',
        'price_web_search',
        'currency',
        'effective_from',
        'chars_per_token',
        'context_length',
        'source',
      ],
      [
        // world-model-a: an older version, the current one and a future one (must never apply).
        [
          M.a,
          '10',
          '20',
          '5',
          '12.5',
          '12.5',
          '20',
          '0',
          'USD',
          '2025-01-01',
          '4.000',
          200_000,
          'manual',
        ],
        [
          M.a,
          '1',
          '2',
          '0.5',
          '1.25',
          '1.25',
          '2',
          '0.01',
          'USD',
          '2026-01-01',
          '4.000',
          200_000,
          'manual',
        ],
        [
          M.a,
          '100',
          '200',
          '50',
          '125',
          '125',
          '200',
          '0',
          'USD',
          '2099-01-01',
          '4.000',
          200_000,
          'manual',
        ],
        // world-model-b: no chars_per_token / context_length. world-model-unpriced has no row at all.
        [
          M.b,
          '2',
          '4',
          '1',
          '2.5',
          '2.5',
          '4',
          '0',
          'USD',
          '2026-01-01',
          null,
          null,
          'manual',
        ],
        // world-model-fetched: a fetched (anthropic) price — the only kind an admin may override.
        [
          M.fetched,
          '3',
          '15',
          '0.3',
          '3.75',
          '3.75',
          '6',
          '0',
          'USD',
          '2026-01-01',
          null,
          null,
          'anthropic',
        ],
        // world-model-overridden: an admin override on top of a fetched base (meta row below).
        [
          M.overridden,
          '9',
          '9',
          '0.9',
          '11.25',
          '11.25',
          '18',
          '0',
          'USD',
          '2026-01-01',
          null,
          null,
          'override',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'model_pricing_meta',
      [
        'model_id',
        'override_base_source',
        'override_base_price_in',
        'override_base_price_out',
        'override_base_price_cache_r',
        'override_base_price_cache_w_5m',
        'override_base_price_cache_w_1h',
        'override_base_price_web_search',
        'updated_at',
      ],
      [
        [
          M.overridden,
          'anthropic',
          '3',
          '15',
          '0.3',
          '3.75',
          '6',
          '0',
          '2026-01-05T00:00:00.000Z',
        ],
      ],
    ),
  );

  // Upload queue: only `failed` rows — the 50 ms worker never picks them up, and the
  // partial-upload sweep has nothing to expire (05 §F09, open question 6).
  out.push(
    insert(
      'upload_queue',
      [
        'id',
        'file_name',
        'size_bytes',
        'received_at',
        'session_id',
        'log_type',
        'user_id',
        'status',
        'error_message',
        'updated_at',
      ],
      [
        [
          1,
          'w1-q-failed-1.ndjson',
          1234,
          '2026-01-12T10:00:00.000Z',
          'w1-q-failed-1',
          'claude',
          U.owner.id,
          'failed',
          'invalid NDJSON at line 3',
          '2026-01-12T10:00:01.000Z',
        ],
        [
          2,
          'w1-q-failed-2.ndjson',
          567,
          '2026-01-12T11:00:00.000Z',
          'w1-q-failed-2',
          'artisyn',
          U.member.id,
          'failed',
          'invalid NDJSON at line 1',
          '2026-01-12T11:00:01.000Z',
        ],
      ],
    ),
  );
  // The stats endpoint only looks at the last 15 minutes, so these two are relative to now().
  out.push({
    sql: `INSERT INTO upload_queue_measurements
            (id, session_id, log_type, started_at, finished_at, duration_ms, queue_latency_ms, size_bytes, outcome)
          VALUES (1, 'w1-q-done-1', 'claude', now() - interval '6 minutes', now() - interval '5 minutes 55 seconds', 5000, 6000, 2048, 'success'),
                 (2, 'w1-q-done-2', 'artisyn', now() - interval '4 minutes', now() - interval '3 minutes 58 seconds', 2000, 3000, 1024, 'failure')`,
    params: [],
  });

  const J = WORLD_V1.jobs;
  out.push(
    insert(
      'export_import_jobs',
      [
        'id',
        'kind',
        'status',
        'processed',
        'total',
        'error_message',
        'repo_id',
        'user_id',
        'result_file_path',
        'created_at',
        'updated_at',
      ],
      [
        [
          J.exportDone.id,
          'export',
          'done',
          3,
          3,
          null,
          R.R1.id,
          U.owner.id,
          null,
          '2026-01-12T15:00:00.000Z',
          '2026-01-12T15:01:00.000Z',
        ],
        [
          J.exportRunning.id,
          'export',
          'running',
          1,
          3,
          null,
          R.R1.id,
          U.owner.id,
          null,
          '2026-01-12T16:00:00.000Z',
          '2026-01-12T16:00:30.000Z',
        ],
        [
          J.importDone.id,
          'import',
          'done',
          2,
          2,
          null,
          R.R1.id,
          U.owner.id,
          null,
          '2026-01-12T17:00:00.000Z',
          '2026-01-12T17:02:00.000Z',
        ],
        [
          J.stagedError.id,
          'staged_upload',
          'error',
          0,
          0,
          J.stagedError.errorMessage,
          R.R1.id,
          U.owner.id,
          '/nonexistent/w1-staged-error.zip',
          '2026-01-12T18:00:00.000Z',
          '2026-01-12T18:00:05.000Z',
        ],
      ],
    ),
  );

  out.push(
    insert(
      'ai_tool_version',
      ['tool_name', 'version_map', 'fetched_at', 'last_attempt_at'],
      [
        [
          'claude-code',
          json({ stable: '2.1.90', latest: '2.1.99' }),
          '2026-01-10T12:00:00.000Z',
          '2026-01-10T12:00:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'ai_tool_version_history',
      ['id', 'tool_name', 'version_map', 'effective_from'],
      [
        [
          1,
          'claude-code',
          json({ stable: '2.1.80', latest: '2.1.90' }),
          '2026-01-01T12:00:00.000Z',
        ],
        [
          2,
          'claude-code',
          json({ stable: '2.1.90', latest: '2.1.99' }),
          '2026-01-10T12:00:00.000Z',
        ],
      ],
    ),
  );

  out.push(...otelStatements());
  out.push(...budgetStatements());
  out.push(...secretAuditStatements());

  return out;
}

/**
 * The secret audit (2026-12-06 transcript-secret-audit, F27); see `WORLD_V1_SECRETS`.
 *
 * - Scan state: the transcripts (`claude` / `claude-subagent`) of s01, s02, s03 and the member's
 *   s06 are scanned (`pending = false`, s01 saw a git status); s04 has no state row, so R1's
 *   owner view counts 3 sessions, 1 of them pending. No row is pending, so no drain nudge ever
 *   finds work in the world.
 * - Findings: the owner's `fpA` travels prompt (s01) → into:shell (s01) → into:mcp (s02); `fpB`
 *   is tool output in s02's sub-agent s03; s01 also holds a key file `certs/pat.key` and a
 *   secret-file read of `.env`. The member holds `fpA` (s06, they share T1 and T2 with the
 *   owner, both linking R1's URL: one person / one session in `others`) and `fpC`; the author
 *   holds `fpA` too (s07) but shares no team with the owner, so it is never counted.
 * - OK marks: the owner marked `fpA` for its `prompt` source only (its `into:mcp` occurrence
 *   stays open: a new source), one `into:shell` finding, `fpB` and the `.env` path in R1; the
 *   member marked `fpC`.
 * - Team patterns: T1 has two (one disabled by the time limit) but NO version row (version 0):
 *   a team with version 0 never invalidates a scan, so the team membership / repository rows
 *   of F10-F13 write no scan state. A pattern write bumps it to 1.
 * - Secret-file setting: the owner's custom list for Rdesert; R1 has none, so it defaults to the
 *   `denyReadRules` of the snapshot s04 is bound to (HARNESS_SNAPSHOT_BODY).
 */
function secretAuditStatements(): WorldStatement[] {
  const X = WORLD_V1_SECRETS;
  const S = WORLD_V1.sessions;
  const L = WORLD_V1_LOG_IDS;
  const out: WorldStatement[] = [];
  out.push({
    sql: `INSERT INTO secret_scan_state
            (log_id, session_id, pending, config_key, scanned_body_rev, rule_set_version,
             fp_key_id, lines_scanned, has_git_status, scanned_at)
          SELECT l.id, l.session_id, false, $3, l.id, 4, $4,
                 jsonb_array_length(l.body), l.session_id = $2, '2026-01-20T09:00:00.000Z'
            FROM logs l
           WHERE l.session_id = ANY($1::int[]) AND l.log_type IN ('claude', 'claude-subagent')`,
    params: [
      [S.s01.id, S.s02.id, S.s03.id, S.s06.id],
      S.s01.id,
      'f'.repeat(64),
      '0'.repeat(16),
    ],
  });
  const f = (
    id: number,
    logKey: keyof typeof WORLD_V1.sessions,
    sessionKey: keyof typeof WORLD_V1.sessions,
    userId: number,
    v: {
      rule: string;
      category: string;
      severity: string;
      source: string;
      line: number;
      at: string;
      mask: string;
      fp: string | null;
      tool?: string;
      mcp?: string;
      toolUseId?: string;
      location?: string;
      filePath?: string;
      context?: Record<string, unknown>;
    },
  ): unknown[] => [
    id,
    L[logKey].claude,
    S[sessionKey].id,
    userId,
    X.findingKeys[id - 1],
    v.rule,
    v.category,
    v.severity,
    v.source,
    v.tool ?? null,
    v.mcp ?? null,
    v.toolUseId ?? null,
    null,
    v.line,
    v.at,
    v.location ?? null,
    v.filePath ?? null,
    v.mask,
    v.fp,
    v.context === undefined ? null : json(v.context),
    '2026-01-20T09:00:00.000Z',
  ];
  const GH = 'ghp_…5A (len 40)';
  out.push(
    insert(
      'secret_findings',
      [
        'id',
        'log_id',
        'session_id',
        'user_id',
        'occurrence_key',
        'rule_id',
        'category',
        'severity',
        'source',
        'tool_name',
        'mcp_server',
        'tool_use_id',
        'message_id',
        'line',
        'occurred_at',
        'location',
        'file_path',
        'mask',
        'fingerprint',
        'context',
        'created_at',
      ],
      [
        f(1, 's01', 's01', U.owner.id, {
          rule: 'github-pat',
          category: 'preset',
          severity: 'critical',
          source: 'prompt',
          line: 0,
          at: '2026-01-10T10:00:00.000Z',
          mask: GH,
          fp: X.fpA,
        }),
        f(2, 's01', 's01', U.owner.id, {
          rule: 'github-pat',
          category: 'preset',
          severity: 'high',
          source: 'into:shell',
          line: 1,
          at: '2026-01-10T10:05:00.000Z',
          mask: GH,
          fp: X.fpA,
          tool: 'Bash',
          toolUseId: 'toolu_w1_bash',
          location: 'gh auth login --with-token [SECRET]',
          context: {
            key: 'with-token',
            container: 'cli-flag',
            shape: { len: 40, charset: 'base64url' },
          },
        }),
        f(3, 's02', 's02', U.owner.id, {
          rule: 'github-pat',
          category: 'preset',
          severity: 'high',
          source: 'into:mcp',
          line: 1,
          at: '2026-01-11T09:05:00.000Z',
          mask: GH,
          fp: X.fpA,
          tool: 'mcp__github__create_pr',
          mcp: 'github',
          toolUseId: 'toolu_w1_mcp',
        }),
        f(4, 's03', 's03', U.owner.id, {
          rule: 'slack-token',
          category: 'keyword',
          severity: 'medium',
          source: 'out-of:shell',
          line: 0,
          at: '2026-01-11T09:12:00.000Z',
          mask: 'xoxb…9Q (len 56)',
          fp: X.fpB,
          tool: 'Bash',
        }),
        f(5, 's01', 's01', U.owner.id, {
          rule: 'key-file',
          category: 'key-file',
          severity: 'high',
          source: 'attachment',
          line: 0,
          at: '2026-01-10T10:00:00.000Z',
          mask: 'pat.*',
          fp: null,
          location: 'A',
          filePath: 'certs/pat.key',
        }),
        f(6, 's01', 's01', U.owner.id, {
          rule: 'secret-file-read',
          category: 'secret-file-read',
          severity: 'info',
          source: 'file-read',
          line: 1,
          at: '2026-01-10T10:05:00.000Z',
          mask: '.env',
          fp: null,
          tool: 'Read',
          filePath: '.env',
        }),
        f(7, 's06', 's06', U.member.id, {
          rule: 'github-pat',
          category: 'preset',
          severity: 'critical',
          source: 'prompt',
          line: 0,
          at: '2026-01-13T08:00:00.000Z',
          mask: GH,
          fp: X.fpA,
        }),
        f(8, 's06', 's06', U.member.id, {
          rule: 'aws-access-key-id',
          category: 'precise',
          severity: 'critical',
          source: 'prompt',
          line: 0,
          at: '2026-01-13T08:00:00.000Z',
          mask: 'AKIA…7Q (len 20)',
          fp: X.fpC,
        }),
        f(9, 's07', 's07', U.author.id, {
          rule: 'github-pat',
          category: 'preset',
          severity: 'critical',
          source: 'prompt',
          line: 0,
          at: '2026-01-13T11:00:00.000Z',
          mask: GH,
          fp: X.fpA,
        }),
      ],
    ),
  );
  out.push(
    insert(
      'secret_ok_marks',
      [
        'id',
        'user_id',
        'scope',
        'occurrence_key',
        'fingerprint',
        'repo_url',
        'file_path',
        'sources',
        'created_at',
      ],
      [
        [
          1,
          U.owner.id,
          'secret',
          null,
          X.fpA,
          null,
          null,
          ['prompt'],
          '2026-01-20T10:00:00.000Z',
        ],
        [
          2,
          U.owner.id,
          'finding',
          X.findingKeys[1],
          null,
          null,
          null,
          null,
          '2026-01-20T10:01:00.000Z',
        ],
        [
          3,
          U.owner.id,
          'secret',
          null,
          X.fpB,
          null,
          null,
          ['out-of:shell'],
          '2026-01-20T10:02:00.000Z',
        ],
        [
          4,
          U.owner.id,
          'file',
          null,
          null,
          R.R1.url,
          '.env',
          null,
          '2026-01-20T10:03:00.000Z',
        ],
        [
          5,
          U.member.id,
          'secret',
          null,
          X.fpC,
          null,
          null,
          ['prompt'],
          '2026-01-20T10:04:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'team_secret_patterns',
      [
        'id',
        'team_id',
        'name',
        'regex',
        'severity',
        'examples_match',
        'examples_no_match',
        'disabled_reason',
        'created_by',
        'updated_at',
      ],
      [
        [
          X.patternActive.id,
          WORLD_V1.teams.T1.id,
          X.patternActive.name,
          'FRM-[0-9]{6}',
          'high',
          ['id FRM-482913 here'],
          ['FRM-12'],
          null,
          U.owner.id,
          '2026-01-20T11:00:00.000Z',
        ],
        [
          X.patternDisabled.id,
          WORLD_V1.teams.T1.id,
          X.patternDisabled.name,
          'SCH-[a-z]{8}',
          'medium',
          ['SCH-qwrtzpld'],
          [],
          'time-limit',
          U.owner.id,
          '2026-01-20T11:05:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'repo_secret_files',
      ['user_id', 'repo_url', 'patterns', 'updated_by', 'updated_at'],
      [
        [
          U.owner.id,
          R.Rdesert.url,
          ['Read(./config/*.properties)'],
          U.owner.id,
          '2026-01-20T12:00:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'repo_secret_patterns',
      [
        'id',
        'user_id',
        'repo_url',
        'name',
        'regex',
        'severity',
        'examples_match',
        'examples_no_match',
        'disabled_reason',
        'updated_at',
      ],
      [
        [
          X.repoPattern.id,
          U.owner.id,
          R.Rdesert.url,
          X.repoPattern.name,
          'SPX-[0-9]{8}',
          'medium',
          ['permit SPX-20260120'],
          [],
          null,
          '2026-01-20T12:10:00.000Z',
        ],
      ],
    ),
  );
  // Repository visibility: R1's background check failed (timeout) → unknown; the owner marked
  // Rdesert public by hand.
  out.push(
    insert(
      'repo_visibility_probes',
      ['repo_url', 'visibility', 'reason', 'checked_at'],
      [[R.R1.url, 'unknown', 'timeout', '2026-01-20T09:00:00.000Z']],
    ),
  );
  out.push(
    insert(
      'repo_visibility_settings',
      ['user_id', 'repo_url', 'is_public', 'updated_at'],
      [[U.owner.id, R.Rdesert.url, true, '2026-01-20T12:00:00.000Z']],
    ),
  );
  return out;
}

/**
 * Budgets, their `created` events and the one threshold notice (2026-11-05
 * budgets-threshold-alerts, F26); see `WORLD_V1.budgets` / `WORLD_V1.budgetNotices`.
 */
function budgetStatements(): WorldStatement[] {
  const B = WORLD_V1.budgets;
  const T = WORLD_V1.teams;
  const out: WorldStatement[] = [];
  const created = '2026-01-05T10:00:00.000Z';
  const snapshot = (
    period: string,
    amountMicros: number,
    thresholds: number[],
    timeZone: string,
  ) => ({ after: { period, amountMicros, thresholds, timeZone } });
  out.push(
    insert(
      'budgets',
      [
        'id',
        'scope_kind',
        'user_id',
        'team_id',
        'repo_url',
        'period',
        'amount_micros',
        'thresholds',
        'time_zone',
        'created_by',
        'created_at',
        'updated_at',
      ],
      [
        [
          B.budgetOwnerR1.id,
          'repo',
          U.owner.id,
          null,
          R.R1.url,
          'month',
          5_000_000,
          [75, 90, 100],
          'UTC',
          U.owner.id,
          created,
          created,
        ],
        [
          B.budgetT2R1.id,
          'team-repo',
          null,
          T.T2.id,
          R.R1.url,
          'month',
          50_000_000,
          [50, 80, 100],
          'Europe/Berlin',
          U.manager.id,
          '2026-01-05T11:00:00.000Z',
          '2026-01-05T11:00:00.000Z',
        ],
        [
          B.budgetT2.id,
          'team',
          null,
          T.T2.id,
          null,
          'week',
          20_000_000,
          [75, 90, 100],
          'Europe/Berlin',
          U.owner.id,
          '2026-01-05T12:00:00.000Z',
          '2026-01-05T12:00:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'm2m_log',
      [
        'id',
        'kind',
        'created_at',
        'last_at',
        'ip',
        'token_id',
        'action',
        'target',
        'status',
        'actor_user_id',
        'actor_email',
        'reason',
        'window_start',
        'count',
      ],
      [
        [
          WORLD_V1.m2mLog.call.id,
          'call',
          '2026-01-07T10:00:00.000Z',
          '2026-01-07T10:00:00.000Z',
          '203.0.113.10',
          '7f3a91c2',
          'member.add',
          'member@arrakis.test → T1',
          201,
          null,
          null,
          null,
          null,
          1,
        ],
        [
          WORLD_V1.m2mLog.refused.id,
          'refused',
          '2026-01-07T10:02:17.000Z',
          '2026-01-07T10:08:40.000Z',
          '198.51.100.7',
          null,
          null,
          null,
          null,
          null,
          null,
          'wrong_token',
          '2026-01-07T10:00:00.000Z',
          14,
        ],
        [
          WORLD_V1.m2mLog.switchOn.id,
          'switch',
          '2026-01-07T11:00:00.000Z',
          '2026-01-07T11:00:00.000Z',
          '192.0.2.25',
          null,
          null,
          'on',
          null,
          U.admin.id,
          U.admin.email,
          null,
          null,
          1,
        ],
      ],
    ),
  );
  out.push(
    insert(
      'budget_events',
      [
        'id',
        'budget_id',
        'scope_kind',
        'user_id',
        'team_id',
        'repo_url',
        'budget_label',
        'actor_user_id',
        'actor_email',
        'event_type',
        'details',
        'created_at',
      ],
      [
        [
          1,
          B.budgetOwnerR1.id,
          'repo',
          U.owner.id,
          null,
          R.R1.url,
          'Monthly $5.00',
          U.owner.id,
          U.owner.email,
          'created',
          json(snapshot('month', 5_000_000, [75, 90, 100], 'UTC')),
          created,
        ],
        [
          2,
          B.budgetT2R1.id,
          'team-repo',
          null,
          T.T2.id,
          R.R1.url,
          'Monthly $50.00',
          U.manager.id,
          U.manager.email,
          'created',
          json(snapshot('month', 50_000_000, [50, 80, 100], 'Europe/Berlin')),
          '2026-01-05T11:00:00.000Z',
        ],
        [
          3,
          B.budgetT2.id,
          'team',
          null,
          T.T2.id,
          null,
          'Weekly $20.00',
          U.owner.id,
          U.owner.email,
          'created',
          json(snapshot('week', 20_000_000, [75, 90, 100], 'Europe/Berlin')),
          '2026-01-05T12:00:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'budget_notices',
      [
        'id',
        'budget_id',
        'scope_kind',
        'user_id',
        'team_id',
        'repo_url',
        'budget_label',
        'period',
        'amount_micros',
        'time_zone',
        'period_start',
        'period_end',
        'threshold',
        'spend_micros',
        'superseded_by',
        'created_at',
      ],
      [
        [
          WORLD_V1.budgetNotices.noticeOwner75.id,
          B.budgetOwnerR1.id,
          'repo',
          U.owner.id,
          null,
          R.R1.url,
          'Monthly $5.00',
          'month',
          5_000_000,
          'UTC',
          '2026-01-01T00:00:00.000Z',
          '2026-02-01T00:00:00.000Z',
          75,
          3_925_000,
          null,
          '2026-01-12T14:25:00.000Z',
        ],
      ],
    ),
  );
  out.push(
    insert(
      'budget_notice_recipients',
      ['notice_id', 'user_id', 'read_at'],
      [[WORLD_V1.budgetNotices.noticeOwner75.id, U.owner.id, null]],
    ),
  );
  return out;
}

/**
 * Projected OTEL facts (2026-10-30 otel-tabs-traces, F25). Written as the projection would have
 * left them, at rest: no call is provisional and the reclassification queue is empty, so the
 * (parked) drain would have nothing to do anyway.
 *
 * - s01 (owner, R1): seq 3. Call `req_s01_1` (main, 0.70 USD, realtime + chunk, seq 2,
 *   `confirm`) and a `prompt_suggestion` call without a request id (hidden, 0.02 USD, chunk only,
 *   seq 3, `new`); trace `w1trace01` = interaction `w1span01` > llm_request `w1span02`, plus the
 *   standalone llm_request trace `w1trace02` (seq 3). Realtime receiver `w1-recv-01` at batch 4.
 * - s04 (owner, R1 + Rdesert): one main call 0.50 USD, chunk only, hook 2.28.0 (no spans).
 * - s06 (member, R1member): one main call 0.30 USD, chunk only, no hook version.
 * - s11 (owner, Rdesert only, no git branch): one hidden `compact` call 0.10 USD.
 * - s12 / s14 (owner, Rtwins; FR-6 of 2026-11-03 otel-cost-attribution): one main call
 *   0.12 USD each, plus sub-agent calls of 0.25 USD in total under `agent_id` `w1oldsub` (s12,
 *   two calls) / `w1newsub` (s14, one call).
 *
 * Cost-attribution attributes (2026-11-03 otel-cost-attribution, DD-3, DD-7): s01's hidden call
 * ran inside skill `adlc-lh:tracker` at effort `low`; s04's call used skill `deploy`, MCP server
 * `github`, effort `medium` and speed `fast`. Every other call reports none (`''` = "not
 * reported" in the buckets). s01's main call `req_s01_1` stays attribute-free on purpose: the
 * realtime replay row (F25) re-sends it without attributes and must change nothing. s01's state
 * row carries the reported account (`WORLD_V1_S01_PLAN`); every other state row has none.
 *
 * Every bucket equals the sum of its calls (one call per bucket key here, s12's two sub-agent
 * calls share one).
 */
function otelStatements(): WorldStatement[] {
  const S = WORLD_V1.sessions;
  const out: WorldStatement[] = [];
  out.push(
    insert(
      'otel_session_state',
      [
        'session_id',
        'user_id',
        'seq',
        'transcript_seq',
        'otel_hook_version',
        'has_spans',
        'has_provisional',
        'rt_last_at',
        'chunk_last_at',
        'rt_gap_at',
        'rt_receiver_id',
        'rt_batch_seq',
        'created_at',
        'plan',
        'seat_type',
        'provider',
        'custom_base_url',
        'account_event_at',
      ],
      [
        [
          S.s01.id,
          U.owner.id,
          3,
          3,
          '2.29.0',
          true,
          false,
          '2026-01-10T10:06:05.000Z',
          '2026-01-10T10:10:00.000Z',
          null,
          'w1-recv-01',
          4,
          '2026-01-10T10:00:05.000Z',
          // 2026-11-03 otel-cost-attribution (DD-5, DD-6): the account s01's OTEL reported,
          // the base URL already sanitised (no userinfo, query or fragment; port kept).
          WORLD_V1_S01_PLAN.plan,
          WORLD_V1_S01_PLAN.seatType,
          WORLD_V1_S01_PLAN.provider,
          WORLD_V1_S01_PLAN.customBaseUrl,
          '2026-01-10T10:05:00.000Z',
        ],
        [
          S.s04.id,
          U.owner.id,
          1,
          1,
          '2.28.0',
          false,
          false,
          null,
          '2026-01-12T14:25:00.000Z',
          null,
          null,
          null,
          '2026-01-12T14:25:00.000Z',
          // s04's hook (2.28.0) predates the account attributes: nothing reported.
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s06.id,
          U.member.id,
          1,
          1,
          null,
          false,
          false,
          null,
          '2026-01-13T08:20:00.000Z',
          null,
          null,
          null,
          '2026-01-13T08:20:00.000Z',
          null,
          null,
          null,
          null,
          null,
        ],
        [
          S.s11.id,
          U.owner.id,
          1,
          1,
          '2.29.0',
          false,
          false,
          null,
          '2026-01-15T09:05:00.000Z',
          null,
          null,
          null,
          '2026-01-15T09:05:00.000Z',
          null,
          null,
          null,
          null,
          null,
        ],
        ...[S.s12, S.s14].map((root, i) => [
          root.id,
          U.owner.id,
          1,
          1,
          '2.29.0',
          false,
          false,
          null,
          `2026-01-1${6 + i}T10:35:00.000Z`,
          null,
          null,
          null,
          `2026-01-1${6 + i}T10:35:00.000Z`,
          null,
          null,
          null,
          null,
          null,
        ]),
      ],
    ),
  );

  const callColumns = [
    'session_id',
    'call_key',
    'request_id',
    'query_source',
    'model',
    'claude_code_version',
    'prompt_id',
    'agent_id',
    'event_time',
    'input_tokens',
    'output_tokens',
    'cache_read_tokens',
    'cache_write_tokens',
    'cost_usd_micros',
    'structure',
    'provisional',
    'source_mask',
    'first_seq',
    'seq',
    'change_kind',
  ];
  const callRows: unknown[][] = [
    [
      S.s01.id,
      'req_s01_1',
      'req_s01_1',
      'repl_main_thread',
      M.a,
      '2.1.99',
      's01-p1',
      null,
      '2026-01-10T10:05:00.000Z',
      400_000,
      100_000,
      0,
      100_000,
      700_000,
      'main',
      false,
      3,
      1,
      2,
      'confirm',
    ],
    [
      S.s01.id,
      'rec:w1-s01-suggestion',
      null,
      'prompt_suggestion',
      M.b,
      '2.1.99',
      's01-p1',
      null,
      '2026-01-10T10:06:00.000Z',
      1_000,
      50,
      9_000,
      0,
      20_000,
      'hidden',
      false,
      2,
      3,
      3,
      'new',
    ],
    [
      S.s04.id,
      'req_s04_1',
      'req_s04_1',
      'repl_main_thread',
      M.a,
      '2.1.98',
      's04-p1',
      null,
      '2026-01-12T14:20:00.000Z',
      100_000,
      50_000,
      400_000,
      0,
      500_000,
      'main',
      false,
      2,
      1,
      1,
      'new',
    ],
    [
      S.s06.id,
      'req_s06_1',
      'req_s06_1',
      'sdk',
      M.unpriced,
      '2.1.99',
      's06-p1',
      null,
      '2026-01-13T08:15:00.000Z',
      300_000,
      30_000,
      0,
      0,
      300_000,
      'main',
      false,
      2,
      1,
      1,
      'new',
    ],
    [
      S.s11.id,
      'rec:w1-s11-compact',
      null,
      'compact',
      M.b,
      '2.1.99',
      null,
      null,
      '2026-01-15T09:00:00.000Z',
      50_000,
      1_000,
      0,
      0,
      100_000,
      'hidden',
      false,
      2,
      1,
      1,
      'new',
    ],
    // FR-6 (Rtwins): each root's own main call, then its sub-agent's calls (structure
    // subagent, `agent_id` = the sub-agent's session id without `agent-`).
    ...[
      { root: S.s12, key: 's12', day: 16, cc: '2.1.300' },
      { root: S.s14, key: 's14', day: 17, cc: '2.1.310' },
    ].map(({ root, key, day, cc }) => [
      root.id,
      `req_${key}_1`,
      `req_${key}_1`,
      'repl_main_thread',
      M.a,
      cc,
      `${key}-p1`,
      null,
      `2026-01-${day}T10:30:00.000Z`,
      100_000,
      10_000,
      0,
      0,
      120_000,
      'main',
      false,
      2,
      1,
      1,
      'new',
    ]),
    ...(
      [
        [
          S.s12,
          'req_s12_sa1',
          'w1oldsub',
          '2026-01-16T10:10:00.000Z',
          60_000,
          8_000,
          150_000,
          '2.1.300',
        ],
        [
          S.s12,
          'req_s12_sa2',
          'w1oldsub',
          '2026-01-16T10:12:00.000Z',
          40_000,
          6_000,
          100_000,
          '2.1.300',
        ],
        [
          S.s14,
          'req_s14_sa1',
          'w1newsub',
          '2026-01-17T10:10:00.000Z',
          100_000,
          14_000,
          250_000,
          '2.1.310',
        ],
      ] as const
    ).map(([root, key, agentId, at, input, output, cost, cc]) => [
      root.id,
      key,
      key,
      'agent:custom',
      M.a,
      cc,
      null,
      agentId,
      at,
      input,
      output,
      0,
      0,
      cost,
      'subagent',
      false,
      2,
      1,
      1,
      'new',
    ]),
  ];
  // Cost-attribution columns (2026-11-03 otel-cost-attribution, DD-3), by call key; a call
  // not listed reports none of them.
  const attrColumns = [
    'cache_write_5m_tokens',
    'cache_write_1h_tokens',
    'effort',
    'speed',
    'skill_name',
    'plugin_name',
    'agent_name',
    'mcp_server_name',
    'mcp_tool_name',
  ] as const;
  const attrsByCallKey: Record<
    string,
    Partial<Record<(typeof attrColumns)[number], string | number>>
  > = {
    'rec:w1-s01-suggestion': {
      effort: 'low',
      skill_name: 'adlc-lh:tracker',
      plugin_name: 'adlc-lh',
    },
    req_s04_1: {
      effort: 'medium',
      speed: 'fast',
      skill_name: 'deploy',
      mcp_server_name: 'github',
      mcp_tool_name: 'create_pull_request',
    },
  };
  out.push(
    insert(
      'otel_calls',
      [...callColumns, ...attrColumns],
      callRows.map((row) => [
        ...row,
        ...attrColumns.map((c) => attrsByCallKey[String(row[1])]?.[c] ?? null),
      ]),
    ),
  );

  out.push(
    insert(
      'otel_spans',
      [
        'session_id',
        'trace_id',
        'span_id',
        'parent_span_id',
        'name',
        'start_time',
        'end_time',
        'request_id',
        'agent_id',
        'query_source',
        'context',
        'attributes',
        'cost_usd_micros',
        'rollup_cost_usd_micros',
        'source_mask',
        'first_seq',
        'seq',
        'change_kind',
      ],
      [
        [
          S.s01.id,
          'w1trace01',
          'w1span01',
          null,
          'claude_code.interaction',
          '2026-01-10T10:00:00.000Z',
          '2026-01-10T10:05:00.000Z',
          null,
          null,
          null,
          null,
          json({ user_prompt_length: 26 }),
          null,
          700_000,
          3,
          1,
          2,
          'confirm',
        ],
        [
          S.s01.id,
          'w1trace01',
          'w1span02',
          'w1span01',
          'claude_code.llm_request',
          '2026-01-10T10:00:30.000Z',
          '2026-01-10T10:05:00.000Z',
          'req_s01_1',
          null,
          'repl_main_thread',
          'interaction',
          json({ model: M.a, request_id: 'req_s01_1' }),
          700_000,
          700_000,
          3,
          1,
          2,
          'confirm',
        ],
        [
          S.s01.id,
          'w1trace02',
          'w1span03',
          null,
          'claude_code.llm_request',
          '2026-01-10T10:05:30.000Z',
          '2026-01-10T10:06:00.000Z',
          null,
          null,
          'prompt_suggestion',
          'standalone',
          json({ model: M.b }),
          null,
          null,
          2,
          3,
          3,
          'new',
        ],
      ],
    ),
  );

  out.push(
    insert(
      'otel_cost_buckets',
      [
        'session_id',
        'user_id',
        'bucket_start',
        'structure',
        'query_source',
        'model',
        'cc_version',
        'calls',
        'cost_usd_micros',
        'input_tokens',
        'output_tokens',
        'cache_read_tokens',
        'cache_write_tokens',
        'seq',
        'change_kind',
        // Cost-attribution grain (2026-11-03 otel-cost-attribution, DD-7); '' = not reported.
        'skill',
        'mcp_server',
        'effort',
        'speed',
      ],
      [
        [
          S.s01.id,
          U.owner.id,
          '2026-01-10T10:05:00.000Z',
          'main',
          'repl_main_thread',
          M.a,
          '2.1.99',
          1,
          700_000,
          400_000,
          100_000,
          0,
          100_000,
          2,
          'confirm',
          '',
          '',
          '',
          '',
        ],
        [
          S.s01.id,
          U.owner.id,
          '2026-01-10T10:05:00.000Z',
          'hidden',
          'prompt_suggestion',
          M.b,
          '2.1.99',
          1,
          20_000,
          1_000,
          50,
          9_000,
          0,
          3,
          'new',
          'adlc-lh:tracker',
          '',
          'low',
          '',
        ],
        [
          S.s04.id,
          U.owner.id,
          '2026-01-12T14:20:00.000Z',
          'main',
          'repl_main_thread',
          M.a,
          '2.1.98',
          1,
          500_000,
          100_000,
          50_000,
          400_000,
          0,
          1,
          'new',
          'deploy',
          'github',
          'medium',
          'fast',
        ],
        [
          S.s06.id,
          U.member.id,
          '2026-01-13T08:15:00.000Z',
          'main',
          'sdk',
          M.unpriced,
          '2.1.99',
          1,
          300_000,
          300_000,
          30_000,
          0,
          0,
          1,
          'new',
          '',
          '',
          '',
          '',
        ],
        [
          S.s11.id,
          U.owner.id,
          '2026-01-15T09:00:00.000Z',
          'hidden',
          'compact',
          M.b,
          '2.1.99',
          1,
          100_000,
          50_000,
          1_000,
          0,
          0,
          1,
          'new',
          '',
          '',
          '',
          '',
        ],
        // FR-6 (Rtwins): per root, the sub-agent bucket and the main bucket.
        ...(
          [
            [
              S.s12,
              '2026-01-16T10:10:00.000Z',
              'subagent',
              'agent:custom',
              '2.1.300',
              2,
              250_000,
              100_000,
              14_000,
            ],
            [
              S.s12,
              '2026-01-16T10:30:00.000Z',
              'main',
              'repl_main_thread',
              '2.1.300',
              1,
              120_000,
              100_000,
              10_000,
            ],
            [
              S.s14,
              '2026-01-17T10:10:00.000Z',
              'subagent',
              'agent:custom',
              '2.1.310',
              1,
              250_000,
              100_000,
              14_000,
            ],
            [
              S.s14,
              '2026-01-17T10:30:00.000Z',
              'main',
              'repl_main_thread',
              '2.1.310',
              1,
              120_000,
              100_000,
              10_000,
            ],
          ] as const
        ).map(
          ([root, at, structure, source, cc, calls, cost, input, output]) => [
            root.id,
            U.owner.id,
            at,
            structure,
            source,
            M.a,
            cc,
            calls,
            cost,
            input,
            output,
            0,
            0,
            1,
            'new',
            '',
            '',
            '',
            '',
          ],
        ),
      ],
    ),
  );
  return out;
}

/** The statements that write the world, in dependency order. */
export const WORLD_V1_STATEMENTS: readonly WorldStatement[] = buildStatements();

/** Tables kept by `resetWorldV1` (see `VOLATILE_TABLES` in oracle.ts for why). */
const KEEP_ON_RESET = [
  '__drizzle_migrations',
  'auth_sessions',
  'server_secrets',
];

/**
 * The schema's tables in an order that is safe to DELETE from one by one: every table comes
 * before the tables its foreign keys point at (children first). Cached per schema — the
 * migrations, and so the FK graph, never change within a run.
 */
const deleteOrderCache = new Map<string, string[]>();

async function deleteOrder(db: Queryable, schema: string): Promise<string[]> {
  const cached = deleteOrderCache.get(schema);
  if (cached) return cached;
  const { rows } = await db.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = $1 AND table_type = 'BASE TABLE'`,
    [schema],
  );
  const tables = rows
    .map((r) => r.table_name)
    .filter((t) => !KEEP_ON_RESET.includes(t))
    .sort();
  const { rows: edges } = await db.query<{ child: string; parent: string }>(
    `SELECT ch.relname AS child, pa.relname AS parent
       FROM pg_constraint k
       JOIN pg_class ch ON ch.oid = k.conrelid
       JOIN pg_class pa ON pa.oid = k.confrelid
       JOIN pg_namespace n ON n.oid = k.connamespace
      WHERE k.contype = 'f' AND n.nspname = $1 AND ch.relname <> pa.relname`,
    [schema],
  );
  // Depth-first: a table is emitted only after every table that references it.
  const referencedBy = new Map<string, string[]>();
  for (const { child, parent } of edges) {
    referencedBy.set(parent, [...(referencedBy.get(parent) ?? []), child]);
  }
  const order: string[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (table: string): void => {
    if (state.get(table) === 'done') return;
    if (state.get(table) === 'visiting') {
      throw new Error(`world-v1: foreign-key cycle through ${table}`);
    }
    state.set(table, 'visiting');
    for (const child of referencedBy.get(table) ?? []) visit(child);
    state.set(table, 'done');
    if (tables.includes(table)) order.push(table);
  };
  for (const table of tables) visit(table);
  deleteOrderCache.set(schema, order);
  return order;
}

/**
 * Empties every table of the schema (except the migration journal, the session store and the
 * server secret), inserts the world and moves every serial sequence to
 * `WORLD_V1_SEQUENCE_FLOOR`. Run it inside one transaction (`inOracleTransaction`) so readers
 * never see a half-loaded world. Write-family cases call it before each row (05 §2.3).
 *
 * Plain DELETEs in foreign-key order, not one `TRUNCATE ... CASCADE`: on these tiny tables a
 * DELETE takes milliseconds, while TRUNCATE recreates every table's files (~2.4 s for the whole
 * schema), and a run reloads the world a few hundred times. Sequences need no RESTART: the
 * world inserts explicit ids and every sequence is set to the floor afterwards anyway.
 */
export async function resetWorldV1(
  db: Queryable,
  schema: string,
): Promise<void> {
  const order = await deleteOrder(db, schema);
  if (order.length > 0) {
    await db.query(order.map((t) => `DELETE FROM ${ident(t)};`).join('\n'));
  }
  for (const st of WORLD_V1_STATEMENTS) {
    await db.query(st.sql, st.params);
  }
  await db.query(
    `SELECT setval(pg_get_serial_sequence(quote_ident(c.table_name), c.column_name)::regclass, $2)
       FROM information_schema.columns c
      WHERE c.table_schema = $1 AND c.column_default LIKE 'nextval(%'
        AND pg_get_serial_sequence(quote_ident(c.table_name), c.column_name) IS NOT NULL`,
    [schema, WORLD_V1_SEQUENCE_FLOOR],
  );
  // 2026-11-23 session-logs-streaming DD-8: the `logs_body_guard` trigger draws `body_rev` from
  // `logs_body_rev_seq` on every insert, and that sequence is owned by no column, so the
  // floor above never resets it and the values drift from load to load. Pin each world log's
  // revision to its id (an UPDATE that does not touch `body` does not fire the trigger), and
  // move the sequence to the floor so a revision the API assigns later never repeats one.
  await db.query(`UPDATE logs SET body_rev = id`);
  await db.query(`SELECT setval('logs_body_rev_seq', $1)`, [
    WORLD_V1_SEQUENCE_FLOOR,
  ]);
}
