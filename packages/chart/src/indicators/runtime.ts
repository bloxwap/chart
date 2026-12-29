/**
 * Indicator styling, parameter normalization, rendering, and hit-testing
 * runtime bundle. Passed synchronously by `createChart` and lazily loaded by
 * `createCoreChart` once an indicator is configured or added.
 *
 * @module
 */

import { hitIndicators } from '../core/indicator-hit.js';
import { drawIndicator, indicatorMinMax, indicatorRightEdge } from '../render/indicator-draw.js';
import { indicatorLineLabels } from './labels.js';
import { normalizeIndicatorParams } from './params.js';
import { applyIndicatorPatch, normalizeIndicatorConfig, styleIndicatorOutput } from './style.js';
import { resolveIndicatorColors } from './types.js';

export interface IndicatorRuntime {
  readonly drawIndicator: typeof drawIndicator;
  readonly indicatorMinMax: typeof indicatorMinMax;
  readonly indicatorRightEdge: typeof indicatorRightEdge;
  readonly hitIndicators: typeof hitIndicators;
  readonly applyIndicatorPatch: typeof applyIndicatorPatch;
  readonly normalizeIndicatorConfig: typeof normalizeIndicatorConfig;
  readonly styleIndicatorOutput: typeof styleIndicatorOutput;
  readonly normalizeIndicatorParams: typeof normalizeIndicatorParams;
  readonly indicatorLineLabels: typeof indicatorLineLabels;
  readonly resolveIndicatorColors: typeof resolveIndicatorColors;
}

export const INDICATOR_RUNTIME: IndicatorRuntime = {
  drawIndicator,
  indicatorMinMax,
  indicatorRightEdge,
  hitIndicators,
  applyIndicatorPatch,
  normalizeIndicatorConfig,
  styleIndicatorOutput,
  normalizeIndicatorParams,
  indicatorLineLabels,
  resolveIndicatorColors,
};
