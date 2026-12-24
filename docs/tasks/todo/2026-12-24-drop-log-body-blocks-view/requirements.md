---
type: "Task"
title: "Remove the log_body_blocks View and the Reading of Old Log Bodies"
description: "In a later version, once every log body is stored in blocks, drop the view log_body_blocks and the code that reads bodies still in logs.body, with a safe path for installations that skipped versions."
---

# 2026-12-24: Remove the log_body_blocks View and the Reading of Old Log Bodies

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** server
**Owner:** denis.tsyplakov
**Created:** 2026-12-24
**Tracker:** GH-284 https://github.com/DataArt/artisyn-log-hub/issues/284

## Description

Remove the view `log_body_blocks` and the code that reads old, not yet moved log bodies, in one of the next
versions. The view (migration 0118) exists only so that the server reads bodies in `log_blocks` and bodies
still in `logs.body` in the same way while a background job moves the old ones. Once all have moved, it only
returns the rows of `log_blocks`.

**Not in the release that ships migration 0118.** Installations upgrade at different times and may skip
versions, and the move runs in the background after the start. The later version must make sure that no body
is left in `logs.body` before it drops the view, or those logs become unreadable.

It cleans up after `2026-12-23-large-transcript-ingest`.

### What depends on the view and on old bodies now

- The view: `server/src/logs/body-blocks/log-body-reader.ts` and `logBlocksText()` in `log-body.sql.ts`, which
  the change-surface SQL, `repo-backfill.service.ts`, `repositories.controller.ts` and
  `session-logs-delta.service.ts` use; the declaration `logBodyBlocks` in the database schema.
- Branches for a body in `logs.body`: the other helpers of `log-body.sql.ts`, the reader (`oldPieces`,
  `fetchOld`), and the parts manifest, which omits `blocks` for such a log.
- The move itself: `log-blocks-migration.service.ts`, `log-blocks-migration-status.ts`, the setting
  `LOG_BLOCKS_MIGRATION_INTERVAL_MS`, and the card "Log storage migration" in Admin → System.
- A body that is not a JSON array is never moved: it stays in `logs.body` with `body_block_count = 0`. A body
  whose move failed also stays there and is tried again.

## Functional Requirements

- FR-1: The work ships in a later release than the one with migration 0118, never in the same one.
- FR-2: Before the view is dropped, the upgrade makes sure that no array body is left in `logs.body`. This also
  covers an installation that skipped the versions with the background move, and bodies whose move failed.
- FR-3: If bodies are left and cannot be moved, nothing is dropped or lost, and the administrator sees how many
  are left and what to do.
- FR-4: The server reads blocks directly from `log_blocks`, and the view is dropped.
- FR-5: The branches that read an old body are removed, with their tests and documentation.
- FR-6: Bodies that are not JSON arrays have a defined end state, with no silent loss of data.
- FR-7: The unused leftovers are removed or their stay is justified: the columns `body`, `body_gz` and
  `body_gz_rev` of `logs`, the trigger function `logs_body_guard()`, the move job with its setting and card.

## Non-Functional Requirements

- Compatibility: older hooks and the released VS Code extension keep working, and so does an open page of the
  previous client version.
- The upgrade of a large database does not hold long locks on `logs`, and stays within the memory limits of the
  1 GB RAM install.
- The release notes and `release-template/INSTALL.md` say what the upgrade needs and how to go back.

## Acceptance Criteria

- [ ] AC-1 (FR-1): The release that contains this change is later than the first release with migration 0118.
- [ ] AC-2 (FR-2): A database of the last version before 0118, upgraded straight to the new version, shows every
  session with the same number of lines as before.
- [ ] AC-3 (FR-3): With a body that cannot be moved, the upgrade drops nothing, the body is still in the
  database, and the administrator sees the count and the next step.
- [ ] AC-4 (FR-4, FR-5): `log_body_blocks` does not exist after the upgrade, and no server code mentions it.
- [ ] AC-5 (FR-6): A stored body that is not an array is handled as defined, and its session still opens.
- [ ] AC-6 (FR-7): Each leftover listed in FR-7 is gone, or the task notes say why it stays.

## Notes

- Tests follow the test policy: the existing rows of the `log-body-blocks` algorithm and the existing scenario
  `tests/scenarios/ingest/s-ingest-05.spec.ts`; `scripts/__tests__/log-body-access.test.js` checks who may read
  bodies.
