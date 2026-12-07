import type {
  SecretKeyFilesResponse,
  SecretReportSecret,
} from '../../../../models/secrets';
import { cn } from '../../../lib/cn';
import type { SecretSubTab } from './secret-ui';

function Tile({
  label,
  value,
  hint,
  tone,
  onClick,
  testId,
}: {
  label: string;
  value: number | string;
  hint: string;
  tone: 'red' | 'amber' | 'slate' | 'sky';
  onClick?: () => void;
  testId: string;
}) {
  const toneClass = {
    red: 'text-red-700',
    amber: 'text-amber-700',
    slate: 'text-slate-700',
    sky: 'text-sky-700',
  }[tone];
  const body = (
    <>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn('text-xl font-semibold tabular-nums', toneClass)}>
        {value}
      </div>
      <div className="text-[11px] text-muted-foreground">{hint}</div>
    </>
  );
  const cls =
    'min-w-36 max-w-56 rounded-md border border-border bg-background px-3 py-2 text-left';
  return onClick ? (
    <button
      type="button"
      className={cn(cls, 'hover:bg-accent/40')}
      onClick={onClick}
      data-testid={testId}
    >
      {body}
    </button>
  ) : (
    <div className={cls} data-testid={testId}>
      {body}
    </div>
  );
}

/** How far a row's value went, the furthest of its sources: each row is in exactly one group. */
export type SecretReach = 'into' | 'prompt' | 'out' | 'other';

export function secretReachOf(s: SecretReportSecret): SecretReach {
  if (s.sources.some((x) => x.startsWith('into:'))) return 'into';
  if (s.sources.includes('prompt')) return 'prompt';
  if (s.sources.some((x) => x.startsWith('out-of:') || x === 'file-read'))
    return 'out';
  return 'other';
}

/**
 * The summary of repo Secrets › Findings: one line with the totals (rows, critical rows, key
 * files), then tiles that split the rows by how far the value went — the furthest of its sources,
 * so every row is in exactly one tile and the tiles add up to the row count — plus the key files
 * of the Key files tab as a separate tile.
 */
export function SecretTiles({
  secrets,
  keyFiles,
  onSubTab,
}: {
  secrets: readonly SecretReportSecret[];
  keyFiles: SecretKeyFilesResponse | undefined;
  onSubTab: (tab: SecretSubTab) => void;
}) {
  const openKeyFiles = keyFiles?.files.filter((f) => !f.ok) ?? [];
  const criticalKeyFiles = openKeyFiles.filter(
    (f) => f.severity === 'critical',
  ).length;
  const by = (r: SecretReach) =>
    secrets.filter((s) => secretReachOf(s) === r).length;
  const critical = secrets.filter((s) => s.severity === 'critical').length;
  return (
    <div className="flex flex-col gap-2" data-testid="secrets-tiles">
      <p className="text-xs text-muted-foreground" data-testid="secrets-totals">
        {secrets.length} {secrets.length === 1 ? 'secret' : 'secrets'} in the
        table ({critical} critical) · {keyFiles ? openKeyFiles.length : '…'} key{' '}
        {openKeyFiles.length === 1 ? 'file' : 'files'} in git
        {criticalKeyFiles > 0 && ` (${criticalKeyFiles} critical)`}. Each secret
        is counted once, by how far its value went.
      </p>
      <div className="flex flex-wrap gap-2">
        <Tile
          label="Sent into a tool"
          value={by('into')}
          hint="the value left Claude Code: shell, MCP, file write, web"
          tone="red"
          testId="secrets-tile-into"
        />
        <Tile
          label="Typed into a prompt"
          value={by('prompt')}
          hint="in the model's context, not sent on"
          tone="red"
          testId="secrets-tile-prompt"
        />
        <Tile
          label="Came back from a tool or file"
          value={by('out')}
          hint="in a command's output, an MCP answer, a file Claude read"
          tone="amber"
          testId="secrets-tile-out"
        />
        <Tile
          label="Elsewhere in the transcript"
          value={by('other')}
          hint="Claude's reply, context Claude Code added"
          tone="slate"
          testId="secrets-tile-other"
        />
        <Tile
          label="Key files in git"
          value={keyFiles ? openKeyFiles.length : '…'}
          hint={
            criticalKeyFiles > 0
              ? `${criticalKeyFiles} critical — the next push sends them`
              : 'separate list: see the Key files tab'
          }
          tone={criticalKeyFiles > 0 ? 'red' : 'amber'}
          testId="secrets-tile-key-files"
          onClick={() => onSubTab('key-files')}
        />
      </div>
    </div>
  );
}
