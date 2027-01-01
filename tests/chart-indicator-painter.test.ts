import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ChartScale } from "../src/chart-canvas.ts";
import { defaultIndicator, type IndicatorKind, type IndicatorSeries } from "../src/chart-indicator-model.ts";
import { priceToY, yToPrice } from "../src/chart-price-scale.ts";

const scale: ChartScale = {
  low: 1, high: 100, mode: "log", ticks: [], plot: { top: 0, left: 0, width: 480, height: 240 },
};

class RecordingContext {
  strokeStyle = "";
  fillStyle = "";
  globalAlpha = 1;
  lineWidth = 1;
  stack: number[] = [];
  path: { move: boolean; x: number; y: number }[] = [];
  strokes: { color: string; width: number; path: RecordingContext["path"] }[] = [];
  rectangles: { color: string; x: number; y: number; width: number; height: number; alpha: number }[] = [];
  labels: { text: string; y: number; color: string }[] = [];
  clips: number[][] = [];
  fills: { alpha: number; color: string; path: RecordingContext["path"] }[] = [];
  getTransform() { return { a: 1.25, d: 1.5 }; }
  save() { this.stack.push(this.globalAlpha); }
  restore() { this.globalAlpha = this.stack.pop()!; }
  setLineDash() {}
  beginPath() { this.path = []; }
  moveTo(x: number, y: number) { this.path.push({ move: true, x, y }); }
  lineTo(x: number, y: number) { this.path.push({ move: false, x, y }); }
  closePath() {}
  rect(...values: number[]) { this.clips.push(values); }
  clip() {}
  stroke() { this.strokes.push({ color: this.strokeStyle, width: this.lineWidth, path: this.path }); }
  fill() { this.fills.push({ alpha: this.globalAlpha, color: this.fillStyle, path: this.path }); }
  fillRect(x: number, y: number, width: number, height: number) {
    this.rectangles.push({ color: this.fillStyle, x, y, width, height, alpha: this.globalAlpha });
  }
  fillText(text: string, _x: number, y: number) { this.labels.push({ text, y, color: this.fillStyle }); }
}

async function fixture(t: TestContext) {
  const root = { dataset: { theme: "dark" } };
  const style = { getPropertyValue: (key: string) => root.dataset.theme + key };
  for (const [key, value] of Object.entries({ document: { documentElement: root }, getComputedStyle: () => style })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const recorder = new RecordingContext();
  const context = recorder as unknown as CanvasRenderingContext2D;
  return { ...await import("../src/chart-indicator-painter.ts"), context, recorder, root };
}

function study(kind: IndicatorKind, ...values: number[][]): IndicatorSeries {
  return { item: defaultIndicator(kind, kind), values };
}

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);
}

test("indicator labels retain quote precision, signed small differences and warm-up gaps", async t => {
  const { formatIndicatorValue: format } = await fixture(t);
  assert.equal(format(NaN, "RSI"), "—");
  assert.equal(format(Infinity, "BB"), "—");
  assert.equal(format(54.678, "RSI", 5), "54.68");
  assert.equal(format(-0, "STOCH"), "0.00");
  assert.equal(format(1.204, "EMA", 5), "1.20400");
  assert.equal(format(-0.00000356, "MACD", 5), "−0.00000356");
  assert.equal(format(2.25e-12, "ATR"), "2.25e-12");
  assert.equal(format(-155.674, "CCI", 5), "−155.67");
  assert.equal(format(101.11, "KDJ", 5), "101.11");
  assert.equal(format(23, "STOCHRSI", 5), "23.00");
  assert.equal(format(7.12, "HMA", 5), "7.12000");
  assert.equal(format(26.47, "DMI", 5), "26.47");
  assert.equal(format(-14, "WR", 5), "−14.00");
  assert.equal(format(-0.001234, "ROC", 5), "−0.00123%");
  assert.equal(format(5.2, "ROC"), "5.20%");
  assert.equal(format(-0, "ROC"), "0.00%");
  assert.equal(format(-1_250_000, "OBV", 5), "−1.25M");
  assert.equal(format(0, "OBV"), "0");
});

test("Vegas draws both channel pairs independently through EMA crossings, gaps and log exclusions", async t => {
  const { context, recorder, paintIndicators } = await fixture(t);
  const vegas = study("VEGAS", [5, 4, 3, 6, 8], [3, 9, NaN, 12, 14], [8, 6, 8, 9, 11],
    [12, 13, 14, 15, 16], [8, 9, 10, 0, 12]);
  paintIndicators(context, scale, { start: 0, count: 6 }, [vegas], [], true, 72);
  assert.deepEqual(recorder.strokes.map(line => line.color), vegas.item.colors);
  assert.deepEqual(recorder.fills.map(f => f.color), [vegas.item.colors[1], vegas.item.colors[3]]);
  for (const fill of recorder.fills) {
    assert.ok(fill.alpha > 0 && fill.alpha < 0.3);
    assert.ok(fill.path.every(p => p.x < 400 && Number.isFinite(p.y)));
    assert.equal(fill.path.filter(p => p.move).length, 2);
  }
  const [first, second] = recorder.fills;
  const check = (path: RecordingContext["path"], expected: number[]) =>
    expected.forEach((price, i) => near(yToPrice(path[i].y, scale.plot, scale), price));
  check(first.path, [3, 9, 6, 8, 12, 14, 11, 9]);
  check(second.path, [12, 13, 14, 10, 9, 8, 16, 12]);
  assert.equal(recorder.stack.length, 0);
});

test("Donchian and Keltner shade only their outer lines while VWMA stays unfilled", async t => {
  const { context, recorder, paintIndicators } = await fixture(t);
  const mid = [4, 5, 6], upper = [6, 7, 8], lower = [2, 3, 4];
  const overlays = [study("VWMA", mid), study("DC", mid, upper, lower), study("KC", mid, upper, lower)];
  paintIndicators(context, scale, { start: 0, count: 3 }, overlays, [], true, 72);
  assert.equal(recorder.strokes.length, 7);
  assert.equal(recorder.fills.length, 2);
  for (const { path } of recorder.fills) {
    near(path[0].y, priceToY(upper[0], scale.plot, scale));
    near(path.at(-1)!.y, priceToY(lower[0], scale.plot, scale));
  }
});

test("Bollinger fills break at missing bars and follow clipped log-price projections with future space", async t => {
  const { paintIndicators, recorder, context } = await fixture(t);
  const values = [NaN, 5, 10, NaN, 20, 40];
  const bb = study("BB", values, values.map(n => n * 2), values.map(n => n / 2));
  const hidden = { ...bb, item: { ...bb.item, hidden: true } };
  paintIndicators(context, scale, { start: 0, count: 8 }, [hidden, bb], [], true, 72);
  assert.deepEqual(recorder.clips, [[0, 0, 480, 240]]);
  assert.deepEqual(recorder.strokes.map(stroke => stroke.color), bb.item.colors);
  assert.equal(recorder.fills.length, 1);
  const fill = recorder.fills[0];
  assert.ok(fill.alpha > 0 && fill.alpha < 0.2);
  assert.equal(fill.path.filter(point => point.move).length, 2);
  const line = recorder.strokes[0].path;
  assert.equal(line.filter(point => point.move).length, 2);
  assert.ok(line.every(({ x, y }) => x >= 90 && x < 360 && Number.isFinite(y)));
  near(line.at(-1)!.y, priceToY(40, scale.plot, scale));
  assert.equal(recorder.stack.length, 0);
});

for (const kind of ["RSI", "STOCH", "STOCHRSI"] as const) {
  test(`${kind} reserves legend space and fits coincident tags and references in a short pane`, async t => {
    const { context, recorder, paintIndicators, root } = await fixture(t);
    root.dataset.theme = "light";
    const series = study(kind, [NaN, 50], [NaN, 50]);
    const pane = { top: 240, height: 44, series };
    const [range] = paintIndicators(context, scale, { start: 0, count: 2 }, [], [pane], false, 72);
    near(priceToY(100, range, range), 260);
    near(priceToY(0, range, range), 279);
    const refs = recorder.strokes.find(s => s.color === "light--chart-muted")!;
    assert.equal(refs.path.length, kind === "RSI" ? 6 : 4);
    const [band, first, second] = recorder.rectangles;
    assert.ok(band.alpha > 0 && band.alpha < 0.2);
    near(yToPrice(band.y, range, range), kind === "RSI" ? 70 : 80);
    near(yToPrice(band.y + band.height, range, range), kind === "RSI" ? 30 : 20);
    assert.ok(first.y >= pane.top && first.y + first.height <= second.y && second.y + second.height <= 284);
    assert.deepEqual(recorder.labels.map(label => label.text), ["50.00", "50.00"]);
    assert.equal(recorder.stack.length, 0);
  });
}

test("KDJ includes J excursions and CCI preserves ±100 references on a signed scale", async t => {
  const { context, recorder, paintIndicators } = await fixture(t);
  const kdj = study("KDJ", [12, 80], [30, 60], [-24, 120]);
  const cci = study("CCI", [-227, 28]);
  const panes = [kdj, cci].map((series, i) => ({ top: 240 + i * 130, height: 130, series }));
  const [first, second] = paintIndicators(context, scale, { start: 0, count: 2 }, [], panes, false, 72);
  assert.ok(first.low < -24 && first.high > 120);
  assert.ok(second.low < -227 && second.high > 100);
  const bands = recorder.rectangles.filter(rect => rect.x < 480);
  assert.equal(bands.length, 2);
  near(yToPrice(bands[0].y, first, first), 80);
  near(yToPrice(bands[0].y + bands[0].height, first, first), 20);
  near(yToPrice(bands[1].y, second, second), 100);
  near(yToPrice(bands[1].y + bands[1].height, second, second), -100);
  const levels = recorder.strokes.filter(s => s.color.endsWith("--chart-muted"));
  assert.deepEqual(levels.map(s => s.path.length), [4, 6]);
});

test("WR spans negative percentages, DMI spans 0 to 100, and ROC includes a zero guide", async t => {
  const { context, recorder, paintIndicators } = await fixture(t);
  const panes = [study("WR", [-70, -50]), study("DMI", [20, 55], [40, 60], [30, 10]), study("ROC", [-3, -1])]
    .map((series, i) => ({ top: 240 + i * 150, height: 150, series }));
  const [wr, dmi, roc] = paintIndicators(context, scale, { start: 0, count: 2 }, [], panes, true, 72);
  near(priceToY(0, wr, wr), wr.top + 20);
  near(priceToY(-100, wr, wr), wr.top + wr.height - 5);
  near(priceToY(100, dmi, dmi), dmi.top + 20);
  near(priceToY(0, dmi, dmi), dmi.top + dmi.height - 5);
  near(priceToY(0, roc, roc), roc.top + 20);
  const [band] = recorder.rectangles.filter(rect => rect.x < 480);
  near(yToPrice(band.y, wr, wr), -20);
  near(yToPrice(band.y + band.height, wr, wr), -80);
  const levels = recorder.strokes.filter(s => s.color.endsWith("--chart-muted"));
  assert.deepEqual(levels.map(s => s.path.length), [4, 2, 2]);
  assert.ok(recorder.labels.some(label => label.text === "−1.00%"));
});

test("OBV keeps an entirely negative viewport readable independently of zero", async t => {
  const { context, recorder, paintIndicators } = await fixture(t);
  const series = study("OBV", [-9_200_000, -9_120_000, -9_000_000]);
  const pane = { top: 240, height: 210, series };
  const [range] = paintIndicators(context, scale, { start: 0, count: 3 }, [], [pane], true, 72);
  assert.ok(range.low < -9_200_000 && range.high > -9_000_000 && range.high < -8_900_000);
  assert.ok(recorder.labels.length > 2);
  for (const label of recorder.labels) assert.match(label.text, /^−[\d.]+M$/);
  assert.deepEqual(recorder.rectangles.map(r => r.color), series.item.colors);
});

test("MACD draws all four histogram colors around the zero pixel with a linear scale independent of price", async t => {
  const { context, recorder, paintIndicators } = await fixture(t);
  const values = [0, 4, 2, -4, -2];
  const series = study("MACD", values, values.map(() => 0), values);
  const [range] = paintIndicators(context, scale, { start: 0, count: 5 }, [], [{ top: 240, height: 140, series }], true, 72);
  const bars = recorder.rectangles.filter(rect => rect.x < 480);
  assert.deepEqual(bars.map(bar => bar.color), ["#26a69a", "#b2dfdb", "#ff5252", "#ffcdd2"]);
  const baseline = Math.round(priceToY(0, range, range) * 1.5) / 1.5;
  bars.forEach(({ x, y, width, height }, i) => {
    near(x * 1.25, Math.round(x * 1.25));
    near(width * 1.25, Math.round(width * 1.25));
    near(i < 2 ? y + height : y, baseline);
  });
  assert.ok(range.low < -4 && range.high > 4);
  assert.ok(recorder.labels.some(label => label.text === "−2.00"));
});

test("pane scaling excludes offscreen extremes and warm-up history never creates a value tag", async t => {
  const { context, recorder, paintIndicators } = await fixture(t);
  const samples = Array.from({ length: 24 }, (_, i) => i < 12 ? 3 : 800);
  const panes = [study("ATR", samples), study("ATR", samples.map(() => NaN))]
    .map((series, i) => ({ top: 240 + i * 120, height: 120, series }));
  const [active, warming] = paintIndicators(context, scale, { start: 0, count: 12 }, [], panes, true, 72);
  assert.ok(active.low < 3 && active.high > 3 && active.high < 4);
  assert.ok(Number.isFinite(warming.low) && warming.high > warming.low);
  assert.equal(recorder.rectangles.length, 1);
  assert.ok(recorder.rectangles[0].y < warming.top);
  assert.equal(recorder.labels.some(label => /NaN|Infinity/.test(label.text)), false);
});
