# Security scan report

_Commit [`93427c6`](https://github.com/DataArt/artisyn-log-hub/commit/93427c62f9cc1ac85243374dfc09cdebaed0584c) on `main` · updated 2026-12-25 19:16 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 7 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) 7 medium, 1 low |
| Snyk Open Source (dev) | ✅ pass | 0 | 2 | 11 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) 2 high, 11 medium, 1 low |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51769869397) as of 2026-12-25 10:25 UTC: no issues |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51834736958) 26.15.1 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/fdcb7a1c0de87e90083b9cde2124330800a36cb1402a372598613aa294dbbffc) as of 2026-12-25 10:25 UTC: 0/74 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/f220ccef657ed1b96229cf74717c56a5571898473738a3167afc53e3ddb055b2) as of 2026-12-25 10:25 UTC: 0/74 engines |

## Snyk — critical and high issues

### Snyk Open Source (prod)

_No critical or high issues._

### Snyk Open Source (dev)

| Severity | Issue | Package | Fixed in | Project |
|---|---|---|---|---|
| high | [SNYK-JS-FORMIDABLE-23787326](https://security.snyk.io/vuln/SNYK-JS-FORMIDABLE-23787326) Regular Expression Denial of Service (ReDoS) | `formidable@3.5.4` | no fix yet | `server/package-lock.json` |
| high | [SNYK-JS-SUPERAGENT-23787350](https://security.snyk.io/vuln/SNYK-JS-SUPERAGENT-23787350) Improper Removal of Sensitive Information Before Storage or Transfer | `superagent@10.3.0` | no fix yet | `server/package-lock.json` |

### Snyk — installer tarballs

_No critical or high issues._

### Snyk Container

_No critical or high issues._

## VirusTotal

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-12-25 10:25 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/fdcb7a1c0de87e90083b9cde2124330800a36cb1402a372598613aa294dbbffc)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-12-25 10:25 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/f220ccef657ed1b96229cf74717c56a5571898473738a3167afc53e3ddb055b2)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
