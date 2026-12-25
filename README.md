<h1 align="center">Bloxwap Chart SDK</h1>

<p align="center"><strong>Zero-dependency, WASM + SIMD-accelerated financial charts in TypeScript. <a href="https://bloxwap.github.io/chart/">Try the docs and demo</a>.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bloxwap/chart"><img alt="npm version" src="https://img.shields.io/npm/v/@bloxwap/chart?style=flat-square&amp;color=blue"></a>
  <a href="https://www.npmjs.com/package/@bloxwap/chart"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@bloxwap/chart?style=flat-square&amp;color=blue"></a>
  <a href="https://codecov.io/gh/bloxwap/chart"><img alt="Codecov coverage" src="https://img.shields.io/codecov/c/github/bloxwap/chart?branch=main&amp;style=flat-square"></a>
  <a href="https://bundlejs.com/?q=@bloxwap/chart"><img alt="Bundle size" src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fdeno.bundlejs.com%2F%3Fq%3D%40bloxwap%2Fchart&amp;query=%24.size.compressedSize&amp;label=minzipped+size&amp;style=flat-square&amp;color=blue"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@bloxwap/chart?style=flat-square&amp;color=blue"></a>
</p>

## Features

- **Zero runtime dependencies.** Pure ESM, `sideEffects: false`, and tree-shakable (including lean `createCoreChart` and `createCoreDatafeedChart` factories).
- **WASM + SIMD kernels.** Hot math paths with automatic scalar-JS fallback.
- **WebGL2 rendering.** Optional `renderer: 'webgl2'` draws dense candles, liquidity heatmaps, and footprint labels via instanced quads and a GPU glyph atlas, falling back automatically to Canvas2D.
- **Cross-environment.** Injected DOM means the library never touches global `document`/`window`; it runs in browsers, workers, SSR, and tests.
- **One consolidated config.** A single `ChartConfig` describes data, panes, series, indicators, drawings, axes, crosshair, grid, theme, inline order book, liquidity heatmap, and watermark.
- **Order-flow views & extension points.** Inline order book, visible-range and session volume/TPO profiles, liquidity heatmap, footprint candles, trade prints, and delta/CVD indicators — built on `registerSeries`, `addPane`/`removePane`, and `attachPrimitive`.
- **20 indicators.** Moving averages, Bollinger Bands, VWAP, Ichimoku, Supertrend, MACD, RSI, Stochastic, ADX, volume, and more, with incremental tail updates, per-plot styling, an indicator dialog, and a registry for custom ones.
- **Paging datafeed.** `@bloxwap/chart/datafeed` pages history in as the user scrolls, folds live ticks into bars, maintains an L2 depth book, and aggregates trades for footprints, replacing a TradingView UDF datafeed.
- **TradingView parity.** Header bar, context menus, touch gestures, price lines and markers, Heikin Ashi and hollow candles, and brand presets. See the [migration guide](https://bloxwap.github.io/chart/docs/guides/tradingview-migration/).
- **89 drawing tools.** TradingView-style groups: lines, channels, pitchforks, Fibonacci, Gann, harmonic patterns, Elliott waves, shapes, and annotations.
- **Display-P3 colors.** Wide-gamut colors flow straight to the canvas, with automatic label contrast.
- **Tested.** 100% line, branch, and function coverage enforcement.

## Installation

```sh
npm install @bloxwap/chart
```

React 18 or newer is an optional peer dependency required only when importing `@bloxwap/chart/react`.

## Release status

`0.5.2` is an early developer preview; expect breaking changes before `1.0`.

## Usage

```ts
import { createChart, defineConfig } from '@bloxwap/chart';

const config = defineConfig({
  data: candles, // [{ time, open, high, low, close, volume? }] (UNIX seconds)
  series: { type: 'candlestick', upColor: 'color(display-p3 0 1 0.5)', downColor: '#ef5350' },
  watermark: { visible: true, text: 'ACME', opacity: 0.08 },
});

const chart = createChart({ container: document.querySelector('canvas')!, config });
await chart.ready; // WASM kernels live (or JS fallback chosen)

// Indicators, drawings, and interaction
chart.addIndicator({ name: 'sma', params: { period: 20 } });
chart.addIndicator({ name: 'macd' }); // own sub-pane
chart.addDrawing({ name: 'fib', points: [{ index: 10, price: 95 }, { index: 90, price: 110 }] });
```

Headless (SSR/tests/workers):

```ts
import { createChart, MockDocument } from '@bloxwap/chart';
const chart = createChart({ document: new MockDocument(), config: { data: candles } });
```

For custom indicators and drawings, icons, the settings card, and performance tuning, see the [library API and features](packages/chart/README.md) and the [performance measurements](packages/chart/PERFORMANCE.md).

## Documentation

- [Documentation](https://bloxwap.github.io/chart/docs/) — guides, API reference, and configuration details
- [Interactive playground](https://bloxwap.github.io/chart/) — live chart demo with full controls
- [TradingView migration guide](https://bloxwap.github.io/chart/docs/guides/tradingview-migration/) — mapping from TradingView Charting Library APIs
- [Package README](packages/chart/README.md) — entry points, UI components, icons, settings, drawing tools, and performance APIs
- [Performance measurements](packages/chart/PERFORMANCE.md) — benchmark results and browser profiling instructions

## Development

The repository is a Bun workspace with one install and one root `bun.lock`; `bun run lint` validates the icon set and HIG `bun.lock` integrity, and `bun run check:invariants` enforces zero runtime dependencies, tree-shaking budgets, and exact `tsrs` compiler pins. Each workspace declares its own dependencies, and the chart package has no runtime dependencies. Requires Node.js 24 or newer and Bun.

```sh
bun install --frozen-lockfile
bun run build          # validate/generate icons, compile WASM, and compile TypeScript
bun run test           # build and run the library tests
bun run coverage       # tests with 100% line, branch, and function coverage enforcement
bun run lint           # lint icons and check HIG registry/lockfile integrity
bun run typecheck      # typecheck library and test sources
bun run check:invariants # verify zero runtime deps, tree-shaking budgets, and tsrs pins
bun run check          # build once, then run lint, typecheck, tests, and invariants in parallel
bun run bench          # calculation and rendering benchmarks
bun run demo           # interactive playground at http://localhost:8641/demo/
bun run docs:dev       # docs dev server at http://localhost:3902
bun run docs:check     # check documentation types
bun run docs:build     # export the docs and validate local links and assets
bun run docs:test      # run Playwright browser checks against the exported docs
bun run docs:preview   # serve the exported site locally
bun run build && bun run pack:chart # build and package the library into packages/chart/*.tgz
```

### Repository layout

| Workspace | Purpose |
| --- | --- |
| [`packages/chart`](packages/chart) | Published library, tests, icons, fonts, benchmarks, and build scripts |
| [`apps/docs`](apps/docs) | Fumadocs documentation and GitHub Pages site |
| [`apps/playground`](apps/playground) | Full interactive chart demo, also embedded in the docs |

### GitHub Pages

The [documentation workflow](.github/workflows/docs.yml) validates pull requests and deploys pushes to `main`. To check the project path locally:

```sh
NEXT_PUBLIC_BASE_PATH=/chart bun run docs:build
bun run docs:preview
```

The static preview opens at `http://localhost:3902/chart/`. Stop the docs dev server first, or run `PORT=3912 bun run docs:preview` to preview alongside it at `http://localhost:3912/chart/`. See the [docs development guide](apps/docs/README.md) for editing and deployment details.

## License

[MIT](LICENSE)
