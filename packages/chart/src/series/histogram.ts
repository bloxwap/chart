/**
 * Histogram series renderer — candle-direction colored volume-style bars,
 * also used for indicator histogram output (VOL, MACD).
 *
 * @module
 */

import type { Candle } from '../core/data.js';
import type { PriceScale, TimeScale, VisibleRange } from '../core/scale.js';
import type { SeriesConfig } from '../config.js';
import type { Canvas2DLike } from '../dom.js';
import type { SeriesDrawFn } from './types.js';

/**
 * Draws sparse histogram bars anchored at y = 0 of the price scale.
 * `up[i]` selects `upColor`/`downColor` per bar; null values are skipped.
 */
export function drawHistogramBars(
  ctx: Canvas2DLike,
  values: readonly (number | null)[],
  up: readonly boolean[],
  range: VisibleRange,
  timeScale: TimeScale,
  priceScale: PriceScale,
  upColor: string,
  downColor: string,
): void {
  const barWidth = Math.max(1, Math.floor(timeScale.barSpacing * 0.6));
  const half = barWidth / 2;
  const zeroY = priceScale.priceToY(Math.max(priceScale.minPrice, Math.min(priceScale.maxPrice, 0)));
  let fill: string | undefined;
  for (let i = range.from; i < range.to; i++) {
    const v = values[i];
    if (v === null || Number.isNaN(v)) continue;
    const color = up[i] ? upColor : downColor;
    if (fill !== color) ctx.fillStyle = fill = color;
    const x = timeScale.indexToX(i, values.length);
    const y = priceScale.priceToY(v);
    ctx.fillRect(x - half, Math.min(y, zeroY), barWidth, Math.max(1, Math.abs(zeroY - y)));
  }
}

/** Histogram series over candle volumes, colored by candle direction. */
export const drawHistogram: SeriesDrawFn = (
  ctx: Canvas2DLike,
  candles: readonly Candle[],
  range: VisibleRange,
  timeScale: TimeScale,
  priceScale: PriceScale,
  config: SeriesConfig,
) => {
  const barWidth = Math.max(1, Math.floor(timeScale.barSpacing * 0.6));
  const half = barWidth / 2;
  const zeroY = priceScale.priceToY(Math.max(priceScale.minPrice, Math.min(priceScale.maxPrice, 0)));
  const downColor = config.downColor === '' ? config.histogramColor : config.downColor;
  let fill: string | undefined;
  for (let i = range.from; i < range.to; i++) {
    const c = candles[i];
    const volume = c.volume ?? 0;
    if (Number.isNaN(volume)) continue;
    const color = c.close >= (config.colorByPreviousClose && i > 0 ? candles[i - 1].close : c.open) ? config.upColor : downColor;
    if (fill !== color) ctx.fillStyle = fill = color;
    const x = timeScale.indexToX(i, candles.length);
    const y = priceScale.priceToY(volume);
    ctx.fillRect(x - half, Math.min(y, zeroY), barWidth, Math.max(1, Math.abs(zeroY - y)));
  }
};
