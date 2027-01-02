import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { priceToY } from "../src/chart-price-scale.ts";
import { defaultIndicator } from "../src/chart-indicator-model.ts";
import { bindChartStyle, bindChartTheme } from "../src/chart-toolbar.ts";
import { createChartTimeFormatter } from "../src/chart-timezone.ts";
import { ChartNavigation } from "../src/chart-navigation.ts";
import { isChartStyle } from "../src/chart-style.ts";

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
  dots: number[][] = [];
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
  arc(x: number, y: number, radius: number) { this.dots.push([x, y, radius]); }
  rect(...values: number[]) { this.path.push(values); }
  setLineDash(dash: number[]) { this.dash = dash; }
  stroke() { this.strokes.push({ color: this.strokeStyle, width: this.lineWidth, dash: this.dash, path: this.path }); }
  fill() { this.histograms.push([this.fillStyle, this.globalAlpha]); this.fills.push(...this.path); }
  fillRect(...values: number[]) { this.bodies.push(values); this.bodyColors.push(this.fillStyle); }
  labels: string[] = [];
  strokeText() {}
  fillText(text: string) { this.labels.push(text); }
  measureText(value: string) { return { width: value.length * 6 }; }
}

async function fixture(t: TestContext, ratio: number, width = 633.5) {
  const root = { dataset: { theme: "dark", appearance: "" } };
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

test("anchored VWAP participates in automatic scaling but respects a manual range", async t => {
  const { context, frame, paintCandleFrame } = await fixture(t, 1);
  const anchoredVwap = { valueAt: (i: number) => i === 2 ? 41_000 : NaN };
  const { scale } = paintCandleFrame(context, { ...frame, anchoredVwap });
  assert.ok(scale.low < 41_000 && scale.high > 43_510);
  const manualRange = { low: 43_000, high: 44_000, mode: "linear" as const };
  assert.equal(paintCandleFrame(context, { ...frame, anchoredVwap, manualRange }).scale.low, 43_000);
});

test("calendar separators follow observed opens in the selected zone, independent of grid and projected time", async t => {
  const { recorder, context, frame, paintCandleFrame } = await fixture(t, 1);
  const candles = frame.candles.map((bar, i) => ({ ...bar, openTime: Date.UTC(2025, 11, 31, 15 + i) }));
  const render = (zone: string, periodBreaks?: "day" | "month" | "year") => {
    recorder.strokes = [];
    const formatter = createChartTimeFormatter(zone);
    const { scale } = paintCandleFrame(context, {
      ...frame, candles, verticalGridEnabled: false, intervalMs: 86_400_000,
      viewport: { start: 0, count: 6 }, periodBreaks,
      tickMark: (candle, previous) => formatter.tickMark(candle, previous, false),
    });
    const path = recorder.strokes.filter(s => s.color === "--focus" && s.dash.length).flatMap(s => s.path);
    if (path.length) near(path[0][0] * recorder.ratioX, Math.floor(scale.plot.width * recorder.ratioX / 6) + 0.5);
    return path.length;
  };
  assert.equal(render("Asia/Shanghai"), 0);
  assert.equal(render("UTC", "day"), 0);
  assert.equal(render("Asia/Shanghai", "year"), 2);
  assert.equal(render("Asia/Shanghai", "month"), 2);
  candles.forEach(bar => { bar.openTime -= 86_400_000; });
  assert.equal(render("Asia/Shanghai", "day"), 2);
  assert.equal(render("Asia/Shanghai", "month"), 0);
});

test("zoom capacity uses measured CSS plot width and rescales visible prices before painting", async t => {
  for (const ratio of [1, 2.5]) {
    const { recorder, context, frame, paintCandleFrame } = await fixture(t, ratio, 500.25);
    const candles = Array.from({ length: 1_200 }, (_, i) => ({
      ...frame.candles[0], openTime: i * 60_000, high: i === 0 ? 900_000 : 43_510,
    }));
    const nav = new ChartNavigation({ candles, nextBefore: 0 }, {
      loadPage: async () => assert.fail("unexpected fetch"), onChange() {},
    });
    nav.setViewport({ start: 0, count: candles.length });
    const { viewport, scale } = paintCandleFrame(context, {
      ...frame, candles, viewport: nav.viewport, currentPrice: 123_456_789.12, quoteDigits: 2,
    }, width => {
      nav.setPlotWidth(width);
      return nav.viewport;
    });
    assert.ok(scale.plot.width < frame.bounds.width - 72);
    assert.equal(nav.maximumViewportCount, Math.floor(scale.plot.width * 2));
    assert.deepEqual(nav.viewport, viewport);
    assert.equal(viewport.start + viewport.count, candles.length);
    assert.ok(scale.plot.width / viewport.count >= 0.5);
    assert.ok(scale.high < 50_000);
    assert.equal(recorder.bodies.length, viewport.count);
  }
});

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
    assert.deepEqual(vertical.dash, []);
    assert.deepEqual(horizontal.dash, []);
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

test("a preview refreshes cached colors, grid strokes and histogram opacity without changing geometry", async t => {
  const { root, context, frame, recorder, paintCandleFrame } = await fixture(t, 1.25);
  const { chartColors } = await import("../src/chart-canvas.ts");
  const initial = chartColors();
  const first = paintCandleFrame(context, frame);
  root.dataset.appearance = JSON.stringify({ gridStyle: "dashed", volumeOpacity: 35 });
  const preview = chartColors();
  assert.notEqual(preview, initial);
  assert.equal(chartColors(), preview);
  recorder.strokes = [];
  recorder.histograms = [];
  assert.deepEqual(paintCandleFrame(context, frame).scale, first.scale);
  const grids = recorder.strokes.filter(s => s.color === "--chart-grid");
  assert.equal(grids.length, 2);
  for (const { dash } of grids) assert.ok(dash[0] === dash[1] && dash[0] > 3);
  assert.deepEqual(recorder.histograms, [["--volume-down", 0.35], ["--volume-up", 0.35]]);
  root.dataset.appearance = JSON.stringify({ gridStyle: "dotted" });
  recorder.strokes = [];
  paintCandleFrame(context, frame);
  const [vertical, horizontal] = recorder.strokes.filter(s => s.color === "--chart-grid");
  near(vertical.dash[0] * recorder.ratioY, 1);
  near(horizontal.dash[0] * recorder.ratioX, 1);
  root.dataset.appearance = "";
  assert.deepEqual(chartColors(), initial);
});

test("previous-close coloring only affects regular candles and stops at the reference boundary", async t => {
  const { root, context, frame, recorder, paintCandleFrame } = await fixture(t, 1);
  const { candleRising } = await import("../src/chart-canvas.ts");
  const candles = [
    { ...frame.candles[0], close: 43_440, reference: true as const },
    { ...frame.candles[1], open: 43_200, close: 43_360 },
    { ...frame.candles[2], open: 43_280, close: 43_320 },
  ];
  root.dataset.appearance = JSON.stringify({ previous: true });
  paintCandleFrame(context, { ...frame, candles });
  assert.deepEqual(recorder.bodyColors, ["--chart-up", "--chart-up", "--chart-down"]);
  assert.equal(candleRising("candles", candles[2], candles[1].close, true), false);
  assert.equal(candleRising("bars", candles[2], candles[1].close, true), true);
  assert.equal(candleRising("hollow", candles[2], candles[1].close, false), false);
});

test("outlined candles keep a colored interior, neutral wicks and one-pixel dojis", async t => {
  const { root, context, frame, recorder, paintCandleFrame } = await fixture(t, 1.25);
  root.dataset.appearance = JSON.stringify({ border: true, wick: "neutral" });
  const candles = [{ ...frame.candles[0], close: 43_425 }, frame.candles[1]];
  paintCandleFrame(context, { ...frame, candles });
  assert.deepEqual(recorder.bodyColors, ["--chart-axis-text", "--chart-up", "--chart-up"]);
  const [outer, inner, doji] = recorder.bodies;
  near((inner[0] - outer[0]) * recorder.ratioX, 1);
  near((outer[2] - inner[2]) * recorder.ratioX, 2);
  near((inner[1] - outer[1]) * recorder.ratioY, 1);
  near((outer[3] - inner[3]) * recorder.ratioY, 2);
  near(doji[3] * recorder.ratioY, 1);
  assert.equal(recorder.strokes.filter(s => s.color === "--chart-axis-text").length, 2);
  recorder.bodyColors = [];
  paintCandleFrame(context, { ...frame, candles: candles.slice(0, 1), chartStyle: "hollow" });
  assert.deepEqual(recorder.bodyColors, [...Array(2).fill("--chart-axis-text"), ...Array(4).fill("--chart-up")]);
});

test("hidden wicks show only the open-close range at normal and one-pixel widths", async t => {
  const { root, context, frame, recorder, paintCandleFrame } = await fixture(t, 1);
  root.dataset.appearance = JSON.stringify({ wick: "hidden", border: true });
  for (const chartStyle of ["candles", "hollow"] as const) {
    for (const count of [3, 900]) {
      recorder.bodies = [];
      recorder.strokes = [];
      paintCandleFrame(context, { ...frame, chartStyle, viewport: { start: 0, count } });
      assert.ok(!recorder.strokes.some(s => s.color === "--chart-up"));
      assert.equal(recorder.bodies.length, 3);
      for (const [, , width, height] of recorder.bodies) {
        near(height * recorder.ratioY, 1);
        if (count === 900) near(width * recorder.ratioX, 1);
      }
    }
  }
  recorder.bodies = [];
  paintCandleFrame(context, { ...frame, chartStyle: "hollow", candles: [{ ...frame.candles[0], close: 43_425 }] });
  assert.equal(recorder.bodies.length, 4);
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

test("step lines hold the prior close until the next observed candle and stop before projected slots", async t => {
  const { frame, context, recorder, paintCandleFrame } = await fixture(t, 1.25);
  const { linePriceColor } = await import("../src/chart-canvas.ts");
  const candles = frame.candles.map((bar, i) => ({ ...bar, openTime: i ** 2 * 60_000, close: bar.close + 50 * i }));
  const { scale } = paintCandleFrame(context, {
    ...frame, candles, chartStyle: "step-line", priceMode: "log", viewport: { start: 0, count: 6 },
  });
  const path = recorder.strokes.at(-1)!.path;
  assert.equal(path.length, 6);
  for (const [i, candle] of candles.entries()) {
    const [x, y] = path[2 * i + 1];
    assert.ok(x < scale.plot.width / 2);
    near(y, priceToY(candle.close, scale.plot, scale));
    near(path[2 * i][0], x);
    if (i) near(path[2 * i][1], path[2 * i - 1][1]);
  }
  assert.equal(linePriceColor("step-line", scale, candles[1].close), linePriceColor("line", scale, candles[1].close));
});

test("line markers match observed closes, use the line palette and reduce clutter at dense spacing", async t => {
  const { frame, context, recorder, paintCandleFrame, root } = await fixture(t, 2);
  const { linePriceColor } = await import("../src/chart-canvas.ts");
  const candles = frame.candles.map((bar, i) => ({ ...bar, close: bar.close - 50 * i }));
  const { scale } = paintCandleFrame(context, {
    ...frame, candles, chartStyle: "line-markers", viewport: { start: 1, count: 5 }, volumeVisible: false,
  });
  assert.equal(recorder.dots.length, 2);
  for (const [i, [x, y, radius]] of recorder.dots.entries()) {
    assert.deepEqual([x, y], recorder.strokes.at(-1)!.path[i + 1]);
    near(y, priceToY(candles[i + 1].close, scale.plot, scale));
    assert.ok(radius > 1 && radius < 4);
  }
  assert.equal(linePriceColor("line-markers", scale, candles[1].close), linePriceColor("line", scale, candles[1].close));
  assert.equal(recorder.histograms[0][0], recorder.strokes.at(-1)?.color);
  root.dataset.theme = "light";
  recorder.dots = [];
  const dense = Array.from({ length: 500 }, (_, i) => ({ ...candles[0], openTime: i * 60_000 }));
  paintCandleFrame(context, { ...frame, candles: dense, chartStyle: "line-markers", viewport: { start: 0, count: dense.length } });
  assert.equal(recorder.dots.length, 0);
  assert.equal(recorder.strokes.at(-1)?.color, "light:--chart-line");
  assert.equal(recorder.strokes.at(-1)?.path.length, dense.length + 1);
});

test("high-low bars fill the entire price range in one color and reserve both global extremum markers", async t => {
  const { frame, context, recorder, paintCandleFrame } = await fixture(t, 1.5);
  const candles = frame.candles.map((bar, i) => ({ ...bar, high: bar.high + i, low: bar.low + i, close: 43_280 + i * 20 }));
  const data = { ...frame, candles, chartStyle: "high-low" as const, priceMode: "log" as const };
  const { scale } = paintCandleFrame(context, data);
  assert.deepEqual(recorder.bodyColors, Array(3).fill("--focus"));
  const { ratioY } = recorder;
  for (const [i, [, y, width, height]] of recorder.bodies.entries()) {
    assert.ok(width > 1);
    near(y * ratioY, Math.floor(priceToY(candles[i].high, scale.plot, scale) * ratioY));
    near((y + height) * ratioY, Math.floor(priceToY(candles[i].low, scale.plot, scale) * ratioY) + 1);
  }
  const prices = () => recorder.labels.filter(value => value !== "12:00");
  assert.deepEqual(prices(), ["43,510.00", "43,180.00", "43,511.00", "43,181.00", "43,512.00", "43,182.00"]);
  recorder.labels = [];
  paintCandleFrame(context, { ...data, rangeMarksVisible: true });
  assert.deepEqual(prices(), ["43,510.00", "43,511.00", "43,181.00", "43,182.00"]);
});

test("high-low labels stay within their slots and disappear outside a manual range", async t => {
  const { frame, context, recorder, paintCandleFrame } = await fixture(t, 1.25);
  const candles = Array.from({ length: 12 }, (_, i) => ({ ...frame.candles[0], openTime: i * 60_000 }));
  paintCandleFrame(context, { ...frame, candles, chartStyle: "high-low", viewport: { start: 0, count: 12 } });
  assert.equal(recorder.bodies.length, 12);
  assert.ok(recorder.labels.every(value => value === "12:00"));
  recorder.labels = [];
  const manualRange = { low: 43_200, high: 43_400, mode: "linear" as const };
  const { scale } = paintCandleFrame(context, { ...frame, chartStyle: "high-low", manualRange });
  assert.equal(scale.low, manualRange.low);
  assert.equal(scale.high, manualRange.high);
  assert.ok(recorder.labels.every(value => value === "12:00"));
});

test("high-low values keep forex precision on relative axes and never label future slots", async t => {
  for (const relativeMode of ["percent", "indexed"] as const) {
    const { frame, context, recorder, paintCandleFrame } = await fixture(t, 2);
    const candles = frame.candles.map(bar => ({
      ...bar, open: 7.125, high: 7.13978, low: 7.11234, close: 7.12222, volume: undefined,
    }));
    const { scale } = paintCandleFrame(context, {
      ...frame, chartStyle: "high-low", viewport: { start: 1, count: 5 }, candles, relativeMode, quoteDigits: 5,
    });
    assert.equal(scale.relative?.kind, relativeMode);
    assert.deepEqual(recorder.labels.filter(value => value !== "12:00"), ["7.13978", "7.11234", "7.13978", "7.11234"]);
    assert.equal(recorder.bodies.length, 2);
    assert.ok(recorder.bodies.every(([x, , width]) => x + width < scale.plot.width * 2 / 5));
  }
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
    const buttons = ["candles", "line", "hollow", "bars", "area", "step-line", "line-markers", "high-low"].map(button);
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
  for (const style of first.buttons.slice(5)) {
    assert.equal(isChartStyle(style.dataset.chartStyle), true);
    style.dispatchEvent(new Event("click"));
    assert.deepEqual(setup().selected, [style.dataset.chartStyle]);
  }
  assert.equal(isChartStyle("unknown"), false);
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

test("relative guides are recomputed after fitting the plot and do not alter stored prices", async t => {
  const { recorder, context, frame, paintCandleFrame } = await fixture(t, 1.25);
  const candles = Array.from({ length: 20 }, (_, i) => ({
    ...frame.candles[0], openTime: i * frame.intervalMs, close: 43_300 + i,
  }));
  const manualRange = { low: 42_000, high: 44_000, mode: "linear" as const };
  const fitted = { start: 4.75, count: 12 };
  const { scale, mean, base } = paintCandleFrame(context, {
    ...frame, candles, manualRange, viewport: { start: 0, count: 20 },
    relativeMode: "percent", meanVisible: true, watermark: "BTCUSD · 1分",
  }, () => fitted);
  assert.equal(base, candles[5]);
  assert.equal(scale.relative?.base, 43_305);
  near(mean!.price, 43_310.5);
  assert.equal(scale.low, manualRange.low);
  assert.equal(scale.high, manualRange.high);
  assert.ok(scale.ticks.length > 2 && scale.ticks.every(tick => tick.label.endsWith("%")));
  assert.ok(recorder.labels.includes("BTCUSD · 1分"));
  const guide = recorder.strokes.find(stroke => stroke.color === "--guide-mean")!;
  assert.ok(guide.dash.length);
  assert.ok(Math.abs(guide.path[0][1] - priceToY(mean!.price, scale.plot, scale)) < 1);
  assert.equal(candles[5].close, 43_305);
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
