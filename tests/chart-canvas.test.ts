import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { priceToY } from "../src/chart-price-scale.ts";
import { bindChartTheme } from "../src/chart-toolbar.ts";

class RecordingContext {
  ratioX = 1;
  ratioY = 1;
  lineWidth = 1;
  strokeStyle = "";
  fillStyle = "";
  globalAlpha = 1;
  histograms: [string, number][] = [];
  dash: number[] = [];
  path: number[][] = [];
  strokes: { color: string; width: number; dash: number[]; path: number[][] }[] = [];
  fills: number[][] = [];
  bodies: number[][] = [];
  setTransform(a: number, _b: number, _c: number, d: number) { this.ratioX = a; this.ratioY = d; }
  getTransform() { return { a: this.ratioX, d: this.ratioY }; }
  clearRect() {}
  save() {}
  restore() {}
  clip() {}
  beginPath() { this.path = []; }
  moveTo(x: number, y: number) { this.path.push([x, y]); }
  lineTo(x: number, y: number) { this.path.push([x, y]); }
  rect(...values: number[]) { this.path.push(values); }
  setLineDash(dash: number[]) { this.dash = dash; }
  stroke() { this.strokes.push({ color: this.strokeStyle, width: this.lineWidth, dash: this.dash, path: this.path }); }
  fill() { this.histograms.push([this.fillStyle, this.globalAlpha]); this.fills.push(...this.path); }
  fillRect(...values: number[]) { this.bodies.push(values); }
  fillText() {}
  measureText(value: string) { return { width: value.length * 6 }; }
}

async function fixture(t: TestContext, ratio: number, width = 633.5) {
  const root = { dataset: { theme: "dark" } };
  const style = { getPropertyValue: (name: string) => {
    if (name === "--price-axis-width") return "72px";
    if (name === "--time-axis-height") return "28px";
    return root.dataset.theme === "light" ? "light:" + name : name;
  } };
  for (const [name, value] of Object.entries({ document: { documentElement: root }, getComputedStyle: () => style, devicePixelRatio: ratio })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const { prepareChartCanvas, paintCandleFrame } = await import("../src/chart-canvas.ts");
  const recorder = new RecordingContext();
  const canvas = { width: 0, height: 0, getContext: () => recorder };
  const bounds = { width, height: 411.25 } as DOMRect;
  const context = prepareChartCanvas(canvas as unknown as HTMLCanvasElement, bounds)!;
  const frame = {
    bounds, candles: [10, 0, 20].map((volume, index) => ({
      openTime: index * 60_000, open: 43_300, high: 43_510, low: 43_180, close: 43_300, volume,
    })),
    viewport: { start: 0, count: 3 }, currentPrice: null, legendHeight: 42,
    chartStyle: "candles" as const, startLabel: null,
    verticalGridEnabled: true, horizontalGridEnabled: true, volumeVisible: true,
    tickMark: () => ({ weight: 1, major: false, label: "12:00" }),
  };
  return { recorder, context, canvas, frame, paintCandleFrame, root };
}

function near(actual: number, expected: number) { assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`); }

for (const ratio of [1.25, 3]) {
  test(`actual backing pixels align time grid, wicks, dojis and volume at ${ratio}×`, async t => {
    const { recorder, canvas, context, frame, paintCandleFrame } = await fixture(t, ratio);
    const { scale } = paintCandleFrame(context, frame);
    const { ratioX, ratioY } = recorder;
    assert.equal(canvas.width, Math.round(frame.bounds.width * ratio));
    assert.equal(canvas.height, Math.round(frame.bounds.height * ratio));
    near(ratioX * frame.bounds.width, canvas.width);
    near(ratioY * frame.bounds.height, canvas.height);

    const [vertical, horizontal] = recorder.strokes.filter(stroke => stroke.color === "--chart-grid");
    near(vertical.width * ratioX, 1);
    near(horizontal.width * ratioY, 1);
    near(vertical.dash[0] * ratioY, 1);
    near(horizontal.dash[0] * ratioX, 1);
    const wicks = recorder.strokes.filter(stroke => stroke.color === "--chart-up");
    assert.equal(recorder.bodies.length, 3);
    recorder.bodies.forEach(([x, y, width, height], index) => {
      for (const edge of [x * ratioX, (x + width) * ratioX, y * ratioY]) near(edge, Math.round(edge));
      near(height * ratioY, 1);
      near(x + width / 2, wicks[index].path[0][0]);
      near(x + width / 2, vertical.path[2 * index][0]);
    });
    assert.equal(recorder.fills.length, 2);
    assert.deepEqual(recorder.histograms, [["--volume-down", 0.5], ["--volume-up", 0.5]]);
    near(recorder.fills[0][0], recorder.bodies[0][0]);
    near(recorder.fills[1][0], recorder.bodies[2][0]);
    near(recorder.fills[1][3] * ratioY, Math.round(scale.plot.height * 0.16 * ratioY));
  });
}

test("dense histories paint every high and low and only the tallest volume per color and pixel", async t => {
  const { recorder, context, frame, paintCandleFrame } = await fixture(t, 1.25);
  const candles = Array.from({ length: 12_000 }, (_, index) => ({
    ...frame.candles[0], openTime: index * 3_600_000,
    close: index % 2 === 0 ? 43_320 : 43_280,
    volume: [20, 60, 100, 10][index] ?? 0,
  }));
  const { scale } = paintCandleFrame(context, { ...frame, candles, viewport: { start: 0, count: candles.length } });
  const { ratioX, ratioY } = recorder;
  assert.equal(recorder.bodies.length, candles.length);
  const top = Math.floor(priceToY(candles[0].high, scale.plot, scale) * ratioY);
  const bottom = Math.floor(priceToY(candles[0].low, scale.plot, scale) * ratioY) + 1;
  for (const [x, y, width, height] of recorder.bodies) {
    near(x * ratioX, Math.round(x * ratioX));
    near(width * ratioX, 1);
    near(y * ratioY, top);
    near((y + height) * ratioY, bottom);
  }
  assert.equal(recorder.fills.length, 2);
  const volumeHeight = scale.plot.height * 0.16;
  near(recorder.fills[0][3] * ratioY, Math.round(volumeHeight * 0.6 * ratioY));
  near(recorder.fills[1][3] * ratioY, Math.round(volumeHeight * ratioY));
});

test("theme changes update both canvas and controls and survive missing or blocked storage", async t => {
  const { root, frame, context, recorder, paintCandleFrame } = await fixture(t, 1);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (name: string) => storage.get(name), setItem: (name: string, value: string) => storage.set(name, value),
  } });
  let label = "";
  const button = () => Object.assign(new EventTarget(), {
    setAttribute: (name: string, value: string) => { if (name === "aria-label") label = value; },
  }) as unknown as HTMLButtonElement;
  const paint = () => paintCandleFrame(context, frame);
  const first = button();
  bindChartTheme(first, paint);
  const initial = paint();
  assert.equal(recorder.fillStyle, "--chart-axis-text");
  assert.equal(label, "切换到浅色主题");
  first.dispatchEvent(new Event("click"));
  assert.equal(root.dataset.theme, "light");
  assert.equal(recorder.fillStyle, "light:--chart-axis-text");
  assert.equal(recorder.strokes.at(-1)?.color, "light:--chart-up");
  assert.equal(label, "切换到深色主题");
  assert.deepEqual(paint(), initial);
  assert.equal(storage.get("crypto-top.chart-theme.v1"), "light");
  root.dataset.theme = "dark";
  bindChartTheme(button(), paint);
  assert.equal(root.dataset.theme, "light");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
  const blocked = button();
  bindChartTheme(blocked, paint);
  assert.equal(root.dataset.theme, "dark");
  blocked.dispatchEvent(new Event("click"));
  assert.equal(root.dataset.theme, "light");
});

test("auto fits the wick range above volume on both scales and leaves manual ranges alone", async t => {
  const { frame, context, paintCandleFrame } = await fixture(t, 1);
  for (const priceMode of ["linear", "log"] as const) {
    const { scale } = paintCandleFrame(context, { ...frame, priceMode });
    const { plot } = scale;
    near(priceToY(frame.candles[0].high, plot, scale), frame.legendHeight + 4);
    near(priceToY(frame.candles[0].low, plot, scale), plot.height * 0.84 - 5);
    const manualRange = { low: 43000, high: 43520, mode: priceMode };
    const manual = paintCandleFrame(context, { ...frame, priceMode, manualRange });
    assert.equal(manual.scale.low, manualRange.low);
    assert.equal(manual.scale.high, manualRange.high);
    const hidden = paintCandleFrame(context, { ...frame, priceMode, volumeVisible: false });
    assert.ok(hidden.scale.low > scale.low);
  }
});

test("six-pixel slots use a centered five-pixel candle with one pixel of space", async t => {
  const { frame, context, recorder, paintCandleFrame } = await fixture(t, 1, 792);
  const { scale } = paintCandleFrame(context, { ...frame,
    candles: Array.from({ length: 120 }, (_, i) => ({ ...frame.candles[0], openTime: i * 60_000 })),
    viewport: { start: 0, count: 120 } });
  assert.equal(scale.plot.width, 720);
  assert.equal(recorder.bodies[0][2], 5);
  assert.equal(recorder.bodies[1][0] - recorder.bodies[0][0], 6);
});

test("a long live price widens the scale and hiding a grid direction leaves price ticks unchanged", async t => {
  const { recorder, context, frame, paintCandleFrame } = await fixture(t, 1);
  const normal = paintCandleFrame(context, { ...frame, volumeVisible: false });
  assert.equal(frame.bounds.width - normal.scale.plot.width, 72);
  assert.equal(normal.scale.plot.top, 0);
  near(priceToY(frame.candles[0].high, normal.scale.plot, normal.scale), frame.legendHeight + 4);
  recorder.strokes = [];
  recorder.fills = [];
  const expanded = paintCandleFrame(context, { ...frame, currentPrice: 1_234_567_890, verticalGridEnabled: false, volumeVisible: false });
  assert.ok(expanded.scale.plot.width < normal.scale.plot.width);
  assert.deepEqual(expanded.scale.ticks, normal.scale.ticks);
  assert.equal(recorder.strokes.filter(stroke => stroke.color === "--chart-grid").length, 1);
  assert.equal(recorder.fills.length, 0);
});
