/**
 * A history-paging, tick-folding datafeed bound to a chart: the drop-in for a
 * TradingView UDF datafeed. `setSymbol` loads recent bars, scrolling near the
 * left edge pages older history in, and mid-price ticks fold into live bars
 * with gap backfill. Superseded reads are aborted and never touch the chart.
 * No timers: loading is driven by viewport changes and explicit calls, and a
 * failed read is retried by the edge only after a backoff.
 *
 * Kept separate from `createChart` so bundlers never pull the chart core when
 * importing `attachDatafeed` or `datafeedFootprintSource`.
 *
 * @module
 */

import type { Chart } from '../core/chart-core.js';
import type { Candle } from '../core/data.js';
import type { DepthBook } from '../core/depth.js';
import type { FootprintSource } from '../core/footprint.js';
import { Emitter, type VisibleRangeChangeEvent } from '../core/events.js';
import type { Trade } from '../core/trade.js';
import type { FrameScheduler } from '../core/zoom.js';
import { createAbortController, type AbortControllerLike, type DatafeedSignal } from './abort.js';
import { createDepthBookManager, type DepthBookManager, type DepthDelta, type DepthSnapshot } from './depth-book.js';
import { createLiveBarFolder, type FetchGap, type LiveBarFolder } from './live-bar-folder.js';
import { createTradeAggregation, type FootprintBar, type TradeAggregation } from './trade-aggregation.js';
import { barsInWindow, loadHistory, pageHistory, type FetchBars, type HistoryRead, type LoadHistoryOptions } from './pagination.js';

/** Bars loaded by `setSymbol`: bloxwap.pro's `HISTORY_BARS`. */
export const DEFAULT_INITIAL_BARS = 500;

/** Bars requested per lazy history page. */
export const DEFAULT_PAGE_BARS = 1_000;

/** Floor of the default lazy-load threshold, in bars from the left edge. */
export const MIN_LAZY_LOAD_THRESHOLD = 50;

/**
 * After a failed read, ms before the left edge retries it on its own; it
 * doubles with each failure in a row. `loadMore()` retries at once.
 */
export const RETRY_BACKOFF_MS = 1_000;

/** Longest wait between the left edge's own retries of failed reads, in ms. */
export const MAX_RETRY_BACKOFF_MS = 30_000;

/** Context handed to a {@link DatafeedFetchGap}. */
export interface DatafeedGapRequest {
  readonly symbol: string;
  readonly intervalMs: number;
  /** Aborted when the symbol or interval changes, or the datafeed is destroyed. */
  readonly signal: DatafeedSignal;
}

/**
 * Gap-repair read for bars opening within `[fromMs, toMs]` (inclusive). A plain
 * `FetchGap` fits; the third argument names the current symbol.
 */
export type DatafeedFetchGap = (fromMs: number, toMs: number, request: DatafeedGapRequest) => Promise<readonly Candle[]>;

/** Context handed to a {@link DatafeedFetchDepthSnapshot}. */
export interface DatafeedDepthRequest {
  readonly symbol: string;
  /** Aborted when the symbol or interval changes, or the datafeed is destroyed. */
  readonly signal: DatafeedSignal;
}

/**
 * L2 book snapshot read for `request.symbol`: the initial load of the depth
 * channel and every sequence-gap resync. The stream of diff-depth events goes
 * to `Datafeed.pushDepth`.
 */
export type DatafeedFetchDepthSnapshot = (request: DatafeedDepthRequest) => Promise<DepthSnapshot>;

/** Options for {@link attachDatafeed}. */
export interface DatafeedOptions {
  /** Symbol to load right away (together with `intervalMs`). */
  symbol?: string;
  /** Bar width in whole ms for the initial `symbol`. */
  intervalMs?: number;
  /** History source; see {@link FetchBars}. */
  fetchBars: FetchBars;
  /** Gap repair for live folding. Default: `fetchBars` over the gap. */
  fetchGap?: DatafeedFetchGap;
  /**
   * L2 book snapshot source. Given, the datafeed maintains a depth book for
   * the current symbol, stored outside the candle store: `pushDepth` folds
   * Binance-style diff-depth events into it (snapshot load, then deltas, with
   * sequence-gap resync and the same retry backoff as history reads), every
   * book update re-renders through `chart.setDepth`, and `subscribeDepth`
   * listeners receive it. Without it `pushDepth` is ignored and
   * `subscribeDepth` never fires.
   */
  fetchDepthSnapshot?: DatafeedFetchDepthSnapshot;
  /** Bars loaded by `setSymbol` (a positive integer). Default {@link DEFAULT_INITIAL_BARS}. */
  initialBars?: number;
  /** Bars per lazy history page (a positive integer). Default {@link DEFAULT_PAGE_BARS}. */
  pageBars?: number;
  /**
   * Most rows one `fetchBars` call may return (a positive integer): no more
   * than the source's own per-request cap. See `LoadHistoryOptions.pageSize`.
   * Default 5000 (Hyperliquid's cap).
   */
  pageSize?: number;
  /**
   * Empty `fetchBars` pages in a row that mark the history exhausted (a
   * positive integer); shorter holes in the source are stepped over. See
   * `LoadHistoryOptions.maxEmptyPages`. Default 3.
   */
  maxEmptyPages?: number;
  /**
   * Load older history once fewer than this many bars hide past the left edge
   * (finite, nonnegative; 0 waits until blank space shows before the first bar).
   * Default: the visible bar count, at least {@link MIN_LAZY_LOAD_THRESHOLD}.
   */
  lazyLoadThreshold?: number;
  /** Wall clock in ms, also timing retry backoff. Default: the chart's clock (`chart.now()`). */
  now?: () => number;
  /**
   * Applies live bars at most once per frame, e.g. the `createFrameScheduler`
   * shared with pointer work and animations. Default: each tick's bar is applied at once.
   */
  scheduler?: Pick<FrameScheduler, 'request' | 'cancel'>;
  /** Makes the controller behind each symbol's reads. Default: the global one. */
  createAbortController?: () => AbortControllerLike;
  /** Receives history and gap read failures and listener errors. */
  onError?(error: unknown): void;
}

/** A snapshot of a {@link Datafeed}'s progress. */
export interface DatafeedState {
  readonly symbol: string | null;
  readonly intervalMs: number | null;
  /** True while a history read for the current symbol is in flight. */
  readonly loading: boolean;
  /**
   * True once paging ran out of history (`maxEmptyPages` empty pages in a
   * row, or a page that added no bars): no older history exists.
   */
  readonly exhausted: boolean;
  /** The last load's failure, or null; cleared by the next successful load. */
  readonly error: unknown;
}

/** A datafeed driving one chart; see {@link attachDatafeed}. */
export interface Datafeed extends DatafeedState {
  readonly state: DatafeedState;
  setSymbol(symbol: string, intervalMs: number): Promise<void>;
  loadMore(bars?: number): Promise<number>;
  pushTick(price: number, symbol?: string): void;
  pushDepth(delta: DepthDelta, symbol?: string): void;
  subscribeDepth(symbol: string, onBook: (book: DepthBook) => void): () => void;
  pushTrade(trade: Trade, symbol?: string): void;
  subscribeTrades(symbol: string, onTrade: (trade: Trade) => void): () => void;
  footprintBar(timeMs: number): FootprintBar | null;
  footprintBars(fromMs: number, toMs: number): FootprintBar[];
  subscribeState(listener: (state: DatafeedState) => void): () => void;
  destroy(): void;
}

/** One symbol + interval; replaced wholesale by `setSymbol`. */
interface Session {
  readonly symbol: string;
  readonly intervalMs: number;
  readonly controller: AbortControllerLike;
  folder: LiveBarFolder | null;
  depth: DepthBookManager | null;
  tape: TradeAggregation;
  inflight: Promise<number> | null;
  loaded: boolean;
  exhausted: boolean;
  error: unknown;
  failures: number;
  retryAtMs: number;
}

/**
 * Binds a paging datafeed to an existing chart (e.g. one from `<Chart onReady>`
 * or the one a toolbar wraps). Loading starts at once when `symbol` and
 * `intervalMs` are given, otherwise at the first `setSymbol`.
 */
export function attachDatafeed(chart: Chart, options: DatafeedOptions): Datafeed {
  const { fetchBars, fetchGap, fetchDepthSnapshot, pageSize, maxEmptyPages, lazyLoadThreshold, scheduler, onError } = options;
  const newController = options.createAbortController ?? createAbortController;
  const initialBars = options.initialBars ?? DEFAULT_INITIAL_BARS;
  const pageBars = options.pageBars ?? DEFAULT_PAGE_BARS;
  for (const [name, value] of [['initialBars', initialBars], ['pageBars', pageBars], ['pageSize', pageSize ?? 1], ['maxEmptyPages', maxEmptyPages ?? 1]] as const) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`chart-ts: ${name} must be a positive integer, got ${value}`);
  }
  if (lazyLoadThreshold !== undefined && !(Number.isFinite(lazyLoadThreshold) && lazyLoadThreshold >= 0)) {
    throw new Error(`chart-ts: lazyLoadThreshold must be finite and nonnegative, got ${lazyLoadThreshold}`);
  }
  const now = options.now ?? (() => chart.now());
  const pageOptions: Pick<LoadHistoryOptions, 'pageSize' | 'maxEmptyPages'> = {};
  if (pageSize !== undefined) pageOptions.pageSize = pageSize;
  if (maxEmptyPages !== undefined) pageOptions.maxEmptyPages = maxEmptyPages;
  const states = new Emitter<DatafeedState>();
  const depthListeners = new Map<string, Emitter<DepthBook>>();
  const tradeListeners = new Map<string, Emitter<Trade>>();
  let session: Session | null = null;
  let destroyed = false;
  let lastRange: VisibleRangeChangeEvent | null = null;
  let firstTime: number | null = null;
  const queued = new Map<number, Candle>();
  let queuedBook: DepthBook | null = null;
  let framePending = false;
  let frame = 0;

  function report(error: unknown): void {
    try {
      onError?.(error);
    } catch {
      // The host's handler failed too: nowhere left to send it.
    }
  }

  function snapshot(): DatafeedState {
    return {
      symbol: session?.symbol ?? null,
      intervalMs: session?.intervalMs ?? null,
      loading: session !== null && session.inflight !== null,
      exhausted: session?.exhausted ?? false,
      error: session?.error ?? null,
    };
  }

  function notify(): void {
    try {
      states.emit(snapshot());
    } catch (error) {
      report(error);
    }
  }

  function end(s: Session | null): void {
    s?.controller.abort();
    s?.folder?.dispose();
    if (s?.depth != null) {
      s.depth.dispose();
      chart.setDepth(null);
    }
    queued.clear();
    queuedBook = null;
    if (!framePending) return;
    framePending = false;
    scheduler!.cancel(frame);
  }

  function scheduleFrame(): void {
    if (framePending) return;
    framePending = true;
    frame = scheduler!.request(applyQueued);
  }

  function publishBook(s: Session, book: DepthBook): void {
    if (scheduler === undefined) {
      chart.setDepth(book);
    } else {
      queuedBook = book;
      scheduleFrame();
    }
    depthListeners.get(s.symbol)?.emit(book);
  }

  function publish(bar: Candle): void {
    if (scheduler === undefined) {
      chart.appendData(bar);
      return;
    }
    queued.set(bar.time, bar);
    scheduleFrame();
  }

  function applyQueued(): void {
    framePending = false;
    const bars = [...queued.values()];
    const book = queuedBook;
    queued.clear();
    queuedBook = null;
    try {
      chart.batch(() => {
        for (const bar of bars) chart.appendData(bar);
        if (book !== null) chart.setDepth(book);
      });
    } catch (error) {
      report(error);
    }
  }

  function start(s: Session, load: () => Promise<number>): Promise<number> {
    const flight = settle(s, load);
    s.inflight = flight;
    notify();
    return flight;
  }

  async function settle(s: Session, load: () => Promise<number>): Promise<number> {
    let added = 0;
    try {
      added = await load();
      s.error = null;
      s.failures = 0;
      s.retryAtMs = -Infinity;
    } catch (error) {
      if (s !== session) return 0;
      s.error = error;
      s.retryAtMs = now() + Math.min(MAX_RETRY_BACKOFF_MS, RETRY_BACKOFF_MS * 2 ** s.failures++);
      report(error);
    }
    if (s !== session) return 0;
    s.inflight = null;
    notify();
    if (added > 0) maybeLoad();
    return added;
  }

  function gapFetch(s: Session): FetchGap {
    const request: DatafeedGapRequest = { symbol: s.symbol, intervalMs: s.intervalMs, signal: s.controller.signal };
    return async (fromMs, toMs) => {
      try {
        return fetchGap !== undefined
          ? await fetchGap(fromMs, toMs, request)
          : await loadHistory({ fetchBars, ...request, fromMs, toMs, countBack: barsInWindow(s.intervalMs, fromMs, toMs), ...pageOptions });
      } catch (error) {
        if (s === session) report(error);
        throw error;
      }
    };
  }

  async function initialLoad(s: Session): Promise<number> {
    let read: HistoryRead;
    try {
      read = await pageHistory({
        fetchBars, symbol: s.symbol, intervalMs: s.intervalMs, toMs: now(), countBack: initialBars,
        signal: s.controller.signal, ...pageOptions,
      });
    } catch (error) {
      if (s === session) chart.setData([]);
      throw error;
    }
    if (s !== session) return 0;
    const { bars } = read;
    s.loaded = true;
    s.exhausted = read.exhausted;
    s.folder = createLiveBarFolder({
      intervalMs: s.intervalMs,
      seedBar: bars[bars.length - 1] ?? null,
      onBar: publish,
      fetchGap: gapFetch(s),
      now,
      batch: (run) => chart.batch(run),
      onError: report,
    });
    chart.batch(() => {
      chart.updateConfig({ timeAxis: { intervalMs: s.intervalMs }, timeScale: { intervalMs: s.intervalMs } });
      chart.setData(bars);
      chart.scale.scrollTo(bars.length - 1);
    });
    return bars.length;
  }

  async function pageLoad(s: Session, bars: number): Promise<number> {
    const toMs = firstTime === null ? now() : Math.round(firstTime * 1000) - 1;
    const older = await pageHistory({
      fetchBars, symbol: s.symbol, intervalMs: s.intervalMs, toMs, countBack: bars,
      signal: s.controller.signal, ...pageOptions,
    });
    if (s !== session) return 0;
    const added = chart.prependData(older.bars);
    if (added === 0 || older.exhausted) s.exhausted = true;
    return added;
  }

  function loadMore(bars = pageBars): Promise<number> {
    const s = session;
    if (s === null || !(Number.isFinite(bars) && bars >= 1)) return Promise.resolve(0);
    if (s.inflight !== null) return s.inflight;
    if (!s.loaded) return start(s, () => initialLoad(s));
    if (s.exhausted) return Promise.resolve(0);
    return start(s, () => pageLoad(s, Math.floor(bars)));
  }

  function maybeLoad(): void {
    const s = session, range = lastRange;
    if (s === null || range === null || !s.loaded || s.inflight !== null || s.exhausted || now() < s.retryAtMs) return;
    const threshold = lazyLoadThreshold ?? Math.max(MIN_LAZY_LOAD_THRESHOLD, range.logicalTo - range.logicalFrom + 1);
    if (range.barsBefore < threshold) void loadMore();
  }

  function setSymbol(symbol: string, intervalMs: number): Promise<void> {
    if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) {
      throw new Error(`chart-ts: intervalMs must be a positive integer number of ms, got ${intervalMs}`);
    }
    if (destroyed) return Promise.resolve();
    end(session);
    const s: Session = {
      symbol, intervalMs, controller: newController(), folder: null, depth: null, inflight: null,
      tape: createTradeAggregation({ intervalMs }),
      loaded: false, exhausted: false, error: null, failures: 0, retryAtMs: -Infinity,
    };
    session = s;
    if (fetchDepthSnapshot !== undefined) {
      const fetchSnapshot = fetchDepthSnapshot;
      s.depth = createDepthBookManager({
        fetchSnapshot: () => fetchSnapshot({ symbol: s.symbol, signal: s.controller.signal }),
        onBook: (book) => publishBook(s, book),
        now,
        batch: (run) => chart.batch(run),
        onError: report,
      });
    }
    return start(s, () => initialLoad(s)).then(() => undefined);
  }

  const offRange = chart.subscribeVisibleRangeChange((e) => {
    lastRange = e;
    maybeLoad();
  });
  const offData = chart.subscribeDataLoad((e) => {
    firstTime = e.firstTime;
  });

  const datafeed: Datafeed = {
    get symbol() { return session?.symbol ?? null; },
    get intervalMs() { return session?.intervalMs ?? null; },
    get loading() { return session !== null && session.inflight !== null; },
    get exhausted() { return session?.exhausted ?? false; },
    get error() { return session?.error ?? null; },
    get state() { return snapshot(); },
    setSymbol,
    loadMore,
    pushTick(price, symbol) {
      if (symbol !== undefined && symbol !== session?.symbol) return;
      try { session?.folder?.pushTick(price); } catch (error) { report(error); }
    },
    pushDepth(delta, symbol) {
      if (symbol !== undefined && symbol !== session?.symbol) return;
      try { session?.depth?.pushDelta(delta); } catch (error) { report(error); }
    },
    subscribeDepth(symbol, onBook) {
      const existing = depthListeners.get(symbol);
      const emitter = existing ?? new Emitter<DepthBook>();
      if (existing === undefined) depthListeners.set(symbol, emitter);
      const off = emitter.subscribe(onBook);
      return () => { off(); if (emitter.size === 0) depthListeners.delete(symbol); };
    },
    pushTrade(trade, symbol) {
      const s = session;
      if (s === null || (symbol !== undefined && symbol !== s.symbol)) return;
      try {
        s.tape.push(trade);
        tradeListeners.get(s.symbol)?.emit(trade);
      } catch (error) { report(error); }
    },
    subscribeTrades(symbol, onTrade) {
      const existing = tradeListeners.get(symbol);
      const emitter = existing ?? new Emitter<Trade>();
      if (existing === undefined) tradeListeners.set(symbol, emitter);
      const off = emitter.subscribe(onTrade);
      return () => { off(); if (emitter.size === 0) tradeListeners.delete(symbol); };
    },
    footprintBar(timeMs) { return session?.tape.bar(timeMs) ?? null; },
    footprintBars(fromMs, toMs) { return session?.tape.barsInRange(fromMs, toMs) ?? []; },
    subscribeState: (listener) => states.subscribe(listener),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      end(session);
      session = null;
      offRange();
      offData();
      states.clear();
      for (const emitter of depthListeners.values()) emitter.clear();
      depthListeners.clear();
      for (const emitter of tradeListeners.values()) emitter.clear();
      tradeListeners.clear();
    },
  };

  if (options.symbol !== undefined || options.intervalMs !== undefined) {
    try {
      if (options.symbol === undefined || options.intervalMs === undefined) {
        throw new Error('chart-ts: give symbol and intervalMs together');
      }
      void datafeed.setSymbol(options.symbol, options.intervalMs);
    } catch (error) {
      datafeed.destroy();
      throw error;
    }
  }
  return datafeed;
}

/**
 * A live {@link FootprintSource} over the datafeed's current session for the
 * footprint series and the delta/CVD indicators.
 */
export function datafeedFootprintSource(datafeed: Pick<Datafeed, 'footprintBar'>): FootprintSource {
  return { bar: (timeMs) => datafeed.footprintBar(timeMs) };
}
