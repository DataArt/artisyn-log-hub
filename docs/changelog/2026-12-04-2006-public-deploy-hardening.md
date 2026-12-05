# Security hardening for internet-facing servers

- Team views show only repositories owned by current members of the team. Unlinking a team repository no longer deletes anyone's data, and a repository you cannot see answers "not found".
- New opt-in `REQUIRE_SECURE_CONFIG=true` for internet-facing servers: the server refuses to start when `AUTH_MODE` is unset or `none`, `COOKIE_SECURE=false`, `SESSION_SECRET` is a known or short value, `PUBLIC_BASE_URL` is not https, or `cognito-oauth` has no `COGNITO_ALLOWED_PROVIDERS`; it also lowers the per-request upload limit (`LOGS_MAX_BODY_MB`) from 2500 MB to 128 MB — current hooks send at most 16 MB per request, so large sessions are not affected. Off by default. The in-app help page "Security hardening" has the must-have AWS settings.
- Admins can disable and re-enable a user, and clear a Cognito sign-in binding. Cognito accounts are bound to their Cognito subject, and `COGNITO_ALLOWED_PROVIDERS` / `COGNITO_PROVIDER_EMAIL_DOMAINS` limit which identity providers may sign in.
- New API keys have a stronger two-part format; old keys keep working and are marked "old format" in My API Keys. Uploads are checked for a valid key before the body is read, and oversized or malformed uploads are refused.
- Hook 3.5.0 reads its settings only from the installed project, warns about plain `http://` servers and sends personal skills and MCP configs as names only. New installs put `serverUrl` in the git-ignored `log-hub.local.json`; existing setups keep working unchanged.
- The Docker image ships the Amazon RDS CA bundle.

**Before you upgrade:**

- **No rollback past this version with new keys.** API keys created on 1.6.0 or later have the new format, which older servers refuse. Back up first; to go back, restore the backup and recreate those keys.
- **Everyone signs in once more** on servers that use HTTPS cookies: the session cookie is renamed to `__Host-loghub.sid`.
- **Cognito:** the fallback from `COGNITO_EMAIL_CLAIM` to the standard `email` claim is now off. If your user pool does not map `COGNITO_EMAIL_CLAIM`, set `COGNITO_EMAIL_FALLBACK=true`; the fallback is used only when the token has `email_verified=true`.