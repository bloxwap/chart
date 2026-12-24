# Chart playground

The complete interactive demo for `@bloxwap/chart`. The documentation landing
page and the playground guide both embed this same HTML.

From the repository root:

```sh
bun install --frozen-lockfile
bun run demo
```

This needs Node.js 24+ and Bun. The command builds the library, then starts the
server at http://localhost:8641/demo/. Set `PORT` to use a different port.

Edit `index.html` for the demo and `packages/chart/src` for library behavior.
After changing the library, run `bun run build` and refresh the browser. The
server maps `/dist/`, `/assets/` and `/bench/` to the library workspace, so the
same relative imports work in the standalone app and in the exported docs.

## What it shows

The page is a thin host, built only from the public API, set up the way
bloxwap.pro uses the chart:

- **Data:** `createDatafeedChart` from `@bloxwap/chart/datafeed` loads BTC
  perpetual candles from Hyperliquid (`candleSnapshot`). It starts with the latest
  500 bars and loads older 1,000-bar pages as you scroll toward the left edge.
  Hyperliquid keeps about 5,000 bars per interval.
- **Live prices:** the page subscribes to Hyperliquid's `allMids` websocket and
  passes each BTC mid price to `datafeed.pushTick`. The datafeed folds each tick
  into the current bar, opens a new bar when a bucket closes, and backfills any
  missed buckets. The datafeed shares the page's frame scheduler (its
  `scheduler` option): each tick folds into its bucket as it arrives, and the
  bars reach the chart once per animation frame, in the same render as pointer
  work. A hidden tab gets no frames, so it catches up in one render when shown.
- **Price lines:** optional dashed blue `mark` (live mid price) and dotted
  `last` (latest close on load, then previous bar's close as new bars open)
  price lines. Both are off by default so the built-in current-price axis label
  shows unobstructed; turn them on under **Settings → Playback and data → Mark
  price line / Last close line**.
- **Order flow:** a visible-range **Volume profile** (`attachRangeProfile`)
  floats along the right edge by default, with a right-edge panel switcher in
  the control rail (and **Playback and data**) to swap between **Volume
  profile**, live **Order book** (`attachInlineBook`, fed by Hyperliquid
  `l2Book` + `bbo` or synthetic deltas offline), and **None**. **Playback and
  data** also toggles the **Liquidity heatmap** (`config.heatmap`, rendered in
  `bloxwapDark`'s grey-to-gold ramp) and **Footprint + delta/CVD** (switches to
  the registered `footprint` series, adds `delta` and `cvd` sub-panes, and
  streams live Binance `btcusdt@aggTrade` prints into `datafeed.pushTrade`).
- **WebGL2 renderer:** starts with `renderer: 'webgl2'` (falling back to
  Canvas2D when unavailable). Toggle **WebGL2 renderer** in **Playback and
  data** or open `/demo/?renderer=canvas2d` to compare backends.
- **Offline:** if Hyperliquid can't be reached, the page switches to a
  deterministic random walk. The walk is served through the same paging
  datafeed, with 5,000 bars of history, ticks once a second, and synthetic
  depth deltas every 250 ms. The **Datasets** section of **Playback and data**
  switches between BTC, the random walk (1m or 1d) and **Gaps (1h)**. Gaps (1h)
  turns on `timeScale.continuous`, so missing buckets show as gaps.
- **Control rail:** on wide screens, `createControlRail` stacks the timeframe
  menu, chart-type menu, **Indicators** button and Auto / % / Log toggles in a
  rail left of the drawing toolbar. The page adds the right-edge panel picker,
  undo/redo and the theme control to its top slot, and the snapshot, settings
  and drawing-rail toggle buttons to its bottom slot.
- **Header:** on narrow screens, `createChartHeader` shows the symbol and the
  1m–1M timeframes. Picking a timeframe calls `datafeed.setSymbol`. The header
  also has the chart-type menu (including Heikin Ashi and hollow candles), an
  **Indicators** button that opens the picker from `createIndicatorsDialog`,
  the Auto / % / Log scale toggles, and the host controls (snapshot, undo/redo,
  theme, settings, and drawing-rail toggle). The snapshot button saves
  `chart.toBlob()` as a PNG.
- **Chart:** the chart uses the `bloxwapDark` preset. Volume shows as an overlay
  at the bottom of the price pane, and you can still add the Volume sub-pane from
  the picker. The status line shows a bar-close countdown, driven by
  `startCountdownTicker` through the same frame scheduler. The ticker starts and
  stops as `chart.subscribeConfigChange` reports the countdown shown or hidden.
  Two demo markers, a Fibonacci retracement and a long position are added at
  startup.
- **Drawing toolbar:** undo/redo, favorites, scroll arrows, touch gestures, and
  right-click menus. **Chart settings…** in a menu opens the settings card. An
  indicator's **Settings…** opens its study dialog, and a drawing's opens its
  style bar. Right-clicking an indicator sub-pane offers that study's actions.
  The header, the scale toggles and the indicators dialog follow every change
  through `chart.subscribeConfigChange`, with no refresh wiring.
- **Themes:** the theme control's Dark maps to the bloxwapDark colors, through
  `presetChartTheme('bloxwapDark')` passed as the toolbar's and the settings
  card's `chartTheme`. Light and System also work. On dark, the chrome uses the
  bloxwap.pro palette: borderless surfaces, a `#262626` hover fill and a
  `#00ff3f` accent. The header and the on-chart scale toggles get it from
  `BLOXWAP_HEADER_THEME`, which their `setTheme` clears on light. With no saved
  choice, the page starts on dark.
- **Narrow screens (under 600px):** the control rail hides, the header shows,
  and the page's own buttons move from the rail's slots into the header. When the header is too wide, it collapses the timeframes into
  a dropdown and wraps onto a second row. The drawing rail starts collapsed. The
  status line wraps onto more rows instead of running under the price axis. On
  touch devices, a one-finger drag pans even across the demo drawings: tap one
  to select it, then drag it or its handles.

## Embedding and QA

To lock the chart to its host's theme and remove the day/night/system control,
open `/demo/?lockedTheme=dark` or `/demo/?lockedTheme=light`. The lock overrides
the saved choice and the OS theme without changing the saved preference. Hosts
can do the same through `createThemeControl({ lockedTheme, ... })` from
`@bloxwap/chart/ui`.

`window.__chartStats()` checks the loaded bars one bucket at a time. It returns
`{ symbol, intervalMs, bars, duplicates, missingBuckets, exhausted, loading,
renderBackend, bookLevels, error, firstTime, lastTime }`. For example, if you
scroll BTC 15m back to the start of its history, it should report about 5,000
bars, `duplicates: 0`, `missingBuckets: 0` and `exhausted: true`. `chart`,
`datafeed`, `toolbar`, `header`, `controlRail`, `indicators` and `settings` are
also exposed on `window` for the console.

The real-canvas benchmark is at http://localhost:8641/bench/browser.html.
`bun run --cwd packages/chart bench:browser -- --verify=true` also runs
the playground checks: locked themes and frame-coalesced input. Those checks
block external requests, so they use the random walk.

For the docs, `apps/docs/scripts/prepare-demo.mjs` bundles and minifies the
playground's library imports into `public/chart-demo/dist/playground.js` and
copies the playground HTML, HIG tokens CSS, and upright Latin Bloxwap Sans/Mono
fonts into the docs public directory before a dev run or a build. After changing
playground or library files, restart `bun run docs:dev` to refresh that copy.
