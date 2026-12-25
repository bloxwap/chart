# @bloxwap/chart documentation

Fumadocs + Next.js, statically exported for GitHub Pages. The playground embeds
the repository's actual demo and compiled chart package. The docs dependencies
are isolated from the published library.

From the repository root (Node.js 24+ and Bun):

```sh
bun install --frozen-lockfile
bun run docs:dev
```

Local development: http://localhost:3902

```sh
bun run docs:check
NEXT_PUBLIC_BASE_PATH=/chart bun run docs:build
bun run docs:test
bun run docs:preview
```

Static preview: http://localhost:3902/chart/ for a `/chart` build, or
http://localhost:3902/ for a build without a base path. The preview reads the
path from the built artifact. It does not run Next.js or a search backend.

Edit MDX in `content/docs/` and sidebar order in each `meta.json`. The build
checks local HTML links and assets, and emits a browser-searchable index at
`search.json`. Fonts come from the installed `@bloxwap/font` package (and `@bloxwap/hig/og-fonts` for social cards), so builds do not fetch Google Fonts.

The presentation follows the Bloxwap HIG and consumes it as packages, not copies:

- `@bloxwap/hig` is pinned to published npm version `0.2.0`. The former `@bloxwap/hig-tokens`,
  `@bloxwap/hig-contracts`, `@bloxwap/hig-react` and `@bloxwap/hig-og-fonts` packages 404; their
  surfaces are subpath exports of this one package. `bun.lock` and [release record](../../docs/hig-adoption/registry-release.json) retain the registry integrity hash.
  `app/global.css` imports `@bloxwap/hig/tokens/css`, `@bloxwap/hig/react/css/base`, and `@bloxwap/hig/react/css` and maps HIG roles
  onto Fumadocs; it does not declare palette values. Next lists `@bloxwap/hig` in `transpilePackages`.
- Radius, type, motion and density roles (`--hig-radius-*`, `--hig-type-*`, `--hig-motion-*`,
  `--hig-density-*`) and the font roles come from `@bloxwap/hig/tokens/css`; the docs declare none.
  `bun run lint` (`scripts/hig-tokens.mjs --check`) fails on registry version or integrity changes, local role declarations
  or retired role names, copied palettes, `.btn`-style primitive copies or font binaries in the docs source.
- Buttons, install tabs/copy, code-window copy, callouts, search error/empty states and the playground
  loading status use HIG components (`Button`, `IconButton`, `Tabs`, `Callout`, `Alert`,
  `EmptyState`, `Spinner`) and the `CodeWindow` recipe entry. The embedded demo keeps the SDK's own controls, themed from HIG roles.
- `public/logos/bloxwap-icon-green.svg`, `public/logos/bloxwap-wordmark-white-greenx.svg`, and `public/icon.svg` are the supplied
  monorepo documentation artwork. Preserve the marks instead of typesetting them.


## Social cards

The homepage and every documentation page have a 1200×630 PNG for Open Graph
and Twitter/X large-image previews. Cards layer a full-bleed `assets/og/glass.jpg`
artwork backdrop (with the baked Bloxwap wordmark) beneath Bloxwap Sans Bold and
Black typography overlaid on the left: a `#00ff40` category eyebrow on docs pages
(or `#00ff40` second-line title accent on the home card), the page title, and the
page description in `#c5c6c8`. Fonts are local assets.

`lib/og-card.tsx` renders the cards with Next's `ImageResponse`. The static route
in `app/og/[...slug]/route.tsx` generates `/og/home.png` and
`/og/docs/<page>.png` at build time, including `/og/docs/index.png` for the docs
introduction. Titles and descriptions come from each page's MDX frontmatter.
New pages receive a card automatically. No image server is needed after export.

`lib/social.ts` sets page-specific Open Graph and Twitter metadata and canonical
URLs using `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_BASE_PATH`. The postbuild
checker (`scripts/check-export.mjs`) losslessly re-encodes opaque RGBA OG PNGs as
RGB24 and validates all page image URLs, preview metadata, and PNG dimensions.
For a `/chart` build, preview the homepage image at
`http://localhost:3902/chart/og/home.png` after `bun run docs:preview`.

The `predev` and `prebuild` scripts compile the library and run
`scripts/prepare-demo.mjs`. It bundles and minifies the playground's library
imports into `public/chart-demo/dist/playground.js` and copies
`apps/playground/index.html`, `@bloxwap/hig/tokens/css`, and the upright Latin
Bloxwap Sans/Mono faces from `@bloxwap/font` into the ignored `public/chart-demo/`
directory. Both the homepage and the playground guide embed this same demo; edit
the original instead of making a separate docs implementation. Restart `docs:dev`
after changing the demo or library to refresh the prepared assets. The export
checker validates the iframe URL and required demo assets. Changes to
`apps/playground/` also trigger the Pages workflow.

`.github/workflows/docs.yml` validates pull requests and deploys main to
https://bloxwap.github.io/chart/. Configure **Settings → Pages → Source → GitHub Actions**
once in the GitHub repository. No deployment credentials are stored in the repo;
the deployment job uses GitHub's Pages permissions and OIDC.

The exact `@bloxwap/font@0.1.2` dependency supplies self-hosted Sans/Mono Next.js
loaders. The embedded playground copies a stylesheet trimmed to the Latin Sans
and Mono faces, replaces the playground's Geist faces with them, points the SDK
chrome's `--cts-font`/`--cts-mono` at Bloxwap Sans/Mono, and sets the canvas
`theme.fontFamily` to Bloxwap Sans and `monoFamily`/`scaleFontFamily` (status
line, drawing labels and scales) to Bloxwap Mono. The standalone playground and
SDK presets retain their existing font defaults.
Social cards use the static Bloxwap Sans faces shipped in `@bloxwap/hig/og-fonts/fonts` (OFL);
Satori cannot read the variable WOFF2 in `@bloxwap/font`. `lib/og-card.tsx` loads them with
`readOgFont()` from `@bloxwap/hig/og-fonts/node`.

HIG presentation, registry integrity, validation, exceptions and upgrade/rollback
instructions are recorded in [the adoption report](../../docs/hig-adoption/README.md).
