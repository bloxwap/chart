import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Window, type HTMLButtonElement } from 'happy-dom';
import {
  BUILTIN_DRAWINGS,
  computeTimeSlots,
  createChart,
  decodeBase64,
  drawDrawings,
  inferIntervalMs,
  initWasm,
  mergeDeep,
  MockCanvas,
  MockContext2D,
  MockDocument,
  priceTicks,
  resolveConfig,
  TimeScale,
  timeTickIndices,
  type Candle,
  type ChartConfig,
  type DeepPartial,
  type DrawingView,
} from '../dist/index.js';
import { KERNELS_BASE64 } from '../dist/wasm/kernels.base64.js';
import {
  createChartContextMenu,
  createChartSettings,
  createDrawingToolbar,
  menuItem,
  type UIDocument,
  type UIElement,
} from '../dist/ui/index.js';

const windows: Window[] = [];
after(() => {
  for (const w of windows) void w.happyDOM.close();
});

function domHost() {
  const win = new Window({ url: 'http://localhost/', width: 1200, height: 800 });
  windows.push(win);
  return { win, doc: win.document as unknown as UIDocument };
}

function candle(time: number, price = 100): Candle {
  return { time, open: price, high: price + 2, low: price - 2, close: price + 1, volume: 10 };
}

describe('security: UI DOM XSS hardening', () => {
  it('renders menuItem options.meta strictly as plain text', () => {
    const { doc } = domHost();
    const payload = '<img src=x onerror=alert(1)>';
    const item = menuItem(doc, { label: '<b>Label</b>', meta: payload, onClick: () => {} });
    assert.equal(item.querySelector('img'), null);
    assert.equal(item.querySelector('b'), null);
    assert.equal((item.querySelector('.cts-item-label') as UIElement).textContent, '<b>Label</b>');
    assert.equal((item.querySelector('.cts-item-meta') as UIElement).textContent, payload);
  });

  it('escapes extraItems meta in createChartContextMenu', () => {
    const { doc } = domHost();
    const canvas = new MockCanvas(800, 500);
    const chart = createChart({ container: canvas, config: { wasm: false, data: [candle(1_700_000_000)] } });
    const canvasEl = doc.createElement('canvas');
    doc.body.append(canvasEl);
    const payload = '<svg onload=alert(1)>';
    const menu = createChartContextMenu({
      chart,
      document: doc,
      canvas: canvasEl,
      extraItems: () => [{ label: 'Custom', meta: payload, onClick: () => {} }],
    });
    menu.open(100, 100);
    assert.equal(menu.element.querySelector('svg[onload]'), null);
    const meta = menu.element.querySelector('.cts-item-meta') as UIElement | null;
    assert.ok(meta !== null);
    assert.equal(meta.textContent, payload);
    menu.destroy();
    chart.destroy();
  });

  it('renders custom drawing tool names in toolbar hint without HTML injection', () => {
    const { win, doc } = domHost();
    const chartCanvas = new MockCanvas(800, 500);
    const chart = createChart({ container: chartCanvas, config: { wasm: false, data: [candle(1_700_000_000)] } });
    const payload = '<img src=x onerror=alert(1)>';
    chart.drawings.register({ name: payload, minPoints: 1, geometry: () => [] });
    const rail = win.document.createElement('div');
    const overlay = win.document.createElement('div');
    const canvasEl = win.document.createElement('canvas');
    win.document.body.append(rail, overlay, canvasEl);
    const tb = createDrawingToolbar({
      chart,
      document: doc,
      canvas: canvasEl as unknown as UIElement,
      rail: rail as unknown as UIElement,
      overlay: overlay as unknown as UIElement,
    });
    tb.controller.arm(payload);
    const hint = overlay.querySelector('.cts-hint')!;
    assert.equal(hint.querySelector('img'), null);
    assert.equal(hint.querySelector('b')?.textContent, payload);
    assert.ok(hint.textContent?.startsWith(`${payload} — `));
    tb.controller.disarm();
    assert.equal(hint.querySelector('b'), null);
    tb.destroy();
    chart.destroy();
  });
});

describe('security: continuous time axis & slot overflow DoS', () => {
  it('bounds timeTickIndices on non-finite, zero, huge, and stalled inputs', () => {
    assert.deepEqual(timeTickIndices({ from: 0, to: Infinity }, 6), []);
    assert.deepEqual(timeTickIndices({ from: 0, to: 100 }, NaN), []);
    assert.deepEqual(timeTickIndices({ from: 0, to: 100 }, Infinity), []);
    assert.deepEqual(timeTickIndices({ from: 0, to: 100 }, -1), []);
    // Bar-indexed ULP stall guard: 1e18 + 25 === 1e18.
    const stalledBar = timeTickIndices({ from: 1e18, to: 1e18 + 256 }, 10);
    assert.equal(stalledBar.length, 1);
    // Bar-indexed maxTicks guard.
    const cappedBar = timeTickIndices({ from: 0, to: 5.5 }, 2.8);
    assert.equal(cappedBar.length, 5);

    // Continuous mode: non-finite slots, scrollOffset, or barSpacing bail out cleanly.
    const infScale = new TimeScale(10, 400);
    infScale.setSlots([0, Infinity]);
    assert.deepEqual(timeTickIndices({ from: 0, to: 2 }, 6, infScale, 2), []);

    const zeroSpacing = new TimeScale(0, 400);
    zeroSpacing.setSlots([0, 10]);
    assert.deepEqual(timeTickIndices({ from: 0, to: 2 }, 6, zeroSpacing, 2), []);

    const infScroll = new TimeScale(10, 400);
    infScroll.setSlots([0, 10]);
    infScroll.scrollOffset = Infinity;
    assert.deepEqual(timeTickIndices({ from: 0, to: 2 }, 6, infScroll, 2), []);

    // Continuous mode: float64 ULP precision stall terminates immediately.
    const uLPScale = new TimeScale(10, 400);
    uLPScale.setSlots([0, 1e20]);
    const stalled = timeTickIndices({ from: 0, to: 2 }, 6, uLPScale, 2);
    assert.ok(stalled.length <= 2);

    // Continuous mode: maxTicks cap stops loop cleanly.
    const capScale = new TimeScale(10, 46);
    capScale.setSlots([0, 1, 2, 3, 4]);
    const capped = timeTickIndices({ from: 0, to: 5 }, 2.31, capScale, 5);
    assert.equal(capped.length, 4);
  });

  it('falls back safely when candle timestamps overflow safe slots in continuous mode', () => {
    const extreme1 = [candle(0), candle(1e20)];
    const extreme2 = [candle(0), candle(1.8e305)];
    assert.deepEqual([...computeTimeSlots(extreme1, 60_000)], [0, 1]);
    assert.deepEqual([...computeTimeSlots(extreme2, 60_000)], [0, 1]);
    assert.equal(inferIntervalMs(extreme2), null);

    for (const data of [extreme1, extreme2]) {
      for (const intervalMs of [60_000, null]) {
        const chart = createChart({
          document: new MockDocument(),
          config: { wasm: false, data, timeScale: { continuous: true, intervalMs } },
        });
        chart.render();
        chart.destroy();
      }
    }

    // Also test incremental extend() hitting slot overflow on append.
    const chart = createChart({
      document: new MockDocument(),
      config: { wasm: false, data: [candle(1000), candle(1060)], timeScale: { continuous: true, intervalMs: 60_000 } },
    });
    chart.appendData(candle(1e20));
    chart.render();
    chart.destroy();
  });
});

describe('security: priceTicks and tickCount bounds', () => {
  it('returns empty on NaN/Infinity count and caps large counts', () => {
    assert.deepEqual(priceTicks(0, 100, NaN), []);
    assert.deepEqual(priceTicks(0, 100, Infinity), []);
    assert.deepEqual(priceTicks(0, 100, -Infinity), []);
    const large = priceTicks(0, 100, 1e8);
    assert.ok(large.length > 0 && large.length <= 512);
    // Hits the hard maxTicks cap inside the loop (raw = 1254 / 256 = 4.898 -> step = 2 -> 628 > 512).
    const capped = priceTicks(0, 1254, 1e8);
    assert.equal(capped.length, 512);
  });

  it('validates priceAxis.tickCount and timeAxis.tickCount in resolveConfig and updateConfig', () => {
    assert.throws(() => resolveConfig({ priceAxis: { tickCount: NaN } }), /invalid priceAxis\.tickCount/);
    assert.throws(() => resolveConfig({ priceAxis: { tickCount: Infinity } }), /invalid priceAxis\.tickCount/);
    assert.throws(() => resolveConfig({ priceAxis: { tickCount: -1 } }), /invalid priceAxis\.tickCount/);
    assert.throws(() => resolveConfig({ timeAxis: { tickCount: NaN } }), /invalid timeAxis\.tickCount/);
    assert.throws(() => resolveConfig({ timeAxis: { tickCount: Infinity } }), /invalid timeAxis\.tickCount/);
    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data: [candle(1000)] } });
    assert.throws(() => chart.updateConfig({ priceAxis: { tickCount: Infinity } }), /invalid priceAxis\.tickCount/);
    assert.throws(() => chart.updateConfig({ timeAxis: { tickCount: -2 } }), /invalid timeAxis\.tickCount/);
    chart.updateConfig({ priceAxis: { tickCount: 8 }, timeAxis: { tickCount: 0 } });
    assert.equal(chart.getConfig().priceAxis.tickCount, 8);
    assert.equal(chart.getConfig().timeAxis.tickCount, 0);
    chart.destroy();
  });
});

describe('security: WASM linear memory bounds & period validation', () => {
  it('returns all-NaN for Infinity, 2**32, and 2**32 + 2 periods in sma and ema', async () => {
    const kernels = await initWasm();
    assert.ok(kernels !== null);
    const src = new Float32Array(16_384).fill(42);
    for (const period of [Infinity, 2 ** 32, 2 ** 32 + 2, -1, 0, NaN]) {
      const smaOut = kernels.sma(src, period);
      const emaOut = kernels.ema(src, period);
      assert.equal(smaOut.length, src.length);
      assert.equal(emaOut.length, src.length);
      assert.ok(Number.isNaN(smaOut[0]) && Number.isNaN(smaOut[src.length - 1]));
      assert.ok(Number.isNaN(emaOut[0]) && Number.isNaN(emaOut[src.length - 1]));
    }
  });

  it('rejects inputs whose linear-memory byte length exceeds safe i32 bounds', async () => {
    const kernels = await initWasm();
    assert.ok(kernels !== null);
    const oversized = new Float32Array(1);
    Object.defineProperty(oversized, 'byteLength', { value: 0x4000_0000 });
    assert.throws(() => kernels.sma(oversized, 1), /linear memory limit/);
    assert.throws(() => kernels.ema(oversized, 1), /linear memory limit/);
  });

  it('guards raw WASM kernels against period == 0 as defense in depth', async () => {
    const wa = (globalThis as unknown as {
      WebAssembly: {
        compile(bytes: Uint8Array): Promise<unknown>;
        instantiate(mod: unknown, imports: object): Promise<{ exports: Record<string, unknown> }>;
      };
    }).WebAssembly;
    const module = await wa.compile(decodeBase64(KERNELS_BASE64));
    const instance = await wa.instantiate(module, {});
    const raw = instance.exports as unknown as {
      memory: { buffer: ArrayBuffer };
      sma_f32(src: number, dst: number, len: number, period: number): void;
      ema_f32(src: number, dst: number, len: number, period: number): void;
      rolling_max_f32(src: number, dst: number, tmp: number, len: number, period: number): void;
      rolling_min_f32(src: number, dst: number, tmp: number, len: number, period: number): void;
    };
    const f32 = new Float32Array(raw.memory.buffer);
    f32.fill(7, 0, 32);
    raw.sma_f32(0, 64, 16, 0);
    raw.ema_f32(0, 64, 16, 0);
    raw.rolling_max_f32(0, 64, 128, 16, 0);
    raw.rolling_min_f32(0, 64, 128, 16, 0);
    assert.equal(f32[16], 7);
    assert.equal(f32[31], 7);
  });
});

describe('security: drawing resource-exhaustion bounds', () => {
  const view: DrawingView = {
    indexToX: (i) => i * 10,
    priceToY: (p) => 100 - p,
    width: 500,
    height: 300,
  };

  it('clips ghost-feed to the viewport and caps emitted candles on huge spans', () => {
    const def = BUILTIN_DRAWINGS.find((d) => d.name === 'ghost-feed')!;
    const huge = def.geometry([{ index: 0, price: 50 }, { index: 1e9, price: 100 }], view);
    assert.ok(huge.length > 0 && huge.length <= 120);

    // Off-screen segment emits nothing.
    const offscreen = def.geometry([{ index: 1e6, price: 50 }, { index: 1e6 + 100, price: 60 }], view);
    assert.deepEqual(offscreen, []);

    // Wide viewport spanning > 1,000 visible bars caps total emitted candles at 1,000 (2,000 primitives).
    const wideView: DrawingView = { indexToX: (i) => i * 0.2, priceToY: (p) => 100 - p, width: 500, height: 300 };
    const capped = def.geometry(
      [{ index: 0, price: 10 }, { index: 1500, price: 20 }, { index: 1600, price: 30 }],
      wideView,
    );
    assert.equal(capped.length, 2_000);
  });

  it('bounds tableDrawing rows, columns, and total cells without stack overflow', () => {
    const def = BUILTIN_DRAWINGS.find((d) => d.name === 'table')!;
    const manyNewlines = def.geometry([{ index: 1, price: 90 }], view, { text: '\n'.repeat(150_000), image: null });
    assert.ok(manyNewlines.filter((p) => p.type === 'text').length <= 100);

    const quadratic = def.geometry([{ index: 1, price: 90 }], view, {
      text: `${'a|'.repeat(10_000)}\n`.repeat(100),
      image: null,
    });
    const textPrims = quadratic.filter((p) => p.type === 'text');
    assert.equal(textPrims.length, 1_000);
  });

  it('renders multi-line text with 150,000 lines without call-stack overflow', () => {
    const ctx = new MockContext2D();
    drawDrawings(
      ctx,
      [{ color: '#fff', lineWidth: 1, primitives: [{ type: 'text', text: '\n'.repeat(150_000), x: 10, y: 10 }] }],
      { sansFamily: 'Sans', monoFamily: 'Mono', fontSize: 12, background: '#000', pixelRatio: 1 },
    );
    assert.ok(ctx.countCalls('fillText') > 100_000);
  });
});

describe('security: prototype-injection guards in config & settings', () => {
  it('ignores __proto__, constructor, and prototype keys in mergeDeep and resolveConfig', () => {
    const malicious = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"polluted":true},"prototype":{"polluted":true},"priceAxis":{"__proto__":{"polluted":true},"width":80},"nested":{"__proto__":{"polluted":true},"ok":1}}',
    ) as Record<string, unknown>;
    const merged = mergeDeep({ a: 1 }, malicious) as Record<string, unknown>;
    assert.equal(Object.getPrototypeOf(merged), Object.prototype);
    assert.equal('polluted' in merged, false);
    assert.equal(Object.getPrototypeOf(merged['nested']), Object.prototype);
    assert.equal('polluted' in (merged['nested'] as object), false);

    // Base object containing own __proto__ is also sanitized during merge and clone.
    const dirtyBase = JSON.parse('{"__proto__":{"polluted":true},"a":1}') as Record<string, unknown>;
    const cloned = mergeDeep(dirtyBase, undefined);
    assert.equal(Object.getPrototypeOf(cloned), Object.prototype);
    assert.equal('polluted' in cloned, false);
    const mergedDirty = mergeDeep(dirtyBase, { b: 2 });
    assert.equal(Object.getPrototypeOf(mergedDirty), Object.prototype);
    assert.equal('polluted' in mergedDirty, false);

    const cfg = resolveConfig(malicious as DeepPartial<ChartConfig>);
    assert.equal(Object.getPrototypeOf(cfg), Object.prototype);
    assert.equal(Object.getPrototypeOf(cfg.priceAxis), Object.prototype);
    assert.equal(cfg.priceAxis.width, 80);
    assert.equal('polluted' in cfg, false);
    assert.equal('polluted' in cfg.priceAxis, false);
    assert.equal('polluted' in Object.prototype, false);
  });

  it('prevents prototype hijacking and sibling corruption in Chart.updateConfig', () => {
    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data: [candle(1_700_000_000)] } });
    const patch = JSON.parse(
      '{"__proto__":{"polluted":true},"priceAxis":{"__proto__":{"polluted":true},"autoScale":true},"extra":{"ok":1}}',
    ) as DeepPartial<ChartConfig>;
    chart.updateConfig(patch);
    assert.equal(Object.getPrototypeOf(chart.getConfig()), Object.prototype);
    assert.equal(Object.getPrototypeOf(chart.getConfig().priceAxis), Object.prototype);
    assert.equal('polluted' in chart.getConfig(), false);
    assert.equal('polluted' in chart.getConfig().priceAxis, false);

    // Subsequent benign partial update must preserve sibling fields (e.g. priceAxis.width).
    chart.updateConfig({ priceAxis: { autoScale: false } });
    assert.equal(chart.getConfig().priceAxis.width, 64);
    assert.equal(chart.getConfig().priceAxis.autoScale, false);
    chart.render();
    chart.destroy();
  });

  it('ignores unsafe keys in createChartSettings theme reset defaults', () => {
    const { win, doc } = domHost();
    const chart = createChart({ document: new MockDocument(), config: { wasm: false, data: [candle(1_700_000_000)] } });
    const trigger = win.document.createElement('button');
    win.document.body.append(trigger);
    const settings = createChartSettings({
      chart,
      document: doc,
      trigger: trigger as unknown as UIElement,
      chartTheme: () => JSON.parse(
        '{"__proto__":{"polluted":true},"theme":{"__proto__":{"polluted":true},"background":"#123456"},"ignored":true}',
      ) as DeepPartial<ChartConfig>,
    });
    settings.setTheme('light');
    settings.open();
    const reset = settings.element.querySelector('.cts-settings-reset') as unknown as HTMLButtonElement;
    reset.click();
    assert.equal(Object.getPrototypeOf(chart.getConfig().theme), Object.prototype);
    assert.equal('polluted' in chart.getConfig().theme, false);
    assert.equal(chart.getConfig().theme.background, '#123456');
    settings.destroy();
    chart.destroy();
  });
});
