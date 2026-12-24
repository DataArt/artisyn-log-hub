import type { PatStatus } from '../../models/personal-access-tokens';
import { Badge } from '../ui/badge';

const STATUS_CLASS: Record<PatStatus, string> = {
  active: 'border-emerald-300 bg-emerald-50 text-emerald-700',
  expired: 'border-border bg-muted text-muted-foreground',
  revoked: 'border-red-300 bg-red-50 text-red-700',
};

export function PatStatusBadge({ status }: { status: PatStatus }) {
  return (
    <Badge variant="outline" className={STATUS_CLASS[status]}>
      {status}
    </Badge>
  );
}
