/**
 * Layer-based canvas renderer facade with all built-in series, indicator,
 * and drawing hooks wired synchronously.
 *
 * @module
 */

import type { SeriesType } from '../config.js';
import type { Canvas2DLike } from '../dom.js';
import { SERIES_RENDERERS } from '../series/index.js';
import { drawDrawings } from './drawings.js';
import { drawIndicator } from './indicator-draw.js';
import { renderChartCore, renderOverlay, type DockedPaneRenderInfo, type PaneRenderInfo, type RenderHooks, type RenderView, type ResolvedDrawing } from './renderer-core.js';

export { renderOverlay };
export type { DockedPaneRenderInfo, PaneRenderInfo, RenderHooks, RenderView, ResolvedDrawing };

const FULL_HOOKS: RenderHooks = {
  drawIndicator,
  drawDrawings,
  fallbackSeries: (type) => SERIES_RENDERERS[type as SeriesType],
};

/**
 * Renders one complete frame. Pure with respect to `view`: every visual
 * decision flows from the view object, so tests can assert against a
 * recording mock context. All coordinates are CSS pixels; the 2D context is
 * scaled by `view.pixelRatio` for the duration of the frame.
 */
export function renderChart(ctx: Canvas2DLike, view: RenderView, overlay = true): void {
  renderChartCore(ctx, view, overlay, FULL_HOOKS);
}
