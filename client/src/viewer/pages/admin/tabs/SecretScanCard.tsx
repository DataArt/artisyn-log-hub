import { useQuery } from '@tanstack/react-query';
import { fetchSecretScanStatus } from '../../../api';
import { DateTime } from '../../../components/DateTime';
import { Card } from './system-card';

const LINE = 'mt-1 text-sm font-bold text-foreground';

/**
 * Admin System tab card for the background secret scan (KB `secret-audit.md` › Admin status).
 * Counts only: the admin role sees no user, session or finding detail. Polls like the rest of
 * the tab; an older server without the route shows "not available".
 */
export function SecretScanCard() {
  const { data, isError } = useQuery({
    queryKey: ['admin', 'secret-scan'],
    queryFn: fetchSecretScanStatus,
    refetchInterval: 10_000,
    retry: false,
  });

  if (isError) {
    return (
      <Card label="Secret scan" testId="secret-scan-card">
        <div className="mt-2 text-sm text-muted-foreground">Not available</div>
      </Card>
    );
  }
  if (!data) {
    return (
      <Card label="Secret scan" testId="secret-scan-card">
        <div className="mt-2 text-sm text-muted-foreground">Loading…</div>
      </Card>
    );
  }

  const { transcripts: t, findings, errors } = data;
  const queued = t.pending + t.notQueued;
  const pct = t.total === 0 ? 100 : Math.floor((t.scanned / t.total) * 100);

  return (
    <Card label="Secret scan" testId="secret-scan-card">
      <div
        className="mt-2 text-sm font-bold text-foreground"
        data-testid="secret-scan-progress"
      >
        {queued === 0 ? 'Up to date' : 'Scanning'} ·{' '}
        {t.scanned.toLocaleString()} / {t.total.toLocaleString()} transcripts (
        {pct}%)
      </div>
      <div className="mt-2 h-1.5 w-full rounded bg-muted">
        <div
          className="h-1.5 rounded bg-primary"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className={LINE} data-testid="secret-scan-queue">
        {t.pending.toLocaleString()} pending · {t.notQueued.toLocaleString()}{' '}
        not queued yet
      </div>
      <div
        className={t.failing > 0 ? `${LINE} text-red-500` : LINE}
        data-testid="secret-scan-failing"
      >
        {t.failing} failing
        {errors.length > 0 &&
          ` (${errors.map((e) => `${e.errorClass} × ${e.transcripts}`).join(', ')})`}
      </div>
      <div className={LINE} data-testid="secret-scan-findings">
        {findings.total.toLocaleString()} findings in{' '}
        {findings.sessions.toLocaleString()} sessions
      </div>
      <div className={LINE} data-testid="secret-scan-last">
        Rule set v{data.ruleSetVersion} · last scan{' '}
        <DateTime value={data.lastScannedAt} />
      </div>
      <div
        className="mt-1 text-xs text-muted-foreground"
        title="Set by SECRET_SCAN_INTERVAL_MS and SECRET_SCAN_BATCH"
      >
        Every {Math.round(data.intervalMs / 1000)} s, {data.batch} transcripts
        per pass
      </div>
    </Card>
  );
}
