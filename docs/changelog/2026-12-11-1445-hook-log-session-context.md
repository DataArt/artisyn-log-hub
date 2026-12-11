# hook.log says where a session started and which repository it reported

Hook 4.3.1: to diagnose a session that shows up under two repositories, `hook.log` now gets a
`session context:` line on every session start, resume, `/clear` and compact, and again on a prompt
only when the session reports a new repository. The line names the repository sent to Log Hub, its
root, worktree and branch, the working folder Claude Code reported, where the hook anchored it, the
launch folder and the relevant environment variables. A second repository in the same session is
logged as a `warn` naming the earlier one.
