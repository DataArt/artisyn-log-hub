# Neutral defaults, no vendored CA

- The Docker image no longer ships a database CA bundle; TLS to the database is verified against the operating system's certificates.
- Cognito sign-in reads the email from the standard `email` claim by default, accepted only with `email_verified=true`; a pool that keeps it elsewhere sets `COGNITO_EMAIL_CLAIM`. The display name comes from the claims in the new `COGNITO_NAME_CLAIMS` (default `given_name,family_name`), else `name`.
- The in-app help no longer contains one organisation's cloud deployment checklist, and its examples use neutral names.
