import type { SessionSecretFinding } from '../../../../models/secrets';
import { OkButton } from './SecretChips';
import type { useSecretOkActions } from './useSecretOkActions';

export type SecretOkApi = ReturnType<typeof useSecretOkActions>;

/** The grey "OK" chip of a finding marked OK. */
export function SecretOkChip() {
  return (
    <span
      className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600 ring-1 ring-slate-200"
      data-testid="secret-ok-chip"
    >
      OK
    </span>
  );
}

/**
 * Both OK actions of one session finding (FR-15): "OK, this finding" and "OK, this secret" — or
 * "OK, this file always" for a finding with no value (a secret file read, a key file). A finding
 * already marked OK shows the grey OK chip instead; undo lives on the Marked OK page (FR-16).
 */
export function SecretFindingActions({
  finding,
  ok,
}: {
  finding: SessionSecretFinding;
  ok: SecretOkApi;
}) {
  if (finding.ok) return <SecretOkChip />;
  const secretId = finding.secretId;
  const filePath =
    secretId === null ? (finding.filePath ?? finding.location) : null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <OkButton
        label="OK, this finding"
        testId="secret-ok-finding"
        disabled={ok.pending}
        onClick={() =>
          ok.markOk({ scope: 'finding', findingKey: finding.findingKey })
        }
      />
      {secretId !== null ? (
        <OkButton
          label="OK, this secret"
          testId="secret-ok-secret"
          disabled={ok.pending}
          onClick={() => ok.markOk({ scope: 'secret', secretId })}
        />
      ) : filePath ? (
        <OkButton
          label="OK, this file always"
          testId="secret-ok-file"
          disabled={ok.pending}
          onClick={() => ok.markOk({ scope: 'file', filePath })}
        />
      ) : null}
    </div>
  );
}
