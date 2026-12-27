# SMTP Login Only Over TLS, Session Links Survive a Network Drop

- New setting `SMTP_REQUIRE_TLS=true`: Log Hub refuses a mail relay that does not switch to TLS (STARTTLS), so the SMTP password is never sent unencrypted. It is off by default, so existing installs keep working. When a login is set with neither `SMTP_REQUIRE_TLS` nor `SMTP_SECURE`, the server logs a warning at startup.
- A link to a session opens the session even if the network drops for a moment while the page loads. Before, the page could stay on "Select a session to view details" until it was reloaded.
