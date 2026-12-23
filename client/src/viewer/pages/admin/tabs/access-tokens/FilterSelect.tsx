import { useQuery } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import { fetchAdminUsers } from '../../../../api';
import { cn } from '../../../../lib/cn';

export function FilterSelect({
  className,
  ...props
}: ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'max-w-72 rounded border border-border bg-background px-2 py-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

/** Picks one user of the server, or all of them (`undefined`). */
export function UserSelect({
  value,
  onChange,
}: {
  value: number | undefined;
  onChange: (userId: number | undefined) => void;
}) {
  const { data: users, isError } = useQuery({
    queryKey: ['admin-users'],
    queryFn: fetchAdminUsers,
  });
  const sorted = [...(users ?? [])].sort((a, b) =>
    a.email.localeCompare(b.email),
  );
  return (
    <>
      <FilterSelect
        aria-label="User"
        data-testid="admin-pat-user"
        value={value ?? ''}
        disabled={users === undefined}
        onChange={(e) =>
          onChange(e.target.value === '' ? undefined : Number(e.target.value))
        }
      >
        <option value="">All users</option>
        {sorted.map((user) => (
          <option key={user.id} value={user.id}>
            {user.email}
          </option>
        ))}
      </FilterSelect>
      {isError && users === undefined && (
        <span className="text-xs text-destructive">
          Could not load the users
        </span>
      )}
    </>
  );
}
