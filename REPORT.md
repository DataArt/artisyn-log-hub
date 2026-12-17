# Security scan report

_Commit [`99ad86d`](https://github.com/DataArt/artisyn-log-hub/commit/99ad86d5b33a2349ce3e75326df48c164b810498) on `main` · updated 2026-12-17 12:50 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 6 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) 6 medium, 1 low |
| Snyk Open Source (dev) | ✅ pass | 0 | 3 | 10 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) 3 high, 10 medium, 1 low |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 16 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50023263019) as of 2026-12-17 09:44 UTC: 16 low |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) 26.15.0 is the latest patch |
| Node runtime (docker-dev) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/50056458313) 26.15.0 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/372dce515cc70e88f8a55989dcf3dac3e6d7108873e10bfd72569c8511c4b653) as of 2026-12-17 09:44 UTC: 0/73 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/8730e95540b446f45702c64869a1d859b7ecd3140b734310a92c77df3542abae) as of 2026-12-17 09:44 UTC: 0/73 engines |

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

_No critical or high issues._

## VirusTotal

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-12-17 09:44 UTC: 0/73 engines · [report](https://www.virustotal.com/gui/file/372dce515cc70e88f8a55989dcf3dac3e6d7108873e10bfd72569c8511c4b653)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-12-17 09:44 UTC: 0/73 engines · [report](https://www.virustotal.com/gui/file/8730e95540b446f45702c64869a1d859b7ecd3140b734310a92c77df3542abae)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
