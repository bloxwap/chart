/**
 * Indicator registry: built-ins plus user-registered custom indicators.
 *
 * @module
 */

import type { IndicatorDef } from './types.js';
import { IndicatorRegistry } from './registry-store.js';
import { smaIndicator } from './sma.js';
import { emaIndicator } from './ema.js';
import { bollIndicator } from './boll.js';
import { macdIndicator } from './macd.js';
import { rsiIndicator } from './rsi.js';
import { kdjIndicator } from './kdj.js';
import { volIndicator } from './vol.js';
import { vwapIndicator } from './vwap.js';
import { adxIndicator } from './adx.js';
import { cciIndicator } from './cci.js';
import { mfiIndicator } from './mfi.js';
import { obvIndicator } from './obv.js';
import { maRibbonIndicator } from './ma-ribbon.js';
import { atrIndicator } from './atr.js';
import { supertrendIndicator } from './supertrend.js';
import { ichimokuIndicator } from './ichimoku.js';
import { donchianIndicator } from './donchian.js';
import { stochIndicator } from './stoch.js';
import { stochRsiIndicator } from './stochrsi.js';
import { psarIndicator } from './psar.js';

/** The built-in indicator definitions. */
export const BUILTIN_INDICATORS: readonly IndicatorDef[] = [
  smaIndicator,
  emaIndicator,
  bollIndicator,
  macdIndicator,
  rsiIndicator,
  kdjIndicator,
  volIndicator,
  vwapIndicator,
  adxIndicator,
  cciIndicator,
  mfiIndicator,
  obvIndicator,
  maRibbonIndicator,
  atrIndicator,
  supertrendIndicator,
  ichimokuIndicator,
  donchianIndicator,
  stochIndicator,
  stochRsiIndicator,
  psarIndicator,
];

export { IndicatorRegistry };

/**
 * Creates a registry pre-loaded with the built-ins.
 *
 * @param withBuiltins - Pass `false` for an empty registry.
 */
export function createIndicatorRegistry(withBuiltins = true): IndicatorRegistry {
  const registry = new IndicatorRegistry();
  if (withBuiltins) {
    for (const def of BUILTIN_INDICATORS) registry.register(def);
  }
  return registry;
}
