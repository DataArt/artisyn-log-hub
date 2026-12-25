/**
 * Team access-mode scope — the single shared vocabulary every team-scoped read path
 * uses to answer "whose sessions may this caller see?".
 *
 * It replaces the old two-state `RepositoriesService.isTeamVisibilityEnabled(teamId)`
 * boolean (`allow_member_session_visibility`). Since 2026-12-09 (team manager as
 * co-owner) every team-wide scope comes with the prompts: a `manager` in a
 * `restricted` team sees exactly what the owner sees, so the former middle state
 * (`team-no-prompts`) is gone.
 *
 * Resolution lives in `RepositoriesService.resolveTeamScope()`; this module only owns
 * the types.
 */

/** The team's privacy contract. Mirrors the `team_access_mode` Postgres enum. */
export type TeamAccessMode = 'transparent' | 'restricted';

/**
 * How wide the caller's row visibility is.
 *
 * - `own-only` — only the caller's own sessions (plain member, non-member reaching in,
 *   and the personal, non-team view).
 * - `team-with-prompts` — every visible member's sessions with their prompts (team
 *   owner, `manager` or `adlc trainer` in a `restricted` team; everyone in a
 *   `transparent` team).
 */
export type TeamVisibilityScope = 'own-only' | 'team-with-prompts';

export interface TeamScope {
  accessMode: TeamAccessMode;
  visibility: TeamVisibilityScope;
  /** Row filter on `logs.user_id`. `null` = emit no user predicate at all. */
  visibleUserIds: number[] | null;
  /**
   * The team's repository links that hide sessions by tag rules (policy `deny` or at least one
   * rule). Empty in the personal view and for a team without such links: no rules SQL is emitted.
   */
  filteredLinkIds: number[];
  /** `false` ⇒ analytics/report routes throw 403 when `teamId` is present. */
  analyticsAllowed: boolean;
  isTeamOwner: boolean;
  isManager: boolean;
  isAdlcTrainer: boolean;
  /** The team of a team view; `null` in the personal view. */
  teamId: number | null;
}
