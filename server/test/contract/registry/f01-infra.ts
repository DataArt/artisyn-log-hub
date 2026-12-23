// F01 — non-DB and infrastructure routes (docs/qaa-overview/scenarios/05 §F01).
//
// Family contract: a 2xx answer and a byte-for-byte unchanged schema (`noDb`). Admin-only
// routes also get one `member` row: the guard answers 403 and nothing is written.
import type { ContractFamily } from '../types';

export const f01Infra: ContractFamily = {
  id: 'F01',
  name: 'infra',
  cases: [
    {
      id: 'F01-health',
      route: 'GET /health',
      actor: 'anon',
      expect: {
        status: 200,
        bodyMatches: { status: 'ok', info: { database: { status: 'up' } } },
      },
      noDb: true,
    },
    {
      // `origin` (build.origin.json) is optional and absent here: the contract app runs unbundled,
      // so `readBuildOrigin()` finds no file next to `server/src/common/`. The bundled stand
      // asserts it in @S-PLAT-01.
      // `capabilities` (2026-12-19 vscode-extension) lets the extension detect embed support and
      // remote sign-in (`vscode-remote-1`, FR-12) and the framed session list (`vscode-sessions-1`).
      id: 'F01-health-version',
      route: 'GET /health/version',
      actor: 'anon',
      expect: {
        status: 200,
        bodyMatches: {
          capabilities: [
            'vscode-embed-1',
            'vscode-remote-1',
            'vscode-sessions-1',
            'pat-1',
          ],
          vscodeApi: 3,
          pat: { enabled: true },
        },
      },
      noDb: true,
    },
    {
      id: 'F01-ping',
      route: 'GET /api/v1/ping',
      actor: 'owner',
      expect: { status: 204 },
      noDb: true,
    },
    {
      id: 'F01-ping-anon',
      route: 'GET /api/v1/ping',
      actor: 'anon',
      expect: { status: 401 },
    },
    {
      id: 'F01-auth-config',
      route: 'GET /api/v1/auth/config',
      actor: 'anon',
      expect: {
        status: 200,
        bodyMatches: { mode: 'password-confirm', passwordResetAvailable: true },
      },
      noDb: true,
    },
    {
      id: 'F01-installer-tgz',
      route: 'GET /static/artisyn-hooks-installer.tgz',
      kind: 'excluded',
      reason:
        'serves a gitignored build artifact (present only after `npm run build`, so 200 or 404 ' +
        'depending on the checkout) and never touches the DB. FR-28 (2026-12-04 ' +
        'public-deploy-hardening): `?v=` no longer writes anything nor moves the latest-version ' +
        'baseline. Covered by the installer scenarios (tests/scenarios/installer/*) and @S-HOOK-09.',
    },
    {
      id: 'F01-log-echo',
      route: 'POST /api/v1/log-echo',
      actor: 'ownerKey',
      body: { probe: 'world-v1' },
      expect: { status: 200 },
      noDb: true,
    },
    {
      id: 'F01-log-echo-anon',
      route: 'POST /api/v1/log-echo',
      actor: 'anon',
      body: { probe: 'world-v1' },
      expect: { status: 401 },
    },
    {
      id: 'F01-admin-system',
      route: 'GET /api/v1/admin/system',
      actor: 'admin',
      // The answer now also carries `partCache` (session part cache view, DD-10 of
      // 2026-11-24-session-parts-disk-cache). Its shape is asserted in @S-ADM-01 step 4c, not
      // here: `bodyMatches` deep-equals top-level keys and the rest of the body is host-specific.
      expect: { status: 200 },
      noDb: true,
    },
    {
      id: 'F01-admin-system-member',
      route: 'GET /api/v1/admin/system',
      actor: 'member',
      expect: { status: 403 },
    },
    {
      // Unbundled contract app: no build.origin.json → not an eligible deployment → never an
      // update. `getState()` is a pure SELECT, so nothing is written.
      id: 'F01-admin-log-hub-release',
      route: 'GET /api/v1/admin/log-hub-release',
      actor: 'admin',
      expect: { status: 200, bodyMatches: { updateAvailable: false } },
      noDb: true,
    },
    {
      id: 'F01-admin-log-hub-release-member',
      route: 'GET /api/v1/admin/log-hub-release',
      actor: 'member',
      expect: { status: 403 },
    },
    {
      id: 'F01-admin-error-logs',
      route: 'GET /api/v1/admin/error-logs',
      actor: 'admin',
      expect: { status: 200 },
      noDb: true,
    },
    {
      // The positive call zips the process's whole `logs/` directory (gigabytes on a dev
      // machine, shared with the dev server), so only the guard is exercised here.
      id: 'F01-admin-logs-archive-member',
      route: 'GET /api/v1/admin/logs-archive',
      actor: 'member',
      expect: { status: 403 },
    },
    {
      id: 'F01-admin-auth',
      route: 'GET /api/v1/admin/auth',
      actor: 'admin',
      expect: { status: 200, bodyMatches: { mode: 'password-confirm' } },
      noDb: true,
    },
    {
      id: 'F01-retention-days',
      route: 'GET /api/v1/sessions/retention-days',
      actor: 'owner',
      expect: { status: 200, bodyMatches: { retentionDays: 36500 } },
      noDb: true,
    },
  ],
};
