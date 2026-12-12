'use strict';

/**
 * Release names shared by the plugin packer (`scripts/build-hooks-installer.js`, which fills the
 * hook README's audit section) and the release kit (`scripts/release-kit.js`, which builds the
 * source-maps asset). Dependency-free on purpose: the Dockerfile `hooks-build` stage copies only
 * this file next to the packer, and the packer never loads `release-kit.js`.
 */

/** Public repository the releases are published from. */
const REPO_URL = 'https://github.com/DataArt/artisyn-log-hub';

/** File name of the hook source-maps release asset for one hook version. */
function sourceMapsZipName(hookVersion) {
  return `log-hub-hook-${hookVersion}-sourcemaps.zip`;
}

/**
 * The release tag for a Log Hub release version (`LOGHUB_RELEASE_VERSION`, the Docker `VERSION`
 * arg): `vX.Y.Z`, named the way the release workflow names its tag (scripts/ci/release-version.js).
 * A leading `v` is accepted. Anything that is not a strict `X.Y.Z` — empty, `unknown`, a dev
 * string — returns null (the caller then uses the fallback wording).
 */
function releaseTagFor(releaseVersion) {
  const m = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(releaseVersion || '').trim());
  return m ? `v${m[1]}.${m[2]}.${m[3]}` : null;
}

module.exports = { REPO_URL, sourceMapsZipName, releaseTagFor };
