/**
 * How long the lists `['my-repos']`, `['teams']` and `['team-repos', id]` count as fresh for a
 * component that mounts after the left navigation: a page load then sends each list request once.
 *
 * Set per component, never as a global default: the navigation itself has none, so its polling and
 * its refresh on window focus always ask the server. A change made here is visible at once, because
 * `invalidateQueries` overrides the freshness.
 */
export const LATE_LIST_STALE_MS = 5_000;

/** Shorter: opening the Teams page must find out that the user was logged out in another tab. */
export const TEAMS_PAGE_STALE_MS = 1_000;
