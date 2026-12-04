/**
 * KDJ — stochastic oscillator with 1/3 smoothing (K, D) and J = 3K − 2D.
 *
 * @module
 */

import type { Candle } from '../core/data.js';
import type { IndicatorDef } from './types.js';
import { lengthParam } from './params.js';

/**
 * Classic KDJ. RSV = (close − lowestLow(n)) / (highestHigh(n) − lowestLow(n)) × 100
 * (50 on a flat window); K and D start at 50 and smooth RSV/K by 1/3.
 * Values are null until the first full window at index `n - 1`.
 */
export function kdjValues(
  candles: readonly Candle[],
  n: number,
): { k: (number | null)[]; d: (number | null)[]; j: (number | null)[] } {
  const len = candles.length;
  const k: (number | null)[] = new Array<number | null>(len);
  const d: (number | null)[] = new Array<number | null>(len);
  const j: (number | null)[] = new Array<number | null>(len);
  if (!Number.isInteger(n) || n <= 0 || len < n) {
    k.fill(null);
    d.fill(null);
    j.fill(null);
    return { k, d, j };
  }
  k.fill(null, 0, n - 1);
  d.fill(null, 0, n - 1);
  j.fill(null, 0, n - 1);
  // Power-of-two monotonic index/value ring buffers: bitmask indexing avoids
  // integer division and keeping values inline avoids random candle lookups.
  const cap = 1 << (32 - Math.clz32(Math.max(1, n - 1)));
  const mask = cap - 1;
  const lows = new Uint32Array(cap);
  const lowVals = new Float64Array(cap);
  const highs = new Uint32Array(cap);
  const highVals = new Float64Array(cap);
  let lowHead = 0, lowTail = 0, highHead = 0, highTail = 0;
  let prevK = 50;
  let prevD = 50;
  for (let i = 0; i < len; i++) {
    if (lowHead < lowTail && lows[lowHead & mask] <= i - n) lowHead++;
    if (highHead < highTail && highs[highHead & mask] <= i - n) highHead++;
    const c = candles[i];
    const cLow = c.low;
    if (!Number.isNaN(cLow)) {
      while (lowHead < lowTail && lowVals[(lowTail - 1) & mask] >= cLow) lowTail--;
      const slot = lowTail++ & mask;
      lows[slot] = i;
      lowVals[slot] = cLow;
    }
    const cHigh = c.high;
    if (!Number.isNaN(cHigh)) {
      while (highHead < highTail && highVals[(highTail - 1) & mask] <= cHigh) highTail--;
      const slot = highTail++ & mask;
      highs[slot] = i;
      highVals[slot] = cHigh;
    }
    if (i < n - 1) continue;
    const low = lowHead < lowTail ? lowVals[lowHead & mask] : Infinity;
    const high = highHead < highTail ? highVals[highHead & mask] : -Infinity;
    const close = c.close;
    const rsv = high === low ? 50 : ((close - low) / (high - low)) * 100;
    const curK = (2 / 3) * prevK + (1 / 3) * rsv;
    const curD = (2 / 3) * prevD + (1 / 3) * curK;
    k[i] = curK;
    d[i] = curD;
    j[i] = 3 * curK - 2 * curD;
    prevK = curK;
    prevD = curD;
  }
  return { k, d, j };
}

/** KDJ indicator definition (name `'kdj'`, param `period`, default 9). */
export const kdjIndicator: IndicatorDef = {
  name: 'kdj',
  label: 'KDJ',
  shortName: 'KDJ',
  defaultParams: { period: 9 },
  defaultColors: ['#2962ff', '#ff6d00', '#ab47bc'],
  defaultPane: 'sub',
  inputs: [{ key: 'period', label: 'Period', min: 1, step: 1, integer: true }],
  styles: [
    { key: 'k', label: 'K', colorIndex: 0 },
    { key: 'd', label: 'D', colorIndex: 1 },
    { key: 'j', label: 'J', colorIndex: 2 },
  ],
  update(output, candles, from, params) {
    const period = lengthParam(params, 'period', 9);
    // Large batches/periods are cheaper with the linear monotonic-queue pass.
    if (!Number.isFinite(period) || (candles.length - from) * period > candles.length * 2) return undefined;
    const [k, d, j] = output.lines.map(line => line.values as (number | null)[]);
    let previousK = k[from - 1] ?? 50, previousD = d[from - 1] ?? 50;
    for (let i = from; i < candles.length; i++) {
      k[i] = d[i] = j[i] = null;
      if (i < period - 1) continue;
      let low = Infinity, high = -Infinity;
      for (let at = i - period + 1; at <= i; at++) {
        if (candles[at].low < low) low = candles[at].low;
        if (candles[at].high > high) high = candles[at].high;
      }
      const rsv = high === low ? 50 : (candles[i].close - low) / (high - low) * 100;
      previousK = 2 / 3 * previousK + 1 / 3 * rsv;
      previousD = 2 / 3 * previousD + 1 / 3 * previousK;
      k[i] = previousK; d[i] = previousD; j[i] = 3 * previousK - 2 * previousD;
    }
    return output;
  },
  compute(candles: readonly Candle[], params: Record<string, number>, colors: readonly string[]) {
    const period = lengthParam(params, 'period', 9);
    const { k, d, j } = kdjValues(candles, period);
    return {
      pane: 'sub',
      lines: [
        { key: 'k', values: k, color: colors[0] ?? '#2962ff' },
        { key: 'd', values: d, color: colors[1] ?? '#ff6d00' },
        { key: 'j', values: j, color: colors[2] ?? '#ab47bc' },
      ],
    };
  },
};
