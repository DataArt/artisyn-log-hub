# OTEL works in every Claude Code profile; the installer says what it changes in your user settings

Hook 4.3.1: for anyone who runs Claude Code with several `CLAUDE_CONFIG_DIR` profiles, only the
first profile got the Log Hub OTEL keys, so the OTEL tabs stayed empty for sessions of the other
profiles. Now the first session in each profile adds the keys itself. Installer 1.1.26: the
post-install notice now gives the exact user settings file it changed, the keys in it, why they are
needed, the backup (if there was a file to back up), and how to remove them. The `port-conflict`
warning no longer suggests `--otel-port` when the port is held by the receiver of another home
folder; it explains how to move that home to a new port. The docs describe how profiles and home
folders share receivers and ports.
