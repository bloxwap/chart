/**
 * Convenience factories combining a chart instance with a paging datafeed.
 * Core binding lives in `./attach-datafeed.js` so `attachDatafeed` stays
 * decoupled from `createChart`.
 *
 * @module
 */

import { createCoreChart, type Chart, type CreateChartOptions } from '../core/chart-core.js';
import { createChart } from '../core/create-chart.js';
import {
  attachDatafeed,
  datafeedFootprintSource,
  DEFAULT_INITIAL_BARS,
  DEFAULT_PAGE_BARS,
  MIN_LAZY_LOAD_THRESHOLD,
  RETRY_BACKOFF_MS,
  MAX_RETRY_BACKOFF_MS,
  type Datafeed,
  type DatafeedDepthRequest,
  type DatafeedFetchDepthSnapshot,
  type DatafeedFetchGap,
  type DatafeedGapRequest,
  type DatafeedOptions,
  type DatafeedState,
} from './attach-datafeed.js';

export {
  attachDatafeed,
  datafeedFootprintSource,
  DEFAULT_INITIAL_BARS,
  DEFAULT_PAGE_BARS,
  MIN_LAZY_LOAD_THRESHOLD,
  RETRY_BACKOFF_MS,
  MAX_RETRY_BACKOFF_MS,
};
export type {
  Datafeed,
  DatafeedDepthRequest,
  DatafeedFetchDepthSnapshot,
  DatafeedFetchGap,
  DatafeedGapRequest,
  DatafeedOptions,
  DatafeedState,
};

/** Options for {@link createDatafeedChart}: chart options plus the datafeed's. */
export interface DatafeedChartOptions extends CreateChartOptions, DatafeedOptions {}

/** A chart with its datafeed; see {@link createDatafeedChart}. */
export interface DatafeedChart {
  readonly chart: Chart;
  readonly datafeed: Datafeed;
  /** Destroys the datafeed, then the chart. */
  destroy(): void;
}

function bindDatafeedChart(chart: Chart, options: DatafeedChartOptions): DatafeedChart {
  let datafeed: Datafeed;
  try {
    datafeed = attachDatafeed(chart, options);
  } catch (error) {
    chart.destroy();
    throw error;
  }
  return {
    chart,
    datafeed,
    destroy() {
      datafeed.destroy();
      chart.destroy();
    },
  };
}

/**
 * Creates a chart fed by a paging datafeed (with all built-in indicators and drawings).
 */
export function createDatafeedChart(options: DatafeedChartOptions): DatafeedChart {
  return bindDatafeedChart(createChart(options), options);
}

/**
 * Creates a lean chart (empty indicator/drawing registries unless supplied)
 * fed by a paging datafeed, allowing bundlers to tree-shake unused built-ins.
 */
export function createCoreDatafeedChart(options: DatafeedChartOptions): DatafeedChart {
  return bindDatafeedChart(createCoreChart(options), options);
}
