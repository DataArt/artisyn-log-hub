import { Fragment, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronRight } from 'lucide-react';
import type {
  SecretOccurrence,
  SecretReportSecret,
} from '../../../../models/secrets';
import { OkButton, SeverityChip, SourceChip } from './SecretChips';
import { FirstSeenLink, KeyCell, RuleExplainer } from './SecretExplain';
import { SecretDiagnosisLine } from './SecretDiagnosis';
import {
  occurrenceDetail,
  SecretOccurrencesTable,
} from './SecretOccurrencesTable';
import {
  formatSecretTime,
  repoDisplayOf,
  secretDiagnosis,
  severityReason,
} from './secret-ui';

interface Props {
  secret: SecretReportSecret;
  repoId: number;
  teamId?: number;
  okPending: boolean;
  onOkSecret: (secretId: string) => void;
  onOkFinding: (findingKey: string) => void;
  onOkFile: (filePath: string) => void;
  defaultOpen?: boolean;
}

/**
 * One secret of the report (one HMAC fingerprint, or one secret file for a value-less finding):
 * the plain-language diagnosis of its origin (and how far it travelled), the mask with its
 * context chip, the travel from origin to every source it reached, "OK, this secret" (or "OK,
 * this file always"), and its occurrences — only the caller's own.
 */
export function SecretRow({
  secret,
  repoId,
  teamId,
  okPending,
  onOkSecret,
  onOkFinding,
  onOkFile,
  defaultOpen = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const secretId = secret.secretId;
  const sessions = new Set(secret.occurrences.map((o) => o.sessionId)).size;
  const openOccurrences = secret.occurrences.filter((o) => !o.ok);
  const origin = secret.occurrences[0];
  // A value-less finding (secret file read) is grouped by path.
  const filePath =
    secret.secretId === null
      ? (origin?.filePath ?? origin?.location ?? null)
      : null;
  const firstBySource = new Map<string, SecretOccurrence>();
  for (const o of secret.occurrences)
    if (!firstBySource.has(o.source)) firstBySource.set(o.source, o);
  const context = secret.context ?? origin?.context ?? null;
  const diagnosis = origin
    ? secretDiagnosis(
        {
          ...origin,
          ruleId: secret.ruleId,
          category: secret.category,
          mask: secret.mask,
          context,
        },
        secret.occurrences.slice(1),
      )
    : null;

  return (
    <Fragment>
      <tr
        className="border-t border-border align-top"
        data-testid="secret-row"
        data-rule={secret.ruleId}
      >
        <td className="py-2 pl-2 pr-1">
          <button
            type="button"
            aria-label={open ? 'Collapse' : 'Expand'}
            onClick={() => setOpen((v) => !v)}
            className="rounded p-0.5 text-muted-foreground hover:bg-accent"
            data-testid="secret-row-toggle"
          >
            {open ? (
              <ChevronDown className="size-4" />
            ) : (
              <ChevronRight className="size-4" />
            )}
          </button>
        </td>
        <td className="py-2 pr-2">
          <SeverityChip
            severity={secret.severity}
            reason={severityReason({
              severity: secret.severity,
              source:
                secret.occurrences.find((o) => o.severity === secret.severity)
                  ?.source ?? secret.origin.source,
              category: secret.category,
              context,
            })}
          />
        </td>
        <td className="min-w-[22rem] py-2 pr-4">
          {diagnosis !== null && <SecretDiagnosisLine text={diagnosis} />}
          {origin?.seenAgain && (
            <FirstSeenLink first={origin.firstSeenElsewhere} />
          )}
          <RuleExplainer ruleId={secret.ruleId} />
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {secret.occurrences.length}{' '}
            {secret.occurrences.length === 1 ? 'finding' : 'findings'}
            {openOccurrences.length < secret.occurrences.length &&
              ` · ${secret.occurrences.length - openOccurrences.length} OK`}
          </div>
        </td>
        <td className="py-2 pr-2">
          {secret.secretId !== null ? (
            <KeyCell
              mask={secret.mask}
              secretId={secret.secretId}
              places={secret.occurrences.length}
              context={context}
            />
          ) : (
            <span className="text-xs text-muted-foreground">
              — (no value in transcript)
            </span>
          )}
        </td>
        <td className="py-2 pr-2">
          <div className="flex flex-wrap items-center gap-1">
            {secret.sources.map((s, i) => {
              const o = firstBySource.get(s);
              return (
                <Fragment key={s}>
                  {i > 0 && (
                    <ArrowRight className="size-3 text-muted-foreground" />
                  )}
                  <SourceChip
                    source={s}
                    detail={o ? occurrenceDetail(o) : null}
                  />
                </Fragment>
              );
            })}
          </div>
        </td>
        <td className="py-2 pr-2 text-right tabular-nums text-sm">
          {sessions}
        </td>
        <td
          className="py-2 pr-2 text-right tabular-nums text-sm"
          data-testid="secret-row-others"
          title="The same secret in other people's sessions: counts only"
        >
          {secret.others.people > 0
            ? `${secret.others.people} pers. · ${secret.others.sessions} sess.`
            : '—'}
        </td>
        <td className="py-2 pr-2 text-right">
          {secretId !== null ? (
            <OkButton
              label="OK, this secret"
              testId="secret-ok-secret"
              disabled={okPending}
              onClick={() => onOkSecret(secretId)}
            />
          ) : filePath !== null ? (
            <OkButton
              label="OK, this file always"
              testId="secret-ok-file"
              disabled={okPending}
              onClick={() => onOkFile(filePath)}
            />
          ) : null}
        </td>
      </tr>
      {open && (
        <tr className="bg-muted/30" data-testid="secret-occurrences">
          <td />
          <td colSpan={7} className="pb-3 pr-2">
            <div className="mb-1 text-xs text-muted-foreground">
              Occurrences of this secret in your sessions, oldest first — the
              first row is the origin.
            </div>
            {origin?.seenAgain && origin.firstSeenElsewhere && (
              <div
                className="mb-1 text-xs text-muted-foreground"
                data-testid="secret-also-seen"
              >
                Also seen before, outside this list:{' '}
                {repoDisplayOf(origin.firstSeenElsewhere.repoUrl)}
                {origin.firstSeenElsewhere.at &&
                  ` · ${formatSecretTime(origin.firstSeenElsewhere.at)}`}
                . <FirstSeenLink first={origin.firstSeenElsewhere} />
              </div>
            )}
            {secret.others.people > 0 && (
              <div className="mb-1 text-xs text-muted-foreground">
                Also in {secret.others.sessions} session
                {secret.others.sessions === 1 ? '' : 's'} of{' '}
                {secret.others.people} other{' '}
                {secret.others.people === 1 ? 'person' : 'people'} of your team
                (counts only).
              </div>
            )}
            <SecretOccurrencesTable
              occurrences={secret.occurrences}
              repoId={repoId}
              teamId={teamId}
              okPending={okPending}
              onOkFinding={onOkFinding}
            />
          </td>
        </tr>
      )}
    </Fragment>
  );
}
