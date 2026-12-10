---
type: "Task"
title: "Detect S3 Pre-Signed URLs as Their Own Secret Type, With an Ignore-Type Button"
description: "A pre-signed S3 URL is reported today as an 'AWS access key ID' finding (the key id inside X-Amz-Credential), once per URL, so a session that uploads files through such URLs fills the Secrets tab with dozens of identical findings; detect the URL as its own secret type with its own explanation, and let a user who accepts such URLs in the agent's context ignore the whole type with one button."
---

# 2026-12-10: Detect S3 Pre-Signed URLs as Their Own Secret Type, With an Ignore-Type Button

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** server, client
**Owner:** denis.tsyplakov
**Created:** 2026-12-10
**Tracker:** GH-235 https://github.com/DataArt/artisyn-log-hub/issues/235

## Description

Raw request from the owner (translated; the evidence comes from a private installation and is kept
only locally, so the shape below is synthetic):

> Detect specifically the URL for temporary access to S3 as a separate type, and be able to
> suppress it all at once.

**Observed shape (synthetic):** a session uses an MCP tool that hands out pre-signed S3 upload URLs
(`https://<bucket>.s3.<region>.amazonaws.com/<key>?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=<key id>/<date>/<region>/s3/aws4_request&X-Amz-Date=…&X-Amz-Expires=…&X-Amz-Security-Token=…&X-Amz-Signature=…`),
and the agent then uploads files with `curl -T <file> "<url>"`. Each URL appears in the MCP tool's
answer and again in the Bash command. The Secrets tab shows one `medium` finding "AWS access key ID
(public half of a key pair, harmless alone)" per occurrence — the key id taken from
`X-Amz-Credential` — e.g. ~20 findings in one session, all the same key id, all saying "check where
it came from".

This is both noisy and wrong:

- The finding names the wrong thing. The key id alone is harmless, but the **whole URL** is a bearer
  credential: anyone holding it can read or write that S3 object until the URL expires
  (`X-Amz-Date` + `X-Amz-Expires`), with no other secret needed.
- The current OK actions do not fit: "OK, this finding" acts on one occurrence; "OK, this secret"
  acts on one value, and every pre-signed URL is a different value (different signature), so a user
  whose workflow legitimately hands out such URLs has to click through every one.

How detection, findings and OK marks work today: `docs/knowledgebase/secret-audit.md` and the
algorithm `docs/knowledgebase/algorithms/secret-detection.md` (rows
`docs/algorithm-examples/secret-detection.json`; the AWS key id comes from the preset rule
`preset.aws.AWSAccessKeyID`, capped at `medium` when no secret key is next to it).

## Functional Requirements

- **FR-1 (own type):** the secret detection recognises a pre-signed S3 URL (an S3 URL whose query
  carries the SigV4 pre-sign parameters, at least `X-Amz-Credential` and `X-Amz-Signature`) as its own
  rule / type, separate from "AWS access key ID".
- **FR-2 (no double report):** the key id inside the URL's `X-Amz-Credential` is not reported again
  as a separate "AWS access key ID" finding; an AWS key id outside such a URL keeps today's
  behaviour.
- **FR-3 (own explanation):** the finding explains what a pre-signed URL is — a time-limited link
  that grants access to an S3 object by itself — and names what the user should check (who got the
  link, until when it is valid). The mask never shows the signature or the security token.
- **FR-4 (ignore the whole type — owner decision, 2026-12-10):** some users knowingly accept
  pre-signed URLs in the agent's context (their workflow hands them out on purpose). A pre-signed
  URL finding offers an "ignore this type" action next to today's "OK, this finding" / "OK, this
  secret": once used, every pre-signed S3 URL finding of that user — existing and future, in every
  repository and session — counts as OK, with no per-finding or per-value clicks.
  - It is the user's own choice: it changes only that user's findings, never another user's.
  - Show, don't limit: the ignored type is listed with the user's other OK marks (Marked OK list),
    says how many findings it covers, and can be undone there; undoing reopens the findings that
    have no other OK mark.
- **FR-5 (backward compatibility):** findings already stored under the old "AWS access key ID" rule
  and the OK marks users set on them keep working; nothing a user marked OK reopens because of this
  change.

## Acceptance Criteria

- [ ] AC-1 (FR-1): a transcript with a pre-signed S3 URL (synthetic) in an MCP tool answer and in a
  Bash `curl -T` command produces findings of the new pre-signed URL type — one per occurrence —
  and an algorithm row in `secret-detection.json` covers it.
- [ ] AC-2 (FR-2): the same transcript produces no "AWS access key ID" finding for the key id inside
  the URL; a bare AWS key id elsewhere in the transcript still produces one.
- [ ] AC-3 (FR-3): the finding's text explains that the URL alone grants time-limited access to the
  object, and its mask contains neither the `X-Amz-Signature` nor the `X-Amz-Security-Token` value.
- [ ] AC-4 (FR-4): with several different pre-signed URLs in two repositories, one "ignore this type"
  action makes all of them OK; a session uploaded later in a third repository with a new pre-signed
  URL shows it as OK; another user's pre-signed URL findings stay open; the Marked OK list shows the
  ignored type with its count, and undoing it reopens the findings.
- [ ] AC-5 (FR-5): an existing finding and its OK mark under the old rule stay as they were after the
  upgrade.

## Open Questions

- "Ignore this type" (FR-4) is decided for the pre-signed URL type; should the same action be
  offered on every finding type (it changes the secret audit's OK model for all rules), or stay
  limited to this one?
- Severity: fixed, or derived from the URL (expired at the time of the scan → lower; long
  `X-Amz-Expires` or an upload URL → higher)?
- Only S3, or other pre-signed / SAS-style URLs too (CloudFront signed URLs, GCS signed URLs, Azure
  SAS tokens)?
- Should already stored "AWS access key ID" findings that are really pre-signed URLs be reclassified
  by a re-scan, or stay as they are (FR-5 keeps their OK marks either way)?

## Notes

<!-- Append timestamped notes here as work progresses -->
