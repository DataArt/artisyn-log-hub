# Security scan report

_Commit [`7e3a726`](https://github.com/DataArt/artisyn-log-hub/commit/7e3a726315352dd0850401807c6f6c74c6dfdec0) on `main` · updated 2026-12-30 08:57 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 3 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) 3 medium, 1 low |
| Snyk Open Source (dev) | ✅ pass | 0 | 4 | 8 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) 4 high, 8 medium, 1 low |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52504780247) as of 2026-12-29 10:55 UTC: no issues |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52715986614) 26.15.1 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/a10dbf95084d2cc12989b3b55597a5ffa52497e6f084f986138b6811e9043255) as of 2026-12-29 10:55 UTC: 0/74 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/4576781330d1f30fcd0f9451e6ca340da208ce3918b765593fd8711be77bd5af) as of 2026-12-29 10:55 UTC: 0/74 engines |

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

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-12-29 10:55 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/a10dbf95084d2cc12989b3b55597a5ffa52497e6f084f986138b6811e9043255)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-12-29 10:55 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/4576781330d1f30fcd0f9451e6ca340da208ce3918b765593fd8711be77bd5af)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
