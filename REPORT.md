# Security scan report

_Commit [`9831638`](https://github.com/DataArt/artisyn-log-hub/commit/9831638bd431eec360eb25be1fc41b52532d3abb) on `main` · updated 2026-12-30 12:09 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 3 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) 3 medium, 1 low |
| Snyk Open Source (dev) | ✅ pass | 0 | 4 | 9 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) 4 high, 9 medium, 1 low |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52732597665) as of 2026-12-30 10:41 UTC: no issues |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52746468996) 26.15.1 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/7ee1e6c5168ca84a693ce81a5037e3eec985a475bd3d51a32d84dd25f6ef6960) as of 2026-12-30 10:41 UTC: 0/74 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/104662b0532efddfaaf134cbd6176bc0a0a773d0dda4e14b87e437780f45b780) as of 2026-12-30 10:41 UTC: 0/74 engines |

## Snyk — critical and high issues

### Snyk Open Source (prod)

_No critical or high issues._

### Snyk Open Source (dev)

| Severity | Issue | Package | Fixed in | Project |
|---|---|---|---|---|
| high | [SNYK-JS-WS-24922366](https://security.snyk.io/vuln/SNYK-JS-WS-24922366) NULL Pointer Dereference | `ws@8.23.1` | 5.2.9, 6.2.8, 7.5.15, 8.23.2 | `client/package.json` |
| high | [SNYK-JS-WS-24922369](https://security.snyk.io/vuln/SNYK-JS-WS-24922369) Improper Handling of Highly Compressed Data (Data Amplification) | `ws@8.23.1` | 5.2.10, 6.2.9, 7.5.16, 8.23.4 | `client/package.json` |
| high | [SNYK-JS-WS-24922372](https://security.snyk.io/vuln/SNYK-JS-WS-24922372) Inefficient Algorithmic Complexity | `ws@8.23.1` | 5.2.10, 6.2.9, 7.5.16, 8.23.4 | `client/package.json` |
| high | [SNYK-JS-WS-24922375](https://security.snyk.io/vuln/SNYK-JS-WS-24922375) Allocation of Resources Without Limits or Throttling | `ws@8.23.1` | 5.2.9, 6.2.8, 7.5.15, 8.23.2 | `client/package.json` |

### Snyk — installer tarballs

_No critical or high issues._

### Snyk Container

_No critical or high issues._

## VirusTotal

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-12-30 10:41 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/7ee1e6c5168ca84a693ce81a5037e3eec985a475bd3d51a32d84dd25f6ef6960)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-12-30 10:41 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/104662b0532efddfaaf134cbd6176bc0a0a773d0dda4e14b87e437780f45b780)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
