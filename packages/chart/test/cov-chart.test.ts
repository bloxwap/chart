import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createChart, createCoreChart, createSeriesRegistry, DataStore } from '../dist/index.js';
import { MockDocument, MockGLDocument, type ChartCanvas } from '../dist/dom.js';
import type { Candle } from '../dist/core/data.js';
import { DRAWING_RUNTIME } from '../dist/drawings/runtime.js';
import { INDICATOR_RUNTIME } from '../dist/indicators/runtime.js';

function candles(n: number): Candle[] {
  return Array.from({ length: n }, (_, i) => {
    const base = 100 + Math.sin(i / 5) * 10;
    return { time: 1700000000 + i * 3600, open: base, high: base + 2, low: base - 2, close: base + 1, volume: 1000 + i };
  });
}

describe('Chart coverage: render branch gaps', () => {
  it('formats drawing prices with an explicit priceAxis precision', () => {
    // Renders a fib drawing while priceAxis.precision is a number, so the
    // view's formatPrice falls to the price.toFixed(...) formatter.
    const doc = new MockDocument();
    const chart = createChart({ document: doc, config: { wasm: false, data: candles(50), priceAxis: { precision: 2 } } });
    chart.addDrawing({ name: 'fib', points: [{ index: 5, price: 95 }, { index: 40, price: 110 }] });
    chart.render();
    const ctx = doc.created[0]?.context;
    assert.ok(ctx !== undefined && ctx.callsNamed('fillText').some((c) => /0\.618 \(\d+\.\d{2}\)/.test(String(c[1]))));
    chart.destroy();
  });
  it('measures the price axis against an empty store when precision is set', () => {
    // store.last() is undefined, so the magnitude scan takes the `?? 0` fallback.
    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data: [], priceAxis: { precision: 2 } } });
    assert.equal(chart.dataLength, 0);
    chart.render();
    chart.destroy();
  });
  it('locks the price-to-bar ratio from the current ratio when none is configured', () => {
    // lockPriceToBarRatio with no configured ratio and no previously locked
    // ratio falls through to `this.lockedRatio ?? currentRatio`.
    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data: candles(30), priceAxis: { lockPriceToBarRatio: true } } });
    assert.equal(chart.getConfig().priceAxis.lockPriceToBarRatio, true);
    chart.render();
    chart.destroy();
  });
  it('returns a price-to-bar ratio of 1 while no main price scale exists', () => {
    // A canvas without a 2D context never renders, so mainPriceScale stays null.
    const noCtx = { width: 640, height: 480, getContext: () => null } as unknown as ChartCanvas;
    const chart = createChart({ container: noCtx, config: { wasm: false, data: candles(5) } });
    assert.equal(chart.scale.priceToBarRatio(), 1);
    assert.ok(Number.isNaN(chart.scale.yToPrice(10)));
    assert.ok(Number.isNaN(chart.scale.priceToY(100)));
    chart.destroy();
  });
  it('createCoreChart starts with empty registries, supports lazy runtimes/toBlob, and createChart forwards custom series registries', async () => {
    const core = createCoreChart({ document: new MockDocument(), config: { wasm: false, data: candles(10) } });
    assert.deepEqual(core.indicators.names(), []);
    assert.deepEqual(core.drawings.names(), []);
    assert.equal(core.drawingAt(10, 10), null);
    assert.equal(core.indicatorAt(10, 10), null);
    assert.throws(() => core.takeScreenshot(), /snapshotRuntime/);
    assert.throws(() => core.toDataURL(), /snapshotRuntime/);
    const blob = await core.toBlob();
    assert.ok(blob !== null);
    assert.ok(core.toDataURL().startsWith('data:'));
    // Switching to another series type lazily loads built-in series and heikin-ashi cache.
    core.updateConfig({ series: { type: 'heikin-ashi' } });
    await new Promise((r) => setTimeout(r, 20));
    core.render();
    assert.ok(core.seriesRenderers.has('heikin-ashi'));
    core.destroy();

    const series = createSeriesRegistry();
    const custom = createChart({
      document: new MockDocument(),
      registries: { series },
      config: { wasm: false, data: candles(10) },
    });
    assert.ok(custom.indicators.names().length > 0);
    custom.destroy();
  });
  it('createCoreChart lazily loads inlineBook, heatmap, WebGL2, drawing/indicator runtimes, and supports explicit attach*', async () => {
    const data = candles(20);
    const wait = () => new Promise((r) => setTimeout(r, 25));

    // Lazy inlineBook & heatmap: enabled -> loaded; re-triggered while loading; disabled/destroyed before load.
    const bookCore = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    bookCore.updateConfig({ inlineBook: { enabled: true }, heatmap: { enabled: true } });
    bookCore.updateConfig({ inlineBook: { enabled: true }, heatmap: { enabled: true } }); // while loading
    const cancelCore = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    cancelCore.updateConfig({ inlineBook: { enabled: true }, heatmap: { enabled: true } });
    cancelCore.updateConfig({ inlineBook: { enabled: false }, heatmap: { enabled: false } });
    const deadCore = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    deadCore.updateConfig({ inlineBook: { enabled: true }, heatmap: { enabled: true } });
    deadCore.destroy();
    await wait();
    bookCore.updateConfig({ inlineBook: { enabled: false }, heatmap: { enabled: false } });
    bookCore.destroy();
    cancelCore.destroy();

    // Lazy WebGL2 on createCoreChart: active + destroyed while loading.
    const glCore = createCoreChart({ document: new MockGLDocument(), renderer: 'webgl2', config: { wasm: false, data } });
    glCore.render(); // while glBackendLoading is true
    const glDead = createCoreChart({ document: new MockGLDocument(), renderer: 'webgl2', config: { wasm: false, data } });
    glDead.destroy();
    await wait();
    assert.equal(glCore.renderBackend, 'webgl2');
    glCore.destroy();

    // Lazy drawing runtime: addDrawing, draft-only, cleared before resolve, and destroyed before resolve.
    const dummyDrawing = {
      name: 'dummy',
      minPoints: 1,
      maxPoints: 1,
      geometry: () => [],
    };
    const drwCore = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    drwCore.drawings.register(dummyDrawing);
    drwCore.addDrawing({ name: 'dummy', points: [{ index: 1, price: 100 }] });
    drwCore.render(); // while drawingRuntimeLoading is true
    const drwDraft = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    drwDraft.drawings.register(dummyDrawing);
    drwDraft.setDraft({ name: 'dummy', points: [{ index: 1, price: 100 }] });
    const drwCleared = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    drwCleared.drawings.register(dummyDrawing);
    const did = drwCleared.addDrawing({ name: 'dummy', points: [{ index: 1, price: 100 }] });
    drwCleared.removeDrawing(did);
    const drwDead = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    drwDead.drawings.register(dummyDrawing);
    drwDead.addDrawing({ name: 'dummy', points: [{ index: 1, price: 100 }] });
    drwDead.destroy();
    await wait();
    drwCore.destroy();
    drwDraft.destroy();
    drwCleared.destroy();

    // Lazy indicator runtime + pre-runtime addIndicator/getIndicator/updateIndicator + cleared/destroyed.
    const dummyIndicator = {
      name: 'dummy-ind',
      defaultParams: { p: 1 },
      defaultColors: ['#fff'],
      defaultPane: 'main' as const,
      compute: (c: readonly Candle[]) => ({
        pane: 'main' as const,
        lines: [{ key: 'v', values: c.map((x) => x.close), color: '#fff' }],
      }),
    };
    const indCore = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    indCore.indicators.register(dummyIndicator);
    const iid = indCore.addIndicator({ name: 'dummy-ind' });
    assert.deepEqual(indCore.getIndicator(iid)?.lineWidths, []);
    indCore.updateIndicator(iid, {
      params: { p: 2 },
      colors: ['#0f0'],
      visible: false,
      pane: 'sub',
      lineWidths: [2],
      hiddenLines: ['v'],
    });
    indCore.updateIndicator(iid, {});
    indCore.updateConfig({
      indicators: [{ id: 'bare', name: 'dummy-ind', params: {}, pane: 'main', colors: ['#fff'], visible: true }],
    });
    const bare = indCore.getIndicator('bare');
    assert.deepEqual(bare?.lineWidths, []);
    assert.deepEqual(bare?.hiddenLines, []);
    indCore.render(); // while indicatorRuntimeLoading is true
    const indCleared = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    indCleared.indicators.register(dummyIndicator);
    const cid = indCleared.addIndicator({ name: 'dummy-ind' });
    indCleared.removeIndicator(cid);
    const indDead = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    indDead.indicators.register(dummyIndicator);
    indDead.addIndicator({ name: 'dummy-ind' });
    indDead.destroy();
    await wait();
    assert.ok(indCore.getIndicator('bare') !== undefined);
    indCore.destroy();
    indCleared.destroy();

    // Lazy heikin-ashi/series switched away or destroyed before resolve, plus explicit attach*.
    const haSwap = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    haSwap.updateConfig({ series: { type: 'heikin-ashi' } });
    haSwap.render(); // while loading
    haSwap.updateConfig({ series: { type: 'candlestick' } });
    const haDead = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    haDead.updateConfig({ series: { type: 'heikin-ashi' } });
    haDead.destroy();
    const attached = createCoreChart({ document: new MockDocument(), config: { wasm: false, data } });
    attached.attachDrawingRuntime(DRAWING_RUNTIME);
    attached.attachIndicatorRuntime(INDICATOR_RUNTIME);
    await wait();
    haSwap.destroy();
    attached.destroy();
  });
  it('DataStore.setData uses copy-on-write so append never mutates caller arrays', () => {
    const input = candles(5);
    const store = new DataStore();
    store.setData(input);
    const next = { time: input[4]!.time + 3600, open: 100, high: 105, low: 95, close: 102, volume: 500 };
    store.append(next);
    assert.equal(input.length, 5);
    assert.equal(store.length, 6);
  });
});
