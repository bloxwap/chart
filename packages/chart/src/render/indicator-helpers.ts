/**
 * Pure one-line indicator line lookup helpers shared by `render/settings-layers.ts`
 * and `render/indicator-draw.ts` without coupling status-line/price-reference
 * layers to full indicator + histogram painting.
 *
 * @module
 */

import type { TimeScale, VisibleRange } from '../core/scale.js';
import type { IndicatorLine } from '../indicators/types.js';

/**
 * Exclusive right edge of the plotted bar indices: `range.to`, extended into
 * the right-side whitespace when the chart is scrolled past the last candle,
 * so offset lines (Ichimoku spans) show there.
 */
export function indicatorRightEdge(range: VisibleRange, timeScale: TimeScale, length: number): number {
  return range.to > range.from ? Math.max(range.to, Math.ceil(length - timeScale.scrollOffset)) : range.to;
}

/** The value a line plots at bar `index` (its `offset` applied). */
export function lineValueAt(line: IndicatorLine, index: number): number | null | undefined {
  return line.values[index - (line.offset ?? 0)];
}

/** The color a line paints at bar `index` (per-index `colors` over `color`). */
export function lineColorAt(line: IndicatorLine, index: number): string {
  return line.colors?.[index - (line.offset ?? 0)] ?? line.color;
}
