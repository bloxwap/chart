# CI runners

Pull-request tests, coverage, and security scans run on self-hosted Apple Silicon Mac minis (runner group JWS), while npm release preparation/publishing and documentation builds/deploys run on ephemeral GitHub-hosted `ubuntu-24.04` runners.

Mac mini jobs use:

```yaml
runs-on: [self-hosted, macOS, ARM64]
```

These jobs stay queued until a runner with all three labels is online. Mac mini jobs do not call `apt`, `sudo`, or `playwright install --with-deps` (that flag installs Linux packages). Workflow scripts avoid GNU-only utilities (`jq`, GNU `sed`, GNU `grep`) and rely on `bash` (GitHub Actions' default shell on macOS and Ubuntu); Mac jobs point `TMPDIR` at `$RUNNER_TEMP` in a setup step (GitHub Actions does not allow the `runner` context in job-level `env`).

`actions/setup-node` sets `package-manager-cache: false` and does not set `cache:`. The minis already keep local caches on disk across PR jobs, while sensitive jobs (`coverage.yml`, `publish_npm.yml`) isolate installs with `--ignore-scripts --no-cache --cache-dir="$RUNNER_TEMP/bun-cache"` and clean checkouts.

## npm release pipeline and setup

Both `prepare` and `publish` in `.github/workflows/publish_npm.yml` run on ephemeral GitHub-hosted `ubuntu-24.04`: release preparation is isolated from persistent self-hosted PR runners, and [npm trusted publishing requires GitHub-hosted runners](https://docs.npmjs.com/trusted-publishers/). Its prerequisite security scan (`security`) runs in parallel on the minis, and `publish` gates on both (`needs: [prepare, security]`). Both `prepare` and `publish` are restricted to `release` events or `refs/heads/main`.

The `prepare` job checks out cleanly (`clean: true`), validates the version/tag, installs with `bun install --frozen-lockfile --ignore-scripts --no-cache --cache-dir="$RUNNER_TEMP/bun-cache" --filter @bloxwap/chart` (skipping `apps/docs` and lifecycle scripts), builds fresh icons/WASM/TypeScript, runs the full Node/Happy DOM suite (`bun run test:only`) and `bun run check:invariants` in parallel, packs the tarball without lifecycle scripts, records its SHA-256 digest, and uploads it as an artifact. The `publish` job sets up Node 24 (which includes an OIDC-capable npm), downloads that tarball, verifies its SHA-256 digest against `prepare`, and publishes it with `--ignore-scripts --access public --provenance`. It needs no checkout or dependency install, retains only `id-token: write` permission, and uses the `npm-release` environment.

Before releasing, configure GitHub **Settings → Environments → npm-release** with required reviewers and a deployment branch/tag policy restricted to `v*` tags (and `main` if `workflow_dispatch` is retained). Merely naming the environment in YAML does not configure an approval gate.

Keep the npm Trusted Publisher for `@bloxwap/chart` bound to organization `bloxwap`, repository `chart`, workflow filename `publish_npm.yml` (not its path), and environment `npm-release`, allowing direct publishing. Keep that workflow filename unchanged. `@bloxwap/chart@0.5.0` already published through that trusted publisher with SLSA provenance, and the transitional `NODE_AUTH_TOKEN` / `NPM_TOKEN` fallback has been removed. OIDC does not authorize commands such as `npm whoami`, `npm access`, or `npm deprecate`; do not add token-only auth preflights to this publish path.

## Jobs

| Workflow | Job | Runner | What it runs |
| --- | --- | --- | --- |
| [`.github/workflows/tests.yml`](../.github/workflows/tests.yml) | `test` | Mac mini | Step-level PR path filter (non-fork only), scoped `--ignore-scripts --filter @bloxwap/chart` install, single build, 100% coverage gate, package invariants, icon lint, and package `exports` imports |
| [`.github/workflows/coverage.yml`](../.github/workflows/coverage.yml) | `coverage` | Mac mini | `main`-only clean checkout (`git clean -ffdx`), isolated `--ignore-scripts --filter @bloxwap/chart` install, LCOV generation, and Codecov upload (`plugins: noop`) |
| [`.github/workflows/docs.yml`](../.github/workflows/docs.yml) | `security` | Mac mini | Release security scan on `main` / `workflow_dispatch` (parallel with `build`) |
| [`.github/workflows/docs.yml`](../.github/workflows/docs.yml) | `build` | GitHub-hosted Ubuntu 24.04 | Docs static export, HIG token lint, Chrome for Testing Playwright checks (no remote Bun cache); Pages artifact on `main` only |
| [`.github/workflows/docs.yml`](../.github/workflows/docs.yml) | `deploy` | GitHub-hosted Ubuntu 24.04 | `configure-pages` + `deploy-pages` on `main` (`needs: [build, security]`) |
| [`.github/workflows/publish_npm.yml`](../.github/workflows/publish_npm.yml) | `security` | Mac mini | Release security scan (parallel with `prepare`) |
| [`.github/workflows/publish_npm.yml`](../.github/workflows/publish_npm.yml) | `prepare` | GitHub-hosted Ubuntu 24.04 | Clean checkout, version/tag check, isolated `--ignore-scripts --filter @bloxwap/chart` install, fresh build, parallel `test:only` + `check:invariants`, SHA-256 digest, and upload npm tarball |
| [`.github/workflows/publish_npm.yml`](../.github/workflows/publish_npm.yml) | `publish` | GitHub-hosted Ubuntu 24.04 | Approved `npm-release` (`needs: [prepare, security]`); download tested tarball, verify SHA-256, and publish with provenance (OIDC trusted publishing) |
| [`.github/workflows/security-pr.yml`](../.github/workflows/security-pr.yml) | `gate` | Mac mini | Shared PR/main security gate (fork-guarded) |
| [`.github/workflows/security-nightly.yml`](../.github/workflows/security-nightly.yml) | `scan` | Mac mini | Nightly & workflow-PR security scan enforcing `actionlint` + `zizmor` (medium+) |
| [`.github/workflows/security-weekly.yml`](../.github/workflows/security-weekly.yml) | `semgrep` | Mac mini | Weekly report-only Semgrep SAST scan |

## Prerequisites on each Mac mini

Install these on the machine (or confirm they are already present). Do not rely on the workflows to `brew install` or elevate privileges.

| Tool | Why |
| --- | --- |
| GitHub Actions runner | Registered with the default labels `self-hosted`, `macOS`, and `ARM64` |
| Xcode Command Line Tools | Provides `git` and the compiler toolchain `actions/checkout` and native npm packages expect |
| `bash` and `/bin/sh` | Workflow `run:` steps (macOS ships both) |
| Outbound HTTPS | `github.com`, `npmjs.com` / the npm registry, and Codecov APIs |

Node.js 24 is **not** a machine prerequisite. `actions/setup-node` downloads the `darwin-arm64` distribution into the runner tool cache.

### Not required on the minis

- Docker or container actions
- `jq` (publish reads `package.json` with Node)
- GNU `sed` / GNU `grep`
- PulseAudio, `xvfb`, or other Linux desktop packages
- Preinstalled npm dependencies (build and test jobs install with Bun; do not enable `actions/setup-node` `cache:`)
- System Google Chrome or passwordless `sudo` (`docs.yml` installs Chrome for Testing on `ubuntu-24.04`)

## Operator notes

- Give the runner enough free disk for `bun install --frozen-lockfile` and test artifacts.
- The build/release jobs in `Publish to npm` (`prepare`, `publish`) and `Documentation` (`build`, `deploy`) run on ephemeral `ubuntu-24.04` runners, while their prerequisite `security` jobs run on the Mac minis. GitHub Pages deploy uses `pages: write` and `id-token: write`.
- Self-hosted workflows (`tests.yml`, `security-pr.yml`, `security-nightly.yml`, `security-weekly.yml`) explicitly guard against fork PRs (`github.event.pull_request.head.repo.full_name == github.repository`) so untrusted fork code never runs on the Mac minis. `coverage.yml` is restricted to `refs/heads/main`.

## Package invariant gates

After building once, the test job runs `node scripts/check-invariants.mjs` in parallel with icon linting and package `exports` imports. Locally, run `bun run build` followed by `bun run check:invariants` (Node 24 and Bun required). Individual checks are available:

- `bun run check:dependencies`: rejects runtime dependencies and non-relative
  imports/re-exports in built JavaScript, except `react` and `react/jsx-runtime`
  under `dist/react/`. React remains an optional peer and a development dependency
  for adapter tests. Computed or escaped module specifiers require review and fail
  the static gate.
- `bun run check:tree-shaking`: bundles package-name fixtures with `bun build
  --minify`, checks `sideEffects:false`, excludes the embedded WASM payload from
  `parseColor`, `smaValues`, and `detectSimd`, and requires it in
  `createCoreChart` and `createChart`. Byte budgets are
  2,400 / 800 / 500 / 165,000 / 240,000 respectively (measured baseline:
  1,881 / 564 / 275 / 129,774 / 192,784 with Bun 1.4.4; CI uses 1.4.2). Review
  intentional growth before adjusting budgets.
  This is a bundle regression gate, not proof that every module has no side effects.
- `bun run check:tsrs`: requires identical exact workspace compiler pins and
  matching `tsrs` / `@tsrs/*` locked versions. Renovate groups those updates.

To exercise a check against a fixture, use
`node scripts/check-invariants.mjs <dependencies|tree-shaking|tsrs|all> <repo-root>`.
Temporary bundle and test directories are created inside that root and removed
on completion. No additional dependencies are needed.
