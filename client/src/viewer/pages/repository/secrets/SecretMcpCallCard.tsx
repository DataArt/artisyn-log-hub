import type { ReactNode } from 'react';
import { KeyRound, TriangleAlert } from 'lucide-react';
import type { SessionSecretFinding } from '../../../../models/secrets';
import { cn } from '../../../lib/cn';
import { MaskText, SeverityChip, SourceChip } from './SecretChips';
import {
  SecretFindingActions,
  SecretOkChip,
  type SecretOkApi,
} from './SecretFindingActions';
import { mcpToolOf } from './secret-ui';

/** A finding whose value went into an MCP tool call (FR-17c). */
export function isMcpLeak(f: { source: string }): boolean {
  return f.source === 'into:mcp';
}

/** The FR-17c explanation: the value left Claude Code for that server. Mask only, no value. */
export function McpLeakExplanation({
  finding,
}: {
  finding: SessionSecretFinding;
}) {
  const server = finding.mcpServer ?? 'unknown';
  const tool = mcpToolOf(finding.toolName);
  return (
    <div
      className="flex items-start gap-1.5 text-xs"
      data-testid="secret-mcp-explanation"
    >
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
      <div className="space-y-0.5">
        <p>
          This call sent a secret to the MCP server{' '}
          <span className="font-mono font-medium">“{server}”</span>
          {tool && (
            <>
              {' '}
              (tool <span className="font-mono">{tool}</span>)
            </>
          )}
          .
        </p>
        <p>
          The value left Claude Code: the server and whatever it writes to may
          log or store it.
        </p>
        <p>
          Rotate the key unless the server and its storage are fully under your
          control.
        </p>
      </div>
    </div>
  );
}

interface Props {
  finding: SessionSecretFinding;
  ok: SecretOkApi;
  /** Extra links shown after the actions (e.g. "Logs · line N ↗"). */
  extra?: ReactNode;
}

/**
 * The red card of an `into:mcp` finding (FR-17c, wireframe `secret-audit-mcp-call.svg`): server
 * and tool, severity, rule and mask, the explanation and both OK actions. Once marked OK it turns
 * grey with an OK chip and the explanation folds under "why".
 */
export function SecretMcpCallCard({ finding, ok, extra }: Props) {
  const server = finding.mcpServer ?? 'unknown';
  const tool = mcpToolOf(finding.toolName);
  return (
    <div
      data-testid="secret-mcp-card"
      data-ok={finding.ok ? 'true' : 'false'}
      data-secret-finding={finding.findingKey}
      className={cn(
        'space-y-1.5 rounded-md border px-3 py-2',
        finding.ok
          ? 'border-slate-200 bg-slate-50 text-slate-600'
          : 'border-red-300 bg-red-50 text-red-800',
      )}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <KeyRound className="size-4 shrink-0" />
        <span className="font-medium">Secret sent to MCP server</span>
        <span className="font-mono text-xs">
          {server}
          {tool && ` › ${tool}`}
        </span>
        {finding.ok && <SecretOkChip />}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <SeverityChip severity={finding.severity} />
        <SourceChip source={finding.source} />
        <span className="text-xs">{finding.ruleId}</span>
        <MaskText mask={finding.mask} />
        <span className="text-xs opacity-75">line {finding.line}</span>
      </div>
      {finding.ok ? (
        <details className="text-xs">
          <summary className="cursor-pointer select-none">why</summary>
          <div className="mt-1">
            <McpLeakExplanation finding={finding} />
          </div>
        </details>
      ) : (
        <McpLeakExplanation finding={finding} />
      )}
      {(!finding.ok || extra) && (
        <div className="flex flex-wrap items-center gap-2">
          {!finding.ok && <SecretFindingActions finding={finding} ok={ok} />}
          {extra}
        </div>
      )}
    </div>
  );
}
