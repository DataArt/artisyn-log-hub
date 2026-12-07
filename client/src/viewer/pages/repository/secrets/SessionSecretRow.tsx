import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import type {
  RepoExposure,
  SessionSecretFinding,
} from '../../../../models/secrets';
import { SeverityChip } from './SecretChips';
import { FoundInCell, SecretDiagnosisLine } from './SecretDiagnosis';
import { FirstSeenLink, KeyCell, RuleExplainer } from './SecretExplain';
import { SecretFindingActions, type SecretOkApi } from './SecretFindingActions';
import { isMcpLeak, McpLeakExplanation } from './SecretMcpCallCard';
import { secretDiagnosis, secretLineHref, severityReason } from './secret-ui';

/** The session Secrets tab's column headers (shared with the table). */
export const SESSION_SECRET_COLUMNS = [
  'Severity',
  'What happened',
  'Which key (never the value)',
  'Found in',
  'Actions',
];

/** Column widths: "What happened" takes the rest of the row, the others stay compact. */
export const SESSION_SECRET_COLUMN_CLASS = [
  'w-[4.5rem]',
  '',
  'w-[22%]',
  'w-[17%]',
  'w-[9.5rem]',
];

/**
 * One session finding: the plain-language diagnosis first ("Atlassian Cloud API token (ATAT…9D,
 * 192 chars) came back from the Read of `pat.key`…"), "What is this?" for the rule, the key in
 * words with its ID, where it was found (base names only) and the OK actions. Raw ids (rule,
 * source, status letters) only small and muted inside "What is this?".
 */
export function SessionSecretRow({
  f,
  repo,
  sameKeyElsewhere,
  groupNote,
  repoId,
  teamId,
  ok,
}: {
  f: SessionSecretFinding;
  repo: RepoExposure | null;
  /** Other findings of this session with the same key ID. */
  sameKeyElsewhere: number;
  /** "×6 — the same git status in the session and its 5 sub-agents" for a grouped row. */
  groupNote?: string | null;
  repoId: number;
  teamId?: number;
  ok: SecretOkApi;
}) {
  const mcp = isMcpLeak(f);
  const keyFile = f.category === 'key-file';
  return (
    <Fragment>
      {mcp && (
        <tr className="border-t border-red-200 bg-red-50 text-red-800">
          <td colSpan={SESSION_SECRET_COLUMNS.length} className="px-2 pt-2">
            <McpLeakExplanation finding={f} />
          </td>
        </tr>
      )}
      <tr
        className={`border-t border-border align-top ${mcp ? 'bg-red-50 text-red-900' : ''}`}
        data-testid="session-secret-row"
        data-source={f.source}
        data-rule={f.ruleId}
      >
        <td className="px-2 py-1.5">
          <SeverityChip severity={f.severity} reason={severityReason(f)} />
        </td>
        <td className="py-1.5 pr-4">
          <SecretDiagnosisLine text={secretDiagnosis({ ...f, repo })} />
          {groupNote && (
            <p
              className="mt-0.5 text-xs font-medium text-muted-foreground"
              data-testid="secret-group-note"
            >
              {groupNote}
            </p>
          )}
          {f.seenAgain && <FirstSeenLink first={f.firstSeenElsewhere} />}
          <RuleExplainer
            ruleId={f.ruleId}
            raw={`source ${f.source}${keyFile && f.location ? ` · git status ${f.location}` : ''}`}
          />
        </td>
        <td className="py-1.5 pr-2">
          {keyFile ? (
            <span className="text-xs">
              file name matches the key-file pattern{' '}
              <code className="rounded bg-muted px-1 font-mono">{f.mask}</code>
              <span className="block text-[11px] text-muted-foreground">
                the file content is never read
              </span>
            </span>
          ) : f.secretId === null ? (
            <span className="text-xs text-muted-foreground">
              no value — only the file read is reported
            </span>
          ) : (
            <KeyCell
              mask={f.mask}
              secretId={f.secretId}
              places={sameKeyElsewhere + 1}
              context={f.context}
            />
          )}
        </td>
        <td className="py-1.5 pr-2 text-xs">
          <FoundInCell occurrence={f} category={f.category} />
          <Link
            to={secretLineHref(repoId, teamId, f)}
            data-testid="session-secret-line-link"
            className="mt-0.5 inline-block text-primary hover:underline"
          >
            Logs · line {f.line} ↗
          </Link>
        </td>
        <td className="py-1.5 pr-2">
          <SecretFindingActions finding={f} ok={ok} />
        </td>
      </tr>
    </Fragment>
  );
}
