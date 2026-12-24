import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { PatAdminSettings } from '../../../../../models/personal-access-tokens';
import { fetchPatSettings, updatePatSettings } from '../../../../api';
import { Button } from '../../../../ui/button';
import { Input } from '../../../../ui/input';
import { Switch } from '../../../../ui/switch';
import { ADMIN_PAT_KEY } from './pat-queries';

const SETTINGS_KEY = [...ADMIN_PAT_KEY, 'settings'];

function switchHints({ enabled, forcedOffByEnv }: PatAdminSettings): string[] {
  if (forcedOffByEnv) {
    return [
      'Forced off by a server environment variable (PAT_ENABLED). Remove it and restart the server to change this here.',
    ];
  }
  if (!enabled) return ['Off by default. No one can create or use a token.'];
  return [
    'Off by default. Each user must also be allowed in the Users tab.',
    'Turning this off rejects every token; it does not revoke them.',
  ];
}

/** Days from the text of the field, null = no maximum, undefined = not valid. */
function parseMaxLifetime(
  text: string,
  envMax: number | null,
): number | null | undefined {
  const value = text.trim();
  if (value === '') return envMax === null ? null : undefined;
  const days = /^\d+$/.test(value) ? Number(value) : 0;
  const valid =
    Number.isSafeInteger(days) && days >= 1 && days <= (envMax ?? Infinity);
  return valid ? days : undefined;
}

function SettingsForm({ settings }: { settings: PatAdminSettings }) {
  const queryClient = useQueryClient();
  /** Null = the admin has not changed the field. */
  const [draft, setDraft] = useState<string | null>(null);
  const { enabled, maxLifetimeDays, envMaxLifetimeDays: envMax } = settings;

  const save = useMutation({
    mutationFn: updatePatSettings,
    onSuccess: async (saved) => {
      // A request that started before the change must not bring the old value back.
      await queryClient.cancelQueries({ queryKey: SETTINGS_KEY });
      queryClient.setQueryData(SETTINGS_KEY, saved);
    },
    // The maximum also changes the expiry and the status of the listed tokens.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ADMIN_PAT_KEY }),
  });

  const text = draft ?? String(maxLifetimeDays ?? '');
  const days = parseMaxLifetime(text, envMax);
  const invalid = days === undefined;

  return (
    <div
      className="flex max-w-5xl flex-wrap items-start justify-between gap-x-10 gap-y-4 rounded-md border border-border p-4"
      data-testid="pat-settings"
    >
      <div className="flex items-start gap-3">
        <Switch
          id="pat-enabled"
          className="mt-0.5"
          checked={enabled}
          disabled={settings.forcedOffByEnv || save.isPending}
          onCheckedChange={(next) =>
            save.mutate({ enabled: next, maxLifetimeDays })
          }
          data-testid="pat-enabled-switch"
        />
        <div className="flex flex-col gap-1">
          <label htmlFor="pat-enabled" className="text-sm font-medium">
            Allow personal access tokens on this server
          </label>
          {switchHints(settings).map((hint) => (
            <p key={hint} className="text-xs text-muted-foreground">
              {hint}
            </p>
          ))}
        </div>
      </div>
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (days === undefined) return;
          save.mutate(
            { enabled, maxLifetimeDays: days },
            { onSuccess: () => setDraft(null) },
          );
        }}
      >
        <label htmlFor="pat-max-lifetime" className="text-xs font-medium">
          Maximum lifetime, days
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="pat-max-lifetime"
            className="w-36"
            inputMode="numeric"
            autoComplete="off"
            value={text}
            disabled={save.isPending}
            onChange={(e) => setDraft(e.target.value)}
            aria-invalid={invalid}
            aria-describedby="pat-max-lifetime-hint"
            data-testid="pat-max-lifetime"
          />
          <Button
            type="submit"
            variant="outline"
            disabled={invalid || days === maxLifetimeDays || save.isPending}
            data-testid="pat-max-lifetime-save"
          >
            Save
          </Button>
        </div>
        <p
          id="pat-max-lifetime-hint"
          className={
            invalid
              ? 'text-xs text-destructive'
              : 'text-xs text-muted-foreground'
          }
        >
          {envMax === null
            ? invalid
              ? 'Enter a whole number of days, or leave empty for no maximum'
              : 'Empty means no maximum'
            : `From 1 to ${envMax}, the limit set by the server environment`}
        </p>
      </form>
      {save.isError && (
        <p className="w-full text-xs text-destructive" role="alert">
          {save.error.message || 'Could not save the settings'}
        </p>
      )}
    </div>
  );
}

/** The server-wide switch and the maximum lifetime of personal access tokens. */
export function PatSettingsCard() {
  const { data, isError } = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: fetchPatSettings,
  });
  if (data) return <SettingsForm settings={data} />;
  return isError ? (
    <p className="text-sm text-destructive">Could not load the settings</p>
  ) : (
    <p className="text-sm text-muted-foreground">Loading…</p>
  );
}
