import test from "node:test";
import assert from "node:assert/strict";
import { magnetAnchor, snapDrawingAnchor } from "../src/chart-drawing-snap.ts";
import { projectDrawingAnchor, type DrawingView } from "../src/chart-drawings.ts";

const hour = 3_600_000;
const start = Date.UTC(2026, 10, 19);
const at = (hours: number, price: number) => ({ time: start + hours * hour, price });
const view: DrawingView = {
  candles: Array.from({ length: 12 }, (_, i) => ({ openTime: start + i * hour })),
  intervalMs: hour, viewport: { start: 0, count: 12 },
  plot: { left: 15, top: 20, width: 240, height: 200 }, low: 100, high: 300,
};

test("magnet attaches to each observed OHLC value with an eight CSS pixel weak radius", () => {
  const bar = { openTime: start, open: 200, high: 270, low: 118, close: 242.123456 };
  const series = { ...view, candles: [bar] };
  for (const price of [bar.open, bar.high, bar.low, bar.close]) {
    const point = projectDrawingAnchor(at(0, price), series);
    const near = { ...point, y: point.y + 8 };
    const far = { ...point, y: point.y + 9 };
    assert.equal(magnetAnchor(point, series, "off"), null);
    assert.deepEqual(magnetAnchor(near, series, "weak"), at(0, price));
    assert.equal(magnetAnchor(far, series, "weak"), null);
    assert.deepEqual(magnetAnchor(far, series, "strong"), at(0, price));
  }
  assert.deepEqual(magnetAnchor({ x: 25, y: 60 }, view, "strong"), null);
});

test("strong magnet uses visible log distances across market gaps, never blank or future columns", () => {
  const bar = { openTime: start, open: 100, high: 1000, low: 0, close: 2500 };
  const series: DrawingView = {
    ...view, mode: "log", low: 10, high: 1100, viewport: { start: -1, count: 12 },
    candles: [bar, { ...bar, openTime: at(58, 0).time }],
  };
  // 400 is closer to 100 arithmetically but closer to 1000 on this log scale.
  const p = projectDrawingAnchor(at(58, 400), series);
  assert.deepEqual(magnetAnchor(p, series, "strong"), at(58, 1000));
  assert.equal(magnetAnchor({ ...p, x: p.x - 40 }, series, "strong"), null);
  assert.equal(magnetAnchor({ ...p, x: p.x + 20 }, series, "strong"), null);
  assert.equal(magnetAnchor(p, { ...series, low: 200, high: 800 }, "strong"), null);
});

test("axis snapping uses the 22.5 degree boundaries and keeps exact prices and timestamps", () => {
  const fixed = at(5.25, 200.0000001);
  for (const direction of [-1, 1]) {
    const far = 5 + direction * 4;
    assert.deepEqual(snapDrawingAnchor(fixed, at(far, 233), view), at(far, fixed.price));
    assert.deepEqual(snapDrawingAnchor(fixed, at(far, 167), view), at(far, fixed.price));
    const near = 5 + direction;
    assert.deepEqual(snapDrawingAnchor(fixed, at(near, 249), view), at(5.25, 249));
    assert.deepEqual(snapDrawingAnchor(fixed, at(near, 151), view), at(5.25, 151));
  }
  assert.deepEqual(snapDrawingAnchor(fixed, fixed, view), fixed);
});

test("all four diagonal directions preserve the pointed column and use equal pixel distances", () => {
  const fixed = at(5, 200);
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      const far = 5 + x * 4;
      assert.deepEqual(snapDrawingAnchor(fixed, at(far, 200 + y * 34), view), at(far, 200 + y * 80));
      const near = 5 + x;
      assert.deepEqual(snapDrawingAnchor(fixed, at(near, 200 + y * 48), view), at(near, 200 + y * 20));
    }
  }
});

test("diagonal projection follows the visible logarithmic scale at fractional zoom", () => {
  const log: DrawingView = {
    ...view, viewport: { start: 0.25, count: 10.5 }, mode: "log", low: 1, high: 10000,
  };
  const fixed = at(5, 100);
  for (const price of [10, 1000]) {
    const target = at(8, price);
    const snapped = snapDrawingAnchor(fixed, target, log);
    const a = projectDrawingAnchor(fixed, log), b = projectDrawingAnchor(snapped, log);
    assert.equal(snapped.time, target.time);
    assert.ok(Math.abs(Math.abs(b.y - a.y) - Math.abs(b.x - a.x)) < 1e-8);
    assert.equal(Math.sign(snapped.price - fixed.price), Math.sign(price - fixed.price));
  }
});

test("continuous shape endpoints use their fractional column offset, even when clipping to the plot", () => {
  const fixed = at(5.25, 200);
  assert.deepEqual(snapDrawingAnchor(fixed, at(5.75, 212), view, true), at(5.75, 210));
  assert.deepEqual(snapDrawingAnchor(fixed, at(8, 207), view, true), at(8, 200));
  assert.deepEqual(snapDrawingAnchor(at(5.25, 285), at(6.25, 300), view, true), at(6, 300));
});

test("diagonals use exchange candle spacing across gaps and into future chart slots", () => {
  const sparse = { ...view, candles: [0, 1, 58, 59].map(i => ({ openTime: at(i, 0).time })) };
  assert.deepEqual(snapDrawingAnchor(at(1, 200), at(58, 228), sparse), at(58, 220));
  assert.deepEqual(snapDrawingAnchor(at(58, 200), at(62, 250), sparse), at(62, 280));
  assert.deepEqual(snapDrawingAnchor(at(0, 262), at(59, 291), sparse), at(1, 282));
  assert.deepEqual(snapDrawingAnchor(at(59, 236), at(63, 289), sparse), at(62, 296));
});

test("a diagonal retreats to an in-bounds column or falls back to a distinct horizontal endpoint", () => {
  assert.deepEqual(snapDrawingAnchor(at(5, 236), at(9, 289), view), at(8, 296));
  assert.deepEqual(snapDrawingAnchor(at(5, 162), at(1, 105), view), at(2, 102));
  assert.deepEqual(snapDrawingAnchor(at(5, 285), at(6, 300), view), at(6, 285));
  assert.deepEqual(snapDrawingAnchor(at(5, 240), at(9, 295), view), at(8, 300));
});

test("an offscreen or unprojectable opposite endpoint cannot move the handle out of the plot", () => {
  const target = at(0, 200);
  assert.deepEqual(snapDrawingAnchor(at(-1, 100), target, view), target);
  assert.deepEqual(snapDrawingAnchor(at(10, 305), at(0, 293), view), at(0, 293));
  assert.deepEqual(snapDrawingAnchor(at(5, 0), target, { ...view, mode: "log" }), target);
  assert.deepEqual(snapDrawingAnchor(at(5, 100), target, { ...view, candles: [] }), target);
  assert.deepEqual(snapDrawingAnchor(target, at(2, NaN), view), target);
  assert.deepEqual(snapDrawingAnchor(target, at(Infinity, 200), view), target);
});
