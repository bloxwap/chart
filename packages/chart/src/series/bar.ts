/**
 * OHLC bar series renderer.
 *
 * @module
 */

import type { SeriesDrawFn } from './types.js';

/** Draws classic OHLC bars: vertical high-low line with open/close ticks, batched by direction. */
export const drawBars: SeriesDrawFn = (ctx, candles, range, timeScale, priceScale, config, liveCandle) => {
  const tick = Math.max(1, Math.floor(timeScale.barSpacing * 0.3));
  ctx.lineWidth = 1;
  for (let pass = 0; pass < 2; pass++) {
    const up = pass === 0;
    let drawn = false;
    for (let i = range.from; i < range.to; i++) {
      const c = (i === candles.length - 1 ? liveCandle : undefined) ?? candles[i];
      if ((c.close >= (config.colorByPreviousClose && i > 0 ? candles[i - 1].close : c.open)) !== up) continue;
      if (!drawn) {
        ctx.beginPath();
        drawn = true;
      }
      const x = Math.round(timeScale.indexToX(i, candles.length)) + 0.5;
      const openY = priceScale.priceToY(c.open), closeY = priceScale.priceToY(c.close);
      ctx.moveTo(x, priceScale.priceToY(c.high));
      ctx.lineTo(x, priceScale.priceToY(c.low));
      ctx.moveTo(x - tick, openY);
      ctx.lineTo(x, openY);
      ctx.moveTo(x, closeY);
      ctx.lineTo(x + tick, closeY);
    }
    if (drawn) {
      ctx.strokeStyle = up ? config.upColor : config.downColor;
      ctx.stroke();
    }
  }
};
