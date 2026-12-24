import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useState } from 'react';
import type {
  AdminPersonalAccessToken,
  PatStatus,
} from '../../../../../models/personal-access-tokens';
import { adminRevokePatToken, fetchAdminPatTokens } from '../../../../api';
import { DateTime } from '../../../../components/DateTime';
import { PatStatusBadge } from '../../../../components/PatStatusBadge';
import { Badge } from '../../../../ui/badge';
import { Button } from '../../../../ui/button';
import { ConfirmDialog } from '../../../../ui/confirm-dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../../ui/table';
import { FilterSelect, UserSelect } from './FilterSelect';
import { ADMIN_PAT_KEY } from './pat-queries';

const STATUSES: PatStatus[] = ['active', 'expired', 'revoked'];

function TokenRow({
  token,
  onRevoke,
}: {
  token: AdminPersonalAccessToken;
  onRevoke: (token: AdminPersonalAccessToken) => void;
}) {
  return (
    <TableRow className="border-border" data-testid="admin-pat-row">
      <TableCell>{token.userEmail}</TableCell>
      <TableCell className="min-w-40 whitespace-normal font-medium wrap-anywhere">
        {token.name}
      </TableCell>
      <TableCell>
        <DateTime value={token.createdAt} dateOnly />
      </TableCell>
      <TableCell>
        {token.expiresAt === null ? (
          'Never'
        ) : (
          <DateTime value={token.expiresAt} dateOnly />
        )}
      </TableCell>
      <TableCell>
        <DateTime value={token.lastUsedAt} />
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-1.5">
          <PatStatusBadge status={token.status} />
          {token.status === 'active' && !token.userAllowed && (
            <Badge
              variant="outline"
              className="border-amber-300 bg-amber-50 text-amber-700"
              data-testid="admin-pat-user-not-allowed"
            >
              user not allowed
            </Badge>
          )}
        </span>
      </TableCell>
      <TableCell>
        {token.status !== 'revoked' && (
          <Button
            variant="outline"
            size="sm"
            className="text-destructive hover:text-destructive"
            aria-label={`Revoke ${token.name} of ${token.userEmail}`}
            onClick={() => onRevoke(token)}
          >
            Revoke
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/** The tokens of all users, newest first. */
export function PatTokenList() {
  const queryClient = useQueryClient();
  const [userId, setUserId] = useState<number>();
  const [status, setStatus] = useState<PatStatus>();
  const [revoking, setRevoking] = useState<AdminPersonalAccessToken | null>(
    null,
  );

  const query = useInfiniteQuery({
    queryKey: [...ADMIN_PAT_KEY, 'tokens', { userId, status }],
    queryFn: ({ pageParam }) =>
      fetchAdminPatTokens({ userId, status, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const revoke = useMutation({
    mutationFn: (token: AdminPersonalAccessToken) =>
      adminRevokePatToken(token.id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ADMIN_PAT_KEY }),
  });

  const tokens = query.data?.pages.flatMap((page) => page.tokens);
  const filtered = userId !== undefined || status !== undefined;

  return (
    <section className="flex flex-col gap-3" data-testid="admin-pat-list">
      <div className="flex flex-wrap items-center gap-3">
        <UserSelect value={userId} onChange={setUserId} />
        <FilterSelect
          aria-label="Status"
          data-testid="admin-pat-status"
          value={status ?? ''}
          onChange={(e) =>
            setStatus(STATUSES.find((s) => s === e.target.value))
          }
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </FilterSelect>
      </div>
      {revoke.isError && (
        <p className="text-sm text-destructive" role="alert">
          Could not revoke the token. Please try again.
        </p>
      )}
      {tokens === undefined ? (
        query.isError ? (
          <p className="text-sm text-destructive">Could not load the tokens</p>
        ) : (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )
      ) : tokens.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {filtered ? 'No tokens match the filters.' : 'No access tokens yet.'}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Owner</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Expires</TableHead>
              <TableHead>Last used</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tokens.map((token) => (
              <TokenRow key={token.id} token={token} onRevoke={setRevoking} />
            ))}
          </TableBody>
        </Table>
      )}
      {query.hasNextPage && (
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.fetchNextPage()}
            data-testid="admin-pat-more"
          >
            Show more
          </Button>
          {query.isFetchNextPageError && (
            <span className="text-sm text-destructive">
              Could not load more tokens
            </span>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        "user not allowed": the token is still active but rejected until the
        user is allowed again. Token values are never shown.
      </p>
      <ConfirmDialog
        open={revoking !== null}
        header="Revoke access token"
        message={`"${revoking?.name ?? ''}" of ${revoking?.userEmail ?? ''} stops working at once and cannot be restored.`}
        confirmLabel="Revoke"
        destructive
        onConfirm={() => {
          if (revoking) revoke.mutate(revoking);
          setRevoking(null);
        }}
        onCancel={() => setRevoking(null)}
      />
    </section>
  );
}
