/** FR-29: says that some keys are in the old, shorter format. They keep working. */
export function OldFormatKeysBanner({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <div
      data-testid="api-keys-old-format-banner"
      className="flex flex-col gap-1 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm max-w-4xl"
    >
      <p className="font-medium text-amber-800">
        {count === 1
          ? '1 key uses the old, shorter format'
          : `${count} keys use the old, shorter format`}
      </p>
      <p className="text-amber-900">They still work.</p>
    </div>
  );
}
