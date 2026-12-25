/**
 * Pure candle helpers shared by the datafeed modules: interval bucketing,
 * tick folding and history normalization. Bucket arithmetic runs in integer
 * milliseconds; candle `time` stays in UNIX seconds (fractional only for
 * sub-second buckets).
 *
 * @module
 */

import { noteCandleTime, type Candle } from '../core/data.js';

/** Open time (ms) of the `intervalMs` bucket containing `nowMs`; buckets are epoch-aligned. */
export function bucketStartMs(nowMs: number, intervalMs: number): number {
  return Math.floor(nowMs / intervalMs) * intervalMs;
}

/** A candle's open time in whole milliseconds, exact for any `time` produced from integer ms. */
export function candleTimeMs(candle: Candle): number {
  return Math.round(candle.time * 1000);
}

/**
 * Folds a tick into `bar`, or opens a later bucket at the previous close (its
 * high/low include that close; volume restarts at 0). A tick for the bar's own
 * or an earlier bucket updates high/low/close in place and keeps the volume.
 * The caller supplies `bucketMs`; skipped buckets are not filled.
 */
export function applyTick(bar: Candle, price: number, bucketMs: number): Candle {
  if (bucketMs > candleTimeMs(bar)) {
    return {
      time: bucketMs / 1000,
      open: bar.close,
      high: Math.max(bar.close, price),
      low: Math.min(bar.close, price),
      close: price,
      volume: 0,
    };
  }
  return { ...bar, high: Math.max(bar.high, price), low: Math.min(bar.low, price), close: price };
}

/** A fresh OHLCV row, or null when the time or OHLC cannot be drawn. */
function normalizedRow(candle: Candle): Candle | null {
  if (candle == null || typeof candle !== 'object') return null;
  const { time, open, high, low, close } = candle;
  if (!Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close)) return null;
  if (!Number.isFinite(time) || !(time > 0)) return null;
  if (time > 1e11) noteCandleTime(time);
  const volume = candle.volume ?? 0;
  return {
    time,
    open,
    high: Math.max(high, open, close),
    low: Math.min(low, open, close),
    close,
    volume: volume >= 0 && Number.isFinite(volume) ? volume : 0,
  };
}

/**
 * Cleans a history page: drops rows with a non-finite OHLC or a non-finite /
 * non-positive time, expands `high`/`low` to cover `open` and `close`, zeroes
 * a missing, non-finite or negative volume, dedupes on `time` with the last
 * row winning, and sorts ascending. Returns fresh candles.
 */
export function normalizeCandles(candles: readonly Candle[]): Candle[] {
  const len = candles.length;
  const rows = new Array<Candle>(len);
  let write = 0;
  let prev = -Infinity;
  for (let i = 0; i < len; i++) {
    const row = normalizedRow(candles[i]!);
    if (row === null) continue;
    if (row.time > prev) {
      prev = row.time;
      rows[write++] = row;
      continue;
    }
    const byTime = new Map<number, Candle>();
    for (let j = 0; j < write; j++) byTime.set(rows[j]!.time, rows[j]!);
    byTime.set(row.time, row);
    for (let k = i + 1; k < len; k++) {
      const next = normalizedRow(candles[k]!);
      if (next !== null) byTime.set(next.time, next);
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time);
  }
  rows.length = write;
  return rows;
}
