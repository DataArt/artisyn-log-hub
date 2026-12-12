# Hook 5.2.0: smaller, minified hook with a shared core.js

- The hook now ships as thin minified entry scripts plus one shared `core.js`, so the plugin tarball is about 30 % smaller and a release diff is much shorter; start-up time stays as before thanks to Node's compile cache (`~/.artisyn/compile-cache`).
- The plugin carries its README, install and how-it-works docs, with a section on how to audit the minified code; every GitHub Release now has a `log-hub-hook-<version>-sourcemaps.zip` asset with the source maps.
