import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { M2mActionInfo, M2mAdminState } from '../../../../models/m2m';
import { setM2mEnabled } from '../../../api';
import { M2M_STATE_KEY } from '../../../hooks/useM2mAdminState';
import { cn } from '../../../lib/cn';
import { ConfirmDialog } from '../../../ui/confirm-dialog';
import { Switch } from '../../../ui/switch';
import { M2mLogTable } from './M2mLogTable';
import { M2M_LOG_KEY } from './m2m-log-query';
import { Card } from './system-card';

/** "Create team" → "create team", for a list inside a sentence. */
function lowerFirst(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}

function groupActions(actions: M2mActionInfo[]): [string, string][] {
  const groups = new Map<string, string[]>();
  for (const { group, label } of actions) {
    groups.set(group, [...(groups.get(group) ?? []), lowerFirst(label)]);
  }
  return [...groups].map(([group, labels]) => [group, labels.join(', ')]);
}

function SwitchCard({
  enabled,
  onSwitched,
}: {
  enabled: boolean;
  onSwitched: () => void;
}) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  const mutation = useMutation({
    mutationFn: setM2mEnabled,
    onSuccess: async (state) => {
      // A state request that started before the change must not bring the old value back.
      await queryClient.cancelQueries({ queryKey: M2M_STATE_KEY });
      queryClient.setQueryData(M2M_STATE_KEY, state);
      onSwitched();
      await queryClient.invalidateQueries({ queryKey: M2M_LOG_KEY });
    },
    onError: () => queryClient.invalidateQueries({ queryKey: M2M_STATE_KEY }),
  });

  return (
    <Card label="M2M API" testId="m2m-switch-card">
      <div className="mt-2 flex items-center gap-2.5">
        <Switch
          checked={enabled}
          disabled={mutation.isPending}
          onCheckedChange={(next) => {
            if (next) mutation.mutate(true);
            else setConfirming(true);
          }}
          aria-label="M2M API"
          data-testid="m2m-switch"
        />
        <span
          className={cn(
            'text-lg font-bold',
            enabled ? 'text-emerald-600' : 'text-foreground',
          )}
          data-testid="m2m-switch-state"
        >
          {enabled ? 'On' : 'Off'}
        </span>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {enabled
          ? 'An external platform can configure this installation with the token.'
          : 'Every M2M call is refused as "disabled by the admin" and logged.'}
      </p>
      {mutation.isError && (
        <p className="mt-1 text-xs text-destructive" role="alert">
          Could not change the switch
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        header="Turn off the M2M API?"
        message="The external platform can no longer configure this installation: every M2M call is refused until an admin turns the API on again."
        confirmLabel="Turn off"
        destructive
        onConfirm={() => {
          setConfirming(false);
          mutation.mutate(false);
        }}
        onCancel={() => setConfirming(false)}
      />
    </Card>
  );
}

/** Rendered only while a token is configured (see `AdminPage`). */
export function AdminM2mTab({ state }: { state: M2mAdminState }) {
  // A new key after each use of the switch: the log starts again at its newest page.
  const [switchCount, setSwitchCount] = useState(0);
  const several = state.tokenIds.length > 1;

  return (
    <div className="flex flex-col gap-4 p-4" data-testid="admin-m2m">
      <div className="grid gap-4 md:grid-cols-2">
        <SwitchCard
          enabled={state.enabled}
          onSwitched={() => setSwitchCount((n) => n + 1)}
        />
        <Card label={several ? 'Tokens' : 'Token'} testId="m2m-token-card">
          <div className="mt-2 flex flex-wrap gap-x-6 font-mono text-base font-semibold">
            {state.tokenIds.map((id) => (
              <span key={id}>id {id}</span>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Configured on the server.{' '}
            {several
              ? 'The tokens themselves are never stored or shown.'
              : 'The token itself is never stored or shown.'}
          </p>
        </Card>
      </div>
      <Card label="What the token can do" testId="m2m-actions-card">
        <dl className="mt-2 grid grid-cols-[minmax(6rem,10rem)_1fr] gap-x-4 gap-y-1.5 text-[13px]">
          {groupActions(state.actions).map(([group, labels]) => (
            <div key={group} className="contents">
              <dt className="font-semibold">{group}</dt>
              <dd className="text-foreground/80">{labels}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <M2mLogTable key={switchCount} actions={state.actions} />
    </div>
  );
}
