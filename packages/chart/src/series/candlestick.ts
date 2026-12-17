/**
 * Candlestick series renderer.
 *
 * @module
 */

import type { SeriesDrawFn } from './types.js';

/**
 * Draws OHLC candles: 1px wick plus a body rect, batched by direction into one
 * filled path per color (and one stroked path per color when bordered).
 * Wick and border colors fall back to body colors when left empty.
 */
export const drawCandlesticks: SeriesDrawFn = (ctx, candles, range, timeScale, priceScale, config, liveCandle) => {
  const from = range.from, to = range.to;
  if (to <= from) return;
  const bodyWidth = Math.max(1, Math.floor(timeScale.barSpacing * 0.7));
  const half = Math.floor(bodyWidth / 2);
  const borderW = Math.max(0, bodyWidth - 1);
  const { wickVisible, bodyVisible, borderVisible, colorByPreviousClose } = config;
  const len = candles.length, last = len - 1;
  const linearX = timeScale.slots === null;
  const tsWidth = timeScale.width, spacing = timeScale.barSpacing, halfSpacing = spacing / 2, scroll = timeScale.scrollOffset;
  const linY = priceScale.linearTransform();
  const baseY = linY !== null ? linY.baseY : 0, scaleMin = linY !== null ? linY.scaleMin : 0, yPerUnit = linY !== null ? linY.yPerUnit : 0;
  if (borderVisible) ctx.lineWidth = 1;
  for (let pass = 0; pass < 2; pass++) {
    const up = pass === 0;
    const color = up ? config.upColor : config.downColor;
    const wickColor = (up ? config.wickUpColor : config.wickDownColor) || color;
    const separateWick = wickVisible && bodyVisible && wickColor !== color;
    const drawLayer = (mode: 0 | 1 | 2): void => {
      // mode 0 = primary fill (combined wick+body or body/wick alone), 1 = separate wick fill, 2 = border stroke
      let drawn = false;
      for (let i = from; i < to; i++) {
        const c = (i === last ? liveCandle : undefined) ?? candles[i];
        if ((c.close >= (colorByPreviousClose && i > 0 ? candles[i - 1].close : c.open)) !== up) continue;
        if (!drawn) {
          if (mode === 2) ctx.strokeStyle = (up ? config.borderUpColor : config.borderDownColor) || color;
          else ctx.fillStyle = mode === 1 || !bodyVisible ? wickColor : color;
          ctx.beginPath();
          drawn = true;
        }
        const x = Math.round(linearX ? tsWidth - (last - i - scroll) * spacing - halfSpacing : timeScale.indexToX(i, len));
        if (mode === 1 || (mode === 0 && wickVisible && !separateWick)) {
          const yHigh = linY !== null ? baseY + (c.high - scaleMin) * yPerUnit : priceScale.priceToY(c.high);
          const yLow = linY !== null ? baseY + (c.low - scaleMin) * yPerUnit : priceScale.priceToY(c.low);
          ctx.rect(x, yHigh < yLow ? yHigh : yLow, 1, Math.max(1, Math.abs(yLow - yHigh)));
        }
        if (mode === 2 || (mode === 0 && bodyVisible)) {
          const yOpen = linY !== null ? baseY + (c.open - scaleMin) * yPerUnit : priceScale.priceToY(c.open);
          const yClose = linY !== null ? baseY + (c.close - scaleMin) * yPerUnit : priceScale.priceToY(c.close);
          const top = yOpen < yClose ? yOpen : yClose;
          const h = Math.max(1, Math.abs(yClose - yOpen));
          if (mode === 2) ctx.rect(x - half + 0.5, top + 0.5, borderW, Math.max(0, h - 1));
          else ctx.rect(x - half, top, bodyWidth, h);
        }
      }
      if (drawn) { if (mode === 2) ctx.stroke(); else ctx.fill(); }
    };
    if (separateWick) drawLayer(1);
    if (bodyVisible || (wickVisible && !separateWick)) drawLayer(0);
    if (borderVisible) drawLayer(2);
  }
};
