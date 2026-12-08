/**
 * Volume overlay: direction-colored bars pinned to the bottom of the main
 * pane and drawn under the series, scaled to the tallest visible bar. It has
 * its own vertical scale, so the price autoscale never sees volume.
 *
 * @module
 */

import type { SeriesConfig } from '../config.js';
import type { Canvas2DLike } from '../dom.js';
import { DOWN_COLOR, UP_COLOR } from '../indicators/types.js';
import type { RenderView } from './renderer.js';

function seriesColor(color: string, series: SeriesConfig): string {
  return color === UP_COLOR ? series.upColor : color === DOWN_COLOR ? series.downColor : color;
}

let upCols = new Float64Array(512);
let downCols = new Float64Array(512);

/**
 * Draws `config.volume` bars in main-pane coordinates (the pane's top-left
 * at 0, 0) over a pane `paneHeight` pixels tall. Bars match the candle body
 * width and read the displayed bars (`view.displayCandles ?? view.candles`),
 * so a Heikin Ashi chart colors them by HA direction like the bars above,
 * and the last bar follows `view.liveCandle` in that same space. Heights are
 * unchanged, since HA bars carry the real volume. Missing, zero and non-finite
 * volumes draw nothing. Bars sharing a pixel column (below 1px bar spacing)
 * collapse to the tallest, so overlaps never compound the alpha. Batched into
 * at most two filled paths (up / down). No-op unless `config.volume.overlay`
 * is set with a positive opacity and height; restores `globalAlpha`.
 */
export function drawVolumeOverlay(ctx: Canvas2DLike, view: RenderView, paneHeight: number): void {
  const { volume, series } = view.config;
  if (!volume.overlay) return;
  const opacity = Math.min(1, volume.opacity);
  const fraction = Math.min(1, volume.height);
  if (!(opacity > 0 && fraction > 0)) return;
  const { range, timeScale, liveCandle } = view, candles = view.displayCandles ?? view.candles;
  const len = candles.length;
  const last = len - 1;
  let max = 0;
  for (let i = range.from; i < range.to; i++) {
    const v = ((i === last ? liveCandle : undefined) ?? candles[i]).volume ?? 0;
    if (v > max && v < Infinity) max = v;
  }
  if (max === 0) return;
  const scale = paneHeight * fraction / max;
  const width = Math.max(1, Math.floor(timeScale.barSpacing * 0.7));
  const half = Math.floor(width / 2);
  const upColor = seriesColor(volume.upColor, series);
  const downColor = seriesColor(volume.downColor, series);
  const linearX = timeScale.slots === null;
  const tsWidth = timeScale.width;
  const spacing = timeScale.barSpacing;
  const halfSpacing = spacing / 2;
  const scroll = timeScale.scrollOffset;
  // Ensure reusable scratch holds all visible collapsed columns without reallocating inside the loop.
  const needed = (range.to - range.from) * 2;
  if (upCols.length < needed) upCols = new Float64Array(needed);
  if (downCols.length < needed) downCols = new Float64Array(needed);
  let upLen = 0;
  let downLen = 0;
  // One pending bar per pixel column, flushed to its direction buffer when the column changes.
  let colX = Number.NaN;
  let colH = 0;
  let colUp = true;
  for (let i = range.from; i < range.to; i++) {
    const c = (i === last ? liveCandle : undefined) ?? candles[i];
    const v = c.volume ?? 0;
    if (!(v > 0 && v < Infinity)) continue;
    const height = Math.max(1, Math.round(v * scale));
    const isUp = c.close >= c.open;
    const x = Math.round(linearX ? tsWidth - (last - i - scroll) * spacing - halfSpacing : timeScale.indexToX(i, len));
    if (x === colX) {
      if (height > colH) { colH = height; colUp = isUp; }
      continue;
    }
    if (colH > 0) {
      if (colUp) { upCols[upLen++] = colX - half; upCols[upLen++] = colH; }
      else { downCols[downLen++] = colX - half; downCols[downLen++] = colH; }
    }
    colX = x; colH = height; colUp = isUp;
  }
  // max > 0 guarantees at least one pending bar.
  if (colUp) { upCols[upLen++] = colX - half; upCols[upLen++] = colH; }
  else { downCols[downLen++] = colX - half; downCols[downLen++] = colH; }

  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * opacity;
  if (upLen > 0) {
    ctx.fillStyle = upColor;
    ctx.beginPath();
    for (let k = 0; k < upLen; k += 2) ctx.rect(upCols[k]!, paneHeight - upCols[k + 1]!, width, upCols[k + 1]!);
    ctx.fill();
  }
  if (downLen > 0) {
    ctx.fillStyle = downColor;
    ctx.beginPath();
    for (let k = 0; k < downLen; k += 2) ctx.rect(downCols[k]!, paneHeight - downCols[k + 1]!, width, downCols[k + 1]!);
    ctx.fill();
  }
  ctx.globalAlpha = alpha;
}
