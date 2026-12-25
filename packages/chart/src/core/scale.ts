/**
 * Time (bar index) and price scale math: visible ranges, zoom/scroll,
 * pixel mapping, tick generation, and visible-range min/max with optional
 * WASM acceleration.
 *
 * @module
 */

import type { Candle } from './data.js';
import type { WasmKernels } from '../wasm/loader.js';
import type { PriceScaleMode } from '../config.js';

/** A half-open range of bar indices `[from, to)`. */
export interface VisibleRange {
  readonly from: number;
  readonly to: number;
}

/**
 * The viewport as a half-open window `[from, to)` of scroll units (bars, or
 * time slots on a continuous axis) counted from the first candle, clamped to
 * the data's `length` units.
 */
export interface SlotRange extends VisibleRange {
  readonly length: number;
}

/** Minimum and maximum bar spacing in pixels. */
export const MIN_BAR_SPACING = 0.5;
export const MAX_BAR_SPACING = 500;

/**
 * Maps bar indices to x pixels. The right edge of the viewport shows the
 * latest bar when `scrollOffset` is 0; positive offsets scroll into history.
 *
 * By default every candle occupies one slot (bar-indexed: time gaps collapse).
 * {@link setSlots} switches to a time-continuous layout where candle `i` sits at
 * slot `slots[i]`, so gaps show as empty space; `barSpacing` and `scrollOffset`
 * are then measured in slots rather than bars.
 */
export class TimeScale {
  /** Pixels per bar (per time slot in continuous mode). */
  barSpacing: number;
  /** Bars (slots in continuous mode) scrolled away from the right edge (fractional while zooming). */
  scrollOffset: number;
  /** Viewport width in pixels. */
  width: number;
  private slotMap: ArrayLike<number> | null = null;

  constructor(barSpacing = 6, width = 0) {
    this.barSpacing = barSpacing;
    this.scrollOffset = 0;
    this.width = width;
  }

  /** Updates the viewport width. */
  setViewport(width: number): void {
    this.width = Math.max(0, width);
  }

  /**
   * Places candle `i` at slot `slots[i]` (strictly increasing integers, one per
   * candle) for a time-continuous axis, or restores bar indexing with `null`.
   * Slots apply only while `slots.length` equals the `dataLength` passed to each
   * method; otherwise the bar-indexed math is used. Does not move the viewport.
   */
  setSlots(slots: ArrayLike<number> | null): void {
    this.slotMap = slots !== null && slots.length > 0 ? slots : null;
  }

  /** Current slot per candle, or `null` in bar-indexed mode. */
  get slots(): ArrayLike<number> | null {
    return this.slotMap;
  }

  /** The slot map when it covers `dataLength` candles, else `null` (bar-indexed math). */
  private slotsFor(dataLength: number): ArrayLike<number> | null {
    const slots = this.slotMap;
    return slots !== null && slots.length === dataLength ? slots : null;
  }

  /**
   * Visible bar index range for a dataset of `dataLength` candles; the left
   * edge keeps a one-bar margin. In continuous mode it holds the candles whose
   * slots fall in that window; when a gap fills the whole viewport it holds the
   * two candles around the gap, so autoscale frames the line crossing it.
   */
  visibleRange(dataLength: number): VisibleRange {
    const slots = this.slotsFor(dataLength);
    if (slots === null) return this.window(dataLength);
    const first = slots[0];
    const window = this.window(slots[dataLength - 1] - first + 1);
    const from = firstSlotAtLeast(slots, first + window.from);
    const to = firstSlotAtLeast(slots, first + window.to);
    return from === to && to > 0 && to < dataLength ? { from: to - 1, to: to + 1 } : { from, to };
  }

  /**
   * The viewport in scroll units counted from the first candle, for scroll math
   * that must neither stall inside nor jump across a time gap. Equals
   * {@link visibleRange} with `length: dataLength` when bar-indexed.
   */
  visibleSlots(dataLength: number): SlotRange {
    const slots = this.slotsFor(dataLength);
    const length = slots === null ? Math.max(0, dataLength) : slots[dataLength - 1] - slots[0] + 1;
    const { from, to } = this.window(length);
    return { from, to, length };
  }

  /**
   * Candles to draw for the visible `range`: `range` itself, plus in continuous
   * mode the candle beyond each edge that sits across a gap, so line segments
   * crossing a gap at either edge of the viewport still draw.
   */
  drawRange(range: VisibleRange, dataLength: number): VisibleRange {
    const slots = this.slotsFor(dataLength);
    const { from, to } = range;
    if (slots === null || to <= from) return range;
    const left = from > 0 && slots[from] - slots[from - 1] > 1 ? 1 : 0;
    const right = to < dataLength && slots[to] - slots[to - 1] > 1 ? 1 : 0;
    return left + right === 0 ? range : { from: from - left, to: to + right };
  }

  /** Bar-indexed visible window over `length` units (bars or slots). */
  private window(length: number): VisibleRange {
    if (length <= 0 || this.width <= 0) return { from: 0, to: 0 };
    const count = Math.ceil(this.width / this.barSpacing) + 1;
    const to = Math.min(length, Math.max(0, Math.ceil(length - this.scrollOffset)));
    const from = Math.max(0, Math.min(to, Math.floor(length - this.scrollOffset - count)));
    return { from, to };
  }

  /** X pixel of the center of bar `index`. */
  indexToX(index: number, dataLength: number): number {
    // Bar-indexed math stays inline: this runs once per drawn point.
    return this.slotMap === null
      ? this.width - (dataLength - 1 - index - this.scrollOffset) * this.barSpacing - this.barSpacing / 2
      : this.slotIndexToX(index, dataLength);
  }

  /** {@link indexToX} with a slot map set. */
  private slotIndexToX(index: number, dataLength: number): number {
    const slots = this.slotsFor(dataLength);
    const bars = slots === null ? dataLength - 1 - index : slots[dataLength - 1] - slotOf(slots, index);
    return this.width - (bars - this.scrollOffset) * this.barSpacing - this.barSpacing / 2;
  }

  /** Nearest bar index for x pixel `x`. */
  xToIndex(x: number, dataLength: number): number {
    return Math.round(this.xToFloatIndex(x, dataLength));
  }

  /**
   * Fractional bar index for x pixel `x` (no rounding; may fall outside the dataset).
   * In continuous mode positions inside a gap interpolate between its two candles.
   */
  xToFloatIndex(x: number, dataLength: number): number {
    if (this.slotMap === null) {
      return dataLength - 1 - this.scrollOffset - (this.width - x - this.barSpacing / 2) / this.barSpacing;
    }
    const slots = this.slotsFor(dataLength);
    const last = slots === null ? dataLength - 1 : slots[dataLength - 1];
    const slot = last - this.scrollOffset - (this.width - x - this.barSpacing / 2) / this.barSpacing;
    return slots === null ? slot : indexOfSlot(slots, slot);
  }

  /**
   * Multiplies bar spacing by `factor`, keeping the bar under `anchorX`
   * stationary when provided. Returns whether the scale changed.
   */
  zoom(factor: number, dataLength: number, anchorX?: number): boolean {
    if (!Number.isFinite(factor) || factor <= 0 ||
        (anchorX !== undefined && !Number.isFinite(anchorX))) return false;
    const oldSpacing = this.barSpacing;
    const next = Math.min(MAX_BAR_SPACING, Math.max(MIN_BAR_SPACING, oldSpacing * factor));
    if (next === oldSpacing) return false;
    if (anchorX !== undefined) {
      this.scrollOffset += (this.width - anchorX) * (1 / oldSpacing - 1 / next);
    }
    this.barSpacing = next;
    this.clampScroll(dataLength);
    return true;
  }

  /** Scrolls by `bars` (slots in continuous mode; positive moves toward history). Non-finite distances are ignored. */
  scroll(bars: number, dataLength: number): void {
    if (!Number.isFinite(bars)) return;
    this.scrollOffset += bars;
    this.clampScroll(dataLength);
  }

  /** Scrolls so that bar `index` becomes the rightmost visible bar. A non-finite index is ignored. */
  scrollTo(index: number, dataLength: number): void {
    if (!Number.isFinite(index)) return;
    const slots = this.slotsFor(dataLength);
    this.scrollOffset = slots === null ? dataLength - 1 - index : slots[dataLength - 1] - slotOf(slots, index);
    this.clampScroll(dataLength);
  }

  /** Fits bars `[from, to]` (any order) edge to edge in the viewport. Non-finite bounds are ignored. */
  fitRange(from: number, to: number, dataLength: number): void {
    if (!Number.isFinite(from) || !Number.isFinite(to)) return;
    const slots = this.slotsFor(dataLength);
    const lo = slots === null ? Math.min(from, to) : slotOf(slots, Math.min(from, to));
    const hi = slots === null ? Math.max(from, to) : slotOf(slots, Math.max(from, to));
    const bars = Math.max(1, hi - lo + 1);
    if (this.width > 0) {
      this.barSpacing = Math.min(MAX_BAR_SPACING, Math.max(MIN_BAR_SPACING, this.width / bars));
    }
    this.scrollOffset = (slots === null ? dataLength - 1 : slots[dataLength - 1]) - hi;
    this.clampScroll(dataLength);
  }

  private clampScroll(dataLength: number): void {
    if (!Number.isFinite(this.scrollOffset)) this.scrollOffset = 0;
    const slots = this.slotsFor(dataLength);
    const maxOffset = Math.max(0, slots === null ? dataLength - 1 : slots[dataLength - 1] - slots[0]);
    const minOffset = -Math.ceil(this.width / this.barSpacing);
    this.scrollOffset = Math.min(maxOffset, Math.max(minOffset, this.scrollOffset));
  }
}

/** Index of the first slot `>= value` in ascending `slots` (the slot count when none is). */
export function firstSlotAtLeast(slots: ArrayLike<number>, value: number): number {
  let lo = 0;
  let hi = slots.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (slots[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Slot position of fractional bar `index`: linear between candles, one slot per bar beyond the data. */
function slotOf(slots: ArrayLike<number>, index: number): number {
  const last = slots.length - 1;
  if (index <= 0) return slots[0] + index;
  if (index >= last) return slots[last] + (index - last);
  const i = Math.floor(index);
  return i === index ? slots[i] : slots[i] + (index - i) * (slots[i + 1] - slots[i]);
}

/** Inverse of the slot mapping: fractional bar index at slot position `slot` of ascending `slots`. */
export function indexOfSlot(slots: ArrayLike<number>, slot: number): number {
  const last = slots.length - 1;
  if (slot <= slots[0]) return slot - slots[0];
  if (slot >= slots[last]) return last + (slot - slots[last]);
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (slots[mid] <= slot) lo = mid;
    else hi = mid;
  }
  return lo + (slot - slots[lo]) / (slots[hi] - slots[lo]);
}

/** Maps prices to y pixels within a pane of fixed height. */
export class PriceScale {
  private min = 0;
  private max = 1;
  private _height = 0;
  private _topMargin = 0.08;
  private _bottomMargin = 0.08;
  private _mode: PriceScaleMode = 'regular';
  private _inverted = false;
  private _basePrice = 1;
  private dirty = true;
  private topPx = 0;
  private usable = 0;
  private scaleMin = 0;
  private scaleSpan = 1;
  private baseY = 0;
  private yPerUnit = 0;
  private readonly linear = { baseY: 0, scaleMin: 0, yPerUnit: 0 };

  /** Pane height in pixels. */
  get height(): number { return this._height; }
  set height(v: number) { if (v !== this._height) { this._height = v; this.dirty = true; } }

  /** Fraction of height reserved above the max price. */
  get topMargin(): number { return this._topMargin; }
  set topMargin(v: number) { if (v !== this._topMargin) { this._topMargin = v; this.dirty = true; } }

  /** Fraction of height reserved below the min price. */
  get bottomMargin(): number { return this._bottomMargin; }
  set bottomMargin(v: number) { if (v !== this._bottomMargin) { this._bottomMargin = v; this.dirty = true; } }

  get mode(): PriceScaleMode { return this._mode; }
  set mode(v: PriceScaleMode) { if (v !== this._mode) { this._mode = v; this.dirty = true; } }

  get inverted(): boolean { return this._inverted; }
  set inverted(v: boolean) { if (v !== this._inverted) { this._inverted = v; this.dirty = true; } }

  /** First visible close; a zero reference uses 1 to keep transforms finite. */
  get basePrice(): number { return this._basePrice; }
  set basePrice(v: number) { if (v !== this._basePrice) { this._basePrice = v; this.dirty = true; } }

  private sync(): void {
    this.topPx = this._height * this._topMargin;
    this.usable = this._height * (1 - this._topMargin - this._bottomMargin);
    const min = this._mode === 'regular' ? this.min : this.toScale(this.min);
    const max = this._mode === 'regular' ? this.max : this.toScale(this.max);
    const span = max - min;
    if (Number.isFinite(span) && span !== 0) {
      this.scaleMin = min;
      this.scaleSpan = span;
      this.baseY = this._inverted ? this.topPx : this.topPx + this.usable;
      this.yPerUnit = (this._inverted ? this.usable : -this.usable) / span;
    } else {
      this.scaleMin = Number.isFinite(min) ? min : 0;
      this.scaleSpan = 0;
      this.baseY = this.topPx + this.usable / 2;
      this.yPerUnit = 0;
    }
    this.linear.baseY = this.baseY;
    this.linear.scaleMin = this.scaleMin;
    this.linear.yPerUnit = this.yPerUnit;
    this.dirty = false;
  }

  /**
   * Cached affine coefficients for `'regular'` mode (`baseY + (p - scaleMin) * yPerUnit`),
   * or `null` for non-linear scale modes. Reused across calls without allocating.
   */
  linearTransform(): { readonly baseY: number; readonly scaleMin: number; readonly yPerUnit: number } | null {
    if (this.dirty) this.sync();
    return this._mode === 'regular' ? this.linear : null;
  }

  /** Converts raw prices to the selected scale's units. */
  toScale(price: number): number {
    const base = this._basePrice || 1;
    if (this._mode === 'percent') return (price - base) / Math.abs(base) * 100;
    if (this._mode === 'indexed') return price / base * 100;
    if (this._mode === 'logarithmic') {
      return this.min > 0 ? Math.log10(Math.max(Number.MIN_VALUE, price))
        : Math.sign(price) * Math.log10(1 + Math.abs(price));
    }
    return price;
  }

  fromScale(value: number): number {
    const base = this._basePrice || 1;
    if (this._mode === 'percent') return base + value / 100 * Math.abs(base);
    if (this._mode === 'indexed') return value / 100 * base;
    if (this._mode === 'logarithmic') return this.min > 0 ? 10 ** value : Math.sign(value) * (10 ** Math.abs(value) - 1);
    return value;
  }

  format(price: number, formatter: (value: number) => string, precision: number | null = null): string {
    const value = this._mode === 'percent' || this._mode === 'indexed' ? this.toScale(price) : price;
    const digits = precision === null ? null : Math.max(0, Math.min(12, Math.round(precision)));
    const text = digits !== null ? value.toFixed(digits)
      : this._mode === 'percent' || this._mode === 'indexed' ? value.toFixed(2) : formatter(value);
    return text + (this._mode === 'percent' ? '%' : '');
  }

  /** Sets the displayed price range; degenerate ranges are padded. */
  setRange(min: number, max: number): void {
    this.dirty = true;
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      this.min = 0;
      this.max = 1;
      return;
    }
    if (min === max) {
      const pad = Math.abs(min) * 0.01 || 1;
      const lo = min - pad;
      const hi = max + pad;
      this.min = Number.isFinite(lo) ? lo : -Number.MAX_VALUE;
      this.max = Number.isFinite(hi) ? hi : Number.MAX_VALUE;
      return;
    }
    this.min = Math.min(min, max);
    this.max = Math.max(min, max);
  }

  /** Current minimum price of the range. */
  get minPrice(): number {
    return this.min;
  }

  /** Current maximum price of the range. */
  get maxPrice(): number {
    return this.max;
  }

  /** Y pixel for `price`. */
  priceToY(price: number): number {
    if (this.dirty) this.sync();
    if (this.yPerUnit === 0) return this.baseY;
    const scaled = this._mode === 'regular' ? price : this.toScale(price);
    return this.baseY + (scaled - this.scaleMin) * this.yPerUnit;
  }

  /** Price for y pixel `y`. */
  yToPrice(y: number): number {
    if (this.dirty) this.sync();
    const fraction = this.usable > 0 ? (y - this.topPx) / this.usable : 0.5;
    const scaled = this.scaleMin + (this._inverted ? fraction : 1 - fraction) * this.scaleSpan;
    return this._mode === 'regular' ? scaled : this.fromScale(scaled);
  }

  /** Roughly `count` "nice" tick prices spanning the range. */
  ticks(count = 6): number[] {
    if (this.dirty) this.sync();
    const a = this.scaleMin;
    const b = a + this.scaleSpan;
    const raw = priceTicks(Math.min(a, b), Math.max(a, b), count);
    return this._mode === 'regular' ? raw : raw.map((value) => this.fromScale(value));
  }
}

/** Picks a 1/2/5·10^n step close to `raw`. */
export function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  if (!(mag > 0)) return raw;
  const norm = raw / mag;
  const nice = norm >= 5 ? 5 : norm >= 2 ? 2 : 1;
  return nice * mag;
}

/** Upper bound on requested price-axis ticks to prevent unbounded loops. */
const MAX_PRICE_TICKS = 256;

/** Generates "nice" tick values between `min` and `max`. */
export function priceTicks(min: number, max: number, count = 6): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min || !Number.isFinite(count) || count <= 0) return [];
  if (min === max) return [min];
  const clamped = Math.min(count, MAX_PRICE_TICKS);
  const step = niceStep((max - min) / Math.max(1, clamped));
  const ticks: number[] = [];
  const start = Math.ceil(min / step) * step;
  const limit = max + step * 1e-9;
  const maxTicks = MAX_PRICE_TICKS * 2;
  for (let v = start, prev = -Infinity; Number.isFinite(v) && v <= limit && v > prev && ticks.length < maxTicks; prev = v, v += step) {
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return ticks;
}

/**
 * Min/max of `high`/`low` over candles in `[from, to)`.
 * Uses the WASM SIMD kernel when available, otherwise a scalar JS loop.
 */
export function visibleMinMax(
  candles: readonly Candle[],
  from: number,
  to: number,
  kernels: WasmKernels | null,
): { min: number; max: number } {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return { min: 0, max: 1 };
  const start = Math.max(0, Math.floor(from));
  const end = Math.min(candles.length, Math.ceil(to));
  if (end <= start) return { min: 0, max: 1 };
  // The SIMD kernel propagates NaN. Use it only when this window is finite;
  // otherwise the scalar loop below skips non-finite highs and lows.
  if (kernels !== null && windowIsFinite(candles, start, end)) {
    const n = end - start;
    const buf = new Float32Array(n * 2);
    for (let i = start; i < end; i++) {
      const c = candles[i];
      buf[i - start] = c.low;
      buf[n + i - start] = c.high;
    }
    try {
      return kernels.minmax(buf);
    } catch {
      // Fall back to scalar JS if WASM linear memory cannot grow for this window.
    }
  }
  let min = Infinity;
  let max = -Infinity;
  for (let i = start; i < end; i++) {
    const c = candles[i];
    if (c.low < min) min = c.low;
    if (c.high > max) max = c.high;
  }
  return { min, max };
}

function windowIsFinite(candles: readonly Candle[], start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const candle = candles[i]!;
    if (!Number.isFinite(candle.low) || !Number.isFinite(candle.high)) return false;
  }
  return true;
}

/** Min/max over a sparse indicator value series within `[from, to)`. */
export function seriesMinMax(
  values: readonly (number | null)[],
  from: number,
  to: number,
): { min: number; max: number } | null {
  const start = Math.max(0, from);
  const end = Math.min(values.length, to);
  let min = Infinity;
  let max = -Infinity;
  let seen = false;
  for (let i = start; i < end; i++) {
    const v = values[i];
    if (v === null || !Number.isFinite(v)) continue;
    seen = true;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return seen ? { min, max } : null;
}
