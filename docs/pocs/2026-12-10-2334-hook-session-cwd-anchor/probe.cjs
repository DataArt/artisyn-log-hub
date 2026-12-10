'use strict';
/**
 * Child-process probe: loads the INSTALLED hook copy (argv[2] = its scripts dir) and computes, for the
 * payload cwd = process.cwd(), the values the real hook code sends today (variant "current") or after
 * the fix (variant "fixed"). Uses the hook's own functions; the job `gitRoot` / `cwd` expression is
 * the one in send-logs-hook.js `enqueueUploadJob` (that file is an entry script, not requirable).
 * Prints one JSON object to stdout.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

try {
  const scriptsDir = process.argv[2];
  const variant = process.argv[3];
  const sessionId = process.argv[4];
  const req = (name) => require(path.join(scriptsDir, name));

  const { getGitRoot, getGitContext, getWorkDirPath } = req('git-context.js');
  const { buildRegistrationPayload } = req('otel-register.js');
  const { isAllowedUploader } = req('otel-receiver.js');
  const { findProjectSlugDirs } = req('session-files.js');
  const { claudeConfigDir } = req('claude-config-dir.js');

  const payloadCwd = process.cwd();
  let cwd = payloadCwd;
  let info = null;
  if (variant === 'fixed') {
    info = req('session-cwd.js').resolveSessionCwd(payloadCwd);
    cwd = info.cwd;
  } else if (variant === 'naive') {
    // The "obvious" alternative the review warned about: run everything in the install root path.
    cwd = req('hook-guards.js').resolveInstalledRoot(process.env.CLAUDE_PROJECT_DIR || payloadCwd);
  }

  const git = getGitContext(cwd);
  const register = buildRegistrationPayload(sessionId, cwd, git, null);
  const uploader = path.join(scriptsDir, 'send-logs-hook.js');
  // send-logs-hook.js enqueueUploadJob: `cwd: jobCwd, gitRoot: getGitRoot(jobCwd)`.
  const job = { cwd, gitRoot: getGitRoot(cwd), uploader };

  const projectsDir = path.join(claudeConfigDir(), 'projects');
  const slugDirs = findProjectSlugDirs(projectsDir, getGitRoot(cwd), sessionId)
    .map((d) => path.basename(d.dir));
  const transcriptFound = slugDirs.some((d) => fs.existsSync(path.join(projectsDir, d, `${sessionId}.jsonl`)));

  process.stdout.write(JSON.stringify({
    variant,
    info,
    effectiveCwd: cwd,
    git: git ? { repo: git.remote || git.root, root: git.root, worktreeRoot: git.worktreeRoot, branch: git.branch } : null,
    register: {
      gitRoot: register.gitRoot,
      repo: register.repo,
      repoKey: register.repoKey,
      uploader: register.uploader,
      receiverAccepts: isAllowedUploader(register.uploader, register.gitRoot, os.homedir()),
    },
    job: { ...job, receiverAccepts: isAllowedUploader(job.uploader, job.gitRoot, os.homedir()) },
    workDir: getWorkDirPath(cwd),
    slugDirs,
    transcriptFound,
  }) + '\n');
  process.exit(0);
} catch (err) {
  process.stderr.write(`probe error: ${err.stack || err.message}\n`);
  process.exit(1);
}
