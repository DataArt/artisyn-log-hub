# Sign-in via AWS Cognito

New auth mode `AUTH_MODE=cognito-oauth`: users sign in through an AWS Cognito user pool (hosted UI, OIDC code flow with PKCE).

- The email comes from a configurable claim (`COGNITO_EMAIL_CLAIM`), the display name from the ID token; `ALLOWED_EMAIL_DOMAINS` is enforced.
- `ADMIN_CONTACT_EMAIL` becomes the first admin on startup.
- "Log out" also ends the Cognito session.
