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
 * Draws sparse histogram bars anchored at y = 0 of the price scale, batched by
 * direction into one filled path per color. `up[i]` selects `upColor`/`downColor`
 * per bar; null values are skipped.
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
  const from = range.from;
  const to = range.to;
  if (to <= from) return;
  const barWidth = Math.max(1, Math.floor(timeScale.barSpacing * 0.6));
  const half = barWidth / 2;
  const zeroY = priceScale.priceToY(Math.max(priceScale.minPrice, Math.min(priceScale.maxPrice, 0)));
  const len = values.length;
  const last = len - 1;
  const linearX = timeScale.slots === null;
  const tsWidth = timeScale.width;
  const spacing = timeScale.barSpacing;
  const halfSpacing = spacing / 2;
  const scroll = timeScale.scrollOffset;
  const linY = priceScale.linearTransform();
  const baseY = linY !== null ? linY.baseY : 0;
  const scaleMin = linY !== null ? linY.scaleMin : 0;
  const yPerUnit = linY !== null ? linY.yPerUnit : 0;
  for (let pass = 0; pass < 2; pass++) {
    const rising = pass === 0;
    let drawn = false;
    for (let i = from; i < to; i++) {
      const v = values[i];
      if (v === null || Number.isNaN(v) || up[i] !== rising) continue;
      if (!drawn) {
        ctx.fillStyle = rising ? upColor : downColor;
        ctx.beginPath();
        drawn = true;
      }
      const x = linearX ? tsWidth - (last - i - scroll) * spacing - halfSpacing : timeScale.indexToX(i, len);
      const y = linY !== null ? baseY + (v - scaleMin) * yPerUnit : priceScale.priceToY(v);
      ctx.rect(x - half, y < zeroY ? y : zeroY, barWidth, Math.max(1, Math.abs(zeroY - y)));
    }
    if (drawn) ctx.fill();
  }
}

/** Histogram series over candle volumes, batched by candle direction. */
export const drawHistogram: SeriesDrawFn = (
  ctx: Canvas2DLike,
  candles: readonly Candle[],
  range: VisibleRange,
  timeScale: TimeScale,
  priceScale: PriceScale,
  config: SeriesConfig,
) => {
  const from = range.from;
  const to = range.to;
  if (to <= from) return;
  const barWidth = Math.max(1, Math.floor(timeScale.barSpacing * 0.6));
  const half = barWidth / 2;
  const zeroY = priceScale.priceToY(Math.max(priceScale.minPrice, Math.min(priceScale.maxPrice, 0)));
  const downColor = config.downColor === '' ? config.histogramColor : config.downColor;
  const byPrev = config.colorByPreviousClose;
  const len = candles.length;
  const last = len - 1;
  const linearX = timeScale.slots === null;
  const tsWidth = timeScale.width;
  const spacing = timeScale.barSpacing;
  const halfSpacing = spacing / 2;
  const scroll = timeScale.scrollOffset;
  const linY = priceScale.linearTransform();
  const baseY = linY !== null ? linY.baseY : 0;
  const scaleMin = linY !== null ? linY.scaleMin : 0;
  const yPerUnit = linY !== null ? linY.yPerUnit : 0;
  for (let pass = 0; pass < 2; pass++) {
    const rising = pass === 0;
    let drawn = false;
    for (let i = from; i < to; i++) {
      const c = candles[i];
      const volume = c.volume ?? 0;
      if (Number.isNaN(volume)) continue;
      if ((c.close >= (byPrev && i > 0 ? candles[i - 1].close : c.open)) !== rising) continue;
      if (!drawn) {
        ctx.fillStyle = rising ? config.upColor : downColor;
        ctx.beginPath();
        drawn = true;
      }
      const x = linearX ? tsWidth - (last - i - scroll) * spacing - halfSpacing : timeScale.indexToX(i, len);
      const y = linY !== null ? baseY + (volume - scaleMin) * yPerUnit : priceScale.priceToY(volume);
      ctx.rect(x - half, y < zeroY ? y : zeroY, barWidth, Math.max(1, Math.abs(zeroY - y)));
    }
    if (drawn) ctx.fill();
  }
};
