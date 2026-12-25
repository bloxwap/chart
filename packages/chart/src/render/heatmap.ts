/**
 * Liquidity heatmap (Bookmap-style): resting order-book size over time as a
 * color field behind the candles. A {@link DepthHistory} window retains one
 * trimmed book snapshot per wall-clock bucket; this primitive paints, per
 * visible bucket, a column of cells whose color intensity is the level size
 * over the visible window's largest size, so persistent resting liquidity
 * shows as bright walls and pulled liquidity fades.
 *
 * Cells aggregate per pixel column and pixel row (max intensity wins), so
 * zooming out merges sub-pixel buckets instead of stacking alpha. The depth
 * channel re-renders the chart on every book update, so the draw pass records
 * the current book (deduped by book time inside {@link DepthHistory}) before
 * painting, exactly like the inline book reads `Chart.depth` at draw time.
 *
 * @module
 */

import { parseColor, serializeColor, type ParsedColor } from '../color.js';
import { mergeDeep, type HeatmapConfig } from '../config.js';
import type { Chart, PanePrimitiveHandle } from '../core/chart.js';
import type { DepthBook, DepthLevel } from '../core/depth.js';
import {
  DepthHistory,
  heatPositionAt,
  DEFAULT_HEATMAP_BUCKET_MS,
  DEFAULT_HEATMAP_COLOR_HIGH,
  DEFAULT_HEATMAP_COLOR_LOW,
  DEFAULT_HEATMAP_GAMMA,
  DEFAULT_HEATMAP_MAX_BUCKETS,
  DEFAULT_HEATMAP_MAX_LEVELS,
  DEFAULT_HEATMAP_MIN_OPACITY,
  DEFAULT_HEATMAP_OPACITY,
  type HeatmapSnapshot,
  type HeatmapStop,
} from '../core/heatmap.js';
import type { Canvas2DLike } from '../dom.js';
import type { PanePrimitive, PrimitiveDrawTarget } from './primitive.js';

/** Steps of the precomputed intensity ramp (fillStyle strings). */
export const HEATMAP_RAMP_STEPS = 64;

/** Options for {@link createHeatmapPrimitive} and {@link attachHeatmap}. */
export interface HeatmapOptions {
  /** Wall-clock bucket width in ms. Default {@link DEFAULT_HEATMAP_BUCKET_MS}. */
  bucketMs?: number;
  /** Retained buckets. Default {@link DEFAULT_HEATMAP_MAX_BUCKETS}. */
  maxBuckets?: number;
  /** Levels kept per side per snapshot. Default {@link DEFAULT_HEATMAP_MAX_LEVELS}. */
  maxLevels?: number;
  /** Ramp color at zero intensity. Default {@link DEFAULT_HEATMAP_COLOR_LOW}. */
  colorLow?: string;
  /** Ramp color at full intensity. Default {@link DEFAULT_HEATMAP_COLOR_HIGH}. */
  colorHigh?: string;
  /** A custom gradient replacing `colorLow` → `colorHigh`; see {@link HeatmapRampShape.stops}. */
  stops?: readonly HeatmapStop[];
  /** Peak cell alpha at full intensity, 0-1. Default {@link DEFAULT_HEATMAP_OPACITY}. */
  opacity?: number;
  /** Cell alpha at zero intensity, 0-1. Default {@link DEFAULT_HEATMAP_MIN_OPACITY}. */
  minOpacity?: number;
  /** Intensity curve exponent; below 1 lifts small sizes. Default {@link DEFAULT_HEATMAP_GAMMA}. */
  gamma?: number;
  /** Record into an existing history instead of a fresh one. */
  history?: DepthHistory;
}

/** A pane primitive painting the depth history as a color field; see {@link createHeatmapPrimitive}. */
export interface Heatmap extends PanePrimitive {
  /** The window the primitive records into and paints. */
  readonly history: DepthHistory;
  /** Largest visible level size of the last draw (the intensity normalizer); 0 when nothing was visible. */
  readonly visibleMax: number;
}

/** Handle of a heatmap attached via {@link attachHeatmap}. */
export interface HeatmapApi {
  /** The attached primitive. */
  readonly primitive: Heatmap;
  /** The retained depth history. */
  readonly history: DepthHistory;
  /** Merges new options and re-renders. */
  update(options: HeatmapOptions): void;
  /** Drops the config subscription and detaches the primitive. */
  remove(): void;
}

interface ResolvedHeatmapOptions {
  bucketMs: number;
  maxBuckets: number;
  maxLevels: number;
  gamma: number;
  lut: readonly string[];
  /** The ramp as unit-channel RGBA float quads, parallel to `lut` (WebGL2 backend). */
  lutRGBA: Float32Array;
}

/** Channels 0-1 regardless of the parsed color's space. */
function unitChannels(c: ParsedColor): readonly [number, number, number] {
  const d = c.space === 'srgb' ? 255 : 1;
  return [c.r / d, c.g / d, c.b / d];
}

/** One ramp step: unit RGB channels plus alpha, in the ramp's color space. */
type RampStep = readonly [number, number, number, number];

interface RampSpec {
  readonly p3: boolean;
  readonly steps: RampStep[];
}

/** Shaping beyond the two-color ramp, for {@link heatmapRamp} and {@link heatmapRampRGBA}. */
export interface HeatmapRampShape {
  /**
   * A custom gradient from zero to full intensity. Bare colors spread evenly
   * by index; `{ color, at }` pins a stop to an intensity (clamped to 0-1).
   * Unparseable colors are skipped, and a stop color's alpha scales the ramp
   * alpha there. With no usable stop the ramp stays `colorLow` → `colorHigh`.
   */
  readonly stops?: readonly HeatmapStop[] | undefined;
  /** Cell alpha at zero intensity, 0-1. Default {@link DEFAULT_HEATMAP_MIN_OPACITY}. */
  readonly minOpacity?: number | undefined;
}

/** A parsed gradient stop at its intensity. */
interface GradientStop {
  readonly at: number;
  readonly color: ParsedColor;
}

/** The usable stops, sorted by intensity. */
function gradientStops(stops: readonly HeatmapStop[]): GradientStop[] {
  const out: GradientStop[] = [];
  stops.forEach((stop, i) => {
    const spec = typeof stop === 'string' ? { color: stop } : stop;
    if (spec == null || typeof spec.color !== 'string') return;
    const color = parseColor(spec.color);
    if (color === null) return;
    const at = spec.at !== undefined && Number.isFinite(spec.at) ? spec.at : stops.length > 1 ? i / (stops.length - 1) : 0;
    out.push({ at: Math.min(1, Math.max(0, at)), color });
  });
  return out.sort((a, b) => a.at - b.at);
}

/** Unit channels and alpha of the gradient at intensity `t`, held flat past its end stops. */
function sampleGradient(stops: readonly GradientStop[], t: number): RampStep {
  let lo = stops[0]!, hi = lo;
  for (const stop of stops) {
    if (stop.at <= t) lo = stop;
    if (stop.at >= t) { hi = stop; break; }
  }
  if (hi.at < t) hi = lo;
  const span = hi.at - lo.at;
  const f = span > 0 ? (t - lo.at) / span : 0;
  const a = unitChannels(lo.color), b = unitChannels(hi.color);
  const mix = (u: number, v: number) => u + (v - u) * f;
  return [mix(a[0], b[0]), mix(a[1], b[1]), mix(a[2], b[2]), mix(lo.color.a, hi.color.a)];
}

/** The shared ramp math behind {@link heatmapRamp} and {@link heatmapRampRGBA}. */
function rampSpec(colorLow: string, colorHigh: string, opacity: number, shape: HeatmapRampShape = {}): RampSpec {
  const custom = gradientStops(shape.stops ?? []);
  const stops = custom.length > 0 ? custom : [
    { at: 0, color: parseColor(colorLow) ?? parseColor(DEFAULT_HEATMAP_COLOR_LOW)! },
    { at: 1, color: parseColor(colorHigh) ?? parseColor(DEFAULT_HEATMAP_COLOR_HIGH)! },
  ];
  const p3 = stops.some((stop) => stop.color.space === 'display-p3');
  const unit = (v: number) => (!(v > 0) ? 0 : v > 1 ? 1 : v);
  const peak = unit(opacity);
  const floor = unit(shape.minOpacity ?? DEFAULT_HEATMAP_MIN_OPACITY);
  const steps: RampStep[] = [];
  for (let i = 0; i < HEATMAP_RAMP_STEPS; i++) {
    const t = i / (HEATMAP_RAMP_STEPS - 1);
    const [r, g, b, a] = sampleGradient(stops, t);
    steps.push([r, g, b, (floor + (peak - floor) * t) * a]);
  }
  return { p3, steps };
}

function rampFromSpec(spec: RampSpec): { lut: string[]; lutRGBA: Float32Array } {
  const { p3, steps } = spec;
  const scale = p3 ? 1 : 255;
  const space = p3 ? 'display-p3' : 'srgb';
  const lut = new Array<string>(HEATMAP_RAMP_STEPS);
  const lutRGBA = new Float32Array(HEATMAP_RAMP_STEPS * 4);
  for (let i = 0; i < HEATMAP_RAMP_STEPS; i++) {
    const step = steps[i]!;
    const r = step[0], g = step[1], b = step[2], a = step[3];
    lut[i] = serializeColor({ space, r: r * scale, g: g * scale, b: b * scale, a });
    const o = i * 4;
    lutRGBA[o] = r;
    lutRGBA[o + 1] = g;
    lutRGBA[o + 2] = b;
    lutRGBA[o + 3] = a;
  }
  return { lut, lutRGBA };
}

/**
 * The intensity ramp as `HEATMAP_RAMP_STEPS` fillStyle strings, lerping
 * `colorLow` → `colorHigh` (or `shape.stops`) with alpha `shape.minOpacity`
 * (default 0, so step 0 is fully transparent) → `opacity`, scaled by each
 * color's own alpha. Unparseable endpoints fall back to the defaults; any
 * Display-P3 color makes the whole ramp Display-P3.
 */
export function heatmapRamp(colorLow: string, colorHigh: string, opacity: number, shape: HeatmapRampShape = {}): string[] {
  return rampFromSpec(rampSpec(colorLow, colorHigh, opacity, shape)).lut;
}

/**
 * The same ramp as `HEATMAP_RAMP_STEPS × 4` floats (unit channels, straight
 * alpha) for the WebGL2 backend's quad colors. Display-P3 endpoints keep their
 * P3 channel values; the GL canvas composites them in its default sRGB space.
 */
export function heatmapRampRGBA(colorLow: string, colorHigh: string, opacity: number, shape: HeatmapRampShape = {}): Float32Array {
  return rampFromSpec(rampSpec(colorLow, colorHigh, opacity, shape)).lutRGBA;
}

function finiteInt(v: number | undefined, fallback: number): number {
  return v !== undefined && Number.isFinite(v) ? Math.max(1, Math.floor(v)) : fallback;
}

function resolveHeatmapOptions(o: HeatmapOptions): ResolvedHeatmapOptions {
  const colorLow = o.colorLow ?? DEFAULT_HEATMAP_COLOR_LOW;
  const colorHigh = o.colorHigh ?? DEFAULT_HEATMAP_COLOR_HIGH;
  const opacity = o.opacity ?? DEFAULT_HEATMAP_OPACITY;
  const shape: HeatmapRampShape = { stops: o.stops, minOpacity: o.minOpacity };
  const { lut, lutRGBA } = rampFromSpec(rampSpec(colorLow, colorHigh, opacity, shape));
  return {
    bucketMs: finiteInt(o.bucketMs, DEFAULT_HEATMAP_BUCKET_MS),
    maxBuckets: finiteInt(o.maxBuckets, DEFAULT_HEATMAP_MAX_BUCKETS),
    maxLevels: finiteInt(o.maxLevels, DEFAULT_HEATMAP_MAX_LEVELS),
    gamma: o.gamma !== undefined && Number.isFinite(o.gamma) ? Math.max(0.05, o.gamma) : DEFAULT_HEATMAP_GAMMA,
    lut,
    lutRGBA,
  };
}

interface SnapshotBands {
  /** Packed `[bandLow, bandHigh, size]` triples across both sides. */
  readonly data: Float64Array;
  readonly minLow: number;
  readonly maxHigh: number;
  readonly maxSize: number;
}

const bandCache = new WeakMap<HeatmapSnapshot, SnapshotBands>();

/** Precomputes and caches packed price bands for an immutable snapshot. */
function snapshotBands(snapshot: HeatmapSnapshot): SnapshotBands {
  const cached = bandCache.get(snapshot);
  if (cached !== undefined) return cached;
  const bids = snapshot.bids;
  const asks = snapshot.asks;
  let gap = Infinity;
  for (let i = 1; i < bids.length; i++) {
    const d = Math.abs(bids[i]![0] - bids[i - 1]![0]);
    if (d > 0 && d < gap) gap = d;
  }
  for (let i = 1; i < asks.length; i++) {
    const d = Math.abs(asks[i]![0] - asks[i - 1]![0]);
    if (d > 0 && d < gap) gap = d;
  }
  const fallback = gap === Infinity ? 1 : gap;
  const data = new Float64Array((bids.length + asks.length) * 3);
  let offset = 0;
  let minLow = Infinity;
  let maxHigh = -Infinity;
  let maxSize = 0;
  const packSide = (levels: readonly DepthLevel[], outward: 1 | -1): void => {
    const len = levels.length;
    for (let i = 0; i < len; i++) {
      const level = levels[i]!;
      const price = level[0];
      const size = level[1];
      const next = i + 1 < len ? (levels[i + 1]![0] - price) * outward : NaN;
      const prev = i > 0 ? (price - levels[i - 1]![0]) * outward : NaN;
      const step = next > 0 ? next : prev > 0 ? prev : fallback;
      const outer = price + (outward * step) / 2;
      const inner = i === 0 ? price - (outward * step) / 2 : (levels[i - 1]![0] + price) / 2;
      const bandLow = inner < outer ? inner : outer;
      const bandHigh = inner > outer ? inner : outer;
      data[offset++] = bandLow;
      data[offset++] = bandHigh;
      data[offset++] = size;
      if (bandLow < minLow) minLow = bandLow;
      if (bandHigh > maxHigh) maxHigh = bandHigh;
      if (size > maxSize) maxSize = size;
    }
  };
  packSide(bids, -1);
  packSide(asks, 1);
  const result: SnapshotBands = { data, minLow, maxHigh, maxSize };
  bandCache.set(snapshot, result);
  return result;
}

function drawHeatmap(
  ctx: Canvas2DLike,
  target: PrimitiveDrawTarget,
  book: () => DepthBook | null,
  history: DepthHistory,
  o: ResolvedHeatmapOptions,
  scratch: { rows: Uint8Array; xs: Float64Array },
  state: { visibleMax: number },
): void {
  state.visibleMax = 0;
  history.record(book());
  const count = history.length;
  const candles = target.candles;
  const n = candles.length;
  if (count === 0 || n === 0) return;
  const ts = target.timeScale;
  const ps = target.priceScale;
  const rawSlots = ts.slots;
  const slots = rawSlots !== null && rawSlots.length === n ? rawSlots : null;
  const lastUnit = slots !== null ? slots[n - 1]! : n - 1;
  const height = target.height;
  if (!(Number.isFinite(height) && height > 0 && Number.isFinite(target.range.from))) return;
  const rows = Math.min(16_384, Math.max(1, Math.ceil(height)));
  if (scratch.rows.length < rows) scratch.rows = new Uint8Array(rows);
  const grid = scratch.rows;

  // X pixels of every bucket from the one straddling the range's left edge,
  // advancing a monotonic candle cursor instead of binary-searching per bucket.
  const from = Math.max(0, Math.min(n - 1, Math.floor(target.range.from)));
  const start = history.firstAtOrAfter(candles[from]!.time * 1000 - history.bucketMs);
  if (scratch.xs.length < count - start) scratch.xs = new Float64Array(count - start);
  const xs = scratch.xs;
  const firstCandleTime = candles[0]!.time;
  const lastInterval = n > 1 ? candles[n - 1]!.time - candles[n - 2]!.time : 0;
  let ci = -1;
  let end = count;
  for (let k = start; k < count; k++) {
    const timeMs = history.at(k)!.time;
    const t = timeMs / 1000;
    let position: number | null;
    if (t < firstCandleTime) {
      position = null;
    } else {
      if (ci < 0) {
        let lo = 0;
        let hi = n - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (candles[mid]!.time <= t) lo = mid;
          else hi = mid - 1;
        }
        ci = lo;
      } else {
        while (ci + 1 < n && candles[ci + 1]!.time <= t) ci++;
      }
      position = heatPositionAt(candles, slots, timeMs, ci);
    }
    const x = position === null ? NaN : ts.width - (lastUnit - position - ts.scrollOffset) * ts.barSpacing - ts.barSpacing / 2;
    xs[k - start] = x;
    if (x > ts.width) {
      end = k;
      break;
    }
  }
  const intervalMs = lastInterval * 1000;
  const columnPx = intervalMs > 0 ? Math.max(1, (ts.barSpacing * history.bucketMs) / intervalMs) : Math.max(1, ts.barSpacing);

  // Price bounds corresponding to y = [0, height] so Pass 1 avoids all priceToY calls.
  let visLow = -Infinity;
  let visHigh = Infinity;
  if (typeof ps.yToPrice === 'function') {
    const pA = ps.yToPrice(0);
    const pB = ps.yToPrice(height);
    visLow = Math.min(pA, pB);
    visHigh = Math.max(pA, pB);
  }

  // Pass 1: the rolling normalizer — largest level size inside the window.
  let max = 0;
  for (let k = start; k < end; k++) {
    const x = xs[k - start]!;
    if (Number.isNaN(x) || x + columnPx <= 0) continue;
    const bands = snapshotBands(history.at(k)!);
    if (bands.maxSize <= max || bands.maxHigh <= visLow || bands.minLow >= visHigh) continue;
    const data = bands.data;
    for (let i = 0; i < data.length; i += 3) {
      const size = data[i + 2]!;
      if (size > max && data[i + 1]! > visLow && data[i]! < visHigh) max = size;
    }
  }
  if (max <= 0) return;
  state.visibleMax = max;

  // Pass 2: aggregate per pixel column × pixel row (max intensity wins), one fill per run.
  // With a GL frame on the target (WebGL2 backend) runs become quads instead of fillRects.
  const gl = target.gl;
  const lut = o.lut;
  const lutRGBA = o.lutRGBA;
  const gamma = o.gamma;
  const isSqrt = gamma === 0.5;
  const invMax = 1 / max;
  const stepScale = HEATMAP_RAMP_STEPS - 1;
  const linY = typeof ps.linearTransform === 'function' ? ps.linearTransform() : null;
  const baseY = linY !== null ? linY.baseY : 0;
  const scaleMin = linY !== null ? linY.scaleMin : 0;
  const yPerUnit = linY !== null ? linY.yPerUnit : 0;
  let lastFill: string | undefined;
  let column = -1;
  let lo = rows;
  let hi = -1;
  const flush = (nextColumn: number): void => {
    if (column >= 0 && hi >= lo) {
      const w = Math.max(1, nextColumn - column);
      let r = lo;
      while (r <= hi) {
        const step = grid[r]!;
        if (step === 0) {
          r++;
          continue;
        }
        let r1 = r + 1;
        while (r1 <= hi && grid[r1] === step) r1++;
        if (gl !== undefined) {
          const c4 = step * 4;
          gl.quad(column, r, w, r1 - r, lutRGBA[c4]!, lutRGBA[c4 + 1]!, lutRGBA[c4 + 2]!, lutRGBA[c4 + 3]!);
        } else {
          const fill = lut[step]!;
          if (fill !== lastFill) ctx.fillStyle = lastFill = fill;
          ctx.fillRect(column, r, w, r1 - r);
        }
        r = r1;
      }
    }
    if (hi >= lo) grid.fill(0, lo, hi + 1);
    lo = rows;
    hi = -1;
  };
  for (let k = start; k < end; k++) {
    const x = xs[k - start]!;
    if (Number.isNaN(x) || x + columnPx <= 0) continue;
    const c = Math.floor(x);
    if (c !== column) {
      flush(c);
      column = c;
    }
    const bands = snapshotBands(history.at(k)!);
    if (bands.maxHigh <= visLow || bands.minLow >= visHigh) continue;
    const data = bands.data;
    for (let i = 0; i < data.length; i += 3) {
      const bandLow = data[i]!;
      const bandHigh = data[i + 1]!;
      if (bandHigh <= visLow || bandLow >= visHigh) continue;
      const size = data[i + 2]!;
      const ratio = size >= max ? 1 : size * invMax;
      const step = Math.round((isSqrt ? Math.sqrt(ratio) : ratio ** gamma) * stepScale);
      if (step === 0) continue;
      const yA = linY !== null ? baseY + (bandHigh - scaleMin) * yPerUnit : ps.priceToY(bandHigh);
      const yB = linY !== null ? baseY + (bandLow - scaleMin) * yPerUnit : ps.priceToY(bandLow);
      const yTop = yA < yB ? yA : yB;
      const yBottom = yA > yB ? yA : yB;
      if (!(yBottom > 0 && yTop < rows)) continue;
      const r0 = Math.max(0, Math.floor(yTop));
      const r1 = Math.min(rows, Math.max(r0 + 1, Math.ceil(yBottom)));
      for (let r = r0; r < r1; r++) if (step > grid[r]!) grid[r] = step;
      if (r0 < lo) lo = r0;
      if (r1 - 1 > hi) hi = r1 - 1;
    }
  }
  flush(column + Math.max(1, Math.round(columnPx)));
}

/** The shared-resolved primitive; `attachHeatmap` mutates `resolved` to live-update. */
function heatmapPrimitive(book: () => DepthBook | null, resolved: ResolvedHeatmapOptions, history: DepthHistory): Heatmap {
  const scratch = { rows: new Uint8Array(0), xs: new Float64Array(0) };
  const state = { visibleMax: 0 };
  return {
    zOrder: 'behind',
    get history() {
      return history;
    },
    get visibleMax() {
      return state.visibleMax;
    },
    draw(ctx, target) {
      drawHeatmap(ctx, target, book, history, resolved, scratch, state);
    },
  };
}

/**
 * A primitive painting the depth history behind the main pane's series. The
 * book `book` returns (null paints nothing new) is recorded at draw time;
 * options resolve over the defaults. Pixel-column aggregation keeps the fill
 * count proportional to the viewport rather than the bucket count.
 */
export function createHeatmapPrimitive(book: () => DepthBook | null, options: HeatmapOptions = {}): Heatmap {
  const resolved = resolveHeatmapOptions(options);
  return heatmapPrimitive(book, resolved, options.history ?? new DepthHistory(resolved));
}

/** The config section as primitive options; `enabled` is handled by the attach. */
function configOptions(config: HeatmapConfig): HeatmapOptions {
  return {
    bucketMs: config.bucketMs,
    maxBuckets: config.maxBuckets,
    maxLevels: config.maxLevels,
    colorLow: config.colorLow,
    colorHigh: config.colorHigh,
    stops: config.stops,
    opacity: config.opacity,
    minOpacity: config.minOpacity,
    gamma: config.gamma,
  };
}

/**
 * Attaches the liquidity heatmap to the main pane (z-order below the series),
 * recording `chart.depth` on every render. Options resolve over the config's
 * `heatmap` section, and an attached heatmap follows later
 * `updateConfig({ heatmap })` writes (ramp, opacity, gamma, bucket grid).
 */
export function attachHeatmap(chart: Chart, options: HeatmapOptions = {}): HeatmapApi {
  let explicit: HeatmapOptions = options;
  const resolved = resolveHeatmapOptions(mergeDeep(configOptions(chart.getConfig().heatmap), explicit));
  const history = options.history ?? new DepthHistory(resolved);
  const primitive = heatmapPrimitive(() => chart.depth, resolved, history);
  const handle: PanePrimitiveHandle = chart.attachPrimitive(primitive);

  /** Rebuilds the ramp and re-grids future records, keeping the retained window. */
  const apply = (): void => {
    const next = resolveHeatmapOptions(mergeDeep(configOptions(chart.getConfig().heatmap), explicit));
    Object.assign(resolved, next);
    history.configure(next);
    handle.requestUpdate();
  };

  const offConfig = chart.subscribeConfigChange(({ keys }) => {
    if (keys.includes('heatmap')) apply();
  });

  return {
    primitive,
    history,
    update(next) {
      explicit = mergeDeep(explicit, next);
      apply();
    },
    remove() {
      offConfig();
      handle.detach();
    },
  };
}
