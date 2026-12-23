import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { CreatedPersonalAccessToken } from '../../../models/personal-access-tokens';
import { createPersonalAccessToken } from '../../api';
import { Button } from '../../ui/button';
import { expiryDayRange, expiryInstant } from './pat-expiry';

const INPUT_CLASS =
  'border border-border rounded px-3 py-1.5 text-sm bg-background focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50';
const LABEL_CLASS = 'text-xs font-medium text-muted-foreground';

/** Every token gets an expiry day, or an explicit "No expiry" where the server has no maximum. */
export function CreateAccessTokenForm({
  maxLifetimeDays,
  onCreated,
  onSettled,
}: {
  maxLifetimeDays: number | null;
  onCreated: (token: CreatedPersonalAccessToken) => void;
  /** After a refusal too: it can mean that an admin has just changed the settings. */
  onSettled: () => void;
}) {
  const nameId = useId();
  const expiryId = useId();
  const [name, setName] = useState('');
  const [day, setDay] = useState('');
  const [noExpiryChecked, setNoExpiryChecked] = useState(false);
  const noExpiry = noExpiryChecked && maxLifetimeDays === null;
  const range = expiryDayRange(maxLifetimeDays);

  const create = useMutation({
    mutationFn: () =>
      createPersonalAccessToken(
        name.trim(),
        noExpiry ? null : expiryInstant(day),
      ),
    onSuccess: (token) => {
      onCreated(token);
      setName('');
      setDay('');
      setNoExpiryChecked(false);
    },
    onSettled,
  });

  return (
    <form
      className="flex flex-col gap-2 p-4 border border-border rounded-md bg-card"
      data-testid="pat-create-form"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex flex-col gap-1 flex-1 min-w-48">
          <label htmlFor={nameId} className={LABEL_CLASS}>
            Token name
          </label>
          <input
            id={nameId}
            className={INPUT_CLASS}
            placeholder="e.g. Weekly cost report"
            maxLength={255}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1 w-44">
          <label htmlFor={expiryId} className={LABEL_CLASS}>
            Expires
          </label>
          <input
            id={expiryId}
            type="date"
            className={INPUT_CLASS}
            min={range.min}
            max={range.max}
            disabled={noExpiry}
            value={noExpiry ? '' : day}
            onChange={(e) => setDay(e.target.value)}
          />
          {maxLifetimeDays === null ? (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={noExpiryChecked}
                onChange={(e) => setNoExpiryChecked(e.target.checked)}
              />
              No expiry
            </label>
          ) : (
            <p className="text-xs text-muted-foreground">
              Maximum lifetime: {maxLifetimeDays}{' '}
              {maxLifetimeDays === 1 ? 'day' : 'days'}
            </p>
          )}
        </div>
        <Button
          type="submit"
          size="sm"
          className="mt-5"
          disabled={
            create.isPending || !name.trim() || (!noExpiry && day === '')
          }
        >
          Create
        </Button>
      </div>
      {create.isError && (
        <p className="text-xs text-destructive">
          {create.error.message || 'Failed to create the token'}
        </p>
      )}
    </form>
  );
}
