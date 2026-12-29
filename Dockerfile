# Build tools are pinned to the versions the repo itself builds with: bun = BUN_VERSION of the CI
# workflows, typescript and @vercel/ncc = the root package-lock.json.

# Stage 0 — server-deps: the server's sources with their dependencies, for client-build and server-build
FROM --platform=$BUILDPLATFORM node:26.15.1-slim AS server-deps
WORKDIR /app/server
# server/package.json depends on the repo-local @loghub/pricing (file:../packages/pricing).
COPY packages/ /app/packages/
COPY server/ ./
RUN npm ci

# Stage 1 — client-build
FROM --platform=$BUILDPLATFORM node:26.15.1-slim AS client-build
RUN npm install -g bun@1.4.5
WORKDIR /app/client
# client/vite.config.ts aliases @loghub/pricing to the repo-local package sources.
COPY packages/ /app/packages/
# The client prebuild generates public/help/*.md from user-docs/ (scripts/user-docs/generate-help.js).
COPY user-docs/ /app/user-docs/
COPY hook/INSTALL_HOOK.md hook/HOW_HOOK_WORKS.md /app/hook/
COPY m2m/README.md /app/m2m/
COPY scripts/user-docs/ /app/scripts/user-docs/
# It also generates public/openapi/v1.json from the server's controllers and types.
COPY scripts/openapi/ /app/scripts/openapi/
COPY --from=server-deps /app/server /app/server
COPY client/ ./
RUN bun install --frozen-lockfile && bun run build

# Stage 2 — hooks-installer build (generates artisyn-hooks-installer.tgz + hooks.tar.gz)
FROM --platform=$BUILDPLATFORM node:26.15.1-slim AS hooks-build
WORKDIR /app
COPY artisyn-hooks-installer/ ./artisyn-hooks-installer/
COPY hook/ ./hook/
# Hook 5.0.0+: the plugin ships esbuild bundles of hook/ that import the repo-local packages.
COPY packages/ ./packages/
COPY scripts/build-hooks-installer.js scripts/hook-release-names.js ./scripts/
# Hook 5.2.0+: the packer fills the plugin README's audit section with this release's tag; empty or
# "unknown" (a local build) gives the fallback wording.
ARG VERSION=unknown
ENV LOGHUB_RELEASE_VERSION=$VERSION
RUN mkdir -p server/src/public/static \
 && npm ci --prefix artisyn-hooks-installer \
 && npm ci --prefix hook --ignore-scripts \
 && npm install --no-save typescript@6.0.3 \
 && node scripts/build-hooks-installer.js

# Stage 3 — server-build
FROM server-deps AS server-build
RUN npm install -g @vercel/ncc@0.38.4
# ncc type-checks every file in server/tsconfig.json, including the *.algo.spec.ts tests that
# import this loader (only its .d.cts is needed; nothing from it reaches the bundle).
COPY scripts/algo-docs/ /app/scripts/algo-docs/
# The extraction thread's entry goes next to the bundle (scripts/build-extract-worker.js).
RUN ncc build src/main.ts -o /app/dist \
 && ncc build src/logs/extraction/extract-worker.ts -o /tmp/extract-worker --transpile-only \
 && cp /tmp/extract-worker/index.js /app/dist/extract-worker.js
WORKDIR /app
# dist/wasm: the tree-sitter WASM the server's Bash/PowerShell analysis loads (scripts/copy-wasm.js).
# dist/profiling: the profiling mode and the launcher the image starts with (scripts/build-assets.js).
RUN mkdir -p /app/dist/drizzle /app/dist/prebuilds /app/dist/wasm \
 && cp -r server/drizzle/migrations /app/dist/drizzle/migrations \
 && cp -r server/node_modules/argon2/prebuilds/* /app/dist/prebuilds/ \
 && cp server/node_modules/web-tree-sitter/web-tree-sitter.wasm server/node_modules/tree-sitter-bash/tree-sitter-bash.wasm server/node_modules/tree-sitter-powershell/tree-sitter-powershell.wasm /app/dist/wasm/ \
 && cp server/node_modules/connect-pg-simple/table.sql /app/dist/table.sql \
 && cp -r server/profiling /app/dist/profiling \
 && rm -f /app/dist/profiling/*.d.cts

# Stage 4 — runtime
# Alpine, not Debian slim: the Debian base carries util-linux/glibc/zlib/ncurses CVEs that Debian
# marks wont-fix (Snyk Container). argon2 ships musl prebuilds, which prebuilds/* below includes.
# npm, npx, corepack and yarn are removed: the server never runs them, and npm's bundled packages
# are the image's only remaining high findings.
FROM node:26.15.1-alpine3.24 AS runtime
# `apk upgrade`: the node image is rebuilt only on a Node release, so Alpine security fixes that
# land between them (e.g. busybox 1.37.0-r35) would otherwise stay out of the image (Snyk Container).
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
ARG VERSION=unknown
ARG GIT_COMMIT=unknown
# build.origin.json (read by the server, never served): only release.yml passes
# OFFICIAL_RELEASE=true and GIT_BRANCH; any value other than exactly "true" becomes false.
ARG GIT_BRANCH=unknown
ARG OFFICIAL_RELEASE=false
ENV NODE_ENV=production
WORKDIR /app
COPY --from=server-build /app/dist                        ./dist
COPY --from=client-build /app/client/dist                 ./dist/public
COPY --from=hooks-build  /app/server/src/public/static/   ./dist/public/static/
RUN mkdir -p dist/public/static \
 && printf '{"version":"%s","gitCommit":"%s"}' "$VERSION" "$GIT_COMMIT" > dist/public/static/build-info.json \
 && if [ "$OFFICIAL_RELEASE" = "true" ]; then official=true; else official=false; fi \
 && printf '{"branch":"%s","version":"%s","builtAt":"%s","officialRelease":%s}' \
      "$GIT_BRANCH" "$VERSION" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$official" > dist/build.origin.json
# The container keeps running as root, as in 1.5: switching to a non-root user would leave existing
# root-owned data dirs unwritable after an upgrade (decided 2026-12-05). A deployment that wants a
# non-root, read-only container sets `user:` / `read_only:` itself and owns the data dirs to match.
EXPOSE 3000
ENV PORT=3000
ENV CLUSTER_MODE=primary
WORKDIR /app/dist
# node index.js, with the profiling probe when LOGHUB_PROFILING=1.
CMD ["sh", "profiling/start.sh"]
