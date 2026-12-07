import { RotateCcw } from 'lucide-react';
import type { SecretOkMarkRow } from '../../../../models/secrets';
import { MaskText } from './SecretChips';
import { formatSecretTime, stripLocalPaths } from './secret-ui';
import { ruleInfo } from './secret-rule-info';
import type { useSecretOkActions } from './useSecretOkActions';

const SCOPE_LABEL: Record<SecretOkMarkRow['scope'], string> = {
  secret: 'this secret · all findings',
  finding: 'this finding',
  file: 'this file · always',
};

/**
 * Repo Secrets › Marked OK (FR-16, wireframe `secret-audit-marked-ok.svg`): everything the caller
 * marked OK in this repository, with scope, time and an Undo that puts it back at once.
 */
export function SecretMarkedOkView({
  marks,
  ok,
}: {
  marks: SecretOkMarkRow[];
  ok: ReturnType<typeof useSecretOkActions>;
}) {
  return (
    <div className="flex flex-col gap-3" data-testid="secrets-marked-ok">
      {marks.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing is marked OK in this repository.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-2 font-normal">Rule</th>
                <th className="py-1 pr-2 font-normal">Which value / file</th>
                <th className="py-1 pr-2 font-normal">Scope</th>
                <th className="py-1 pr-2 font-normal">Marked</th>
                <th className="py-1 pr-2 text-right font-normal">Sessions</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {marks.map((m) => (
                <tr
                  key={m.id}
                  className="border-t border-border"
                  data-testid="secret-ok-mark"
                  data-scope={m.scope}
                >
                  <td className="py-1.5 pr-2">
                    {m.ruleId ? (
                      <span title={`rule ${m.ruleId}`}>
                        {ruleInfo(m.ruleId).title}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-2">
                    {m.scope === 'file' && m.filePath ? (
                      <span className="font-mono text-xs">
                        {stripLocalPaths(m.filePath)}
                      </span>
                    ) : m.findingFilePath && m.ruleId === 'key-file' ? (
                      <span className="font-mono text-xs">
                        {stripLocalPaths(m.findingFilePath)}
                      </span>
                    ) : m.mask ? (
                      <MaskText mask={m.mask} />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-2 text-xs">
                    {SCOPE_LABEL[m.scope]}
                  </td>
                  <td className="py-1.5 pr-2 text-xs whitespace-nowrap">
                    {formatSecretTime(m.createdAt)}
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">
                    {m.sessions}
                  </td>
                  <td className="py-1.5 pr-1 text-right">
                    <button
                      type="button"
                      data-testid="secret-ok-undo"
                      disabled={ok.pending}
                      onClick={() => ok.undo(m.id)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs ring-1 ring-border hover:bg-accent disabled:opacity-50"
                    >
                      <RotateCcw className="size-3" />
                      Undo
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ok.error && (
        <p className="text-xs text-destructive">Error: the undo failed.</p>
      )}
      <p className="max-w-4xl text-[11px] text-muted-foreground">
        "This secret" = every place this same value appears, also future ones in
        the same sources; "this finding" = one place. A new source for an OK
        secret re-opens it on Findings. Undo puts the item back immediately.
      </p>
    </div>
  );
}
