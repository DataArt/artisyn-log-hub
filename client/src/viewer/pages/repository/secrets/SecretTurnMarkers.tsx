import { KeyRound } from 'lucide-react';
import type {
  RepoExposure,
  SessionSecretFinding,
} from '../../../../models/secrets';
import { cn } from '../../../lib/cn';
import { SecretDiagnosisLine } from './SecretDiagnosis';
import { KeyCell, RuleExplainer } from './SecretExplain';
import { secretDiagnosis, transcriptLabelText } from './secret-ui';
import { SecretFindingActions, type SecretOkApi } from './SecretFindingActions';
import { useSecretLogMarkersContext } from './SecretLogMarkersContext';
import { isMcpLeak, SecretMcpCallCard } from './SecretMcpCallCard';

/**
 * One finding's marker: the diagnosis sentence first, "What is this?", the key in words (or the
 * key-file pattern) and both OK actions; `#line` and the raw ids only small and muted. Grey once OK.
 */
function SecretLineMarker({
  finding,
  repo,
  ok,
  focused,
}: {
  finding: SessionSecretFinding;
  repo: RepoExposure | null;
  ok: SecretOkApi;
  focused: boolean;
}) {
  return (
    <div
      data-testid="secret-line-marker"
      data-secret-finding={finding.findingKey}
      data-ok={finding.ok ? 'true' : 'false'}
      className={cn(
        'flex items-start gap-2 rounded-r border-l-4 px-2 py-1.5 text-xs',
        finding.ok
          ? 'border-l-slate-300 bg-slate-50 text-slate-600'
          : finding.severity === 'info' || finding.severity === 'low'
            ? 'border-l-sky-400 bg-sky-50/60 text-slate-800'
            : 'border-l-red-500 bg-red-50/70 text-red-900',
        focused && 'ring-2 ring-primary',
      )}
    >
      <KeyRound className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 flex-1 space-y-0.5">
        <SecretDiagnosisLine text={secretDiagnosis({ ...finding, repo })} />
        {finding.session?.subAgent && (
          <p
            className="text-[11px] font-medium"
            data-testid="secret-marker-inside"
          >
            Inside {transcriptLabelText(finding.session)} — expand its agent or
            workflow row in this turn to see the line.
          </p>
        )}
        <div
          className="flex flex-wrap items-center gap-x-2"
          data-testid="secret-mask-chip"
        >
          {finding.category === 'key-file' ? (
            <span>
              file name matches{' '}
              <code className="font-mono">{finding.mask}</code>
            </span>
          ) : finding.secretId !== null ? (
            <KeyCell
              mask={finding.mask}
              secretId={finding.secretId}
              places={1}
              context={finding.context}
            />
          ) : null}
        </div>
        <RuleExplainer
          ruleId={finding.ruleId}
          raw={`transcript line ${finding.line} · source ${finding.source}`}
        />
      </div>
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
            repo={markers.repo}
            focused={markers.focusedKey === f.findingKey}
          />
        ),
      )}
    </div>
  );
}
