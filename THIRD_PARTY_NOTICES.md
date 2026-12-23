# Third-Party Notices

Artisyn Log Hub is released under the MIT licence (see [LICENSE](./LICENSE)). It depends on the
third-party open-source packages listed below. Each package remains under its own licence.

This list was generated with `license-checker-rseidelsohn --production` over the root, `client/`,
`server/`, `hook/` and `artisyn-hooks-installer/` packages; the one package bundled into the M2M
token generator (`m2m/`) is added by hand. The telemetry hook and the installer
have no third-party runtime dependencies. Build and development tooling (compilers, bundlers,
linters, test runners, type definitions) is not part of the distributed product and is not listed.

`jszip` is dual-licensed (`MIT OR GPL-3.0-or-later`); this project uses it under the MIT licence.

MIT-licensed packages are listed with their name, version and source; their copyright notices
ship inside each package. The full licence text of every package under another licence follows the table.

## Summary

607 packages.

| Licence | Packages |
|---|---:|
| MIT | 513 |
| ISC | 57 |
| Apache-2.0 | 16 |
| BSD-3-Clause | 6 |
| BlueOak-1.0.0 | 4 |
| BSD-2-Clause | 4 |
| (MIT AND Zlib) | 1 |
| (MIT OR CC0-1.0) | 1 |
| 0BSD | 1 |
| MIT (chosen from: MIT OR GPL-3.0-or-later) | 1 |
| MIT AND ISC | 1 |
| MIT-0 | 1 |
| Unlicense | 1 |

## Packages

| Package | Version | Licence | Used by | URL |
|---|---|---|---|---|
| `@azure/msal-common` | 16.14.2 | MIT | server | https://github.com/AzureAD/microsoft-authentication-library-for-js |
| `@azure/msal-node` | 7.1.0 | MIT | server | https://github.com/AzureAD/microsoft-authentication-library-for-js |
| `@babel/runtime` | 7.29.10 | MIT | client | https://github.com/babel/babel |
| `@borewit/text-codec` | 0.2.2 | MIT | server | https://github.com/Borewit/text-codec |
| `@date-fns/tz` | 1.5.0 | MIT | client | https://github.com/date-fns/date-fns |
| `@epic-web/invariant` | 1.0.0 | MIT | server | https://github.com/epicweb-dev/invariant |
| `@floating-ui/core` | 1.8.0 | MIT | client | https://github.com/floating-ui/floating-ui |
| `@floating-ui/dom` | 1.8.0 | MIT | client | https://github.com/floating-ui/floating-ui |
| `@floating-ui/react-dom` | 2.1.9 | MIT | client | https://github.com/floating-ui/floating-ui |
| `@floating-ui/utils` | 0.2.12 | MIT | client | https://github.com/floating-ui/floating-ui |
| `@isaacs/cliui` | 8.0.2 | ISC | server | https://github.com/yargs/cliui |
| `@lukeed/csprng` | 1.1.0 | MIT | server | https://github.com/lukeed/csprng |
| `@nestjs/common` | 11.1.22 | MIT | server | https://github.com/nestjs/nest |
| `@nestjs/config` | 4.0.4 | MIT | server | https://github.com/nestjs/config |
| `@nestjs/core` | 11.1.22 | MIT | server | https://github.com/nestjs/nest |
| `@nestjs/passport` | 11.0.5 | MIT | server | https://github.com/nestjs/passport |
| `@nestjs/platform-express` | 11.2.7 | MIT | server | https://github.com/nestjs/nest |
| `@nestjs/schedule` | 6.1.3 | MIT | server | https://github.com/nestjs/schedule |
| `@nestjs/serve-static` | 5.0.5 | MIT | server | https://github.com/nestjs/serve-static |
| `@nestjs/terminus` | 11.1.1 | MIT | server | https://github.com/nestjs/terminus |
| `@noble/ciphers` | 1.3.0 | MIT | client | https://github.com/paulmillr/noble-ciphers |
| `@noble/hashes` | 1.8.0 | MIT | client | https://github.com/paulmillr/noble-hashes |
| `@noble/hashes` | 2.5.1 | MIT | m2m (bundled into the token generator) | https://github.com/paulmillr/noble-hashes |
| `@nuxt/opencollective` | 0.4.1 | MIT | server | https://github.com/nuxt-contrib/opencollective |
| `@phc/format` | 1.0.0 | MIT | server | https://github.com/simonepri/phc-format |
| `@pinojs/redact` | 0.4.0 | MIT | server | https://github.com/pinojs/redact |
| `@pkgjs/parseargs` | 0.11.0 | MIT | server | https://github.com/pkgjs/parseargs |
| `@radix-ui/number` | 1.1.3 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/primitive` | 1.2.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-accessible-icon` | 1.2.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-accordion` | 1.3.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-alert-dialog` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-arrow` | 1.1.17 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-aspect-ratio` | 1.2.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-avatar` | 1.3.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-checkbox` | 1.4.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-collapsible` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-collection` | 1.2.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-compose-refs` | 1.1.5 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-context` | 1.3.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-context-menu` | 2.4.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-dialog` | 1.3.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-direction` | 1.2.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-dismissable-layer` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-dropdown-menu` | 2.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-focus-guards` | 1.2.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-focus-scope` | 1.3.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-form` | 0.3.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-hover-card` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-id` | 1.1.4 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-label` | 2.1.17 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-menu` | 2.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-menubar` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-navigation-menu` | 1.4.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-one-time-password-field` | 0.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-password-toggle-field` | 0.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-popover` | 1.3.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-popper` | 1.4.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-portal` | 1.2.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-presence` | 1.1.11 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-primitive` | 2.2.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-progress` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-radio-group` | 1.5.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-roving-focus` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-scroll-area` | 1.4.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-select` | 2.4.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-separator` | 1.2.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-slider` | 1.6.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-slot` | 1.5.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-switch` | 1.4.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-tabs` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-toast` | 1.3.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-toggle` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-toggle-group` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-toolbar` | 1.2.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-tooltip` | 1.4.1 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-use-callback-ref` | 1.1.5 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-use-controllable-state` | 1.3.0 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-use-effect-event` | 0.0.5 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-use-escape-keydown` | 1.1.6 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-use-is-hydrated` | 0.1.3 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-use-layout-effect` | 1.1.4 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-use-previous` | 1.1.4 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-use-rect` | 1.1.4 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-use-size` | 1.1.5 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/react-visually-hidden` | 1.2.13 | MIT | client | https://github.com/radix-ui/primitives |
| `@radix-ui/rect` | 1.1.3 | MIT | client | https://github.com/radix-ui/primitives |
| `@react-pdf/fns` | 3.1.3 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/font` | 4.1.2 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/hyphenate` | 0.1.0 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/image` | 3.1.2 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/layout` | 5.2.0 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/paginate` | 1.0.1 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/primitives` | 4.4.0 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/reconciler` | 2.0.0 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/render` | 4.7.0 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/renderer` | 4.9.0 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/stylesheet` | 6.3.2 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/svg` | 1.1.1 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/textkit` | 7.0.1 | MIT | client | https://github.com/diegomura/react-pdf |
| `@react-pdf/types` | 2.14.0 | MIT | client | https://github.com/diegomura/react-pdf |
| `@reduxjs/toolkit` | 2.13.0 | MIT | client | https://github.com/reduxjs/redux-toolkit |
| `@standard-schema/spec` | 1.1.0 | MIT | client | https://github.com/standard-schema/standard-schema |
| `@standard-schema/utils` | 0.3.0 | MIT | client | https://github.com/standard-schema/standard-schema |
| `@swc/helpers` | 0.5.23 | Apache-2.0 | client | https://github.com/swc-project/swc |
| `@tanstack/query-core` | 5.104.2 | MIT | client | https://github.com/TanStack/query |
| `@tanstack/react-query` | 5.104.2 | MIT | client | https://github.com/TanStack/query |
| `@tanstack/react-table` | 8.21.3 | MIT | client, root | https://github.com/TanStack/table |
| `@tanstack/table-core` | 8.21.3 | MIT | client, root | https://github.com/TanStack/table |
| `@tokenizer/inflate` | 0.4.1 | MIT | server | https://github.com/Borewit/tokenizer-inflate |
| `@tokenizer/token` | 0.3.0 | MIT | server | https://github.com/Borewit/tokenizer-token |
| `@types/d3-array` | 3.2.2 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/d3-color` | 3.1.3 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/d3-ease` | 3.0.2 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/d3-interpolate` | 3.0.4 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/d3-path` | 3.1.1 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/d3-scale` | 4.0.9 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/d3-shape` | 3.1.8 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/d3-time` | 3.0.4 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/d3-timer` | 3.0.2 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/debug` | 4.1.13 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/estree` | 1.0.9 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/estree-jsx` | 1.0.5 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/hast` | 3.0.5 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/luxon` | 3.7.2 | MIT | server | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/mdast` | 4.0.4 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/ms` | 2.1.0 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/node` | 24.12.4 | MIT | server | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/pg` | 8.20.0 | MIT | server | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/react` | 19.3.0 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/react-dom` | 19.3.0 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/unist` | 2.0.11 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/unist` | 3.0.3 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/use-sync-external-store` | 0.0.6 | MIT | client | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/validator` | 13.15.10 | MIT | server | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@ungap/structured-clone` | 1.4.0 | ISC | client | https://github.com/ungap/structured-clone |
| `abort-controller` | 3.0.0 | MIT | server | https://github.com/mysticatea/abort-controller |
| `abs-svg-path` | 0.1.1 | MIT | client | https://github.com/jkroso/abs-svg-path |
| `accepts` | 2.0.0 | MIT | server | https://github.com/jshttp/accepts |
| `ansi-align` | 3.0.1 | ISC | server | https://github.com/nexdrew/ansi-align |
| `ansi-regex` | 5.0.1 | MIT | server | https://github.com/chalk/ansi-regex |
| `ansi-regex` | 6.2.2 | MIT | server | https://github.com/chalk/ansi-regex |
| `ansi-styles` | 4.3.0 | MIT | server | https://github.com/chalk/ansi-styles |
| `ansi-styles` | 6.2.3 | MIT | server | https://github.com/chalk/ansi-styles |
| `append-field` | 1.0.0 | MIT | server | https://github.com/LinusU/node-append-field |
| `archiver` | 7.0.1 | MIT | server | https://github.com/archiverjs/node-archiver |
| `archiver-utils` | 5.0.2 | MIT | server | https://github.com/archiverjs/archiver-utils |
| `argon2` | 0.44.0 | MIT | server | https://github.com/ranisalt/node-argon2 |
| `aria-hidden` | 1.2.6 | MIT | client | https://github.com/theKashey/aria-hidden |
| `async` | 3.2.6 | MIT | server | https://github.com/caolan/async |
| `atomic-sleep` | 1.0.0 | MIT | server | https://github.com/davidmarkclements/atomic-sleep |
| `b4a` | 1.8.1 | Apache-2.0 | server | https://github.com/holepunchto/b4a |
| `bail` | 2.0.2 | MIT | client | https://github.com/wooorm/bail |
| `balanced-match` | 1.0.2 | MIT | server | https://github.com/juliangruber/balanced-match |
| `bare-events` | 2.9.1 | Apache-2.0 | server | https://github.com/holepunchto/bare-events |
| `bare-fs` | 4.7.4 | Apache-2.0 | server | https://github.com/holepunchto/bare-fs |
| `bare-path` | 3.1.1 | Apache-2.0 | server | https://github.com/holepunchto/bare-path |
| `bare-stream` | 2.13.3 | Apache-2.0 | server | https://github.com/holepunchto/bare-stream |
| `bare-url` | 2.4.6 | Apache-2.0 | server | https://github.com/holepunchto/bare-url |
| `base64-js` | 0.0.8 | MIT | client | https://github.com/beatgammit/base64-js |
| `base64-js` | 1.5.1 | MIT | client, server | https://github.com/beatgammit/base64-js |
| `bidi-js` | 1.1.0 | MIT | client | https://github.com/lojjic/bidi-js |
| `body-parser` | 2.3.0 | MIT | server | https://github.com/expressjs/body-parser |
| `boxen` | 5.1.2 | MIT | server | https://github.com/sindresorhus/boxen |
| `brace-expansion` | 2.1.7 | MIT | server | https://github.com/juliangruber/brace-expansion |
| `brotli` | 1.3.3 | MIT | client | https://github.com/devongovett/brotli.js |
| `buffer` | 6.0.3 | MIT | server | https://github.com/feross/buffer |
| `buffer-crc32` | 1.0.0 | MIT | server | https://github.com/brianloveswords/buffer-crc32 |
| `buffer-equal-constant-time` | 1.0.1 | BSD-3-Clause | server | https://github.com/goinstant/buffer-equal-constant-time |
| `busboy` | 1.6.0 | MIT | server | https://github.com/mscdex/busboy |
| `bytes` | 3.1.2 | MIT | server | https://github.com/visionmedia/bytes.js |
| `call-bind-apply-helpers` | 1.0.2 | MIT | server | https://github.com/ljharb/call-bind-apply-helpers |
| `call-bound` | 1.0.4 | MIT | server | https://github.com/ljharb/call-bound |
| `camelcase` | 6.3.0 | MIT | server | https://github.com/sindresorhus/camelcase |
| `ccount` | 2.0.1 | MIT | client | https://github.com/wooorm/ccount |
| `chalk` | 4.1.2 | MIT | server | https://github.com/chalk/chalk |
| `character-entities` | 2.0.2 | MIT | client | https://github.com/wooorm/character-entities |
| `character-entities-html4` | 2.1.0 | MIT | client | https://github.com/wooorm/character-entities-html4 |
| `character-entities-legacy` | 3.0.0 | MIT | client | https://github.com/wooorm/character-entities-legacy |
| `character-reference-invalid` | 2.0.1 | MIT | client | https://github.com/wooorm/character-reference-invalid |
| `check-disk-space` | 3.4.0 | MIT | server | https://github.com/Alex-D/check-disk-space |
| `class-transformer` | 0.5.1 | MIT | server | https://github.com/typestack/class-transformer |
| `class-validator` | 0.15.1 | MIT | server | https://github.com/typestack/class-validator |
| `class-variance-authority` | 0.7.1 | Apache-2.0 | client | https://github.com/joe-bell/cva |
| `cli-boxes` | 2.2.1 | MIT | server | https://github.com/sindresorhus/cli-boxes |
| `clone` | 2.1.2 | MIT | client | https://github.com/pvorb/node-clone |
| `clsx` | 2.1.1 | MIT | client | https://github.com/lukeed/clsx |
| `color-convert` | 2.0.1 | MIT | server | https://github.com/Qix-/color-convert |
| `color-name` | 1.1.4 | MIT | server | https://github.com/colorjs/color-name |
| `color-name` | 2.1.1 | MIT | client | https://github.com/colorjs/color-name |
| `color-string` | 2.1.4 | MIT | client | https://github.com/Qix-/color-string |
| `colorette` | 2.0.20 | MIT | server | https://github.com/jorgebucaran/colorette |
| `comma-separated-tokens` | 2.0.3 | MIT | client | https://github.com/wooorm/comma-separated-tokens |
| `commander` | 7.2.0 | MIT | client | https://github.com/tj/commander.js |
| `compress-commons` | 6.0.2 | MIT | server | https://github.com/archiverjs/node-compress-commons |
| `connect-pg-simple` | 10.0.0 | MIT | server | https://github.com/voxpelli/node-connect-pg-simple |
| `consola` | 3.4.2 | MIT | server | https://github.com/unjs/consola |
| `content-disposition` | 1.1.0 | MIT | server | https://github.com/jshttp/content-disposition |
| `content-type` | 1.0.5 | MIT | server | https://github.com/jshttp/content-type |
| `content-type` | 2.0.0 | MIT | server | https://github.com/jshttp/content-type |
| `content-type` | 2.1.0 | MIT | server | https://github.com/jshttp/content-type |
| `cookie` | 0.7.2 | MIT | server | https://github.com/jshttp/cookie |
| `cookie` | 1.1.1 | MIT | client | https://github.com/jshttp/cookie |
| `cookie-signature` | 1.0.7 | MIT | server | https://github.com/visionmedia/node-cookie-signature |
| `cookie-signature` | 1.2.2 | MIT | server | https://github.com/visionmedia/node-cookie-signature |
| `core-util-is` | 1.0.3 | MIT | client, server | https://github.com/isaacs/core-util-is |
| `cors` | 2.8.6 | MIT | server | https://github.com/expressjs/cors |
| `crc-32` | 1.2.2 | Apache-2.0 | server | https://github.com/SheetJS/js-crc32 |
| `crc32-stream` | 6.0.0 | MIT | server | https://github.com/archiverjs/node-crc32-stream |
| `cron` | 4.4.0 | MIT | server | https://github.com/kelektiv/node-cron |
| `cross-env` | 10.1.0 | MIT | server | https://github.com/kentcdodds/cross-env |
| `cross-spawn` | 7.0.6 | MIT | server | https://github.com/moxystudio/node-cross-spawn |
| `csstype` | 3.2.3 | MIT | client | https://github.com/frenic/csstype |
| `d3` | 7.9.0 | ISC | client | https://github.com/d3/d3 |
| `d3-array` | 3.2.4 | ISC | client | https://github.com/d3/d3-array |
| `d3-axis` | 3.0.0 | ISC | client | https://github.com/d3/d3-axis |
| `d3-brush` | 3.0.0 | ISC | client | https://github.com/d3/d3-brush |
| `d3-chord` | 3.0.1 | ISC | client | https://github.com/d3/d3-chord |
| `d3-color` | 3.1.0 | ISC | client | https://github.com/d3/d3-color |
| `d3-contour` | 4.0.2 | ISC | client | https://github.com/d3/d3-contour |
| `d3-delaunay` | 6.0.4 | ISC | client | https://github.com/d3/d3-delaunay |
| `d3-dispatch` | 3.0.1 | ISC | client | https://github.com/d3/d3-dispatch |
| `d3-drag` | 3.0.0 | ISC | client | https://github.com/d3/d3-drag |
| `d3-dsv` | 3.0.1 | ISC | client | https://github.com/d3/d3-dsv |
| `d3-ease` | 3.0.1 | BSD-3-Clause | client | https://github.com/d3/d3-ease |
| `d3-fetch` | 3.0.1 | ISC | client | https://github.com/d3/d3-fetch |
| `d3-force` | 3.0.0 | ISC | client | https://github.com/d3/d3-force |
| `d3-format` | 3.1.2 | ISC | client | https://github.com/d3/d3-format |
| `d3-geo` | 3.1.1 | ISC | client | https://github.com/d3/d3-geo |
| `d3-hierarchy` | 3.1.2 | ISC | client | https://github.com/d3/d3-hierarchy |
| `d3-interpolate` | 3.0.1 | ISC | client | https://github.com/d3/d3-interpolate |
| `d3-path` | 3.1.0 | ISC | client | https://github.com/d3/d3-path |
| `d3-polygon` | 3.0.1 | ISC | client | https://github.com/d3/d3-polygon |
| `d3-quadtree` | 3.0.1 | ISC | client | https://github.com/d3/d3-quadtree |
| `d3-random` | 3.0.1 | ISC | client | https://github.com/d3/d3-random |
| `d3-scale` | 4.0.2 | ISC | client | https://github.com/d3/d3-scale |
| `d3-scale-chromatic` | 3.1.0 | ISC | client | https://github.com/d3/d3-scale-chromatic |
| `d3-selection` | 3.0.0 | ISC | client | https://github.com/d3/d3-selection |
| `d3-shape` | 3.2.0 | ISC | client | https://github.com/d3/d3-shape |
| `d3-time` | 3.1.0 | ISC | client | https://github.com/d3/d3-time |
| `d3-time-format` | 4.1.0 | ISC | client | https://github.com/d3/d3-time-format |
| `d3-timer` | 3.0.1 | ISC | client | https://github.com/d3/d3-timer |
| `d3-transition` | 3.0.1 | ISC | client | https://github.com/d3/d3-transition |
| `d3-zoom` | 3.0.0 | ISC | client | https://github.com/d3/d3-zoom |
| `date-fns` | 4.4.0 | MIT | client | https://github.com/date-fns/date-fns |
| `dateformat` | 4.6.3 | MIT | server | https://github.com/felixge/node-dateformat |
| `debug` | 2.6.9 | MIT | server | https://github.com/visionmedia/debug |
| `debug` | 4.4.3 | MIT | client, server | https://github.com/debug-js/debug |
| `decimal.js-light` | 2.5.1 | MIT | client | https://github.com/MikeMcl/decimal.js-light |
| `decode-named-character-reference` | 1.3.0 | MIT | client | https://github.com/wooorm/decode-named-character-reference |
| `delaunator` | 5.1.0 | ISC | client | https://github.com/mapbox/delaunator |
| `depd` | 2.0.0 | MIT | server | https://github.com/dougwilson/nodejs-depd |
| `dequal` | 2.0.3 | MIT | client | https://github.com/lukeed/dequal |
| `detect-node-es` | 1.1.0 | MIT | client | https://github.com/thekashey/detect-node |
| `devlop` | 1.1.0 | MIT | client | https://github.com/wooorm/devlop |
| `dfa` | 1.2.0 | MIT | client | https://github.com/devongovett/dfa |
| `dotenv` | 16.6.1 | BSD-2-Clause | server | https://github.com/motdotla/dotenv |
| `dotenv` | 17.4.1 | BSD-2-Clause | server | https://github.com/motdotla/dotenv |
| `dotenv` | 17.4.2 | BSD-2-Clause | server | https://github.com/motdotla/dotenv |
| `dotenv-expand` | 12.0.3 | BSD-2-Clause | server | https://github.com/motdotla/dotenv-expand |
| `drizzle-orm` | 0.45.2 | Apache-2.0 | server | https://github.com/drizzle-team/drizzle-orm |
| `dunder-proto` | 1.0.1 | MIT | server | https://github.com/es-shims/dunder-proto |
| `eastasianwidth` | 0.2.0 | MIT | server | https://github.com/komagata/eastasianwidth |
| `ecdsa-sig-formatter` | 1.0.11 | Apache-2.0 | server | https://github.com/Brightspace/node-ecdsa-sig-formatter |
| `ee-first` | 1.1.1 | MIT | server | https://github.com/jonathanong/ee-first |
| `emoji-regex` | 8.0.0 | MIT | server | https://github.com/mathiasbynens/emoji-regex |
| `emoji-regex` | 9.2.2 | MIT | server | https://github.com/mathiasbynens/emoji-regex |
| `emoji-regex-xs` | 1.0.0 | MIT | client | https://github.com/slevithan/emoji-regex-xs |
| `encodeurl` | 2.0.0 | MIT | server | https://github.com/pillarjs/encodeurl |
| `end-of-stream` | 1.4.5 | MIT | server | https://github.com/mafintosh/end-of-stream |
| `es-define-property` | 1.0.1 | MIT | server | https://github.com/ljharb/es-define-property |
| `es-errors` | 1.3.0 | MIT | server | https://github.com/ljharb/es-errors |
| `es-object-atoms` | 1.1.1 | MIT | server | https://github.com/ljharb/es-object-atoms |
| `es-toolkit` | 1.52.0 | MIT | client | https://github.com/toss/es-toolkit |
| `escape-html` | 1.0.3 | MIT | server | https://github.com/component/escape-html |
| `escape-string-regexp` | 5.0.0 | MIT | client | https://github.com/sindresorhus/escape-string-regexp |
| `estree-util-is-identifier-name` | 3.0.0 | MIT | client | https://github.com/syntax-tree/estree-util-is-identifier-name |
| `etag` | 1.8.1 | MIT | server | https://github.com/jshttp/etag |
| `event-target-shim` | 5.0.1 | MIT | server | https://github.com/mysticatea/event-target-shim |
| `eventemitter3` | 5.0.4 | MIT | client | https://github.com/primus/eventemitter3 |
| `events` | 3.3.0 | MIT | client, server | https://github.com/Gozala/events |
| `events-universal` | 1.0.1 | Apache-2.0 | server | https://github.com/holepunchto/events-universal |
| `express` | 5.2.1 | MIT | server | https://github.com/expressjs/express |
| `express-session` | 1.19.0 | MIT | server | https://github.com/expressjs/session |
| `extend` | 3.0.2 | MIT | client | https://github.com/justmoon/node-extend |
| `fast-copy` | 4.1.2 | MIT | server | https://github.com/planttheidea/fast-copy |
| `fast-deep-equal` | 3.1.3 | MIT | client | https://github.com/epoberezkin/fast-deep-equal |
| `fast-fifo` | 1.3.2 | MIT | server | https://github.com/mafintosh/fast-fifo |
| `fast-safe-stringify` | 2.1.1 | MIT | server | https://github.com/davidmarkclements/fast-safe-stringify |
| `fflate` | 0.8.3 | MIT | client | https://github.com/101arrowz/fflate |
| `file-type` | 21.3.4 | MIT | server | https://github.com/sindresorhus/file-type |
| `finalhandler` | 2.1.1 | MIT | server | https://github.com/pillarjs/finalhandler |
| `fontkit` | 2.0.4 | MIT | client | https://github.com/foliojs/fontkit |
| `foreground-child` | 3.3.1 | ISC | server | https://github.com/tapjs/foreground-child |
| `forwarded` | 0.2.0 | MIT | server | https://github.com/jshttp/forwarded |
| `fresh` | 2.0.0 | MIT | server | https://github.com/jshttp/fresh |
| `function-bind` | 1.1.2 | MIT | server | https://github.com/Raynos/function-bind |
| `get-intrinsic` | 1.3.0 | MIT | server | https://github.com/ljharb/get-intrinsic |
| `get-nonce` | 1.0.1 | MIT | client | https://github.com/theKashey/get-nonce |
| `get-proto` | 1.0.1 | MIT | server | https://github.com/ljharb/get-proto |
| `glob` | 10.5.0 | ISC | server | https://github.com/isaacs/node-glob |
| `gopd` | 1.2.0 | MIT | server | https://github.com/ljharb/gopd |
| `graceful-fs` | 4.2.11 | ISC | server | https://github.com/isaacs/node-graceful-fs |
| `has-flag` | 4.0.0 | MIT | server | https://github.com/sindresorhus/has-flag |
| `has-symbols` | 1.1.0 | MIT | server | https://github.com/inspect-js/has-symbols |
| `hasown` | 2.0.4 | MIT | server | https://github.com/inspect-js/hasOwn |
| `hast-util-to-jsx-runtime` | 2.3.6 | MIT | client | https://github.com/syntax-tree/hast-util-to-jsx-runtime |
| `hast-util-whitespace` | 3.0.0 | MIT | client | https://github.com/syntax-tree/hast-util-whitespace |
| `helmet` | 8.2.0 | MIT | server | https://github.com/helmetjs/helmet |
| `help-me` | 5.0.0 | MIT | server | https://github.com/mcollina/help-me |
| `hsl-to-hex` | 1.0.0 | MIT | client | https://github.com/davidmarkclements/hsl-to-hex |
| `hsl-to-rgb-for-reals` | 1.1.1 | ISC | client | https://github.com/davidmarkclements/hsl_rgb_converter |
| `html-url-attributes` | 3.0.1 | MIT | client | https://github.com/rehypejs/rehype-minify.git#main |
| `http-errors` | 2.0.1 | MIT | server | https://github.com/jshttp/http-errors |
| `hyphen` | 1.6.6 | ISC | client | https://github.com/ytiurin/hyphen |
| `iconv-lite` | 0.6.3 | MIT | client | https://github.com/ashtuchkin/iconv-lite |
| `iconv-lite` | 0.7.2 | MIT | server | https://github.com/pillarjs/iconv-lite |
| `ieee754` | 1.2.1 | BSD-3-Clause | server | https://github.com/feross/ieee754 |
| `immediate` | 3.0.6 | MIT | client | https://github.com/calvinmetcalf/immediate |
| `immer` | 11.1.8 | MIT | client | https://github.com/immerjs/immer |
| `immer` | 11.1.21 | MIT | client | https://github.com/immerjs/immer |
| `inherits` | 2.0.4 | ISC | client, server | https://github.com/isaacs/inherits |
| `inline-style-parser` | 0.2.7 | MIT | client | https://github.com/remarkablemark/inline-style-parser |
| `internmap` | 2.0.3 | ISC | client | https://github.com/mbostock/internmap |
| `ipaddr.js` | 1.9.1 | MIT | server | https://github.com/whitequark/ipaddr.js |
| `is-alphabetical` | 2.0.1 | MIT | client | https://github.com/wooorm/is-alphabetical |
| `is-alphanumerical` | 2.0.1 | MIT | client | https://github.com/wooorm/is-alphanumerical |
| `is-decimal` | 2.0.1 | MIT | client | https://github.com/wooorm/is-decimal |
| `is-fullwidth-code-point` | 3.0.0 | MIT | server | https://github.com/sindresorhus/is-fullwidth-code-point |
| `is-hexadecimal` | 2.0.1 | MIT | client | https://github.com/wooorm/is-hexadecimal |
| `is-plain-obj` | 4.1.0 | MIT | client | https://github.com/sindresorhus/is-plain-obj |
| `is-promise` | 4.0.0 | MIT | server | https://github.com/then/is-promise |
| `is-stream` | 2.0.1 | MIT | server | https://github.com/sindresorhus/is-stream |
| `is-url` | 1.2.4 | MIT | client | https://github.com/segmentio/is-url |
| `isarray` | 1.0.0 | MIT | client, server | https://github.com/juliangruber/isarray |
| `isexe` | 2.0.0 | ISC | server | https://github.com/isaacs/isexe |
| `iterare` | 1.2.1 | ISC | server | https://github.com/felixfbecker/iterare |
| `jackspeak` | 3.4.3 | BlueOak-1.0.0 | server | https://github.com/isaacs/jackspeak |
| `jay-peg` | 1.1.1 | MIT | client | https://www.npmjs.com/package/jay-peg |
| `joycon` | 3.1.1 | MIT | server | https://github.com/egoist/joycon |
| `js-tokens` | 4.0.0 | MIT | client | https://github.com/lydell/js-tokens |
| `jsonwebtoken` | 9.0.3 | MIT | server | https://github.com/auth0/node-jsonwebtoken |
| `jszip` | 3.10.2 | MIT (chosen from: MIT OR GPL-3.0-or-later) | client | https://github.com/Stuk/jszip |
| `jwa` | 2.0.1 | MIT | server | https://github.com/brianloveswords/node-jwa |
| `jws` | 4.0.1 | MIT | server | https://github.com/brianloveswords/node-jws |
| `lazystream` | 1.0.1 | MIT | server | https://github.com/jpommerening/node-lazystream |
| `libphonenumber-js` | 1.13.3 | MIT | server | git+https://gitlab.com/catamphetamine/libphonenumber-js |
| `lie` | 3.3.0 | MIT | client | https://github.com/calvinmetcalf/lie |
| `linebreak` | 1.1.0 | MIT | client | https://github.com/devongovett/linebreaker |
| `load-esm` | 1.0.3 | MIT | server | https://github.com/Borewit/load-esm |
| `lodash` | 4.18.1 | MIT | server | https://github.com/lodash/lodash |
| `lodash.includes` | 4.3.0 | MIT | server | https://github.com/lodash/lodash |
| `lodash.isboolean` | 3.0.3 | MIT | server | https://github.com/lodash/lodash |
| `lodash.isinteger` | 4.0.4 | MIT | server | https://github.com/lodash/lodash |
| `lodash.isnumber` | 3.0.3 | MIT | server | https://github.com/lodash/lodash |
| `lodash.isplainobject` | 4.0.6 | MIT | server | https://github.com/lodash/lodash |
| `lodash.isstring` | 4.0.1 | MIT | server | https://github.com/lodash/lodash |
| `lodash.once` | 4.1.1 | MIT | server | https://github.com/lodash/lodash |
| `longest-streak` | 3.1.0 | MIT | client | https://github.com/wooorm/longest-streak |
| `loose-envify` | 1.4.0 | MIT | client | https://github.com/zertosh/loose-envify |
| `lru-cache` | 10.4.3 | ISC | server | https://github.com/isaacs/node-lru-cache |
| `lucide-react` | 0.577.0 | ISC | client | https://github.com/lucide-icons/lucide |
| `luxon` | 3.7.2 | MIT | server | https://github.com/moment/luxon |
| `markdown-table` | 3.0.4 | MIT | client | https://github.com/wooorm/markdown-table |
| `math-intrinsics` | 1.1.0 | MIT | server | https://github.com/es-shims/math-intrinsics |
| `mdast-util-find-and-replace` | 3.0.3 | MIT | client | https://github.com/syntax-tree/mdast-util-find-and-replace |
| `mdast-util-from-markdown` | 2.1.0 | MIT | client | https://github.com/syntax-tree/mdast-util-from-markdown |
| `mdast-util-gfm` | 3.1.0 | MIT | client | https://github.com/syntax-tree/mdast-util-gfm |
| `mdast-util-gfm-autolink-literal` | 2.0.1 | MIT | client | https://github.com/syntax-tree/mdast-util-gfm-autolink-literal |
| `mdast-util-gfm-footnote` | 2.1.0 | MIT | client | https://github.com/syntax-tree/mdast-util-gfm-footnote |
| `mdast-util-gfm-strikethrough` | 2.0.1 | MIT | client | https://github.com/syntax-tree/mdast-util-gfm-strikethrough |
| `mdast-util-gfm-table` | 2.0.0 | MIT | client | https://github.com/syntax-tree/mdast-util-gfm-table |
| `mdast-util-gfm-task-list-item` | 2.0.0 | MIT | client | https://github.com/syntax-tree/mdast-util-gfm-task-list-item |
| `mdast-util-mdx-expression` | 2.0.1 | MIT | client | https://github.com/syntax-tree/mdast-util-mdx-expression |
| `mdast-util-mdx-jsx` | 3.2.0 | MIT | client | https://github.com/syntax-tree/mdast-util-mdx-jsx |
| `mdast-util-mdxjs-esm` | 2.0.1 | MIT | client | https://github.com/syntax-tree/mdast-util-mdxjs-esm |
| `mdast-util-phrasing` | 4.1.0 | MIT | client | https://github.com/syntax-tree/mdast-util-phrasing |
| `mdast-util-to-hast` | 13.2.1 | MIT | client | https://github.com/syntax-tree/mdast-util-to-hast |
| `mdast-util-to-markdown` | 2.2.0 | MIT | client | https://github.com/syntax-tree/mdast-util-to-markdown |
| `mdast-util-to-string` | 4.0.0 | MIT | client | https://github.com/syntax-tree/mdast-util-to-string |
| `media-engine` | 2.0.0 | MIT | client | https://github.com/diegomura/media-engine |
| `media-typer` | 0.3.0 | MIT | server | https://github.com/jshttp/media-typer |
| `media-typer` | 1.1.0 | MIT | server | https://github.com/jshttp/media-typer |
| `merge-descriptors` | 2.0.0 | MIT | server | https://github.com/sindresorhus/merge-descriptors |
| `micromark` | 4.0.3 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-core-commonmark` | 2.0.4 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-extension-gfm` | 3.0.0 | MIT | client | https://github.com/micromark/micromark-extension-gfm |
| `micromark-extension-gfm-autolink-literal` | 2.1.0 | MIT | client | https://github.com/micromark/micromark-extension-gfm-autolink-literal |
| `micromark-extension-gfm-footnote` | 2.1.0 | MIT | client | https://github.com/micromark/micromark-extension-gfm-footnote |
| `micromark-extension-gfm-strikethrough` | 2.1.0 | MIT | client | https://github.com/micromark/micromark-extension-gfm-strikethrough |
| `micromark-extension-gfm-table` | 2.1.2 | MIT | client | https://github.com/micromark/micromark-extension-gfm-table |
| `micromark-extension-gfm-tagfilter` | 2.0.0 | MIT | client | https://github.com/micromark/micromark-extension-gfm-tagfilter |
| `micromark-extension-gfm-task-list-item` | 2.1.0 | MIT | client | https://github.com/micromark/micromark-extension-gfm-task-list-item |
| `micromark-factory-destination` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-factory-label` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-factory-space` | 2.1.0 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-factory-title` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-factory-whitespace` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-character` | 2.1.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-chunked` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-classify-character` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-combine-extensions` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-decode-numeric-character-reference` | 2.0.2 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-decode-string` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-edit-map` | 1.0.0 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-encode` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-html-tag-name` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-normalize-identifier` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-resolve-all` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-sanitize-uri` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-subtokenize` | 2.1.0 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-symbol` | 2.0.1 | MIT | client | https://github.com/micromark/micromark.git#main |
| `micromark-util-types` | 2.0.3 | MIT | client | https://github.com/micromark/micromark.git#main |
| `mime-db` | 1.52.0 | MIT | server | https://github.com/jshttp/mime-db |
| `mime-db` | 1.54.0 | MIT | server | https://github.com/jshttp/mime-db |
| `mime-types` | 2.1.35 | MIT | server | https://github.com/jshttp/mime-types |
| `mime-types` | 3.0.2 | MIT | server | https://github.com/jshttp/mime-types |
| `minimatch` | 5.1.9 | ISC | server | https://github.com/isaacs/minimatch |
| `minimatch` | 9.0.9 | ISC | server | https://github.com/isaacs/minimatch |
| `minimist` | 1.2.8 | MIT | server | https://github.com/minimistjs/minimist |
| `minipass` | 7.1.3 | BlueOak-1.0.0 | server | https://github.com/isaacs/minipass |
| `ms` | 2.0.0 | MIT | server | https://github.com/zeit/ms |
| `ms` | 2.1.3 | MIT | client, server | https://github.com/vercel/ms |
| `multer` | 2.4.0 | MIT | server | https://github.com/expressjs/multer |
| `negotiator` | 1.0.0 | MIT | server | https://github.com/jshttp/negotiator |
| `node-addon-api` | 8.8.0 | MIT | server | https://github.com/nodejs/node-addon-api |
| `node-gyp-build` | 4.8.4 | MIT | server | https://github.com/prebuild/node-gyp-build |
| `nodemailer` | 10.1.1 | MIT-0 | server | https://github.com/nodemailer/nodemailer |
| `normalize-path` | 3.0.0 | MIT | server | https://github.com/jonschlinkert/normalize-path |
| `normalize-svg-path` | 1.1.0 | MIT | client | https://github.com/jkroso/normalize-svg-path |
| `object-assign` | 4.1.1 | MIT | client, server | https://github.com/sindresorhus/object-assign |
| `object-inspect` | 1.13.4 | MIT | server | https://github.com/inspect-js/object-inspect |
| `on-exit-leak-free` | 2.1.2 | MIT | server | https://github.com/mcollina/on-exit-or-gc |
| `on-finished` | 2.4.1 | MIT | server | https://github.com/jshttp/on-finished |
| `on-headers` | 1.1.0 | MIT | server | https://github.com/jshttp/on-headers |
| `once` | 1.4.0 | ISC | server | https://github.com/isaacs/once |
| `package-json-from-dist` | 1.0.1 | BlueOak-1.0.0 | server | https://github.com/isaacs/package-json-from-dist |
| `pako` | 0.2.9 | MIT | client | https://github.com/nodeca/pako |
| `pako` | 1.0.11 | (MIT AND Zlib) | client | https://github.com/nodeca/pako |
| `parse-entities` | 4.0.2 | MIT | client | https://github.com/wooorm/parse-entities |
| `parse-svg-path` | 0.1.2 | MIT | client | https://github.com/jkroso/parse-svg-path |
| `parseurl` | 1.3.3 | MIT | server | https://github.com/pillarjs/parseurl |
| `passport` | 0.7.0 | MIT | server | https://github.com/jaredhanson/passport |
| `passport-local` | 1.0.0 | MIT | server | https://github.com/jaredhanson/passport-local |
| `passport-strategy` | 1.0.0 | MIT | server | https://github.com/jaredhanson/passport-strategy |
| `path-key` | 3.1.1 | MIT | server | https://github.com/sindresorhus/path-key |
| `path-scurry` | 1.11.1 | BlueOak-1.0.0 | server | https://github.com/isaacs/path-scurry |
| `path-to-regexp` | 8.4.2 | MIT | server | https://github.com/pillarjs/path-to-regexp |
| `pause` | 0.0.1 | MIT | server | https://www.npmjs.com/package/pause |
| `pdfkit` | 0.20.1 | MIT | client | https://github.com/foliojs/pdfkit |
| `pend` | 1.2.0 | MIT | server | https://github.com/andrewrk/node-pend |
| `pg` | 8.21.0 | MIT | server | https://github.com/brianc/node-postgres |
| `pg-cloudflare` | 1.4.0 | MIT | server | https://github.com/brianc/node-postgres |
| `pg-connection-string` | 2.13.0 | MIT | server | https://github.com/brianc/node-postgres |
| `pg-int8` | 1.0.1 | ISC | server | https://github.com/charmander/pg-int8 |
| `pg-pool` | 3.14.0 | MIT | server | https://github.com/brianc/node-postgres |
| `pg-protocol` | 1.14.0 | MIT | server | https://github.com/brianc/node-postgres |
| `pg-types` | 2.2.0 | MIT | server | https://github.com/brianc/node-pg-types |
| `pgpass` | 1.0.5 | MIT | server | https://github.com/hoegaarden/pgpass |
| `pino` | 10.3.1 | MIT | server | https://github.com/pinojs/pino |
| `pino-abstract-transport` | 3.0.0 | MIT | server | https://github.com/pinojs/pino-abstract-transport |
| `pino-pretty` | 13.1.3 | MIT | server | https://github.com/pinojs/pino-pretty |
| `pino-std-serializers` | 7.1.0 | MIT | server | https://github.com/pinojs/pino-std-serializers |
| `png-js` | 2.0.0 | MIT | client | https://github.com/devongovett/png.js |
| `postcss-value-parser` | 4.2.0 | MIT | client | https://github.com/TrySound/postcss-value-parser |
| `postgres-array` | 2.0.0 | MIT | server | https://github.com/bendrucker/postgres-array |
| `postgres-bytea` | 1.0.1 | MIT | server | https://github.com/bendrucker/postgres-bytea |
| `postgres-date` | 1.0.7 | MIT | server | https://github.com/bendrucker/postgres-date |
| `postgres-interval` | 1.2.0 | MIT | server | https://github.com/bendrucker/postgres-interval |
| `process` | 0.11.10 | MIT | server | https://github.com/shtylman/node-process |
| `process-nextick-args` | 2.0.1 | MIT | client, server | https://github.com/calvinmetcalf/process-nextick-args |
| `process-warning` | 5.0.0 | MIT | server | https://github.com/fastify/process-warning |
| `prop-types` | 15.8.1 | MIT | client | https://github.com/facebook/prop-types |
| `property-information` | 7.2.0 | MIT | client | https://github.com/wooorm/property-information |
| `proxy-addr` | 2.0.8 | MIT | server | https://github.com/jshttp/proxy-addr |
| `pump` | 3.0.4 | MIT | server | https://github.com/mafintosh/pump |
| `qs` | 6.16.0 | BSD-3-Clause | server | https://github.com/ljharb/qs |
| `queue` | 6.0.2 | MIT | client | https://github.com/jessetane/queue |
| `quick-format-unescaped` | 4.0.4 | MIT | server | https://github.com/davidmarkclements/quick-format |
| `radix-ui` | 1.8.1 | MIT | client | https://github.com/radix-ui/primitives |
| `random-bytes` | 1.0.0 | MIT | server | https://github.com/crypto-utils/random-bytes |
| `range-parser` | 1.2.1 | MIT | server | https://github.com/jshttp/range-parser |
| `rate-limiter-flexible` | 11.2.0 | ISC | server | https://github.com/animir/node-rate-limiter-flexible |
| `raw-body` | 3.0.2 | MIT | server | https://github.com/stream-utils/raw-body |
| `react` | 19.2.7 | MIT | root | https://github.com/facebook/react |
| `react` | 19.3.0 | MIT | client | https://github.com/react/react |
| `react-day-picker` | 10.0.2 | MIT | client | https://github.com/gpbl/react-day-picker |
| `react-dom` | 19.2.7 | MIT | root | https://github.com/facebook/react |
| `react-dom` | 19.3.0 | MIT | client | https://github.com/react/react |
| `react-is` | 16.13.1 | MIT | client | https://github.com/facebook/react |
| `react-markdown` | 10.1.0 | MIT | client | https://github.com/remarkjs/react-markdown |
| `react-redux` | 9.3.0 | MIT | client | https://github.com/reduxjs/react-redux |
| `react-remove-scroll` | 2.7.2 | MIT | client | https://github.com/theKashey/react-remove-scroll |
| `react-remove-scroll-bar` | 2.3.8 | MIT | client | https://github.com/theKashey/react-remove-scroll-bar |
| `react-router` | 7.18.4 | MIT | client | https://github.com/remix-run/react-router |
| `react-router-dom` | 7.18.4 | MIT | client | https://github.com/remix-run/react-router |
| `react-style-singleton` | 2.2.3 | MIT | client | https://github.com/theKashey/react-style-singleton |
| `readable-stream` | 2.3.8 | MIT | client, server | https://github.com/nodejs/readable-stream |
| `readable-stream` | 4.7.0 | MIT | server | https://github.com/nodejs/readable-stream |
| `readdir-glob` | 1.1.3 | Apache-2.0 | server | https://github.com/Yqnn/node-readdir-glob |
| `real-require` | 0.2.0 | MIT | server | https://github.com/pinojs/real-require |
| `real-require` | 1.0.0 | MIT | server | https://github.com/pinojs/real-require |
| `recharts` | 3.10.1 | MIT | client | https://github.com/recharts/recharts |
| `redux` | 5.0.1 | MIT | client | https://github.com/reduxjs/redux |
| `redux-thunk` | 3.1.0 | MIT | client | https://github.com/reduxjs/redux-thunk |
| `reflect-metadata` | 0.2.2 | Apache-2.0 | server | https://github.com/rbuckton/reflect-metadata |
| `remark-gfm` | 4.0.1 | MIT | client | https://github.com/remarkjs/remark-gfm |
| `remark-parse` | 11.0.0 | MIT | client | https://github.com/remarkjs/remark.git#main |
| `remark-rehype` | 11.1.2 | MIT | client | https://github.com/remarkjs/remark-rehype |
| `remark-stringify` | 11.0.0 | MIT | client | https://github.com/remarkjs/remark.git#main |
| `require-from-string` | 2.0.2 | MIT | client | https://github.com/floatdrop/require-from-string |
| `reselect` | 5.1.1 | MIT | client | https://github.com/reduxjs/reselect |
| `reselect` | 5.2.0 | MIT | client | https://github.com/reduxjs/reselect |
| `restructure` | 3.0.2 | MIT | client | https://github.com/devongovett/restructure |
| `robust-predicates` | 3.0.3 | Unlicense | client | https://github.com/mourner/robust-predicates |
| `router` | 2.2.0 | MIT | server | https://github.com/pillarjs/router |
| `rw` | 1.3.3 | BSD-3-Clause | client | https://github.com/mbostock/rw |
| `rxjs` | 7.8.2 | Apache-2.0 | server | https://github.com/reactivex/rxjs |
| `safe-buffer` | 5.1.2 | MIT | client, server | https://github.com/feross/safe-buffer |
| `safe-buffer` | 5.2.1 | MIT | server | https://github.com/feross/safe-buffer |
| `safe-stable-stringify` | 2.5.0 | MIT | server | https://github.com/BridgeAR/safe-stable-stringify |
| `safer-buffer` | 2.1.2 | MIT | client, server | https://github.com/ChALkeR/safer-buffer |
| `scheduler` | 0.25.0-rc-603e6108-20241029 | MIT | client | https://github.com/facebook/react |
| `scheduler` | 0.27.0 | MIT | root | https://github.com/facebook/react |
| `scheduler` | 0.28.0 | MIT | client | https://github.com/react/react |
| `secure-json-parse` | 4.1.0 | BSD-3-Clause | server | https://github.com/fastify/secure-json-parse |
| `semver` | 7.8.0 | ISC | server | https://github.com/npm/node-semver |
| `send` | 1.2.1 | MIT | server | https://github.com/pillarjs/send |
| `serve-static` | 2.2.1 | MIT | server | https://github.com/expressjs/serve-static |
| `set-cookie-parser` | 2.7.2 | MIT | client | https://github.com/nfriedly/set-cookie-parser |
| `setimmediate` | 1.0.5 | MIT | client | https://github.com/YuzuJS/setImmediate |
| `setprototypeof` | 1.2.0 | ISC | server | https://github.com/wesleytodd/setprototypeof |
| `shebang-command` | 2.0.0 | MIT | server | https://github.com/kevva/shebang-command |
| `shebang-regex` | 3.0.0 | MIT | server | https://github.com/sindresorhus/shebang-regex |
| `side-channel` | 1.1.1 | MIT | server | https://github.com/ljharb/side-channel |
| `side-channel-list` | 1.0.1 | MIT | server | https://github.com/ljharb/side-channel-list |
| `side-channel-map` | 1.0.1 | MIT | server | https://github.com/ljharb/side-channel-map |
| `side-channel-weakmap` | 1.0.2 | MIT | server | https://github.com/ljharb/side-channel-weakmap |
| `signal-exit` | 4.1.0 | ISC | server | https://github.com/tapjs/signal-exit |
| `sonic-boom` | 4.2.1 | MIT | server | https://github.com/pinojs/sonic-boom |
| `space-separated-tokens` | 2.0.2 | MIT | client | https://github.com/wooorm/space-separated-tokens |
| `split2` | 4.2.0 | ISC | server | https://github.com/mcollina/split2 |
| `statuses` | 2.0.2 | MIT | server | https://github.com/jshttp/statuses |
| `streamsearch` | 1.1.0 | MIT | server | https://github.com/mscdex/streamsearch |
| `streamx` | 2.28.0 | MIT | server | https://github.com/mafintosh/streamx |
| `string_decoder` | 1.1.1 | MIT | client, server | https://github.com/nodejs/string_decoder |
| `string_decoder` | 1.3.0 | MIT | server | https://github.com/nodejs/string_decoder |
| `string-width` | 4.2.3 | MIT | server | https://github.com/sindresorhus/string-width |
| `string-width` | 5.1.2 | MIT | server | https://github.com/sindresorhus/string-width |
| `stringify-entities` | 4.0.4 | MIT | client | https://github.com/wooorm/stringify-entities |
| `strip-ansi` | 6.0.1 | MIT | server | https://github.com/chalk/strip-ansi |
| `strip-ansi` | 7.2.0 | MIT | server | https://github.com/chalk/strip-ansi |
| `strip-json-comments` | 5.0.3 | MIT | server | https://github.com/sindresorhus/strip-json-comments |
| `strtok3` | 10.3.5 | MIT | server | https://github.com/Borewit/strtok3 |
| `style-to-js` | 1.1.21 | MIT | client | https://github.com/remarkablemark/style-to-js |
| `style-to-object` | 1.0.14 | MIT | client | https://github.com/remarkablemark/style-to-object |
| `supports-color` | 7.2.0 | MIT | server | https://github.com/chalk/supports-color |
| `svg-arc-to-cubic-bezier` | 3.2.0 | ISC | client | https://github.com/colinmeinke/svg-arc-to-cubic-bezier |
| `tailwind-merge` | 3.7.0 | MIT | client | https://github.com/dcastil/tailwind-merge |
| `tailwindcss` | 4.3.3 | MIT | client | https://github.com/tailwindlabs/tailwindcss |
| `tar-stream` | 3.2.0 | MIT | server | https://github.com/mafintosh/tar-stream |
| `teex` | 1.0.1 | MIT | server | https://github.com/mafintosh/teex |
| `text-decoder` | 1.2.7 | Apache-2.0 | server | https://github.com/holepunchto/text-decoder |
| `thread-stream` | 4.2.0 | MIT | server | https://github.com/mcollina/thread-stream |
| `tiny-inflate` | 1.0.3 | MIT | client | https://github.com/devongovett/tiny-inflate |
| `tiny-invariant` | 1.3.3 | MIT | client | https://github.com/alexreardon/tiny-invariant |
| `toidentifier` | 1.0.1 | MIT | server | https://github.com/component/toidentifier |
| `token-types` | 6.1.2 | MIT | server | https://github.com/Borewit/token-types |
| `trim-lines` | 3.0.1 | MIT | client | https://github.com/wooorm/trim-lines |
| `trough` | 2.2.0 | MIT | client | https://github.com/wooorm/trough |
| `tslib` | 2.8.1 | 0BSD | client, server | https://github.com/Microsoft/tslib |
| `type-fest` | 0.20.2 | (MIT OR CC0-1.0) | server | https://github.com/sindresorhus/type-fest |
| `type-is` | 1.6.18 | MIT | server | https://github.com/jshttp/type-is |
| `type-is` | 2.1.0 | MIT | server | https://github.com/jshttp/type-is |
| `uid` | 2.0.2 | MIT | server | https://github.com/lukeed/uid |
| `uid-safe` | 2.1.5 | MIT | server | https://github.com/crypto-utils/uid-safe |
| `uint8array-extras` | 1.5.0 | MIT | server | https://github.com/sindresorhus/uint8array-extras |
| `undici-types` | 7.16.0 | MIT | server | https://github.com/nodejs/undici |
| `unicode-properties` | 1.4.1 | MIT | client | https://github.com/devongovett/unicode-properties |
| `unicode-trie` | 2.0.0 | MIT | client | https://github.com/devongovett/unicode-trie |
| `unified` | 11.0.5 | MIT | client | https://github.com/unifiedjs/unified |
| `unist-util-is` | 6.0.1 | MIT | client | https://github.com/syntax-tree/unist-util-is |
| `unist-util-position` | 5.0.0 | MIT | client | https://github.com/syntax-tree/unist-util-position |
| `unist-util-stringify-position` | 4.0.0 | MIT | client | https://github.com/syntax-tree/unist-util-stringify-position |
| `unist-util-visit` | 5.1.0 | MIT | client | https://github.com/syntax-tree/unist-util-visit |
| `unist-util-visit-parents` | 6.0.2 | MIT | client | https://github.com/syntax-tree/unist-util-visit-parents |
| `unpipe` | 1.0.0 | MIT | server | https://github.com/stream-utils/unpipe |
| `use-callback-ref` | 1.3.3 | MIT | client | https://github.com/theKashey/use-callback-ref |
| `use-sidecar` | 1.1.3 | MIT | client | https://github.com/theKashey/use-sidecar |
| `use-sync-external-store` | 1.7.0 | MIT | client | https://github.com/react/react |
| `util-deprecate` | 1.0.2 | MIT | client, server | https://github.com/TooTallNate/util-deprecate |
| `utils-merge` | 1.0.1 | MIT | server | https://github.com/jaredhanson/utils-merge |
| `validator` | 13.15.35 | MIT | server | https://github.com/validatorjs/validator.js |
| `vary` | 1.1.2 | MIT | server | https://github.com/jshttp/vary |
| `vfile` | 6.0.3 | MIT | client | https://github.com/vfile/vfile |
| `vfile-message` | 4.0.3 | MIT | client | https://github.com/vfile/vfile-message |
| `victory-vendor` | 37.3.6 | MIT AND ISC | client | https://github.com/FormidableLabs/victory |
| `which` | 2.0.2 | ISC | server | https://github.com/isaacs/node-which |
| `widest-line` | 3.1.0 | MIT | server | https://github.com/sindresorhus/widest-line |
| `wrap-ansi` | 7.0.0 | MIT | server | https://github.com/chalk/wrap-ansi |
| `wrap-ansi` | 8.1.0 | MIT | server | https://github.com/chalk/wrap-ansi |
| `wrappy` | 1.0.2 | ISC | server | https://github.com/npm/wrappy |
| `xtend` | 4.0.2 | MIT | server | https://github.com/Raynos/xtend |
| `yauzl` | 3.4.0 | MIT | server | https://github.com/thejoshwolfe/yauzl |
| `yoga-layout` | 3.2.1 | MIT | client | https://github.com/facebook/yoga |
| `zip-stream` | 6.0.1 | MIT | server | https://github.com/archiverjs/node-zip-stream |
| `zwitch` | 2.0.4 | MIT | client | https://github.com/wooorm/zwitch |

## Build-time native binaries

`client/package.json` declares these platform-specific binaries as `optionalDependencies`. They are
used only while building the web client on Windows and are not shipped in the built product.

| Package | Version | Licence | URL |
|---|---|---|---|
| `@rollup/rollup-win32-x64-msvc` | 4.64.6 | MIT | https://github.com/rollup/rollup |
| `@tailwindcss/oxide-win32-x64-msvc` | 4.3.3 | MIT | https://github.com/tailwindlabs/tailwindcss |
| `lightningcss-win32-x64-msvc` | 1.33.0 | MPL-2.0 | https://github.com/parcel-bundler/lightningcss |

## Licence texts (non-MIT packages)

### `pako@1.0.11` — (MIT AND Zlib)

```text
(The MIT License)

Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### `type-fest@0.20.2` — (MIT OR CC0-1.0)

```text
MIT License

Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (https:/sindresorhus.com)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### `tslib@2.8.1` — 0BSD

```text
Copyright (c) Microsoft Corporation.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

### `@swc/helpers@0.5.23` — Apache-2.0

```text
Apache License
                        Version 2.0, January 2004
                     http://www.apache.org/licenses/

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1. Definitions.

   "License" shall mean the terms and conditions for use, reproduction,
   and distribution as defined by Sections 1 through 9 of this document.

   "Licensor" shall mean the copyright owner or entity authorized by
   the copyright owner that is granting the License.

   "Legal Entity" shall mean the union of the acting entity and all
   other entities that control, are controlled by, or are under common
   control with that entity. For the purposes of this definition,
   "control" means (i) the power, direct or indirect, to cause the
   direction or management of such entity, whether by contract or
   otherwise, or (ii) ownership of fifty percent (50%) or more of the
   outstanding shares, or (iii) beneficial ownership of such entity.

   "You" (or "Your") shall mean an individual or Legal Entity
   exercising permissions granted by this License.

   "Source" form shall mean the preferred form for making modifications,
   including but not limited to software source code, documentation
   source, and configuration files.

   "Object" form shall mean any form resulting from mechanical
   transformation or translation of a Source form, including but
   not limited to compiled object code, generated documentation,
   and conversions to other media types.

   "Work" shall mean the work of authorship, whether in Source or
   Object form, made available under the License, as indicated by a
   copyright notice that is included in or attached to the work
   (an example is provided in the Appendix below).

   "Derivative Works" shall mean any work, whether in Source or Object
   form, that is based on (or derived from) the Work and for which the
   editorial revisions, annotations, elaborations, or other modifications
   represent, as a whole, an original work of authorship. For the purposes
   of this License, Derivative Works shall not include works that remain
   separable from, or merely link (or bind by name) to the interfaces of,
   the Work and Derivative Works thereof.

   "Contribution" shall mean any work of authorship, including
   the original version of the Work and any modifications or additions
   to that Work or Derivative Works thereof, that is intentionally
   submitted to Licensor for inclusion in the Work by the copyright owner
   or by an individual or Legal Entity authorized to submit on behalf of
   the copyright owner. For the purposes of this definition, "submitted"
   means any form of electronic, verbal, or written communication sent
   to the Licensor or its representatives, including but not limited to
   communication on electronic mailing lists, source code control systems,
   and issue tracking systems that are managed by, or on behalf of, the
   Licensor for the purpose of discussing and improving the Work, but
   excluding communication that is conspicuously marked or otherwise
   designated in writing by the copyright owner as "Not a Contribution."

   "Contributor" shall mean Licensor and any individual or Legal Entity
   on behalf of whom a Contribution has been received by Licensor and
   subsequently incorporated within the Work.

2. Grant of Copyright License. Subject to the terms and conditions of
   this License, each Contributor hereby grants to You a perpetual,
   worldwide, non-exclusive, no-charge, royalty-free, irrevocable
   copyright license to reproduce, prepare Derivative Works of,
   publicly display, publicly perform, sublicense, and distribute the
   Work and such Derivative Works in Source or Object form.

3. Grant of Patent License. Subject to the terms and conditions of
   this License, each Contributor hereby grants to You a perpetual,
   worldwide, non-exclusive, no-charge, royalty-free, irrevocable
   (except as stated in this section) patent license to make, have made,
   use, offer to sell, sell, import, and otherwise transfer the Work,
   where such license applies only to those patent claims licensable
   by such Contributor that are necessarily infringed by their
   Contribution(s) alone or by combination of their Contribution(s)
   with the Work to which such Contribution(s) was submitted. If You
   institute patent litigation against any entity (including a
   cross-claim or counterclaim in a lawsuit) alleging that the Work
   or a Contribution incorporated within the Work constitutes direct
   or contributory patent infringement, then any patent licenses
   granted to You under this License for that Work shall terminate
   as of the date such litigation is filed.

4. Redistribution. You may reproduce and distribute copies of the
   Work or Derivative Works thereof in any medium, with or without
   modifications, and in Source or Object form, provided that You
   meet the following conditions:

   (a) You must give any other recipients of the Work or
       Derivative Works a copy of this License; and

   (b) You must cause any modified files to carry prominent notices
       stating that You changed the files; and

   (c) You must retain, in the Source form of any Derivative Works
       that You distribute, all copyright, patent, trademark, and
       attribution notices from the Source form of the Work,
       excluding those notices that do not pertain to any part of
       the Derivative Works; and

   (d) If the Work includes a "NOTICE" text file as part of its
       distribution, then any Derivative Works that You distribute must
       include a readable copy of the attribution notices contained
       within such NOTICE file, excluding those notices that do not
       pertain to any part of the Derivative Works, in at least one
       of the following places: within a NOTICE text file distributed
       as part of the Derivative Works; within the Source form or
       documentation, if provided along with the Derivative Works; or,
       within a display generated by the Derivative Works, if and
       wherever such third-party notices normally appear. The contents
       of the NOTICE file are for informational purposes only and
       do not modify the License. You may add Your own attribution
       notices within Derivative Works that You distribute, alongside
       or as an addendum to the NOTICE text from the Work, provided
       that such additional attribution notices cannot be construed
       as modifying the License.

   You may add Your own copyright statement to Your modifications and
   may provide additional or different license terms and conditions
   for use, reproduction, or distribution of Your modifications, or
   for any such Derivative Works as a whole, provided Your use,
   reproduction, and distribution of the Work otherwise complies with
   the conditions stated in this License.

5. Submission of Contributions. Unless You explicitly state otherwise,
   any Contribution intentionally submitted for inclusion in the Work
   by You to the Licensor shall be under the terms and conditions of
   this License, without any additional terms or conditions.
   Notwithstanding the above, nothing herein shall supersede or modify
   the terms of any separate license agreement you may have executed
   with Licensor regarding such Contributions.

6. Trademarks. This License does not grant permission to use the trade
   names, trademarks, service marks, or product names of the Licensor,
   except as required for reasonable and customary use in describing the
   origin of the Work and reproducing the content of the NOTICE file.

7. Disclaimer of Warranty. Unless required by applicable law or
   agreed to in writing, Licensor provides the Work (and each
   Contributor provides its Contributions) on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
   implied, including, without limitation, any warranties or conditions
   of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
   PARTICULAR PURPOSE. You are solely responsible for determining the
   appropriateness of using or redistributing the Work and assume any
   risks associated with Your exercise of permissions under this License.

8. Limitation of Liability. In no event and under no legal theory,
   whether in tort (including negligence), contract, or otherwise,
   unless required by applicable law (such as deliberate and grossly
   negligent acts) or agreed to in writing, shall any Contributor be
   liable to You for damages, including any direct, indirect, special,
   incidental, or consequential damages of any character arising as a
   result of this License or out of the use or inability to use the
   Work (including but not limited to damages for loss of goodwill,
   work stoppage, computer failure or malfunction, or any and all
   other commercial damages or losses), even if such Contributor
   has been advised of the possibility of such damages.

9. Accepting Warranty or Additional Liability. While redistributing
   the Work or Derivative Works thereof, You may choose to offer,
   and charge a fee for, acceptance of support, warranty, indemnity,
   or other liability obligations and/or rights consistent with this
   License. However, in accepting such obligations, You may act only
   on Your own behalf and on Your sole responsibility, not on behalf
   of any other Contributor, and only if You agree to indemnify,
   defend, and hold each Contributor harmless for any liability
   incurred by, or claims asserted against, such Contributor by reason
   of your accepting any such warranty or additional liability.

END OF TERMS AND CONDITIONS

APPENDIX: How to apply the Apache License to your work.

   To apply the Apache License to your work, attach the following
   boilerplate notice, with the fields enclosed by brackets "[]"
   replaced with your own identifying information. (Don't include
   the brackets!)  The text should be enclosed in the appropriate
   comment syntax for the file format. We also recommend that a
   file or class name and description of purpose be included on the
   same "printed page" as the copyright notice for easier
   identification within third-party archives.

Copyright 2024 SWC contributors.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

	http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### `b4a@1.8.1`, `bare-events@2.9.1`, `bare-fs@4.7.4`, `bare-path@3.1.1`, `bare-stream@2.13.3`, `bare-url@2.4.6`, `events-universal@1.0.1`, `text-decoder@1.2.7` — Apache-2.0

```text
Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

### `class-variance-authority@0.7.1` — Apache-2.0

```text
Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   Copyright 2022 Joe Bell

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

### `crc-32@1.2.2` — Apache-2.0

```text
Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "{}"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright (C) 2014-present   SheetJS LLC

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

### `ecdsa-sig-formatter@1.0.11` — Apache-2.0

```text
Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "{}"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright 2015 D2L Corporation

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

### `readdir-glob@1.1.3` — Apache-2.0

```text
Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright 2020 Yann Armelin

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

### `reflect-metadata@0.2.2` — Apache-2.0

```text
Apache License

Version 2.0, January 2004

http://www.apache.org/licenses/ 

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1. Definitions.

"License" shall mean the terms and conditions for use, reproduction, and distribution as defined by Sections 1 through 9 of this document.

"Licensor" shall mean the copyright owner or entity authorized by the copyright owner that is granting the License.

"Legal Entity" shall mean the union of the acting entity and all other entities that control, are controlled by, or are under common control with that entity. For the purposes of this definition, "control" means (i) the power, direct or indirect, to cause the direction or management of such entity, whether by contract or otherwise, or (ii) ownership of fifty percent (50%) or more of the outstanding shares, or (iii) beneficial ownership of such entity.

"You" (or "Your") shall mean an individual or Legal Entity exercising permissions granted by this License.

"Source" form shall mean the preferred form for making modifications, including but not limited to software source code, documentation source, and configuration files.

"Object" form shall mean any form resulting from mechanical transformation or translation of a Source form, including but not limited to compiled object code, generated documentation, and conversions to other media types.

"Work" shall mean the work of authorship, whether in Source or Object form, made available under the License, as indicated by a copyright notice that is included in or attached to the work (an example is provided in the Appendix below).

"Derivative Works" shall mean any work, whether in Source or Object form, that is based on (or derived from) the Work and for which the editorial revisions, annotations, elaborations, or other modifications represent, as a whole, an original work of authorship. For the purposes of this License, Derivative Works shall not include works that remain separable from, or merely link (or bind by name) to the interfaces of, the Work and Derivative Works thereof.

"Contribution" shall mean any work of authorship, including the original version of the Work and any modifications or additions to that Work or Derivative Works thereof, that is intentionally submitted to Licensor for inclusion in the Work by the copyright owner or by an individual or Legal Entity authorized to submit on behalf of the copyright owner. For the purposes of this definition, "submitted" means any form of electronic, verbal, or written communication sent to the Licensor or its representatives, including but not limited to communication on electronic mailing lists, source code control systems, and issue tracking systems that are managed by, or on behalf of, the Licensor for the purpose of discussing and improving the Work, but excluding communication that is conspicuously marked or otherwise designated in writing by the copyright owner as "Not a Contribution."

"Contributor" shall mean Licensor and any individual or Legal Entity on behalf of whom a Contribution has been received by Licensor and subsequently incorporated within the Work.

2. Grant of Copyright License. Subject to the terms and conditions of this License, each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form.

3. Grant of Patent License. Subject to the terms and conditions of this License, each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable (except as stated in this section) patent license to make, have made, use, offer to sell, sell, import, and otherwise transfer the Work, where such license applies only to those patent claims licensable by such Contributor that are necessarily infringed by their Contribution(s) alone or by combination of their Contribution(s) with the Work to which such Contribution(s) was submitted. If You institute patent litigation against any entity (including a cross-claim or counterclaim in a lawsuit) alleging that the Work or a Contribution incorporated within the Work constitutes direct or contributory patent infringement, then any patent licenses granted to You under this License for that Work shall terminate as of the date such litigation is filed.

4. Redistribution. You may reproduce and distribute copies of the Work or Derivative Works thereof in any medium, with or without modifications, and in Source or Object form, provided that You meet the following conditions:

You must give any other recipients of the Work or Derivative Works a copy of this License; and

You must cause any modified files to carry prominent notices stating that You changed the files; and

You must retain, in the Source form of any Derivative Works that You distribute, all copyright, patent, trademark, and attribution notices from the Source form of the Work, excluding those notices that do not pertain to any part of the Derivative Works; and

If the Work includes a "NOTICE" text file as part of its distribution, then any Derivative Works that You distribute must include a readable copy of the attribution notices contained within such NOTICE file, excluding those notices that do not pertain to any part of the Derivative Works, in at least one of the following places: within a NOTICE text file distributed as part of the Derivative Works; within the Source form or documentation, if provided along with the Derivative Works; or, within a display generated by the Derivative Works, if and wherever such third-party notices normally appear. The contents of the NOTICE file are for informational purposes only and do not modify the License. You may add Your own attribution notices within Derivative Works that You distribute, alongside or as an addendum to the NOTICE text from the Work, provided that such additional attribution notices cannot be construed as modifying the License. You may add Your own copyright statement to Your modifications and may provide additional or different license terms and conditions for use, reproduction, or distribution of Your modifications, or for any such Derivative Works as a whole, provided Your use, reproduction, and distribution of the Work otherwise complies with the conditions stated in this License.

5. Submission of Contributions. Unless You explicitly state otherwise, any Contribution intentionally submitted for inclusion in the Work by You to the Licensor shall be under the terms and conditions of this License, without any additional terms or conditions. Notwithstanding the above, nothing herein shall supersede or modify the terms of any separate license agreement you may have executed with Licensor regarding such Contributions.

6. Trademarks. This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file.

7. Disclaimer of Warranty. Unless required by applicable law or agreed to in writing, Licensor provides the Work (and each Contributor provides its Contributions) on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied, including, without limitation, any warranties or conditions of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A PARTICULAR PURPOSE. You are solely responsible for determining the appropriateness of using or redistributing the Work and assume any risks associated with Your exercise of permissions under this License.

8. Limitation of Liability. In no event and under no legal theory, whether in tort (including negligence), contract, or otherwise, unless required by applicable law (such as deliberate and grossly negligent acts) or agreed to in writing, shall any Contributor be liable to You for damages, including any direct, indirect, special, incidental, or consequential damages of any character arising as a result of this License or out of the use or inability to use the Work (including but not limited to damages for loss of goodwill, work stoppage, computer failure or malfunction, or any and all other commercial damages or losses), even if such Contributor has been advised of the possibility of such damages.

9. Accepting Warranty or Additional Liability. While redistributing the Work or Derivative Works thereof, You may choose to offer, and charge a fee for, acceptance of support, warranty, indemnity, or other liability obligations and/or rights consistent with this License. However, in accepting such obligations, You may act only on Your own behalf and on Your sole responsibility, not on behalf of any other Contributor, and only if You agree to indemnify, defend, and hold each Contributor harmless for any liability incurred by, or claims asserted against, such Contributor by reason of your accepting any such warranty or additional liability.

END OF TERMS AND CONDITIONS
```

### `rxjs@7.8.2` — Apache-2.0

```text
Apache License
                         Version 2.0, January 2004
                      http://www.apache.org/licenses/

 TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

 1. Definitions.

    "License" shall mean the terms and conditions for use, reproduction,
    and distribution as defined by Sections 1 through 9 of this document.

    "Licensor" shall mean the copyright owner or entity authorized by
    the copyright owner that is granting the License.

    "Legal Entity" shall mean the union of the acting entity and all
    other entities that control, are controlled by, or are under common
    control with that entity. For the purposes of this definition,
    "control" means (i) the power, direct or indirect, to cause the
    direction or management of such entity, whether by contract or
    otherwise, or (ii) ownership of fifty percent (50%) or more of the
    outstanding shares, or (iii) beneficial ownership of such entity.

    "You" (or "Your") shall mean an individual or Legal Entity
    exercising permissions granted by this License.

    "Source" form shall mean the preferred form for making modifications,
    including but not limited to software source code, documentation
    source, and configuration files.

    "Object" form shall mean any form resulting from mechanical
    transformation or translation of a Source form, including but
    not limited to compiled object code, generated documentation,
    and conversions to other media types.

    "Work" shall mean the work of authorship, whether in Source or
    Object form, made available under the License, as indicated by a
    copyright notice that is included in or attached to the work
    (an example is provided in the Appendix below).

    "Derivative Works" shall mean any work, whether in Source or Object
    form, that is based on (or derived from) the Work and for which the
    editorial revisions, annotations, elaborations, or other modifications
    represent, as a whole, an original work of authorship. For the purposes
    of this License, Derivative Works shall not include works that remain
    separable from, or merely link (or bind by name) to the interfaces of,
    the Work and Derivative Works thereof.

    "Contribution" shall mean any work of authorship, including
    the original version of the Work and any modifications or additions
    to that Work or Derivative Works thereof, that is intentionally
    submitted to Licensor for inclusion in the Work by the copyright owner
    or by an individual or Legal Entity authorized to submit on behalf of
    the copyright owner. For the purposes of this definition, "submitted"
    means any form of electronic, verbal, or written communication sent
    to the Licensor or its representatives, including but not limited to
    communication on electronic mailing lists, source code control systems,
    and issue tracking systems that are managed by, or on behalf of, the
    Licensor for the purpose of discussing and improving the Work, but
    excluding communication that is conspicuously marked or otherwise
    designated in writing by the copyright owner as "Not a Contribution."

    "Contributor" shall mean Licensor and any individual or Legal Entity
    on behalf of whom a Contribution has been received by Licensor and
    subsequently incorporated within the Work.

 2. Grant of Copyright License. Subject to the terms and conditions of
    this License, each Contributor hereby grants to You a perpetual,
    worldwide, non-exclusive, no-charge, royalty-free, irrevocable
    copyright license to reproduce, prepare Derivative Works of,
    publicly display, publicly perform, sublicense, and distribute the
    Work and such Derivative Works in Source or Object form.

 3. Grant of Patent License. Subject to the terms and conditions of
    this License, each Contributor hereby grants to You a perpetual,
    worldwide, non-exclusive, no-charge, royalty-free, irrevocable
    (except as stated in this section) patent license to make, have made,
    use, offer to sell, sell, import, and otherwise transfer the Work,
    where such license applies only to those patent claims licensable
    by such Contributor that are necessarily infringed by their
    Contribution(s) alone or by combination of their Contribution(s)
    with the Work to which such Contribution(s) was submitted. If You
    institute patent litigation against any entity (including a
    cross-claim or counterclaim in a lawsuit) alleging that the Work
    or a Contribution incorporated within the Work constitutes direct
    or contributory patent infringement, then any patent licenses
    granted to You under this License for that Work shall terminate
    as of the date such litigation is filed.

 4. Redistribution. You may reproduce and distribute copies of the
    Work or Derivative Works thereof in any medium, with or without
    modifications, and in Source or Object form, provided that You
    meet the following conditions:

    (a) You must give any other recipients of the Work or
        Derivative Works a copy of this License; and

    (b) You must cause any modified files to carry prominent notices
        stating that You changed the files; and

    (c) You must retain, in the Source form of any Derivative Works
        that You distribute, all copyright, patent, trademark, and
        attribution notices from the Source form of the Work,
        excluding those notices that do not pertain to any part of
        the Derivative Works; and

    (d) If the Work includes a "NOTICE" text file as part of its
        distribution, then any Derivative Works that You distribute must
        include a readable copy of the attribution notices contained
        within such NOTICE file, excluding those notices that do not
        pertain to any part of the Derivative Works, in at least one
        of the following places: within a NOTICE text file distributed
        as part of the Derivative Works; within the Source form or
        documentation, if provided along with the Derivative Works; or,
        within a display generated by the Derivative Works, if and
        wherever such third-party notices normally appear. The contents
        of the NOTICE file are for informational purposes only and
        do not modify the License. You may add Your own attribution
        notices within Derivative Works that You distribute, alongside
        or as an addendum to the NOTICE text from the Work, provided
        that such additional attribution notices cannot be construed
        as modifying the License.

    You may add Your own copyright statement to Your modifications and
    may provide additional or different license terms and conditions
    for use, reproduction, or distribution of Your modifications, or
    for any such Derivative Works as a whole, provided Your use,
    reproduction, and distribution of the Work otherwise complies with
    the conditions stated in this License.

 5. Submission of Contributions. Unless You explicitly state otherwise,
    any Contribution intentionally submitted for inclusion in the Work
    by You to the Licensor shall be under the terms and conditions of
    this License, without any additional terms or conditions.
    Notwithstanding the above, nothing herein shall supersede or modify
    the terms of any separate license agreement you may have executed
    with Licensor regarding such Contributions.

 6. Trademarks. This License does not grant permission to use the trade
    names, trademarks, service marks, or product names of the Licensor,
    except as required for reasonable and customary use in describing the
    origin of the Work and reproducing the content of the NOTICE file.

 7. Disclaimer of Warranty. Unless required by applicable law or
    agreed to in writing, Licensor provides the Work (and each
    Contributor provides its Contributions) on an "AS IS" BASIS,
    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
    implied, including, without limitation, any warranties or conditions
    of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
    PARTICULAR PURPOSE. You are solely responsible for determining the
    appropriateness of using or redistributing the Work and assume any
    risks associated with Your exercise of permissions under this License.

 8. Limitation of Liability. In no event and under no legal theory,
    whether in tort (including negligence), contract, or otherwise,
    unless required by applicable law (such as deliberate and grossly
    negligent acts) or agreed to in writing, shall any Contributor be
    liable to You for damages, including any direct, indirect, special,
    incidental, or consequential damages of any character arising as a
    result of this License or out of the use or inability to use the
    Work (including but not limited to damages for loss of goodwill,
    work stoppage, computer failure or malfunction, or any and all
    other commercial damages or losses), even if such Contributor
    has been advised of the possibility of such damages.

 9. Accepting Warranty or Additional Liability. While redistributing
    the Work or Derivative Works thereof, You may choose to offer,
    and charge a fee for, acceptance of support, warranty, indemnity,
    or other liability obligations and/or rights consistent with this
    License. However, in accepting such obligations, You may act only
    on Your own behalf and on Your sole responsibility, not on behalf
    of any other Contributor, and only if You agree to indemnify,
    defend, and hold each Contributor harmless for any liability
    incurred by, or claims asserted against, such Contributor by reason
    of your accepting any such warranty or additional liability.

 END OF TERMS AND CONDITIONS

 APPENDIX: How to apply the Apache License to your work.

    To apply the Apache License to your work, attach the following
    boilerplate notice, with the fields enclosed by brackets "[]"
    replaced with your own identifying information. (Don't include
    the brackets!)  The text should be enclosed in the appropriate
    comment syntax for the file format. We also recommend that a
    file or class name and description of purpose be included on the
    same "printed page" as the copyright notice for easier
    identification within third-party archives.

 Copyright (c) 2015-2018 Google, Inc., Netflix, Inc., Microsoft Corp. and contributors

 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at

     http://www.apache.org/licenses/LICENSE-2.0

 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License.
```

### `jackspeak@3.4.3` — BlueOak-1.0.0

```text
# Blue Oak Model License

Version 1.0.0

## Purpose

This license gives everyone as much permission to work with
this software as possible, while protecting contributors
from liability.

## Acceptance

In order to receive this license, you must agree to its
rules. The rules of this license are both obligations
under that agreement and conditions to your license.
You must not do anything with this software that triggers
a rule that you cannot or will not follow.

## Copyright

Each contributor licenses you to do everything with this
software that would otherwise infringe that contributor's
copyright in it.

## Notices

You must ensure that everyone who gets a copy of
any part of this software from you, with or without
changes, also gets the text of this license or a link to
<https://blueoakcouncil.org/license/1.0.0>.

## Excuse

If anyone notifies you in writing that you have not
complied with [Notices](#notices), you can keep your
license by taking all practical steps to comply within 30
days after the notice. If you do not do so, your license
ends immediately.

## Patent

Each contributor licenses you to do everything with this
software that would otherwise infringe any patent claims
they can license or become able to license.

## Reliability

No contributor can revoke this license.

## No Liability

**_As far as the law allows, this software comes as is,
without any warranty or condition, and no contributor
will be liable to anyone for any damages related to this
software or this license, under any kind of legal claim._**
```

### `minipass@7.1.3`, `path-scurry@1.11.1` — BlueOak-1.0.0

```text
# Blue Oak Model License

Version 1.0.0

## Purpose

This license gives everyone as much permission to work with
this software as possible, while protecting contributors
from liability.

## Acceptance

In order to receive this license, you must agree to its
rules.  The rules of this license are both obligations
under that agreement and conditions to your license.
You must not do anything with this software that triggers
a rule that you cannot or will not follow.

## Copyright

Each contributor licenses you to do everything with this
software that would otherwise infringe that contributor's
copyright in it.

## Notices

You must ensure that everyone who gets a copy of
any part of this software from you, with or without
changes, also gets the text of this license or a link to
<https://blueoakcouncil.org/license/1.0.0>.

## Excuse

If anyone notifies you in writing that you have not
complied with [Notices](#notices), you can keep your
license by taking all practical steps to comply within 30
days after the notice.  If you do not do so, your license
ends immediately.

## Patent

Each contributor licenses you to do everything with this
software that would otherwise infringe any patent claims
they can license or become able to license.

## Reliability

No contributor can revoke this license.

## No Liability

***As far as the law allows, this software comes as is,
without any warranty or condition, and no contributor
will be liable to anyone for any damages related to this
software or this license, under any kind of legal claim.***
```

### `package-json-from-dist@1.0.1` — BlueOak-1.0.0

```text
All packages under `src/` are licensed according to the terms in
their respective `LICENSE` or `LICENSE.md` files.

The remainder of this project is licensed under the Blue Oak
Model License, as follows:

-----

# Blue Oak Model License

Version 1.0.0

## Purpose

This license gives everyone as much permission to work with
this software as possible, while protecting contributors
from liability.

## Acceptance

In order to receive this license, you must agree to its
rules.  The rules of this license are both obligations
under that agreement and conditions to your license.
You must not do anything with this software that triggers
a rule that you cannot or will not follow.

## Copyright

Each contributor licenses you to do everything with this
software that would otherwise infringe that contributor's
copyright in it.

## Notices

You must ensure that everyone who gets a copy of
any part of this software from you, with or without
changes, also gets the text of this license or a link to
<https://blueoakcouncil.org/license/1.0.0>.

## Excuse

If anyone notifies you in writing that you have not
complied with [Notices](#notices), you can keep your
license by taking all practical steps to comply within 30
days after the notice.  If you do not do so, your license
ends immediately.

## Patent

Each contributor licenses you to do everything with this
software that would otherwise infringe any patent claims
they can license or become able to license.

## Reliability

No contributor can revoke this license.

## No Liability

***As far as the law allows, this software comes as is,
without any warranty or condition, and no contributor
will be liable to anyone for any damages related to this
software or this license, under any kind of legal claim.***
```

### `dotenv-expand@12.0.3` — BSD-2-Clause

```text
Copyright (c) 2016, Scott Motte
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### `dotenv@16.6.1`, `dotenv@17.4.1`, `dotenv@17.4.2` — BSD-2-Clause

```text
Copyright (c) 2015, Scott Motte
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### `buffer-equal-constant-time@1.0.1` — BSD-3-Clause

```text
Copyright (c) 2013, GoInstant Inc., a salesforce.com company
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

* Neither the name of salesforce.com, nor GoInstant, nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### `d3-ease@3.0.1` — BSD-3-Clause

```text
Copyright 2010-2021 Mike Bostock
Copyright 2001 Robert Penner
All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of the author nor the names of contributors may be used to
  endorse or promote products derived from this software without specific prior
  written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### `ieee754@1.2.1` — BSD-3-Clause

```text
Copyright 2008 Fair Oaks Labs, Inc.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### `qs@6.16.0` — BSD-3-Clause

```text
BSD 3-Clause License

Copyright (c) 2014, Nathan LaFreniere and other [contributors](https://github.com/ljharb/qs/graphs/contributors)
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### `rw@1.3.3` — BSD-3-Clause

```text
Copyright (c) 2014-2016, Michael Bostock
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* The name Michael Bostock may not be used to endorse or promote products
  derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL MICHAEL BOSTOCK BE LIABLE FOR ANY DIRECT,
INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING,
BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE,
EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### `secure-json-parse@4.1.0` — BSD-3-Clause

```text
Copyright (c) 2019, Sideway Inc, and project contributors
Copyright (c) 2019-present The Fastify team
All rights reserved.

The Fastify team members are listed at https://github.com/fastify/fastify#team.

The complete list of contributors can be found at:
- https://github.com/hapijs/bourne/graphs/contributors
- https://github.com/fastify/secure-json-parse/graphs/contributors

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### `@isaacs/cliui@8.0.2` — ISC

```text
Copyright (c) 2015, Contributors

Permission to use, copy, modify, and/or distribute this software
for any purpose with or without fee is hereby granted, provided
that the above copyright notice and this permission notice
appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES
OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE
LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `@ungap/structured-clone@1.4.0` — ISC

```text
ISC License

Copyright (c) 2021, Andrea Giammarchi, @WebReflection

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE
OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

### `ansi-align@3.0.1` — ISC

```text
Copyright (c) 2016, Contributors

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `d3-axis@3.0.0`, `d3-brush@3.0.0`, `d3-chord@3.0.1`, `d3-dispatch@3.0.1`, `d3-drag@3.0.0`, `d3-force@3.0.0`, `d3-hierarchy@3.1.2`, `d3-interpolate@3.0.1`, `d3-polygon@3.0.1`, `d3-quadtree@3.0.1`, `d3-random@3.0.1`, `d3-scale@4.0.2`, `d3-selection@3.0.0`, `d3-time-format@4.1.0`, `d3-timer@3.0.1`, `d3-transition@3.0.1`, `d3-zoom@3.0.0` — ISC

```text
Copyright 2010-2021 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `d3-color@3.1.0`, `d3-shape@3.2.0`, `d3-time@3.1.0` — ISC

```text
Copyright 2010-2022 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `d3-contour@4.0.2` — ISC

```text
Copyright 2012-2023 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `d3-delaunay@6.0.4` — ISC

```text
Copyright 2018-2021 Observable, Inc.
Copyright 2021 Mapbox

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `d3-dsv@3.0.1` — ISC

```text
Copyright 2013-2021 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `d3-fetch@3.0.1` — ISC

```text
Copyright 2016-2021 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `d3-format@3.1.2` — ISC

```text
Copyright 2010-2026 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `d3-geo@3.1.1` — ISC

```text
Copyright 2010-2024 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.

This license applies to GeographicLib, versions 1.12 and later.

Copyright 2008-2012 Charles Karney

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### `d3-path@3.1.0` — ISC

```text
Copyright 2015-2022 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `d3-scale-chromatic@3.1.0` — ISC

```text
Copyright 2010-2024 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.

Apache-Style Software License for ColorBrewer software and ColorBrewer Color Schemes

Copyright 2002 Cynthia Brewer, Mark Harrower, and The Pennsylvania State University

Licensed under the Apache License, Version 2.0 (the "License"); you may not use
this file except in compliance with the License. You may obtain a copy of the
License at

http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed
under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
CONDITIONS OF ANY KIND, either express or implied. See the License for the
specific language governing permissions and limitations under the License.
```

### `d3@7.9.0`, `d3-array@3.2.4` — ISC

```text
Copyright 2010-2023 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `delaunator@5.1.0` — ISC

```text
ISC License

Copyright (c) 2026, Mapbox

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `foreground-child@3.3.1` — ISC

```text
The ISC License

Copyright (c) 2015-2023 Isaac Z. Schlueter and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `glob@10.5.0` — ISC

```text
The ISC License

Copyright (c) 2009-2023 Isaac Z. Schlueter and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `graceful-fs@4.2.11` — ISC

```text
The ISC License

Copyright (c) 2011-2022 Isaac Z. Schlueter, Ben Noordhuis, and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `hyphen@1.6.6` — ISC

```text
ISC License (ISC)

Copyright (c) 2021, Yevhen Tiurin <yevhentiurin@gmail.com>

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `inherits@2.0.4` — ISC

```text
The ISC License

Copyright (c) Isaac Z. Schlueter

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

### `internmap@2.0.3` — ISC

```text
Copyright 2021 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `isexe@2.0.0`, `once@1.4.0`, `semver@7.8.0`, `which@2.0.2`, `wrappy@1.0.2` — ISC

```text
The ISC License

Copyright (c) Isaac Z. Schlueter and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `iterare@1.2.1` — ISC

```text
ISC License

Copyright (c) 2016, Felix Frederick Becker

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `lru-cache@10.4.3` — ISC

```text
The ISC License

Copyright (c) 2010-2023 Isaac Z. Schlueter and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `lucide-react@0.577.0` — ISC

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2026 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2026.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The MIT License (MIT) (for portions derived from Feather)

Copyright (c) 2013-2026 Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### `minimatch@5.1.9`, `minimatch@9.0.9` — ISC

```text
The ISC License

Copyright (c) 2011-2023 Isaac Z. Schlueter and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `pg-int8@1.0.1` — ISC

```text
Copyright © 2017, Charmander <~@charmander.me>

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED “AS IS” AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

### `rate-limiter-flexible@11.2.0` — ISC

```text
## ISC License (ISC)

Copyright 2019 Roman Voloboev

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `setprototypeof@1.2.0` — ISC

```text
Copyright (c) 2015, Wes Todd

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY
SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION
OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN
CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `signal-exit@4.1.0` — ISC

```text
The ISC License

Copyright (c) 2015-2023 Benjamin Coe, Isaac Z. Schlueter, and Contributors

Permission to use, copy, modify, and/or distribute this software
for any purpose with or without fee is hereby granted, provided
that the above copyright notice and this permission notice
appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES
OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE
LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `split2@4.2.0` — ISC

```text
Copyright (c) 2014-2018, Matteo Collina <hello@matteocollina.com>

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### `svg-arc-to-cubic-bezier@3.2.0` — ISC

```text
Internet Systems Consortium license
===================================

Copyright (c) `2017`, `Colin Meinke`

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### `nodemailer@10.1.1` — MIT-0

```text
Copyright (c) 2011-2023 Andris Reinman

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### `robust-predicates@3.0.3` — Unlicense

```text
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or
distribute this software, either in source code form or as a compiled
binary, for any purpose, commercial or non-commercial, and by any
means.

In jurisdictions that recognize copyright laws, the author or authors
of this software dedicate any and all copyright interest in the
software to the public domain. We make this dedication for the benefit
of the public at large and to the detriment of our heirs and
successors. We intend this dedication to be an overt act of
relinquishment in perpetuity of all present and future rights to this
software under copyright law.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.

For more information, please refer to <http://unlicense.org>
```

### Packages that ship no separate licence file

These packages declare their licence in `package.json` (or a README) without a separate licence
file. The standard text of the declared licence applies; it is reproduced above under the package named.

- `drizzle-orm@0.45.2` — Apache-2.0 (Apache-2.0: see `@swc/helpers@0.5.23`)
- `hsl-to-rgb-for-reals@1.1.1` — ISC (ISC: see `@isaacs/cliui@8.0.2`)
- `victory-vendor@37.3.6` — MIT AND ISC (ISC: see `@isaacs/cliui@8.0.2`)
