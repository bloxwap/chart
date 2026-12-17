/**
 * Stochastic RSI (TradingView "Stoch RSI"): the stochastic of Wilder's RSI,
 * %K = SMA(stoch(rsi), k), %D = SMA(%K, d), with 80/20 bands. The rolling
 * RSI extremes use the WASM kernels when available: RSI is bounded to
 * 0–100 (f32 error below 4e-6), so %K stays far inside display precision.
 *
 * @module
 */

import type { Candle } from '../core/data.js';
import type { IndicatorDef } from './types.js';
import type { WasmKernels } from '../wasm/loader.js';
import { smallTail, TailSeries, TAIL_HISTORY_MARGIN } from './tail.js';
import { rsiValues, rsiCandleValues, updateRsi, retainRsi } from './rsi.js';
import { smaSparseValues, updateSparse } from './rolling.js';
import { stochBands, stochValues, updateStoch } from './stoch.js';
import { lengthParam, intInput, styleDef } from './params.js';

const states = new WeakMap<readonly (number | null)[], {
  rsi: TailSeries; raw: TailSeries;
}>();

/**
 * %K and %D of the Stochastic RSI. Null until RSI and both smoothing
 * windows are warm, and where the RSI window is flat (0/0). Every length is
 * floored.
 */
export function stochRsiValues(
  closes: readonly number[],
  rsiPeriod: number,
  stochPeriod: number,
  smoothK: number,
  smoothD: number,
  kernels: WasmKernels | null = null,
): { k: (number | null)[]; d: (number | null)[] } {
  const rsiValuesOut = rsiValues(closes, Math.floor(rsiPeriod));
  return smoothRsi(rsiValuesOut, stochPeriod, smoothK, smoothD, kernels);
}

function smoothRsi(rsiValuesOut: (number | null)[], stochPeriod: number, smoothK: number, smoothD: number,
  kernels: WasmKernels | null): { k: (number | null)[]; d: (number | null)[] } {
  const rsi = kernels === null ? new Float64Array(rsiValuesOut.length) : new Float32Array(rsiValuesOut.length);
  for (let i = 0; i < rsi.length; i++) rsi[i] = rsiValuesOut[i] ?? NaN;
  const raw = stochValues(rsi, rsi, rsi, stochPeriod, kernels);
  const k = smaSparseValues(raw, smoothK);
  if (stochPeriod >= 1 && stochPeriod <= rsiValuesOut.length && smoothK >= 1 && smoothK <= rsiValuesOut.length) {
    states.set(k, { rsi: retainRsi(rsiValuesOut, Math.floor(stochPeriod) + TAIL_HISTORY_MARGIN),
      raw: new TailSeries(raw, Math.floor(smoothK) + TAIL_HISTORY_MARGIN) });
  }
  return { k, d: smaSparseValues(k, smoothD) };
}

/** Stochastic RSI definition (params `rsi` = 14, `stoch` = 14, `k` = 3, `d` = 3; sub-pane). */
export const stochRsiIndicator: IndicatorDef = {
  name: 'stochrsi',
  label: 'Stochastic RSI',
  shortName: 'Stoch RSI',
  defaultParams: { rsi: 14, stoch: 14, k: 3, d: 3 },
  defaultColors: ['#2962ff', '#ff6d00', '#787b86', '#787b86'],
  defaultPane: 'sub',
  inputs: [
    /*#__PURE__*/ intInput('k', 'K'),
    /*#__PURE__*/ intInput('d', 'D'),
    /*#__PURE__*/ intInput('rsi', 'RSI length'),
    /*#__PURE__*/ intInput('stoch', 'Stochastic length'),
  ],
  styles: [
    /*#__PURE__*/ styleDef('k', 'K', 0),
    /*#__PURE__*/ styleDef('d', 'D', 1),
    /*#__PURE__*/ styleDef('upperBand', 'Upper band', 2, 'level'),
    /*#__PURE__*/ styleDef('lowerBand', 'Lower band', 3, 'level'),
  ],
  update(output, candles, from, params, _colors, kernels) {
    const k = output.lines[0].values as (number | null)[];
    const d = output.lines[1].values as (number | null)[];
    const state = states.get(k);
    const period = lengthParam(params, 'stoch', 14);
    if (state === undefined || from < period || !smallTail(candles.length, from, period)) return undefined;
    if (!updateRsi(state.rsi, candles, from, lengthParam(params, 'rsi', 14))) return undefined;
    const value = kernels === null
      ? (i: number): number => state.rsi.at(i) ?? NaN
      : (i: number): number => Math.fround(state.rsi.at(i) ?? NaN);
    updateStoch(state.raw, candles.length, from, period, value, value, value);
    // The RSI checkpoint also guarantees both smoothing checkpoints exist.
    updateSparse(k, state.raw, from, lengthParam(params, 'k', 3));
    updateSparse(d, k, from, lengthParam(params, 'd', 3));
    return output;
  },
  compute(candles: readonly Candle[], params: Record<string, number>, colors: readonly string[], kernels: WasmKernels | null) {
    const { k, d } = smoothRsi(
      rsiCandleValues(candles, lengthParam(params, 'rsi', 14)), lengthParam(params, 'stoch', 14),
      lengthParam(params, 'k', 3), lengthParam(params, 'd', 3), kernels,
    );
    return {
      pane: 'sub',
      lines: [
        { key: 'k', values: k, color: colors[0] ?? '#2962ff' },
        { key: 'd', values: d, color: colors[1] ?? '#ff6d00' },
      ],
      levels: stochBands(colors, 2),
    };
  },
};
