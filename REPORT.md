# Security scan report

_Commit [`18c7204`](https://github.com/DataArt/artisyn-log-hub/commit/18c7204cac9c6d1dd5253a97c5196b30ccda1d67) on `main` · updated 2026-12-24 12:25 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | 💥 tool error | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) no output |
| Snyk Open Source (dev) | 💥 tool error | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) no output |
| Snyk — installer tarballs | 💥 tool error | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) no output |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51563226965) as of 2026-12-24 10:15 UTC: no issues |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) 26.15.1 is the latest patch |
| Node runtime (docker-dev) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/51584250646) 26.15.1 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/aa1893e29d47ffa41c75e46d23e3b7b5e738040897c02d7819c65153f3d25e7c) as of 2026-12-24 10:15 UTC: 0/74 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/2ecb83696d32d09c6404a3be3df8b69d97bfd80380b824e08e1569e9b8ac1e25) as of 2026-12-24 10:15 UTC: 0/74 engines |

## Snyk — critical and high issues

### Snyk Open Source (prod)

_Issue list not available — see the workflow run._

### Snyk Open Source (dev)

_Issue list not available — see the workflow run._

### Snyk — installer tarballs

_Issue list not available — see the workflow run._

### Snyk Container

_No critical or high issues._

## VirusTotal

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-12-24 10:15 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/aa1893e29d47ffa41c75e46d23e3b7b5e738040897c02d7819c65153f3d25e7c)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-12-24 10:15 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/2ecb83696d32d09c6404a3be3df8b69d97bfd80380b824e08e1569e9b8ac1e25)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
