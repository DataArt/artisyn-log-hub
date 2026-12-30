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
 * This module owns the types and the decision (`decideTeamScope`); the facts are loaded by
 * `RepositoriesService.resolveTeamScope()` (one team) and `resolveTeamScopes()` (several).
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

/** What `decideTeamScope` needs to know about one team and the caller's membership in it. */
export interface TeamScopeFacts {
  /**
   * The team plus the caller's own membership row (`memberUserId` null for a non-member
   * reaching in); `undefined` when the team has no row.
   */
  team:
    | {
        accessMode: TeamAccessMode;
        ownerId: number;
        memberUserId: number | null;
        isManager: boolean | null;
        isAdlcTrainer: boolean | null;
      }
    | undefined;
  /** Members who have acknowledged the disclosure; read only for a team-wide `restricted` scope. */
  acknowledgedUserIds: readonly number[];
  filteredLinkIds: number[];
}

/**
 * Decides what `user` may see inside `teamId`. Pure, and the only place that turns a team role
 * into `visibility`, `visibleUserIds` and `analyticsAllowed`; the table of cases is on
 * `RepositoriesService.resolveTeamScope()`.
 */
export function decideTeamScope(
  user: { id: number },
  teamId: number,
  facts: TeamScopeFacts,
): TeamScope {
  const { team, filteredLinkIds } = facts;
  const isTeamOwner = team?.ownerId === user.id;
  const isManager = team?.memberUserId != null && team.isManager === true;
  const isAdlcTrainer =
    team?.memberUserId != null && team.isAdlcTrainer === true;
  const common = {
    filteredLinkIds,
    isTeamOwner,
    isManager,
    isAdlcTrainer,
    teamId,
  };

  if (team?.accessMode === 'transparent') {
    return {
      ...common,
      accessMode: 'transparent',
      visibility: 'team-with-prompts',
      visibleUserIds: null,
      analyticsAllowed: true,
    };
  }

  // Restricted; role flags only ever matter here. A missing team row behaves like this
  // restrictive default rather than throwing: authorization itself is
  // `assertRepoAccess`/`TeamAccessGuard`'s job, not the scope's.
  if (!isTeamOwner && !isManager && !isAdlcTrainer) {
    return {
      ...common,
      accessMode: 'restricted',
      visibility: 'own-only',
      visibleUserIds: [user.id],
      analyticsAllowed: false,
    };
  }

  return {
    ...common,
    accessMode: 'restricted',
    // A manager is a co-owner (2026-12-09): the owner's view, prompts included.
    visibility: 'team-with-prompts',
    // Always with the caller's own id: a caller never loses sight of their own sessions,
    // acknowledged or not.
    visibleUserIds: [...new Set([user.id, ...facts.acknowledgedUserIds])],
    analyticsAllowed: isTeamOwner || isManager,
  };
}
