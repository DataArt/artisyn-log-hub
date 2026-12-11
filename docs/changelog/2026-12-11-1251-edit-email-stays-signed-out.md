# «Edit email» no longer snaps back to the first user

In `AUTH_MODE=none` (e-mail only, no password), «Edit email» sometimes showed the app again under
the first user's e-mail instead of the e-mail prompt. Minor visual bug: in this mode the e-mail is
only how Log Hub addresses you, so this was not a security issue. Other auth modes were not affected.
