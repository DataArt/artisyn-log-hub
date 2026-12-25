/**
 * The rule by which the team the session is opened in sees it, as a tile next to Cost; a click opens
 * all rules of the link. Only for the team's owner and managers, and only when the team limits the
 * repository; other teams of the viewer are never mentioned. Renders nothing while loading and on an
 * error (an older server has no route).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { TeamVisibilityEntry } from '../../../../../models/teams';
import { fetchSessionTeamVisibility } from '../../../../api';
import { SummaryStatTile } from './SummaryStatTile';
import { TeamRuleDialog } from './TeamRuleDialog';

interface SummaryTeamRuleTileProps {
  repoId: number;
  sessionId: string;
  teamId: number;
}

function matchedCountText({ rules }: TeamVisibilityEntry): string {
  if (rules.length === 0) return 'no rules';
  const matched = rules.filter((rule) => rule.matched).length;
  return `${matched === 0 ? 'none' : matched} of ${rules.length} ${rules.length === 1 ? 'rule' : 'rules'}`;
}

export function SummaryTeamRuleTile({
  repoId,
  sessionId,
  teamId,
}: SummaryTeamRuleTileProps) {
  const [opened, setOpened] = useState<TeamVisibilityEntry | null>(null);
  const { data = [], isError } = useQuery({
    queryKey: ['session-team-visibility', repoId, sessionId, teamId],
    queryFn: () => fetchSessionTeamVisibility(repoId, sessionId, teamId),
    retry: false,
    staleTime: 60_000,
  });
  if (isError) return null;

  // The route answers for every team the viewer manages. A session of two repositories of this team
  // has two entries; the ones that let it through are the reason it is seen here.
  const entries = data.filter(
    (entry) => entry.teamId === teamId && entry.visible,
  );
  return (
    <>
      {entries.map((entry) => (
        // The whole tile is the click area; the button inside is what the keyboard reaches.
        <div
          key={entry.repoUrl}
          className="flex min-w-[180px] flex-1 cursor-pointer rounded-md hover:bg-accent/40"
          onClick={() => setOpened(entry)}
          data-testid="session-team-rule"
        >
          <SummaryStatTile
            label="Team rule"
            value={
              // Three lines at most: an expression can be up to 10,000 characters long.
              <span
                className="line-clamp-3 text-xs font-normal leading-snug [overflow-wrap:anywhere]"
                title={entry.expression ?? undefined}
                data-testid="session-team-rule-expression"
              >
                {entry.expression ?? 'Allow all'}
              </span>
            }
            secondary={
              <button
                type="button"
                className="text-left underline decoration-dotted"
                aria-haspopup="dialog"
              >
                {matchedCountText(entry)}
              </button>
            }
            accentClassName="border-l-sky-500 dark:border-l-sky-400"
          />
        </div>
      ))}
      {opened && (
        <TeamRuleDialog entry={opened} onClose={() => setOpened(null)} />
      )}
    </>
  );
}
