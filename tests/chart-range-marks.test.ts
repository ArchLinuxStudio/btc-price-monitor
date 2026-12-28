import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ChartScale } from "../src/chart-canvas.ts";
import { paintRangeMarks } from "../src/chart-range-marks.ts";

const scale: ChartScale = {
  plot: { left: 8, top: 4, width: 480, height: 300 },
  low: 1, high: 101, mode: "linear", ticks: [],
};

function bars() {
  return Array.from({ length: 16 }, (_, i) => ({
    openTime: i * i * 60_000, open: 51, close: 54, high: 64, low: 37, volume: 1,
  }));
}

function fixture(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true, value: () => ({ getPropertyValue: (name: string) => name }),
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "getComputedStyle", previous);
    else Reflect.deleteProperty(globalThis, "getComputedStyle");
  });
  const labels: { text: string; left: number; row: number; color: string }[] = [];
  const leaders: { path: number[][]; color: string }[] = [];
  let path: number[][] = [];
  const context = {
    strokeStyle: "", fillStyle: "",
    save() {}, restore() {}, setLineDash() {}, strokeText() {},
    getTransform: () => ({ a: 1.25, d: 1.25 }),
    measureText: (text: string) => ({ width: text.length * 7 }),
    beginPath() { path = []; },
    moveTo(x: number, y: number) { path.push([x, y]); },
    lineTo(x: number, y: number) { path.push([x, y]); },
    stroke() { leaders.push({ path, color: this.strokeStyle }); },
    fillText(text: string, left: number, row: number) { labels.push({ text, left, row, color: this.fillStyle }); },
  };
  return { context: context as unknown as CanvasRenderingContext2D, labels, leaders };
}

test("visible wick extremes choose the latest tie, skip clipped centers and fit labels against both edges", t => {
  const { context, labels, leaders } = fixture(t);
  const data = bars();
  data[0].high = data[14].high = 99;
  data[1].low = data[14].low = 2;
  data[2].low = 16;
  data[4].high = data[12].high = 81;
  paintRangeMarks(context, scale, { start: 1.75, count: 12 }, data, [{ right: 488, bottom: 64 }], 3);
  assert.deepEqual(labels.map(label => label.text), ["高 81.000", "低 16.000"]);
  assert.deepEqual(leaders.map(l => l.color), ["--value-up", "--value-down"]);
  assert.deepEqual(leaders.map(l => l.path[0]), [[438, 64], [38, 259]]);
  assert.ok(labels[0].left < 438 && labels[1].left > 38);
  assert.ok(labels.every(label => label.row > 70 && label.row < 256 && label.color === "--legend-ink"));
});

test("log scale and future margin keep the anchor over the last real candle and respect manual clipping", t => {
  const { context, labels, leaders } = fixture(t);
  const data = bars();
  data[15].high = 100;
  data[15].low = 1;
  const viewport = { start: 7, count: 12 };
  paintRangeMarks(context, { ...scale, mode: "log", low: 10, high: 1000 }, viewport, data, [], 2);
  assert.deepEqual(labels.map(label => label.text), ["高 100.00"]);
  const [x, y] = leaders[0].path[0];
  assert.equal(x, 348.4);
  assert.ok(Math.abs(y - 154) < 1e-8);
});

test("flat, empty, very short and legend-filled plots omit range marks", t => {
  const { context, labels } = fixture(t);
  const viewport = { start: 0, count: 12 };
  paintRangeMarks(context, scale, viewport, [], []);
  paintRangeMarks(context, scale, viewport, bars().map(c => ({ ...c, high: 51, low: 51, close: 51 })), []);
  paintRangeMarks(context, scale, viewport, bars(), [{ right: 488, bottom: 240 }]);
  paintRangeMarks(context, { ...scale, plot: { ...scale.plot, height: 95 } }, viewport, bars(), []);
  assert.equal(labels.length, 0);
});

test("a tall left-hand legend keeps room for the high near the opposite edge", t => {
  const { context, labels } = fixture(t);
  const data = bars();
  data[10].high = 84;
  paintRangeMarks(context, scale, { start: 0, count: 12 }, data, [{ right: 170, bottom: 125 }], 2);
  assert.equal(labels[0].text, "高 84.00");
  assert.ok(labels[0].left > 170 && labels[0].row < 125);
});
