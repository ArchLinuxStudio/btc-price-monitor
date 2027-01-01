import assert from "node:assert/strict";
import test from "node:test";
import { ReplaySeries, cashIntradayTime, closedBarCount, randomReplayIndex } from "../src/chart-replay-model.ts";
import { ChartNavigation } from "../src/chart-navigation.ts";
import { IndicatorSeriesCache } from "../src/chart-indicator-series.ts";
import { defaultIndicator } from "../src/chart-indicator-model.ts";

const minute = 60_000;
function candles(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    openTime: minute * i, open: i + 1, close: i + 2, low: i, high: i + 4, volume: i + 8,
  }));
}

test("cash replay and pattern scan wait for delayed minute closes even when the wall clock has moved on", () => {
  const bars = candles(5);
  const now = 20 * minute;
  const last = bars.at(-1);
  const count = (event: Parameters<typeof cashIntradayTime>[2]) =>
    closedBarCount(bars, "1m", cashIntradayTime(now, last, event));
  assert.equal(count(null), 4);
  assert.equal(count({ exchangeAt: 5 * minute - 15_000 }), 4);
  assert.equal(count({ exchangeAt: 5 * minute }), 5);
  assert.equal(count({ exchangeAt: 5 * minute - 15_000, marketClosed: true }), 5);
  assert.equal(count({ exchangeAt: -100 * minute, marketClosed: true }), 4);
});

test("replay admits only closed buckets and skips gaps without synthesizing OHLCV", () => {
  const data = candles(10).filter(bar => bar.openTime !== 4 * minute);
  assert.equal(closedBarCount(data, "1m", minute - 1), 0);
  assert.equal(closedBarCount(data, "1m", minute), 1);
  assert.equal(closedBarCount(data, "1h", 60 * minute), 1);
  const view = new ReplaySeries(data, "1m", 9 * minute + 100, 3, 12, () => {});
  assert.equal(view.length, 8);
  assert.equal(view.position, 4);
  assert.deepEqual(view.navigation.candles, data.slice(0, 4));
  view.move(5);
  assert.equal(view.navigation.candles.at(-1)?.openTime, 5 * minute);
  view.move(100);
  assert.equal(view.position, 8);
  assert.equal(view.navigation.candles.at(-1)?.openTime, 8 * minute);
  assert.throws(() => new ReplaySeries(data, "1m", minute, 1, 12, () => {}), RangeError);
});

test("live replacements, pagination and appends cannot change replay or its maximum position", async () => {
  const original = candles(100);
  const live = new ChartNavigation({ candles: original.slice(10, 90), nextBefore: 10 * minute }, {
    loadPage: async () => ({ candles: original.slice(0, 10), nextBefore: 0 }), onChange() {},
  });
  const view = new ReplaySeries(live.candles, "1m", 100 * minute, 50, 45, () => {});
  live.mergeRecentCandles([{ ...original[89], close: 999 }, original[90]]);
  live.pan(-20);
  await Promise.resolve();
  assert.equal(live.candles.length, 91);
  view.move(90);
  assert.deepEqual(view.navigation.candles, original.slice(10, 90));
  assert.equal(view.navigation.canLoadOlder, false);
  assert.equal(view.navigation.historyStartReached, false);
});

test("replay steps preserve zoom and snap back to the newest revealed bar after a pan", () => {
  const data = candles(250);
  const series = new ReplaySeries(data, "1m", 250 * minute, 119, 90, () => {});
  assert.deepEqual(series.navigation.viewport, { start: 40, count: 90 });
  series.navigation.zoom(2);
  series.navigation.pan(-15);
  series.move(121);
  assert.deepEqual(series.navigation.viewport, { start: 81, count: 45 });
  series.move(120);
  assert.deepEqual(series.navigation.viewport, { start: 80, count: 45 });
  series.move(-50);
  series.move(NaN);
  assert.equal(series.position, 1);
  assert.equal(series.navigation.candles[0], data[0]);
  series.move(120);
  assert.deepEqual(series.navigation.viewport, { start: 80, count: 45 });
});

test("indicator cache follows only revealed bars through forward, rewind and scrub", () => {
  const data = candles(250);
  const cache = new IndicatorSeriesCache();
  const items = [defaultIndicator("EMA", "ema")];
  const series = new ReplaySeries(data, "1m", 250 * minute, 38, 30, from => {
    if (from !== undefined) cache.invalidate(from);
  });
  for (const position of [39, 40, 146, 145, 31, 3, 50, 250, 1, 2]) {
    series.move(position);
    const actual = cache.read(series.navigation.candles, items);
    const expected = new IndicatorSeriesCache().read(data.slice(0, position), items);
    assert.deepEqual(actual, expected);
  }
});

test("random starts use only loaded closed bars and leave a later bar to reveal", () => {
  assert.equal(randomReplayIndex(0), -1);
  assert.equal(randomReplayIndex(1), -1);
  assert.equal(randomReplayIndex(2, () => 0.8), 0);
  assert.equal(randomReplayIndex(101, () => 0), 0);
  assert.equal(randomReplayIndex(101, () => 0.5), 50);
  assert.equal(randomReplayIndex(101, () => 0.999999), 99);
});

test("manual increments count actual bars, preserve zoom and return to the original start", () => {
  const data = candles(185).filter((_, index) => index % 8 !== 0);
  const view = new ReplaySeries(data, "1m", 181 * minute, 99, 66, () => {});
  view.navigation.zoom(2);
  view.step(1, "10", "UTC");
  assert.equal(view.position, 110);
  assert.equal(view.navigation.candles.at(-1), data[109]);
  assert.equal(view.navigation.viewport.count, 33);
  view.step(-1, "50", "UTC");
  assert.equal(view.position, 60);
  view.step(-1, "100", "UTC");
  assert.equal(view.position, 1);
  view.move(view.startPosition);
  assert.equal(view.position, 100);
  assert.equal(view.navigation.viewport.count, 33);
  view.step(1, "100", "UTC");
  assert.equal(view.position, view.length);
  assert.equal(view.navigation.candles.at(-1)?.openTime, 180 * minute);
  for (const value of ["", "-1", "1.5", "invalid"]) view.step(-1, value, "UTC");
  assert.equal(view.position, view.length);
});

function replayTimes(dates: string[], start = 0) {
  const bars = candles(dates.length).map((bar, i) => ({ ...bar, openTime: Date.parse(dates[i] + "Z") }));
  return new ReplaySeries(bars, "1m", bars.at(-1)!.openTime + minute, start, 12, () => {});
}

test("calendar jumps skip missing days, cross local midnight and clamp at loaded ends", () => {
  const series = replayTimes([
    "2026-12-18T12:00", "2026-12-18T13:30", "2026-12-20T23:00",
    "2026-12-21T00:00", "2026-12-21T16:00", "2026-12-21T16:30",
  ], 1);
  series.step(1, "day", "Asia/Shanghai");
  assert.equal(series.position, 3);
  series.step(1, "day", "Asia/Shanghai");
  assert.equal(series.position, 5);
  series.step(1, "day", "Asia/Shanghai");
  assert.equal(series.position, 6);
  series.step(-1, "day", "Asia/Shanghai");
  assert.equal(series.position, 3);
  series.step(1, "day", "UTC");
  assert.equal(series.position, 4);
  series.step(-1, "day", "Asia/Shanghai");
  assert.equal(series.position, 1);
  series.step(-1, "day", "Asia/Shanghai");
  assert.equal(series.position, 1);
  assert.equal(series.navigation.canLoadOlder, false);
});

test("manual calendar jumps treat repeated local hours as one date", () => {
  const series = replayTimes([
    "2026-11-01T03:59", "2026-11-01T04:00", "2026-11-01T05:30",
    "2026-11-01T06:30", "2026-11-02T04:59", "2026-11-02T05:00",
  ]);
  series.step(1, "day", "America/New_York");
  assert.equal(series.position, 2);
  series.step(1, "day", "America/New_York");
  assert.equal(series.position, 6);
  series.step(-1, "day", "America/New_York");
  assert.equal(series.position, 2);
});

test("weekly steps start Monday and month jumps use first observations across year and holiday gaps", () => {
  const series = replayTimes([
    "2026-12-27T15:00", "2026-12-28T09:00", "2026-12-31T11:00", "2027-01-01T09:00",
    "2027-01-05T09:00", "2027-03-03T09:00", "2027-03-25T09:00",
  ]);
  series.step(1, "week", "UTC");
  assert.equal(series.position, 2);
  series.step(1, "week", "UTC");
  assert.equal(series.position, 5);
  series.step(-1, "week", "UTC");
  assert.equal(series.position, 2);
  series.step(1, "month", "UTC");
  assert.equal(series.position, 4);
  series.step(1, "month", "UTC");
  assert.equal(series.position, 6);
  series.step(-1, "month", "UTC");
  assert.equal(series.position, 4);
  series.step(-1, "month", "UTC");
  assert.equal(series.position, 1);
});
