/**
 * Every leaf route path of the app router in `main.tsx`.
 *
 * A pure module: no component, router, CSS or asset imports, so Node-side tooling (the scenario
 * tours and their meta-test) can load the route list without a bundler. `main.tsx` builds its
 * router from these values only — a vitest test fails on any string `path:` literal there.
 */
export const ROUTE = {
  login: '/login',
  signup: '/signup',
  forgotPassword: '/forgot-password',
  resetPassword: '/reset-password',
  confirmEmail: '/confirm-email',
  // Linked from installed hooks, which can be old: never rename it, nor `/api-keys?tab=access-tokens`.
  apiReference: '/api-reference',
  main: '/main',
  teams: '/teams',
  teamDetail: '/teams/:teamId',
  apiKeys: '/api-keys',
  repo: '/repos/:repoId',
  teamRepo: '/teams/:teamId/repos/:repoId',
  hookState: '/repos/:repoId/hook-state',
  admin: '/admin',
  map: '/map',
  // The bare Live page the VS Code extension frames (2026-12-19 vscode-extension): no app shell.
  embedLive: '/embed/live',
  // The repository session list the VS Code extension's Sessions view frames: no app shell.
  embedSessions: '/embed/sessions',
  // The browser page where the user allows VS Code on another machine to sign in (FR-12).
  vscodeAuthorize: '/vscode/authorize',
  // Catch-all: an unknown path inside the authenticated layout redirects to `/main`.
  notFound: '*',
} as const;

export type RouteKey = keyof typeof ROUTE;
export type RoutePath = (typeof ROUTE)[RouteKey];

export const APP_ROUTES: readonly RoutePath[] = Object.values(ROUTE);

/**
 * Who may reach each route: `public` sits outside `AuthGuard`, `auth` inside it, `admin`
 * additionally inside `AdminGuard`. Mirrors the guard nesting in `main.tsx`.
 */
export const ROUTE_ACCESS: Record<RoutePath, 'public' | 'auth' | 'admin'> = {
  [ROUTE.login]: 'public',
  [ROUTE.signup]: 'public',
  [ROUTE.forgotPassword]: 'public',
  [ROUTE.resetPassword]: 'public',
  [ROUTE.confirmEmail]: 'public',
  [ROUTE.apiReference]: 'public',
  [ROUTE.main]: 'auth',
  [ROUTE.teams]: 'auth',
  [ROUTE.teamDetail]: 'auth',
  [ROUTE.apiKeys]: 'auth',
  [ROUTE.repo]: 'auth',
  [ROUTE.teamRepo]: 'auth',
  [ROUTE.hookState]: 'auth',
  [ROUTE.admin]: 'admin',
  [ROUTE.map]: 'auth',
  [ROUTE.embedLive]: 'auth',
  [ROUTE.embedSessions]: 'auth',
  [ROUTE.vscodeAuthorize]: 'auth',
  [ROUTE.notFound]: 'auth',
};
