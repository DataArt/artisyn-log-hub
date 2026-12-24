// Example answers of the secret audit routes for the API reference (`example` of `@PatReadable`).
// All data is invented. Constants only: the generator reads them without running the code.
import type { RepoExposure } from './repo-visibility';
import type {
  KeyFilesResponse,
  OkMarkRow,
  RepoSecretPatternsResponse,
  SecretFilesResponse,
  SecretOccurrence,
  SecretReportResponse,
  SessionLabel,
  SessionSecretsResponse,
  TeamSecretAggregatesResponse,
  TeamSecretPatternRow,
  TeamSecretPatternsResponse,
} from './secret-audit.types';

const SESSION_ID = '5b0c7d1e-3f52-4a86-9c1d-7e20a4b6f913';

const SESSION: SessionLabel = {
  title: 'Rewrite the checkout page with the new payment form',
  branch: 'feature/checkout',
  startedAt: '2026-11-10T09:12:44.000Z',
  subAgent: false,
  agent: null,
};

const PRIVATE_REPO: RepoExposure = {
  kind: 'remote',
  display: 'github.com/example/shop',
  isPublic: false,
  source: 'probe',
  probe: {
    visibility: 'private',
    reason: 'not-found',
    checkedAt: '2026-11-12T03:10:00.000Z',
  },
};

const OCCURRENCE: SecretOccurrence = {
  findingKey:
    'a3f1c2d4e5b6978812340a5b6c7d8e9f00112233445566778899aabbccddeeff',
  sessionId: SESSION_ID,
  logId: 20481,
  line: 57,
  messageId: 'msg_example0001',
  toolUseId: 'toolu_example0002',
  toolName: 'Bash',
  mcpServer: null,
  source: 'into:shell',
  severity: 'high',
  location: 'PGPASSWORD=[SECRET] psql -h db.example.com shop',
  context: {
    key: 'PGPASSWORD',
    container: 'env',
    shape: { len: 20, charset: 'alnum' },
  },
  filePath: null,
  at: '2026-11-10T09:25:19.000Z',
  ok: false,
  seenAgain: false,
  session: SESSION,
  firstSeenElsewhere: null,
};

export const SECRET_REPORT_EXAMPLE: SecretReportResponse = {
  scan: {
    ruleSetVersion: 4,
    scannedSessions: 10,
    totalSessions: 10,
    pendingSessions: 0,
  },
  tiles: {
    critical: 0,
    sentIntoTool: 1,
    outOfTool: 0,
    keyword: 0,
    info: 0,
  },
  secrets: [
    {
      secretId: '1a2b1a2b1a2b1a2b',
      ruleId: 'context.db-password',
      category: 'context',
      severity: 'high',
      mask: 'Zt4k…9Q (len 20)',
      context: {
        key: 'PGPASSWORD',
        container: 'env',
        shape: { len: 20, charset: 'alnum' },
      },
      origin: {
        source: 'into:shell',
        sessionId: SESSION_ID,
        line: 57,
        at: '2026-11-10T09:25:19.000Z',
      },
      sources: ['into:shell'],
      occurrences: [OCCURRENCE],
      others: { people: 0, sessions: 0 },
    },
  ],
  okCount: 2,
};

export const SECRET_KEY_FILES_EXAMPLE: KeyFilesResponse = {
  sessionsWithGitStatus: 9,
  totalSessions: 10,
  patterns: [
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
  ],
  files: [
    {
      path: 'deploy/server.key',
      status: 'A',
      looksLike: '*.key',
      firstSeen: {
        sessionId: SESSION_ID,
        at: '2026-11-10T09:12:46.000Z',
        session: SESSION,
      },
      stillInGitIn: {
        sessionId: SESSION_ID,
        at: '2026-11-10T09:12:46.000Z',
        session: SESSION,
      },
      sessions: 1,
      ok: false,
      findingKey:
        'b7e2d9c0415f6a8b3c2d1e0f99887766554433221100ffeeddccbbaa01234567',
      repoDir: null,
      certBundle: false,
      level: 'remote',
      severity: 'critical',
    },
  ],
  repo: PRIVATE_REPO,
};

export const SECRET_OK_MARKS_EXAMPLE: OkMarkRow[] = [
  {
    id: 31,
    scope: 'file',
    ruleId: 'key-file',
    mask: '*.pem',
    filePath: 'test/fixtures/example-cert.pem',
    findingFilePath: 'test/fixtures/example-cert.pem',
    sessions: 2,
    createdAt: '2026-11-05T11:40:00.000Z',
  },
];

export const SECRET_FILES_EXAMPLE: SecretFilesResponse = {
  patterns: ['Read(./.env)', 'Read(./config/*.pem)'],
  source: 'deny-rules',
  visibility: PRIVATE_REPO,
  canEdit: true,
  fromSessionId: SESSION_ID,
  fromSession: SESSION,
  hookVersion: '5.2.0',
};

const PATTERN: TeamSecretPatternRow = {
  id: 6,
  name: 'Shop API key',
  regex: 'shop_[a-z0-9]{24}',
  severity: 'high',
  examplesMatch: ['key: shop_0a1b2c3d4e5f6a7b8c9d0e1f'],
  examplesNoMatch: ['shop_window'],
  disabledReason: null,
  updatedAt: '2026-10-20T07:55:00.000Z',
};

export const REPO_SECRET_PATTERNS_EXAMPLE: RepoSecretPatternsResponse = {
  canEdit: true,
  patterns: [PATTERN],
  teamPatterns: [
    {
      teamId: 3,
      teamName: 'Web shop',
      name: 'Warehouse token',
      regex: 'wh-[A-F0-9]{32}',
      severity: 'critical',
      disabledReason: null,
    },
  ],
};

export const SESSION_SECRETS_EXAMPLE: SessionSecretsResponse = {
  status: 'scanned',
  ruleSetVersion: 4,
  openCount: 1,
  okCount: 0,
  findings: [
    {
      ...OCCURRENCE,
      secretId: '1a2b1a2b1a2b1a2b',
      ruleId: 'context.db-password',
      category: 'context',
      mask: 'Zt4k…9Q (len 20)',
      keyFileLevel: null,
    },
  ],
  repo: PRIVATE_REPO,
};

export const TEAM_SECRET_AGGREGATES_EXAMPLE: TeamSecretAggregatesResponse = {
  rows: [
    {
      ruleId: 'context.db-password',
      source: 'into:shell',
      findings: 4,
      distinctSecrets: 2,
      markedOk: 1,
      people: 2,
    },
  ],
  perPerson: [
    {
      userId: 42,
      displayName: 'Alex Example',
      findings: 3,
      distinctSecrets: 1,
      markedOk: 1,
    },
    {
      userId: 43,
      displayName: 'sam@example.com',
      findings: 1,
      distinctSecrets: 1,
      markedOk: 0,
    },
  ],
};

export const TEAM_SECRET_PATTERNS_EXAMPLE: TeamSecretPatternsResponse = {
  version: 2,
  patterns: [PATTERN],
  rescan: { done: 118, total: 120 },
};
