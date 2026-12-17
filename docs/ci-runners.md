# CI runners

Except for the npm publish job in `.github/workflows/publish_npm.yml`, every GitHub Actions job in this repository runs on self-hosted Apple Silicon Mac minis (runner group JWS):

```yaml
runs-on: [self-hosted, macOS, ARM64]
```

These jobs stay queued until a runner with all three labels is online. Mac mini jobs do not call `apt`, `sudo`, or `playwright install --with-deps` (that flag installs Linux packages). Shell used by CI is POSIX / BSD-portable, and Mac jobs point `TMPDIR` at `$RUNNER_TEMP` in a setup step (GitHub Actions does not allow the `runner` context in job-level `env`). Playwright leaves `PLAYWRIGHT_BROWSERS_PATH` unset so macOS reuses persistent `~/Library/Caches/ms-playwright` across runs.

`actions/setup-node` sets `package-manager-cache: false` and does not set `cache:`. The minis already keep `~/.npm` on disk across jobs, so GitHub's remote dependency cache is extra upload/download (a ~1.4 GB archive at 0.4–1 MB/s) with no install-time benefit.

## npm release exception and setup

Only `publish` in `.github/workflows/publish_npm.yml` runs on GitHub-hosted `ubuntu-24.04`: [npm trusted publishing requires GitHub-hosted runners](https://docs.npmjs.com/trusted-publishers/). Its prerequisite security scan (`security`) and release preparation (`prepare`) run in parallel on the minis, and `publish` gates on both (`needs: [security, prepare]`). The `prepare` job validates the version/tag, installs with `bun install --frozen-lockfile --ignore-scripts` (skipping `apps/docs` `fumadocs-mdx` postinstall), builds and runs the full Node/Happy DOM suite once via `bun run test`, records the tarball SHA-256 digest, and uploads the tested npm tarball. Packing skips lifecycle scripts to avoid a second build. The hosted job only sets up Node 24 (which includes an OIDC-capable npm), downloads that tarball, verifies its SHA-256 digest against `prepare`, and publishes it with lifecycle scripts disabled and provenance enabled. It needs no checkout, dependency install, browser, or Python. It retains only `contents: read` and `id-token: write` permissions and the `npm-release` environment. Dependency caching is disabled for releases (`no-cache: true` on `setup-bun`, `package-manager-cache: false` on `setup-node`); local publish hooks remain unchanged.

Before releasing, configure GitHub **Settings → Environments → npm-release** with required reviewers. Merely naming the environment in YAML does not configure an approval gate. Keep the existing org/repository `NPM_TOKEN` available during the transition; it is exposed as `NODE_AUTH_TOKEN` only on the publish step. npm tries OIDC first and falls back to this token while no trusted publisher is configured, so releases do not require npmjs.com setup first. `npm publish --provenance` attaches provenance even during token fallback.

In the npmjs.com settings for `@bloxwap/chart`, add a GitHub Actions Trusted Publisher with organization `bloxwap`, repository `chart`, workflow filename `publish_npm.yml` (not its path), and environment `npm-release`, allowing direct publishing. Keep that workflow filename unchanged. Verify a release uses trusted publishing, then remove the fallback `NODE_AUTH_TOKEN` entry and delete this repository's `NPM_TOKEN` secret/access (do not revoke a shared org token still used by other repositories). OIDC does not authorize commands such as `npm whoami`, `npm access`, or `npm deprecate`; do not add token-only auth preflights to this publish path.

## Jobs

| Workflow | Job | Runner | What it runs |
| --- | --- | --- | --- |
| [`.github/workflows/tests.yml`](../.github/workflows/tests.yml) | `test` | Mac mini | Inlined PR path filter, single build, parallel coverage gate (or LCOV + non-blocking Codecov upload on `push: [main]`), package invariants, lint, and package `exports` imports |
| [`.github/workflows/docs.yml`](../.github/workflows/docs.yml) | `security` | Mac mini | Release security scan on `main` / `workflow_dispatch` (parallel with `build`) |
| [`.github/workflows/docs.yml`](../.github/workflows/docs.yml) | `build` | Mac mini | Parallel docs export (includes typecheck and icon lint), HIG token check, cached Playwright Chrome check, then Playwright Chrome checks; Pages artifact on `main` only (PRs still build and validate) |
| [`.github/workflows/docs.yml`](../.github/workflows/docs.yml) | `deploy` | Mac mini | `configure-pages` + `deploy-pages` on `main` (`needs: [build, security]`) |
| [`.github/workflows/publish_npm.yml`](../.github/workflows/publish_npm.yml) | `security` | Mac mini | Release security scan (parallel with `prepare`) |
| [`.github/workflows/publish_npm.yml`](../.github/workflows/publish_npm.yml) | `prepare` | Mac mini | Version/tag check, `--ignore-scripts` install, `bun run test`, SHA-256 digest, and upload npm tarball (parallel with `security`) |
| [`.github/workflows/publish_npm.yml`](../.github/workflows/publish_npm.yml) | `publish` | GitHub-hosted Ubuntu 24.04 | Approved `npm-release` (`needs: [security, prepare]`); download tested tarball, verify SHA-256, and publish with provenance (OIDC; transitional token fallback) |

## Prerequisites on each Mac mini

Install these on the machine (or confirm they are already present). Do not rely on the workflows to `brew install` or elevate privileges.

| Tool | Why |
| --- | --- |
| GitHub Actions runner | Registered with the default labels `self-hosted`, `macOS`, and `ARM64` |
| Xcode Command Line Tools | Provides `git` and the compiler toolchain `actions/checkout` and native npm packages expect |
| `bash` and `/bin/sh` | Workflow `run:` steps (macOS ships both) |
| GNU tar as `gtar` | `actions/upload-pages-artifact` on `main` archives with `gtar` on macOS (`brew install gnu-tar`) |
| Outbound HTTPS | `github.com`, `npmjs.com` / the npm registry, `cdn.playwright.dev` (Chrome for Testing), Codecov, and GitHub Pages APIs |

Node.js 24 is **not** a machine prerequisite. `actions/setup-node` downloads the `darwin-arm64` distribution into the runner tool cache.

### Playwright (docs job)

`bun run docs:test` launches Playwright's hermetic Chrome for Testing (`channel: 'chromium'`, which is Google Chrome for Testing on macOS — not `chrome-headless-shell`). The docs workflow leaves `PLAYWRIGHT_BROWSERS_PATH` unset so macOS reuses persistent `~/Library/Caches/ms-playwright`, checking whether `chromium.executablePath({ channel: 'chromium' })` is already on disk before running:

```sh
bunx playwright-core install chrome-for-testing --no-shell
```

There is no `--with-deps` and no `apt`/`sudo`. Do not use `bunx playwright-core install chrome`: that installs system Google Chrome via a sudo script (`reinstall_chrome_stable_mac.sh`) and fails on a passwordless Mac mini.

### Not required

- Docker or container actions
- `jq` (publish reads `package.json` with Node)
- GNU `sed` / GNU `grep`
- PulseAudio, `xvfb`, or other Linux desktop packages
- Preinstalled npm dependencies (build and test jobs install with Bun; keep download caches on the minis — do not enable `actions/setup-node` `cache:`)
- System Google Chrome or passwordless `sudo` (the docs job downloads Chrome for Testing)

## Operator notes

- Give the runner enough free disk for `bun install --frozen-lockfile` (and a persistent `~/.npm`), the Next.js static export, and a Chrome for Testing download.
- Headless Chrome on macOS does not need the Accessibility TCC prompt that headed browsers do.
- npm publish (`Publish to npm`) uses the Ubuntu exception and approval setup above. GitHub Pages deploy still uses `pages: write` and `id-token: write`.
- Fork pull requests on a public repository should stay on GitHub-hosted runners or a dedicated untrusted pool if org policy forbids self-hosted runners on forks. This repo's workflows themselves do not special-case forks.

## Package invariant gates

After building once, the test job runs `node scripts/check-invariants.mjs` in parallel with coverage, lint, and package `exports` imports. Locally, run `bun run build` followed by `bun run check:invariants` (Node 24 and Bun required). Individual checks are available:

- `bun run check:dependencies`: rejects runtime dependencies and non-relative
  imports/re-exports in built JavaScript, except `react` and `react/jsx-runtime`
  under `dist/react/`. React remains an optional peer and a development dependency
  for adapter tests. Computed or escaped module specifiers require review and fail
  the static gate.
- `bun run check:tree-shaking`: bundles package-name fixtures with `bun build
  --minify`, checks `sideEffects:false`, excludes the embedded WASM payload from
  `parseColor` and `smaValues`, and requires it in `createChart`. Byte budgets are
  2,400 / 800 / 240,000 respectively (measured baseline: 1,762 / 556 / 176,960 with
  Bun 1.4.4; CI uses 1.4.2). Review intentional growth before adjusting budgets.
  This is a bundle regression gate, not proof that every module has no side effects.
- `bun run check:tsrs`: requires identical exact workspace compiler pins and
  matching `tsrs` / `@tsrs/*` locked versions. Renovate groups those updates.

To exercise a check against a fixture, use
`node scripts/check-invariants.mjs <dependencies|tree-shaking|tsrs|all> <repo-root>`.
Temporary bundle and test directories are created inside that root and removed
on completion. No additional dependencies are needed.
