# Secret audit

The **secret audit** looks for keys, tokens, passwords and private keys that reached your Claude
Code sessions: typed into a prompt, sent into a tool, or returned by one. It also notices key
files staged in git. You see **where a secret came from and where it went**, and you decide what
is fine and what needs a rotated key.

The audit runs on the Log Hub server, in the background, over the transcripts the hook has
already uploaded. The scan makes no network request and calls no language model (the one
outbound request is the repository visibility check described under Key files in git). It stores only a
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

## Walkthrough: one deploy session

A developer asks Claude to deploy a billing service to staging. Along the way the session pastes
a database URL with its password into the prompt, prints a `.env` file, calls the GitHub API with
a token, finds a partner key in a config file, posts a Jira comment through an MCP server that
quotes the same token — and the next day pushes with that token in the git URL. Every value below
is made up; this is what the audit shows for it.

**1. The repository's Secrets tab.** Open **Repository → Secrets**. The tiles count each secret
once, by how far its value went: *sent into a tool* (it left Claude Code), *typed into a prompt*,
*came back from a tool or file*. Each row is one secret, with one sentence that says what was
found, what happened to it and what to do.

![Repository → Secrets: tiles and the findings table, one row per secret](images/secret-audit-overview.png)

**2. Follow one key.** Expand a row to see every place the value appeared, oldest first — the
first row is the **origin**. Here one GitHub token was sent in a `curl` command, then to the
**jira** MCP server, and the next day in a `git push` URL (*seen again*). The commands are shown
with the value replaced by `[SECRET]`; **Open** jumps to the line in the session's Logs tab.

![A GitHub token's travel: shell command, MCP server, a git push in a later session](images/secret-audit-travel.png)

**3. A secret sent to an MCP server.** In **Session → Logs** such a call is a red card that names
the server and the tool. The value left Claude Code: the server, and whatever it logs or stores,
now has it.

![Session → Logs: the red card of a call that sent a GitHub token to the jira MCP server](images/secret-audit-mcp-card.png)

**4. Decode a token.** A JSON Web Token has a **Decode** button: who issued it to whom, for which
subject, when it was issued and when it expires — and whether it still works. Here a 30-day
service token for `payments-api` came back from the OAuth endpoint, so it is worth rotating.

![Decoded JWT: issuer, audience, subject, dates, algorithm, key id, scopes and client id](images/secret-audit-jwt.png)

**5. Teach it your own key format.** The partner key `acme_live_…` has no public format, so no
built-in rule knows it. The repository owner adds it under **Repository → Settings → Secrets →
Key formats of this repository** (see [Key formats of a repository](#key-formats-of-a-repository)
for the steps). From then on the audit finds it in this repository's sessions, past ones included.

![Settings → Secrets: the ACME partner key format with a passing check of its examples](images/secret-audit-key-format.png)

**6. The team's view.** **Team → Secrets** sums up every repository of the team: findings per
rule and source, how many distinct secrets and how many people. The team owner and managers see
it in every team, with the same counts per person; other members see it only in a transparent
team. Nobody else sees your masks, commands or sessions.

![Team → Secrets: counts per rule and source, and per person for the team owner and managers](images/secret-audit-team.png)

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
- **Team → Secrets**: the team's counts over all its repositories, and **Team → Settings →
  Secret patterns** (see [Teams](#teams)). A repository's **Secrets** tab shows only that
  repository, also inside a team.
- **Repository → Settings → Secrets**: the repository's visibility, the files Claude must not
  read, its own key formats and the team ones that also apply (see [Secret files](#secret-files)
  and [Key formats of a repository](#key-formats-of-a-repository)).

Everyone sees only their **own** findings. Nobody else — not a team member, not the team owner,
not an administrator — sees your masks, file paths, commands or session links.

## How to read a finding

Each row starts with one plain sentence: **what** was found, **what happened** to it and, after
the arrow, **what to do**. For example:

- *GitHub token came back from file `.env` Claude read. It is now in the transcript and the
  model's context. → Rotate it if it is real; next time let a script use it without printing
  it.*
- *Key file `certs/pat.key` is staged in git. → Unstage it (`git rm --cached certs/pat.key`),
  add it to .gitignore, rotate the key if it was pushed.*
- *A 24-character hex value under `accountId` in the JSON output of `node atl.mjs get …` — looks
  like an ID, most likely not a secret. → Mark OK if so.*

The sentence describes the **origin** (the first time the value showed up); when a later
occurrence carried it further — into a shell command, an MCP server or a web request — it adds
*Later also: …* and the advice follows the worse case. Precise formats (a GitHub, AWS or
Atlassian token, a private key) are reported with confidence. A value found only because of a
**keyword** (*jira*, *datadog*, …) or a **secret-like name** (`password=`, `--token`) is a guess:
the sentence says what the value looked like and what it was assigned to, so a false positive
— an id, a hash — is easy to recognise and mark OK. Findings scanned by an older rule set have no
such details and say *Possibly a … (guessed from a keyword)*.

Under each sentence **What is this?** opens a short explanation of the rule: what such a secret
is, what it is used for and what someone holding it could do (the (i) icon shows the same as a
tooltip). The key itself is described in words — *value starts with `ATAT`, ends with `5B`, 192
characters* — never shown, and **key ID** `b8fd0c2c` tells keys apart: the same key always has the
same ID, and *also seen in N other places* lists where else it appeared. A key file's sentence
says where git status came from (for example *the git status Claude Code put into the session
context at start*) and what its letters mean (*AM = added to the index and modified since*).

Next to the mask a small chip such as `accountId · 24 hex` shows **what the value was assigned
to** and **what it looks like** (length and kind of characters). The rule id is shown small under
the sentence, for reference.

**Seen again.** When the same value was already in an earlier session of yours, the sentence
starts with *First seen elsewhere … — this is a repeat* and the occurrence is marked *seen again*
(or *first seen elsewhere* when the earlier sighting is outside this list).

**No action needed.** An expired token, and a short-lived GitHub image-link token, are listed as
*info* with "no action needed". An AWS access key ID on its own is the public half of a key pair:
it is *medium* at most and the sentence asks you to check whether its secret key leaked too.

**The tiles** above the Findings table count the rows below: *Critical* includes key files in git
rated critical; *Guessed by name or word* are values found only because of a nearby name
(`password=`, `--token`) or word — check those first for false alarms. In a session, identical
key-file findings of the session and its sub-agents are one row (*×N*).

**Decoding a token.** A JSON Web Token (JWT) finding has a **Decode** button. It shows who issued
the token to whom (issuer → audience, subject), when it was issued and expires — and whether it
has already expired — and its other claims. For this, the decoded header and the short claims are
stored with the finding (never the token itself or its signature), and only you, the session's
owner, see them.

**Found in** names the place without a full path: *output of `<command>`* (the whole command is
behind *whole command*), *sent in `<command>`*, *file `<name>`* (the file name only, never its
folder on your machine) or *your prompt*. **Open** jumps to the line in the session's Logs tab.

**What Log Hub keeps.** Log Hub never stores the secret itself — only a masked preview. For each
finding it keeps the rule, the source, the location with every found value replaced by
`[SECRET]`, the mask, the safe context above (a name, a kind of text, a length and a character
class — never a part of the value) and an HMAC **fingerprint**: a one-way code computed from the
value with a key that never leaves the server. Two findings with the same fingerprint are the same
value, which is how one row groups every occurrence of a secret and how "OK, this secret" and
**Others** work, without the value ever being stored.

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

How loud a key file is depends on where it can go:

| The repository | Severity | What the row says |
|---|---|---|
| has **no remote** (a local-only repository) | low | in git, local repository only (no remote), not pushed anywhere |
| has a **remote** | critical | the next push sends it there — also a red banner on top of the Secrets tab |
| has a remote and is **public** | critical | a red **PUBLIC repository** banner: once pushed, anyone can read it — remove it from the index now and rotate the key |
| git status came from **another repository** (`cd ../other && git status`) | high | staged in git in another repository, not in this one |
| a `.pem` named like a certificate bundle (`ca-bundle.pem`, `fullchain.pem`) | low | probably a public certificate bundle — check it |

A key file is listed once per session and repository, however often its git status was shown.

**Is the repository public?** For a repository on github.com, gitlab.com or bitbucket.org, the
Log Hub server asks the host's public API anonymously — no credentials, in the background, about once a day per
repository (a failed check is retried after 10 minutes, 1 hour, 6 hours, then daily) — whether it
is public. This is the **only request the Log Hub
server makes to the internet**; an administrator turns it off with
`SECRET_REPO_VISIBILITY_CHECK=off` (for example in an offline installation). When the check fails
(offline, a timeout, a rate limit) nothing breaks: the visibility shows as *unknown* with the
reason, and a key file in such a repository asks "Is this repository public?". In **Settings →
Secrets → Repository visibility** you see the answer and can set the repository to *public*
or *private* yourself (the repository owner); your choice wins over the check — use it for
self-hosted Git servers, which are never checked.

Limits worth knowing:

- Only the **name** is checked. The file content is never read, so a key file with an innocent
  name is not found, and a harmless `notes.key` is.
- Only what the transcript shows counts: untracked (`??`), ignored and deleted files are not
  listed, and a session that never saw a git status contributes nothing. The sub-tab says for how
  many of your sessions a git status was known.

## Secret files

Reading a sensitive file is not a finding by itself; a value found in it is. To get an
informational **secret file read** for files you consider sensitive even when no value was
recognised, the repository has a list in **Settings → Secrets**. By default it is the
`Read(...)` rules of `permissions.deny` in the project's `.claude/settings.json`, as the hook
(3.6.0 and later) reports them; personal and local settings are not used. Older hooks do not send
the rules, so the list stays empty and the tab says why. You can save your own list or reset it
to the default; both re-scan the repository. The repository owner edits it from the personal
view and from a team's view of the repository alike; everyone else sees it read-only. See
[Tuning your setup](tuning-your-setup.md).

## Key formats of a repository

A repository can have its own key formats, on top of the built-in rules and the team patterns:
**Settings → Secrets → Key formats of this repository**. They work like team patterns (a name, a
regex, a severity, examples, the same safety check and time limit) but belong to the repository
owner and apply to the owner's sessions of that repository — in a team or not, so a personal
repository outside any team can have them too. Only the regex is stored, never a key; a regex
that spells out one literal key is allowed, it is your choice. Adding, changing or removing one
re-scans the repository's sessions. Its findings read **Repository secret pattern**. Below the
list, the section shows the team patterns that also apply to the repository (read-only; the team
owner edits them).

**Example: a partner API key.** Your partners get keys like `acme_live_` followed by 24 lowercase
letters and digits.

1. Open the repository, then **Settings → Secrets**, and press **Add key format**.
2. **Name**: `ACME partner key`. **Regex**: `acme_live_[a-z0-9]{24}`. **Severity**: `high`.
3. **must match**: a made-up example in the context it appears in, such as
   `northwind: acme_live_q7w2e9r4t1y8u3i6o5p0a2s4`. **must not match**: a placeholder such as
   `acme_live_<your key>`. Use fake values — team members who open the repository's settings can
   read the examples.
4. The form checks the regex on every edit: *safe* (no nested repeats, no back-references) and
   every example behaves — a ✓ with the mask of what matched. **Save & re-scan this repository**
   stays disabled until then.
5. Save. The repository's sessions are scanned again in the background; the matches show up in
   **Repository → Secrets** as **Repository secret pattern**.

To watch for one specific key whose format is not special, write its value as the regex — escape
`.`, `+`, `/` and the like with a backslash. The regex is stored, so it holds the key: keep it to
keys you mean to rotate anyway, or prefer a format that covers the whole family.

## What the audit can and cannot see

The audit reads the **transcript** — what was in the model's context or passed through a tool. It
does not look at your machine.

- **Found**: a value you typed or pasted; a value Claude put into a command, an MCP call, a file it
  wrote or a web request; a value that came back from a command, an MCP answer or a file Claude
  read. That includes a key kept in your shell profile or a `.env` file **as soon as Claude prints
  or reads it** — `cat ~/.bashrc`, `env`, `printenv`, `echo $API_KEY`, `Get-Content $PROFILE`.
- **Not found, and fine**: a key that stays in a file or an environment variable that a script
  uses without printing it. The value never entered the conversation, so there is nothing to
  report — this is the practice the audit recommends.
- **Not found, so do not rely on it alone**: a value that never appears as text in the transcript
  (a script reads it and sends it without printing it), or one printed in a disguised form
  (base64, split into pieces, one character per line). The audit catches carelessness, not a
  deliberate attempt to hide a key.

## Teams

**Team secret patterns.** The team owner and managers can add regular expressions for the team's own token
formats under **Team → Settings → Secret patterns**: a name, the regex, a severity and at least
one example that must match (and optionally ones that must not). Use made-up example values —
every member can read the list. A pattern is saved only when its examples behave and it passes a
safety check: nested repeats such as `(a+)+` and back-references are refused. A pattern applies
to the sessions of the team's **current members** in the team's **repositories**; adding,
changing or removing one re-scans those sessions, and the page shows the re-scan progress. A
pattern that takes too long on a transcript is switched off with the reason *time-limit*; edit it
to switch it back on. The limit is 50 ms; whoever runs the server can change it with
`SECRET_PATTERN_TIME_LIMIT_MS` (see [Server settings](server-configuration.md)). Members see the
list read-only.

**What the team sees.** The team page's **Secrets** tab shows counts over all the team's
repositories, and only counts: findings per rule and source, how many distinct secrets, how many
marked OK and how many people. The team owner and managers see them in both access modes, also
**per person**. Other members see the counts (not per person) in a **transparent** team; in a
**restricted** team they — ADLC trainers included — see only a note that the counts are shown to
the owner and managers. An administrator who is not a member sees nothing. See
[Team roles and access modes](team-roles.md). When you accept an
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
`xxxx…`) and published documentation examples are ignored, and so is an all-hex value next to
*jira* / *confluence* / *atlassian* (an Atlassian account id, not a token). Also ignored: values
containing *change-me*, *fake*, *dummy*, *bogus* or *invalid*; a URL password that is just
`secret`, `password`, `pass`, `pw` or `test`; a `name = value` setting whose value is shorter
than 8 characters or contains a quote or comma; a variable named `…_FILE`, `…_PATH` or `…_DIR`
or whose value is a path; an AWS account id; and a GitHub token whose built-in checksum does not
match (a made-up token). A value Claude read from a `.env`, a key file, a credential file or a
file on the secret-file list — or printed from one with `cat`, `grep` and the like — is at
least *high*. When the rule set changes, every
session is scanned again in the background; the report header names the rule set version.
