---
type: "Task"
title: "Re-upload All Local Data After Server Data Loss"
description: "Let a user re-upload everything they still have locally to a Log Hub server whose data was accidentally wiped."
---

# 2026-12-22: Re-upload All Local Data After Server Data Loss

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** hook
**Owner:** denis.tsyplakov
**Created:** 2026-12-22
**Tracker:** GH-269 https://github.com/DataArt/artisyn-log-hub/issues/269

## Description

Raw idea (verbatim, Russian): "фича - я нечаянно грохнул данные на сервере - сделай реаплод всего что есть."

In English: the user accidentally deleted the data on the Log Hub server. They want a feature that
re-uploads everything still available locally, so the server can be repopulated after such a data
loss.

## Functional Requirements

- FR-1: A user can start a re-upload of all session data that is still available on their machine
  to the Log Hub server, without having to re-run the original Claude Code sessions.
- FR-2: The re-upload covers everything the local side still has ("всего что есть"), not only
  sessions the hook believes have not been sent yet.
- FR-3: Running the re-upload against a server that already holds some or all of the data does not
  create duplicates.

## Acceptance Criteria

- [ ] AC-1 (FR-1): After the server's data for a user is wiped, starting the re-upload brings that
  user's locally available sessions back into the Log Hub UI.
- [ ] AC-2 (FR-2): Sessions that the hook had already uploaded successfully before the wipe are
  re-uploaded too.
- [ ] AC-3 (FR-3): Running the re-upload twice in a row leaves the server with the same sessions and
  counts as after a single run.

## Notes

<!-- Append timestamped notes here as work progresses -->
