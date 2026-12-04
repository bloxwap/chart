/**
 * MACD — DIF = EMA(fast) − EMA(slow), DEA = EMA(DIF, signal), histogram = DIF − DEA.
 *
 * @module
 */

import type { Candle } from '../core/data.js';
import { DOWN_COLOR, UP_COLOR, type IndicatorDef, type IndicatorOutput } from './types.js';
import { TailState, smallTail } from './tail.js';
import { lengthParam } from './params.js';

const states = new WeakMap<IndicatorOutput, TailState<number[]>>();

/** MACD indicator definition (params `fast` = 12, `slow` = 26, `signal` = 9). */
export const macdIndicator: IndicatorDef = {
  name: 'macd',
  label: 'MACD',
  shortName: 'MACD',
  defaultParams: { fast: 12, slow: 26, signal: 9 },
  defaultColors: ['#2962ff', '#ff6d00', UP_COLOR, DOWN_COLOR],
  defaultPane: 'sub',
  inputs: [
    { key: 'fast', label: 'Fast length', min: 1, step: 1, integer: true },
    { key: 'slow', label: 'Slow length', min: 1, step: 1, integer: true },
    { key: 'signal', label: 'Signal smoothing', min: 1, step: 1, integer: true },
  ],
  styles: [
    { key: 'dif', label: 'MACD', colorIndex: 0 },
    { key: 'dea', label: 'Signal', colorIndex: 1 },
    { key: 'hist', label: 'Histogram positive', colorIndex: 2, kind: 'histogram' },
    { key: 'hist', label: 'Histogram negative', colorIndex: 3, kind: 'histogram' },
  ],
  update(output, candles, from, params) {
    const state = states.get(output);
    const fast = lengthParam(params, 'fast', 12);
    const slow = Math.max(fast + 1, lengthParam(params, 'slow', 26));
    const signal = lengthParam(params, 'signal', 9);
    const snapshot = state?.get(from - 1);
    if (!smallTail(candles.length, from) || snapshot === undefined) return undefined;
    let [previousFast, previousSlow, previous] = snapshot;
    const fastWeight = 2 / (fast + 1), oneMinusFast = 1 - fastWeight;
    const slowWeight = 2 / (slow + 1), oneMinusSlow = 1 - slowWeight;
    const dif = output.lines[0].values as (number | null)[];
    const dea = output.lines[1].values as (number | null)[];
    const hist = output.bars!.values as (number | null)[];
    const up = output.bars!.up as boolean[];
    const weight = 2 / (signal + 1), oneMinusWeight = 1 - weight;
    for (let i = from; i < candles.length; i++) {
      const close = candles[i].close;
      previousFast = close * fastWeight + previousFast * oneMinusFast;
      previousSlow = close * slowWeight + previousSlow * oneMinusSlow;
      const value = previousFast - previousSlow;
      previous = value * weight + previous * oneMinusWeight;
      dif[i] = value;
      dea[i] = previous;
      const bar = value - previous;
      hist[i] = bar;
      up[i] = bar >= 0;
      state!.save(i, candles.length, [previousFast, previousSlow, previous]);
    }
    state!.prune(candles.length);
    return output;
  },
  compute(candles: readonly Candle[], params: Record<string, number>, colors: readonly string[]) {
    const fast = lengthParam(params, 'fast', 12);
    const slow = Math.max(fast + 1, lengthParam(params, 'slow', 26));
    const signal = lengthParam(params, 'signal', 9);
    const len = candles.length;

    const dif = new Array<number | null>(len);
    const dea = new Array<number | null>(len);
    const hist = new Array<number | null>(len);
    const up = new Array<boolean>(len);
    const state = new TailState<number[]>(value => value.slice());

    if (len < slow) {
      dif.fill(null);
      dea.fill(null);
      hist.fill(null);
      up.fill(true);
    } else {
      const fastWeight = 2 / (fast + 1), oneMinusFast = 1 - fastWeight;
      const slowWeight = 2 / (slow + 1), oneMinusSlow = 1 - slowWeight;
      const weight = 2 / (signal + 1), oneMinusWeight = 1 - weight;
      dif.fill(null, 0, slow - 1);
      const signalWarmup = Math.min(len, slow + signal - 2);
      dea.fill(null, 0, signalWarmup);
      hist.fill(null, 0, signalWarmup);
      up.fill(true, 0, signalWarmup);

      // Fuse fast EMA, slow EMA, DIF, signal EMA, and histogram in one pass
      // over candles without allocating intermediate closes/EMA arrays.
      let fastSum = 0;
      let slowSum = 0;
      for (let i = 0; i < fast; i++) {
        const close = candles[i].close;
        fastSum += close;
        slowSum += close;
      }
      let curFast = fastSum / fast;
      for (let i = fast; i < slow; i++) {
        const close = candles[i].close;
        curFast = close * fastWeight + curFast * oneMinusFast;
        slowSum += close;
      }
      let curSlow = slowSum / slow;
      let signalSum = 0;
      let previous = 0;
      for (let i = slow - 1; i < len; i++) {
        if (i >= slow) {
          const close = candles[i].close;
          curFast = close * fastWeight + curFast * oneMinusFast;
          curSlow = close * slowWeight + curSlow * oneMinusSlow;
        }
        const value = curFast - curSlow;
        dif[i] = value;
        const count = i - slow + 2;
        if (count <= signal) signalSum += value;
        if (count < signal) continue;
        previous = count === signal ? signalSum / signal : value * weight + previous * oneMinusWeight;
        dea[i] = previous;
        const bar = value - previous;
        hist[i] = bar;
        up[i] = bar >= 0;
        if (i >= len - 2) state.save(i, len, [curFast, curSlow, previous]);
      }
    }

    const output: IndicatorOutput = {
      pane: 'sub',
      bars: {
        key: 'hist',
        values: hist,
        up,
        upColor: colors[2] ?? '#26a69a',
        downColor: colors[3] ?? '#ef5350',
      },
      lines: [
        { key: 'dif', values: dif, color: colors[0] ?? '#2962ff' },
        { key: 'dea', values: dea, color: colors[1] ?? '#ff6d00' },
      ],
    };
    states.set(output, state);
    return output;
  },
};
