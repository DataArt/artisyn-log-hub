# Secret Pattern Time Limit Is Configurable

- The time limit for one team secret pattern can be set with `SECRET_PATTERN_TIME_LIMIT_MS` (default 50 ms, as before): raise it on a slow server, where good patterns could be refused or switched off.
- Nightly scenarios check behaviour, not speed: their time limits are 20 times longer, and the VS Code test is skipped at night.
