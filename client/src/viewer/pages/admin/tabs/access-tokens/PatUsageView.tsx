import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { AdminPersonalAccessToken } from '../../../../../models/personal-access-tokens';
import { fetchAdminPatTokens, fetchPatUsage } from '../../../../api';
import { cn } from '../../../../lib/cn';
import { Card } from '../system-card';
import { FilterSelect, UserSelect } from './FilterSelect';
import { PatUsageChart } from './PatUsageChart';
import { ADMIN_PAT_KEY } from './pat-queries';

const HOUR_MS = 3_600_000;

const PERIODS = [
  { days: 1, label: 'Last 24 hours' },
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
];

async function fetchAllTokensOf(
  userId: number,
): Promise<AdminPersonalAccessToken[]> {
  const tokens: AdminPersonalAccessToken[] = [];
  let cursor: string | undefined;
  do {
    const page = await fetchAdminPatTokens({ userId, limit: 200, cursor });
    tokens.push(...page.tokens);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return tokens;
}

/** The slug tells apart tokens with the same name, which a user can have once one is revoked. */
function tokenLabel({ name, slug, status }: AdminPersonalAccessToken): string {
  return `${name} · ${slug}${status === 'active' ? '' : ` (${status})`}`;
}

/** Picks one token of a user, or all of them (`undefined`). */
function TokenSelect({
  userId,
  value,
  onChange,
}: {
  userId: number | undefined;
  value: number | undefined;
  onChange: (tokenId: number | undefined) => void;
}) {
  const { data: tokens, isError } = useQuery({
    queryKey: [...ADMIN_PAT_KEY, 'user-tokens', userId],
    queryFn: () => (userId === undefined ? [] : fetchAllTokensOf(userId)),
    enabled: userId !== undefined,
  });
  return (
    <>
      <FilterSelect
        aria-label="Token"
        data-testid="admin-pat-usage-token"
        value={value ?? ''}
        disabled={userId === undefined || tokens === undefined}
        onChange={(e) =>
          onChange(e.target.value === '' ? undefined : Number(e.target.value))
        }
      >
        <option value="">All tokens</option>
        {tokens?.map((token) => (
          <option key={token.id} value={token.id}>
            {tokenLabel(token)}
          </option>
        ))}
      </FilterSelect>
      {isError && tokens === undefined && (
        <span className="text-xs text-destructive">
          Could not load the tokens
        </span>
      )}
    </>
  );
}

function TotalCard({
  label,
  value,
  testId,
}: {
  label: string;
  value: number;
  testId: string;
}) {
  return (
    <Card label={label}>
      <div
        className="mt-2 text-2xl font-bold text-foreground"
        data-testid={testId}
      >
        {value.toLocaleString('en-US')}
      </div>
      <div className="mt-2 text-[11px] text-muted-foreground">
        In the selected period
      </div>
    </Card>
  );
}

/** How often tokens are used: all of them, those of one user, or one token. */
export function PatUsageView() {
  const [userId, setUserId] = useState<number>();
  const [tokenId, setTokenId] = useState<number>();
  const [days, setDays] = useState(PERIODS[0].days);

  const { data, isError, isPlaceholderData } = useQuery({
    queryKey: [...ADMIN_PAT_KEY, 'usage', { userId, tokenId, days }],
    queryFn: () => {
      const to = new Date();
      // The current hour is one of the hours of the period.
      const from = new Date(to.getTime() - (days * 24 - 1) * HOUR_MS);
      return fetchPatUsage({ from, to, userId, tokenId });
    },
    placeholderData: keepPreviousData,
  });

  return (
    <div className="flex flex-col gap-4" data-testid="admin-pat-usage">
      <div className="flex flex-wrap items-center gap-3">
        <UserSelect
          value={userId}
          onChange={(next) => {
            setUserId(next);
            setTokenId(undefined);
          }}
        />
        <TokenSelect userId={userId} value={tokenId} onChange={setTokenId} />
        <FilterSelect
          aria-label="Period"
          data-testid="admin-pat-usage-period"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {PERIODS.map((period) => (
            <option key={period.days} value={period.days}>
              {period.label}
            </option>
          ))}
        </FilterSelect>
      </div>
      {isError ? (
        <p className="text-sm text-destructive">Could not load the usage</p>
      ) : data === undefined ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div
          className={cn(
            'flex flex-col gap-4',
            isPlaceholderData && 'opacity-60',
          )}
          aria-busy={isPlaceholderData}
        >
          <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
            <TotalCard
              label="Requests"
              value={data.totals.requests}
              testId="admin-pat-usage-requests"
            />
            <TotalCard
              label="Refused"
              value={data.totals.refused}
              testId="admin-pat-usage-refused"
            />
          </div>
          <div>
            <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Requests per hour
            </div>
            <PatUsageChart report={data} />
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Requests include the refused ones. Pick a user, then one of their
        tokens, to narrow the chart and totals. History is limited by the data
        retention period.
      </p>
    </div>
  );
}
