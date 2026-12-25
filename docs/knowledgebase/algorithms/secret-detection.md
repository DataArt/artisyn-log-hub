---
type: "Algorithm"
title: "Secret detection: which values in a transcript are secrets"
description: "Splits Claude Code transcript lines into source-labelled fields, finds secrets in them (secretlint recommend preset + built-in Groups 0–3 + private keys + time-limited team patterns), drops placeholders and documentation examples, keeps one finding per value under the most specific rule, and turns each into a mask, an HMAC fingerprint and a safe context (key, container, shape), never the value; also key files in git status (with their read-time level by repository remote and visibility), secret-file reads, the team-pattern save check and the repository visibility probe."
tags: [algorithm, secrets, security, transcripts]
generated: { by: "claude:opus-5.5", at: "2026-12-08T01:00:00+04:00" }
reviewed: no
reviewer: none
---

# Secret detection

## Purpose

The transcript secret audit shows the user where a key, token or password showed up in a session
and where it travelled (prompt, into a tool, tool output). This algorithm decides which values are
secrets and how they are shown (a mask) and linked (a fingerprint) without ever storing the value.

## Code

- Implementation: `server/src/secrets/secret-detection.ts` (`detectSecrets`, `sourceSeverity`,
  `lowerSeverity`), `secret-rules.ts` (`CUSTOM_RULES`, `scanCustomRules`, `githubChecksumOk`,
  `isSecretName`, `isCredentialFile`), `private-keys.ts` (`findPrivateKeys`), `secret-mask.ts`
  (`maskValue`, `maskPrivateKey`, `fingerprintValue`, `secretIdOf`, `fpKeyIdOf`,
  `isPlaceholder`, `shannonEntropy`), `secret-context.ts` (`valueContext`, `charsetOf`,
  `assignedNameBefore`), `jwt-claims.ts` (`jwtContext`, `JWT_RULES`), `sensitive-files.ts`
  (`isSensitiveFile`, `commandReadsSensitiveFile`, `fieldFromSensitiveFile`),
  `repo-visibility.ts` (`visibilityProbeTarget`, `visibilityFromResponse`, `repoExposureOf`,
  `keyFileLevel`). Types and `SECRET_RULE_SET_VERSION` (3): `secret-types.ts`.
  The fingerprint key: `secret-fp-key.ts` (`resolveSecretFpKey`, not table-tested: it reads the DB).
  Attribution: `transcript-fields.ts` (`extractFields`, `toolFamily`, `redactCommand`,
  `OpenToolUseMap`). Key files: `key-files.ts` (`detectKeyFiles`, `keyFileLooksLike`,
  `KEY_FILE_PATTERNS`). Team patterns: `team-patterns.ts` (`validateTeamPattern`,
  `teamPatternSafetyError`, `runTeamPattern`). Secret-file list: `secret-file-globs.ts`
  (`matchesSecretFileGlobs`, `secretFileGlobRegex`, `unwrapReadRule`).
- Twins: none.
- Test: `server/src/secrets/secret-detection.algo.spec.ts`.

## Input and output

Input: an ordered list of fields `{ text, source, toolName?, mcpServer?, filePath?, command? }`
and the fingerprint key. `source` is one of `prompt`, `into:<family>`, `out-of:<family>`,
`file-read`, `model-text`, `injected-meta`, `attachment`, `other`; families are `shell`, `mcp`,
`file-write`, `file-read`, `web`, `subagent`, `other`. A `tool_use` input field (`into:*`) holds
`JSON.stringify(input)`, so its quotes appear as `\"` and its line breaks as a literal `\n`; every
other field holds plain text. `command` is the shell command the field belongs to (for
`out-of:shell`, the command whose output `text` is).

Output: one detection per found value occurrence, in field order, then by position:
`{ ruleId, category, severity, source, fieldIndex, range, mask, secretId, fingerprint, location,
filePath?, teamPatternId?, context? }`. `range` is `[start, end)` of the value inside the field text;
`context` (rule 5) is present on every detection with a value and absent on a file-read finding.

The context also carries the team patterns that apply (`{ id, name, regex, severity }`), the
repo's secret-file globs, and a callback for a team pattern that hit the time limit.

Before detection, `extractFields(line, lineIndex, openToolUses)` turns one stored transcript line
(one element of a stored body) into fields (rule 6) and returns `{ fields, openToolUses,
gitStatusTexts }`; `detectKeyFiles(gitStatusText)` reads the git-status texts (rule 7);
`validateTeamPattern({ regex, examplesMatch, examplesNoMatch })` is the save check of a team
pattern (rule 8).

## Rules

### 1. Candidates

1. **Preset.** All field texts are joined with `\n` and linted in **one** secretlint `lintSource`
   call with `@secretlint/secretlint-rule-preset-recommend` 13.1.0, `enableIDScanRule: true` on the
   aws rule and `secretlint-rule-filter-comments` disabled (a comment in a transcript must not hide
   a secret). From each message only `ruleId`, `messageId` and `range` are read; `message` and
   `data` contain the value and are dropped. The range maps back to its field by binary search over
   the field start offsets (and is clipped to that field). The rule id becomes
   `preset.<rule>.<messageId>` (e.g. `preset.aws.AWSAccessKeyID`), category `preset`, rank 2.
   - `basicauth` and `database-connection-string` match the whole URL; the value is narrowed to
     the password between `:` and `@` (SD-006, SD-007).
   - `privatekey` gets category `private-key`, rank 1.
2. **Private keys (FR-2a), rank 0, rule `private-key`.** A header
   `-----BEGIN [RSA |EC |DSA |OPENSSH |ENCRYPTED ]PRIVATE KEY-----` or
   `-----BEGIN PGP PRIVATE KEY BLOCK-----`, then a line break (real, or a literal `\n` / `\r\n`),
   optional `Name: value` header lines and blank lines, then base64 body lines. The first body line
   must be at least `PRIVATE_KEY_MIN_LINE` = 40 chars; the body ends at the first line shorter than
   40 (included), at a non-base64 line (`-----END…`) or at the end of the text, so a cut-off block
   still counts. A PuTTY key (`PuTTY-User-Key-File-N: <alg>`) uses the `Private-Lines: N` lines as
   its body. Encrypted: `ENCRYPTED PRIVATE KEY`, a `Proc-Type: …ENCRYPTED` header, or a PuTTY
   `Encryption:` other than `none`.
3. **Custom rules** (`CUSTOM_RULES`, listed in the catalogue below) run on each field. Each finds
   the value through the regex group `v`; checks: an optional pre-filter substring (`hint`), an
   optional source / command condition, `minLength`, `minEntropy` (Shannon bits per char),
   `mixed` (a letter and a digit), keyword window, and a rule-specific `check`.
4. **Detector 9, credential file read** (category `secret-file-read`, severity `info`, rule
   `context.credential-file-read`; rule `secret-file-read` when the path is on the repo's
   secret-file list, rule 9): an `out-of:file-read` or `file-read` field whose `filePath` (backslashes read
   as `/`, `.pub` excluded) is `…/.ssh/id_*`, a `*.pem` / `*.p12` / `*.pfx`, or one of
   `.aws/credentials`, `.kube/config`, `.docker/config.json`, `.npmrc`, `.pypirc`, `.netrc`,
   `_netrc`, `.git-credentials`, `.config/gh/hosts.yml` directly under a home directory (`~`,
   `home/<u>`, `Users/<u>`, `root`). It is emitted only when no other detection survived in that
   field; its mask is the file name, its `secretId` / `fingerprint` are null, `range` is `[0, 0]`
   (SD-168..SD-170).

### 2. Filters

A candidate is dropped (except a `private-key` candidate) when its value is a placeholder:

- an exact documentation example (`DOC_EXAMPLE_VALUES`: the AWS docs key id and secret key);
- one character repeated;
- it matches any of: `x{8,}` (case-insensitive), `<…>`, a leading `<`, `your_` / `your-`,
  `example`, `change[-_]?me` (both case-insensitive), the word `fake`, `dummy`, `bogus` or
  `invalid` (case-insensitive, not inside a longer word), `${`, a leading `$NAME`, the whole value
  `%NAME%`, `***`, `…` or `...`.

Rule-specific drops (`isWeakUrlPassword`, `ASSIGNMENT_RULES`):

- a URL password (preset `basicauth`, `database-connection-string`, `context.git-credentials-url`)
  that is exactly `secret`, `password`, `pass`, `pw` or `test` (case-insensitive), or a narrowed
  preset URL password that holds a `"`;
- a `name = value` rule (`npmrc-auth`, `nuget-cleartext-password`, `pypirc-password`,
  `context.pkcs12-password`, `context.db-password`, `context.cli-credential-write`,
  `context.shell-assignment`, `context.env-dump`) whose value is shorter than 8 chars or holds a
  `"`, `'` or `,` (those matched JSON-array fragments and JS code);
- detectors 2 and 8 whose NAME ends in `_FILE`, `_PATH` or `_DIR`, or whose value is a path
  (`~/`, `/`, `./`, `../`, `X:\` or `X:/`);
- the preset message `aws.AWSAccountID` (an account id is an identifier);
- a context / keyword rule whose value is a documentation word (`isDocWord`: `password`, `passwd`,
  `pass`, `pw`, `pwd`, `secret`, `token`, `apikey`, `apitoken`, `accesstoken`, `authtoken`, `key`,
  `value`, `placeholder`, `redacted`, `hidden`, `test`, `username`, `userpassword`, ignoring case,
  `-` / `_` / `:` / spaces and a `your` / `my` prefix) — `-u user:password`, `YOUR_API_TOKEN`;
- `kubernetes-secret-manifest` values outside the indented lines right after `data:` (the block
  ends at the next non-indented line), and values under an id-like key (`isIdLikeName`: `id`,
  `commit`, `sha*`, `hash`, `rev`, `revision`, `etag`, `digest`, `checksum`, `uuid`, `guid`, or a
  suffix `Id`, `_id`, `Hash`, `Sha`, `Commit`, …) — a 40-hex commit hash is no secret;
- `context.curl-auth` unless `curl`, `wget`, `http`/`https`, `xh`, `Invoke-WebRequest` /
  `Invoke-RestMethod` / `iwr` / `irm` is on the same line before it (a literal `\n` of a JSON-encoded
  input counts as a line end); `context.pkcs12-password` unless `openssl` is on the same line;
- a `gh[pousr]_` token (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`) whose checksum fails (rule 4): a
  made-up token, no finding at all.

### 3. Merge (most specific rule wins)

Within one field, the surviving candidates are ordered by rank (lower first), then by longer range,
then by the order they were produced (preset, private keys, then `CUSTOM_RULES` order). Each is
kept unless its range overlaps one already kept. Ranks (`RANK`):

| Rank | Rules |
|---|---|
| 0 | `private-key` |
| 1 | `supabase-service-role`, `kubernetes-token`, preset `privatekey` |
| 2 | preset rules, Group 0 / 1 precise rules, team patterns (produced last, so a built-in rule wins a tie) |
| 3 | `jwt` (a generic JWT) |
| 4 | Group 2 context detectors |
| 5 | Group 3 keyword detectors |

### 4. Severity

Base by source (FR-6): `prompt` → `critical`; any `into:*` → `high`; `injected-meta`,
`attachment`, `other` → `low`; everything else (`out-of:*`, `file-read`, `model-text`) → `medium`.
It is lowered by one level (never below `low`) for: a Group 3 keyword rule, an encrypted private
key, a preset stripe `…TEST…` message. A team pattern finding takes the severity the team owner set
on the pattern instead. A file read with no value in it is no finding, unless rule 1.4 applies
(`info`).

**Floor `high`** (`fieldFromSensitiveFile`): a value in an `out-of:file-read` / `file-read` field
whose path is a sensitive file — on the repo's secret-file list, key-named (`keyFileLooksLike`), a
dotenv file (`.env`, `.env.*`, `*.env`) or a credential file (detector 9) — or in an
`out-of:shell` field whose command runs a reader (`cat`, `type`, `more`, `less`, `head`,
`tail`, `grep`, `rg`, `findstr`, `sed`, `awk`, `Get-Content`, `Select-String`, …) on such a
file, is at least `high` (`medium` / `low` are raised). Leading `sudo` / `exec` / `command` / `nice` /
`time` / `doas` are skipped, and a command quoted inside another (`ssh host 'cat .env'`,
`bash -c "…"`, up to 3 levels) is checked too. A file whose whole base name is `credentials`,
`secrets` or `password` (singular or plural, any extension, optional leading dot) is sensitive.

**At most `medium`**: an AWS access key ID (`preset.aws.AWSAccessKeyID`) with no
`preset.aws.AWSSecretAccessKey` kept in the same field is the public half alone: `context.alone`,
severity capped at `medium` (after the `high` floor). **`info`**: a JWT whose `exp` is before the
scan time (`DetectContext.nowMs`, default the clock) — `context.noAction: expired` — or a GitHub
image-link token (`iss` `github.com`, `aud` containing `raw.githubusercontent.com`) —
`noAction: github-image-link`.

**Checksums** — a failed checksum means **no finding** (a made-up token). Applied only where the
provider documents an offline-verifiable checksum, checked 2026-12-07: GitHub's
`ghp_ gho_ ghu_ ghs_ ghr_` tokens carry "a 32 bit checksum in the last 6 digits", CRC32 in base62
with leading zeros (github.blog, "Behind GitHub's new authentication token formats"). The rule:
prefix + 30 chars + 6 chars, the 6 chars = the CRC32 of the 30 chars in base62 (`0-9A-Za-z`),
left-padded with `0`; the blog does not name the checksum input, the 30 random chars are the
established reading. `github_pat_` has no documented checksum. npm (`npm_`) and GitLab routable
tokens (`glpat-…`): no provider document confirms a checksum format, so none is checked.

### 5. Mask, fingerprint, location

- Mask (`maskValue`): a value of fewer than `MASK_MIN_LENGTH` = 12 chars → `<ruleId> (len N)`;
  otherwise the first `MASK_HEAD` = 4 chars, `…`, the last `MASK_TAIL` = 2 chars and
  ` (len N)`; whitespace in the shown chars becomes a space. A private key →
  `<header type> (body N chars)` (e.g. `RSA PRIVATE KEY (body 406 chars)`,
  `PuTTY ssh-rsa PRIVATE KEY (body 140 chars)`), no body character.
- Fingerprint: HMAC-SHA256 (hex, 64 chars) keyed by the `server_secrets` row `secret_fp_key`
  (32 random bytes stored base64url, created on first use, no env override). The input is the
  value; for a private key it is the body with every line break removed, so the same key pasted
  raw or with literal `\n` links. `secretId` = its first 16 hex chars. The key id (part of the scan
  config key) is the first 16 hex chars of SHA-256 over the key bytes.
- Location: the field's `command`, else its `filePath`, with every kept value of that field
  replaced by `[SECRET]`, cut to 300 chars. `filePath` is returned with the same replacement.
- Context (`valueContext(text, start, end)`, stored in `secret_findings.context`): never the value
  or a snippet. In the `CONTEXT_WINDOW` = 120 chars before the value, these anchored patterns are
  tried in order (key = `[A-Za-z_][\w.-]{0,63}`, an optional `Bearer|Basic|Token ` before the
  value is skipped): JSON `\?"key\?"\s*:\s*\?"?` → container `json`; `[?&]key=` → `url-query`;
  `--key[ =]` + optional quote → `cli-flag`; `Authorization:` / `X-…:` → `header` (key = the
  header name); `key\s*[=:]\s*` + optional quote → `env` (`=`) or `yaml` (`:`) — the key must not
  continue a host or an e-mail (`user@host.com:token` of `curl -u` is no key) and a YAML `:` is
  followed by a space or a quote. No match →
  container `text`, no key. `shape` = `{ len, charset }`, charset the first of `uuid`, `hex`,
  `alnum-lower`, `alnum`, `base64url`, `base64` that the whole value fits, else `mixed`.
  `keyword` = the first of a Group 3 rule's keywords found in its window (rule 3 / Group 3).
  Detectors 2 and 8 read the secret-like NAME with the same module (`assignedNameBefore`).

- **Duplicates**: within one line (a field with no `line`: within the field), a later detection
  with the same source, rule and fingerprint as an earlier one is dropped — one finding per
  (line, source, rule, value).
- **JWT claims** (`context.jwt`, rules `jwt`, `supabase-service-role`, `kubernetes-token`): the
  decoded header (`alg`, `typ`, `kid`) and the payload claims whose value is a string, a number, a
  boolean or a list of up to 10 strings / numbers — `iss`, `sub`, `aud`, `exp`, `iat`, `nbf`,
  `scope` first, then the rest in token order; each string cut to 200 chars, a claim name over 64
  chars and object claims dropped, and claims added only while the whole object stays within
  2048 bytes of JSON. Every claim string is first masked (`maskClaimText`): each run of 20+
  `[A-Za-z0-9+/=_-]` chars with a letter and either a digit or 16+ upper-case letters / digits in a
  row (a key id in a signed URL, a token) becomes
  `head…tail (len N)`. Never the signature, a raw part of the token or a full credential.
- **Paths relative to the repository** (`relativeToCwd`): `location` and `filePath` of a field
  whose line has a `cwd` store every absolute path under it relative to it (`docs/a.md`; `cwd`
  itself → `.`), in every form — Windows `X:\…`, `X:/…`, MSYS `/x/…`, Cygwin `/cygdrive/x/…`,
  case-insensitive for a Windows `cwd`; separators become `/`.

### 6. Attribution: line → fields (FR-5)

`extractFields` reads one line; the open-call map it is given is not mutated, the returned one
replaces it. Every field gets `line` (the index in the whole body), `occurredAt` (the line's
`timestamp`) and `messageId` (`message.id`, else the line `uuid`). Empty texts are dropped, except
an `out-of:file-read` result with a path (rule 1.4 / 9 need it).

| Line | Field(s) and source |
|---|---|
| `user`, `isMeta` or `isCompactSummary` | each text → `injected-meta` |
| `user` text starting `<bash-stdout>`, `<bash-stderr>`, `<local-command-stdout>`, `<local-command-stderr>` | `out-of:shell` |
| `user` text starting `<system-reminder>` | `injected-meta` |
| any other `user` text (typed text, `<bash-input>`, `<command-name>` / args) | `prompt` |
| `user` `tool_result` | its text parts joined by `\n` → `out-of:<family>` of the call found by `tool_use_id` in the map (the entry is then removed), with its `toolName`, `mcpServer`, `filePath`, `command`; an unknown id → `out-of:other` |
| `user` `toolUseResult` (the local duplicate of a result) | never read |
| `assistant` `text`, `thinking` | `model-text` (`redacted_thinking` is skipped) |
| `assistant` `tool_use` | `JSON.stringify(input)` → `into:<family>`; `filePath` = `input.file_path` / `notebook_path` / `path` for file tools, `command` = `input.command` for shell tools, `mcpServer` from `mcp__<server>__<tool>`; the call is added to the map |
| `attachment` `prompt_snapshot` | the `systemPrompt` strings → `injected-meta` (`tools` never read) |
| `attachment` `file`, `edited_text_file`, `selected_lines_in_ide`, `opened_file_in_ide`, `compact_file_reference` | content strings → `file-read`, `filePath` = `filename` / `path` |
| `attachment` `session_context`, `instructions`, `nested_memory`, `mcp_instructions_delta`, `*_reminder`, skills | `injected-meta` |
| any other `attachment` | `attachment` |
| any other typed line (`system`, `summary`, …) | strings of `content` / `summary` → `other` |

Attachment string leaves skip the top-level keys `type`, `tools`, `entries`, `toolInputCopies`,
`toolUseID`, `filename`, `displayPath`, `path`, `hookEvent`, `hookName`, `ideName`, `cliPrefix`.

Families (`toolFamily`): `shell` = `Bash`, `PowerShell` (`shellOfTool`) and `BashOutput`; `mcp` =
`mcp__*`; `file-write` = `Edit`, `Write`, `MultiEdit` (`EDIT_WRITE_TOOL_NAMES`), `NotebookEdit`;
`file-read` = `Read`, `Grep`, `Glob`, `NotebookRead`, `LS`; `web` = `WebFetch`, `WebSearch`;
`subagent` = `Task`, `Agent`; anything else `other`.

**Open-call map** (`OpenToolUseMap`, stored by the scan in `secret_scan_state.open_tool_uses`):
`tool_use_id` → `{ name, mcpServer?, filePath?, command? }`, at most `OPEN_TOOL_USES_MAX` = 200
entries (the oldest dropped first). It never holds a raw command: `redactCommand` replaces every
value the synchronous detectors find (custom rules, private keys) and every token of ≥ 20
`[A-Za-z0-9+=_.~-]` chars with a letter, a digit and entropy ≥ 3 by `[SECRET]`, then cuts it to
`OPEN_COMMAND_MAX` = 500. A long token right next to a path separator (`/` or `\` before or after
it) is a folder or file name and is never redacted. The `out-of:*` field always gets this redacted command, whether the call
came in the same append or an earlier one, so a full scan and an append scan give the same result.

**Git-status texts** (FR-9 sources) returned with the fields (`gitStatusTexts`, and `gitStatus`
with the repository each describes): the part of a `prompt_snapshot`
`systemPrompt` string from a line starting `gitStatus:` to its end; the `session_context`
attachment's `context.gitStatus`; the text of a shell `tool_result` whose call's command runs
`git status` (`git [-C dir] status`, any flags). The repository directory
(`otherRepoDir`) is `git -C <dir>` of the status call, else the last directory change before it in
the same command: `cd`, `chdir`, `pushd`, PowerShell `Set-Location` / `Push-Location` / `sl` (with
or without `-Path` / `-LiteralPath`), the directory quoted or bare and whatever follows it
(`2>/dev/null`, `&&`, `;`, `{ … }`) ignored — so `cd /d/x 2>/dev/null && { git status; }` and
`cd /d/x && npm i && git status` both count. Paths compare after `comparablePath`: quotes stripped,
`\` → `/`, and for a Windows session `cwd` the MSYS / Git Bash `/d/x` and `/cygdrive/d/x` forms →
`d:/x`, `.` / `..` resolved, compared case-insensitively. A relative directory is resolved against
`cwd`. `repoDir` = the directory's base name when it is neither `cwd`, inside it nor above it;
`cd client` (a subdirectory) is the same repository.

### 7. Key files in git status (FR-9)

`detectKeyFiles(text)` reads one git-status text. When it has a `Status:` line, only the lines
after it and before `Recent commits:` are read. A short line `XY path` (porcelain letters) counts
as: `A ` → `A`, `AM` → `AM`, `R?` → `R` (the path after ` -> `), `M `, ` M`, `MM` → `M`; anything
else (`??`, `!!`, `D`, `C`, `U`, `AD`) is skipped. A long-form line `new file:` → `A`,
`modified:` → `M`, `renamed:` → `R`; the untracked list has no prefix and is skipped. A line starting
`warning:`, `hint:`, `error:` or `fatal:` (git's `warning: in the working copy of '…'`) is skipped. A path seen
as `A` and `M` (staged new, then edited) is `AM`. Quotes around a path are removed; one entry per
path, in first-seen order.

A path counts only when its file name (case-insensitive) matches `KEY_FILE_PATTERNS`:
`pat.*` (looksLike `pat.*`), `id_rsa` / `id_dsa` / `id_ecdsa` / `id_ed25519` (looksLike
`SSH private key`), or the extension `.key`, `.pem`, `.p12`, `.pfx`, `.jks`, `.keystore`, `.ppk`
(looksLike `*.<ext>`). Output `{ path, status, looksLike, certBundle? }`; the file content is never
read. `certBundle: true` when a `.pem` name holds `bundle`, `chain` or `cert`, or `ca` as a word or
prefix (`ca-bundle.pem`, `cacert.pem`, `fullchain.pem`): probably a public certificate file.

The scan stores **one key-file finding per transcript, repository directory and path** (occurrence
key `log id | key-file | repoDir | path`, no line — git status repeats on every prompt), with
`context.repoDir` / `context.certBundle` and severity `low` for a certificate bundle, else `high`.

### 10. Key-file level and repository visibility

The level of a key file is computed **at read time** (`keyFileLevel`), from its context and the
repository being viewed (`repoExposureOf(repoUrl, manual, probe)`): a repo_url that is a local-path
identity (`<email>/<path>`) is `local`; otherwise `isPublic` is the owner's manual setting, else
the probe's answer when it is not `unknown`, else null.

| Context / repository | Level | Severity |
|---|---|---|
| `certBundle` | `cert-bundle` | `low` |
| `repoDir` that maps to exactly one of the owner's local-only repositories (`matchOtherRepo`: a local-path identity whose last segment is `repoDir`, case-insensitive) | `other-repo-local` | `low` |
| `repoDir` (another repository; no match, its remote is unknown) | `other-repo` | `high` |
| local-only repository (no remote) | `local` | `low` |
| remote, `isPublic` true | `public` | `critical` |
| remote, `isPublic` false or null | `remote` | `critical` |

**Probe target** (`visibilityProbeTarget`): `https://github.com/<owner>/<repo>` →
`https://api.github.com/repos/<owner>/<repo>`; `https://gitlab.com/<path>` (two or more segments) →
`https://gitlab.com/api/v4/projects/<URL-encoded path>`; `https://bitbucket.org/<owner>/<repo>` →
`https://api.bitbucket.org/2.0/repositories/<owner>/<repo>`; every segment `[A-Za-z0-9._-]{1,100}`,
no credentials in the URL. Any other host or a local identity → no probe.

**Answer** (`visibilityFromResponse`): 404 → `private` (`not-found`); 403 / 429 → `unknown`
(`rate-limited`); 5xx → `unknown` (`server-error`); 3xx (redirects are not followed) → `unknown`
(`redirect`); another non-200 → `unknown` (`unexpected`); a timeout / network failure → `unknown`
(`timeout` / `offline`).

**Next check** (`nextCheckDelayMinutes(visibility, failures)`): a definite answer (public /
private) is checked again after 24 h; an `unknown` one after 10 min, 1 h, 6 h, then every 24 h, by
the number of consecutive failures including this one.

200: GitLab → `public` (an anonymous caller only sees public projects);
GitHub `private` / Bitbucket `is_private` false → `public`, true → `private`, missing →
`unknown` (`unexpected`).

### 8. Team patterns (FR-2b)

**Save check** (`validateTeamPattern`), first failure wins: `empty`; `too-long` (> 1000 chars);
`invalid-regex` (does not compile with flag `g`); the safety check; `no-match-example` (no
must-match example); `time-limit` (the examples run hit the limit); `example-failed` (a must-match
example did not match, or a must-not-match one did). The safety check (`teamPatternSafetyError`)
walks the regex once, skipping escapes and character classes:

- `backreference`: `\1`…`\9` or `\k<` outside a class;
- `nested-quantifier`: a group followed by a repeating quantifier (`*`, `+`, `{n,}`, `{n,m}` with
  m ≥ 2, `{n}` with n ≥ 2) whose content, at any depth, has a quantifier other than `?` (`*`, `+`,
  any `{…}`). `?` never counts, so `(?:_[a-z]+)?` is safe; `(a|aa)*b` passes the check and is left
  to the time limit.

Examples run through the same runner as the scan, and a match is kept only when it passes the
placeholder filter, so an example behaves as in the scan. `results` = one
`{ example, expected: 'match' | 'no-match', matched, mask }` per example (must-match first); the
mask is `maskValue(match, 'team')` of the first kept match, never the value.

**Scan** (`runTeamPattern`): each applicable pattern runs **once per `detectSecrets` call** (one
transcript, or the new lines of an append) over all field texts, in a fresh `node:vm` context with
`timeout` = `SECRET_PATTERN_TIME_LIMIT_MS` (default 50 ms). Zero-length matches are skipped; at most 10 000
matches per call. On a timeout the pattern yields nothing for this call and
`onTeamPatternTimeout(id)` is called (the scan disables it with reason `time-limit`). A match
becomes a candidate with rule `team.<id>`, category `team`, rank 2, the pattern's own severity and
`teamPatternId`, and then goes through the filters and the merge like any other candidate.

**Repository patterns** (2026-12-08 secret-settings-layout) are passed in the same `teamPatterns`
list with `scope: 'repo'`: the same save check, runner and time limit, but the candidate's rule is
`repo.<id>`, it carries no `teamPatternId`, and a timeout calls `onRepoPatternTimeout(id)`. Row:
SD-341.

### 9. Secret-file list (FR-12)

A file read (`out-of:file-read` or `file-read`) with no kept value whose `filePath` matches one of
the context's `secretFileGlobs` is an `info` finding with rule `secret-file-read` (category
`secret-file-read`, mask = file name, no fingerprint), instead of detector 9. A glob may keep its
`Read(...)` wrapper. Paths compare with `/` separators, case-insensitive. `**/` = any directories,
`**` = anything, `*` / `?` = within one segment, `{a,b}` and `[…]` as usual, a trailing `/` = all
below. `//abs` is an absolute path, `~/` a home directory (`~`, `/home/<u>`, `/Users/<u>`,
`/root`). Any other glob (`./x`, `/x`, `x`) is relative to a root the scan does not know, so it
matches at any directory boundary of the path; this can only add `info` findings.

## Rule catalogue

Shapes below are regexes; `v` is the value. Every token rule has a boundary of no `[\w-]` before
or after unless noted.

**Group 0** (category `precise`): `jwt` (`eyJ…\.eyJ…\.…`, each part ≥ 10 `[\w-]`, header must
base64url-decode to a JSON object); `supabase-service-role` (a JWT whose payload has
`"role":"service_role"`); `kubernetes-token` (`token:` + JWT); `google-api-key` `AIza[\w-]{35}`;
`jira-dc-pat` (`[MNO][A-Za-z0-9+/]{43}` decoding to `^\d{6,}:`); `azure-devops-pat`
`[A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4}`; `azure-devops-pat-legacy` `[a-z2-7]{52}` with a letter and a
digit and entropy ≥ 4; `youtrack-token` `perm[:-]<b64>.<b64>.[A-Za-z0-9]{20,}`;
`atlassian-api-token` `AT[AC]TT3[A-Za-z0-9_\-=]{150,}`; `loghub-api-key`
`[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}` with a digit in both secret parts; the AWS key id is the
preset with `enableIDScanRule`; private keys per rule 1.2.

**Group 1** (category `precise`): `anthropic-admin-key` `sk-ant-admin01-[\w-]{93}AA`;
`anthropic-oauth-token` `sk-ant-oat01-[\w-]{80,128}`; `xai-api-key` `xai-[0-9a-zA-Z_]{80}`;
`openrouter-api-key` `sk-or-v1-[0-9a-f]{64}`; `replicate-api-token` `r8_[0-9A-Za-z_-]{37}`;
`perplexity-api-key` `pplx-[a-zA-Z0-9]{48}`; `huggingface-org-token` `api_org_[A-Za-z]{34}`;
`langsmith-api-key` `lsv2_(pt|sk)_[a-f0-9]{32}_[a-f0-9]{10}`; `gitlab-token` (`gldt-`, `glrt-`,
`glft-`, `glsoat-`, `glffct-`, `glimt-`, `glagent-`, `gloas-` + `[\w-]{20,}`, `glcbt-`,
`glptt-[0-9a-f]{40}`, `GR1348941[\w-]{20}`); `gitlab-routable-pat`
`glpat-[\w-]{27,300}\.[0-9a-z]{9}`; GitHub checksum (rule 4); `pypi-token`
`pypi-AgEIcHlwaS5vcmc[\w-]{50,1000}`; `docker-oauth-token` `dckr_oat_[\w-]{32}`; `npmrc-auth`
`//host/:_(authToken|auth|password)=v`; `docker-config-auth` (`"auth":"v"` with `auths` in the
field); `azure-entra-client-secret` `[a-zA-Z0-9_~.]{3}\dQ~[a-zA-Z0-9_~.-]{31,34}`;
`azure-storage-connection-string` (`AccountKey=` 86 base64 + `==`); `azure-sas-token`
(`sv=<date>&…sig=v`); `azure-app-configuration` (`…azconfig.io;Id=…;Secret=v`);
`google-oauth-client-secret` `GOCSPX-[A-Za-z0-9_-]{28}`; `google-oauth-access-token`
`ya29\.[A-Za-z0-9_-]{10,}`; `google-adc-refresh-token` (`"refresh_token":"v"` with
`authorized_user` in the field); `digitalocean-token` `do[por]_v1_[a-f0-9]{64}`;
`terraform-cloud-token`; `supabase-token` (`sbp_`, `sb_secret_`); `doppler-token`;
`pulumi-token`; `flyio-token`; `heroku-api-key`; `openshift-token`; `planetscale-token`;
`age-secret-key`; `alibaba-access-key-id`; `stripe-webhook-secret` `whsec_[A-Za-z0-9]{32,}`;
`slack-workflow-webhook` (the path after `hooks.slack.com/workflows|triggers/`);
`discord-webhook` (the 68-char token after `/api/webhooks/<17-19 digits>/`); `telegram-bot-token`
`\d{8,10}:A[\w-]{34}`; `notion-legacy-token` (`secret_[A-Za-z0-9]{43}` with `notion` anywhere in
the field, case-insensitive); `sentry-token`; `newrelic-key`; `grafana-legacy-key`;
`dynatrace-token`; `postman-api-key`; `airtable-pat`; `twilio-api-key` `SK[0-9a-fA-F]{32}`;
`brevo-api-key`; `sourcegraph-token`; `rubygems-api-key`; `clojars-token`; `harness-token`;
`kubernetes-client-key` (`client-key-data:` ≥ 100 base64); `kubernetes-secret-manifest` (with
`kind: Secret`, every `name: <base64 ≥ 8>` line after `data:`); `aws-session-token`
(≥ 100 base64); `nuget-cleartext-password`; `pypirc-password` (`password = v` in a field with
`[pypi]` / `[testpypi]`). The exact regexes are in `secret-rules.ts`.

**Group 2** (category `context`; value length ≥ `CONTEXT_MIN_LENGTH` = 8; detectors 2 and 3 also
entropy ≥ `CONTEXT_MIN_ENTROPY` = 3.5): `context.curl-auth` (1: `-H "Authorization: Bearer|Basic|
Token v"`, `-H "X-Api-Key: v"`, `-u user:v`, in a field containing `curl`); `context.db-password`
(3: `mysql(dump) … -pv` / `--password=v`, `PGPASSWORD=v`, `MYSQL_PWD=v`, `sqlcmd … -P v`,
`mongo(sh) … -p v`, `redis-cli … -a v`); `context.shell-assignment` (2: `export|set|setx|$env:NAME
= v`, or `NAME=v <command>` at a line / command start, NAME secret-like: one `_`-separated segment
is `PAT` or ends in `KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `PASSWD`, `CREDENTIAL(S)`);
`context.git-credentials-url` (4: `git clone|push|pull|fetch|remote add|set-url https://user:v@`,
and `git remote -v` output in `out-of:shell`); `context.mcp-argument` (5: only `into:mcp`, JSON key
`api_key`, `apikey`, `api-key`, `token`, `access_token`, `password`, `secret`, `client_secret`,
`authorization` with a string value ≥ 12 chars, a leading `Bearer|Basic|Token ` skipped);
`context.token-cli-output` (6: an `out-of:shell` field whose command is `gh auth token`,
`glab auth status … -t`, `az account get-access-token`, `gcloud auth [application-default]
print-access-token`, `aws sts get-session-token`, `aws configure get …secret…`,
`vault print token`, `npm token create` or `op read`: the whole output when it is one token, or
`accessToken|SecretAccessKey|SessionToken|Token: v` with v ≥ 16); `context.cli-credential-write`
(7: `aws configure set aws_secret_access_key v`, `docker login … -p|--password v`,
`npm config set //…:_authToken v`, `kubectl create secret … --from-literal=k=v`);
`context.env-dump` (8: an `out-of:shell` field of `env`, `printenv`, `set`, `Get-ChildItem env:`,
`docker inspect`, `kubectl get secret … -o yaml`, `heroku config`: each `NAME=v`, `NAME: v` or
`NAME  v` line with a secret-like NAME); detector 9 (rule 1.4); `context.pkcs12-password` (10:
`-passin|-passout|-password pass:v` in a field mentioning `.pfx` / `.p12`).

**Group 3** (category `keyword`, one severity lower): the value regex must be preceded, within
`KEYWORD_WINDOW` = 40 chars, by one of its keywords (case-insensitive), and (except Discord) hold a
letter and a digit: `keyword.mistral` (`mistral`, `MISTRAL_API_KEY`; `[A-Za-z0-9]{32}`),
`keyword.cohere` (`cohere`, `CO_API_KEY`, `COHERE_API_KEY`; `{40}`), `keyword.deepseek`
(`sk-[a-z0-9]{32}`), `keyword.together` (`[a-f0-9]{64}`), `keyword.fireworks`
(`fw_[a-zA-Z0-9]{20,40}`), `keyword.elevenlabs` (`ELEVEN_API_KEY`; `sk_[a-f0-9]{48}`),
`keyword.datadog` (`DD_API_KEY`, `DD_APP_KEY`; `[a-z0-9]{32,40}`), `keyword.jfrog` (`jfrog`,
`artifactory`; `[a-z0-9]{73}|{64}`), `keyword.bitbucket`, `keyword.netlify`, `keyword.mailgun`
(`key-[a-f0-9]{32}`), `keyword.cloudflare` (`CF_API_KEY`; `[a-f0-9]{37}|[\w-]{40}`),
`keyword.atlassian` (`jira`, `confluence`, `atlassian`; `[a-z0-9]{20}[a-f0-9]{4}` with a letter
`g`–`z`: an all-hex value is an id such as a Jira `accountId`; a random token of this shape is
all-hex with p ≈ 3e-9),
`keyword.discord-bot` (`[\w-]{24}\.[\w-]{6}\.[\w-]{27}`).

### Shapes checked against provider sources (the **verify** rows of the catalogue), 2026-12-07

- Anthropic admin key: gitleaks `anthropic-admin-api-key` is `sk-ant-admin01-[\w-]{93}AA`, used
  as is. Anthropic OAuth `sk-ant-oat01-`: the prefix is in Anthropic's Workload Identity
  Federation reference; no published length, so the catalogue's `{80,128}` stays.
- Google OAuth client secret: `GOCSPX-` + 28 chars, per the TruffleHog Google OAuth2 detector
  pattern (`GOCSPX-[0-9A-Za-z_-]{28}`); gitleaks has no such rule.
- Stripe webhook secret: Stripe documents the `whsec_` prefix with no fixed length, so
  `whsec_[A-Za-z0-9]{32,}` (minimum only).
- Telegram bot token: `<8–10 digits>:AA<body>` per the OpenRouter secret-format list; the rule's
  `A[\w-]{34}` covers the `AA` variant (the second `A` is part of the 34).

## Edge cases

- AWS doc examples never match: SD-002, SD-003.
- GitHub checksum fails → one level lower: SD-005 (passes: SD-004).
- One value, several rules → one finding: SD-012 (supabase vs jwt), SD-013 (kubeconfig vs jwt),
  SD-149 (db-password vs shell-assignment, same rank, earlier rule), SD-155 (preset vs
  detector 4), SD-138 (private key vs preset privatekey).
- `curl … Bearer $TOKEN` (a variable) → no match: SD-146; literal token → match: SD-145.
- `DD_API_KEY=` keyword match: SD-183; the same value with no keyword: SD-184.
- `keyword.atlassian` rejects an all-hex value: Jira JSON `accountId` SD-273, `jira user` + 24 hex
  SD-274, `557058:<uuid>` SD-275; a value with `g`–`z` in shell output is still a `low` hit SD-276.
- Context: JSON `accountId` (24 hex) SD-272, a `--token=` CLI flag SD-277, a `PASSWORD=` env
  assignment SD-278, keyword and no key SD-276.
- Jira DC PAT decodes to `<id>:` (SD-016); random 44-char base64 (SD-017).
- Private keys: full RSA PEM SD-138, OPENSSH cut after 3 lines SD-139, literal `\n` in JSON SD-140,
  PuTTY SD-141, ENCRYPTED one level lower SD-142, bare header SD-143, a too-short first line SD-144.
- Placeholders: SD-117, SD-199..SD-206.
- A value under 12 chars → `<rule> (len N)`: SD-147.
- Same value in two fields → same `secretId`: SD-207; private key fingerprint over its body:
  SD-208.
- Location with the value replaced: SD-145, SD-160, SD-207.
- Round 2 false-positive fixes: change-me SD-279, dummy SD-280, weak URL password SD-281 / SD-282,
  assignment values with quotes / commas / under 8 chars SD-283 / SD-284, AWS account id SD-285,
  checksums (gho_ passes SD-286, ghr_ fails → nothing SD-287, ghp_ fails SD-005), *_FILE names and
  path values SD-288, cert bundles SD-289, git warning lines SD-290, another repository SD-291,
  the `cat .env` floor SD-292 (and SD-007, SD-138, SD-139, SD-209, SD-216), duplicates SD-293, JWT
  claims SD-294, probe targets SD-295..SD-299, answers SD-300..SD-310, key-file levels
  SD-311..SD-317. The UI rule catalog covers every emittable rule id: SD-318. `user@host:token`
  is no YAML key: SD-319. Every path form of another repository (MSYS `/d/…` with
  `2>/dev/null && { … }`, `/cygdrive/…`, a quoted backslash path, PowerShell `Set-Location -Path`,
  a `cd` earlier in the chain, a relative `cd client` and an MSYS path inside `cwd` in another
  letter case): SD-320. Retry schedule of the visibility check: SD-321..SD-327. Round-5 rules: the Kubernetes `data:`
  block and id-like keys SD-328, a valid JWT SD-329, a GitHub image-link JWT with a masked claim
  SD-330, an AWS key id alone SD-331, curl / openssl on the same line SD-332 / SD-333, paths
  relative to `cwd` SD-334, path segments never redacted SD-335, another repository mapped to a
  local one SD-336 and an ambiguous folder name SD-337; an expired JWT SD-294. Documentation words
  SD-338, a `.env` printed through `ssh '…'` SD-339, `sudo` and secrets-named files SD-340.
- Credential file read with no value → info finding: SD-168; `.pub` SD-169; `.env` SD-170.
- Detector 5 only for `into:mcp`: SD-159.
- AC-3 chain prompt → `into:shell` → `out-of:file-read` → `into:mcp` with severities, and the
  `toolUseResult` duplicate not scanned: SD-209.
- Append attribution through the stored open-call map, and an unknown `tool_use_id` →
  `out-of:other`: SD-210.
- FR-5 labels for every line shape: SD-211. A redacted command in the map: SD-212.
- Group 3 one level lower per source: SD-213 (and SD-183); encrypted key lower: SD-142.
- AC-4 a file read with no secret → nothing: SD-214; on the secret-file list → `info`: SD-215; a
  listed file that holds a secret → the secret only: SD-216.
- AC-7 key files: short form SD-217, long form SD-218, the three sources SD-219.
- AC-2b save check: ok SD-220, nested quantifiers SD-221/SD-222, backreferences SD-223/SD-224,
  invalid / empty SD-225/SD-226, a failing example SD-227, no must-match example SD-228,
  `(a|aa)*b` passes the check SD-229, `?` is not repeating SD-230, placeholder example SD-231.
- Team pattern in the scan, and a tie with a preset rule: SD-232.
- Every other enabled preset rule, a match and a near-miss each (prompt = critical): npm
  SD-234/SD-235, slack SD-236 (token), SD-237 (incoming webhook), SD-238, openai SD-239/SD-240,
  groq, huggingface, linear, notion, sendgrid, shopify, grafana (service account and cloud token),
  1password (an `ops_` token whose base64 is a JSON object; not JSON → no match), hashicorp-vault,
  vercel, databricks, docker, figma, cloudflare, tailscale: SD-241..SD-271. preset `gcp` checks only
  a `.json` / `.p12` file and the transcript is linted as one `.txt` source, so a service-account
  JSON in a prompt is not reported by it: SD-233.

## Examples

Row kinds, by input:

- `fields` (each `text` / `command` is a string or an array of parts joined by the test, so no
  fake key is ever contiguous in the repo), with optional `teamPatterns` and `secretFileGlobs`;
- `lines`: transcript lines run through `extractFields` (a secret-looking string inside a line is
  written `{"$join": [parts]}`), with an optional `appendAt` (lines before it are an earlier
  append: extracted, the map JSON round-tripped, not detected); `expected` may add `fields`
  (subset per field, count must match), `keyFiles` (from the git-status texts) and
  `openToolUseIds` (the map's keys after the last line);
- `gitStatus`: `detectKeyFiles`, `expected.keyFiles` compared exactly;
- `teamPattern`: `validateTeamPattern`, `expected.validation` compared as a subset (an echoed
  `example` in its `results` may be written `{"$join": [parts]}` too);
- `repoUrl`: `visibilityProbeTarget`, `expected.probe` (the target or null);
- `probe`: `{ host, response }` → `visibilityFromResponse`, `expected.visibility`;
- `keyFile`: `{ context, repoUrl, manual?, probe? }` → `repoExposureOf` + `keyFileLevel`,
  `expected.level` = `{ level, severity, isPublic }`;
- `backoff`: `{ visibility, failures }` → `nextCheckDelayMinutes`, `expected.delayMinutes`;
- `ruleCatalog`: every rule id the engine can emit — the preset's `preset.<rule>.<messageId>`
  (from the preset's own `messages`, `filter-comments` skipped), every `CUSTOM_RULES` id, and
  `private-key`, `key-file`, `secret-file-read`, `context.credential-file-read`, `team` — has a
  `title` and an `about` in the client catalog
  `client/src/viewer/pages/repository/secrets/secret-rule-info.json`; `expected.missing` lists
  the ids without one (empty).

`lines` rows may also assert `expected.gitStatus` (the repository directory of each git-status text).

All rows take an optional `fpKey` (hex; default 32 zero bytes). `expected.detections` lists the
detections in output order; each is compared as a subset (`objectContaining`) and the count must
match. The test also checks every detection holds no value text and that `secretId` is the first
16 hex chars of a 64-hex `fingerprint`. Fake values were generated with a seeded PRNG; GitHub
tokens carry a real or a broken CRC32. The team-pattern time limit is timing-based and is checked
in the scenario, not in rows.

Rows (340): [`docs/algorithm-examples/secret-detection.json`](../../algorithm-examples/secret-detection.json)
— test data for the table test; match and non-match rows for every Group 0–3 rule and every
enabled preset rule, private keys,
filters, merge, masks and fingerprints, attribution of transcript lines, key files and team
patterns.

## Mutations

- Placeholder filter skipped → SD-117, SD-199..SD-206 fail.
- Merge keeps all overlapping hits → SD-012, SD-013, SD-138, SD-149, SD-155 return two detections.
- Rank order inverted (context beats preset) → SD-155 reports `context.git-credentials-url`.
- Mask shows chars for a short value → SD-147.
- Fingerprint over the raw private-key block (line breaks kept) → SD-208's `secretId` differs.
- GitHub checksum over prefix + body → SD-004 becomes `high`.
- Keyword window ignored → SD-172..SD-198 non-match rows match.
- `toolUseResult` scanned → SD-209 returns a fifth detection.
- Open-call map not carried across appends → SD-210 reports `out-of:other` for the Read result.
- Raw command kept in the map → SD-212's `command` holds the password.
- `??` or long-form untracked lines counted → SD-217 / SD-218 list `id_rsa` / `secret.ppk`.
- Safety check ignores depth or `\k<` → SD-222 / SD-224 save; `?` counted as repeating → SD-230
  is rejected.
- Team hits produced before built-in rules → SD-232 reports `team.8` for the GitHub token.
- Secret-file list ignored → SD-215 returns nothing.
- All-hex check dropped from `keyword.atlassian` → SD-273 / SD-274 report a keyword finding.
- Checksum failure only lowers the severity again → SD-005 / SD-287 report a finding.
- Severity floor ignored → SD-007 / SD-292 stay `medium`.
- Key files keyed by line again, or levels taken from the stored severity → SD-291 / SD-311..SD-317.
- 404 read as unknown, or a redirect followed → SD-302 / SD-305.
- Context patterns tried in another order (env before JSON) or no `--flag` pattern → SD-272 /
  SD-277 report the wrong key or container.

## Where the result is visible

Repo › Secrets report, Session › Secrets tab and the Logs markers (rule, source, severity, mask,
`secretId` links, and the plain-language diagnosis and `key · shape` chip built from `context`),
all built from the stored detections; the value itself is never stored or
shown.
