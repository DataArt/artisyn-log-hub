import { useQuery } from '@tanstack/react-query';
import { Loader2, Lock, Users } from 'lucide-react';
import { fetchTeamSecretAggregates, isNoAccessError } from '../../../api';
import type { Team } from '../../../../models/teams';
import type { TeamSecretAggregateRow } from '../../../../models/secrets';
import { useAuth } from '../../../context/AuthContext';
import { canManageTeam } from '../../../tab-ids';
import { SourceChip } from './SecretChips';
import { ruleInfo } from './secret-rule-info';
import { secretQueryKeys } from './secret-ui';

const thCls = 'py-1 pr-3 font-normal';
const numCls = 'py-1 pr-3 text-right tabular-nums';

/**
 * Team view of secret findings (FR-14, wireframe `secret-audit-team-view.svg`), the team page's
 * Secrets tab (2026-12-08 secret-settings-layout; it used to sit on top of every repository's
 * Secrets tab inside a team). The owner and managers see the aggregates (rule, source, counts —
 * no masks, paths, commands or session links) over the team's repositories and the same
 * aggregates per person, in both access modes (wireframe `secrets-tab-restricted.svg`, variant
 * A). Other members of a `transparent` team see the aggregates only; other members of a
 * `restricted` team (an ADLC trainer included) see a privacy note (variant B) — the route
 * answers 404 to them.
 */
export function TeamSecretAggregates({ team }: { team: Team }) {
  const { user } = useAuth();
  const transparent = team.accessMode === 'transparent';
  const isOwner = user != null && team.ownerId === user.id;
  const canManage = canManageTeam(team, user?.id);
  const canSeeAggregates = transparent || canManage;

  const query = useQuery({
    queryKey: secretQueryKeys.teamAggregates(team.id),
    queryFn: () => fetchTeamSecretAggregates(team.id),
    enabled: canSeeAggregates,
  });

  if (!canSeeAggregates) {
    return (
      <div
        className="flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-100"
        data-testid="secrets-team-restricted"
      >
        <Lock className="mt-0.5 size-3.5 shrink-0" />
        <span>
          This is a restricted team: team-wide secret findings are shown only to
          the owner and managers. Your own findings are on each repository's
          Secrets tab.
        </span>
      </div>
    );
  }

  if (query.isLoading) {
    return <Loader2 className="size-4 animate-spin text-muted-foreground" />;
  }
  if (query.error) {
    return (
      <p className="text-xs text-muted-foreground">
        {isNoAccessError(query.error) ? 'No access' : 'Error'}
      </p>
    );
  }
  const data = query.data;
  if (!data) return null;

  const rows: TeamSecretAggregateRow[] = data.rows;
  const total = (pick: (r: TeamSecretAggregateRow) => boolean) =>
    rows.filter(pick).reduce((n, r) => n + r.findings, 0);

  return (
    <section
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      data-testid="secrets-team-aggregates"
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Users className="size-4 text-muted-foreground" />
        <span className="font-medium">Team “{team.name}”</span>
        <span className="text-xs text-muted-foreground">
          {transparent ? 'transparent team' : 'restricted team'} ·{' '}
          {isOwner
            ? 'you own it'
            : canManage
              ? 'you are a manager'
              : 'you are a member'}{' '}
          · all repositories of the team, current members only
        </span>
      </div>

      <div className="flex flex-wrap gap-4 text-xs">
        <span>
          Findings <b className="tabular-nums">{total(() => true)}</b>
        </span>
        <span>
          Sent into a tool{' '}
          <b className="tabular-nums">
            {total((r) => r.source.startsWith('into:'))}
          </b>
        </span>
        <span>
          Tool output{' '}
          <b className="tabular-nums">
            {total((r) => r.source.startsWith('out-of:'))}
          </b>
        </span>
        <span>
          Marked OK{' '}
          <b className="tabular-nums">
            {data.rows.reduce((n, r) => n + r.markedOk, 0)}
          </b>
        </span>
      </div>

      {data.rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No secret findings in the team's repositories.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="text-xs">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className={thCls}>Rule</th>
                <th className={thCls}>Source</th>
                <th className={`${thCls} text-right`}>Findings</th>
                <th className={`${thCls} text-right`}>Distinct secrets</th>
                <th className={`${thCls} text-right`}>Marked OK</th>
                <th className={`${thCls} text-right`}>People</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr
                  key={`${r.ruleId}\u0000${r.source}`}
                  className="border-t border-border"
                  data-testid="secrets-team-aggregate-row"
                >
                  <td className="py-1 pr-3" title={r.ruleId}>
                    {ruleInfo(r.ruleId).title}
                  </td>
                  <td className="py-1 pr-3">
                    <SourceChip source={r.source} />
                  </td>
                  <td className={numCls}>{r.findings}</td>
                  <td className={numCls}>{r.distinctSecrets}</td>
                  <td className={numCls}>{r.markedOk}</td>
                  <td className={numCls}>{r.people}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        Member view: no masks, no session links, no file paths or commands for
        other people's findings. Someone who left the team drops out of these
        numbers.
      </p>

      {data.perPerson && (
        <div
          className="flex flex-col gap-2"
          data-testid="secrets-team-per-person"
        >
          <div className="text-xs font-medium">
            Owner and managers only — the same aggregates per person
          </div>
          <div className="overflow-x-auto">
            <table className="text-xs">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className={thCls}>Person</th>
                  <th className={`${thCls} text-right`}>Findings</th>
                  <th className={`${thCls} text-right`}>Distinct secrets</th>
                  <th className={`${thCls} text-right`}>Marked OK</th>
                </tr>
              </thead>
              <tbody>
                {data.perPerson.map((p) => (
                  <tr
                    key={p.userId}
                    className="border-t border-border"
                    data-testid="secrets-team-person-row"
                  >
                    <td className="py-1 pr-3">
                      {p.userId === user?.id ? 'you' : p.displayName}
                    </td>
                    <td className={numCls}>{p.findings}</td>
                    <td className={numCls}>{p.distinctSecrets}</td>
                    <td className={numCls}>{p.markedOk}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Counts only — still no masks, paths, commands or session links.
          </p>
        </div>
      )}
    </section>
  );
}
