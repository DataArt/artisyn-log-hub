import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import type {
  CreatedPersonalAccessToken,
  PatAvailabilityState,
  PersonalAccessToken,
} from '../../../models/personal-access-tokens';
import {
  fetchPersonalAccessTokens,
  revokePersonalAccessToken,
} from '../../api';
import { PageState } from '../../components/PageState';
import { PatStatusBadge } from '../../components/PatStatusBadge';
import { routes } from '../../hooks/useHashRoute';
import { ConfirmDialog } from '../../ui/confirm-dialog';
import { CreateAccessTokenForm } from './CreateAccessTokenForm';
import { formatPatDate, formatPatDateTime } from './pat-expiry';
import { SecretRevealBanner } from './SecretRevealBanner';

const TOKENS_KEY = ['personal-access-tokens'];
const HEAD_CELL =
  'text-left px-4 py-2.5 font-medium text-xs uppercase tracking-wide text-muted-foreground';

const DISABLED_BY_ADMIN = {
  title: 'Access tokens are disabled by the admin',
  text: 'You cannot create tokens, and existing tokens are rejected.',
};
const UNAVAILABLE: Record<
  Exclude<PatAvailabilityState, 'available'>,
  { title: string; text: string }
> = {
  disabled_by_env: DISABLED_BY_ADMIN,
  disabled: DISABLED_BY_ADMIN,
  user_not_allowed: {
    title: 'Access tokens are not enabled for you',
    text: 'Ask an admin to enable them. Existing tokens work again once enabled, unless expired or revoked.',
  },
};

function RevokeButton({
  token,
  onRevoke,
}: {
  token: PersonalAccessToken;
  onRevoke: (token: PersonalAccessToken) => void;
}) {
  if (token.status === 'revoked') return null;
  return (
    <button
      type="button"
      className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
      title="Revoke"
      aria-label={`Revoke ${token.name}`}
      onClick={() => onRevoke(token)}
    >
      <Trash2 className="size-3.5" />
    </button>
  );
}

interface TokenListProps {
  tokens: PersonalAccessToken[];
  onRevoke: (token: PersonalAccessToken) => void;
}

function TokenTable({ tokens, onRevoke }: TokenListProps) {
  if (tokens.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">No access tokens yet.</p>
    );
  }
  return (
    <div className="border border-border rounded-md overflow-x-auto">
      <table className="w-full text-sm" data-testid="pat-table">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            <th className={HEAD_CELL}>Name</th>
            <th className={HEAD_CELL}>Created</th>
            <th className={HEAD_CELL}>Expires</th>
            <th className={HEAD_CELL}>Last used</th>
            <th className={HEAD_CELL}>Status</th>
            <th className="px-4 py-2.5" />
          </tr>
        </thead>
        <tbody>
          {tokens.map((token) => (
            <tr
              key={token.id}
              className="border-b border-border last:border-0 text-muted-foreground"
            >
              <td className="px-4 py-2.5 font-medium text-foreground break-words">
                {token.name}
              </td>
              <td className="px-4 py-2.5">{formatPatDate(token.createdAt)}</td>
              <td className="px-4 py-2.5">{formatPatDate(token.expiresAt)}</td>
              <td className="px-4 py-2.5">
                {formatPatDateTime(token.lastUsedAt)}
              </td>
              <td className="px-4 py-2.5">
                <PatStatusBadge status={token.status} />
              </td>
              <td className="px-4 py-2.5 text-right">
                <RevokeButton token={token} onRevoke={onRevoke} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The tokens while none of them works: only what is needed to recognise and revoke one. */
function RejectedTokenList({ tokens, onRevoke }: TokenListProps) {
  return (
    <ul className="flex flex-col gap-2 px-4" data-testid="pat-rejected-list">
      {tokens.map((token) => (
        <li key={token.id} className="flex items-center gap-4 text-sm">
          <span className="w-56 font-medium break-words">{token.name}</span>
          <span className="w-44 text-muted-foreground">
            {token.expiresAt === null
              ? 'Never expires'
              : `Expires ${formatPatDate(token.expiresAt)}`}
          </span>
          <PatStatusBadge status={token.status} />
          {token.status === 'active' && (
            <span className="text-xs text-muted-foreground">
              Rejected while access tokens are off
            </span>
          )}
          <span className="ml-auto">
            <RevokeButton token={token} onRevoke={onRevoke} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The user's personal access tokens. The page owns `revealed`, so a new token's value survives a
 * switch to another tab.
 */
export function AccessTokensTab({
  revealed,
  onReveal,
}: {
  revealed: CreatedPersonalAccessToken | null;
  onReveal: (token: CreatedPersonalAccessToken | null) => void;
}) {
  const queryClient = useQueryClient();
  const [revoking, setRevoking] = useState<PersonalAccessToken | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: TOKENS_KEY,
    queryFn: fetchPersonalAccessTokens,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: TOKENS_KEY });
  };
  const revoke = useMutation({
    mutationFn: revokePersonalAccessToken,
    onSuccess: (_, id) => {
      if (revealed?.id === id) onReveal(null);
    },
    onSettled: refresh,
  });

  if (isLoading) return <PageState message="Loading…" />;
  if (!data) return <PageState message="Error" variant="error" />;

  const { state, maxLifetimeDays } = data.availability;
  return (
    <div className="flex flex-col p-6 gap-4" data-testid="access-tokens-tab">
      {state === 'available' ? (
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <p className="text-muted-foreground">
            Read-only access to the Log Hub API as you. For scripts and agents,
            not for the hook.
          </p>
          <a
            href={`#${routes.apiReference}`}
            target="_blank"
            rel="noopener"
            data-testid="api-reference-link"
            className="font-medium text-primary hover:underline"
          >
            API reference (v1)
          </a>
        </div>
      ) : (
        <div
          data-testid="pat-unavailable"
          className="flex flex-col gap-1 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm"
        >
          <p className="font-medium text-amber-800">
            {UNAVAILABLE[state].title}
          </p>
          <p className="text-amber-900">{UNAVAILABLE[state].text}</p>
        </div>
      )}

      {revealed && (
        <SecretRevealBanner
          title="Save this token — it won't be shown again."
          value={revealed.token}
          testId="pat-revealed"
          valueTestId="pat-revealed-token"
          onDismiss={() => onReveal(null)}
        />
      )}

      {state === 'available' && (
        <CreateAccessTokenForm
          maxLifetimeDays={maxLifetimeDays}
          onCreated={onReveal}
          onSettled={refresh}
        />
      )}

      {revoke.isError && (
        <p className="text-sm text-destructive">
          Could not revoke the token. Please try again.
        </p>
      )}
      {state === 'available' ? (
        <TokenTable tokens={data.tokens} onRevoke={setRevoking} />
      ) : (
        <RejectedTokenList tokens={data.tokens} onRevoke={setRevoking} />
      )}

      <ConfirmDialog
        open={revoking !== null}
        header="Revoke access token"
        message={`"${revoking?.name ?? ''}" stops working at once and cannot be restored.`}
        confirmLabel="Revoke"
        destructive
        onConfirm={() => {
          if (revoking) revoke.mutate(revoking.id);
          setRevoking(null);
        }}
        onCancel={() => setRevoking(null)}
      />
    </div>
  );
}
