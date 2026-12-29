# Security scan report

_Commit [`9d6b06b`](https://github.com/DataArt/artisyn-log-hub/commit/9d6b06bb215e25b326323344c7c99edaca1fc58d) on `main` · updated 2026-12-29 11:00 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 3 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) 3 medium, 1 low |
| Snyk Open Source (dev) | ✅ pass | 0 | 0 | 7 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) 7 medium, 1 low |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52504780247) as of 2026-12-29 10:55 UTC: no issues |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52505093249) 26.15.1 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/a10dbf95084d2cc12989b3b55597a5ffa52497e6f084f986138b6811e9043255) as of 2026-12-29 10:55 UTC: 0/74 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/4576781330d1f30fcd0f9451e6ca340da208ce3918b765593fd8711be77bd5af) as of 2026-12-29 10:55 UTC: 0/74 engines |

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

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · as of 2026-12-29 10:55 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/a10dbf95084d2cc12989b3b55597a5ffa52497e6f084f986138b6811e9043255)
- VirusTotal — hooks.tar.gz: ✅ pass · as of 2026-12-29 10:55 UTC: 0/74 engines · [report](https://www.virustotal.com/gui/file/4576781330d1f30fcd0f9451e6ca340da208ce3918b765593fd8711be77bd5af)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
