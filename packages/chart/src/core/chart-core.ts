/**
 * The Chart facade: owns the data store, scales, registries, and render loop.
 *
 * @module
 */

import {
  assertConfigSections,
  assertLayoutLength,
  assertTickCount,
  isUnsafeKey,
  mergeDeep,
  resolveConfig,
  type ChartConfig,
  type DeepPartial,
  type DrawingConfig,
  type DrawingPoint,
  type IndicatorConfig,
} from '../config.js';
import type { AutoResizeCanvas, CanvasImageSourceLike, ChartCanvas, ChartDocument, ResizeObserverEntryLike, ResizeObserverLike } from '../dom.js';
import { CHART_THEMES, type ThemeName } from '../themes.js';
import { withPreset, type ChartPresetName } from '../presets.js';
import { scaleFont } from '../render/scale-font.js';
import type { InlineBookApi } from '../render/inline-book.js';
import type { HeatmapApi } from '../render/heatmap.js';
import { parseColor } from '../color.js';
import { DataStore, finiteCandle, type Candle } from './data.js';
import type { DepthBook } from './depth.js';
import { PriceScale, TimeScale, seriesMinMax, visibleMinMax, type VisibleRange } from './scale.js';
import type { SlotRange } from './scale.js';
import { layoutPanes, MAIN_PANE_WEIGHT, type PaneSpec } from './pane.js';
import { Crosshair } from './crosshair.js';
import { renderChartCore, renderOverlay, type RenderHooks, type RenderView, type PaneRenderInfo, type DockedPaneRenderInfo, type ResolvedDrawing } from '../render/renderer-core.js';
import type { GLBackend, GLFrame, RenderBackend } from '../render/gl/backend.js';
import { IndicatorRegistry } from '../indicators/registry-store.js';
import { SeriesRegistry } from '../series/registry-store.js';
import { drawCandlesticks } from '../series/candlestick.js';
import type { SeriesDrawFn } from '../series/types.js';
import { splitPrimitives, type PanePrimitive, type PanePrimitives } from '../render/primitive.js';
import type { IndicatorDef, IndicatorOutput } from '../indicators/types.js';
import type { IndicatorPatch, ResolvedIndicatorConfig } from '../indicators/style.js';
import type { IndicatorRuntime } from '../indicators/runtime.js';
import { DrawingRegistry } from '../drawings/registry-store.js';
import type { DrawingDef, DrawingView, DrawPrimitive } from '../drawings/types.js';
import type { PrimitiveBounds } from '../drawings/hit.js';
import type { DrawingRuntime } from '../drawings/runtime.js';
import type { WasmKernels } from '../wasm/loader.js';
import type { FrameScheduler } from './zoom.js';
import { Presence } from './presence.js';
import { RangeAnimation } from './range-animation.js';
import { CandleAnimation } from './candle-animation.js';
import { TimeSlotSync } from './time-slots.js';
import type { HeikinAshiCache, heikinAshiLive } from '../series/heikin-ashi.js';
import { PriceLineState, type SeriesApi } from './price-lines.js';
import type { SnapshotBlob, SnapshotImageOptions, SnapshotOptions, SnapshotRuntime } from './snapshot.js';
import { ChartEvents } from './chart-events.js';
import { olderCandles, shiftPoints } from './prepend.js';
import type { ConfigChangeEvent, CrosshairMoveEvent, DataLoadEvent, LayoutChangeEvent, VisibleRangeChangeEvent } from './events.js';
import type { IndicatorHit, RenderedIndicator } from './indicator-hit.js';

/** Optional Heikin Ashi transform runtime (injected by `createChart`, lazy-loaded by `createCoreChart`). */
export interface HeikinAshiRuntime {
  readonly createCache: () => HeikinAshiCache;
  readonly live: typeof heikinAshiLive;
}

/** Options for {@link createChart}. The host injects the DOM. */
export interface CreateChartOptions {
  /** An existing canvas (a real `HTMLCanvasElement` works). */
  container?: ChartCanvas;
  /** A document abstraction used to create the canvas when no container is given. */
  document?: ChartDocument;
  /** The one consolidated config object (all fields optional). */
  config?: DeepPartial<ChartConfig>;
  /**
   * Backing-store pixels per CSS pixel, e.g. `window.devicePixelRatio`.
   * All layout, fonts, and the {@link ScaleApi} conversions are in CSS pixels;
   * the renderer scales the 2D context by this ratio. Default 1.
   */
  pixelRatio?: number;
  /** Cache static pixels during pointer movement on browser canvases. Default true. */
  crosshairCache?: boolean;
  /**
   * Render backend preference. `'webgl2'` paints the main pane's dense
   * geometry (heatmap cells, candle bodies and wicks) as instanced quads on an
   * offscreen WebGL2 canvas composited at the series layer. Footprint labels
   * use a GPU glyph atlas; axes and other text/overlays stay on Canvas2D.
   * When the host cannot provide a WebGL2 context
   * (workers, SSR, tests) or pipeline setup fails, the chart silently uses
   * `'canvas2d'` — see {@link Chart.renderBackend}. Default `'canvas2d'`.
   */
  renderer?: RenderBackend;
  /** Opt-in live candle, indicator, pane and autoscale transitions using the host's frame clock. */
  animation?: { scheduler: FrameScheduler; duration?: number };
  /** A built-in color theme, applied under `config` (fields in `config` win). */
  theme?: ThemeName;
  /** A named brand preset or config partial, applied under `theme` and `config` (both win). */
  preset?: ChartPresetName | DeepPartial<ChartConfig>;
  /**
   * Size the chart to the canvas's parent element and keep it in sync, including the device pixel
   * ratio. The canvas is placed out of flow to fill the parent (`position: absolute; inset: 0`), so it
   * can never feed back into the size being measured; give the parent a height. Needs a `container`
   * canvas attached to a parent in a document with `ResizeObserver`. {@link Chart.destroy} stops it.
   */
  autoResize?: boolean;
  /** Wall clock in ms for the bar-close countdown. Default `() => Date.now()`; inject for tests. */
  now?: () => number;
  /** Custom registries; default ones carry all built-ins. */
  registries?: {
    indicators?: IndicatorRegistry;
    drawings?: DrawingRegistry;
    series?: SeriesRegistry;
    /** Optional synchronous config-driven inline-book attacher (supplied by `createChart`). */
    attachInlineBook?: (chart: Chart) => InlineBookApi;
    /** Optional synchronous config-driven heatmap attacher (supplied by `createChart`). */
    attachHeatmap?: (chart: Chart) => HeatmapApi;
    /** Optional synchronous WebGL2 backend factory (supplied by `createChart`). */
    createGLBackend?: typeof GLBackend.create;
    /** Optional synchronous drawing geometry/render/hit runtime (supplied by `createChart`). */
    drawingRuntime?: DrawingRuntime;
    /** Optional synchronous indicator styling/render/hit runtime (supplied by `createChart`). */
    indicatorRuntime?: IndicatorRuntime;
    /** Optional synchronous snapshot export runtime (supplied by `createChart`). */
    snapshotRuntime?: SnapshotRuntime;
    /** Optional synchronous Heikin Ashi runtime (supplied by `createChart`). */
    heikinAshiRuntime?: HeikinAshiRuntime;
  };
}

/** Input for {@link Chart.addIndicator}. */
export interface AddIndicatorInput {
  name: string;
  id?: string;
  params?: Record<string, number>;
  pane?: 'main' | 'sub';
  colors?: string[];
  visible?: boolean;
  /** Stroke width per output line (see {@link IndicatorConfig.lineWidths}). */
  lineWidths?: number[];
  /** Output keys to hide (see {@link IndicatorConfig.hiddenLines}). */
  hiddenLines?: string[];
}

/** Input for {@link Chart.addDrawing}. */
export interface AddDrawingInput {
  name: string;
  id?: string;
  points: { index: number; price: number }[];
  color?: string;
  lineWidth?: number;
  lineStyle?: DrawingConfig['lineStyle'];
  text?: string;
  image?: CanvasImageSourceLike | null;
  locked?: boolean;
  visible?: boolean;
}

/** Editable fields of an existing drawing (see {@link Chart.updateDrawing}). */
export type DrawingPatch = Partial<Omit<DrawingConfig, 'id' | 'name'>>;

/** An in-progress drawing previewed while the user places points. */
export interface DrawingDraft {
  name: string;
  points: DrawingPoint[];
  color?: string;
  lineWidth?: number;
  lineStyle?: DrawingConfig['lineStyle'];
  text?: string;
}

/** Magnet strength for {@link Chart.snapPoint}: weak snaps only near a price. */
export type MagnetMode = 'off' | 'weak' | 'strong';

/** Where a host pane lives: stacked in the plot column or docked to a canvas edge. */
export type CustomPanePlacement = 'stacked' | 'left' | 'right';

/** Price range provider for a host pane's own scale; `null` falls back to 0–1. */
export type CustomPaneAutoscale = (range: VisibleRange, candles: readonly Candle[]) => { min: number; max: number } | null;

/** Default width in CSS pixels of a docked host pane. */
export const DEFAULT_DOCK_WIDTH = 80;

/** Input for {@link Chart.addPane}. */
export interface CustomPaneOptions {
  /** Unique id; generated by {@link Chart.addPane} when omitted. */
  id?: string;
  /** `'stacked'` (default) takes a weighted slice of the plot height; `'left'`/`'right'` dock a full-height strip at that canvas edge. */
  placement?: CustomPanePlacement;
  /** Stacked panes: height weight (the main pane weighs {@link MAIN_PANE_WEIGHT}). Default 1. */
  weight?: number;
  /** Docked panes: strip width in CSS pixels. Default {@link DEFAULT_DOCK_WIDTH}. */
  width?: number;
  /** Reuse the main pane's price range and mode instead of {@link CustomPaneOptions.autoscale}. Default false. */
  sharePriceScale?: boolean;
  /** Price range for the pane's own scale over the visible bars; `null` falls back to 0–1. */
  autoscale?: CustomPaneAutoscale;
}

/** Handle of a host pane added via {@link Chart.addPane}. */
export interface PaneApi {
  readonly id: string;
  /** Attaches a custom draw pass to the pane (z-order from the primitive) and re-renders. */
  attachPrimitive(primitive: PanePrimitive): PanePrimitiveHandle;
  /** Stacked panes: updates the height weight and re-renders. */
  setWeight(weight: number): void;
  /** Docked panes: updates the strip width in CSS pixels and re-renders. */
  setWidth(width: number): void;
  /** Removes the pane and its primitives and re-renders. */
  remove(): void;
}

/** Handle of an attached primitive. */
export interface PanePrimitiveHandle {
  /** Detaches the primitive and re-renders. */
  detach(): void;
  /** Per-frame invalidation: repaints the chart with the primitive still attached. */
  requestUpdate(): void;
}

/** Default drawing color. */
export const DEFAULT_DRAWING_COLOR = '#2962ff';

/** Dash patterns for {@link DrawingConfig.lineStyle}. */
export const LINE_STYLE_DASH: Readonly<Record<DrawingConfig['lineStyle'], readonly number[] | undefined>> = {
  solid: undefined,
  dashed: [6, 4],
  dotted: [1, 3],
};

/** Pixel radius within which a weak magnet snaps to an OHLC price. */
export const WEAK_MAGNET_PX = 14;

interface CachedIndicator {
  def: IndicatorDef;
  compute: IndicatorDef['compute'];
  update: IndicatorDef['update'];
  dirtyFrom: number;
  params: Record<string, number>;
  paramCount: number;
  colors: string[];
  output: IndicatorOutput;
}

interface CustomPaneState {
  id: string;
  placement: CustomPanePlacement;
  weight: number;
  width: number;
  sharePriceScale: boolean;
  autoscale: CustomPaneAutoscale | undefined;
  primitives: PanePrimitive[];
  split: PanePrimitives | null;
}

function paramCount(params: Record<string, number>): number {
  let count = 0;
  for (const _ in params) count++;
  return count;
}

function matchesIndicator(cached: CachedIndicator, cfg: IndicatorConfig, def: IndicatorDef, colors: readonly string[]): boolean {
  if (cached.def !== def || cached.compute !== def.compute || cached.update !== def.update ||
      cached.colors.length !== colors.length) return false;
  for (let i = 0; i < colors.length; i++) if (cached.colors[i] !== colors[i]) return false;
  let count = 0;
  for (const key in cfg.params) {
    if (!Object.hasOwn(cached.params, key) || !Object.is(cached.params[key], cfg.params[key])) return false;
    count++;
  }
  return count === cached.paramCount;
}

/** Programmatic scale control and pixel↔data conversion. */
export interface ScaleApi {
  /** Scrolls by `bars` (time slots with `timeScale.continuous`; positive moves toward history). */
  scrollBy(bars: number): void;
  /** Makes bar `index` the rightmost visible bar. */
  scrollTo(index: number): void;
  /** Zooms by `factor`, optionally anchoring at x pixel `anchorX`. */
  zoom(factor: number, anchorX?: number): void;
  /** Current visible bar range (candle indices, also with `timeScale.continuous`; see {@link TimeScale.visibleRange}). */
  visibleRange(): VisibleRange;
  /** Fits bars `[from, to]` (fractional allowed, any order) into the viewport. */
  zoomToRange(from: number, to: number): void;
  /** Canvas pixel x → fractional bar index (no rounding; may fall outside the dataset). All coordinates are CSS pixels. */
  xToIndex(x: number): number;
  /** Bar index → CSS-pixel x of its center. */
  indexToX(index: number): number;
  /** CSS-pixel y → price on the main pane (NaN when no main pane is laid out). */
  yToPrice(y: number): number;
  /** Price → CSS-pixel y on the main pane (NaN when no main pane is laid out). */
  priceToY(price: number): number;
  /**
   * Pans the main pane's price range by `dy` CSS pixels (positive drags the
   * content down, revealing higher prices) and turns price autoscale off, like
   * TradingView's vertical chart drag. A no-op before the main pane is laid out.
   */
  scrollPrice(dy: number): void;
  /** Current scale units per horizontal bar (per time slot with `timeScale.continuous`). */
  priceToBarRatio(): number;
  /**
   * Pixels per bar (per time slot with `timeScale.continuous`), the unit of {@link scrollBy}.
   * Prefer it over `indexToX(1) - indexToX(0)`, which spans any gap between those candles.
   */
  barSpacing(): number;
  /**
   * The viewport in {@link scrollBy} units counted from the first candle, clamped to the
   * data's extent; equals {@link visibleRange} plus `length: dataLength` when bar-indexed.
   */
  visibleSlots(): SlotRange;
}

/**
 * A chart instance. Create via {@link createChart}.
 */
function fail(message: string): never {
  throw new Error(`chart-ts: ${message}`);
}

function assertFinitePoint(point: { index?: number; price?: number }): void {
  if (!(Number.isFinite(point.index) && Number.isFinite(point.price))) {
    fail('drawing point index and price must be finite');
  }
}

function assertDrawingPoints(name: string, minPoints: number, points: readonly { index?: number; price?: number }[]): void {
  if (points.length < minPoints) {
    fail(`drawing "${name}" needs at least ${minPoints} point${minPoints === 1 ? '' : 's'}`);
  }
  for (const point of points) assertFinitePoint(point);
}

export class Chart {
  /** Indicator registry; register custom indicators here. */
  readonly indicators: IndicatorRegistry;
  /** Drawing registry; register custom drawing models here. */
  readonly drawings: DrawingRegistry;
  /** Series registry; register custom series renderers here (or via {@link Chart.registerSeries}). */
  readonly seriesRenderers: SeriesRegistry;
  /** Resolves once WASM kernels are initialized (or JS fallback chosen). */
  get ready(): Promise<Chart> {
    return this.ensureWasm();
  }

  private wasmPromise: Promise<Chart> | null = null;

  private config: ChartConfig;
  private readonly store = new DataStore();
  private readonly timeScale = new TimeScale();
  private readonly timeSlots = new TimeSlotSync(this.timeScale);
  private readonly crosshair = new Crosshair();
  private readonly events = new ChartEvents({
    store: this.store,
    timeScale: this.timeScale,
    crosshair: this.crosshair,
    plotLeft: () => this.plotLeft,
    panes: () => this.lastView?.panes ?? [],
    displayCandles: () => this.displayCandles(),
    layout: () => ({
      width: this.canvas.width / this.pixelRatio, height: this.canvas.height / this.pixelRatio,
      plotLeft: this.plotLeft, plotWidth: this.plotWidth, plotHeight: this.mainHeight, config: this.config,
    }),
  });
  private readonly canvas: ChartCanvas;
  private readonly snapshotDocument: ChartDocument | undefined;
  private readonly clock: () => number;
  private kernels: WasmKernels | null = null;
  private mainPriceScale: PriceScale | null = null;
  private pixelRatio: number;
  private destroyed = false;
  private readonly useCrosshairCache: boolean;
  private crosshairCanvas: ChartCanvas | null = null;
  private crosshairView: RenderView | null = null;
  private readonly invalidateCrosshair = (): void => { this.crosshairView = null; };
  private resizeObserver: ResizeObserverLike | null = null;
  private indicatorSeq = 0;
  private drawingSeq = 0;
  private paneSeq = 0;
  private readonly customPanes = new Map<string, CustomPaneState>();
  private readonly mainPrimitives: PanePrimitive[] = [];
  private mainSplit: PanePrimitives | null = null;
  private plotWidth = 0;
  private mainHeight = 0;
  private draft: DrawingDraft | null = null;
  private selectedId: string | null = null;
  private hidden = false;
  private indicatorCache = new Map<string, CachedIndicator>();
  private readonly activeIndicatorIds = new Set<string>();
  /** Heikin Ashi bars of the store, built lazily for the `'heikin-ashi'` series and released otherwise. */
  private heikinAshi: HeikinAshiCache | null = null;
  private heikinAshiRuntime: HeikinAshiRuntime | undefined;
  private heikinAshiLoading = false;
  private readonly indicatorPresence: Presence<IndicatorConfig> | undefined;
  private readonly rangeAnimation: RangeAnimation | undefined;
  private readonly candleAnimation: CandleAnimation | undefined;
  private lastView: RenderView | null = null;
  private plotLeft = 0;
  private lockedRatio: number | null = null;
  /** The latest L2 book, kept outside the candle store; see {@link setDepth}. */
  private depthBook: DepthBook | null = null;
  /** The config-driven inline order book (`inlineBook.enabled`); see {@link syncInlineBook}. */
  private inlineBook: InlineBookApi | null = null;
  /** The `inlineBook.placement` the attached book was built for; a change re-attaches it. */
  private inlineBookPlacement: ChartConfig['inlineBook']['placement'] | null = null;
  /** The config-driven liquidity heatmap (`heatmap.enabled`); see {@link syncHeatmap}. */
  private heatmap: HeatmapApi | null = null;
  private readonly inlineBookAttacher: ((chart: Chart) => InlineBookApi) | undefined;
  private readonly heatmapAttacher: ((chart: Chart) => HeatmapApi) | undefined;
  private glBackendFactory: typeof GLBackend.create | undefined;
  private drawingRuntime: DrawingRuntime | undefined;
  private indicatorRuntime: IndicatorRuntime | undefined;
  private snapshotRuntime: SnapshotRuntime | undefined;
  private inlineBookLoading = false;
  private heatmapLoading = false;
  private glBackendLoading = false;
  private drawingRuntimeLoading = false;
  private indicatorRuntimeLoading = false;
  private seriesBuiltinsLoading = false;
  private batchDepth = 0;
  private pendingRender = false;
  private pendingCrosshair = false;
  /** The requested backend (`renderer: 'webgl2'`); the effective one is {@link renderBackend}. */
  private readonly preferGL: boolean;
  private glBackend: GLBackend | null = null;
  /** Set once WebGL2 acquisition has failed; never retried. */
  private glFailed = false;
  /** Primitives of each drawing from the last frame, topmost last (hit-testing), with lazy AABBs. */
  private lastGeometry: { id: string; primitives: readonly DrawPrimitive[]; bounds: PrimitiveBounds | null }[] = [];
  /** Indicators of the last frame with their styled outputs (hit-testing). */
  private lastIndicators: readonly RenderedIndicator[] = [];
  /** Bar spacing restored by {@link resetScale}. */
  private readonly initialBarSpacing = this.timeScale.barSpacing;

  constructor(options: CreateChartOptions) {
    this.useCrosshairCache = options.crosshairCache !== false;
    this.preferGL = options.renderer === 'webgl2';
    this.config = resolveConfig(withPreset(options.preset, options.theme !== undefined ? mergeDeep(CHART_THEMES[options.theme], options.config ?? {}) : options.config));
    if (options.animation !== undefined) {
      this.indicatorPresence = new Presence(options.animation.scheduler, () => this.render(),
        options.animation.duration ?? 240, this.config.indicators.filter((ind) => ind.visible));
      this.rangeAnimation = new RangeAnimation(options.animation.scheduler, () => this.render(), options.animation.duration ?? 240);
      this.candleAnimation = new CandleAnimation(options.animation.scheduler, () => this.render(), options.animation.duration ?? 240);
    }
    this.indicators = options.registries?.indicators ?? new IndicatorRegistry();
    this.drawings = options.registries?.drawings ?? new DrawingRegistry();
    this.seriesRenderers = options.registries?.series ?? new SeriesRegistry().register('candlestick', drawCandlesticks);
    this.inlineBookAttacher = options.registries?.attachInlineBook;
    this.heatmapAttacher = options.registries?.attachHeatmap;
    this.glBackendFactory = options.registries?.createGLBackend;
    this.drawingRuntime = options.registries?.drawingRuntime;
    this.indicatorRuntime = options.registries?.indicatorRuntime;
    this.snapshotRuntime = options.registries?.snapshotRuntime;
    this.heikinAshiRuntime = options.registries?.heikinAshiRuntime;
    if (this.heikinAshiRuntime !== undefined) this.heikinAshi = this.heikinAshiRuntime.createCache();
    const ratio = options.pixelRatio ?? 1;
    if (!(ratio > 0 && Number.isFinite(ratio))) fail(`invalid pixelRatio ${ratio}`);
    this.pixelRatio = ratio;
    this.snapshotDocument = options.document;
    this.clock = options.now ?? (() => Date.now());
    if (options.container !== undefined) {
      this.canvas = options.container;
    } else if (options.document !== undefined) {
      const backingWidth = Math.round(this.config.width * this.pixelRatio);
      const backingHeight = Math.round(this.config.height * this.pixelRatio);
      assertLayoutLength(backingWidth, 'width');
      assertLayoutLength(backingHeight, 'height');
      this.canvas = options.document.createCanvas(backingWidth, backingHeight);
    } else {
      fail('inject a container canvas or a ChartDocument');
    }
    this.store.setData(this.config.data.slice(), true);
    this.timeSlots.sync(this.store.raw(), this.config.timeScale, 'data');
    this.syncInlineBook();
    this.syncHeatmap();
    this.assertConfigIds();
    this.normalizeConfiguredIndicators();
    if (options.autoResize === true) this.startAutoResize();
    if (this.lastView === null) this.render();
  }

  /** Lazily initializes WASM kernels once a WASM-aware indicator or `chart.ready` requests them. */
  private ensureWasm(): Promise<Chart> {
    if (!this.config.wasm) return Promise.resolve(this);
    if (this.wasmPromise === null) {
      this.wasmPromise = import('../wasm/loader.js')
        .then(({ initWasm }) => initWasm())
        .then((kernels) => {
          this.kernels = kernels;
          let stale = false;
          for (const [id, cached] of this.indicatorCache) {
            if (cached.compute.length >= 4) {
              this.indicatorCache.delete(id);
              stale = true;
            }
          }
          if (stale) this.render();
          return this;
        });
    }
    return this.wasmPromise;
  }

  /** Fills the canvas's parent and follows its size; see {@link CreateChartOptions.autoResize}. */
  private startAutoResize(): void {
    const canvas = this.canvas as AutoResizeCanvas;
    const view = canvas.ownerDocument?.defaultView ?? null;
    const parent = canvas.parentElement ?? null;
    if (view?.ResizeObserver === undefined || parent === null || canvas.style === undefined) {
      fail('autoResize needs a container canvas attached to a parent element in a document with ResizeObserver');
    }
    const inlinePos = parent.style.position;
    const detached = parent.isConnected === false;
    // Skip getComputedStyle / clientWidth reads when parent is already positioned or detached;
    // ResizeObserver delivers the first laid-out box without forcing a synchronous reflow.
    const needRelative =
      !detached &&
      inlinePos !== 'relative' &&
      inlinePos !== 'absolute' &&
      inlinePos !== 'fixed' &&
      inlinePos !== 'sticky' &&
      view.getComputedStyle(parent as never).position === 'static';
    const initialWidth = detached ? 0 : parent.clientWidth;
    const initialHeight = detached ? 0 : parent.clientHeight;
    const initialDpr = view.devicePixelRatio || 1;
    Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block' });
    if (needRelative) parent.style.position = 'relative';
    const fit = (entries?: readonly ResizeObserverEntryLike[]): void => {
      const rect = entries?.[0]?.contentRect;
      const w = rect !== undefined ? Math.round(rect.width) : parent.clientWidth;
      const h = rect !== undefined ? Math.round(rect.height) : parent.clientHeight;
      this.resize(w, h, view.devicePixelRatio || 1);
    };
    this.resizeObserver = new view.ResizeObserver(fit);
    this.resizeObserver.observe(parent);
    if (!detached) {
      this.resize(initialWidth, initialHeight, initialDpr);
    }
  }

  /** The current resolved config. Mutate via {@link updateConfig}. */
  getConfig(): ChartConfig {
    return this.config;
  }

  /** Number of candles in the store. */
  get dataLength(): number {
    return this.store.length;
  }

  /**
   * The loaded candles, oldest first, as the chart holds them (after
   * `setData`, `appendData`, `prependData` and datafeed loads). Not a copy:
   * never mutate it, and call again after a data change rather than keeping it.
   */
  getData(): readonly Candle[] {
    return this.store.raw();
  }

  /** Main pane bounds in canvas CSS pixels, including a left-hand scale. */
  get plotArea(): { left: number; width: number; height: number } {
    return { left: this.plotLeft, width: this.plotWidth, height: this.mainHeight };
  }

  /** Replaces all candle data and re-renders. */
  setData(candles: readonly Candle[]): void {
    if (candles.length === 0 && this.store.length === 0 && this.lastView !== null) {
      this.rangeAnimation?.clear();
      this.candleAnimation?.clear();
      this.events.dataLoaded('set', 0);
      this.emitEvents();
      return;
    }
    this.rangeAnimation?.clear();
    this.candleAnimation?.clear();
    this.store.setData(candles.slice(), true);
    this.timeSlots.sync(this.store.raw(), this.config.timeScale, 'data');
    this.events.dataLoaded('set', this.store.length);
    this.indicatorCache.clear();
    this.render();
  }

  /**
   * Appends or replaces one candle (by time) and re-renders. A non-finite time
   * or OHLC price is ignored. `high`/`low` expand to cover `open` and `close`,
   * and a negative or non-finite volume becomes 0. A candle older than the
   * first one goes in front like {@link prependData} (reported as `'prepend'`,
   * with index-based drawings moving along); one between existing bars is
   * inserted in place and reported as `'append'`.
   */
  appendData(candle: Candle): void {
    const length = this.store.length;
    if (length > 0 && finiteCandle(candle) && candle.time < this.store.at(0)!.time) {
      this.insertHistory([candle]);
      return;
    }
    const last = this.store.last();
    const tail = last === undefined || candle.time > last.time ||
      (candle.time === last.time && this.store.at(length - 2)?.time !== candle.time);
    if (!this.store.append(candle)) return;
    this.timeSlots.sync(this.store.raw(), this.config.timeScale, tail ? 'append' : 'data');
    this.events.dataLoaded(this.store.length > length ? 'append' : 'update', this.store.length - length);
    if (tail) {
      const from = this.store.length > length ? length : length - 1;
      for (const cached of this.indicatorCache.values()) cached.dirtyFrom = Math.min(cached.dirtyFrom, from);
    } else this.indicatorCache.clear();
    this.heikinAshi?.invalidate(tail ? length - 1 : 0);
    this.render();
  }

  /**
   * Inserts older history in front of the data and re-renders. Rows at or
   * after the first candle's time, or with a non-finite time or price, are
   * ignored; the rest are deduped by time (last wins), sorted, and repaired
   * (`high`/`low` cover the body; a negative volume becomes 0). The viewport
   * stays on the same candles at the same pixels, index-based drawing points
   * (and the draft) move with their bars, and indicators recompute. Returns
   * the number of candles added.
   */
  prependData(candles: readonly Candle[]): number {
    const older = olderCandles(candles, this.store.at(0)?.time);
    if (older.length > 0) this.insertHistory(older);
    return older.length;
  }

  /** Puts `older` (sorted, all before the first candle) in front of the data; see {@link prependData}. */
  private insertHistory(older: readonly Candle[]): void {
    const added = older.length;
    const ts = this.timeScale;
    // A continuous axis re-derives every slot from the new first candle: re-pin the right edge.
    const anchor = ts.slots === null ? null : ts.xToFloatIndex(ts.width - ts.barSpacing / 2, this.store.length);
    this.store.prepend(older);
    this.timeSlots.sync(this.store.raw(), this.config.timeScale, 'data');
    if (anchor !== null) ts.scrollTo(anchor + added, this.store.length);
    const indexed = (name: string): boolean => this.drawings.get(name)?.anchored !== true;
    for (const cfg of this.config.drawings) {
      if (!indexed(cfg.name)) continue;
      cfg.points = shiftPoints(cfg.points, added);
      this.events.configChanged('drawings');
    }
    if (this.draft !== null && indexed(this.draft.name)) this.draft = { ...this.draft, points: shiftPoints(this.draft.points, added) };
    this.events.dataLoaded('prepend', added);
    this.indicatorCache.clear();
    this.heikinAshi?.invalidate(0);
    this.render();
  }

  /** The current L2 order book, or null when no depth feed is attached. Stored outside the candle store. */
  get depth(): DepthBook | null {
    return this.depthBook;
  }

  /** Replaces the L2 order book and re-renders; the depth channel calls it on every book update. */
  setDepth(book: DepthBook | null): void {
    this.depthBook = book;
    this.render();
  }

  /** Attaches the inline order book while `inlineBook.enabled` holds in the config, and drops it when it clears. */
  private syncInlineBook(): void {
    const { enabled, placement } = this.config.inlineBook;
    if (this.inlineBook !== null && (!enabled || placement !== this.inlineBookPlacement)) {
      this.inlineBook.remove();
      this.inlineBook = null;
    }
    if (enabled && this.inlineBook === null) {
      if (this.inlineBookAttacher !== undefined) {
        this.inlineBook = this.inlineBookAttacher(this);
        this.inlineBookPlacement = placement;
      } else if (!this.inlineBookLoading) {
        this.inlineBookLoading = true;
        void import('../render/inline-book.js').then(({ attachInlineBook }) => {
          this.inlineBookLoading = false;
          if (this.destroyed || !this.config.inlineBook.enabled) return;
          this.inlineBook = attachInlineBook(this);
          this.inlineBookPlacement = this.config.inlineBook.placement;
          this.render();
        });
      }
    }
  }

  /** Attaches the liquidity heatmap while `heatmap.enabled` holds in the config, and drops it (and its history) when it clears. */
  private syncHeatmap(): void {
    if (this.config.heatmap.enabled && this.heatmap === null) {
      if (this.heatmapAttacher !== undefined) {
        this.heatmap = this.heatmapAttacher(this);
      } else if (!this.heatmapLoading) {
        this.heatmapLoading = true;
        void import('../render/heatmap.js').then(({ attachHeatmap }) => {
          this.heatmapLoading = false;
          if (this.destroyed || !this.config.heatmap.enabled) return;
          this.heatmap = attachHeatmap(this);
          this.render();
        });
      }
    } else if (!this.config.heatmap.enabled && this.heatmap !== null) {
      this.heatmap.remove();
      this.heatmap = null;
    }
  }

  /** Deep-merges a partial over the current config and re-renders. */
  updateConfig(partial: DeepPartial<ChartConfig>): void {
    if (partial.indicators !== undefined) this.assertIndicatorList(partial.indicators);
    if (partial.drawings !== undefined) this.assertDrawingList(partial.drawings);
    if (partial.width !== undefined) assertLayoutLength(partial.width, 'width');
    if (partial.height !== undefined) assertLayoutLength(partial.height, 'height');
    if (partial.priceAxis?.width !== undefined) assertLayoutLength(partial.priceAxis.width, 'priceAxis.width');
    if (partial.timeAxis?.height !== undefined) assertLayoutLength(partial.timeAxis.height, 'timeAxis.height');
    if (partial.priceAxis?.tickCount !== undefined) assertTickCount(partial.priceAxis.tickCount, 'priceAxis.tickCount');
    if (partial.timeAxis?.tickCount !== undefined) assertTickCount(partial.timeAxis.tickCount, 'timeAxis.tickCount');
    if (partial.priceAxis?.lockPriceToBarRatio === true && !this.config.priceAxis.lockPriceToBarRatio) {
      this.lockedRatio = this.scale.priceToBarRatio();
    }
    if (partial.priceAxis?.lockPriceToBarRatio === false || partial.priceAxis?.mode !== undefined) this.lockedRatio = null;
    // Clone only changed top-level sections. A cursor/theme/drawing edit must
    // not recursively copy the entire price history or unrelated indicators.
    const next = { ...this.config };
    const changed: (keyof ChartConfig)[] = [];
    for (const key of Object.keys(partial) as (keyof ChartConfig)[]) {
      if (isUnsafeKey(key)) continue;
      if (partial[key] !== undefined) {
        (next as Record<string, unknown>)[key] = mergeDeep(
          Object.hasOwn(this.config, key) ? this.config[key] : undefined,
          partial[key],
        );
        changed.push(key);
      }
    }
    assertConfigSections(next);
    this.config = next;
    for (const key of changed) this.events.configChanged(key);
    if (partial.data !== undefined) {
      this.rangeAnimation?.clear();
      this.candleAnimation?.clear();
      this.store.setData(this.config.data.slice(), true);
      this.events.dataLoaded('set', this.store.length);
      this.indicatorCache.clear();
    }
    if (partial.data !== undefined || partial.timeScale !== undefined) {
      this.timeSlots.sync(this.store.raw(), this.config.timeScale, partial.data !== undefined ? 'data' : 'config');
    }
    if (partial.indicators !== undefined) this.normalizeConfiguredIndicators();
    if (partial.drawings !== undefined && this.selectedId !== null && this.getDrawing(this.selectedId) === undefined) {
      this.selectedId = null;
    }
    if (partial.inlineBook !== undefined) this.syncInlineBook();
    if (partial.heatmap !== undefined) this.syncHeatmap();
    this.render();
  }

  /** Groups synchronous updates into one redraw, including nested batches. */
  batch<T>(update: () => T): T {
    this.batchDepth++;
    let updated = false;
    try {
      const result = update();
      updated = true;
      return result;
    } finally {
      this.batchDepth--;
      if (this.batchDepth === 0) {
        try {
          if (this.pendingRender) this.render();
          else if (this.pendingCrosshair) this.renderCrosshair();
          this.events.flush();
        } catch (error) {
          if (updated) throw error; // never mask the batch's own error
        }
      }
    }
  }

  /**
   * Calls `listener` after each render that moves the visible bar range:
   * scrolling, zooming, resizing, data growth or a layout-affecting config
   * change. Pointer-only repaints never emit. Returns an unsubscribe function.
   */
  subscribeVisibleRangeChange(listener: (event: VisibleRangeChangeEvent) => void): () => void {
    return this.events.subscribeVisibleRangeChange(listener);
  }

  /**
   * Calls `listener` when {@link setCrosshair}/{@link clearCrosshair} change
   * the crosshair, and when a render changes the bar or price under a still
   * pointer (scrolling, zooming, rescaling, new or replaced candles). Returns
   * an unsubscribe function.
   */
  subscribeCrosshairMove(listener: (event: CrosshairMoveEvent) => void): () => void {
    return this.events.subscribeCrosshairMove(listener);
  }

  /** Calls `listener` after {@link setData}, {@link appendData}, {@link prependData} or new `data` in {@link updateConfig} have rendered. Returns an unsubscribe function. */
  subscribeDataLoad(listener: (event: DataLoadEvent) => void): () => void {
    return this.events.subscribeDataLoad(listener);
  }

  /**
   * Calls `listener` after each render that changed the canvas size, the
   * main plot's bounds (price-axis side, width or visibility, sub-panes, the
   * time axis) or the config (every {@link updateConfig}). Pointer-only
   * repaints never emit. Returns an unsubscribe function.
   */
  subscribeLayoutChange(listener: (event: LayoutChangeEvent) => void): () => void {
    return this.events.subscribeLayoutChange(listener);
  }

  /**
   * Calls `listener` after the render that follows a config change, with the
   * top-level sections written since the last delivery: the keys of an
   * {@link updateConfig} partial, `'indicators'` after {@link addIndicator},
   * {@link updateIndicator} or {@link removeIndicator}, and `'drawings'` after
   * a drawing edit (including index-based points {@link prependData} moves).
   * Values are not compared: a same-value write still names its section, and
   * only calls with nothing to act on (an unknown id) are skipped. A batch
   * delivers one event for all of its changes; nothing is recorded while no
   * one listens. Returns an unsubscribe function.
   */
  subscribeConfigChange(listener: (event: ConfigChangeEvent) => void): () => void {
    return this.events.subscribeConfigChange(listener);
  }

  /** Delivers pending events, unless a batch will deliver them when it flushes. */
  private emitEvents(): void {
    if (this.batchDepth === 0) this.events.flush();
  }

  /** Attaches the drawing geometry/render/hit runtime (used when loading `@bloxwap/chart/drawings` lazily). */
  attachDrawingRuntime(runtime: DrawingRuntime): void {
    this.drawingRuntime = runtime;
  }

  /** Attaches the indicator styling/render/hit runtime (used when loading `@bloxwap/chart/indicators` lazily). */
  attachIndicatorRuntime(runtime: IndicatorRuntime): void {
    this.indicatorRuntime = runtime;
  }

  private renderHooks(): RenderHooks {
    return {
      ...(this.indicatorRuntime !== undefined ? { drawIndicator: this.indicatorRuntime.drawIndicator } : {}),
      ...(this.drawingRuntime !== undefined ? { drawDrawings: this.drawingRuntime.drawDrawings } : {}),
    };
  }

  private ensureDrawingRuntime(): void {
    if (this.drawingRuntimeLoading) return;
    this.drawingRuntimeLoading = true;
    void import('../drawings/runtime.js').then(({ DRAWING_RUNTIME }) => {
      this.drawingRuntimeLoading = false;
      this.drawingRuntime = DRAWING_RUNTIME;
      if (!this.destroyed && (this.config.drawings.length > 0 || this.draft !== null)) this.render();
    });
  }

  private ensureIndicatorRuntime(): void {
    if (this.indicatorRuntimeLoading) return;
    this.indicatorRuntimeLoading = true;
    void import('../indicators/runtime.js').then(({ INDICATOR_RUNTIME }) => {
      this.indicatorRuntimeLoading = false;
      this.indicatorRuntime = INDICATOR_RUNTIME;
      if (!this.destroyed && this.config.indicators.length > 0) {
        this.normalizeConfiguredIndicators();
        this.render();
      }
    });
  }

  private ensureBuiltinSeries(): void {
    if (this.seriesBuiltinsLoading) return;
    this.seriesBuiltinsLoading = true;
    void import('../series/registry.js').then(({ SERIES_RENDERERS }) => {
      this.seriesBuiltinsLoading = false;
      for (const [type, fn] of Object.entries(SERIES_RENDERERS)) {
        if (!this.seriesRenderers.has(type)) this.seriesRenderers.register(type, fn);
      }
      if (!this.destroyed) this.render();
    });
  }

  private ensureHeikinAshi(): void {
    if (this.heikinAshiLoading) return;
    this.heikinAshiLoading = true;
    void import('../series/heikin-ashi.js').then(({ HeikinAshiCache: Cache, heikinAshiLive: live }) => {
      this.heikinAshiLoading = false;
      this.heikinAshiRuntime = { createCache: () => new Cache(), live };
      this.heikinAshi = this.heikinAshiRuntime.createCache();
      if (!this.destroyed && this.config.series.type === 'heikin-ashi') this.render();
    });
  }

  /** Clamps configured indicator params to each definition's declared inputs. */
  private normalizeConfiguredIndicators(): void {
    const rt = this.indicatorRuntime;
    if (rt === undefined) {
      if (this.config.indicators.length > 0) this.ensureIndicatorRuntime();
      return;
    }
    for (const ind of this.config.indicators) {
      const def = this.indicators.get(ind.name);
      if (def !== undefined) ind.params = rt.normalizeIndicatorParams(def, ind.params);
    }
  }

  /** Rejects duplicate ids and indicator ids that share the pane namespace. */
  private assertConfigIds(): void {
    this.assertIndicatorList(this.config.indicators);
    this.assertDrawingList(this.config.drawings);
  }

  private assertNewIndicatorId(id: string): void {
    if (id === 'main' || this.customPanes.has(id)) fail(`indicator id "${id}" collides with a pane`);
    if (this.config.indicators.some((ind) => ind.id === id)) fail(`duplicate indicator "${id}"`);
  }

  private assertIndicatorList(indicators: readonly { id?: string }[]): void {
    if (!Array.isArray(indicators)) fail('invalid indicators config');
    const seen = new Set<string>();
    for (const ind of indicators) {
      if (ind == null || typeof ind !== 'object') fail('invalid indicators config');
      const id = ind.id ?? '';
      if (id === 'main' || this.customPanes.has(id)) fail(`indicator id "${id}" collides with a pane`);
      if (seen.has(id)) fail(`duplicate indicator "${id}"`);
      seen.add(id);
    }
  }

  private assertDrawingList(drawings: readonly { id?: string; name?: string; points?: readonly { index?: number; price?: number }[] }[]): void {
    if (!Array.isArray(drawings)) fail('invalid drawings config');
    const seen = new Set<string>();
    for (const drawing of drawings) {
      if (drawing == null || typeof drawing !== 'object') fail('invalid drawings config');
      if (drawing.points !== undefined && !Array.isArray(drawing.points)) fail('invalid drawings config');
      const id = drawing.id ?? '';
      if (seen.has(id)) fail(`duplicate drawing "${id}"`);
      seen.add(id);
      const points = drawing.points ?? [];
      const def = drawing.name === undefined ? undefined : this.drawings.get(drawing.name);
      if (def !== undefined) assertDrawingPoints(def.name, def.minPoints, points);
      else for (const point of points) assertFinitePoint(point);
    }
  }

  /**
   * Adds an indicator instance. Returns its id.
   *
   * @throws When `name` is not registered.
   */
  addIndicator(input: AddIndicatorInput): string {
    const def = this.indicators.get(input.name);
    if (def === undefined) fail(`unknown indicator "${input.name}"`);
    const id = input.id ?? `ind-${++this.indicatorSeq}`;
    this.assertNewIndicatorId(id);
    const rt = this.indicatorRuntime;
    const rawParams = { ...def.defaultParams, ...input.params };
    const cfg: IndicatorConfig = {
      id,
      name: def.name,
      params: rt !== undefined ? rt.normalizeIndicatorParams(def, rawParams) : rawParams,
      pane: input.pane ?? def.defaultPane,
      colors: input.colors ?? [...def.defaultColors],
      visible: input.visible ?? true,
      lineWidths: [...(input.lineWidths ?? [])],
      hiddenLines: [...(input.hiddenLines ?? [])],
    };
    this.config.indicators.push(cfg);
    if (rt === undefined) this.ensureIndicatorRuntime();
    this.events.configChanged('indicators');
    this.render();
    return cfg.id;
  }

  /** The indicator with `id`, if any, with defaulted styling fields filled in. */
  getIndicator(id: string): ResolvedIndicatorConfig | undefined {
    const cfg = this.config.indicators.find((c) => c.id === id);
    if (cfg === undefined) return undefined;
    if (this.indicatorRuntime !== undefined) return this.indicatorRuntime.normalizeIndicatorConfig(cfg);
    return { ...cfg, lineWidths: [...(cfg.lineWidths ?? [])], hiddenLines: [...(cfg.hiddenLines ?? [])] };
  }

  /**
   * Applies `patch` to an indicator (params merge per key; arrays replace)
   * and re-renders; returns whether it existed. Only changed params/colors
   * recompute; widths, hidden plots, pane and visibility just repaint.
   */
  updateIndicator(id: string, patch: IndicatorPatch): boolean {
    const cfg = this.getIndicator(id);
    if (cfg === undefined) return false;
    const rt = this.indicatorRuntime;
    if (rt !== undefined) {
      rt.applyIndicatorPatch(cfg, patch);
      const def = this.indicators.get(cfg.name);
      if (def !== undefined) cfg.params = rt.normalizeIndicatorParams(def, cfg.params);
    } else {
      if (patch.params !== undefined) cfg.params = { ...cfg.params, ...patch.params };
      if (patch.colors !== undefined) cfg.colors = [...patch.colors];
      if (patch.visible !== undefined) cfg.visible = patch.visible;
      if (patch.pane !== undefined) cfg.pane = patch.pane;
      if (patch.lineWidths !== undefined) cfg.lineWidths = [...patch.lineWidths];
      if (patch.hiddenLines !== undefined) cfg.hiddenLines = [...patch.hiddenLines];
      this.ensureIndicatorRuntime();
    }
    this.events.configChanged('indicators');
    this.render();
    return true;
  }

  /** Removes an indicator by id; returns whether it existed. */
  removeIndicator(id: string): boolean {
    const idx = this.config.indicators.findIndex((c) => c.id === id);
    if (idx < 0) return false;
    this.config.indicators.splice(idx, 1);
    this.events.configChanged('indicators');
    this.render();
    return true;
  }

  /**
   * Registers a custom main-series draw pass under `type` (replacing any
   * previous registration), selectable via `series: { type }`, and re-renders.
   */
  registerSeries(type: string, drawFn: SeriesDrawFn): void {
    this.seriesRenderers.register(type, drawFn);
    this.render();
  }

  /**
   * Adds a host pane and returns its handle. A `'stacked'` pane (the default)
   * takes a weighted slice of the plot height between the main pane and the
   * indicator sub-panes; `'left'`/`'right'` dock a full-height strip at that
   * canvas edge, shrinking the plot (e.g. a depth panel right of the chart).
   * Attach primitives to the handle to paint the pane.
   *
   * @throws When `id` names an existing host pane.
   */
  addPane(options: CustomPaneOptions = {}): PaneApi {
    const validWeight = (w: number): number => (Number.isFinite(w) && w > 0 ? w : 1);
    const validWidth = (w: number): number => (Number.isFinite(w) ? Math.max(0, w) : DEFAULT_DOCK_WIDTH);
    const state: CustomPaneState = {
      id: options.id ?? `pane-${++this.paneSeq}`,
      placement: options.placement ?? 'stacked',
      weight: validWeight(options.weight ?? 1),
      width: validWidth(options.width ?? DEFAULT_DOCK_WIDTH),
      sharePriceScale: options.sharePriceScale ?? false,
      autoscale: options.autoscale,
      primitives: [],
      split: null,
    };
    if (state.id === 'main' || this.config.indicators.some((ind) => ind.id === state.id)) {
      fail(`pane id "${state.id}" collides with a pane`);
    }
    if (this.customPanes.has(state.id)) fail(`duplicate pane "${state.id}"`);
    this.customPanes.set(state.id, state);
    this.render();
    const chart = this;
    return {
      id: state.id,
      attachPrimitive(primitive) {
        state.primitives.push(primitive);
        state.split = null;
        chart.render();
        return chart.primitiveHandle(state.primitives, primitive, () => { state.split = null; });
      },
      setWeight(weight) {
        state.weight = validWeight(weight);
        chart.render();
      },
      setWidth(width) {
        state.width = validWidth(width);
        chart.render();
      },
      remove() {
        chart.removePane(state.id);
      },
    };
  }

  /** Removes a host pane added via {@link addPane}; returns whether it existed. */
  removePane(id: string): boolean {
    const removed = this.customPanes.delete(id);
    if (removed) this.render();
    return removed;
  }

  /** Attaches a custom draw pass to the main pane and re-renders. */
  attachPrimitive(primitive: PanePrimitive): PanePrimitiveHandle {
    this.mainPrimitives.push(primitive);
    this.mainSplit = null;
    this.render();
    return this.primitiveHandle(this.mainPrimitives, primitive, () => { this.mainSplit = null; });
  }

  private primitiveHandle(list: PanePrimitive[], primitive: PanePrimitive, onChange: () => void): PanePrimitiveHandle {
    return {
      detach: () => {
        const index = list.indexOf(primitive);
        if (index >= 0) {
          list.splice(index, 1);
          onChange();
          this.render();
        }
      },
      requestUpdate: () => this.render(),
    };
  }

  /** A host pane's price scale: the shared main range or its own autoscale (0–1 fallback). */
  private customPaneScale(
    state: CustomPaneState,
    height: number,
    range: VisibleRange,
    candles: readonly Candle[],
    shared: PriceScale | null,
  ): PriceScale {
    const scale = new PriceScale();
    scale.height = height;
    if (shared !== null) {
      scale.mode = shared.mode;
      scale.inverted = shared.inverted;
      scale.basePrice = shared.basePrice;
      scale.topMargin = shared.topMargin;
      scale.bottomMargin = shared.bottomMargin;
      scale.setRange(shared.minPrice, shared.maxPrice);
    } else {
      const mm = state.autoscale?.(range, candles) ?? null;
      scale.setRange(mm?.min ?? 0, mm?.max ?? 1);
    }
    return scale;
  }

  /**
   * Adds a drawing instance. Returns its id. Points pass through the
   * model's `normalize` hook (e.g. positions gain a default stop).
   *
   * @throws When `name` is not registered.
   */
  addDrawing(input: AddDrawingInput): string {
    const def = this.requireDrawing(input.name);
    assertDrawingPoints(def.name, def.minPoints, input.points);
    const id = input.id ?? `drw-${++this.drawingSeq}`;
    if (this.config.drawings.some((drawing) => drawing.id === id)) fail(`duplicate drawing "${id}"`);
    const cfg: DrawingConfig = {
      id,
      name: def.name,
      points: def.normalize !== undefined ? def.normalize(input.points) : input.points,
      color: input.color ?? DEFAULT_DRAWING_COLOR,
      lineWidth: input.lineWidth ?? 1,
      lineStyle: input.lineStyle ?? 'solid',
      text: input.text ?? '',
      image: input.image ?? null,
      locked: input.locked ?? false,
      visible: input.visible ?? true,
    };
    this.config.drawings.push(cfg);
    this.events.configChanged('drawings');
    this.render();
    return cfg.id;
  }

  /** The drawing with `id`, if any. */
  getDrawing(id: string): DrawingConfig | undefined {
    return this.config.drawings.find((c) => c.id === id);
  }

  /** Applies `patch` to a drawing; returns whether it existed. */
  updateDrawing(id: string, patch: DrawingPatch): boolean {
    const cfg = this.getDrawing(id);
    if (cfg === undefined) return false;
    if (patch.points !== undefined) {
      const def = this.drawings.get(cfg.name);
      if (def !== undefined) assertDrawingPoints(def.name, def.minPoints, patch.points);
      else for (const point of patch.points) assertFinitePoint(point);
    }
    Object.assign(cfg, patch);
    this.events.configChanged('drawings');
    this.render();
    return true;
  }

  /** Removes a drawing by id; returns whether it existed. */
  removeDrawing(id: string): boolean {
    const idx = this.config.drawings.findIndex((c) => c.id === id);
    if (idx < 0) return false;
    this.config.drawings.splice(idx, 1);
    this.events.configChanged('drawings');
    // Batched eraser samples must stop hitting a removed drawing before the
    // next paint, including when another drawing lies underneath it.
    this.lastGeometry = this.lastGeometry.filter((g) => g.id !== id);
    if (this.selectedId === id) this.selectedId = null;
    this.render();
    return true;
  }

  /** Removes every drawing; returns how many were removed. */
  clearDrawings(): number {
    const n = this.config.drawings.length;
    this.config.drawings.length = 0;
    this.lastGeometry = [];
    this.selectedId = null;
    if (n > 0) {
      this.events.configChanged('drawings');
      this.render();
    }
    return n;
  }

  /** Hides (or re-shows) all drawings without touching their own `visible` flags. */
  setDrawingsHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.render();
  }

  /** Whether all drawings are hidden via {@link setDrawingsHidden}. */
  get drawingsHidden(): boolean {
    return this.hidden;
  }

  /** Shows an in-progress drawing (with handles), or clears it with `null`. */
  setDraft(draft: DrawingDraft | null): void {
    if (draft !== null) {
      for (const point of draft.points) assertFinitePoint(point);
    }
    this.draft = draft;
    this.render();
  }

  /** Selects a drawing (its handles are painted) or clears the selection. */
  selectDrawing(id: string | null): void {
    this.selectedId = id !== null && this.getDrawing(id) !== undefined ? id : null;
    this.render();
  }

  /** Currently selected drawing id. */
  get selectedDrawing(): string | null {
    return this.selectedId;
  }

  /**
   * Topmost visible drawing under `(x, y)` (CSS px), or `null`. The drawing
   * `prefer` names (e.g. the selected one) wins wherever it is hit, even
   * under another.
   */
  drawingAt(x: number, y: number, tolerance = 6, prefer: string | null = null): string | null {
    const rt = this.drawingRuntime;
    if (rt === undefined) return null;
    x -= this.plotLeft;
    const width = this.plotWidth;
    // The main pane starts at y = 0, so pointer and pane coordinates coincide.
    const hit = (g: { primitives: readonly DrawPrimitive[]; bounds: PrimitiveBounds | null }): boolean => {
      const b = g.bounds ?? (g.bounds = rt.primitivesBounds(g.primitives, width));
      if (x < b.minX - tolerance || x > b.maxX + tolerance || y < b.minY - tolerance || y > b.maxY + tolerance) return false;
      const prims = g.primitives;
      for (let i = 0; i < prims.length; i++) if (rt.hitTest(prims[i]!, x, y, tolerance, width)) return true;
      return false;
    };
    if (prefer !== null) {
      for (let i = 0; i < this.lastGeometry.length; i++) {
        const g = this.lastGeometry[i]!;
        if (g.id === prefer && hit(g)) return prefer;
      }
    }
    for (let i = this.lastGeometry.length - 1; i >= 0; i--) {
      if (hit(this.lastGeometry[i]!)) return this.lastGeometry[i]!.id;
    }
    return null;
  }

  /**
   * Nearest visible indicator plot within `tolerance` px of `(x, y)` (CSS px)
   * in the last frame (ties go to the topmost) — lines, steps, dots and
   * histogram bars of main-pane overlays and sub-panes — or `null`. Hidden
   * plots and the price axis never hit.
   */
  indicatorAt(x: number, y: number, tolerance = 6): IndicatorHit | null {
    const rt = this.indicatorRuntime;
    return this.lastView === null || rt === undefined ? null : rt.hitIndicators(this.lastView, this.plotLeft, this.lastIndicators, this.config.indicators, x, y, tolerance);
  }

  /**
   * The pane under canvas `y` (CSS px) in the last frame: `'main'`, the id of
   * the indicator owning a sub-pane, or null below the panes (the time axis)
   * and before the first frame. A shared edge belongs to the upper pane.
   */
  paneAt(y: number): string | null {
    return this.lastView?.panes.find((p) => y >= p.layout.y && y <= p.layout.y + p.layout.height)?.layout.id ?? null;
  }

  /**
   * TradingView's "Reset chart view": restores the initial bar spacing,
   * scrolls to the latest bar, turns price autoscale back on and re-captures
   * a locked price-to-bar ratio, then renders (range listeners fire).
   */
  resetScale(): void {
    this.timeScale.barSpacing = this.initialBarSpacing;
    this.timeScale.scrollOffset = 0;
    this.lockedRatio = null;
    this.updateConfig({ priceAxis: { autoScale: true } });
  }

  /** Index of the selected drawing's anchor under `(x, y)`, or -1. */
  handleAt(x: number, y: number, tolerance = 8): number {
    const cfg = this.selectedId === null ? undefined : this.getDrawing(this.selectedId);
    if (cfg === undefined) return -1;
    const anchored = this.requireDrawing(cfg.name).anchored === true;
    return cfg.points.findIndex((p) => {
      const h = this.pointToPixel(p, anchored);
      return Math.hypot(h.x - x, h.y - y) <= tolerance;
    });
  }

  /**
   * Converts a pixel to a drawing point: data coordinates, or screen
   * fractions for anchored models (`name` given and `anchored`).
   */
  pointFromPixel(x: number, y: number, name?: string): DrawingPoint {
    const anchored = name !== undefined && this.drawings.get(name)?.anchored === true;
    if (anchored) {
      return { index: this.plotWidth > 0 ? (x - this.plotLeft) / this.plotWidth : 0, price: this.mainHeight > 0 ? y / this.mainHeight : 0 };
    }
    return { index: this.scale.xToIndex(x), price: this.scale.yToPrice(y) };
  }

  /**
   * Data point for a pointer at `(x, y)` with magnet snapping: the index
   * rounds to the nearest bar and the price snaps to that bar's nearest
   * open/high/low/close as displayed (Heikin Ashi values for `'heikin-ashi'`)
   * — always (`'strong'`) or within {@link WEAK_MAGNET_PX} (`'weak'`).
   */
  snapPoint(x: number, y: number, magnet: MagnetMode): DrawingPoint {
    const raw = this.pointFromPixel(x, y);
    if (magnet === 'off' || this.store.length === 0 || !Number.isFinite(raw.index) || !Number.isFinite(raw.price)) return raw;
    const index = Math.min(this.store.length - 1, Math.max(0, Math.round(raw.index)));
    const c = this.displayCandles()[index]!;
    let best = c.close;
    for (const v of [c.open, c.high, c.low]) {
      if (Math.abs(v - raw.price) < Math.abs(best - raw.price)) best = v;
    }
    if (magnet === 'weak' && Math.abs(this.scale.priceToY(best) - y) > WEAK_MAGNET_PX) {
      return { index: Math.round(raw.index), price: raw.price };
    }
    return { index, price: best };
  }

  /** Moves anchor `pointIndex` of a drawing to `point` (see {@link pointFromPixel}/{@link snapPoint}). */
  moveDrawingPoint(id: string, pointIndex: number, point: DrawingPoint): boolean {
    const cfg = this.getDrawing(id);
    if (cfg === undefined || pointIndex < 0 || pointIndex >= cfg.points.length) return false;
    assertFinitePoint(point);
    cfg.points = cfg.points.map((p, i) => (i === pointIndex ? point : p));
    this.events.configChanged('drawings');
    this.render();
    return true;
  }

  /** Translates a whole drawing by a pixel delta. */
  translateDrawing(id: string, dx: number, dy: number): boolean {
    const cfg = this.getDrawing(id);
    if (cfg === undefined || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    const anchored = this.requireDrawing(cfg.name).anchored === true;
    const nextPoints = cfg.points.map((p) => {
      const at = this.pointToPixel(p, anchored);
      return this.pointFromPixel(at.x + dx, at.y + dy, anchored ? cfg.name : undefined);
    });
    if (nextPoints.some((p) => !(Number.isFinite(p.index) && Number.isFinite(p.price)))) return false;
    cfg.points = nextPoints;
    this.events.configChanged('drawings');
    this.render();
    return true;
  }

  private pointToPixel(p: DrawingPoint, anchored: boolean): { x: number; y: number } {
    if (anchored) return { x: this.plotLeft + p.index * this.plotWidth, y: p.price * this.mainHeight };
    return { x: this.scale.indexToX(p.index), y: this.scale.priceToY(p.price) };
  }

  private requireDrawing(name: string): DrawingDef {
    const def = this.drawings.get(name);
    if (def === undefined) fail(`unknown drawing "${name}"`);
    return def;
  }

  /**
   * Resizes the chart and re-renders. `width`/`height` are CSS pixels; the
   * canvas backing store is set to `round(size × pixelRatio)` and all drawing
   * is scaled by `pixelRatio`, so text stays crisp on HiDPI displays.
   *
   * When `pixelRatio` is omitted the currently stored ratio is kept; passing
   * it explicitly (including `1`) updates it. A non-positive or non-finite
   * ratio, or a non-finite or negative size, throws and leaves the canvas as it is.
   */
  resize(width: number, height: number, pixelRatio?: number): void {
    const ratio = pixelRatio ?? this.pixelRatio;
    if (!(ratio > 0 && Number.isFinite(ratio))) fail(`invalid pixelRatio ${ratio}`);
    assertLayoutLength(width, 'chart width');
    assertLayoutLength(height, 'chart height');
    const backingWidth = Math.round(width * ratio);
    const backingHeight = Math.round(height * ratio);
    assertLayoutLength(backingWidth, 'chart width');
    assertLayoutLength(backingHeight, 'chart height');
    if (this.pixelRatio === ratio && this.canvas.width === backingWidth && this.canvas.height === backingHeight) return;
    this.pixelRatio = ratio;
    if (this.canvas.width !== backingWidth) this.canvas.width = backingWidth;
    if (this.canvas.height !== backingHeight) this.canvas.height = backingHeight;
    this.render();
  }

  /** Programmatic zoom/scroll control and pixel↔data conversion. */
  readonly scale: ScaleApi = {
    scrollBy: (bars) => {
      this.timeScale.scroll(bars, this.store.length);
      this.render();
    },
    scrollTo: (index) => {
      this.timeScale.scrollTo(index, this.store.length);
      this.render();
    },
    zoom: (factor, anchorX) => {
      if (this.timeScale.zoom(factor, this.store.length, anchorX === undefined ? undefined : anchorX - this.plotLeft)) this.render();
    },
    visibleRange: () => this.timeScale.visibleRange(this.store.length),
    zoomToRange: (from, to) => {
      this.timeScale.fitRange(from, to, this.store.length);
      this.render();
    },
    xToIndex: (x) => this.timeScale.xToFloatIndex(x - this.plotLeft, this.store.length),
    indexToX: (index) => this.plotLeft + this.timeScale.indexToX(index, this.store.length),
    yToPrice: (y) => (this.mainPriceScale === null ? NaN : this.mainPriceScale.yToPrice(y)),
    priceToY: (price) => (this.mainPriceScale === null ? NaN : this.mainPriceScale.priceToY(price)),
    scrollPrice: (dy) => {
      const scale = this.mainPriceScale;
      if (scale === null || scale.height <= 0 || dy === 0) return;
      // Shift in scale units so log and percent axes pan evenly; the next render keeps the range while autoscale is off.
      const lo = scale.toScale(scale.minPrice), hi = scale.toScale(scale.maxPrice);
      const shift = (hi - lo) * dy / (scale.height * (1 - scale.topMargin - scale.bottomMargin)) * (scale.inverted ? -1 : 1);
      scale.setRange(scale.fromScale(lo + shift), scale.fromScale(hi + shift));
      if (this.config.priceAxis.autoScale) this.updateConfig({ priceAxis: { autoScale: false } });
      else this.render();
    },
    priceToBarRatio: () => {
      const scale = this.mainPriceScale;
      if (scale === null || scale.height <= 0) return 1;
      return Math.abs(scale.toScale(scale.maxPrice) - scale.toScale(scale.minPrice)) * this.timeScale.barSpacing /
        (scale.height * (1 - scale.topMargin - scale.bottomMargin));
    },
    barSpacing: () => this.timeScale.barSpacing,
    visibleSlots: () => this.timeScale.visibleSlots(this.store.length),
  };

  private readonly priceLineState = new PriceLineState(() => this.render(), LINE_STYLE_DASH);

  /** Main-series bars as displayed (Heikin Ashi bars for `'heikin-ashi'`), index-aligned with the store. */
  private displayCandles(): readonly Candle[] {
    if (this.config.series.type === 'heikin-ashi') {
      if (this.heikinAshi !== null) return this.heikinAshi.display(this.store.raw(), this.config.series.type);
      this.ensureHeikinAshi();
    }
    return this.store.raw();
  }

  /** Main-series price lines and markers (`createPriceLine`, `setMarkers`); not drawings. */
  readonly series: SeriesApi = this.priceLineState.api;

  /** Moves the crosshair (host wires pointer events to this). */
  setCrosshair(x: number, y: number): void {
    if (this.crosshair.active && this.crosshair.x === x && this.crosshair.y === y) return;
    this.crosshair.update(x, y);
    this.renderCrosshair();
    this.emitEvents();
  }

  /** Hides the crosshair. */
  clearCrosshair(): void {
    if (!this.crosshair.active) return;
    this.crosshair.clear();
    this.renderCrosshair();
    this.emitEvents();
  }

  private renderCrosshair(): void {
    if (this.destroyed) return;
    if (this.batchDepth > 0) {
      this.pendingCrosshair = true;
      return;
    }
    this.pendingCrosshair = false;
    const view = this.lastView;
    if (view === null ||
        view.canvasWidth !== this.canvas.width / this.pixelRatio ||
        view.canvasHeight !== this.canvas.height / this.pixelRatio) {
      this.render();
      return;
    }
    const ctx = this.canvas.getContext('2d');
    if (ctx === null) return;
    const current = { ...view, crosshair: { active: this.crosshair.active, x: this.crosshair.x, y: this.crosshair.y } };
    if (this.useCrosshairCache && this.canvas.width > 0 && this.canvas.height > 0 && this.canvas.ownerDocument?.createElement && parseColor(view.config.theme.background)?.a === 1) {
      if (this.crosshairCanvas === null) {
        this.crosshairCanvas = this.canvas.ownerDocument.createElement('canvas');
        this.crosshairCanvas.addEventListener?.('contextrestored', this.invalidateCrosshair);
      }
      const cache = this.crosshairCanvas;
      if (cache.width !== this.canvas.width) cache.width = this.canvas.width;
      if (cache.height !== this.canvas.height) cache.height = this.canvas.height;
      const cachedContext = cache.getContext('2d', ctx.getContextAttributes?.());
      if (cachedContext !== null && cachedContext.isContextLost?.() !== true) {
        if (this.crosshairView !== view) {
          // A pointer's first frame after an invalidation prepares the static
          // image. Panning and streaming never pay for this extra canvas.
          renderChartCore(cachedContext, view, false, this.renderHooks());
          this.crosshairView = view;
        }
        ctx.drawImage(cache, 0, 0, this.canvas.width, this.canvas.height);
        renderOverlay(ctx, current);
        return;
      }
    }
    renderChartCore(ctx, current, true, this.renderHooks());
  }

  /** Current time in ms from the injected {@link CreateChartOptions.now} clock. */
  now(): number {
    return this.clock();
  }

  /** True once {@link destroy} has run. */
  isDestroyed(): boolean {
    return this.destroyed;
  }

  /**
   * Repaints only the overlay (status line, countdown, crosshair) over the
   * cached static layers, without recomputing indicators. Drive it from a
   * timer, e.g. `startCountdownTicker` from `@bloxwap/chart/ui`.
   */
  refreshOverlay(): void {
    this.renderCrosshair();
  }

  /**
   * Renders the current view into a new canvas created through the injected
   * `ChartDocument`, else the container's `ownerDocument`. Overrides apply to
   * the snapshot only; the crosshair is excluded unless requested.
   *
   * @throws When the chart is destroyed, has no 2D context, or has no document.
   */
  takeScreenshot(options: SnapshotOptions = {}): ChartCanvas {
    const rt = this.snapshotRuntime;
    if (rt === undefined) {
      fail('takeScreenshot requires snapshotRuntime (use createChart, pass registries.snapshotRuntime, or await toBlob())');
    }
    const cached = this.lastView;
    if (cached === null ||
        cached.canvasWidth !== this.canvas.width / this.pixelRatio ||
        cached.canvasHeight !== this.canvas.height / this.pixelRatio) {
      this.render(); // a no-op once destroyed
    }
    // Checked after the render: its event listeners may have destroyed the chart.
    if (this.destroyed) fail('cannot take a screenshot of a destroyed chart');
    const view = this.lastView;
    const ctx = this.canvas.getContext('2d');
    if (view === null || ctx === null) fail('cannot take a screenshot without a 2D context');
    return rt.renderSnapshot(
      { ...view, crosshair: { active: this.crosshair.active, x: this.crosshair.x, y: this.crosshair.y } },
      (width, height) => rt.createSnapshotCanvas(this.canvas, this.snapshotDocument, width, height),
      options,
      ctx.getContextAttributes?.(),
    );
  }

  /** Encodes a {@link takeScreenshot} via `canvas.toBlob`; rejects when unsupported or empty. */
  async toBlob(options: SnapshotImageOptions = {}): Promise<SnapshotBlob> {
    if (this.snapshotRuntime === undefined) {
      const { SNAPSHOT_RUNTIME } = await import('./snapshot.js');
      this.snapshotRuntime = SNAPSHOT_RUNTIME;
    }
    return this.snapshotRuntime.snapshotToBlob(this.takeScreenshot(options), options);
  }

  /**
   * Encodes a {@link takeScreenshot} as a data URL.
   *
   * @throws When the canvas cannot encode, or as {@link takeScreenshot}.
   */
  toDataURL(options: SnapshotImageOptions = {}): string {
    const rt = this.snapshotRuntime;
    if (rt === undefined) {
      fail('toDataURL requires snapshotRuntime (use createChart, pass registries.snapshotRuntime, or await toBlob())');
    }
    return rt.snapshotToDataURL(this.takeScreenshot(options), options);
  }

  /** Tears down the chart; further renders become no-ops. */
  destroy(): void {
    this.destroyed = true;
    this.inlineBook?.remove();
    this.inlineBook = null;
    this.heatmap?.remove();
    this.heatmap = null;
    this.events.dispose();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.indicatorPresence?.destroy();
    this.rangeAnimation?.clear();
    this.candleAnimation?.clear();
    this.store.clear();
    this.depthBook = null;
    this.indicatorCache.clear();
    this.heikinAshi?.clear();
    this.customPanes.clear();
    this.mainPrimitives.length = 0;
    this.mainSplit = null;
    this.lastView = null;
    this.crosshairView = null;
    if (this.crosshairCanvas !== null) {
      this.crosshairCanvas.removeEventListener?.('contextrestored', this.invalidateCrosshair);
      this.crosshairCanvas.width = this.crosshairCanvas.height = 0;
      this.crosshairCanvas = null;
    }
    this.lastGeometry = [];
    this.lastIndicators = [];
    this.priceLineState.destroy();
    this.glBackend?.dispose();
    this.glBackend = null;
  }

  /**
   * The effective render backend: `'webgl2'` only once a WebGL2 context was
   * actually acquired (see {@link CreateChartOptions.renderer}), else `'canvas2d'`.
   */
  get renderBackend(): RenderBackend {
    return this.glBackend !== null ? 'webgl2' : 'canvas2d';
  }

  /**
   * Lazily builds the WebGL2 backend on an offscreen canvas from the injected
   * DOM (the host canvas's `ownerDocument`, else the injected `ChartDocument`).
   * Any failure is permanent for the chart's lifetime: the 2D path is kept.
   */
  private acquireGL(): GLBackend | null {
    if (this.glBackend !== null || this.glFailed || !this.preferGL) return this.glBackend;
    if (this.glBackendFactory === undefined) {
      if (!this.glBackendLoading) {
        this.glBackendLoading = true;
        void import('../render/gl/backend.js').then(({ GLBackend: GL }) => {
          this.glBackendLoading = false;
          this.glBackendFactory = GL.create;
          if (!this.destroyed) this.render();
        });
      }
      return null;
    }
    const ownerDocument = this.canvas.ownerDocument;
    const glCanvas = ownerDocument?.createElement !== undefined
      ? ownerDocument.createElement('canvas')
      : this.snapshotDocument?.createCanvas(this.canvas.width, this.canvas.height);
    const backend = glCanvas !== undefined ? this.glBackendFactory(glCanvas, () => ownerDocument?.createElement !== undefined
      ? ownerDocument.createElement('canvas') : this.snapshotDocument!.createCanvas(1, 1)) : null;
    if (backend === null) {
      this.glFailed = true;
      return null;
    }
    this.glBackend = backend;
    return backend;
  }

  /** Full redraw. No-op after {@link destroy} or when no 2D context exists. */
  render(): void {
    if (this.destroyed) return;
    if (this.batchDepth > 0) {
      this.pendingRender = true;
      return;
    }
    this.pendingRender = false;
    this.pendingCrosshair = false;
    this.lastView = null;
    this.crosshairView = null;
    const ctx = this.canvas.getContext('2d');
    if (ctx === null) {
      this.events.flush();
      return;
    }

    const cfg = this.config;
    const cssWidth = this.canvas.width / this.pixelRatio;
    const cssHeight = this.canvas.height / this.pixelRatio;
    let axisWidth = cfg.priceAxis.visible ? cfg.priceAxis.width : 0;
    if (cfg.priceAxis.visible && cfg.priceAxis.precision !== null) {
      const magnitude = Math.max(Math.abs(this.store.last()?.high ?? 0), Math.abs(this.mainPriceScale?.minPrice ?? 0), Math.abs(this.mainPriceScale?.maxPrice ?? 0));
      const sample = magnitude.toFixed(Math.max(0, Math.min(12, Math.round(cfg.priceAxis.precision))));
      ctx.save();
      ctx.font = scaleFont(cfg.theme);
      axisWidth = Math.max(axisWidth, Math.ceil(ctx.measureText(`−${sample}%`).width) + 12);
      ctx.restore();
    }
    axisWidth = Math.min(axisWidth, Math.max(0, cssWidth));
    const leftDocks: CustomPaneState[] = [];
    const rightDocks: CustomPaneState[] = [];
    let leftDockWidth = 0;
    let rightDockWidth = 0;
    for (const pane of this.customPanes.values()) {
      if (pane.placement === 'left') {
        leftDocks.push(pane);
        leftDockWidth += Math.max(0, pane.width);
      } else if (pane.placement === 'right') {
        rightDocks.push(pane);
        rightDockWidth += Math.max(0, pane.width);
      }
    }
    const plotWidth = Math.max(0, cssWidth - axisWidth - leftDockWidth - rightDockWidth);
    const plotHeight = Math.max(0, cssHeight - (cfg.timeAxis.visible ? cfg.timeAxis.height : 0));
    this.plotLeft = leftDockWidth + (cfg.priceAxis.visible && cfg.priceAxis.position === 'left' ? axisWidth : 0);
    this.timeScale.setViewport(plotWidth);

    const candles = this.store.raw();
    const len = candles.length;
    const range = this.timeScale.visibleRange(len);
    const liveCandle = this.candleAnimation?.update(this.store.last(),
      cfg.series.type !== 'histogram' && range.to === len && range.to > range.from);
    // Heikin Ashi draws, scales, labels and prices transformed bars; indicators keep the real candles.
    const isHeikinAshi = cfg.series.type === 'heikin-ashi';
    if (isHeikinAshi && this.heikinAshi === null) this.ensureHeikinAshi();
    const displayCandles = this.heikinAshi !== null ? this.heikinAshi.display(candles, cfg.series.type) : candles;
    const displayLive = displayCandles === candles || this.heikinAshiRuntime === undefined
      ? liveCandle
      : this.heikinAshiRuntime.live(liveCandle, displayCandles);

    // Compute outputs for visible indicators (skipping unknown names).
    const computed: { cfg: IndicatorConfig; output: IndicatorOutput; opacity: number; labels: ReadonlyMap<string, string> }[] = [];
    const indRt = this.indicatorRuntime;
    if (cfg.indicators.length > 0 || this.indicatorPresence !== undefined) {
      if (indRt === undefined) {
        if (cfg.indicators.length > 0) this.ensureIndicatorRuntime();
      } else {
        const visible = cfg.indicators.filter((ind) => ind.visible);
        const animated = this.indicatorPresence?.update(visible) ?? visible.map((item) => ({ item, opacity: 1 }));
        const cache = this.indicatorCache;
        const keepIds = this.activeIndicatorIds;
        keepIds.clear();
        for (let i = 0; i < animated.length; i++) {
          const { item: indCfg, opacity } = animated[i]!;
          const def = this.indicators.get(indCfg.name);
          if (def === undefined) continue;
          if (this.config.wasm && this.wasmPromise === null && def.compute.length >= 4) {
            void this.ensureWasm();
          }
          // 'up'/'down' tokens follow the series colors, so a candle recolor recomputes bars.
          const colors = indRt.resolveIndicatorColors(indCfg.colors, cfg.series.upColor, cfg.series.downColor);
          let cached = cache.get(indCfg.id);
          if (cached === undefined || !matchesIndicator(cached, indCfg, def, colors)) {
            cached = {
              def, compute: def.compute, update: def.update, dirtyFrom: Infinity,
              params: { ...indCfg.params }, paramCount: paramCount(indCfg.params), colors,
              output: def.compute(candles, indCfg.params, colors, this.kernels),
            };
            cache.set(indCfg.id, cached);
          } else if (cached.dirtyFrom !== Infinity) {
            cached.output = def.update?.(cached.output, candles, cached.dirtyFrom, indCfg.params, colors, this.kernels)
              ?? def.compute(candles, indCfg.params, colors, this.kernels);
            cached.dirtyFrom = Infinity;
          }
          keepIds.add(indCfg.id);
          computed.push({ cfg: indCfg, output: indRt.styleIndicatorOutput(cached.output, indCfg, def), opacity, labels: indRt.indicatorLineLabels(def) });
        }
        if (keepIds.size < cache.size) {
          for (const id of cache.keys()) if (!keepIds.has(id)) cache.delete(id);
        }
      }
    } else if (this.indicatorCache.size > 0) {
      this.indicatorCache.clear();
    }
    this.lastIndicators = computed;

    // Pane specs: main + stacked host panes + one sub-pane per sub indicator.
    const specs: PaneSpec[] = [{ id: 'main', kind: 'main', weight: MAIN_PANE_WEIGHT }];
    for (const pane of this.customPanes.values()) {
      if (pane.placement === 'stacked') specs.push({ id: pane.id, kind: 'custom', weight: pane.weight });
    }
    for (const { cfg: indCfg, opacity } of computed) {
      if (indCfg.pane === 'sub') {
        const w = Number.isFinite(cfg.indicatorPaneWeight) && cfg.indicatorPaneWeight > 0 ? cfg.indicatorPaneWeight : 1;
        specs.push({ id: indCfg.id, kind: 'indicator', weight: w * opacity });
      }
    }
    const layouts = layoutPanes(specs, plotHeight);
    const rightEdge = indRt !== undefined && computed.length > 0 ? indRt.indicatorRightEdge(range, this.timeScale, len) : range.to;

    // Build pane render info with autoscaling.
    const panes: PaneRenderInfo[] = [];
    for (const layout of layouts) {
      const priceScale = new PriceScale();
      priceScale.height = layout.height;
      if (layout.kind === 'main') {
        priceScale.mode = cfg.priceAxis.mode;
        priceScale.inverted = cfg.priceAxis.inverted;
        const baseIndex = Math.max(0, Math.min(len - 1, Math.ceil(this.timeScale.xToFloatIndex(0, len))));
        priceScale.basePrice = displayCandles[baseIndex]?.close || 1;
        // Object candles are already resident in JS. Marshalling them into
        // f32 memory costs more than this scan and loses price precision.
        let { min, max } = visibleMinMax(displayCandles, range.from, range.to, null);
        if (this.rangeAnimation) ({ min, max } = this.rangeAnimation.update('main', min, max));
        const candleMin = min, candleMax = max;
        const mainIndicators = computed.filter((c) => c.cfg.pane === 'main');
        if (!cfg.priceAxis.scaleSeriesOnly && indRt !== undefined) {
          for (const { output, opacity } of mainIndicators) {
            const mm = indRt.indicatorMinMax(output, range.from, rightEdge);
            if (mm !== null) {
              min = Math.min(min, candleMin + (mm.min - candleMin) * opacity);
              max = Math.max(max, candleMax + (mm.max - candleMax) * opacity);
            }
          }
        }
        min = this.priceLineState.autoscaleBound(min, -1, range.to <= range.from);
        max = this.priceLineState.autoscaleBound(max, 1, range.to <= range.from);
        priceScale.setRange(min, max);
        if (!cfg.priceAxis.autoScale && this.mainPriceScale !== null) {
          priceScale.setRange(this.mainPriceScale.minPrice, this.mainPriceScale.maxPrice);
          priceScale.basePrice = this.mainPriceScale.basePrice;
        }
        if (cfg.priceAxis.lockPriceToBarRatio && layout.height > 0) {
          const configuredRatio = cfg.priceAxis.priceToBarRatio;
          const currentRatio = Math.abs(priceScale.toScale(priceScale.maxPrice) - priceScale.toScale(priceScale.minPrice)) *
            this.timeScale.barSpacing / (layout.height * (1 - priceScale.topMargin - priceScale.bottomMargin));
          const ratio = configuredRatio !== null && Number.isFinite(configuredRatio) && configuredRatio > 0
            ? configuredRatio : this.lockedRatio ?? currentRatio;
          this.lockedRatio = ratio;
          const center = (priceScale.toScale(priceScale.minPrice) + priceScale.toScale(priceScale.maxPrice)) / 2;
          const span = ratio * layout.height * (1 - priceScale.topMargin - priceScale.bottomMargin) / this.timeScale.barSpacing;
          const lo = priceScale.fromScale(center - span / 2), hi = priceScale.fromScale(center + span / 2);
          if (Number.isFinite(lo) && Number.isFinite(hi)) priceScale.setRange(lo, hi);
        }
        panes.push({ layout, priceScale, indicators: mainIndicators.map((c) => c.output),
          indicatorOpacities: mainIndicators.map((c) => c.opacity), indicatorLabels: mainIndicators.map((c) => c.labels),
          ...(this.mainPrimitives.length > 0 ? { primitives: (this.mainSplit ??= splitPrimitives(this.mainPrimitives)) } : {}) });
      } else if (layout.kind === 'custom') {
        const state = this.customPanes.get(layout.id);
        if (state === undefined) continue;
        const shared = state.sharePriceScale ? panes[0]?.priceScale ?? null : null;
        panes.push({
          layout,
          priceScale: this.customPaneScale(state, layout.height, range, candles, shared),
          indicators: [],
          primitives: (state.split ??= splitPrimitives(state.primitives)),
        });
      } else {
        const subs = computed.filter((c) => c.cfg.id === layout.id);
        const subOutputs = subs.map((c) => c.output);
        let min = Infinity;
        let max = -Infinity;
        let hasBars = false;
        for (const output of subOutputs) {
          const lines = indRt !== undefined ? indRt.indicatorMinMax(output, range.from, rightEdge) : null;
          if (lines !== null) {
            if (lines.min < min) min = lines.min;
            if (lines.max > max) max = lines.max;
          }
          if (output.bars !== undefined) {
            hasBars = true;
            const mm = seriesMinMax(output.bars.values, range.from, range.to);
            if (mm !== null) {
              if (mm.min < min) min = mm.min;
              if (mm.max > max) max = mm.max;
            }
          }
        }
        if (min > max) {
          min = 0;
          max = 1;
        }
        if (hasBars) {
          min = Math.min(min, 0);
          max = Math.max(max, 0);
        }
        if (this.rangeAnimation) ({ min, max } = this.rangeAnimation.update(layout.id, min, max));
        priceScale.setRange(min, max);
        panes.push({ layout, priceScale, indicators: subOutputs, indicatorLabels: subs.map((c) => c.labels),
          opacity: computed.find((c) => c.cfg.id === layout.id)!.opacity });
      }
    }

    this.rangeAnimation?.retain(layouts.map((layout) => layout.id));

    // Resolve drawing primitives against the main pane.
    const mainPane = panes[0];
    this.mainPriceScale = mainPane !== undefined ? mainPane.priceScale : null;
    this.plotWidth = plotWidth;
    this.mainHeight = mainPane !== undefined ? mainPane.layout.height : 0;
    const resolvedDrawings: ResolvedDrawing[] = [];
    this.lastGeometry = [];
    if (mainPane !== undefined && ((!this.hidden && cfg.drawings.length > 0) || this.draft !== null)) {
      const drwRt = this.drawingRuntime;
      if (drwRt === undefined) {
        this.ensureDrawingRuntime();
      } else {
        const view: DrawingView = drwRt.resolveView({
          indexToX: (index) => this.timeScale.indexToX(index, len),
          priceToY: (price) => mainPane.priceScale.priceToY(price),
          xToIndex: (x) => this.timeScale.xToFloatIndex(x, len),
          yToPrice: (y) => mainPane.priceScale.yToPrice(y),
          width: plotWidth,
          height: mainPane.layout.height,
          candles,
          barSpacing: this.timeScale.barSpacing,
          formatPrice: cfg.priceAxis.precision === null ? cfg.formatters.price
            : (price) => price.toFixed(Math.max(0, Math.min(12, Math.round(cfg.priceAxis.precision!)))),
          formatTime: cfg.formatters.time,
          upColor: cfg.series.upColor,
          downColor: cfg.series.downColor,
        });
        const resolve = (
          d: Pick<DrawingConfig, 'name' | 'points' | 'color' | 'lineWidth' | 'lineStyle' | 'text' | 'image'>,
          withHandles: boolean,
        ): ResolvedDrawing | null => {
          const def = this.drawings.get(d.name);
          if (def === undefined || d.points.length < def.minPoints) return null;
          const primitives = def.geometry(d.points, view, { text: d.text, image: d.image });
          const dash = LINE_STYLE_DASH[d.lineStyle];
          const anchored = def.anchored === true;
          return {
            color: d.color,
            lineWidth: d.lineWidth,
            primitives,
            ...(dash !== undefined ? { dash } : {}),
            ...(withHandles ? { handles: d.points.map((p) => {
              const pixel = this.pointToPixel(p, anchored);
              return { x: pixel.x - this.plotLeft, y: pixel.y };
            }) } : {}),
          };
        };
        if (!this.hidden) {
          for (const drwCfg of cfg.drawings) {
            if (!drwCfg.visible) continue;
            const r = resolve(drwCfg, drwCfg.id === this.selectedId);
            if (r === null) continue;
            resolvedDrawings.push(r);
            this.lastGeometry.push({ id: drwCfg.id, primitives: r.primitives, bounds: null });
          }
        }
        if (this.draft !== null) {
          const d = this.draft;
          const r = resolve(
            {
              name: d.name,
              points: d.points,
              color: d.color ?? DEFAULT_DRAWING_COLOR,
              lineWidth: d.lineWidth ?? 1,
              lineStyle: d.lineStyle ?? 'solid',
              text: d.text ?? '',
              image: null,
            },
            true,
          );
          if (r !== null) resolvedDrawings.push(r);
        }
      }
    }

    // Host panes docked to the canvas edges, in absolute CSS pixels.
    const dockedPanes: DockedPaneRenderInfo[] = [];
    let leftX = 0;
    for (const pane of leftDocks) {
      const width = Math.max(0, pane.width);
      dockedPanes.push({
        id: pane.id, placement: 'left', x: leftX, y: 0, width, height: plotHeight,
        priceScale: this.customPaneScale(pane, plotHeight, range, candles, pane.sharePriceScale ? this.mainPriceScale : null),
        primitives: (pane.split ??= splitPrimitives(pane.primitives)),
      });
      leftX += width;
    }
    let rightX = cssWidth;
    for (const pane of rightDocks) {
      const width = Math.max(0, pane.width);
      rightX -= width;
      dockedPanes.push({
        id: pane.id, placement: 'right', x: rightX, y: 0, width, height: plotHeight,
        priceScale: this.customPaneScale(pane, plotHeight, range, candles, pane.sharePriceScale ? this.mainPriceScale : null),
        primitives: (pane.split ??= splitPrimitives(pane.primitives)),
      });
    }

    const seriesDraw = this.seriesRenderers.get(cfg.series.type);
    if (seriesDraw === undefined) this.ensureBuiltinSeries();
    // The WebGL2 backend renders the main pane's dense layers into an
    // offscreen GL canvas that `renderChartCore` composites at the series layer.
    let gl: GLFrame | undefined;
    if (mainPane !== undefined) {
      const backend = this.acquireGL();
      if (backend !== null) {
        backend.resize(this.canvas.width, this.canvas.height);
        gl = backend.beginFrame(this.pixelRatio, plotWidth, mainPane.layout.height);
      }
    }
    const view: RenderView = {
      canvasWidth: cssWidth,
      canvasHeight: cssHeight,
      plotWidth,
      plotHeight,
      plotLeft: this.plotLeft,
      pixelRatio: this.pixelRatio,
      candles,
      ...(displayLive !== undefined ? { liveCandle: displayLive } : {}),
      displayCandles,
      range,
      timeScale: this.timeScale,
      panes,
      ...(dockedPanes.length > 0 ? { dockedPanes } : {}),
      ...(seriesDraw !== undefined ? { seriesDraw } : {}),
      ...(gl !== undefined ? { gl } : {}),
      config: cfg,
      drawings: resolvedDrawings,
      crosshair: { active: this.crosshair.active, x: this.crosshair.x, y: this.crosshair.y },
      priceLines: this.priceLineState.lines,
      markers: this.priceLineState.markers,
      now: this.clock,
    };
    this.lastView = view;
    renderChartCore(ctx, view, true, this.renderHooks());
    this.events.flush();
  }
}

/**
 * Creates a lean chart with empty indicator and drawing registries unless
 * supplied in `options.registries`. Lets bundlers tree-shake unused built-in
 * indicators and drawing tools (~70 KB minified).
 */
export function createCoreChart(options: CreateChartOptions): Chart {
  return new Chart(options);
}
