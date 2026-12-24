const DAY_MS = 86_400_000;
/** The latest day a date input and the server both accept. */
const LAST_DAY = new Date(9999, 11, 31).getTime();

/** `yyyy-mm-dd` of the local day, the value format of a date input. */
function dayValue(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The first and last expiry day a new token can have, as date input values. */
export function expiryDayRange(
  maxLifetimeDays: number | null,
  now: Date = new Date(),
): { min: string; max: string } {
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const latest =
    maxLifetimeDays === null
      ? LAST_DAY
      : Math.min(now.getTime() + maxLifetimeDays * DAY_MS, LAST_DAY);
  return { min: dayValue(tomorrow), max: dayValue(new Date(latest)) };
}

/**
 * The instant sent for a chosen day: its local midnight. It is never later than now plus the
 * maximum lifetime, because that instant lies inside the last day offered.
 */
export function expiryInstant(day: string): string {
  return new Date(`${day}T00:00:00`).toISOString();
}

export function formatPatDate(iso: string | null): string {
  if (iso === null) return 'Never';
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatPatDateTime(iso: string | null): string {
  if (iso === null) return 'Never';
  const time = new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${formatPatDate(iso)} ${time}`;
}
