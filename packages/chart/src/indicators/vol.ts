/**
 * VOL — volume histogram, colored by candle direction.
 *
 * @module
 */

import type { Candle } from '../core/data.js';
import { DOWN_COLOR, UP_COLOR, type IndicatorDef } from './types.js';
import { styleDef } from './params.js';

/** VOL indicator definition (no params; colors = up/down bars, following the candles by default). */
export const volIndicator: IndicatorDef = {
  name: 'vol',
  label: 'Volume',
  shortName: 'Vol',
  defaultParams: {},
  defaultColors: [UP_COLOR, DOWN_COLOR],
  defaultPane: 'sub',
  inputs: [],
  styles: [
    /*#__PURE__*/ styleDef('volume', 'Growing', 0, 'histogram'),
    /*#__PURE__*/ styleDef('volume', 'Falling', 1, 'histogram'),
  ],
  update(output, candles, from) {
    const values = output.bars!.values as number[];
    const up = output.bars!.up as boolean[];
    for (let i = from; i < candles.length; i++) {
      values[i] = candles[i].volume ?? 0;
      up[i] = candles[i].close >= candles[i].open;
    }
    return output;
  },
  compute(candles: readonly Candle[], _params: Record<string, number>, colors: readonly string[]) {
    const len = candles.length;
    const values = new Array<number>(len);
    const up = new Array<boolean>(len);
    for (let i = 0; i < len; i++) {
      const c = candles[i];
      values[i] = c.volume ?? 0;
      up[i] = c.close >= c.open;
    }
    return {
      pane: 'sub',
      lines: [],
      bars: {
        key: 'volume',
        values,
        up,
        upColor: colors[0] ?? '#26a69a',
        downColor: colors[1] ?? '#ef5350',
      },
    };
  },
};
