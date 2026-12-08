# Nightly Scenarios on Linux: First Fix

- A hook scenario check no longer fails on slower Linux machines: it now waits for the upload queue to empty after a job is moved to `failed/`, instead of checking the instant the record appears.
