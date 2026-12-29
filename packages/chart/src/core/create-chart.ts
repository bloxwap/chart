/**
 * Full-featured chart factory pre-loaded with all built-in indicators and drawings.
 * For tree-shaken builds that register only selected studies/tools, import {@link createCoreChart}.
 *
 * @module
 */

import { createIndicatorRegistry } from '../indicators/registry.js';
import { INDICATOR_RUNTIME } from '../indicators/runtime.js';
import { createDrawingRegistry } from '../drawings/registry.js';
import { DRAWING_RUNTIME } from '../drawings/runtime.js';
import { createSeriesRegistry } from '../series/registry.js';
import { HeikinAshiCache, heikinAshiLive } from '../series/heikin-ashi.js';
import { attachInlineBook } from '../render/inline-book.js';
import { attachHeatmap } from '../render/heatmap.js';
import { GLBackend } from '../render/gl/backend.js';
import { SNAPSHOT_RUNTIME } from './snapshot.js';
import { Chart, type CreateChartOptions } from './chart-core.js';

/**
 * Creates a chart pre-loaded with all built-in indicators, drawing models, and
 * series renderers. Inject a container canvas, or a `ChartDocument` from which
 * the canvas is created.
 */
export function createChart(options: CreateChartOptions): Chart {
  return new Chart({
    ...options,
    registries: {
      indicators: options.registries?.indicators ?? createIndicatorRegistry(),
      drawings: options.registries?.drawings ?? createDrawingRegistry(),
      series: options.registries?.series ?? createSeriesRegistry(),
      attachInlineBook: options.registries?.attachInlineBook ?? attachInlineBook,
      attachHeatmap: options.registries?.attachHeatmap ?? attachHeatmap,
      createGLBackend: options.registries?.createGLBackend ?? GLBackend.create,
      drawingRuntime: options.registries?.drawingRuntime ?? DRAWING_RUNTIME,
      indicatorRuntime: options.registries?.indicatorRuntime ?? INDICATOR_RUNTIME,
      snapshotRuntime: options.registries?.snapshotRuntime ?? SNAPSHOT_RUNTIME,
      heikinAshiRuntime: options.registries?.heikinAshiRuntime ?? {
        createCache: () => new HeikinAshiCache(),
        live: heikinAshiLive,
      },
    },
  });
}
