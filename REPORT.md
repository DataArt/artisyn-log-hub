# Security scan report

_Commit [`4f9aea2`](https://github.com/DataArt/artisyn-log-hub/commit/4f9aea2364b598babfa08122d02a293f48dcc28a) on `main` · updated 2026-12-21 20:35 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 7 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) 7 medium, 1 low |
| Snyk Open Source (dev) | ✅ pass | 0 | 3 | 11 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) 3 high, 11 medium, 1 low |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) ok |
| Snyk Container | ❌ findings | 1 | 1 | 0 | 18 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50780183346) as of 2026-12-21 10:29 UTC: 1 critical, 1 high, 18 low |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) 26.15.1 is the latest patch |
| Node runtime (docker-dev) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50892642041) 26.15.1 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/b5dac8308ba297ceca16b77395ab99ed913c9ca3f1b209979abea0a8a6e83d1e) as of 2026-12-21 10:29 UTC: 0/73 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/56f047b148382c9a45388e54be4fc6c40008f5ef6f0bf0188ec9215dbdbb8feb) as of 2026-12-21 10:29 UTC: 0/73 engines |

## Snyk — critical and high issues

### Snyk Open Source (prod)

_No critical or high issues._

### Snyk Open Source (dev)

| Severity | Issue | Package | Fixed in | Project |
|---|---|---|---|---|
| high | [SNYK-JS-DIFF-24169313](https://security.snyk.io/vuln/SNYK-JS-DIFF-24169313) Uncontrolled Recursion | `diff@4.0.4` | no fix yet | `server/package-lock.json` |
| high | [SNYK-JS-FORMIDABLE-23787326](https://security.snyk.io/vuln/SNYK-JS-FORMIDABLE-23787326) Regular Expression Denial of Service (ReDoS) | `formidable@3.5.4` | no fix yet | `server/package-lock.json` |
| high | [SNYK-JS-SUPERAGENT-23787350](https://security.snyk.io/vuln/SNYK-JS-SUPERAGENT-23787350) Improper Removal of Sensitive Information Before Storage or Transfer | `superagent@10.3.0` | no fix yet | `server/package-lock.json` |

### Snyk — installer tarballs

_No critical or high issues._

### Snyk Container

| Severity | Issue | Package | Fixed in | Project |
|---|---|---|---|---|
| critical | [SNYK-UPSTREAM-NODE-24578092](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24578092) Use After Free | `node@26.15.0` | 26.15.1, 27.0.0-alpha.0.4.0 | `Dockerfile` |
| high | [SNYK-ALPINE324-BUSYBOX-24543483](https://security.snyk.io/vuln/SNYK-ALPINE324-BUSYBOX-24543483) Out-of-bounds Write | `busybox@1.37.0-r31` | 1.37.0-r35 | `Dockerfile` |

## VirusTotal

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-12-21 10:29 UTC: 0/73 engines · [report](https://www.virustotal.com/gui/file/b5dac8308ba297ceca16b77395ab99ed913c9ca3f1b209979abea0a8a6e83d1e)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-12-21 10:29 UTC: 0/73 engines · [report](https://www.virustotal.com/gui/file/56f047b148382c9a45388e54be4fc6c40008f5ef6f0bf0188ec9215dbdbb8feb)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
