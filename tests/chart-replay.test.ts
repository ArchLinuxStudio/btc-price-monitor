import assert from "node:assert/strict";
import test from "node:test";
import { ReplaySeries, closedBarCount } from "../src/chart-replay-model.ts";
import { ChartNavigation } from "../src/chart-navigation.ts";
import { IndicatorSeriesCache } from "../src/chart-indicator-series.ts";
import { defaultIndicator } from "../src/chart-indicator-model.ts";

const minute = 60_000;
function candles(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    openTime: minute * i, open: i + 1, close: i + 2, low: i, high: i + 4, volume: i + 8,
  }));
}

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
