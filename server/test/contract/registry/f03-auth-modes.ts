// F03 — routes that exist only in another auth mode (docs/qaa-overview/scenarios/05 §F03). The
// contract suite runs in `password-confirm`, where AuthModeGuard answers 404 and writes nothing.
// The positive paths of `none` (identify) are covered by the mode-A scenarios
// (tests/scenarios/auth/*); Azure needs real Microsoft and is out of scope.
import type { ContractFamily } from '../types';

export const f03AuthModes: ContractFamily = {
  id: 'F03',
  name: 'auth-modes',
  cases: [
    {
      id: 'F03-identify-404',
      route: 'POST /api/v1/auth/identify',
      actor: 'anon',
      body: { email: '@owner.email' },
      expect: { status: 404 },
    },
    {
      // Mode 1 self-check for the release installer: `none` only.
      id: 'F03-local-check-404',
      route: 'GET /api/v1/auth/local-check',
      actor: 'anon',
      expect: { status: 404 },
    },
    {
      id: 'F03-azure-404',
      route: 'GET /api/v1/auth/azure',
      actor: 'anon',
      expect: { status: 404 },
    },
    {
      id: 'F03-azure-callback-404',
      route: 'GET /api/auth/callback',
      actor: 'anon',
      query: { code: 'fake', state: 'fake' },
      expect: { status: 404 },
    },
    {
      id: 'F03-cognito-404',
      route: 'GET /api/v1/auth/cognito',
      actor: 'anon',
      expect: { status: 404 },
    },
    {
      id: 'F03-cognito-callback-404',
      route: 'GET /api/v1/auth/cognito/callback',
      actor: 'anon',
      query: { code: 'fake', state: 'fake' },
      expect: { status: 404 },
    },
    // Strict-managed admin provisioning: the routes exist only in AUTH_MODE=strict-managed, so
    // AuthModeGuard answers 404 to every caller, an admin included, before any user is touched.
    {
      id: 'F03-admin-create-user-404-anon',
      route: 'POST /api/v1/admin/users',
      actor: 'anon',
      body: { email: 'new-user@arrakis.test' },
      expect: { status: 404 },
    },
    {
      id: 'F03-admin-create-user-404-admin',
      route: 'POST /api/v1/admin/users',
      actor: 'admin',
      body: { email: 'new-user@arrakis.test' },
      expect: { status: 404 },
    },
    {
      id: 'F03-admin-password-link-404-anon',
      route: 'POST /api/v1/admin/users/:id/password-link',
      actor: 'anon',
      params: { id: '@owner.id' },
      expect: { status: 404 },
    },
    {
      id: 'F03-admin-password-link-404-admin',
      route: 'POST /api/v1/admin/users/:id/password-link',
      actor: 'admin',
      params: { id: '@owner.id' },
      expect: { status: 404 },
    },
    {
      id: 'F03-azure-callback-positive',
      route: 'GET /api/auth/callback',
      kind: 'excluded',
      reason:
        'the positive callback needs a real Azure AD tenant (05 §3, §5 risk 1); only the ' +
        'mode guard is checked above',
    },
    {
      id: 'F03-cognito-callback-positive',
      route: 'GET /api/v1/auth/cognito/callback',
      kind: 'excluded',
      reason:
        'the positive sign-in needs a Cognito-compatible OIDC provider; it runs against the ' +
        'mock provider in the mode-e scenario S-AUTH-10. Only the mode guard is checked above',
    },
  ],
};
