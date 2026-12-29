/**
 * Drawing geometry, rendering, and hit-testing runtime bundle.
 * Passed synchronously by `createChart` and lazily loaded by `createCoreChart`
 * once a drawing or draft is actually present.
 *
 * @module
 */

import { drawDrawings } from '../render/drawings.js';
import { resolveView } from './geom.js';
import { hitTest, primitivesBounds } from './hit.js';

export interface DrawingRuntime {
  readonly resolveView: typeof resolveView;
  readonly drawDrawings: typeof drawDrawings;
  readonly hitTest: typeof hitTest;
  readonly primitivesBounds: typeof primitivesBounds;
}

export const DRAWING_RUNTIME: DrawingRuntime = {
  resolveView,
  drawDrawings,
  hitTest,
  primitivesBounds,
};
