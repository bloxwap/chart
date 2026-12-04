/**
 * BOLL — Bollinger Bands: SMA mid line ± `mult` population standard deviations.
 *
 * @module
 */

import type { Candle } from '../core/data.js';
import type { IndicatorDef } from './types.js';
import { smallTail } from './tail.js';
import { smaCandleValues, updateSma } from './sma.js';
import { lengthParam } from './params.js';

/**
 * Population standard deviation in O(length) time and O(period) scratch space.
 * Each window combines a suffix of the preceding block with the current
 * block's prefix. Centered Welford moments avoid subtracting nearly equal
 * squares (or subtracting an outgoing outlier from a rolling variance).
 */
export function stddevValues(values: readonly number[], period: number): (number | null)[] {
  const out = new Array<number | null>(values.length).fill(null);
  if (!Number.isInteger(period) || period <= 0 || values.length < period) return out;
  const suffixMean = new Float64Array(period);
  const suffixM2 = new Float64Array(period);
  let previousOrigin = 0;
  let origin = 0;
  let mean = 0;
  let m2 = 0;
  for (let i = 0; i < values.length; i++) {
    const offset = i % period;
    if (offset === 0) {
      if (i >= period) {
        previousOrigin = Number.isFinite(values[i - 1]) ? values[i - 1] : 0;
        let suffixAvg = 0;
        let suffixSq = 0;
        for (let j = period - 1; j >= 0; j--) {
          const value = values[i - period + j] - previousOrigin;
          const delta = value - suffixAvg;
          suffixAvg += delta / (period - j);
          suffixSq += delta * (value - suffixAvg);
          suffixMean[j] = suffixAvg;
          suffixM2[j] = suffixSq;
        }
      }
      origin = Number.isFinite(values[i]) ? values[i] : 0;
      mean = 0;
      m2 = 0;
    }
    const count = offset + 1;
    const value = values[i] - origin;
    const delta = value - mean;
    mean += delta / count;
    m2 += delta * (value - mean);
    if (i < period - 1) continue;
    let variance = m2;
    if (count < period) {
      const difference = (origin - previousOrigin) + mean - suffixMean[count];
      variance += suffixM2[count] + difference * difference * count * (period - count) / period;
    }
    out[i] = Math.sqrt(Math.max(0, variance / period));
  }
  return out;
}

/**
 * Writes BOLL upper/lower bands directly from `candles[start..]` without
 * copying closes into an intermediate array. Matches {@link stddevValues}
 * bit-for-bit on the same block-aligned range.
 */
function fillBollBands(
  candles: readonly Candle[],
  start: number,
  from: number,
  period: number,
  mult: number,
  mid: readonly (number | null)[],
  upper: (number | null)[],
  lower: (number | null)[],
): void {
  const len = candles.length - start;
  const suffixMean = new Float64Array(period);
  const suffixM2 = new Float64Array(period);
  let previousOrigin = 0;
  let origin = 0;
  let mean = 0;
  let m2 = 0;
  for (let i = 0; i < len; i++) {
    const offset = i % period;
    const idx = start + i;
    const close = candles[idx].close;
    if (offset === 0) {
      if (i >= period) {
        const prevClose = candles[idx - 1].close;
        previousOrigin = Number.isFinite(prevClose) ? prevClose : 0;
        let suffixAvg = 0;
        let suffixSq = 0;
        for (let j = period - 1; j >= 0; j--) {
          const value = candles[idx - period + j].close - previousOrigin;
          const delta = value - suffixAvg;
          suffixAvg += delta / (period - j);
          suffixSq += delta * (value - suffixAvg);
          suffixMean[j] = suffixAvg;
          suffixM2[j] = suffixSq;
        }
      }
      origin = Number.isFinite(close) ? close : 0;
      mean = 0;
      m2 = 0;
    }
    const count = offset + 1;
    const value = close - origin;
    const delta = value - mean;
    mean += delta / count;
    m2 += delta * (value - mean);
    if (idx < from || i < period - 1) continue;
    let variance = m2;
    if (count < period) {
      const difference = (origin - previousOrigin) + mean - suffixMean[count];
      variance += suffixM2[count] + difference * difference * count * (period - count) / period;
    }
    const m = mid[idx] as number;
    const s = Math.sqrt(Math.max(0, variance / period));
    upper[idx] = m + mult * s;
    lower[idx] = m - mult * s;
  }
}

/** BOLL indicator definition (params `period` = 20, `mult` = 2). */
export const bollIndicator: IndicatorDef = {
  name: 'boll',
  label: 'Bollinger Bands',
  shortName: 'BB',
  defaultParams: { period: 20, mult: 2 },
  defaultColors: ['#2962ff', '#ab47bc', '#ab47bc'],
  defaultPane: 'main',
  inputs: [
    { key: 'period', label: 'Length', min: 1, step: 1, integer: true },
    { key: 'mult', label: 'StdDev', min: 0.001, max: 50, step: 0.1 },
  ],
  styles: [
    { key: 'mid', label: 'Basis', colorIndex: 0 },
    { key: 'upper', label: 'Upper', colorIndex: 1 },
    { key: 'lower', label: 'Lower', colorIndex: 2 },
  ],
  update(output, candles, from, params) {
    const period = lengthParam(params, 'period', 20);
    if (!Number.isFinite(period) || !smallTail(candles.length, from, period)) return undefined;
    const mid = output.lines[0].values as (number | null)[];
    const upper = output.lines[1].values as (number | null)[];
    const lower = output.lines[2].values as (number | null)[];
    if (!updateSma(mid, candles, from, period)) return undefined;
    // stddev's moments reset at index-determined block boundaries. Include
    // the preceding complete block so suffix/prefix arithmetic is identical.
    const start = Math.max(0, (Math.floor(from / period) - 1) * period);
    fillBollBands(candles, start, from, period, params['mult'] ?? 2, mid, upper, lower);
    return output;
  },
  compute(candles: readonly Candle[], params: Record<string, number>, colors: readonly string[]) {
    const period = lengthParam(params, 'period', 20);
    const mult = params['mult'] ?? 2;
    const mid = smaCandleValues(candles, period);
    const upper = new Array<number | null>(candles.length);
    const lower = new Array<number | null>(candles.length);
    if (candles.length < period) {
      upper.fill(null);
      lower.fill(null);
    } else {
      upper.fill(null, 0, period - 1);
      lower.fill(null, 0, period - 1);
      fillBollBands(candles, 0, period - 1, period, mult, mid, upper, lower);
    }
    return {
      pane: 'main',
      lines: [
        { key: 'mid', values: mid, color: colors[0] ?? '#2962ff' },
        { key: 'upper', values: upper, color: colors[1] ?? '#ab47bc' },
        { key: 'lower', values: lower, color: colors[2] ?? '#ab47bc' },
      ],
    };
  },
};
