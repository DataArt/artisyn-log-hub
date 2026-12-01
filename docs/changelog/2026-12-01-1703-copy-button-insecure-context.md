# Copy buttons work over plain HTTP; dependency security fixes

- Copy-to-clipboard buttons (install one-liner, API key, logs) now also work when Log Hub is opened over plain HTTP on a network address, not only on HTTPS or localhost.
- cross-spawn pinned to 7.1.2 and react-router-dom bumped to 7.18.7 and ws pinned to 8.23.1, clearing the critical/high dependency advisories.
