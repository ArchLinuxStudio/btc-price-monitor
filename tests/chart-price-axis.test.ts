import test from "node:test";
import assert from "node:assert/strict";

import { chartPriceTicks, formatAxisPrice, formatScaleLabel, relativeAxis, scalePriceTicks } from "../src/chart-price-axis.ts";
import { visibleCloses } from "../src/chart-guides.ts";
import { autoPriceRange, panPriceRange, priceToY, yToPrice, zoomPriceRange } from "../src/chart-price-scale.ts";

test("forex axis and crosshair keep quote precision and distinguish ticks at high zoom", () => {
  assert.equal(formatAxisPrice(1.08123, { low: 1, high: 1.2 }, 600, 5), "1.08123");
  assert.equal(formatAxisPrice(154.003, { low: 130, high: 165 }, 600, 3), "154.003");
  const zoom = { low: 1.08001, high: 1.08002 };
  const ticks = chartPriceTicks(zoom.low, zoom.high, 600);
  assert.ok(ticks.length > 2);
  assert.equal(new Set(ticks.map(tick => formatAxisPrice(tick, zoom, 600, 5))).size, ticks.length);
});

const plot = { top: 10, height: 600 };

test("percentage and indexed scales use the first visible close and maintain the same raw price projection", () => {
  const range = { low: 60, high: 100 };
  const percent = { ...range, relative: relativeAxis("percent", 80, range, 300) };
  const indexed = { ...range, relative: relativeAxis("indexed", 80, range, 300) };
  assert.deepEqual([60, 80, 90].map(value => formatScaleLabel(value, percent, 300)), ["−25.00%", "0.00%", "+12.50%"]);
  assert.deepEqual([60, 80, 90].map(value => formatScaleLabel(value, indexed, 300)), ["75.00", "100.00", "112.50"]);
  for (const scale of [percent, indexed]) {
    const ticks = scalePriceTicks(scale, 300);
    assert.ok(ticks.includes(80));
    assertVisibleTicks(ticks, 60, 100);
    for (const price of ticks) near(yToPrice(priceToY(price, plot, scale), plot, range), price);
    assert.equal(formatAxisPrice(90, scale, 300), formatAxisPrice(90, range, 300));
  }
  assert.equal(relativeAxis("percent", 80, { ...range, mode: "log" }, 300), undefined);
  for (const invalid of [0, -1, NaN, Infinity]) assert.equal(relativeAxis("indexed", invalid, range, 300), undefined);
});

test("relative ticks stay distinct for small FX moves and windows entirely below the base", () => {
  for (const [low, high, base] of [[7.12341, 7.12343, 7.12342], [40, 65, 100], [2e-9, 7e-9, 5e-9]]) {
    for (const kind of ["percent", "indexed"] as const) {
      const range = { low, high, relative: relativeAxis(kind, base, { low, high }, 600) };
      const ticks = scalePriceTicks(range, 600);
      assert.ok(ticks.length > 6);
      assertVisibleTicks(ticks, low, high);
      const labels = ticks.map(tick => formatScaleLabel(tick, range, 600, 5));
      assert.equal(new Set(labels).size, ticks.length);
      if (kind === "percent" && high < base) assert.ok(labels.every(label => label.startsWith("−")));
    }
  }
});

test("visible mean ignores blank slots, clipped centers and unrevealed bars, separating reference data", () => {
  const bars = [8, 12, 100, 120, 500].map((close, i) => ({
    openTime: i * 60_000, open: close, high: close, low: close, close,
    reference: i < 2 ? true as const : undefined,
  }));
  assert.deepEqual(visibleCloses(bars, { start: 0.6, count: 3 }, true), {
    base: bars[1], mean: { price: 110, reference: false, mixed: true },
  });
  assert.deepEqual(visibleCloses(bars, { start: -4, count: 6 }, true), {
    base: bars[0], mean: { price: 10, reference: true, mixed: false },
  });
  assert.deepEqual(visibleCloses(bars.slice(0, 3), { start: 2, count: 3 }, true), {
    base: bars[2], mean: { price: 100, reference: false, mixed: false },
  });
  assert.equal(visibleCloses(bars, { start: 2, count: 2 }, false).mean, undefined);
});

function near(value: number, expected: number): void {
  assert.ok(Math.abs(value - expected) <= 1e-10 * Math.max(1, Math.abs(expected)), `${value} should equal ${expected}`);
}

test("log scale preserves price ratios, round trips and the geometric zoom center", () => {
  const range = { low: 1, high: 10_000, mode: "log" } as const;
  for (const [price, y] of [[1, 610], [10, 460], [100, 310], [1_000, 160], [10_000, 10]]) {
    near(priceToY(price, plot, range), y);
    near(yToPrice(y, plot, range), price);
  }
  const narrower = zoomPriceRange(range, 0.5);
  near(narrower.low, 10);
  near(narrower.high, 1_000);
  near(priceToY(100, plot, narrower), 310);
  const moved = panPriceRange(range, 150, 600);
  near(priceToY(100, plot, moved), priceToY(100, plot, range) + 150);
  near(moved.high / moved.low, range.high / range.low);
});

test("linear drag zoom keeps the midpoint and both linear gestures respect zero", () => {
  const range = { low: 100, high: 200, mode: "linear" } as const;
  assert.deepEqual(zoomPriceRange(range, 0.5), { low: 125, high: 175, mode: "linear" });
  assert.deepEqual(zoomPriceRange(range, 4), { low: 0, high: 400, mode: "linear" });
  assert.deepEqual(panPriceRange(range, -2_000, 600), { low: 0, high: 100, mode: "linear" });
  assert.deepEqual(panPriceRange(range, 600, 600), { low: 200, high: 300, mode: "linear" });
});

test("automatic range pads in active scale units, including flat and tiny prices", () => {
  assert.deepEqual(autoPriceRange(100, 200, "linear"), { low: 94, high: 206, mode: "linear" });
  const padded = autoPriceRange(0.01, 100_000, "log");
  near(priceToY(100_000, plot, padded) - plot.top, plot.top + plot.height - priceToY(0.01, plot, padded));
  for (const price of [0.000000000001, 1, 10_000, Number.MIN_VALUE, Number.MAX_VALUE]) {
    for (const mode of ["linear", "log"] as const) {
      const { low, high } = autoPriceRange(price, price, mode);
      assert.ok(Number.isFinite(low) && Number.isFinite(high) && low < high && low <= price && high >= price);
      if (mode === "log") assert.ok(low > 0);
    }
  }
});

test("log grid prices are bounded, readable, and spaced in screen pixels across decades", () => {
  assert.deepEqual(chartPriceTicks(1, 100_000, 320, "log"), [100000, 30000, 10000, 3000, 1000, 300, 100, 30, 10, 3, 1]);
  assert.ok(chartPriceTicks(100, 210, 640, "log").length >= 5);
  assert.deepEqual(chartPriceTicks(0, 100, 320, "log"), []);
  for (const [low, high] of [[0.1, 0.19], [7, 700], [1e-20, 5e19], [Number.MIN_VALUE, Number.MAX_VALUE]]) {
    const range = { low, high, mode: "log" } as const;
    const ticks = chartPriceTicks(low, high, plot.height, "log");
    assert.ok(ticks.length > 0);
    assertVisibleTicks(ticks, low, high);
    for (let i = 1; i < ticks.length; i++) {
      assert.ok(priceToY(ticks[i], plot, range) - priceToY(ticks[i - 1], plot, range) >= 29.99);
    }
  }
});

test("narrow logarithmic and linear windows retain distinct neighboring price labels", () => {
  assert.equal(formatAxisPrice(0), "0.00");
  for (const mode of ["linear", "log"] as const) {
    const range = { low: 1000, high: 1000.00001, mode };
    const ticks = chartPriceTicks(range.low, range.high, 640, mode);
    assert.ok(ticks.length > 2);
    assert.equal(new Set(ticks.map(tick => formatAxisPrice(tick, range, 640))).size, ticks.length);
  }
});

function assertVisibleTicks(ticks: readonly number[], low: number, high: number): void {
  assert.ok(ticks.length <= 256, "price labels stay bounded on arbitrarily tall plots");
  for (const [index, price] of ticks.entries()) {
    assert.ok(Number.isFinite(price) && price > 0 && price >= low && price <= high);
    if (index > 0) assert.ok(price < ticks[index - 1], "ticks are unique and descend");
  }
}

test("BTC grid uses readable round prices without expanding the visible scale", () => {
  const ticks = chartPriceTicks(63_240, 64_860, 480);
  assert.deepEqual(ticks, Array.from({ length: 16 }, (_, i) => 64_800 - i * 100));
  assertVisibleTicks(ticks, 63_240, 64_860);
});

test("the main chart grid follows the reference's round price steps and adapts to short plots", () => {
  const range = { low: 43_000, high: 52_700 };
  const ticks = scalePriceTicks(range, 816);
  assert.deepEqual(ticks, Array.from({ length: 10 }, (_, i) => 52_000 - i * 1_000));
  const panned = scalePriceTicks({ low: 43_100, high: 52_800 }, 816);
  assert.deepEqual(panned, ticks.slice(0, -1));
  assert.deepEqual(scalePriceTicks(range, 270), chartPriceTicks(range.low, range.high, 270));
  assert.ok(scalePriceTicks(range, 1600).length > ticks.length);
});

test("compact density uses the available height and keeps round prices fixed while panning", () => {
  const ticks = chartPriceTicks(60_000, 85_000, 790);
  assert.equal(ticks.length, 26);
  assert.equal(ticks[0] - ticks[1], 1_000);
  const panned = chartPriceTicks(60_400, 85_400, 790);
  assert.deepEqual(panned, ticks.slice(0, -1));
  assert.equal(formatAxisPrice(0.12, { low: 0.1, high: 0.15 }, 790), "0.1200");
  const large = { low: 1e100, high: 1.01e100 };
  const formatted = chartPriceTicks(large.low, large.high, 790).map(tick => formatAxisPrice(tick, large, 790));
  assert.equal(new Set(formatted).size, formatted.length);
  assert.ok(formatted.every(label => label.includes("e+100") && label.length < 16));
});

test("a taller chart adds grid rows while retaining readable spacing", () => {
  const low = 60_000;
  const high = 66_000;
  const short = chartPriceTicks(low, high, 180);
  const tall = chartPriceTicks(low, high, 640);
  assert.ok(tall.length > short.length);
  for (const [ticks, height] of [[short, 180], [tall, 640]] as const) {
    assertVisibleTicks(ticks, low, high);
    assert.ok((ticks[0] - ticks[1]) / (high - low) * height >= 24);
  }
});

test("fractional boundary prices remain included without binary rounding noise", () => {
  assert.deepEqual(chartPriceTicks(0.1, 0.3, 72), [0.3, 0.2, 0.1]);
  assert.deepEqual(chartPriceTicks(0, 1, 256), [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1]);
});

test("tiny crypto prices retain distinct decimal ticks below 1e-8", () => {
  const ticks = chartPriceTicks(8e-12, 1.35e-11, 200);
  assert.deepEqual(ticks, [1.3e-11, 1.2e-11, 1.1e-11, 1e-11, 9e-12, 8e-12]);
  assertVisibleTicks(ticks, 8e-12, 1.35e-11);
});

test("positive labels keep full-scale spacing when padding extends below zero", () => {
  assert.deepEqual(chartPriceTicks(-100, 100, 256), [100, 75, 50, 25]);
  assert.deepEqual(chartPriceTicks(-100, 0, 256), []);
});

test("flat positive ranges provide one usable price and invalid inputs provide none", () => {
  assert.deepEqual(chartPriceTicks(104, 104, 300), [104]);
  for (const [low, high, height] of [
    [2, 1, 300], [0, 0, 300], [-2, -1, 300],
    [1, 2, 0], [1, 2, -100], [1, 2, Number.NaN], [1, 2, Infinity],
    [Number.NaN, 2, 300], [1, Number.NaN, 300], [-Infinity, 2, 300], [1, Infinity, 300],
  ]) assert.deepEqual(chartPriceTicks(low, high, height), []);
});

test("finite extreme and near-flat prices cannot generate infinite or duplicate labels", () => {
  for (const [low, high, height] of [
    [0, Number.MAX_VALUE, 1],
    [0, Number.MAX_VALUE, 1000],
    [-Number.MAX_VALUE, Number.MAX_VALUE, 1000],
    [1e300, 1e300 + 1e285, 500],
    [Number.MAX_VALUE * (1 - 1e-14), Number.MAX_VALUE, 500],
    [Number.MIN_VALUE, 1e-322, 500],
    [Number.MIN_VALUE, Number.MIN_VALUE * 2, 500],
    [1, 2, Number.MAX_VALUE],
  ]) {
    const ticks = chartPriceTicks(low, high, height);
    assertVisibleTicks(ticks, low, high);
    assert.ok(ticks.length > 0, `finite positive range ${low}..${high} has usable labels`);
  }
});
