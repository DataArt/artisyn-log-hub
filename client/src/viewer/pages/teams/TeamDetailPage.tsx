import { useQuery } from '@tanstack/react-query';
import { Suspense, useEffect } from 'react';
import { lazyWithRetry } from '../../lib/lazy-retry';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import type { TeamMember } from '../../../models/teams';
import { fetchTeamMembers, fetchTeams } from '../../api';
import { LATE_LIST_STALE_MS } from '../../lib/list-stale-time';
import { useAuth } from '../../context/AuthContext';
import {
  TEAM_TABS,
  canManageTeam,
  teamWideAccess,
  visibleTabs,
  type TeamTab,
} from '../../tab-ids';
import { PageTabs, PageTabsContent } from '../../ui/page-tabs';
import { TEAM_ROLE_LINE } from '../../lib/access-mode-copy';
import { TeamInvitationsTab } from './tabs/TeamInvitationsTab';
import { TeamMembersTab } from './tabs/TeamMembersTab';
import { TeamRepositoriesTab } from './tabs/TeamRepositoriesTab';
import { TeamOtelTab } from './otel/TeamOtelTab';
import { BudgetsSection } from '../budgets/BudgetsSection';
import { LazyFallback } from '../../components/LazyFallback';

// The Spend tab loads through the repository tabs barrel, so it shares their chunk (DD-16).
const SpendTab = lazyWithRetry(() =>
  import('../repository/repository-tabs-lazy-group').then((m) => ({
    default: m.SpendTab,
  })),
);

// Team › Settings › Secret patterns, through the same barrel (2026-12-06 transcript-secret-audit).
const TeamSecretPatternsSection = lazyWithRetry(() =>
  import('../repository/repository-tabs-lazy-group').then((m) => ({
    default: m.TeamSecretPatternsSection,
  })),
);

// Team › Secrets: aggregates over every team repository (2026-12-08 secret-settings-layout).
const TeamSecretAggregates = lazyWithRetry(() =>
  import('../repository/repository-tabs-lazy-group').then((m) => ({
    default: m.TeamSecretAggregates,
  })),
);

type Tab = TeamTab;

const DEFAULT_TEAM_TAB: Tab = 'members';

/** A valid team tab id, or `undefined`. */
function parseTeamTab(value: unknown): Tab | undefined {
  return TEAM_TABS.find((t) => t === value);
}

/**
 * The tab a link asked for through `navigate(path, { state: { teamTab } })` (the All views map,
 * the Live view), or `undefined`.
 */
function stateTeamTab(state: unknown): Tab | undefined {
  return parseTeamTab(
    typeof state === 'object' && state !== null && 'teamTab' in state
      ? state.teamTab
      : undefined,
  );
}

/**
 * URL-backed team tab (DD-15): the `ttab` param, else the `location.state` seed, else
 * `members`. A seed is written into the URL once, so the tab survives a refresh; writes replace
 * the history entry and the default tab is dropped from the URL.
 */
function useTeamTabState() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  // Read on every render: the first `ttab` write replaces the entry and clears the state.
  const seed = stateTeamTab(location.state);
  const urlTab = parseTeamTab(searchParams.get('ttab'));
  const tab: Tab = urlTab ?? seed ?? DEFAULT_TEAM_TAB;

  useEffect(() => {
    if (
      urlTab === undefined &&
      seed !== undefined &&
      seed !== DEFAULT_TEAM_TAB
    ) {
      const next = new URLSearchParams(searchParams);
      next.set('ttab', seed);
      setSearchParams(next, { replace: true });
    }
  }, [urlTab, seed, searchParams, setSearchParams]);

  function setTab(next: Tab) {
    const nextParams = new URLSearchParams(searchParams);
    if (next === DEFAULT_TEAM_TAB) nextParams.delete('ttab');
    else nextParams.set('ttab', next);
    setSearchParams(nextParams, { replace: true });
  }

  return { tab, setTab };
}

export function TeamDetailPage() {
  const { teamId: teamIdStr } = useParams<{ teamId: string }>();
  const teamId = parseInt(teamIdStr!, 10);
  const { user } = useAuth();
  const { tab, setTab } = useTeamTabState();

  const { data: teams = [], isSuccess: teamsLoaded } = useQuery({
    queryKey: ['teams'],
    queryFn: fetchTeams,
    staleTime: LATE_LIST_STALE_MS,
  });
  const team = teams.find((t) => t.id === teamId);

  const { data: members = [] } = useQuery({
    queryKey: ['team-members', teamId],
    queryFn: () => fetchTeamMembers(teamId),
    // Not for a team outside the caller's list: its routes answer 404 (FR-6).
    enabled: tab === 'members' && team !== undefined,
  });

  const isOwner = team?.ownerId === user?.id;
  // Owner or manager (co-owner): every management action but transfer and delete (FR-4).
  const canManage = team !== undefined && canManageTeam(team, user?.id);
  const isMember = members.some((m: TeamMember) => m.userId === user?.id);
  /**
   * The OTEL tab follows the analytics rule (FR-34, the repository view's
   * `canSeeTeamWideTabs`): everyone in a `transparent` team, only the owner and
   * managers in a `restricted` one. The server enforces it (403 → "No access").
   */
  const canSeeOtel = team !== undefined && teamWideAccess(team, user?.id);
  const role = isOwner ? 'owner' : team?.myIsManager ? 'manager' : 'member';

  // FR-6: a team the caller is not in is simply absent from their list (its routes answer 404),
  // so once the list has loaded it reads as "No access" rather than loading forever.
  if (!team && teamsLoaded) {
    return (
      <div
        className="p-6 text-sm text-muted-foreground"
        data-testid="team-no-access"
      >
        No access
      </div>
    );
  }
  if (!team) {
    return (
      <div className="p-6 text-sm text-muted-foreground">Loading team…</div>
    );
  }

  return (
    // AppShell's content pane clips (`overflow-hidden`), so the page scrolls itself.
    <div
      className="flex flex-col h-full overflow-y-auto p-6 gap-6"
      data-testid="team-detail-page"
    >
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-semibold">{team.name}</h1>
        {role !== 'member' && (
          <span
            className="text-sm text-muted-foreground"
            data-testid="team-role-line"
          >
            {TEAM_ROLE_LINE[role]}
          </span>
        )}
      </div>

      <PageTabs
        tabs={visibleTabs('team', { canSeeOtel }).map((r) => ({
          value: r.id,
          label: r.label,
          description: r.description,
        }))}
        value={tab}
        onValueChange={(v) => setTab(v as Tab)}
        testIdGroup="team"
      >
        <PageTabsContent value="members">
          <TeamMembersTab
            teamId={teamId}
            teamName={team.name}
            members={members}
            isOwner={isOwner}
            canManage={canManage}
            currentUserId={user?.id}
            isMember={isMember}
            accessMode={team.accessMode}
          />
        </PageTabsContent>

        <PageTabsContent value="repositories">
          <TeamRepositoriesTab teamId={teamId} canManage={canManage} />
        </PageTabsContent>

        <PageTabsContent value="invitations">
          <TeamInvitationsTab teamId={teamId} canManage={canManage} />
        </PageTabsContent>

        <PageTabsContent value="otel">
          {tab === 'otel' &&
            (canSeeOtel ? (
              <TeamOtelTab
                teamId={teamId}
                accessMode={team.accessMode}
                role={role}
              />
            ) : (
              <div
                className="p-6 text-sm text-muted-foreground"
                data-testid="team-otel-tab"
              >
                No access
              </div>
            ))}
        </PageTabsContent>

        <PageTabsContent value="spend">
          {tab === 'spend' && (
            <Suspense fallback={<LazyFallback />}>
              <SpendTab scope={{ teamId }} />
            </Suspense>
          )}
        </PageTabsContent>

        <PageTabsContent value="secrets">
          {tab === 'secrets' && (
            <div className="max-w-5xl" data-testid="team-secrets-tab">
              <Suspense fallback={<LazyFallback />}>
                <TeamSecretAggregates team={team} />
              </Suspense>
            </div>
          )}
        </PageTabsContent>

        <PageTabsContent value="settings">
          {/* Every member: Secret patterns (read-only unless owner or manager); Budgets keeps the
              analytics rule. */}
          {tab === 'settings' && (
            <div
              className="flex max-w-5xl flex-col gap-8"
              data-testid="team-settings-tab"
            >
              <Suspense fallback={<LazyFallback />}>
                <TeamSecretPatternsSection
                  teamId={teamId}
                  canManage={canManage}
                />
              </Suspense>
              {canSeeOtel && (
                <div className="max-w-4xl border-t border-border pt-6">
                  <BudgetsSection scope={{ teamId }} />
                </div>
              )}
            </div>
          )}
        </PageTabsContent>
      </PageTabs>
    </div>
  );
}
