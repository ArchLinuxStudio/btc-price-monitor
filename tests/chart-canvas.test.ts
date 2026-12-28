import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { priceToY } from "../src/chart-price-scale.ts";
import { defaultIndicator } from "../src/chart-indicator-model.ts";
import { bindChartStyle, bindChartTheme } from "../src/chart-toolbar.ts";
import { createChartTimeFormatter } from "../src/chart-timezone.ts";

class RecordingContext {
  ratioX = 1;
  ratioY = 1;
  lineWidth = 1;
  strokeStyle = "";
  fillStyle = "";
  globalAlpha = 1;
  histograms: [string, number][] = [];
  gradient: number[] = [];
  stops: [number, string][] = [];
  createLinearGradient(...coords: number[]) {
    this.gradient = coords;
    return { addColorStop: (offset: number, color: string) => this.stops.push([offset, color]) };
  }
  dash: number[] = [];
  path: number[][] = [];
  strokes: { color: string; width: number; dash: number[]; path: number[][] }[] = [];
  fills: number[][] = [];
  bodies: number[][] = [];
  bodyColors: string[] = [];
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
  fillRect(...values: number[]) { this.bodies.push(values); this.bodyColors.push(this.fillStyle); }
  labels: string[] = [];
  fillText(text: string) { this.labels.push(text); }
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
    viewport: { start: 0, count: 3 }, intervalMs: 60_000, currentPrice: null, legendHeight: 42,
    chartStyle: "candles" as const, startLabel: null,
    verticalGridEnabled: true, horizontalGridEnabled: true, volumeVisible: true,
    tickMark: () => ({ weight: 1, major: false, label: "12:00" }),
  };
  return { recorder, context, canvas, frame, paintCandleFrame, root };
}

function near(actual: number, expected: number) { assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`); }

test("reference shading stops between reference and contract bars and excludes blank slots", async t => {
  const { context, frame, paintCandleFrame } = await fixture(t, 1.25);
  const candles = frame.candles.map((c, i) => i < 2 ? { ...c, reference: true as const, volume: undefined } : c);
  const result = paintCandleFrame(context, { ...frame, candles, viewport: { start: -1, count: 5 } });
  const width = result.scale.plot.width;
  near(result.reference!.left, width / 5);
  near(result.reference!.right, width * 3 / 5);
  assert.equal(result.reference!.boundary, true);
  const replay = paintCandleFrame(context, { ...frame, candles: candles.slice(0, 2) });
  assert.equal(replay.reference!.boundary, false);
  near(replay.reference!.right, replay.scale.plot.width * 2 / 3);
  assert.equal(paintCandleFrame(context, frame).reference, null);
});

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
    assert.deepEqual(recorder.histograms, [["--volume-down", 128 / 255], ["--volume-up", 128 / 255]]);
    near(recorder.fills[0][0], recorder.bodies[0][0]);
    near(recorder.fills[1][0], recorder.bodies[2][0]);
    near(recorder.fills[1][3] * ratioY, Math.round(scale.plot.height * 0.16 * ratioY));
  });
}

test("indicator panes preserve the time axis while visible overlays fit only the automatic price scale", async t => {
  const { frame, context, paintCandleFrame } = await fixture(t, 1.25);
  const overlays = [{ item: defaultIndicator("BB", "i1"), values: [[NaN, 47_000, 900_000], [-1, 41_000, 0]] }];
  const paneFrame = {
    ...frame, paneHeight: 100, overlays, priceMode: "log" as const, viewport: { start: -1, count: 3 },
  };
  const { scale } = paintCandleFrame(context, paneFrame);
  near(scale.timeAxisTop, frame.bounds.height - 28);
  near(scale.plot.height, scale.timeAxisTop - 100);
  assert.ok(scale.low > 0 && scale.low < 41_000);
  assert.ok(scale.high > 47_000 && scale.high < 900_000);
  const manualRange = { low: 43_000, high: 44_000, mode: "log" as const };
  const manual = paintCandleFrame(context, { ...paneFrame, manualRange }).scale;
  near(manual.low, manualRange.low);
  near(manual.high, manualRange.high);
});

test("the time axis extends the last actual open in the active zone without adding candles or volume", async t => {
  const { frame, context, recorder, paintCandleFrame } = await fixture(t, 1);
  const clock = createChartTimeFormatter("Etc/GMT-8");
  const candles = frame.candles.map((candle, i) => ({
    ...candle, openTime: Date.UTC(2026, 11, 31, 15, [10, 20, 59][i]),
  }));
  paintCandleFrame(context, {
    ...frame, candles, viewport: { start: 2, count: 4 },
    tickMark: (time, previous) => clock.tickMark(time, previous, false),
  });
  assert.deepEqual(recorder.labels, ["23:59", "2027", "00:01", "00:02"]);
  assert.equal(recorder.bodies.length, 1);
  assert.equal(recorder.fills.length, 1);
  const [vertical] = recorder.strokes.filter(stroke => stroke.color === "--chart-grid");
  assert.equal(vertical.path.length, 8);
});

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

test("dark close line, inspected value and quote share a plot-height gradient", async t => {
  const { root, frame, context, recorder, paintCandleFrame } = await fixture(t, 1.25);
  const { linePriceColor } = await import("../src/chart-canvas.ts");
  const line = { ...frame, chartStyle: "line" as const };
  const { scale } = paintCandleFrame(context, line);
  assert.deepEqual(recorder.gradient, [0, 0, 0, scale.plot.height]);
  assert.deepEqual(recorder.stops, [[0, "rgb(213, 0, 249)"], [1, "rgb(0, 188, 229)"]]);
  assert.equal(linePriceColor("line", scale, scale.high + 1), recorder.stops[0][1]);
  assert.equal(linePriceColor("line", scale, scale.low - 1), recorder.stops[1][1]);
  assert.equal(linePriceColor("line", { ...scale, low: 1, high: 100, mode: "log" }, 10), "rgb(107, 94, 239)");
  assert.equal(linePriceColor("candles", scale, scale.high), "");
  root.dataset.theme = "light";
  paintCandleFrame(context, line);
  assert.equal(recorder.strokeStyle, "light:--chart-line");
  assert.equal(linePriceColor("line", scale, scale.low), "");
  assert.deepEqual(recorder.histograms.at(-1), ["light:--volume-up", 0.5]);
});

test("hollow candles split their wicks and color against a prior close even outside the viewport", async t => {
  const { recorder, frame, context, paintCandleFrame } = await fixture(t, 1.25);
  const { candleRising } = await import("../src/chart-canvas.ts");
  const candles = [
    { ...frame.candles[0], close: 43_440 },
    { ...frame.candles[1], open: 43_200, close: 43_360 },
    { ...frame.candles[2], open: 43_460, close: 43_410 },
  ];
  const { scale } = paintCandleFrame(context, {
    ...frame, candles, viewport: { start: 1, count: 3 }, chartStyle: "hollow", volumeVisible: false,
  });
  assert.equal(candleRising("hollow", candles[1]), true);
  assert.equal(candleRising("hollow", candles[1], candles[0].close), false);
  assert.equal(candleRising("candles", candles[1], candles[0].close), true);
  assert.deepEqual(recorder.bodyColors, [...Array(6).fill("--chart-down"), "--chart-up"]);
  const [upper, lower, top, bottom, left, right, filled] = recorder.bodies;
  near(upper[1] + upper[3], top[1]);
  near(lower[1], bottom[1] + bottom[3]);
  near(left[0], top[0]);
  near(right[0] + right[2], bottom[0] + bottom[2]);
  assert.ok(left[0] + left[2] < upper[0] && right[0] > upper[0]);
  near(left[2] * recorder.ratioX, 1);
  near(right[2] * recorder.ratioX, 1);
  near(top[3] * recorder.ratioY, 1);
  near(filled[2], top[2]);
  near(filled[1] * recorder.ratioY, Math.floor(priceToY(candles[2].open, scale.plot, scale) * recorder.ratioY));
});

test("OHLC stems retain the full range with a left open and a right close on log scales", async t => {
  const { recorder, frame, context, paintCandleFrame } = await fixture(t, 2.5);
  const candles = [{ ...frame.candles[0], open: 43_420, close: 43_210 }];
  const { scale } = paintCandleFrame(context, { ...frame, candles, chartStyle: "bars", priceMode: "log" });
  const { bodies, bodyColors, ratioX, ratioY } = recorder;
  assert.deepEqual(bodyColors, Array(3).fill("--chart-down"));
  const [stem, left, right] = bodies;
  const row = (value: number) => Math.floor(priceToY(value, scale.plot, scale) * ratioY);
  near(stem[2] * ratioX, 1);
  near(stem[1] * ratioY, row(candles[0].high));
  near((stem[1] + stem[3]) * ratioY, row(candles[0].low) + 1);
  near(left[0] + left[2], stem[0]);
  near(right[0], stem[0] + stem[2]);
  near(left[1] * ratioY, row(candles[0].open));
  near(right[1] * ratioY, row(candles[0].close));
  near(left[3] * ratioY, 1);
  near(right[3] * ratioY, 1);
});

test("the area gradient shares close-line coordinates and leaves future slots and panes unshaded", async t => {
  const { frame, context, recorder, paintCandleFrame } = await fixture(t, 1.5);
  const { linePriceColor } = await import("../src/chart-canvas.ts");
  const candles = frame.candles.map((c, i) => ({ ...c, close: c.close + 50 * i }));
  const { scale } = paintCandleFrame(context, { ...frame, candles, chartStyle: "area",
    volumeVisible: false, paneHeight: 100, viewport: { start: 0, count: 6 } });
  assert.equal(recorder.bodies.length, 0);
  assert.deepEqual(recorder.gradient, [0, 0, 0, scale.plot.height]);
  assert.deepEqual(recorder.stops.at(-1), [1, "transparent"]);
  assert.equal(linePriceColor("area", scale, candles[1].close), linePriceColor("line", scale, candles[1].close));
  const path = recorder.fills;
  for (const [index, candle] of candles.entries()) near(path[index + 1][1], priceToY(candle.close, scale.plot, scale));
  assert.deepEqual(path.at(-1), [path[0][0], scale.plot.height]);
  assert.deepEqual(path.at(-2), [path[3][0], scale.plot.height]);
  assert.ok(path.every(([x]) => x < scale.plot.width / 2));
});

test("chart styles restore valid selections and remain usable with unavailable storage", t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const storage = new Map([["crypto-top.chart-style.v1", "hollow"]]);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (name: string) => storage.get(name), setItem: (name: string, value: string) => storage.set(name, value),
  } });
  function setup() {
    const attributes = new Map<string, string>();
    const button = (style: string) => Object.assign(new EventTarget(), {
      dataset: { chartStyle: style }, children: [], textContent: style, replaceChildren: () => {},
      setAttribute: (name: string, value: string) => attributes.set(style + name, value),
    }) as unknown as HTMLButtonElement;
    const buttons = ["candles", "line", "hollow", "bars", "area"].map(button);
    const selected: string[] = [];
    const closed: boolean[] = [];
    bindChartStyle(button("toggle"), buttons, style => selected.push(style), value => closed.push(value));
    return { selected, closed, buttons, attributes };
  }
  const first = setup();
  assert.deepEqual(first.selected, ["hollow"]);
  assert.equal(first.closed.length, 0);
  assert.equal(first.attributes.get("hollowaria-pressed"), "true");
  first.buttons[4].dispatchEvent(new Event("click"));
  assert.deepEqual(first.closed, [true]);
  assert.equal(first.attributes.get("hollowaria-pressed"), "false");
  assert.equal(first.attributes.get("areaaria-pressed"), "true");
  assert.equal(first.attributes.get("togglearia-label"), "图表类型：area");
  assert.deepEqual(setup().selected, ["area"]);
  storage.set("crypto-top.chart-style.v1", "unknown");
  assert.deepEqual(setup().selected, []);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
  const blocked = setup();
  blocked.buttons[3].dispatchEvent(new Event("click"));
  assert.deepEqual(blocked.selected, ["bars"]);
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
