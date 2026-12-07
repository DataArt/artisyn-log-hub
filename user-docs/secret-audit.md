# Secret audit

The **secret audit** looks for keys, tokens, passwords and private keys that reached your Claude
Code sessions: typed into a prompt, sent into a tool, or returned by one. It also notices key
files staged in git. You see **where a secret came from and where it went**, and you decide what
is fine and what needs a rotated key.

The audit runs on the Log Hub server, in the background, over the transcripts the hook has
already uploaded. It makes no network request and calls no language model. It stores only a
**finding**: the rule, the source, the line, a **mask** such as `AKIA…7Q (len 20)` and a
fingerprint (an HMAC of the value under a key that never leaves the server). The value itself is
never copied into the audit, its API answers or the server log.

> The session transcript Log Hub stores still holds the value: the **Logs** tab shows the line
> as it was. The only way to remove a secret from the server is to delete the session (see
> [Removing a secret](#removing-a-secret)).

## Keep secrets out of the conversation

A secret typed into a prompt is already a leak: it is in the model's context and in the
transcript. Put the value in a file instead (for example a gitignored `.env`, ideally listed under
`permissions.deny` as `Read(...)`), and ask Claude to use it **through a script or a tool** that
reads the file itself — `source .env && ./deploy.sh`, not "here is my token". The value then never
passes through the conversation, and the audit has nothing to report.

## Where you see it

- **Repository → Secrets**: the report of your own sessions of the repository, with three
  sub-tabs: **Findings**, **Marked OK** and **Key files in git**. The header reads
  *Rule set vN · scanned X / Y sessions · N pending*.
- **Session → Secrets** (only for the session's owner): the findings of one session. While it
  has an open finding the tab sits right after **Summary** with a red dot; otherwise it is the
  last tab and reads **No leaks found** (with *N marked OK* when you marked some) or **Not
  scanned yet**.
- **Session → Logs**: a strip above the log lists the findings with previous / next buttons, and
  each finding is marked at its line. A call that sent a secret to an MCP server is a **red
  card** naming the server and the tool.
- **Team → Settings → Secret patterns** and the team view of a repository (see
  [Teams](#teams)).

Everyone sees only their **own** findings. Nobody else — not a team member, not the team owner,
not an administrator — sees your masks, file paths, commands or session links.

## Sources

Every finding names the place in the transcript the value was found in:

| Source | Meaning |
|---|---|
| `prompt` | You typed or pasted it into a prompt. |
| `into:shell`, `into:mcp`, `into:file-write`, `into:web`, `into:subagent`, `into:other` | Claude sent it into a tool call: a shell command, an MCP server, a file it wrote, a web request, a sub-agent. The value left Claude Code. |
| `out-of:shell`, `out-of:file-read`, `out-of:mcp`, … | A tool returned it: command output, a file Claude read, an MCP answer. |
| `file-read` | File content attached to the conversation (an opened or selected file). |
| `model-text` | Claude wrote it in an answer. |
| `injected-meta`, `attachment`, `other` | Context Claude Code added itself (reminders, system prompt parts, other attachments). |

The **travel** of a secret is the list of sources it appeared in, oldest first: for example
`out-of:file-read → into:mcp` means a token was read from a file and then sent to an MCP server.
The first occurrence is the **origin**.

## Severities

| Severity | When |
|---|---|
| `critical` | The value was in a prompt. |
| `high` | The value was sent into a tool (`into:*`). |
| `medium` | A tool returned it, Claude wrote it, or a file showed it. |
| `low` | Context Claude Code added (reminders, attachments); also one level lower for a keyword-only match, an encrypted private key or a GitHub token whose checksum fails. |
| `info` | A **secret file read**: a file on the repository's secret-file list (or a known credential file such as `~/.aws/credentials`) was read and no value was recognised in it. |

A team pattern finding has the severity the team owner gave the pattern.

The tiles above the Findings table count open findings: critical ones, those sent into a tool,
those that came out of a tool, keyword matches, secret file reads and key files in git.

## Marking a finding OK

Not every finding is a leak: a throw-away test key, a token for a local container. Mark it OK
and it leaves the Findings list; nothing is deleted. There are three scopes:

- **OK, this finding** — this one occurrence only.
- **OK, this secret** — every occurrence of the same value (the same fingerprint), now and in
  later sessions, **as long as it stays in the same sources**. If the value shows up in a new
  source — say it was OK in a prompt and later went into a shell command — it opens again.
- **OK, this file always** — for a key file in git or a secret file read: that path in this
  repository, in every session.

The Findings page always says how many findings you marked OK, with a link to **Marked OK**.
There every mark is listed with its scope and time; **Undo** puts it back at once. Marks are
yours: they do not change what anybody else sees.

## Key files in git

The audit reads the `git status` Claude Code saw — the status it puts into the system prompt,
the session context, or the output of a `git status` command Claude ran — and lists files staged
or changed in git whose name looks like a key: `pat.*`, `id_rsa`, `id_ed25519` and the other SSH
key names, and `*.key`, `*.pem`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `*.ppk`.

Limits worth knowing:

- Only the **name** is checked. The file content is never read, so a key file with an innocent
  name is not found, and a harmless `notes.key` is.
- Only what the transcript shows counts: untracked (`??`), ignored and deleted files are not
  listed, and a session that never saw a git status contributes nothing. The sub-tab says for how
  many of your sessions a git status was known.

## Secret files

Reading a sensitive file is not a finding by itself; a value found in it is. To get an
informational **secret file read** for files you consider sensitive even when no value was
recognised, the repository has a list in **Settings → Secret files**. By default it is the
`Read(...)` rules of `permissions.deny` in the project's `.claude/settings.json`, as the hook
(3.6.0 and later) reports them; personal and local settings are not used. Older hooks do not send
the rules, so the list stays empty and the tab says why. You can save your own list or reset it
to the default; both re-scan the repository. See [Tuning your setup](tuning-your-setup.md).

## Teams

**Team secret patterns.** The team owner can add regular expressions for the team's own token
formats under **Team → Settings → Secret patterns**: a name, the regex, a severity and at least
one example that must match (and optionally ones that must not). Use made-up example values —
every member can read the list. A pattern is saved only when its examples behave and it passes a
safety check: nested repeats such as `(a+)+` and back-references are refused. A pattern applies
to the sessions of the team's **current members** in the team's **repositories**; adding,
changing or removing one re-scans those sessions, and the page shows the re-scan progress. A
pattern that takes too long on a transcript (50 ms) is switched off with the reason
*time-limit*; edit it to switch it back on. Members see the list read-only.

**What the team sees.** In a **transparent** team, the team view of a repository shows counts
only: findings per rule and source, how many distinct secrets, how many marked OK and how many
people. The team owner also sees those counts **per person**. A **restricted** team shows no
counts at all, and an administrator who is not a member sees nothing. When you accept an
invitation to a transparent team, the invitation says so.

**Others.** In the Findings table, **Others** counts the same secret in other people's sessions
of this repository — only people who share a team with you that holds the repository. It is a
count of people and sessions, never their details.

## Removing a secret

Marking a finding OK does not remove anything. To remove the value from the server, delete the
session: **Delete session…** on a finding's occurrence row or in the session's Secrets tab asks
for confirmation and then deletes the session with its logs and its findings. Rotate the key in
any case if it reached a tool or a server you do not fully control — Log Hub cannot take a value
back from there.

## Rule set

The audit uses the open-source [secretlint](third-party-components.md) recommended rules plus
Log Hub's own rules for formats it does not cover (Jira and Azure DevOps tokens, cloud connection
strings, kubeconfig and package-manager credentials, private keys including PuTTY files, and
values next to names such as `password` or `api_key`). Placeholders (`${TOKEN}`, `your_key_here`,
`xxxx…`) and published documentation examples are ignored. When the rule set changes, every
session is scanned again in the background; the report header names the rule set version.
