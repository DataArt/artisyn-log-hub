import { KeyRound } from 'lucide-react';
import type { SessionSecretFinding } from '../../../../models/secrets';
import { cn } from '../../../lib/cn';
import { MaskText, SourceChip } from './SecretChips';
import { SecretFindingActions, type SecretOkApi } from './SecretFindingActions';
import { useSecretLogMarkersContext } from './SecretLogMarkersContext';
import { isMcpLeak, SecretMcpCallCard } from './SecretMcpCallCard';

function toolDetail(f: SessionSecretFinding): string | null {
  return f.mcpServer ?? f.toolName;
}

/** One finding's marker: `#line`, source, rule and mask chip, both OK actions; grey once OK. */
function SecretLineMarker({
  finding,
  ok,
  focused,
}: {
  finding: SessionSecretFinding;
  ok: SecretOkApi;
  focused: boolean;
}) {
  return (
    <div
      data-testid="secret-line-marker"
      data-secret-finding={finding.findingKey}
      data-ok={finding.ok ? 'true' : 'false'}
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-r border-l-4 px-2 py-1 text-xs',
        finding.ok
          ? 'border-l-slate-300 bg-slate-50 text-slate-600'
          : 'border-l-red-500 bg-red-50/70 text-red-800',
        focused && 'ring-2 ring-primary',
      )}
    >
      <KeyRound className="size-3.5 shrink-0" />
      <span className="font-mono">#{finding.line}</span>
      <SourceChip source={finding.source} detail={toolDetail(finding)} />
      <span>{finding.ruleId}</span>
      <span
        className="rounded bg-background px-1.5 py-0.5 ring-1 ring-border"
        data-testid="secret-mask-chip"
      >
        <MaskText mask={finding.mask} />
      </span>
      {finding.location && (
        <span className="break-all font-mono opacity-75">
          {finding.location}
        </span>
      )}
      <SecretFindingActions finding={finding} ok={ok} />
    </div>
  );
}

/**
 * The secret markers of one rendered turn (FR-17): one marker per finding whose line the turn
 * holds (its prompt, its tool calls, or a sub-agent it started), the red MCP card for an
 * `into:mcp` one (FR-17c). Nothing outside the owner's Logs tab.
 */
export function SecretTurnMarkers({ turnIndex }: { turnIndex: number }) {
  const markers = useSecretLogMarkersContext();
  const list = markers?.byTurn.get(turnIndex);
  if (!markers || !list || list.length === 0) return null;
  return (
    <div
      className="mt-2 flex flex-col gap-1.5"
      data-testid="secret-turn-markers"
    >
      {list.map((f) =>
        isMcpLeak(f) ? (
          <div
            key={f.findingKey}
            className={cn(
              'rounded-md',
              markers.focusedKey === f.findingKey && 'ring-2 ring-primary',
            )}
          >
            <SecretMcpCallCard finding={f} ok={markers.ok} />
          </div>
        ) : (
          <SecretLineMarker
            key={f.findingKey}
            finding={f}
            ok={markers.ok}
            focused={markers.focusedKey === f.findingKey}
          />
        ),
      )}
    </div>
  );
}
