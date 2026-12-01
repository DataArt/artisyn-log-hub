# Security scan report

_Commit [`dbc4b7d`](https://github.com/DataArt/artisyn-log-hub/commit/dbc4b7d76c78b2068ee78c274b91c7699c5b90e6) on `main` · updated 2026-12-01 13:56 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 3 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) 3 medium |
| Snyk Open Source (dev) | ✅ pass | 0 | 0 | 9 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) 9 medium |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 6 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46428855285) as of 2026-11-30 13:31 UTC: 6 low |
| Node runtime (Dockerfile) | ⚠️ warning | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) 26.13.1  26.14.0 |
| Node runtime (docker-dev) | ⚠️ warning | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/46661331331) 26.13.1  26.14.0 |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/d235baa2a5eabafcc93df366b997143d1bed45bad85bf8eda167b21174692729) as of 2026-11-30 13:31 UTC: 0/74 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/7edd469bc7b1ce86bdcf27fed6abfb5c09988b71004743f337a5e7ba639af47a) as of 2026-11-30 13:31 UTC: 0/74 engines |

## Snyk — critical and high issues

### Snyk Open Source (prod)

_No critical or high issues._

### Snyk Open Source (dev)

_No critical or high issues._

### Snyk — installer tarballs

_No critical or high issues._

### Snyk Container

_No critical or high issues._

## VirusTotal

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-11-30 13:31 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/d235baa2a5eabafcc93df366b997143d1bed45bad85bf8eda167b21174692729)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-11-30 13:31 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/7edd469bc7b1ce86bdcf27fed6abfb5c09988b71004743f337a5e7ba639af47a)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
