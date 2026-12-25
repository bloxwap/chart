import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  attachHeatmap,
  attachRangeProfile,
  attachSessionProfile,
  cciIndicator,
  computeTpoProfile,
  computeVolumeProfile,
  createChart,
  createFootprintSeries,
  decimalsOf,
  drawDrawings,
  drawIndicator,
  drawWatermark,
  emaValues,
  GLBackend,
  gridVolumeRows,
  heatmapRamp,
  ichimokuIndicator,
  indicatorStyleLabel,
  longPositionDrawing,
  MockCanvas,
  MockContext2D,
  MockDocument,
  MockGLCanvas,
  PriceScale,
  resolveConfig,
  rsiValues,
  shortPositionDrawing,
  signedDelta,
  sineLineDrawing,
  smaValues,
  stochRsiValues,
  TimeScale,
  visibleMinMax,
  volumeProfile,
  volumeProfileRows,
  type Candle,
  type ChartConfig,
  type DeepPartial,
  type DrawingView,
  type WasmKernels,
} from '../dist/index.js';
import { hitIndicators } from '../dist/core/indicator-hit.js';
import { rollingExtremes } from '../dist/indicators/rolling.js';
import { smaCandleValues } from '../dist/indicators/sma.js';
import { emaCandleValues } from '../dist/indicators/ema.js';
import { rsiCandleValues } from '../dist/indicators/rsi.js';
import { GlyphAtlas } from '../dist/render/gl/glyph-atlas.js';
import {
  applyDepthLevels,
  createDepthBookManager,
  createLiveBarFolder,
  normalizeCandles,
  normalizeDepthSide,
  type DepthLevel,
} from '../dist/datafeed/index.js';
import { DrawingController } from '../dist/ui/index.js';
import { claimTouch } from '../dist/ui/gestures.js';

function candle(time: number, price = 100): Candle {
  return { time, open: price, high: price + 2, low: price - 2, close: price + 1, volume: 10 };
}

function series(n: number, base = 100): Candle[] {
  return Array.from({ length: n }, (_, i) => candle(1_700_000_000 + i * 60, base + i));
}

describe('fuzz regressions: crash, hang, and allocation hardening', () => {
  it('prevents ULP-stall infinite loops and non-finite offset hazards in indicator-hit and indicator-draw', () => {
    const data = series(20);
    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data, width: 600, height: 300 } });
    const id = chart.addIndicator({ name: 'ichimoku', params: { displacement: 1e16 } });
    assert.equal(chart.getIndicator(id)!.params.displacement, 5000);

    // Direct extreme/non-finite offsets on IndicatorOutput (bypasses ichimoku input clamp).
    const ts = new TimeScale(6, 600);
    const ps = new PriceScale();
    ps.height = 300;
    ps.setRange(90, 130);
    const ctx = new MockContext2D();
    const extremeOut = {
      pane: 'main' as const,
      lines: [
        { key: 'a', values: [100, 101, 102, 103], color: '#fff', offset: -1e16 },
        { key: 'b', values: [100, 101, 102, 103], color: '#0f0', offset: Infinity },
        { key: 'c', values: [100, 101, 102, 103], color: '#00f', style: 'dots' as const, lineWidth: -5, offset: 0 },
        { key: 'd', values: [100, 101, 102, 103], color: '#f00', style: 'dots' as const, offset: NaN },
        { key: 'e', values: [102, 100, 103, 99], color: '#ff0', offset: 1e16 },
      ],
      fills: [
        { upperKey: 'a', lowerKey: 'a', color: 'rgba(0,255,0,0.2)' },
        { upperKey: 'b', lowerKey: 'a', color: 'rgba(0,255,0,0.2)' },
        { upperKey: 'a', lowerKey: 'b', color: 'rgba(0,255,0,0.2)' },
      ],
    };
    drawIndicator(ctx, extremeOut, { from: -1e16, to: 1e16 + 10 }, ts, ps, data.length);
    const cfg = chart.getIndicator(id)!;
    const hit = hitIndicators(
      {
        panes: [{ layout: { id: 'main', kind: 'main', y: 0, height: 300, weight: 1 }, priceScale: ps, indicators: [] }],
        timeScale: ts,
        candles: data,
        plotWidth: 600,
      },
      0,
      [{ cfg, output: extremeOut }],
      [cfg],
      100,
      100,
      1e17,
    );
    assert.ok(hit === null || hit.id === id);

    // Direct ichimoku compute with huge displacement also draws cleanly.
    const rawIchi = ichimokuIndicator.compute(data, { displacement: 1e16 }, ichimokuIndicator.defaultColors, null);
    drawIndicator(ctx, rawIchi, { from: -1e16, to: 1e16 + 30 }, ts, ps, data.length);
    chart.destroy();
  });

  it('bounds sine-line sampling for zero, non-finite, and huge viewport widths', () => {
    const pts = [{ index: 0, price: 100 }, { index: 5, price: 105 }];
    const baseView = (width: number): DrawingView => ({
      indexToX: (i) => i * 10,
      priceToY: (p) => 200 - p,
      width,
      height: 200,
    });
    assert.deepEqual(sineLineDrawing.geometry(pts, baseView(0)), []);
    assert.deepEqual(sineLineDrawing.geometry(pts, baseView(Infinity)), []);
    assert.deepEqual(sineLineDrawing.geometry(pts, baseView(NaN)), []);
    const huge = sineLineDrawing.geometry(pts, baseView(1e9));
    assert.equal(huge.length, 1);
    assert.equal(huge[0]!.type, 'path');
    assert.ok(huge[0]!.type === 'path' && huge[0]!.points.length / 2 <= 4_002);
  });

  it('caps profile row allocations and handles degenerate forecasting inputs', () => {
    const data = series(10);
    assert.equal(volumeProfileRows(data, 0, 9, 5e9)!.up.length, 4_096);
    assert.equal(computeVolumeProfile(data, 0, 9, 5e9)!.rows, 4_096);
    assert.equal(computeTpoProfile(data, 0, 9, 5e9)!.rows, 4_096);
    assert.equal(gridVolumeRows(data, 0, 9, 95, 1, 5e9).up.length, 4_096);

    const view = {
      candles: [] as Candle[],
      width: 400,
      height: 300,
      barSpacing: 6,
      upColor: '#0f0',
      downColor: '#f00',
      indexToX: (i: number) => i * 6,
      priceToY: (p: number) => 300 - p,
      xToIndex: (x: number) => x / 6,
      yToPrice: (y: number) => 300 - y,
      formatPrice: () => `1.${'0'.repeat(120)}`,
      formatTime: () => '',
    };
    assert.equal(volumeProfile(view, 0, 5, -1).up.length, 0);
    assert.equal(volumeProfile(view, 0, 5, NaN).up.length, 0);
    assert.equal(volumeProfile(view, 0, 5, 5e9).up.length, 4_096);
    assert.equal(decimalsOf(`1.${'0'.repeat(120)}`), 100);
    assert.equal(signedDelta(view, 1, 100).startsWith('+1.'), true);

    // Position normalize guards empty inputs and finite overflow on target/stop.
    assert.deepEqual(longPositionDrawing.normalize!([]), []);
    const longOverflow = longPositionDrawing.normalize!([{ index: 0, price: 1.79e308 }]);
    assert.equal(longOverflow.every((p) => Number.isFinite(p.price)), true);
    const shortOverflow = shortPositionDrawing.normalize!([{ index: 0, price: -1.79e308 }]);
    assert.equal(shortOverflow.every((p) => Number.isFinite(p.price)), true);
    const stopOverflow = longPositionDrawing.normalize!([
      { index: 0, price: -1.7e308 },
      { index: 5, price: 1.7e308 },
    ]);
    assert.equal(stopOverflow.every((p) => Number.isFinite(p.price)), true);

    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data } });
    const sp = attachSessionProfile(chart, { rows: 5e9, mode: 'tpo' });
    chart.render();
    sp.remove();
    chart.destroy();
  });

  it('prevents infinite animation loop in RangeProfile when duration is Infinity', () => {
    const data = series(15);
    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data } });
    let tick = 0;
    let nextId = 1;
    const queue = new Map<number, (ts: number) => void>();
    const scheduler = {
      now: () => tick * 100,
      request: (cb: (ts: number) => void) => {
        const id = nextId++;
        queue.set(id, cb);
        return id;
      },
      cancel: (id: number) => {
        queue.delete(id);
      },
    };
    const rp = attachRangeProfile(chart, { scheduler, duration: Infinity });
    chart.render();
    while (queue.size > 0 && tick < 20) {
      tick++;
      const cbs = [...queue.values()];
      queue.clear();
      for (const cb of cbs) cb(tick * 100);
    }
    assert.ok(tick < 20, `expected range profile animation to finish, ran ${tick} frames`);
    rp.remove();
    chart.destroy();
  });

  it('hardens heatmap against malformed stops, NaN range.from, and huge heights', () => {
    const ramp = heatmapRamp('#000', '#fff', 0.5, {
      stops: [null as unknown as string, { color: undefined as unknown as string }, '#00ff00'],
    });
    assert.equal(ramp.length, 64);

    const data = series(10);
    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data } });
    const hm = attachHeatmap(chart);
    chart.setDepth({ bids: [[99, 5]], asks: [[101, 5]], time: data[0]!.time * 1000 });
    const ctx = new MockContext2D();
    const ps = new PriceScale();
    ps.height = 300;
    const target = {
      candles: data,
      range: { from: NaN, to: 5 },
      timeScale: new TimeScale(6, 400),
      priceScale: ps,
      width: 400,
      height: 300,
      pixelRatio: 1,
    };
    hm.primitive.draw(ctx, target);
    hm.primitive.draw(ctx, { ...target, range: { from: 0, to: 5 }, height: 0 });
    hm.primitive.draw(ctx, { ...target, range: { from: 0, to: 5 }, height: 5e9 });
    hm.remove();
    chart.destroy();
  });

  it('guards zero-sized canvases/images and negative drawing radii against browser DOMExceptions', () => {
    const ctx = new MockContext2D();
    const origDrawImage = ctx.drawImage.bind(ctx);
    ctx.drawImage = (img, ...rest) => {
      if (img.width === 0 || img.height === 0) throw new Error('InvalidStateError');
      return origDrawImage(img, ...rest);
    };
    const origArcTo = ctx.arcTo.bind(ctx);
    ctx.arcTo = (x1, y1, x2, y2, r) => {
      if (r < 0) throw new Error('IndexSizeError');
      return origArcTo(x1, y1, x2, y2, r);
    };

    // Watermark with 0-sized image + text must not drawImage or NaN-poison text y.
    drawWatermark(
      ctx,
      { visible: true, text: 'TEST', color: '#fff', opacity: 0.5, fontSize: 14, fontFamily: '', image: { width: 0, height: 0 } },
      400,
      300,
      'sans-serif',
    );
    // Drawing image with 0-size and text box with negative radius.
    drawDrawings(
      ctx,
      [{
        color: '#fff',
        lineWidth: 1,
        primitives: [
          { type: 'image', image: { width: 0, height: 0 }, x: 0, y: 0, w: 10, h: 10 },
          { type: 'text', text: 'hi', x: 10, y: 10, bg: '#000', radius: -5 },
        ],
      }],
      { sansFamily: 'sans-serif', monoFamily: 'monospace', fontSize: 12, background: '#000', pixelRatio: 1 },
    );

    // Zero-sized GLBackend composite must not call drawImage.
    const glCanvas = new MockGLCanvas(0, 0);
    const gl = GLBackend.create(glCanvas)!;
    const frame = gl.beginFrame(1, 0, 0);
    frame.quad(0, 0, 10, 10, 1, 1, 1, 1);
    frame.composite(ctx);
    gl.dispose();

    // GlyphAtlas clamps non-finite/extreme ratios.
    const atlas = GlyphAtlas.create(new MockCanvas(1, 1))!;
    assert.equal(atlas.prepare(NaN), true);
    assert.equal(atlas.prepare(1), false);
    assert.equal(atlas.prepare(10_000), true);
    assert.equal(atlas.prepare(8), false);
    atlas.dispose();

    // Zero-sized browser-style chart with crosshairCache enabled must not call drawImage on 0x0 cache.
    const fakeDoc = { createElement: () => new MockCanvas(0, 0) };
    const hostCanvas = new MockCanvas(0, 400);
    (hostCanvas as unknown as { ownerDocument: unknown }).ownerDocument = fakeDoc;
    const hostCtx = hostCanvas.getContext('2d')!;
    hostCtx.drawImage = (img) => {
      const box = img as { width: number; height: number };
      if (box.width === 0 || box.height === 0) throw new Error('InvalidStateError');
    };
    const chart = createChart({
      container: hostCanvas,
      crosshairCache: true,
      config: { wasm: false, data: series(5), width: 0, height: 400 },
    });
    chart.setCrosshair(10, 10);
    chart.refreshOverlay();
    // Crosshair with NaN x must not crash time axis label lookup.
    chart.resize(400, 300);
    chart.setCrosshair(NaN, 100);
    chart.render();
    chart.destroy();
  });

  it('rejects malformed config arrays, non-function formatters, and backing-store overflow cleanly', () => {
    for (const bad of [
      { data: null },
      { indicators: null },
      { drawings: null },
      { heatmap: { stops: null } },
      { formatters: { price: null } },
      { formatters: { time: null } },
    ] as unknown as DeepPartial<ChartConfig>[]) {
      assert.throws(() => resolveConfig(bad), /chart-ts: invalid /);
    }

    assert.throws(
      () => createChart({ document: new MockDocument(), pixelRatio: 2, config: { wasm: false, width: 1e308, height: 100 } }),
      /chart-ts: invalid width/,
    );

    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data: series(5) } });
    assert.throws(() => chart.updateConfig({ indicators: null as unknown as [] }), /chart-ts: invalid indicators/);
    assert.throws(() => chart.updateConfig({ indicators: [null as unknown as never] }), /chart-ts: invalid indicators/);
    assert.throws(() => chart.updateConfig({ drawings: null as unknown as [] }), /chart-ts: invalid drawings/);
    assert.throws(() => chart.updateConfig({ drawings: [null as unknown as never] }), /chart-ts: invalid drawings/);
    assert.throws(
      () => chart.updateConfig({ drawings: [{ id: 'd1', name: 'hline', points: null }] as unknown as never }),
      /chart-ts: invalid drawings/,
    );
    assert.throws(() => chart.resize(1e308, 100, 2), /chart-ts: invalid chart width/);
    chart.destroy();
  });

  it('handles stale selectedId and non-finite pointer coordinates in DrawingController and claimTouch', () => {
    const data = series(20);
    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data, width: 600, height: 300 } });
    const controller = new DrawingController(chart);
    const id = chart.addDrawing({ name: 'hline', points: [{ index: 5, price: 110 }] });
    chart.selectDrawing(id);
    chart.updateConfig({ drawings: [] });
    assert.equal(chart.selectedDrawing, null);

    // Even if a drawing is removed by a listener mid-pointerDown or selection is stale.
    const id2 = chart.addDrawing({ name: 'hline', points: [{ index: 5, price: 110 }] });
    const pt = { x: chart.scale.indexToX(5), y: chart.scale.priceToY(110) };
    const off = controller.on('select', (sel) => {
      if (sel === id2) chart.removeDrawing(id2);
    });
    controller.pointerDown(pt.x, pt.y);
    off();

    // Non-finite points on collapsed (zero-height) chart must be ignored by controller without throwing.
    const id3 = chart.addDrawing({ name: 'trendline', points: [{ index: 2, price: 105 }, { index: 8, price: 112 }] });
    const handlePt = { x: chart.scale.indexToX(2), y: chart.scale.priceToY(105) };
    chart.selectDrawing(id3);
    assert.equal(claimTouch(controller, handlePt.x, handlePt.y), 'selected');
    controller.pointerDown(handlePt.x, handlePt.y);
    chart.resize(600, 0);
    controller.pointerMove(100, 100); // handle move with non-finite price
    controller.pointerUp(100, 100);

    controller.arm('trendline');
    controller.pointerMove(100, 100); // draft update with non-finite price
    controller.pointerDown(100, 100);
    controller.pointerUp(100, 100); // place endPt non-finite
    controller.arm('brush');
    controller.pointerDown(100, 100); // freehand down non-finite
    chart.resize(600, 300);
    controller.pointerDown(100, 100); // freehand down finite
    controller.pointerMove(NaN, NaN); // freehand move non-finite
    controller.pointerUp(100, 100);

    // Press-drag-release where startPt is non-finite and endPt is finite.
    controller.arm('trendline');
    controller.pointerDown(NaN, NaN);
    controller.pointerMove(120, 120);
    // Force moved = true with finite move after non-finite start.
    const drag = (controller as unknown as { drag: { moved: boolean } | null }).drag;
    if (drag) drag.moved = true;
    controller.pointerUp(120, 120);

    // Stale selectedDrawing via mocked chart getter for defensive branch in pointerDown/claimTouch.
    const origGet = chart.getDrawing.bind(chart);
    chart.selectDrawing(id3);
    controller.disarm();
    chart.getDrawing = () => undefined;
    assert.equal(claimTouch(controller, 0, 0), null);
    controller.pointerDown(0, 0);
    chart.getDrawing = origGet;

    controller.dispose();
    chart.destroy();
  });

  it('hardens indicator helpers, visibleMinMax, rollingExtremes, and footprint edge cases', () => {
    assert.equal(indicatorStyleLabel([]), '');

    const nums = [1, 2, 3, 4, 5];
    const data = series(5);
    for (const bad of [NaN, 1.5, Infinity, 0, -1]) {
      for (const arr of [
        smaValues(nums, bad),
        smaCandleValues(data, bad),
        emaValues(nums, bad),
        emaCandleValues(data, bad),
        rsiValues(nums, bad),
        rsiCandleValues(data, bad),
      ]) {
        assert.deepEqual(Object.keys(arr), ['0', '1', '2', '3', '4']);
        assert.equal(arr.every((v) => v === null), true);
      }
      const sr = stochRsiValues(nums, bad, 3, 2, 2);
      assert.deepEqual(Object.keys(sr.k), ['0', '1', '2', '3', '4']);
    }

    // cciIndicator.update with from > candles.length must not allocate negative Float64Array.
    const cciData = series(25);
    const prev = cciIndicator.compute(cciData, { period: 20 }, cciIndicator.defaultColors, null);
    assert.doesNotThrow(() => cciIndicator.update!(prev, cciData, 100, { period: 20 }, cciIndicator.defaultColors, null));

    // visibleMinMax handles fractional/NaN bounds and falls back when WASM memory.grow throws.
    assert.deepEqual(visibleMinMax(data, NaN, 3, null), { min: 0, max: 1 });
    assert.deepEqual(visibleMinMax(data, 0, NaN, null), { min: 0, max: 1 });
    const frac = visibleMinMax(data, 0.5, 2.5, null);
    assert.equal(frac.min, 98);
    assert.equal(frac.max, 104);

    const throwingKernels: WasmKernels = {
      usingSimd: true,
      minmax: () => { throw new RangeError('oom'); },
      sma: () => { throw new RangeError('oom'); },
      ema: () => { throw new RangeError('oom'); },
      rollingMax: () => { throw new RangeError('oom'); },
      rollingMin: () => { throw new RangeError('oom'); },
    };
    const fallbackMm = visibleMinMax(data, 0, 5, throwingKernels);
    assert.equal(fallbackMm.min, 98);
    const fallbackRoll = rollingExtremes(nums, nums, 3, throwingKernels);
    assert.equal(fallbackRoll.max[2], 3);
    assert.equal(fallbackRoll.min[2], 1);

    // Footprint skips bars whose levels all have non-finite prices and works when price axis is inverted.
    const chart = createChart({
      document: new MockDocument(),
      config: { wasm: false, data: series(5), priceAxis: { inverted: true } },
    });
    const fp = createFootprintSeries(
      {
        bar: (ms) => (ms === data[0]!.time * 1000
          ? { time: ms, buySize: 1, sellSize: 1, levels: [{ price: NaN, buySize: 1, sellSize: 1 }] }
          : { time: ms, buySize: 3, sellSize: 4, levels: [{ price: 100, buySize: 2, sellSize: 1 }, { price: 101, buySize: 1, sellSize: 3 }] }),
      },
      { lodThresholds: { barCellHeight: 1e9, textCellHeight: 1e9 } },
    );
    chart.registerSeries('footprint', fp);
    chart.updateConfig({ series: { type: 'footprint' } });
    chart.render();
    chart.destroy();
  });

  it('hardens datafeed normalization, depth book levels/options, and live bar folder against malformed inputs', async () => {
    const valid = candle(1_700_000_000);
    assert.equal(normalizeCandles([null as unknown as Candle, undefined as unknown as Candle, valid]).length, 1);

    const side: DepthLevel[] = [];
    applyDepthLevels(side, [null as unknown as DepthLevel, [100, 2]], false);
    assert.deepEqual(side, [[100, 2]]);
    assert.deepEqual(normalizeDepthSide([null as unknown as DepthLevel, [100, 2]], false), [[100, 2]]);

    // Non-finite manager options fall back to defaults and backoff never produces NaN.
    let nowMs = 1_000;
    let calls = 0;
    const mgr = createDepthBookManager({
      fetchSnapshot: async () => {
        calls++;
        throw new Error('fail');
      },
      onBook: () => {},
      now: () => nowMs,
      maxBufferedDeltas: NaN,
      retryBackoffMs: NaN,
      maxRetryBackoffMs: -5,
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(calls, 1);
    nowMs += 2_000;
    mgr.pushDelta({ firstUpdateId: 1, finalUpdateId: 1, bids: [], asks: [] });
    await new Promise((r) => setImmediate(r));
    assert.equal(calls, 2);
    mgr.dispose();

    // LiveBarFolder tolerates undefined seedBar and non-finite clock readings.
    let tickClock = NaN;
    const bars: Candle[] = [];
    const folder = createLiveBarFolder({
      intervalMs: 1_000,
      seedBar: undefined as unknown as Candle | null,
      now: () => tickClock,
      onBar: (b) => bars.push(b),
    });
    folder.pushTick(100);
    assert.equal(bars.length, 0);
    tickClock = 1_700_000_000_000;
    folder.pushTick(100);
    assert.equal(bars.length, 1);
    folder.dispose();
  });
});
