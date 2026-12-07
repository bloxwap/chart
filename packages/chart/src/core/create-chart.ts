/**
 * Full-featured chart factory pre-loaded with all built-in indicators and drawings.
 * For tree-shaken builds that register only selected studies/tools, import {@link createCoreChart}.
 *
 * @module
 */

import { createIndicatorRegistry } from '../indicators/registry.js';
import { createDrawingRegistry } from '../drawings/registry.js';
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
      ...(options.registries?.series !== undefined ? { series: options.registries.series } : {}),
    },
  });
}
