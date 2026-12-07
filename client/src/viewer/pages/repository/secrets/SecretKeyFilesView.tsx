import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import type { SecretKeyFilesResponse } from '../../../../models/secrets';
import { OkButton, SeverityChip } from './SecretChips';
import { SecretDiagnosisLine } from './SecretDiagnosis';
import { RuleExplainer } from './SecretExplain';
import { KEY_FILE_LEVEL_LABEL, keyFileSentence } from './secret-exposure-ui';
import {
  formatSecretTime,
  sessionHref,
  sessionLabelText,
  severityReason,
  type SecretSubTab,
} from './secret-ui';
import type { useSecretOkActions } from './useSecretOkActions';

const STATUS_LABEL: Record<string, string> = {
  A: 'staged (A)',
  M: 'changed (M)',
  AM: 'added to the index, then modified again (AM)',
  R: 'renamed (R)',
};

/**
 * Repo Secrets › Key files in git (FR-9, wireframe `secret-audit-key-files.svg`): key-looking
 * files seen staged or changed in the git status Claude Code saw, with "OK, this time" (that one
 * finding) and "OK, this file always" (the path in this repository).
 */
export function SecretKeyFilesView({
  data,
  repoId,
  teamId,
  ok,
  onSubTab,
}: {
  data: SecretKeyFilesResponse;
  repoId: number;
  teamId?: number;
  ok: ReturnType<typeof useSecretOkActions>;
  onSubTab: (tab: SecretSubTab) => void;
}) {
  const open = data.files.filter((f) => !f.ok);
  const okFiles = data.files.filter((f) => f.ok);

  return (
    <div className="flex flex-col gap-3" data-testid="secrets-key-files">
      <p className="text-xs text-muted-foreground">
        A file that looks like a key is added to git — it will go out with the
        next commit and push. Found from the git status Claude Code saw in the
        session.
      </p>

      {open.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No key files in git in your sessions.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] table-fixed text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-[4.5rem] py-1 pr-2 font-normal">Severity</th>
                <th className="py-1 pr-2 font-normal">File</th>
                <th className="w-[11rem] py-1 pr-2 font-normal">In git</th>
                <th className="w-[5.5rem] py-1 pr-2 font-normal">Looks like</th>
                <th className="w-[15%] py-1 pr-2 font-normal">
                  First seen in session
                </th>
                <th className="w-[8rem] py-1 pr-2 font-normal">
                  Still in git in
                </th>
                <th className="w-[9.5rem]" />
              </tr>
            </thead>
            <tbody>
              {open.map((f) => (
                <tr
                  key={`${f.repoDir ?? ''}|${f.path}`}
                  className="border-t border-border align-top"
                  data-testid="secret-key-file"
                  data-level={f.level}
                >
                  <td className="py-1.5 pr-2">
                    <SeverityChip
                      severity={f.severity ?? 'high'}
                      reason={severityReason({
                        severity: f.severity ?? 'high',
                        source: '',
                        category: 'key-file',
                      })}
                    />
                  </td>
                  <td className="min-w-[22rem] py-1.5 pr-4 text-xs">
                    <div className="font-mono">{f.path}</div>
                    <div className="mt-0.5">
                      <SecretDiagnosisLine
                        text={keyFileSentence({
                          path: f.path,
                          status: f.status,
                          level: f.level,
                          repo: data.repo,
                          repoDir: f.repoDir,
                        })}
                      />
                    </div>
                    <RuleExplainer
                      ruleId="key-file"
                      raw={`git status ${f.status}`}
                    />
                  </td>
                  <td
                    className="py-1.5 pr-2 text-xs"
                    data-testid="secret-key-file-in-git"
                  >
                    {STATUS_LABEL[f.status] ?? f.status}
                    {f.level && (
                      <div
                        className={
                          f.level === 'public' || f.level === 'remote'
                            ? 'font-medium text-red-700'
                            : 'text-muted-foreground'
                        }
                      >
                        {KEY_FILE_LEVEL_LABEL[f.level]}
                      </div>
                    )}
                  </td>
                  <td className="py-1.5 pr-2 text-xs">{f.looksLike}</td>
                  <td className="py-1.5 pr-2 text-xs [overflow-wrap:anywhere]">
                    {formatSecretTime(f.firstSeen.at).slice(0, 10)} ·{' '}
                    <Link
                      to={sessionHref(repoId, teamId, f.firstSeen.sessionId)}
                      className="inline-flex items-center gap-0.5 text-primary hover:underline"
                      title={`session ${f.firstSeen.sessionId}`}
                    >
                      {sessionLabelText(
                        f.firstSeen.sessionId,
                        f.firstSeen.session,
                      )}
                      <ExternalLink className="size-3" />
                    </Link>
                  </td>
                  <td className="py-1.5 pr-2 text-xs">
                    {f.sessions} {f.sessions === 1 ? 'session' : 'sessions'},
                    last {formatSecretTime(f.stillInGitIn.at).slice(0, 10)}
                  </td>
                  <td className="py-1.5 pr-1">
                    <div className="flex flex-col items-end gap-1.5">
                      <OkButton
                        label="OK, this time"
                        testId="secret-key-file-ok-time"
                        disabled={ok.pending}
                        onClick={() =>
                          ok.markOk({
                            scope: 'finding',
                            findingKey: f.findingKey,
                          })
                        }
                      />
                      <OkButton
                        label="OK, this file always"
                        testId="secret-key-file-ok-always"
                        disabled={ok.pending}
                        onClick={() =>
                          ok.markOk({ scope: 'file', filePath: f.path })
                        }
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {okFiles.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800 ring-1 ring-emerald-100"
          data-testid="secrets-key-files-ok-count"
        >
          <span>
            {okFiles.length} key {okFiles.length === 1 ? 'file' : 'files'}{' '}
            marked OK by you {okFiles.length === 1 ? 'is' : 'are'} not listed
            here (
            {okFiles
              .map((f) =>
                f.okElsewhere
                  ? `${f.path} — already marked OK in ${f.okElsewhere}`
                  : f.path,
              )
              .join(', ')}
            ).
          </span>
          <button
            type="button"
            className="font-medium underline-offset-2 hover:underline"
            onClick={() => onSubTab('ok')}
          >
            View marked OK →
          </button>
        </div>
      )}

      <div className="max-w-4xl space-y-1 text-[11px] text-muted-foreground">
        <p>
          Patterns: <span className="font-mono">{data.patterns.join(' ')}</span>
        </p>
        <p>
          "In git" = the git status letters: A = added to the index, not
          committed yet; M = committed earlier and modified; AM = added to the
          index, then modified again; R = renamed. Untracked and ignored files
          are not listed. A key file committed long ago and not changed since
          does not appear in git status, so it cannot be seen here.
        </p>
        <p>
          "OK, this time" = this one finding; it comes back if the file shows up
          in git again in a later session. "OK, this file always" = this path in
          this repository, now and in future sessions. Only the path and the git
          state are stored. Log Hub never opens the file; what Claude read in
          the session is still scanned.
        </p>
      </div>
    </div>
  );
}
