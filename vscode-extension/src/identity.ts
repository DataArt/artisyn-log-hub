import * as os from 'node:os';
import * as vscode from 'vscode';
import { emailPrefill } from './decisions.ts';
import { run } from './exec.ts';

/**
 * The label of a Microsoft account the user is already signed in to in VS Code, read silently
 * (never prompts). GitHub sessions are not used: their label is a login name, not an email.
 */
async function microsoftAccountLabel(): Promise<string | null> {
  try {
    const session = await vscode.authentication.getSession('microsoft', [], { silent: true });
    return session?.account.label ?? null;
  } catch {
    return null;
  }
}

async function gitEmail(): Promise<string | null> {
  const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();
  const result = await run('git', ['config', '--get', 'user.email'], { cwd, timeoutMs: 5_000 });
  return result.ok ? result.stdout : null;
}

/** The FR-0 form's prefill: stored email, else the Microsoft account email, else `git config user.email`. */
export async function prefillEmail(stored: string | null): Promise<string> {
  if (stored !== null) return emailPrefill({ stored, accountLabel: null, gitEmail: null });
  const [accountLabel, git] = await Promise.all([microsoftAccountLabel(), gitEmail()]);
  return emailPrefill({ stored, accountLabel, gitEmail: git });
}
