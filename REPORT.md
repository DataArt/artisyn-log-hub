# Security scan report

_Commit [`badf4ad`](https://github.com/DataArt/artisyn-log-hub/commit/badf4ade234204ec2ccc48df2f201b4448e121d5) on `main` · updated 2026-12-10 23:10 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 6 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) 6 medium |
| Snyk Open Source (dev) | ✅ pass | 0 | 3 | 11 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) 3 high, 11 medium |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) ok |
| Snyk Container | ❌ findings | 0 | 14 | 4 | 14 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48611205953) as of 2026-12-10 18:03 UTC: 14 high, 4 medium, 14 low |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) 26.15.0 is the latest patch |
| Node runtime (docker-dev) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/48669351523) 26.15.0 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/947147c0b0cb5f7bb1f74b8495600e631e3d2559770f8c2cb4705c616e353c0c) as of 2026-12-10 18:03 UTC: 0/74 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/9ba0ea3abde66be3c13d10cd2fb46feee680435a2e88bb3679cd7d9f7e5895b6) as of 2026-12-10 18:03 UTC: 0/74 engines |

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
| high | [SNYK-UPSTREAM-NODE-24179085](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179085) Use After Free | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179105](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179105) Improper Authentication | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179110](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179110) Improper Certificate Validation | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179114](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179114) Denial of Service (DoS) | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179117](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179117) Denial of Service (DoS) | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179120](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179120) Denial of Service (DoS) | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179136](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179136) Improper Authentication | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179139](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179139) Authentication Bypass | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179148](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179148) Improper Certificate Validation | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179669](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179669) Race Condition | `node@26.14.0` | 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179673](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179673) Improper Certificate Validation | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179675](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179675) Improper Certificate Validation | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179679](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179679) Authentication Bypass | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |
| high | [SNYK-UPSTREAM-NODE-24179682](https://security.snyk.io/vuln/SNYK-UPSTREAM-NODE-24179682) Authentication Bypass | `node@26.14.0` | 22.24.0, 24.24.0, 26.15.0 | `Dockerfile` |

## VirusTotal

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-12-10 18:03 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/947147c0b0cb5f7bb1f74b8495600e631e3d2559770f8c2cb4705c616e353c0c)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-12-10 18:03 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/9ba0ea3abde66be3c13d10cd2fb46feee680435a2e88bb3679cd7d9f7e5895b6)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
