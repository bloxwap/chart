/**
 * Forecasting and measurement tools: long/short position, forecast, bars
 * pattern, ghost feed, projection, anchored VWAP, fixed range volume
 * profile, price/date/date-and-price range.
 *
 * @module
 */

import type { DrawingPoint } from '../config.js';
import { clampProfileRows, valueArea, volumeProfileRows } from '../core/profile.js';
import { drawing } from './define.js';
import type { DrawingDef, DrawPrimitive } from './types.js';
import {
  arrowHead,
  clampIndex,
  compact,
  dist,
  duration,
  mid,
  pctChange,
  poly,
  seg,
  signedDelta,
  changeText,
  spansPlot,
  text,
  timeAt,
  volumeBetween,
  type FullView,
  type Pt, rect, ellipse, fillPoly } from './geom.js';
import { sweep } from './fibonacci.js';

/** Default box width for a position whose target shares the entry bar. */
const MIN_POSITION_WIDTH = 80;

function position(name: string, long: boolean): DrawingDef {
  return /*#__PURE__*/ drawing(name, 1, ([e, t, s], v, pts) => {
      const entry = pts[0]!.price;
      const target = pts[1]!.price;
      const stop = pts[2]!.price;
      const left = e!.x;
      const right = Math.max(t!.x, s!.x, left + MIN_POSITION_WIDTH);
      const w = right - left;
      const reward = Math.abs(target - entry);
      const risk = Math.abs(stop - entry);
      const rr = risk === 0 ? '∞' : (reward / risk).toFixed(2);
      const cx = left + w / 2;
      // Labels stay whole while the box is on screen, even where it meets the price axis.
      const inside = spansPlot(left, right, v.width);
      const out: DrawPrimitive[] = [
        rect(left, Math.min(e!.y, t!.y), w, Math.abs(t!.y - e!.y), { fill: v.upColor, fillAlpha: 0.2, noStroke: true }),
        rect(left, Math.min(e!.y, s!.y), w, Math.abs(s!.y - e!.y), { fill: v.downColor, fillAlpha: 0.2, noStroke: true }),
        seg({ x: left, y: e!.y }, { x: right, y: e!.y }, { color: '#787b86' }),
        text(`Target: ${v.formatPrice(target)} (${pctChange(entry, target)})`, { x: cx, y: t!.y }, {
          align: 'center',
          baseline: long ? 'bottom' : 'top',
          bg: v.upColor,
          font: 'sans',
          inside,
        }),
        text(`Stop: ${v.formatPrice(stop)} (${pctChange(entry, stop)})`, { x: cx, y: s!.y }, {
          align: 'center',
          baseline: long ? 'top' : 'bottom',
          bg: v.downColor,
          font: 'sans',
          inside,
        }),
        text(`${long ? 'Long' : 'Short'} · R/R ${rr}`, { x: cx, y: e!.y }, { align: 'center', bg: '#787b86', font: 'sans', inside }),
      ];
      // Open P&L from the latest close inside the box's time span.
      const last = clampIndex(v.candles, Math.min(v.candles.length - 1, v.xToIndex(right)));
      if (last >= 0 && last >= pts[0]!.index) {
        const close = v.candles[last]!.close;
        const pnl = long ? close - entry : entry - close;
        out.push(
          text(`P&L ${signedDelta(v, pnl, entry)}`, { x: right + 4, y: v.priceToY(close) }, {
            bg: pnl >= 0 ? v.upColor : v.downColor,
            font: 'sans',
            size: 10,
            inside,
          }),
        );
      }
      return out;
    }, { maxPoints: 2, normalize: (pts) => {
      if (pts.length === 0) return [];
      const entry = pts[0]!;
      const targetPrice = entry.price * (long ? 1.02 : 0.98);
      const target = pts[1] ?? { index: entry.index + 20, price: Number.isFinite(targetPrice) ? targetPrice : entry.price };
      const stopPrice = entry.price - (target.price - entry.price) / 2;
      const stop = pts[2] ?? { index: target.index, price: Number.isFinite(stopPrice) ? stopPrice : entry.price };
      return [entry, target, stop];
    } });
}

/** Long position (entry, target; stop defaults to 2:1). */
export const longPositionDrawing = /*#__PURE__*/ position('long-position', true);
/** Short position (entry, target; stop defaults to 2:1). */
export const shortPositionDrawing = /*#__PURE__*/ position('short-position', false);

/** Forecast (2 points): source → target with change and time labels. */
export const forecastDrawing = /*#__PURE__*/ drawing('forecast', 2, ([a, b], v, pts) => {
    const t = timeAt(v.candles, pts[1]!.index);
    const lines = [
      changeText(v, pts[0]!.price, pts[1]!.price),
      ...(t === null ? [] : [v.formatTime(t)]),
    ];
    return [
      seg(a!, b!, { width: 2 }),
      ellipse(a!.x, a!.y, 4, 4, { fill: true, fillAlpha: 1 }),
      ellipse(b!.x, b!.y, 4, 4, { fill: true, fillAlpha: 1 }),
      seg({ x: b!.x, y: b!.y }, { x: b!.x, y: v.height }, { dash: [3, 3], alpha: 0.5 }),
      text(lines.join('\n'), { x: b!.x + 8, y: b!.y }, { bg: true, font: 'sans', inside: spansPlot(a!.x, b!.x, v.width) }),
    ];
  });

/** One synthetic candle drawn in pixel space. */
function ghostCandle(x: number, bodyW: number, open: number, close: number, high: number, low: number, color: string): DrawPrimitive[] {
  return [
    seg({ x, y: high }, { x, y: low }, { color, alpha: 0.6 }),
    rect(x - bodyW / 2, Math.min(open, close), bodyW, Math.max(1, Math.abs(close - open)), { color, fill: color, fillAlpha: 0.45, alpha: 0.6 }),
  ];
}

/** Bars pattern (3 points): copies bars a..b so the copy starts at c. */
export const barsPatternDrawing = /*#__PURE__*/ drawing('bars-pattern', 3, ([a, b], v, pts) => {
    const from = clampIndex(v.candles, Math.min(pts[0]!.index, pts[1]!.index));
    const to = clampIndex(v.candles, Math.max(pts[0]!.index, pts[1]!.index));
    if (from < 0) {
      return [rect(Math.min(a!.x, b!.x), Math.min(a!.y, b!.y), Math.abs(b!.x - a!.x), Math.abs(b!.y - a!.y), { dash: [4, 4] })];
    }
    const shift = pts[2]!.price - v.candles[from]!.open;
    const bodyW = Math.max(1, v.barSpacing * 0.6);
    const out: DrawPrimitive[] = [];
    for (let i = from; i <= to; i++) {
      const c = v.candles[i]!;
      const x = v.indexToX(pts[2]!.index + (i - from));
      out.push(
        ...ghostCandle(
          x,
          bodyW,
          v.priceToY(c.open + shift),
          v.priceToY(c.close + shift),
          v.priceToY(c.high + shift),
          v.priceToY(c.low + shift),
          c.close >= c.open ? v.upColor : v.downColor,
        ),
      );
    }
    return out;
  });

/** Maximum synthetic candles emitted per ghost-feed drawing per frame. */
const MAX_GHOST_CANDLES = 1_000;

/** Ghost feed (open-ended): synthetic candles following the clicked path. */
export const ghostFeedDrawing = /*#__PURE__*/ drawing('ghost-feed', 2, (_p, v, pts) => {
    const out: DrawPrimitive[] = [];
    const bodyW = Math.max(1, v.barSpacing * 0.6);
    const i0 = v.xToIndex(0);
    const i1 = v.xToIndex(v.width);
    const minIdx = Math.floor(Math.min(i0, i1)) - 1;
    const maxIdx = Math.ceil(Math.max(i0, i1)) + 1;
    let emitted = 0;
    for (let k = 0; k < pts.length - 1 && emitted < MAX_GHOST_CANDLES; k++) {
      const s = pts[k]!;
      const e = pts[k + 1]!;
      const bars = Math.max(1, Math.round(Math.abs(e.index - s.index)));
      const dir = e.index >= s.index ? 1 : -1;
      const lo = dir === 1 ? minIdx - s.index : s.index - maxIdx;
      const hi = dir === 1 ? maxIdx - s.index : s.index - minIdx;
      const jStart = Math.max(1, Math.ceil(lo));
      const jEnd = Math.min(bars, Math.floor(hi), jStart + (MAX_GHOST_CANDLES - emitted) - 1);
      if (!(jStart <= jEnd && Number.isSafeInteger(jEnd))) continue;
      let open = s.price + ((e.price - s.price) * (jStart - 1)) / bars;
      for (let j = jStart; j <= jEnd; j++) {
        const close = s.price + ((e.price - s.price) * j) / bars;
        const wick = Math.abs(close - open) * 0.6 + Math.abs(e.price - s.price) * 0.02;
        out.push(
          ...ghostCandle(
            v.indexToX(s.index + dir * j),
            bodyW,
            v.priceToY(open),
            v.priceToY(close),
            v.priceToY(Math.max(open, close) + wick),
            v.priceToY(Math.min(open, close) - wick),
            close >= open ? v.upColor : v.downColor,
          ),
        );
        open = close;
        emitted++;
      }
    }
    return out;
  }, { maxPoints: Infinity });

/** Projection (3 points): legs a→b→c with the c/b move ratio and an arc at b. */
export const projectionDrawing = /*#__PURE__*/ drawing('projection', 3, ([a, b, c], v, pts) => {
    const leg1 = pts[1]!.price - pts[0]!.price;
    const leg2 = pts[2]!.price - pts[1]!.price;
    const r = dist(b!, c!);
    const from = Math.atan2(a!.y - b!.y, a!.x - b!.x);
    const d = sweep(from, Math.atan2(c!.y - b!.y, c!.x - b!.x));
    const start = d >= 0 ? from : from + d;
    return [
      fillPoly([a!, b!, c!], 0.1),
      poly([a!, b!, c!]),
      ellipse(b!.x, b!.y, r, r, { start, end: start + Math.abs(d), dash: [4, 4] }),
      text(`${leg1 === 0 ? '—' : Math.abs(leg2 / leg1).toFixed(3)} (${pctChange(pts[1]!.price, pts[2]!.price)})`, mid(a!, c!), {
        align: 'center',
        bg: true,
        font: 'sans',
        inside: spansPlot(Math.min(a!.x, b!.x, c!.x), Math.max(a!.x, b!.x, c!.x), v.width),
      }),
    ];
  });

/** Anchored VWAP (1 point): volume-weighted average price from the anchor bar on. */
export const anchoredVwapDrawing = /*#__PURE__*/ drawing('anchored-vwap', 1, ([a], v, pts) => {
    const from = clampIndex(v.candles, pts[0]!.index);
    if (from < 0) return [ellipse(a!.x, a!.y, 4, 4, { fill: true, fillAlpha: 1 })];
    let pv = 0;
    let vol = 0;
    const count = v.candles.length - from;
    const points = new Array<number>(count * 2);
    let last = 0;
    for (let i = from; i < v.candles.length; i++) {
      const c = v.candles[i]!;
      const w = c.volume ?? 1;
      pv += ((c.high + c.low + c.close) / 3) * w;
      vol += w;
      last = vol === 0 ? c.close : pv / vol;
      const o = (i - from) * 2;
      points[o] = v.indexToX(i);
      points[o + 1] = v.priceToY(last);
    }
    const startX = points[0]!, startY = points[1]!;
    const endX = points[points.length - 2]!, endY = points[points.length - 1]!;
    return [
      { type: 'path', points, width: 2 },
      ellipse(startX, startY, 3, 3, { fill: true, fillAlpha: 1 }),
      text(`VWAP ${v.formatPrice(last)}`, { x: endX + 4, y: endY }, { bg: true, inside: spansPlot(startX, endX, v.width) }),
    ];
  });

/** Rows in the fixed range volume profile. */
export const VOLUME_PROFILE_ROWS = 24;

/** Per-row up/down volume for bars in `[from, to]`, spread uniformly over each bar's range. */
export function volumeProfile(
  v: FullView,
  from: number,
  to: number,
  rows: number,
): { lo: number; hi: number; up: number[]; down: number[] } {
  const prof = volumeProfileRows(v.candles, from, to, rows);
  if (prof) return prof;
  const count = clampProfileRows(rows);
  return { lo: 0, hi: 0, up: new Array<number>(count).fill(0), down: new Array<number>(count).fill(0) };
}

/** Fixed range volume profile (2 points): volume by price over bars a..b, with POC and value area. */
export const volumeProfileDrawing = /*#__PURE__*/ drawing('volume-profile', 2, ([a, b], v, pts) => {
    const left = Math.min(a!.x, b!.x);
    const right = Math.max(a!.x, b!.x);
    const from = clampIndex(v.candles, Math.min(pts[0]!.index, pts[1]!.index));
    const to = clampIndex(v.candles, Math.max(pts[0]!.index, pts[1]!.index));
    const frame: DrawPrimitive = rect(left, Math.min(a!.y, b!.y), right - left, Math.abs(b!.y - a!.y), { dash: [4, 4], alpha: 0.5 });
    if (from < 0) return [frame];
    const prof = volumeProfile(v, from, to, VOLUME_PROFILE_ROWS);
    const totals = prof.up.map((u, i) => u + prof.down[i]!);
    const max = Math.max(...totals) || 1;
    // Value area: grow from the POC until 70% of volume is covered.
    const va = valueArea(totals);
    const poc = va.poc;
    const rowH = (prof.hi - prof.lo) / VOLUME_PROFILE_ROWS;
    const width = (right - left) * 0.7;
    const top = v.priceToY(prof.hi);
    const bottom = v.priceToY(prof.lo);
    const out: DrawPrimitive[] = [{ ...frame, y: top, h: bottom - top }];
    totals.forEach((total, r) => {
      const y0 = v.priceToY(prof.lo + rowH * (r + 1));
      const h = Math.max(1, v.priceToY(prof.lo + rowH * r) - y0 - 1);
      const inVa = r >= va.low && r <= va.high;
      const uw = (prof.up[r]! / max) * width;
      const dw = (prof.down[r]! / max) * width;
      const alpha = inVa ? 0.55 : 0.25;
      if (total > 0) {
        out.push(rect(left, y0, uw, h, { fill: v.upColor, fillAlpha: alpha, noStroke: true }));
        out.push(rect(left + uw, y0, dw, h, { fill: v.downColor, fillAlpha: alpha, noStroke: true }));
      }
    });
    const pocY = v.priceToY(prof.lo + rowH * (poc + 0.5));
    out.push(seg({ x: left, y: pocY }, { x: right, y: pocY }, { color: '#f23645', width: 2 }));
    out.push(text(`POC ${v.formatPrice(prof.lo + rowH * (poc + 0.5))}`, { x: right + 4, y: pocY }, { bg: '#f23645', inside: spansPlot(left, right, v.width) }));
    return out;
  });

/** Price span summary, e.g. `+1.23 (+0.45%)`. */
function priceSpan(v: FullView, pts: readonly DrawingPoint[]): string {
  return changeText(v, pts[0]!.price, pts[1]!.price);
}

/** Bar/time span summary, e.g. `12 bars, 3h`. */
function dateSpan(v: FullView, pts: readonly DrawingPoint[]): string {
  const bars = Math.round(pts[1]!.index - pts[0]!.index);
  const t0 = timeAt(v.candles, pts[0]!.index);
  const t1 = timeAt(v.candles, pts[1]!.index);
  return `${bars} bars${t0 !== null && t1 !== null ? `, ${duration(t1 - t0)}` : ''}`;
}

function rangeBox(a: Pt, b: Pt, color: string): DrawPrimitive {
  return rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y), { fill: color, fillAlpha: 0.15, noStroke: true });
}

/** Double-headed-free measuring arrow from `from` to `to`. */
function measureArrow(from: Pt, to: Pt, color: string): DrawPrimitive[] {
  return [seg(from, to, { color }), arrowHead(from, to, 8, { color })];
}

/** Price range (2 points): vertical span with change and percent. */
export const priceRangeDrawing = /*#__PURE__*/ drawing('price-range', 2, ([a, b], v, pts) => {
    const color = pts[1]!.price >= pts[0]!.price ? v.upColor : v.downColor;
    const x = (a!.x + b!.x) / 2;
    return [
      rangeBox(a!, b!, color),
      seg({ x: a!.x, y: a!.y }, { x: b!.x, y: a!.y }, { color }),
      seg({ x: a!.x, y: b!.y }, { x: b!.x, y: b!.y }, { color }),
      ...measureArrow({ x, y: a!.y }, { x, y: b!.y }, color),
      text(priceSpan(v, pts), { x, y: b!.y + (b!.y <= a!.y ? -6 : 6) }, {
        align: 'center',
        baseline: b!.y <= a!.y ? 'bottom' : 'top',
        bg: color,
        font: 'sans',
        inside: spansPlot(a!.x, b!.x, v.width),
      }),
    ];
  });

/** Date range (2 points): horizontal span with bars, time and volume. */
export const dateRangeDrawing = /*#__PURE__*/ drawing('date-range', 2, ([a, b], v, pts) => {
    const color = '#2962ff';
    const y = (a!.y + b!.y) / 2;
    const vol = volumeBetween(v.candles, pts[0]!.index, pts[1]!.index);
    return [
      rangeBox(a!, b!, color),
      seg({ x: a!.x, y: a!.y }, { x: a!.x, y: b!.y }, { color }),
      seg({ x: b!.x, y: a!.y }, { x: b!.x, y: b!.y }, { color }),
      ...measureArrow({ x: a!.x, y }, { x: b!.x, y }, color),
      text(`${dateSpan(v, pts)}\nVol ${compact(vol)}`, { x: (a!.x + b!.x) / 2, y: Math.max(a!.y, b!.y) + 6 }, {
        align: 'center',
        baseline: 'top',
        bg: color,
        font: 'sans',
        inside: spansPlot(a!.x, b!.x, v.width),
      }),
    ];
  });

/** Date and price range (2 points): both spans in one box — the ruler/measure tool. */
export const datePriceRangeDrawing = /*#__PURE__*/ drawing('date-price-range', 2, ([a, b], v, pts) => {
    const color = pts[1]!.price >= pts[0]!.price ? v.upColor : v.downColor;
    const vol = volumeBetween(v.candles, pts[0]!.index, pts[1]!.index);
    const cx = (a!.x + b!.x) / 2;
    const cy = (a!.y + b!.y) / 2;
    const up = b!.y <= a!.y;
    return [
      rangeBox(a!, b!, color),
      ...measureArrow({ x: cx, y: a!.y }, { x: cx, y: b!.y }, color),
      ...measureArrow({ x: a!.x, y: cy }, { x: b!.x, y: cy }, color),
      text(`${priceSpan(v, pts)}\n${dateSpan(v, pts)}\nVol ${compact(vol)}`, { x: cx, y: b!.y + (up ? -6 : 6) }, {
        align: 'center',
        baseline: up ? 'bottom' : 'top',
        bg: color,
        font: 'sans',
        inside: spansPlot(a!.x, b!.x, v.width),
      }),
    ];
  });

/** All forecasting and measurement tools, in toolbar order. */
export const FORECAST_DRAWINGS = [
  longPositionDrawing,
  shortPositionDrawing,
  forecastDrawing,
  barsPatternDrawing,
  ghostFeedDrawing,
  projectionDrawing,
  anchoredVwapDrawing,
  volumeProfileDrawing,
  priceRangeDrawing,
  dateRangeDrawing,
  datePriceRangeDrawing,
] as const;
