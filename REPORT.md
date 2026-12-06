# Security scan report

_Commit [`1cd5874`](https://github.com/DataArt/artisyn-log-hub/commit/1cd5874e128795d9ac839b8380dcd3bfc1def323) on `main` · updated 2026-12-06 11:49 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ❌ findings | 0 | 1 | 6 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) 1 fixable high/critical |
| Snyk Open Source (dev) | ❌ findings | 0 | 1 | 13 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) 1 fixable high/critical |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 14 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) 14 low |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) 26.14.0 is the latest patch |
| Node runtime (docker-dev) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/47645664859) 26.14.0 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/bcc88949793500c352c2b84d398c9abeda21347fdf39e3a6413f81a23225608b) 0/73 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/4964c0510172d4e9b29855f322278be37a8e0465df3da8c9aeae92aa8281cb8b) 0/73 engines |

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

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · 0/73 engines · [report](https://www.virustotal.com/gui/file/bcc88949793500c352c2b84d398c9abeda21347fdf39e3a6413f81a23225608b)
- VirusTotal — hooks.tar.gz: ✅ pass · 0/73 engines · [report](https://www.virustotal.com/gui/file/4964c0510172d4e9b29855f322278be37a8e0465df3da8c9aeae92aa8281cb8b)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
