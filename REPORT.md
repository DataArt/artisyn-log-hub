# Security scan report

_Commit [`1cd5874`](https://github.com/DataArt/artisyn-log-hub/commit/1cd5874e128795d9ac839b8380dcd3bfc1def323) on `main` · updated 2026-12-06 10:43 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ❌ findings | 0 | 1 | 6 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) 1 fixable high/critical |
| Snyk Open Source (dev) | ❌ findings | 0 | 1 | 13 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) 1 fixable high/critical |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 14 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47516502230) as of 2026-12-05 11:52 UTC: 14 low |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) 26.14.0 is the latest patch |
| Node runtime (docker-dev) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47639765835) 26.14.0 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/d235baa2a5eabafcc93df366b997143d1bed45bad85bf8eda167b21174692729) as of 2026-12-05 11:52 UTC: 0/74 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/7edd469bc7b1ce86bdcf27fed6abfb5c09988b71004743f337a5e7ba639af47a) as of 2026-12-05 11:52 UTC: 0/74 engines |

## Snyk — critical and high issues

### Snyk Open Source (prod)

| Severity | Issue | Package | Fixed in | Project |
|---|---|---|---|---|
| high | [SNYK-JS-POSTCSSSELECTORPARSER-23775765](https://security.snyk.io/vuln/SNYK-JS-POSTCSSSELECTORPARSER-23775765) Inefficient Algorithmic Complexity | `postcss-selector-parser@6.1.5` | 6.1.6, 7.1.8 | `client/package.json` |

### Snyk Open Source (dev)

| Severity | Issue | Package | Fixed in | Project |
|---|---|---|---|---|
| high | [SNYK-JS-POSTCSSSELECTORPARSER-23775765](https://security.snyk.io/vuln/SNYK-JS-POSTCSSSELECTORPARSER-23775765) Inefficient Algorithmic Complexity | `postcss-selector-parser@6.1.5` | 6.1.6, 7.1.8 | `client/package.json` |

### Snyk — installer tarballs

_No critical or high issues._

### Snyk Container

_No critical or high issues._

## VirusTotal

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-12-05 11:52 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/d235baa2a5eabafcc93df366b997143d1bed45bad85bf8eda167b21174692729)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-12-05 11:52 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/7edd469bc7b1ce86bdcf27fed6abfb5c09988b71004743f337a5e7ba639af47a)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
