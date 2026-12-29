/**
 * Tree-shakeable core canvas renderer. Accepts optional drawing, indicator,
 * and fallback series hooks so lean core chart builds never bundle drawing,
 * indicator, or unused series renderers until registered.
 *
 * @module
 */

import type { Candle } from '../core/data.js';
import type { PriceScale, TimeScale, VisibleRange } from '../core/scale.js';
import type { PaneLayout } from '../core/pane.js';
import type { ChartConfig } from '../config.js';
import type { IndicatorOutput } from '../indicators/types.js';
import type { Canvas2DLike } from '../dom.js';
import { contrastingTextColor } from '../color.js';
import { drawCandlesticks } from '../series/candlestick.js';
import type { SeriesDrawFn } from '../series/types.js';
import type { PanePrimitives, PrimitiveDrawTarget } from './primitive.js';
import type { GLFrame, GLQuadSink } from './gl/backend.js';
import { drawWatermark } from '../watermark.js';
import { drawTimeAxis, timeTickIndices } from './axis.js';
import type { DrawingPaint, ResolvedDrawing } from './drawings.js';
import { drawPriceReferences, drawStatusLine } from './settings-layers.js';
import { scaleFont, scaleFontSize } from './scale-font.js';
import { drawVolumeOverlay } from './volume-overlay.js';
import { drawPriceLines } from './price-lines.js';
import { drawMarkers } from './markers.js';
import type { PriceLineRenderItem, SeriesMarker } from '../core/price-lines.js';
import { drawCountdownLabel } from './countdown.js';

export type { ResolvedDrawing } from './drawings.js';

/** Optional layer hooks injected by `renderChart` or `Chart`. */
export interface RenderHooks {
  readonly drawIndicator?: (
    ctx: Canvas2DLike,
    output: IndicatorOutput,
    range: VisibleRange,
    timeScale: TimeScale,
    priceScale: PriceScale,
    length: number,
  ) => void;
  readonly drawDrawings?: (ctx: Canvas2DLike, drawings: readonly ResolvedDrawing[], paint: DrawingPaint) => void;
  readonly fallbackSeries?: (type: string) => SeriesDrawFn | undefined;
}

/** One pane with its scale and the indicator outputs that belong to it. */
export interface PaneRenderInfo {
  readonly layout: PaneLayout;
  readonly priceScale: PriceScale;
  readonly indicators: readonly IndicatorOutput[];
  /** Status-line labels by line key, parallel to `indicators`; keys without one show uppercased. */
  readonly indicatorLabels?: readonly ReadonlyMap<string, string>[];
  /** Per-overlay opacity during indicator transitions. Defaults to 1. */
  readonly indicatorOpacities?: readonly number[];
  /** Sub-pane opacity, including its grid, separator and axis. Defaults to 1. */
  readonly opacity?: number;
  /** Custom draw passes attached to the pane (`behind` runs under its series/indicators, `above` over them). */
  readonly primitives?: PanePrimitives;
}

/** A host pane docked to a canvas edge (`Chart.addPane` with `placement: 'left' | 'right'`). */
export interface DockedPaneRenderInfo {
  readonly id: string;
  readonly placement: 'left' | 'right';
  /** Absolute canvas rectangle in CSS pixels. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly priceScale: PriceScale;
  readonly primitives: PanePrimitives;
}

/** Everything {@link renderChartCore} needs for one frame. All sizes are CSS pixels. */
export interface RenderView {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly plotWidth: number;
  readonly plotLeft?: number;
  readonly plotHeight: number;
  /** Backing-store pixels per CSS pixel; the context is scaled by this ratio. */
  readonly pixelRatio: number;
  readonly candles: readonly Candle[];
  /**
   * Visual OHLC override for the last bar of `displayCandles ?? candles`, in
   * the same space (a Heikin Ashi bar for `'heikin-ashi'`); calculations use `candles`.
   */
  readonly liveCandle?: Candle;
  /**
   * Main-series bars as displayed (Heikin Ashi bars for `'heikin-ashi'`); the
   * series, status line and price references read these, and `liveCandle`
   * overrides their last bar. Defaults to `candles`.
   */
  readonly displayCandles?: readonly Candle[];
  readonly range: VisibleRange;
  readonly timeScale: TimeScale;
  /** First entry is the main pane; the rest are indicator sub-panes and stacked host panes. */
  readonly panes: readonly PaneRenderInfo[];
  /** Host panes docked to the left/right canvas edge, painted above the base layers in order. */
  readonly dockedPanes?: readonly DockedPaneRenderInfo[];
  /**
   * Draw pass for `config.series.type`; defaults to `hooks.fallbackSeries`.
   * `Chart.registerSeries` resolves custom types through this.
   */
  readonly seriesDraw?: SeriesDrawFn;
  readonly config: ChartConfig;
  readonly drawings: readonly ResolvedDrawing[];
  readonly crosshair: { readonly active: boolean; readonly x: number; readonly y: number };
  /** Main-series price lines, painted above the built-in price references in order. */
  readonly priceLines?: readonly PriceLineRenderItem[];
  /** Main-series markers sorted by time. */
  readonly markers?: readonly SeriesMarker[];
  /** Wall clock in ms for the bar-close countdown; without it the countdown is hidden. */
  readonly now?: () => number;
  /**
   * WebGL2 frame for the main pane's dense geometry (heatmap cells, candle
   * bodies/wicks), composited where the series layer sits. Absent on the
   * Canvas2D backend, which paints everything through `ctx`.
   */
  readonly gl?: GLFrame;
}

const CROSSHAIR_DASH = [4, 4];
const EMPTY_DASH: number[] = [];

function strokeHLine(ctx: Canvas2DLike, x1: number, x2: number, y: number): void {
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
}

/**
 * Core frame renderer used by `Chart` and wrapped by `renderChart`.
 * All coordinates are CSS pixels; the 2D context is scaled by `view.pixelRatio`.
 */
export function renderChartCore(ctx: Canvas2DLike, view: RenderView, overlay = true, hooks: RenderHooks = {}): void {
  ctx.save();
  ctx.scale(view.pixelRatio, view.pixelRatio);
  try {
    renderLayers(ctx, view, overlay, hooks);
  } finally {
    ctx.restore();
  }
}

function renderLayers(ctx: Canvas2DLike, view: RenderView, overlay: boolean, hooks: RenderHooks): void {
  const { config, plotWidth, plotHeight } = view;
  const monoFont = scaleFont(config.theme);

  // Layer 0: background.
  ctx.fillStyle = config.theme.background;
  ctx.fillRect(0, 0, view.canvasWidth, view.canvasHeight);
  const plotLeft = view.plotLeft ?? 0;
  const canvasView = view;
  ctx.save();
  try {
  if (plotLeft > 0) {
    ctx.translate(plotLeft, 0);
    view = { ...view, crosshair: { ...view.crosshair, x: view.crosshair.x - plotLeft } };
  }
  const axisWidth = view.canvasWidth - plotWidth;
  const axisX = config.priceAxis.position === 'left' ? -axisWidth : plotWidth;

  // Layer 1: watermark (under everything else).
  drawWatermark(ctx, config.watermark, plotWidth, plotHeight, config.theme.fontFamily);

  // Layer 2: grid.
  const timeIndices = timeTickIndices(view.range, config.timeAxis.tickCount, view.timeScale, view.candles.length);
  const needPriceTicks = (config.grid.visible && config.grid.horizontal) || config.priceAxis.visible;
  const paneTicks = needPriceTicks
    ? view.panes.map((pane) => pane.priceScale.ticks(config.priceAxis.tickCount))
    : undefined;
  if (config.grid.visible) {
    ctx.save();
    ctx.strokeStyle = config.grid.color;
    ctx.lineWidth = 1;
    if (config.grid.horizontal) {
      for (let pi = 0; pi < view.panes.length; pi++) {
        const pane = view.panes[pi]!;
        const ticks = paneTicks![pi]!;
        ctx.globalAlpha = pane.opacity ?? 1;
        ctx.beginPath();
        for (let ti = 0; ti < ticks.length; ti++) {
          const y = pane.layout.y + pane.priceScale.priceToY(ticks[ti]!);
          ctx.moveTo(0, y);
          ctx.lineTo(plotWidth, y);
        }
        ctx.stroke();
      }
    }
    if (config.grid.vertical && timeIndices.length > 0) {
      ctx.globalAlpha = 1;
      ctx.beginPath();
      for (let ti = 0; ti < timeIndices.length; ti++) {
        const x = view.timeScale.indexToX(timeIndices[ti]!, view.candles.length);
        ctx.moveTo(x, 0);
        ctx.lineTo(x, plotHeight);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Layer 3: main series. Continuous time axes also draw the candles just outside the viewport.
  const drawRange = view.timeScale.drawRange(view.range, view.candles.length);
  const mainPane = view.panes[0];
  if (mainPane !== undefined) {
    ctx.save();
    ctx.translate(0, mainPane.layout.y);
    ctx.beginPath();
    ctx.rect(0, 0, plotWidth, mainPane.layout.height);
    ctx.clip();
    drawVolumeOverlay(ctx, view, mainPane.layout.height);
    const target = primitiveTarget(view, plotWidth, mainPane.layout.height, mainPane.priceScale, drawRange, view.gl);
    for (const primitive of mainPane.primitives?.behind ?? []) primitive.draw(ctx, target);
    const drawSeries = view.seriesDraw ?? hooks.fallbackSeries?.(config.series.type);
    const gl = view.gl;
    if (gl !== undefined && gl.packCandles !== undefined && drawSeries === drawCandlesticks && !config.series.borderVisible &&
        gl.packCandles(gl, view.displayCandles ?? view.candles, drawRange, view.timeScale, mainPane.priceScale, config.series, view.liveCandle)) {
      // Candles joined the heatmap's quads; the GL image composites at the series layer.
      gl.composite(ctx);
    } else {
      // A 2D series still paints over the GL-composited heatmap, if any.
      gl?.composite(ctx);
      drawSeries?.(
        ctx,
        view.displayCandles ?? view.candles,
        drawRange,
        view.timeScale,
        mainPane.priceScale,
        config.series,
        view.liveCandle,
        gl,
      );
      gl?.composite(ctx);
    }
    drawMarkers(ctx, view, mainPane.priceScale);
    // Layer 4a: main-pane indicators overlay the series.
    if (hooks.drawIndicator !== undefined) {
      for (let index = 0; index < mainPane.indicators.length; index++) {
        ctx.globalAlpha = mainPane.indicatorOpacities?.[index] ?? 1;
        hooks.drawIndicator(ctx, mainPane.indicators[index]!, drawRange, view.timeScale, mainPane.priceScale, view.candles.length);
      }
    }
    ctx.globalAlpha = 1;
    for (const primitive of mainPane.primitives?.above ?? []) primitive.draw(ctx, target);
    ctx.restore();
  }

  // Layer 4b: sub-pane indicators and stacked host panes.
  for (let pi = 1; pi < view.panes.length; pi++) {
    const pane = view.panes[pi]!;
    ctx.save();
    ctx.globalAlpha = pane.opacity ?? 1;
    ctx.translate(0, pane.layout.y);
    ctx.beginPath();
    ctx.rect(0, 0, plotWidth, pane.layout.height);
    ctx.clip();
    const target = primitiveTarget(view, plotWidth, pane.layout.height, pane.priceScale, drawRange);
    for (const primitive of pane.primitives?.behind ?? []) primitive.draw(ctx, target);
    if (hooks.drawIndicator !== undefined) {
      for (const output of pane.indicators) {
        hooks.drawIndicator(ctx, output, drawRange, view.timeScale, pane.priceScale, view.candles.length);
      }
    }
    for (const primitive of pane.primitives?.above ?? []) primitive.draw(ctx, target);
    ctx.restore();
  }

  // Layer 5: drawings on the main pane, clipped to its plot area.
  if (mainPane !== undefined && view.drawings.length > 0 && hooks.drawDrawings !== undefined) {
    ctx.save();
    ctx.translate(0, mainPane.layout.y);
    ctx.beginPath();
    ctx.rect(0, 0, plotWidth, mainPane.layout.height);
    ctx.clip();
    hooks.drawDrawings(ctx, view.drawings, {
      sansFamily: config.theme.fontFamily,
      monoFamily: config.theme.monoFamily,
      fontSize: config.theme.fontSize,
      background: config.theme.background,
      pixelRatio: view.pixelRatio,
      width: plotWidth,
    });
    ctx.restore();
  }

  // Layer 6: pane separators.
  ctx.save();
  ctx.strokeStyle = config.theme.borderColor;
  ctx.lineWidth = 1;
  for (const pane of view.panes) {
    ctx.globalAlpha = pane.opacity ?? 1;
    strokeHLine(ctx, 0, plotWidth, pane.layout.y);
  }
  ctx.restore();

  // Layer 7: axes.
  if (config.priceAxis.visible) {
    ctx.save();
    ctx.font = monoFont;
    ctx.fillStyle = config.theme.textColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let pi = 0; pi < view.panes.length; pi++) {
      const pane = view.panes[pi]!;
      const ticks = paneTicks![pi]!;
      ctx.save();
      ctx.globalAlpha = pane.opacity ?? 1;
      if (pane.opacity !== undefined && pane.opacity < 1) {
        ctx.beginPath();
        ctx.rect(axisX, pane.layout.y, axisWidth, pane.layout.height);
        ctx.clip();
      }
      for (let ti = 0; ti < ticks.length; ti++) {
        const tick = ticks[ti]!;
        ctx.fillText(
          pane.priceScale.format(tick, config.formatters.price, config.priceAxis.precision),
          axisX + 6,
          pane.layout.y + pane.priceScale.priceToY(tick),
        );
      }
      ctx.restore();
    }
    ctx.restore();
  }
  if (config.timeAxis.visible) {
    drawTimeAxis(
      ctx,
      view.candles,
      timeIndices,
      view.timeScale,
      plotHeight,
      config.formatters.time,
      config.theme.textColor,
      monoFont,
    );
  }

  drawPriceReferences(ctx, view);
  drawPriceLines(ctx, view);
  if (overlay) renderOverlayLayers(ctx, view);
  } finally {
    ctx.restore();
  }

  // Layer 9: host panes docked to the canvas edges, in absolute coordinates.
  drawDockedPanes(ctx, canvasView);
}

function primitiveTarget(
  view: RenderView,
  width: number,
  height: number,
  priceScale: PriceScale,
  range: VisibleRange,
  gl?: GLQuadSink,
): PrimitiveDrawTarget {
  return {
    width,
    height,
    priceScale,
    timeScale: view.timeScale,
    range,
    candles: view.candles,
    pixelRatio: view.pixelRatio,
    ...(gl !== undefined ? { gl } : {}),
  };
}

function drawDockedPanes(ctx: Canvas2DLike, view: RenderView): void {
  for (const dock of view.dockedPanes ?? []) {
    ctx.save();
    ctx.translate(dock.x, dock.y);
    ctx.beginPath();
    ctx.rect(0, 0, dock.width, dock.height);
    ctx.clip();
    const target = primitiveTarget(view, dock.width, dock.height, dock.priceScale, view.range);
    for (const primitive of dock.primitives.behind) primitive.draw(ctx, target);
    for (const primitive of dock.primitives.above) primitive.draw(ctx, target);
    ctx.restore();
  }
}

/** Repaints hover-dependent status text and crosshair above a cached base. */
export function renderOverlay(ctx: Canvas2DLike, view: RenderView): void {
  ctx.save();
  ctx.scale(view.pixelRatio, view.pixelRatio);
  try {
    const left = view.plotLeft ?? 0;
    if (left > 0) {
      ctx.translate(left, 0);
      view = { ...view, crosshair: { ...view.crosshair, x: view.crosshair.x - left } };
    }
    renderOverlayLayers(ctx, view);
  } finally {
    ctx.restore();
  }
}

function renderOverlayLayers(ctx: Canvas2DLike, view: RenderView): void {
  const { config, plotWidth, plotHeight } = view;
  const mainPane = view.panes[0];
  const axisX = config.priceAxis.position === 'left' ? -(view.canvasWidth - plotWidth) : plotWidth;
  const monoFont = scaleFont(config.theme);
  drawStatusLine(ctx, view);
  drawCountdownLabel(ctx, view);

  // Layer 8: crosshair with axis label boxes.
  const mode = config.crosshair.mode;
  if (config.crosshair.visible && view.crosshair.active && mode !== 'arrow' &&
      view.crosshair.x >= 0 && view.crosshair.x <= plotWidth && view.crosshair.y <= plotHeight) {
    ctx.save();
    ctx.strokeStyle = config.crosshair.color;
    ctx.fillStyle = config.crosshair.color;
    ctx.lineWidth = 1;
    if (mode === 'cross') {
      ctx.setLineDash(config.crosshair.dashed ? CROSSHAIR_DASH : EMPTY_DASH);
      ctx.beginPath();
      ctx.moveTo(view.crosshair.x, 0);
      ctx.lineTo(view.crosshair.x, plotHeight);
      ctx.moveTo(0, view.crosshair.y);
      ctx.lineTo(plotWidth, view.crosshair.y);
      ctx.stroke();
      ctx.setLineDash(EMPTY_DASH);
    } else {
      // 'dot' marks the pointer; 'demonstration' adds a presenter halo.
      if (mode === 'demonstration') {
        ctx.globalAlpha = 0.18;
        ctx.beginPath();
        ctx.ellipse(view.crosshair.x, view.crosshair.y, 18, 18, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.ellipse(view.crosshair.x, view.crosshair.y, 3, 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const pad = 4;
    const labelH = scaleFontSize(config.theme) + pad * 2;
    const labelColor = config.crosshair.labelColor === 'auto'
      ? contrastingTextColor(config.crosshair.labelBackground, config.theme.background)
      : config.crosshair.labelColor;
    ctx.font = monoFont;
    ctx.textBaseline = 'middle';
    // Price label box on the price axis, clamped inside the plot vertically.
    if (config.priceAxis.visible && mainPane !== undefined) {
      const hoveredPane = view.panes.find((pane) => view.crosshair.y >= pane.layout.y && view.crosshair.y <= pane.layout.y + pane.layout.height) ?? mainPane;
      const text = hoveredPane.priceScale.format(hoveredPane.priceScale.yToPrice(view.crosshair.y - hoveredPane.layout.y), config.formatters.price, config.priceAxis.precision);
      const w = ctx.measureText(text).width + pad * 2;
      const by = Math.min(Math.max(view.crosshair.y - labelH / 2, 0), plotHeight - labelH);
      ctx.fillStyle = config.crosshair.labelBackground;
      ctx.fillRect(axisX, by, w, labelH);
      ctx.fillStyle = labelColor;
      ctx.textAlign = 'left';
      ctx.fillText(text, axisX + pad, by + labelH / 2);
    }
    // Time label box on the time axis, clamped inside the plot horizontally.
    if (config.timeAxis.visible && view.candles.length > 0) {
      const rawIdx = view.timeScale.xToIndex(view.crosshair.x, view.candles.length);
      if (Number.isFinite(rawIdx)) {
        const idx = Math.min(view.candles.length - 1, Math.max(0, rawIdx));
        const text = config.formatters.time(view.candles[idx].time);
        const w = ctx.measureText(text).width + pad * 2;
        const bx = Math.min(Math.max(view.crosshair.x - w / 2, 0), plotWidth - w);
        ctx.fillStyle = config.crosshair.labelBackground;
        ctx.fillRect(bx, plotHeight, w, labelH);
        ctx.fillStyle = labelColor;
        ctx.textAlign = 'center';
        ctx.fillText(text, bx + w / 2, plotHeight + labelH / 2);
      }
    }
    ctx.restore();
  }
}
