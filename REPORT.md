# Security scan report

_Commit [`9831638`](https://github.com/DataArt/artisyn-log-hub/commit/9831638bd431eec360eb25be1fc41b52532d3abb) on `main` · updated 2027-01-01 03:24 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 3 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) 3 medium, 1 low |
| Snyk Open Source (dev) | ✅ pass | 0 | 5 | 9 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) 5 high, 9 medium, 1 low |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) no issues |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/53081587754) 26.15.1 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/7ee1e6c5168ca84a693ce81a5037e3eec985a475bd3d51a32d84dd25f6ef6960) 0/74 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/104662b0532efddfaaf134cbd6176bc0a0a773d0dda4e14b87e437780f45b780) 0/74 engines |

## Snyk — critical and high issues

### Snyk Open Source (prod)

_No critical or high issues._

### Snyk Open Source (dev)

| Severity | Issue | Package | Fixed in | Project |
|---|---|---|---|---|
| high | [SNYK-JS-JSYAML-25034858](https://security.snyk.io/vuln/SNYK-JS-JSYAML-25034858) Inefficient Algorithmic Complexity | `js-yaml@4.3.2` | 3.15.3, 4.3.3 | `client/package.json` |
| high | [SNYK-JS-WS-24922366](https://security.snyk.io/vuln/SNYK-JS-WS-24922366) NULL Pointer Dereference | `ws@8.23.1` | 5.2.9, 6.2.8, 7.5.15, 8.23.2 | `client/package.json` |
| high | [SNYK-JS-WS-24922369](https://security.snyk.io/vuln/SNYK-JS-WS-24922369) Improper Handling of Highly Compressed Data (Data Amplification) | `ws@8.23.1` | 5.2.10, 6.2.9, 7.5.16, 8.23.4 | `client/package.json` |
| high | [SNYK-JS-WS-24922372](https://security.snyk.io/vuln/SNYK-JS-WS-24922372) Inefficient Algorithmic Complexity | `ws@8.23.1` | 5.2.10, 6.2.9, 7.5.16, 8.23.4 | `client/package.json` |
| high | [SNYK-JS-WS-24922375](https://security.snyk.io/vuln/SNYK-JS-WS-24922375) Allocation of Resources Without Limits or Throttling | `ws@8.23.1` | 5.2.9, 6.2.8, 7.5.15, 8.23.2 | `client/package.json` |

### Snyk — installer tarballs

_No critical or high issues._

### Snyk Container

_No critical or high issues._

## VirusTotal

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · 0/74 engines · [report](https://www.virustotal.com/gui/file/7ee1e6c5168ca84a693ce81a5037e3eec985a475bd3d51a32d84dd25f6ef6960)
- VirusTotal — hooks.tar.gz: ✅ pass · 0/74 engines · [report](https://www.virustotal.com/gui/file/104662b0532efddfaaf134cbd6176bc0a0a773d0dda4e14b87e437780f45b780)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
