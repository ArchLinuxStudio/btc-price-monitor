import assert from "node:assert/strict";
import test from "node:test";
import type { ChartScale } from "../src/chart-canvas.ts";
import { paintPractice } from "../src/chart-practice-painter.ts";
import type { PracticePosition, PracticeState, PracticeTrade } from "../src/chart-practice-types.ts";
import { priceToY } from "../src/chart-price-scale.ts";

const scale: ChartScale = {
  plot: { left: 10, top: 4, width: 500, height: 300 }, mode: "linear", low: 50, high: 150, ticks: [],
};
const view = { start: 5, count: 20 };
const long: PracticePosition = {
  entry: 100, entryIndex: 9, entryTime: 9, side: "long", quantity: 1, entryFee: 0, feePercent: 0,
};
const trade: PracticeTrade = { ...long, exit: 120, exitIndex: 15, exitTime: 15, exitFee: 0, net: 20, reason: "close" };
const empty: PracticeState = { trades: [], position: null, realized: 0, floating: 0, canUndo: false };

class Recorder {
  depth = 0;
  path: number[][] = [];
  clipPath: number[][] = [];
  lines: { path: number[][]; width: number; alpha: number }[] = [];
  marks: number[][][] = [];
  fillStyle = "";
  backgrounds: string[] = [];
  labels: { text: string; x: number; y: number }[] = [];
  globalAlpha = 1;
  lineWidth = 1;
  save() { this.depth++; }
  restore() { this.depth--; }
  beginPath() { this.path = []; }
  rect(...coords: number[]) { this.path.push(coords); }
  clip() { this.clipPath = this.path; }
  moveTo(...coords: number[]) { this.path.push(coords); }
  lineTo(...coords: number[]) { this.path.push(coords); }
  closePath() {}
  setLineDash() {}
  stroke() {
    if (this.path.length === 2) this.lines.push({ path: this.path, width: this.lineWidth, alpha: this.globalAlpha });
  }
  fill() { this.marks.push(this.path); }
  fillRect(_x: number, _y: number, width: number) {
    if (width > 2) this.backgrounds.push(this.fillStyle);
  }
  measureText(text: string) { return { width: text.length * 7 }; }
  fillText(text: string, x: number, y: number) { this.labels.push({ text, x, y }); }
}

function draw(state: Partial<PracticeState>, options: Partial<Parameters<typeof paintPractice>[4]> = {},
  range: ChartScale = scale, viewport = view) {
  const ctx = new Recorder();
  paintPractice(ctx as unknown as CanvasRenderingContext2D, range, viewport, { ...empty, ...state },
    { colors: { light: false, background: "#131313" }, rightInset: 0, legend: { width: 0, height: 0 }, ...options });
  assert.equal(ctx.depth, 0);
  return ctx;
}

test("practice entry and protective labels use the supplied canvas background in both themes", () => {
  for (const colors of [{ light: false, background: "#131313" }, { light: true, background: "#ffffff" }]) {
    const { backgrounds } = draw({ position: { ...long, stop: 80, target: 120 } }, { colors });
    assert.deepEqual(backgrounds, Array(3).fill(colors.background));
  }
});

test("long and short entry arrows point toward the fill, with a diamond at the actual exit", () => {
  const { lines, marks } = draw({ trades: [trade] });
  assert.deepEqual(lines[0].path, [[122.5, 154], [272.5, 94]]);
  assert.equal(marks.length, 2);
  assert.equal(marks[0][0][0], 122.5);
  assert.ok(marks[0][0][1] < marks[0][1][1]);
  assert.equal(marks[1].length, 4);
  assert.deepEqual(marks[1][1], [276, 94]);
  const short = draw({ position: { ...long, side: "short" } });
  assert.ok(short.marks[0][0][1] > short.marks[0][1][1]);
  assert.equal(short.labels[0].text, "空仓 100.00");
});

test("lines for entry, stop and target follow log geometry and relative scales without changing the viewport", () => {
  const state = { position: { ...long, stop: 80, target: 120 } };
  const range = { ...scale, mode: "log" as const };
  const { lines, labels } = draw(state, { digits: 5 }, range);
  assert.deepEqual(lines.map(l => l.path[0][1]), [100, 80, 120].map(price => priceToY(price, range.plot, range)));
  assert.deepEqual(labels.map(l => l.text), ["多仓 100.00000", "止损 80.00000", "止盈 120.00000"]);
  const relative = draw(state, {}, { ...scale, relative: { kind: "percent", base: 100, digits: 2 } });
  assert.deepEqual(relative.labels.map(l => l.text), ["多仓 0.00%", "止损 −20.00%", "止盈 +20.00%"]);
  assert.deepEqual(view, { start: 5, count: 20 });
});

test("a selected trade has priority even when fills share an index in a reversal", () => {
  const reversal = { ...trade, reason: "reverse" as const };
  const next: PracticeTrade = {
    ...trade, entryIndex: 15, entry: 120, side: "short", exitIndex: 18, exit: 123, reason: "stop", net: -3,
  };
  const { lines, labels, marks } = draw({ trades: [reversal, next] }, { selected: 0 });
  assert.equal(lines.length, 2);
  assert.ok(lines[1].width > lines[0].width && lines[1].alpha > lines[0].alpha);
  assert.deepEqual(labels.map(l => l.text), ["开多 100.00", "反手 120.00"]);
  assert.equal(marks.length, 4);
  assert.equal(marks[0][0][0], marks[3][0][0]);
  assert.equal(marks[0].length, 7);
  assert.equal(marks[3].length, 4);
  const away = { ...trade, entryIndex: 25, exitIndex: 28 };
  const panned = draw({ trades: [trade, away] }, { selected: 1 });
  assert.deepEqual(panned.lines, draw({ trades: [trade] }).lines);
});

test("the floating sidebar clips the overlay without shifting times and labels clear the legend", () => {
  const opts = { rightInset: 300, legend: { width: 105, height: 80 } };
  const partial = draw({ trades: [trade] }, opts);
  assert.deepEqual(partial.clipPath, [[10, 4, 200, 300]]);
  assert.equal(partial.lines[0].path[0][0], 122.5);
  assert.equal(partial.marks.length, 1);
  const { labels } = draw({ position: { ...long, entry: 140, target: 140.1, stop: 139.9 } }, opts);
  assert.ok(labels.length >= 1);
  for (const { text, x } of labels) {
    assert.ok(x > opts.legend.width && x + text.length * 7 <= 210);
  }
  const close = draw({ position: { ...long, stop: 99.8, target: 100.1 } });
  assert.equal(close.labels.length, 3);
  for (let i = 0; i < 3; i++) {
    const a = close.labels[i];
    for (const b of close.labels.slice(i + 1)) {
      assert.ok(a.x + a.text.length * 7 < b.x || b.x + b.text.length * 7 < a.x);
    }
  }
});

test("zoomed-out marks thin out while the selected interval and crossing trades stay visible", () => {
  const trades = Array.from({ length: 480 }, (_, i) => ({
    ...trade, entryIndex: i * 2, exitIndex: i * 2 + 1,
  }));
  const dense = draw({ trades }, { selected: 222 }, scale, { start: 0, count: 1000 });
  assert.ok(dense.marks.length < 130);
  assert.equal(dense.lines.at(-1)?.width, 2);
  assert.equal(dense.labels.length, 2);
  const crossing = draw({ trades: [{ ...trade, entryIndex: 1, exitIndex: 40 }] });
  assert.equal(crossing.lines.length, 1);
  assert.equal(crossing.marks.length, 0);
});

test("empty, offscreen, obscured and invalid logarithmic prices produce no marks or labels", () => {
  const history = { trades: [trade] };
  for (const ctx of [draw({}), draw(history, { rightInset: 500 }), draw(history, {}, scale, { start: 20, count: 5 }),
    draw(history, {}, scale, { start: 0, count: 5 }), draw({ position: { ...long, entry: 250 } }),
    draw({ position: { ...long, entry: -2 } }, {}, { ...scale, mode: "log" })]) {
    assert.equal(ctx.lines.length + ctx.labels.length + ctx.marks.length, 0);
  }
});
