# No Requests After Sign-out

- After "Log out" / "Edit email" the app no longer sends requests for the user who just left: a page that was still opening at that moment used to fire a few that were refused.
- Nightly scenarios: the three causes of the red runs since December 18 are fixed, and the workflow can be started by hand on a fix branch to test it twelve times before it is merged.
