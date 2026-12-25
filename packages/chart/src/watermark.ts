/**
 * Watermark layer: centered text and/or image rendered under the series.
 *
 * @module
 */

import type { WatermarkConfig } from './config.js';
import type { Canvas2DLike } from './dom.js';
import { withAlpha } from './color.js';

/**
 * Draws the watermark into the plot area. The image (when present) is scaled
 * to at most half the plot size and centered; text sits at the center, shifted
 * down below the image when both are present.
 *
 * `fallbackFamily` (the theme sans family) is used when
 * `config.fontFamily` is empty; an explicit watermark font family always wins.
 */
export function drawWatermark(
  ctx: Canvas2DLike,
  config: WatermarkConfig,
  width: number,
  height: number,
  fallbackFamily: string,
): void {
  if (!config.visible) return;
  if (config.text === '' && config.image === null) return;
  ctx.save();
  ctx.globalAlpha = 1;
  const cx = width / 2;
  const cy = height / 2;
  const img = config.image;
  const hasText = config.text !== '';
  const hasImage = img !== null && img.width > 0 && img.height > 0;
  const family = config.fontFamily !== '' ? config.fontFamily : fallbackFamily;
  const imageH = hasImage ? img.height * Math.min(1, (width * 0.5) / img.width, (height * 0.5) / img.height) : 0;

  if (hasImage) {
    const scale = Math.min(1, (width * 0.5) / img.width, (height * 0.5) / img.height);
    const w = img.width * scale;
    const iy = cy - imageH / 2 - (hasText ? config.fontSize * 0.6 : 0);
    ctx.globalAlpha = config.opacity;
    ctx.drawImage(img, cx - w / 2, iy, w, imageH);
  }

  if (hasText) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = withAlpha(config.color, config.opacity);
    ctx.font = `${config.fontSize}px ${family}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(config.text, cx, cy + imageH / 2 + (hasImage ? config.fontSize * 0.2 : 0));
  }
  ctx.restore();
}
