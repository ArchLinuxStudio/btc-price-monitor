import assert from "node:assert/strict";
import test from "node:test";
import type { Candle } from "../src/candle-intervals.ts";
import { levelPeriod, levelPeriodData, levelPrices, parseLevelOptions, pivotLevels } from "../src/chart-level-model.ts";
import { paintLevels } from "../src/chart-level-painter.ts";
import { priceToY } from "../src/chart-price-scale.ts";

const hour = 3_600_000;
const day = 24 * hour;
const origin = Date.UTC(2026, 11, 28); // Monday
const options = parseLevelOptions(null);
const all = { start: 0, count: 1000 };

function bar(time: number, price = 100): Candle {
  return { open: price, high: price + 5, low: price - 2, close: price + 1, openTime: origin + time };
}

test("level preferences validate storage, keep explicit choices and do not implicitly pin", () => {
  assert.deepEqual(options, { method: "traditional", period: "auto", pivots: true, ohlc: true, pin: false });
  assert.deepEqual(parseLevelOptions({ period: "constructor", method: "__proto__", pivots: 0, ohlc: null, pin: 1 }), options);
  const other = { method: "fibonacci", period: "month", ohlc: false, pivots: false, pin: true };
  assert.deepEqual(parseLevelOptions(other), other);
});

test("automatic periods change at 15 minutes and one day, preserving weekly bars across months", () => {
  assert.equal(levelPeriod("1m", "auto"), "day");
  assert.equal(levelPeriod("15m", "auto"), "day");
  assert.equal(levelPeriod("30m", "auto"), "week");
  assert.equal(levelPeriod("12h", "auto"), "week");
  assert.equal(levelPeriod("1d", "auto"), "month");
  assert.equal(levelPeriod("1d", "day"), "day");
  for (const choice of ["day", "week", "month", "auto"] as const) {
    assert.equal(levelPeriod("1w", choice), "week");
  }
});

test("traditional and Fibonacci pivot calculations use previous HLC and avoid invalid price lines", () => {
  const source = { high: 135, low: 105, close: 111 };
  assert.deepEqual(pivotLevels(source, "traditional"), {
    P: 117, R1: 129, R2: 147, R3: 159, S1: 99, S2: 87, S3: 69,
  });
  const fib = pivotLevels(source, "fibonacci");
  const expected = { P: 117, R1: 128.46, R2: 135.54, R3: 147, S1: 105.54, S2: 98.46, S3: 87 };
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
    assert.ok(Math.abs(fib[key] - expected[key]) < 1e-12, key);
  }
  const same = pivotLevels({ high: 6.65939, low: 6.65939, close: 6.65939 }, "traditional");
  assert.deepEqual(Object.values(same), Array(7).fill(6.65939));
  const data = { time: origin, last: 1, open: 110, previous: { time: origin - day, high: 200, low: 10, close: 30 } };
  const prices = levelPrices(data, options);
  assert.equal(prices.S1, undefined);
  assert.equal(prices.S3, undefined);
  assert.equal(prices.P, 80);
  assert.deepEqual(levelPrices(data, { ...options, pivots: false }), { open: 110, high: 200, low: 10, close: 30 });
  assert.equal(levelPrices(data, { ...options, ohlc: false }).close, undefined);
  assert.deepEqual(levelPrices(null, options), {});
});

test("previous period spans a UTC boundary, skips closed days and ignores current high and low", () => {
  const friday = -3 * day;
  const candles = [bar(friday - day), bar(friday + 13 * hour, 110), bar(friday + 16 * hour, 80),
    bar(friday + 20 * hour), bar(14 * hour, 120), bar(19 * hour, 160)];
  assert.deepEqual(levelPeriodData(candles, all, "day"), {
    time: origin, last: 5, open: 120,
    previous: { time: origin + friday, high: 115, low: 78, close: 101 },
  });
});

test("Monday and month starts roll over independently at the new year", () => {
  const candles = [bar(-27 * day, 90), bar(-7 * day, 109), bar(-day, 80), bar(0, 110), bar(4 * day, 104)];
  const january = levelPeriodData(candles, all, "month");
  assert.deepEqual(january, { time: origin + 4 * day, last: 4, open: 104,
    previous: { time: origin - 27 * day, high: 115, low: 78, close: 111 } });
  const week = levelPeriodData(candles, all, "week");
  assert.deepEqual(week, { time: origin, last: 4, open: 110,
    previous: { time: origin - 7 * day, high: 114, low: 78, close: 81 } });
});

test("truncated history cannot provide the previous range or a false opening price", () => {
  const start = bar(13 * hour);
  assert.equal(levelPeriodData([], all, "day"), null);
  assert.deepEqual(levelPeriodData([start], all, "day"), { time: origin, last: 0, issue: "incomplete" });
  const current = bar(day + 15 * hour);
  assert.deepEqual(levelPeriodData([start, current], all, "day"),
    { time: origin + day, last: 1, open: 100, issue: "partial" });
  assert.equal(levelPeriodData([bar(0), start], all, "day")?.issue, "missing");
  assert.equal(levelPeriodData([bar(0, 123), start, current], all, "day")?.previous?.high, 128);
});

test("prelisting reference history supplies neither current nor previous market levels", () => {
  const ref = { ...bar(-day, 1200), reference: true as const };
  assert.equal(levelPeriodData([ref], all, "day"), null);
  assert.equal(levelPeriodData([ref, bar(0)], all, "day")?.issue, "missing");
  assert.equal(levelPeriodData([ref, bar(-hour), bar(0)], all, "day")?.issue, "partial");
  assert.equal(levelPeriodData([ref, bar(0), bar(day)], all, "day")?.previous?.high, 105);
});

test("panning uses the rightmost visible bar, with no look-ahead after replay rewind", () => {
  const candles = Array.from({ length: 32 }, (_, i) => bar(i * 12 * hour, 100 + i));
  const early = levelPeriodData(candles, { start: 2, count: 12 }, "day");
  assert.equal(early?.last, 13);
  assert.equal(early?.open, 112);
  assert.equal(early?.previous?.high, 116);
  assert.deepEqual(early, levelPeriodData(candles.slice(0, 14), all, "day"));
  assert.equal(levelPeriodData(candles, { start: 2.1, count: 12 }, "day")?.last, 14);
  assert.equal(levelPeriodData(candles, { start: 30, count: 12 }, "day")?.last, 31);
  candles[10] = bar(10 * 12 * hour, 250);
  assert.equal(levelPeriodData(candles, { start: 2, count: 12 }, "day")?.previous?.high, 255);
});

test("clipped logarithmic lines prioritize the selected level and inset labels for the floating panel", () => {
  const lines: number[] = [], labels: [string, number][] = [];
  const fills: string[] = [];
  let clipped = false, saved = false;
  const ctx = {
    save() { saved = true; }, restore() { saved = false; },
    rect() {}, clip() { clipped = true; }, beginPath() {}, moveTo() {}, setLineDash() {},
    fillRect() { fills.push(String(ctx.fillStyle)); },
    stroke() { assert.ok(clipped && saved); },
    lineTo(_x: number, y: number) { lines.push(y); },
    measureText() { return { width: 12 }; },
    fillText(text: string, x: number) { labels.push([text, x]); },
  } as unknown as CanvasRenderingContext2D;
  const plot = { top: 20, left: 10, height: 300, width: 550 };
  const scale = { low: 1, high: 100, plot, mode: "log" as const, ticks: [] };
  paintLevels(ctx, scale, { P: 10, high: 10, S1: 9, S2: 0, R2: 200, R3: 40 }, "high", 180,
    { light: true, background: "#ffffff" });
  assert.deepEqual(lines, [10, 9, 40].map(price => priceToY(price, plot, scale)));
  assert.equal(saved, false);
  assert.deepEqual(labels.map(([name]) => name), ["前高", "R3"]);
  assert.ok(labels.every(([, x]) => x <= plot.left + plot.width - 180));
  assert.equal(fills[1], "#ffffff");
  paintLevels(ctx, scale, { P: 10 }, undefined, 180, { light: false, background: "#131313" });
  assert.equal(fills[2], "#131313");
});
