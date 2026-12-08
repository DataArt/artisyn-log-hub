---
type: "Research"
title: "Secret audit — detection rule catalogue"
description: "Every detection rule of the transcript secret audit beyond secretlint's recommend preset: precise formats, context detectors, keyword detectors, with their shapes and sources."
tags: [secrets, detection, rules, gitleaks, trufflehog]
generated: { by: "claude:opus-5.5", at: "2026-12-06T23:59:00+04:00" }
---

# Secret audit — detection rule catalogue

Referenced by FR-2 of [requirements.md](requirements.md). Shapes come mostly from the gitleaks default
config (G, https://github.com/gitleaks/gitleaks/blob/master/config/gitleaks.toml) and trufflehog
detectors (T, https://github.com/trufflesecurity/trufflehog/tree/main/pkg/detectors). Rows marked
**verify** were taken from memory and must be checked against the provider's docs when the rule is
written. Every rule gets match and non-match rows in the one algorithm rows file (FR-2c).

`B` = the gitleaks boundary suffix ``(?:[`'"\s;]|\\[nr]|$)`` or `\b`; every rule ends in it.

## Already in secretlint `rule-preset-recommend` 13.1.0 (kept as is)

aws (secret key next to its name), gcp (service-account JSON file only), privatekey (full PEM),
npm `npm_`, slack `xox[bpaor]-` + `hooks.slack.com/services`, basicauth URL, openai (`T3BlbkFJ`
marker), anthropic `sk-ant-api0N-`, groq `gsk_`, huggingface `hf_`, linear `lin_api_`, notion
`ntn_`, sendgrid `SG.`, shopify `shp*_`, stripe `[sr]k_(live|test)_`, github `gh[pousr]_` /
`github_pat_`, gitlab `glpat-`, grafana `glc_` / `glsa_`, 1password `ops_`, database connection
strings (mongodb / mysql / postgres), hashicorp vault `hvs.` / `hvb.` / `hvr.`, vercel `vc[pciark]_`,
databricks `dapi`, docker `dckr_pat_`, figma `figd_`, cloudflare `cf(k|ut|at)_`, tailscale `tskey-`.

## Group 0 — custom rules from the PoC

AWS Access Key ID (`enableIDScanRule: true`), JWT `eyJ…\.eyJ…\.…`, Google API key `AIza[\w-]{35}`,
Jira / Confluence DC PAT (44-char base64 decoding to `<numeric id>:…`), Azure DevOps PAT, YouTrack
`perm:` / `perm-`, Atlassian `ATATT3…` / `ATCTT3…`, Log Hub API key format 2
`[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}`, private keys per FR-2a.

## Group 1 — precise formats (prefix, length or checksum)

| Rule | Shape | Src |
|---|---|---|
| Anthropic admin / OAuth | `sk-ant-(?:admin01\|oat01)-[\w-]{80,128}` — OAuth length **verify** | G, T |
| xAI | `xai-[0-9a-zA-Z_]{80}` | T |
| OpenRouter | `sk-or-v1-[0-9a-f]{64}` | T |
| Replicate | `r8_[0-9A-Za-z_-]{37}` | T |
| Perplexity | `pplx-[a-zA-Z0-9]{48}` | G |
| Hugging Face org | `api_org_[A-Za-z]{34}` | G |
| LangSmith | `lsv2_(?:pt\|sk)_[a-f0-9]{32}_[a-f0-9]{10}` | T |
| GitLab non-PAT | `gldt-`, `glrt-`, `glptt-[0-9a-f]{40}`, `glcbt-…`, `glft-`, `glsoat-`, `glffct-`, `glimt-`, `glagent-`, `gloas-`, `GR1348941[\w-]{20}`; routable `glpat-…\.[0-9a-z]{9}` | G |
| GitHub checksum | `gh[pousr]_` last 6 chars = base62 CRC32 of the rest; a failed checksum lowers confidence | GitHub blog |
| PyPI | `pypi-AgEIcHlwaS5vcmc[\w-]{50,1000}` | G |
| Docker OAuth | `dckr_oat_[\w-]{32}` | T |
| `.npmrc` | `//[^\s:]+/:_(?:authToken\|auth\|password)\s*=\s*\S+` | G |
| Docker `config.json` | `"auths"` … `"auth"\s*:\s*"[A-Za-z0-9+/=]{8,}"` | G |
| Azure Entra client secret | `[a-zA-Z0-9_~.]{3}\dQ~[a-zA-Z0-9_~.-]{31,34}` | G, T |
| Azure storage connection string | `DefaultEndpointsProtocol=https?;AccountName=…;AccountKey=[A-Za-z0-9+/]{86}==` | T |
| Azure SAS | `[?&]sv=\d{4}-\d{2}-\d{2}&.*?\bsig=[A-Za-z0-9%+/=]{10,}` | T |
| Azure App Configuration | `Endpoint=https://…\.azconfig\.io;Id=…;Secret=…` | T |
| Google OAuth client secret | `GOCSPX-[A-Za-z0-9_-]{28}` — length **verify** | GH |
| Google OAuth access token | `ya29\.[A-Za-z0-9_-]{10,}` | T |
| Google ADC JSON | `"type": "authorized_user"` with `"refresh_token"` | T |
| DigitalOcean | `do[por]_v1_[a-f0-9]{64}` | G |
| Terraform Cloud | `[a-z0-9]{14}\.atlasv1\.[a-z0-9_=-]{60,70}` | G |
| Supabase | `sbp_[a-z0-9]{40}`, `sb_secret_[A-Za-z0-9_-]{30,}`; JWT with `"role":"service_role"` | T |
| Doppler | `dp\.pt\.[a-zA-Z0-9]{43}` | G |
| Pulumi | `pul-[a-f0-9]{40}` | G |
| Fly.io | `fo1_[\w-]{43}`, `fm[12][ar]?_[A-Za-z0-9+/]{100,}` | G |
| Heroku v2 | `HRKU-AA[0-9a-zA-Z_-]{58}` | G |
| OpenShift | `sha256~[\w-]{43}` | G |
| PlanetScale | `pscale_(?:tkn\|oauth\|pw)_[\w=.-]{32,64}` | G |
| age | `AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}` | G |
| Alibaba key id | `LTAI[a-zA-Z0-9]{20}` | G |
| Stripe webhook | `whsec_[A-Za-z0-9]{32,}` — **verify**; `sk_live_` critical, `sk_test_` lower | GH |
| Slack workflow webhook | `hooks\.slack\.com/(?:workflows\|triggers)/[A-Za-z0-9+/]{43,56}` | G |
| Discord webhook | `https://discord(?:app)?\.com/api/webhooks/\d{17,19}/[\w-]{68}` | T |
| Telegram bot | `\d{8,10}:A[\w-]{34}` — `AA` variant **verify** | G |
| Notion legacy | `secret_[A-Za-z0-9]{43}` with a `notion` keyword | G |
| Sentry | `sntryu_[a-f0-9]{64}`, `sntrys_eyJpYXQiO[A-Za-z0-9+/=_]{50,}` | G |
| New Relic | `NRAK-[A-Z0-9]{27}`, `NRII-[\w-]{32}`, `NRJS-[a-f0-9]{19}` | G |
| Grafana legacy | `eyJrIjoi[A-Za-z0-9]{70,400}` | G |
| Dynatrace | `dt0c01\.[A-Z0-9]{24}\.[A-Z0-9]{64}` | G |
| Postman | `PMAK-[a-f0-9]{24}-[a-f0-9]{34}` | G |
| Airtable PAT | `pat[A-Za-z0-9]{14}\.[a-f0-9]{64}` | G |
| Twilio API key | `SK[0-9a-fA-F]{32}` (an `AC…` Account SID alone is not a finding) | G, T |
| Brevo | `xkeysib-[a-f0-9]{64}-[a-z0-9]{16}` | G |
| Sourcegraph, RubyGems, Clojars | `sgp_…`, `rubygems_[a-f0-9]{48}`, `CLOJARS_[a-z0-9]{60}` | G |
| Harness | `(?:pat\|sat)\.[\w-]{22}\.[A-Za-z0-9]{24}\.[A-Za-z0-9]{20}` | G |
| Kubernetes | `client-key-data:\s*[A-Za-z0-9+/=]{100,}`, kubeconfig `token:` JWT, `kind: Secret` + `data:` | G |
| AWS session token | `aws_session_token\s*[=:]\s*["']?[A-Za-z0-9/+=]{100,}` | G |
| NuGet | `<add key="ClearTextPassword" value="…"/>` | G |
| `.pypirc` | `[pypi]` / `[testpypi]` section + `password = …` | G |

## Group 2 — context detectors (where the value sits, not its shape)

Category `context`. The value must pass the placeholder filter and a length / entropy floor
(length ≥ 8; for detectors 2 and 3 entropy ≥ 3.5).

1. `curl` auth: `-H "Authorization: (Bearer|Basic|Token) …"`, `-H "X-Api-Key: …"`, `curl -u user:pass`.
2. Secret-named assignment in a shell command: `export` / `set` / `$env:` / `NAME=value cmd` where
   NAME contains `KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `PASSWD`, `PAT`, `CREDENTIAL`; `$VAR` /
   `${…}` values are skipped.
3. DB password on a command line: `mysql(dump)? -p<value>`, `PGPASSWORD=`, `MYSQL_PWD=`,
   `sqlcmd -P`, `mongo(sh)? -p`, `redis-cli -a`.
4. Git URL with credentials: `git clone|push|remote add|set-url https://user:token@…`, and
   `git remote -v` output with userinfo.
5. MCP call arguments: JSON keys `api_key`, `apikey`, `token`, `password`, `secret`,
   `authorization` with a string value ≥ 12 chars inside an MCP `tool_use` input.
6. Token-printing CLI: the `tool_result` of `gh auth token`, `glab auth status -t`,
   `az account get-access-token`, `gcloud auth print-access-token`, `aws sts get-session-token`,
   `aws configure get …secret…`, `vault print token`, `npm token create`, `op read` is a secret by
   definition (mask only).
7. Credential written through a CLI: `aws configure set aws_secret_access_key`,
   `docker login -p|--password`, `npm config set //…:_authToken`, `kubectl create secret … --from-literal=`.
8. Environment dump: the `tool_result` of `env`, `printenv`, `set`, `Get-ChildItem env:`,
   `docker inspect`, `kubectl get secret -o yaml`, `heroku config` — every `NAME=value` with a
   secret-like NAME (list of detector 2).
9. Credential file read — extends the FR-12 default list: `~/.ssh/id_*` (not `.pub`),
   `~/.aws/credentials`, `~/.kube/config`, `~/.docker/config.json`, `~/.npmrc`, `~/.pypirc`,
   `~/.netrc`, `~/.git-credentials`, `~/.config/gh/hosts.yml`, `*.pem`, `*.p12`, `*.pfx`
   (informational "secret file read" unless a value is found).
10. PKCS#12 password: a `.pfx` / `.p12` path with `-passin pass:…` / `-password pass:…`.

## Group 3 — keyword detectors (no prefix; lower confidence)

Category `keyword`, shown with a "low confidence" chip, one severity below the same source would
give. A match needs the provider keyword or its env-var name within 40 chars before the value.

| Provider | Keyword / env var | Value |
|---|---|---|
| Mistral | `mistral`, `MISTRAL_API_KEY` | `[A-Za-z0-9]{32}` |
| Cohere | `cohere`, `CO_API_KEY`, `COHERE_API_KEY` | `[A-Za-z0-9]{40}` |
| DeepSeek | `deepseek`, `DEEPSEEK_API_KEY` | `sk-[a-z0-9]{32}` |
| Together | `together`, `TOGETHER_API_KEY` | `[a-f0-9]{64}` |
| Fireworks | `fireworks`, `FIREWORKS_API_KEY` | `fw_[a-zA-Z0-9]{20,40}` |
| ElevenLabs | `elevenlabs`, `ELEVEN_API_KEY` | `sk_[a-f0-9]{48}` |
| Datadog | `datadog`, `DD_API_KEY`, `DD_APP_KEY` | `[a-z0-9]{32,40}` |
| JFrog | `jfrog`, `artifactory` | `[a-z0-9]{64}` / `{73}` |
| Bitbucket | `bitbucket` | `[a-z0-9]{32}` / `[a-z0-9=_-]{64}` |
| Netlify | `netlify`, `NETLIFY_AUTH_TOKEN` | `[a-z0-9=_-]{40,46}` |
| Mailgun | `mailgun` | `key-[a-f0-9]{32}` |
| Cloudflare legacy | `cloudflare`, `CF_API_KEY` | `[a-f0-9]{37}` / `[\w-]{40}` |
| Atlassian legacy | `jira`, `confluence`, `atlassian` | `[a-z0-9]{20}[a-f0-9]{4}` |
| Discord bot | `discord` | `[\w-]{24}\.[\w-]{6}\.[\w-]{27}` |

## Shared filters

- Placeholder filter: `x{8,}`, `<…>`, `your_…`, `example`, `changeme`, `${…}`, `$VAR`, `***`,
  `…` / `...` inside the value, all-same-character values.
- Allow-list of documentation examples (`AKIAIOSFODNN7EXAMPLE`, `wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY`).
- One value matched by several rules is one finding, under the most specific rule
  (Group 0/1 > Group 2 > Group 3).
