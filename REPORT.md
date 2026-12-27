# Security scan report

_Commit [`7f2aef6`](https://github.com/DataArt/artisyn-log-hub/commit/7f2aef6a59e12c88c8013343358699c4c98e1b60) on `main` · updated 2026-12-27 10:12 UTC · [workflow run](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272)_

The README badge counts every row below except Snyk Open Source (dev) — devDependencies do not
ship — and skipped rows. How the scans work: [ci-security-scans.md](https://github.com/DataArt/artisyn-log-hub/blob/main/docs/knowledgebase/ci-security-scans.md).

## Summary

| Tool | Status | Critical | High | Medium | Low | Details |
|---|---|---|---|---|---|---|
| Snyk Open Source (prod) | ✅ pass | 0 | 0 | 7 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) 7 medium, 1 low |
| Snyk Open Source (dev) | ✅ pass | 0 | 2 | 11 | 1 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) 2 high, 11 medium, 1 low |
| Snyk — installer tarballs | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) no issues |
| Executable-config guard | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) |
| Lock-file registry | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) ok |
| npm registry signatures | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) ok |
| actionlint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) ok |
| zizmor | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) no issues |
| hadolint | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) no issues |
| docker compose config | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) ok |
| Snyk Container | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) no issues |
| Node runtime (Dockerfile) | ✅ pass | 0 | 0 | 0 | 0 | [link](https://github.com/DataArt/artisyn-log-hub/actions/runs/52092822272) 26.15.1 is the latest patch |
| VirusTotal — artisyn-hooks-installer.tgz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/a10dbf95084d2cc12989b3b55597a5ffa52497e6f084f986138b6811e9043255) 0/74 engines |
| VirusTotal — hooks.tar.gz | ✅ pass | 0 | 0 | 0 | 0 | [link](https://www.virustotal.com/gui/file/4576781330d1f30fcd0f9451e6ca340da208ce3918b765593fd8711be77bd5af) 0/74 engines |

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

- VirusTotal — artisyn-hooks-installer.tgz: ✅ pass · 0/74 engines · [report](https://www.virustotal.com/gui/file/a10dbf95084d2cc12989b3b55597a5ffa52497e6f084f986138b6811e9043255)
- VirusTotal — hooks.tar.gz: ✅ pass · 0/74 engines · [report](https://www.virustotal.com/gui/file/4576781330d1f30fcd0f9451e6ca340da208ce3918b765593fd8711be77bd5af)

## More

- [Code scanning alerts](https://github.com/DataArt/artisyn-log-hub/security/code-scanning) — Snyk and zizmor findings with file and line
- [Dependabot alerts](https://github.com/DataArt/artisyn-log-hub/security/dependabot)
