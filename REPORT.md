# Security scan report

_Commit [`e6db1d9`](https://github.com/DataArt/artisyn-log-hub/commit/e6db1d96e3c3b26e6c3f75a55bd5dc25d96750a2) on `main` · updated 2026-12-09 08:12 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 6 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) 6 medium |
| Snyk Open Source (dev) | ✅ pass | 0 | 3 | 12 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) 3 high, 12 medium |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 14 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48079660850) as of 2026-12-08 14:20 UTC: 14 low |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) 26.14.0 is the latest patch |
| Node runtime (docker-dev) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48258303230) 26.14.0 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/33720bffd2b72044d4c9605541dfd183573eeb9f8e8f0672c2d8de8fec55198e) as of 2026-12-08 14:20 UTC: 0/73 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/2a3ff970d7dbf57757cdfbfc5e491049a3a5a83de706bf91cc05c480d04e13e1) as of 2026-12-08 14:20 UTC: 0/73 engines |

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

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-12-08 14:20 UTC: 0/73 engines · [report](https://www.virustotal.com/gui/file/33720bffd2b72044d4c9605541dfd183573eeb9f8e8f0672c2d8de8fec55198e)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-12-08 14:20 UTC: 0/73 engines · [report](https://www.virustotal.com/gui/file/2a3ff970d7dbf57757cdfbfc5e491049a3a5a83de706bf91cc05c480d04e13e1)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
