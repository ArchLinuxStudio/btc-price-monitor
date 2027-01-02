import test from "node:test";
import assert from "node:assert/strict";

import type { Candle, CandleHistoryPage } from "../src/candle-history.ts";
import { CandleHistoryError } from "../src/candle-history.ts";
import { bindChartInput } from "../src/chart-input.ts";
import { ChartNavigation } from "../src/chart-navigation.ts";
import { createChartViewPreference, type SavedChartView } from "../src/chart-view-preference.ts";
import { dateRangeViewport, rangeInterval } from "../src/chart-date-range.ts";
import { supportedCandleIntervals } from "../src/candle-history.ts";
import { candleBarGeometry, candleViewportBounds } from "../src/chart-viewport.ts";

function candle(openTime: number): Candle {
  return { openTime, open: 100, high: 102, low: 99, close: 101 };
}

function page(start: number, count = 240): CandleHistoryPage {
  return { candles: Array.from({ length: count }, (_, index) => candle(start + index)), nextBefore: start };
}

test("future time fits beside 120 real bars, follows rollovers and survives zoom, End and reset", () => {
  const nav = new ChartNavigation(page(10_000), {
    futureRatio: 1 / 8, loadPage: async () => assert.fail("unexpected fetch"), onChange() {},
  });
  assert.deepEqual(nav.viewport, { start: 120, count: 135 });
  assert.deepEqual(candleViewportBounds(nav.viewport, nav.candles.length), { startIndex: 120, endIndex: 240 });
  nav.mergeRecentCandles([candle(10_240)]);
  assert.deepEqual(nav.viewport, { start: 121, count: 135 });
  nav.zoom(1.5);
  assert.deepEqual(nav.viewport, { start: 161, count: 90 });
  nav.pan(15);
  nav.mergeRecentCandles([candle(10_241)]);
  assert.deepEqual(nav.viewport, { start: 176, count: 90 });
  nav.pan(Infinity);
  assert.deepEqual(nav.viewport, { start: 162, count: 90 });
  nav.reset();
  assert.deepEqual(nav.viewport, { start: 122, count: 135 });
  assert.deepEqual(nav.fitLatest({ start: 202, count: 40 }), { start: 202, count: 45 });
});

test("short histories still fit a future column without loading or concealing real bars", () => {
  for (const total of [1, 7, 12, 100, 120]) {
    const nav = new ChartNavigation(page(1, total), {
      futureRatio: 1 / 8, loadPage: async () => assert.fail("unexpected fetch"), onChange() {},
    });
    assert.equal(nav.viewport.start, 0);
    assert.ok(nav.viewport.count >= total + 1 && nav.viewport.count <= 2 * total);
    assert.equal(nav.needsOlder, false);
    if (total < 12) {
      nav.mergeRecentCandles([candle(total + 1)]);
      assert.equal(nav.viewport.start, 0);
      assert.ok(nav.viewport.count >= total + 2);
    }
    const before = nav.viewport.count;
    nav.zoom(1.001);
    assert.ok(Math.abs(nav.viewport.count - before / 1.001) < 1e-8);
  }
});

test("date presets use a supported resolution and fit the actual time span", () => {
  for (const preset of ["1D", "5D", "1M", "3M", "6M", "1Y"] as const) {
    for (const source of ["coinbase", "okx", "gate", "bybit", "bitget"] as const) {
      assert.ok(supportedCandleIntervals(source).some(({ value }) => value === rangeInterval(preset, source)));
    }
  }
  const hour = 3_600_000;
  const series = Array.from({ length: 240 }, (_, i) => candle(i * hour));
  assert.deepEqual(dateRangeViewport(series, "5D"), { start: 120, count: 120 });
  const sparse = [...series.slice(0, 120), candle(500 * hour)];
  assert.deepEqual(dateRangeViewport(sparse, "5D"), { start: 120, count: 12 });
  assert.deepEqual(dateRangeViewport([], "5D"), { start: 0, count: 0 });
});

test("the Bitget one-year preset uses daily candles and counts leap days at daily resolution", () => {
  const interval = rangeInterval("1Y", "bitget");
  assert.equal(interval, "1d");
  assert.equal(rangeInterval("1Y", "coinbase"), "1w");
  const end = Date.UTC(2025, 0, 1);
  const series = Array.from({ length: 400 }, (_, i) => candle(end - (400 - i) * 86_400_000));
  const view = dateRangeViewport(series, "1Y", interval);
  assert.equal(series[view.start].openTime, Date.UTC(2024, 0, 1));
  assert.equal(view.count, 366);
});

test("a one-month preset clamps March 31 to the last day of February", () => {
  const step = 4 * 3_600_000;
  const end = Date.UTC(2024, 2, 31);
  const series = Array.from({ length: 240 }, (_, i) => candle(end - (240 - i) * step));
  const view = dateRangeViewport(series, "1M");
  assert.equal(series[view.start].openTime, Date.UTC(2024, 1, 29));
  assert.equal(view.count, 31 * 6);
});

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

const minute = 60_000;
function minutePage(start: number): CandleHistoryPage {
  return {
    candles: Array.from({ length: 240 }, (_, i) => candle((start + i) * minute)),
    nextBefore: start * minute,
  };
}

test("a shared view survives storage reload, malformed records and denied storage", () => {
  const view = { count: 100.25, time: 123 * minute, ratio: 0.507 };
  let raw: string | null = null;
  const storage = () => ({
    getItem: () => raw,
    setItem: (_: string, value: string) => { raw = value; },
    removeItem: () => { raw = null; },
  });
  const pref = createChartViewPreference(storage);
  pref.remember(view);
  assert.deepEqual(createChartViewPreference(storage).value, view);
  pref.remember(null);
  assert.equal(createChartViewPreference(storage).value, null);
  for (raw of ["{", "false", "[]", ...[
    { count: 0 }, { count: 1e19 }, { ratio: -1 }, { ratio: 2 }, { time: "123" }, { time: 1.5 },
  ].map(bad => JSON.stringify({ ...view, ...bad }))]) {
    assert.equal(createChartViewPreference(storage).value, null);
  }
  const blocked = createChartViewPreference(() => { throw Error("blocked"); });
  blocked.remember(view);
  assert.deepEqual(blocked.value, view);
  blocked.remember(null);
  assert.equal(blocked.value, null);
});

test("changing from daily to minute candles keeps zoom and follows the last bar, even after a pointer zoom", () => {
  const day = 1440 * minute;
  const daily = { candles: Array.from({ length: 240 }, (_, i) => candle((i + 1) * day)), nextBefore: day };
  for (const scale of [1.25, 0.8, 1.37]) {
    let raw: string | null = null;
    const storage = () => ({
      getItem: () => raw, setItem: (_: string, value: string) => { raw = value; }, removeItem: () => { raw = null; },
    });
    const pref = createChartViewPreference(storage);
    const loads: number[] = [];
    const options = {
      futureRatio: 1 / 8, onChange() {}, onViewChange: pref.remember,
      loadPage: async (before: number) => { loads.push(before); return minutePage(before / minute - 240); },
    };
    const old = new ChartNavigation(daily, options);
    old.zoom(scale, 0.5);
    // This real center date matters on a symbol switch, but is 52 days
    // behind the live edge when carried to a one-minute interval.
    assert.equal(pref.value?.time, 188 * day);
    if (scale === 1.25) assert.deepEqual(old.viewport, { start: 133.5, count: 108 });
    pref.followLatest();
    pref.followLatest(); // a second change before the first response
    const saved = createChartViewPreference(storage).value!;
    assert.deepEqual(saved, { time: null, count: old.viewport.count, ratio: 8 / 9 });
    const next = new ChartNavigation(minutePage(240 * 1440 - 239), options);
    next.restoreView(saved, "1m");
    assert.equal(next.seekingDate, false);
    assert.equal(next.needsOlder, false);
    assert.equal(next.viewport.count, old.viewport.count);
    assert.equal(next.viewport.start, 240 - saved.count * saved.ratio);
    next.mergeRecentCandles([candle(240 * day + minute)]);
    assert.equal(next.viewport.start, 241 - saved.count * saved.ratio);
    assert.deepEqual(loads, []);
  }
});

test("an interval change supersedes historical positioning but leaves defaults and new manual pans intact", () => {
  const pref = createChartViewPreference(() => { throw Error("blocked"); });
  pref.followLatest();
  assert.equal(pref.value, null);
  const options = { futureRatio: 1 / 8, onChange() {}, onViewChange: pref.remember, loadPage: async () => assert.fail() };
  const old = new ChartNavigation(minutePage(1000), options);
  old.pan(-50);
  const historical = pref.value;
  assert.ok(historical);
  pref.followLatest();
  const next = new ChartNavigation(minutePage(2000), options);
  next.restoreView(pref.value!, "1m");
  assert.deepEqual(next.viewport, { start: 120, count: 135 });
  next.pan(-30.5);
  const switched = new ChartNavigation(minutePage(2001), options);
  switched.restoreView(pref.value!, "1m");
  assert.deepEqual(switched.viewport, { start: 88.5, count: 135 });
});

test("fractional zoom and pan restore the same time across symbols, pagination and new bars", async () => {
  const saved: SavedChartView[] = [];
  const original = new ChartNavigation(minutePage(400), {
    futureRatio: 1 / 8, onChange() {}, loadPage: async () => assert.fail(),
    onViewChange(view) { if (view) saved.push(view); },
  });
  original.zoom(1.4, 0.37);
  original.pan(-73.375);
  const { start, count } = original.viewport;
  const view = saved.at(-1)!;
  original.cancel();
  original.reset();
  assert.equal(saved.length, 2);
  const nav = new ChartNavigation(minutePage(1_000), {
    onChange() {}, loadPage: async before => minutePage(before / minute - 240),
    onViewChange() { assert.fail("an automatic restore must not replace the preference"); },
  });
  nav.restoreView(view, "1m");
  assert.ok(nav.restoringView);
  await settle();
  assert.equal(nav.seekingDate, false);
  assert.equal(nav.needsOlder, false);
  assert.equal(nav.locatedIndex, -1);
  assert.equal(nav.viewport.count, count);
  assert.ok(Math.abs(nav.candles[0].openTime / minute + nav.viewport.start - (400 + start)) < 1e-8);
  const restored = nav.viewport;
  nav.mergeRecentCandles([candle(1_240 * minute)]);
  assert.deepEqual(nav.viewport, restored);
});

test("date jump memory restores the requested zoom through the pages left of its anchor", async () => {
  const changes: (SavedChartView | null)[] = [];
  const nav = new ChartNavigation(minutePage(1_000), {
    loadPage: async before => minutePage(before / minute - 240), onChange() {},
    onViewChange: view => changes.push(view),
  });
  nav.seek(780 * minute, "1m");
  nav.cancel();
  nav.reset();
  assert.deepEqual(changes, [{ time: 780 * minute, ratio: 0.5, count: 120 }]);
  const next = new ChartNavigation(minutePage(1_000), {
    loadPage: async before => minutePage(before / minute - 240), onChange() {},
  });
  next.restoreView({ ...changes[0]!, count: 510.25 }, "1m");
  await settle();
  assert.equal(next.candles[0].openTime, 520 * minute);
  assert.deepEqual(next.viewport, { start: 260.5 - 510.25 / 2, count: 510.25 });
  assert.equal(next.needsOlder, false);
});

test("unfinished zoom retains its requested scale and live alignment without accumulating margins", async () => {
  const changes: (SavedChartView | null)[] = [];
  const options = {
    futureRatio: 1 / 8, onChange() {}, loadPage: async (before: number) => minutePage(before / minute - 240),
    onViewChange: (view: SavedChartView | null) => changes.push(view),
  };
  const original = new ChartNavigation(minutePage(1_000), options);
  original.zoom(0.25);
  assert.equal(original.viewport.count, 240);
  original.cancel();
  assert.deepEqual(changes, [{ time: null, count: 540, ratio: 8 / 9 }]);
  const nav = new ChartNavigation(minutePage(1_000), options);
  nav.restoreView(changes[0]!, "1m");
  nav.mergeRecentCandles([candle(1_240 * minute)]);
  await settle();
  assert.deepEqual(nav.viewport, { start: 241, count: 540 });
  nav.mergeRecentCandles([candle(1_241 * minute)]);
  assert.deepEqual(nav.viewport, { start: 242, count: 540 });
  assert.equal(changes.length, 1);
  nav.reset();
  assert.equal(changes.at(-1), null);
  assert.deepEqual(nav.viewport, { start: 602, count: 135 });
});

test("a gap, short history and narrow plot only limit the displayed view", () => {
  const nav = new ChartNavigation({
    candles: [10, 11, 12, 20, 21].map(t => candle(t * minute)), nextBefore: 0,
  }, {
    loadPage: async () => assert.fail(), onChange() {}, onViewChange() { assert.fail(); },
  });
  nav.restoreView({ count: 130, time: 19 * minute, ratio: 0.5 }, "1m");
  assert.deepEqual(nav.viewport, { start: -1.5, count: 10 });
  nav.restoreView({ count: 130, time: minute, ratio: 0.5 }, "1m");
  assert.deepEqual(nav.viewport, { start: -4.5, count: 10 });
  const narrow = new ChartNavigation(minutePage(100), {
    onChange() {}, loadPage: async () => assert.fail(), onViewChange() { assert.fail(); },
  });
  narrow.setPlotWidth(40);
  narrow.restoreView({ count: 130, time: 200 * minute, ratio: 0.5 }, "1m");
  assert.deepEqual(narrow.viewport, { start: 60.5, count: 80 });
});

test("empty pages wait for continuation and preserve historical and live anchors", async () => {
  for (const time of [null, 800 * minute]) {
    let calls = 0;
    const nav = new ChartNavigation({ candles: [], nextBefore: 1_000 * minute }, {
      onChange() {}, loadPage: async () => { calls++; return minutePage(760); },
    });
    nav.restoreView({ count: 70, time, ratio: time === null ? 1 : 0.5 }, "1m");
    nav.startPrefetch();
    nav.setPlotWidth(30);
    assert.equal(calls, 0);
    nav.continueLoading();
    await settle();
    assert.deepEqual(nav.viewport, { start: time === null ? 180 : 10.5, count: 60 });
    nav.cancel();
  }
});

test("paused restoration shows the closest loaded history and can finish without losing the anchor", async () => {
  let calls = 0;
  const nav = new ChartNavigation(minutePage(1_000), {
    loadPage: async () => {
      if (!calls++) throw Error("offline");
      return minutePage(760);
    },
    onChange() {}, onViewChange() { assert.fail("a retry must not save a partial view"); },
  });
  nav.restoreView({ count: 62.5, time: 830 * minute, ratio: 0.5 }, "1m");
  await settle();
  assert.equal(nav.restoringView, true);
  assert.equal(nav.loadingOlder, false);
  assert.deepEqual(nav.viewport, { start: 0, count: 62.5 });
  nav.continueLoading();
  await settle();
  assert.equal(nav.restoringView, false);
  assert.deepEqual(nav.viewport, { start: 39.25, count: 62.5 });
});

test("later input supersedes historical restoration even when the old page arrives", async () => {
  for (const action of ["reset", "end", "zoom"] as const) {
    const older = deferred<CandleHistoryPage>();
    const changes: (SavedChartView | null)[] = [];
    const nav = new ChartNavigation(minutePage(1_000), {
      loadPage: () => older.promise, onChange() {}, onViewChange: view => changes.push(view),
    });
    nav.restoreView({ count: 63, time: 800 * minute, ratio: 0.5 }, "1m");
    if (action === "reset") nav.reset();
    if (action === "end") nav.pan(Infinity);
    if (action === "zoom") nav.zoom(2);
    const before = nav.viewport;
    older.resolve(minutePage(760));
    await settle();
    assert.equal(nav.seekingDate, false);
    assert.deepEqual(nav.viewport, { start: before.start + 240, count: before.count });
    assert.equal(changes.length, 1);
    if (action === "reset") assert.equal(changes[0], null);
    if (action === "end") assert.deepEqual(changes[0], { time: null, ratio: 1, count: 63 });
    if (action === "zoom") assert.deepEqual(changes[0], { time: 1_031 * minute, ratio: 0.5, count: 31.5 });
  }
});

test("date jump centers a real candle at the current zoom and clears the marker on manual navigation", () => {
  const nav = new ChartNavigation(minutePage(1_000), {
    futureRatio: 1 / 8, loadPage: async () => assert.fail("unexpected fetch"), onChange() {},
  });
  assert.equal(nav.locatedIndex, -1);
  for (const move of [() => nav.pan(1), () => nav.zoom(2), () => nav.reset()]) {
    const { count } = nav.viewport;
    nav.seek(1_101 * minute + 59_999, "1m");
    assert.equal(nav.seekingDate, false);
    assert.equal(nav.locatedIndex, 101);
    assert.deepEqual(nav.viewport, { start: 101.5 - count / 2, count });
    move();
    assert.equal(nav.locatedIndex, -1);
  }
});

test("date jump loads older pages only until the target is covered, keeping the real bar centered", async () => {
  const cursors: number[] = [];
  const nav = new ChartNavigation(minutePage(1_000), {
    loadPage: async before => { cursors.push(before); return minutePage(before / minute - 240); },
    onChange() {},
  });
  nav.seek(640 * minute, "1m");
  assert.equal(nav.seekingDate, true);
  assert.equal(nav.needsOlder, true);
  assert.equal(nav.locatedIndex, -1);
  await settle();
  assert.deepEqual(cursors, [1_000 * minute, 760 * minute]);
  assert.equal(nav.seekingDate, false);
  assert.equal(nav.needsOlder, false);
  assert.equal(nav.locatedIndex, 120);
  assert.deepEqual(nav.viewport, { start: 60.5, count: 120 });
  assert.equal(nav.candles[nav.locatedIndex].openTime, 640 * minute);
});

test("an empty terminal page resolves an earlier date to the oldest real candle", async () => {
  const nav = new ChartNavigation(minutePage(1_000), {
    loadPage: async () => ({ candles: [], nextBefore: 0, historyComplete: true }), onChange() {},
  });
  nav.seek(1 * minute, "1m");
  await settle();
  assert.equal(nav.historyStartReached, true);
  assert.equal(nav.seekingDate, false);
  assert.equal(nav.locatedIndex, 0);
  assert.deepEqual(nav.viewport, { start: -59.5, count: 120 });
});

test("manual cancellation or a newer jump wins even when an older request resolves late", async () => {
  for (const replace of [false, true]) {
    const older = deferred<CandleHistoryPage>();
    let requests = 0;
    const nav = new ChartNavigation(minutePage(1_000), {
      loadPage: () => { requests++; return older.promise; }, onChange() {},
    });
    nav.seek(500 * minute, "1m");
    if (replace) nav.seek(1_100 * minute, "1m");
    else nav.setViewport(nav.viewport);
    const center = () => nav.candles[0].openTime + (nav.viewport.start + nav.viewport.count / 2) * minute;
    const before = center();
    assert.equal(nav.seekingDate, false);
    older.resolve(minutePage(760));
    await settle();
    assert.equal(requests, 1);
    assert.equal(center(), before);
    assert.equal(nav.needsOlder, false);
    if (replace) assert.equal(nav.candles[nav.locatedIndex].openTime, 1_100 * minute);
    else assert.equal(nav.locatedIndex, -1);
  }
});

function fakeClock(): {
  now: () => number;
  schedule: (callback: () => void, delay: number) => () => void;
  advance: (milliseconds: number) => Promise<void>;
  pending: () => number;
} {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { due: number; callback: () => void }>();
  return {
    now: () => now,
    schedule: (callback, delay) => {
      const timerId = ++id;
      timers.set(timerId, { due: now + delay, callback });
      return () => { timers.delete(timerId); };
    },
    advance: async (milliseconds) => {
      const end = now + milliseconds;
      while (true) {
        const next = [...timers].sort(([, a], [, b]) => a.due - b.due)[0];
        if (!next || next[1].due > end) break;
        now = next[1].due;
        timers.delete(next[0]);
        next[1].callback();
        await settle();
      }
      now = end;
      await settle();
    },
    pending: () => timers.size,
  };
}

test("recent candles replace known buckets and append sorted real buckets without backfilling history", () => {
  const initial = [candle(10), candle(20)];
  const changes: number[] = [];
  const navigation = new ChartNavigation({ candles: initial, nextBefore: 10 }, {
    loadPage: async () => page(0), onChange: (shift) => changes.push(shift),
  });
  const updated = { ...candle(20), high: 106, close: 105 };
  const appended = { ...candle(25), low: 98, close: 100 };
  navigation.mergeRecentCandles([candle(5), candle(15), candle(25), updated, appended]);
  assert.deepEqual(navigation.candles.map((entry) => entry.openTime), [10, 20, 25]);
  assert.deepEqual(navigation.candles[1], updated);
  assert.deepEqual(navigation.candles[2], appended);
  assert.notEqual(navigation.candles[1], updated);
  assert.notEqual(navigation.candles[2], appended);
  assert.deepEqual(initial, [candle(10), candle(20)]);
  assert.deepEqual(changes, [0]);
  const previous = navigation.candles;
  navigation.mergeRecentCandles([updated, appended]);
  assert.equal(navigation.candles, previous);
  assert.deepEqual(changes, [0]);
  navigation.mergeRecentCandles([{ ...updated, volume: 17 }]);
  assert.equal(navigation.candles[1].volume, 17);
  assert.deepEqual(changes, [0, 0]);
});

test("large hourly histories repair only matching timestamps in place, preserving gaps and the original page", () => {
  const hour = 3_600_000;
  const first = Date.UTC(2020, 0, 1);
  const candles = Array.from({ length: 12_000 }, (_, i) => candle(first + (i < 6_000 ? i : i + 1) * hour));
  const navigation = new ChartNavigation({ candles, nextBefore: first }, {
    loadPage: async () => { throw new Error("unexpected request"); }, onChange: () => {},
  });
  const series = navigation.candles;
  const firstCorrection = { ...candles[0], high: 107 };
  const middleCorrection = { ...candles[6_000], close: 100 };
  const recentCorrection = { ...candles[11_998], volume: 27 };
  navigation.mergeRecentCandles([
    recentCorrection, firstCorrection, candle(first + 6_000 * hour), middleCorrection,
  ]);
  assert.equal(navigation.candles, series);
  assert.equal(series.length, 12_000);
  assert.deepEqual(series[0], firstCorrection);
  assert.deepEqual(series[5_999], candles[5_999]);
  assert.deepEqual(series[6_000], middleCorrection);
  assert.deepEqual(series[11_998], recentCorrection);
  assert.equal(candles[0].high, 102);
  assert.equal(candles[6_000].close, 101);
  assert.equal(candles[11_998].volume, undefined);
});

test("new real buckets follow an aligned latest viewport without changing its scale", () => {
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => page(9_760), onChange: () => {},
  });
  navigation.mergeRecentCandles([candle(10_240), candle(10_243)]);
  assert.deepEqual(navigation.viewport, { start: 122, count: 120 });
  assert.deepEqual(navigation.candles.slice(-3).map((entry) => entry.openTime), [10_239, 10_240, 10_243]);
});

test("recent appends preserve historical and blank-margin anchors and allow drag to suppress following", () => {
  for (const [start, followLatest] of [[25.5, true], [-50, true], [239, true], [120, false]] as const) {
    const navigation = new ChartNavigation({ ...page(10_000), historyComplete: true }, {
      loadPage: async () => { throw new Error("unexpected history request"); }, onChange: () => {},
    });
    navigation.setViewport({ start, count: 120 });
    navigation.mergeRecentCandles([candle(10_240)], followLatest);
    assert.deepEqual(navigation.viewport, { start, count: 120 });
  }
});

test("a new tail initializes an empty chart and stays right aligned while a sparse series grows", () => {
  const navigation = new ChartNavigation({ candles: [], nextBefore: 10_000 }, {
    loadPage: async () => page(9_760), onChange: () => {},
  });
  navigation.mergeRecentCandles(page(10_000, 9).candles);
  assert.deepEqual(navigation.viewport, { start: 0, count: 9 });
  navigation.mergeRecentCandles([candle(10_009)]);
  assert.deepEqual(navigation.viewport, { start: 0, count: 10 });
  assert.equal(navigation.historyStartReached, false);
});

test("recent appends leave the exclusive older-history cursor unchanged", async () => {
  const beforeValues: number[] = [];
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async (before) => { beforeValues.push(before); return page(9_760); }, onChange: () => {},
  });
  navigation.mergeRecentCandles([candle(9_999), candle(10_240)]);
  navigation.pan(-200);
  await settle();
  assert.deepEqual(beforeValues, [10_000]);
  assert.equal(navigation.candles.at(-1)?.openTime, 10_240);
});

test("tail updates retain the confirmed origin and leave historical and drag indices unchanged", () => {
  const changes: number[] = [];
  const navigation = new ChartNavigation({ ...page(0, 4_800), historyComplete: true }, {
    loadPage: async () => { throw new Error("unexpected history request"); },
    onChange: (shift) => changes.push(shift),
  });
  assert.equal(navigation.historyStartReached, true);
  navigation.setViewport({ start: 1_000.5, count: 120 });
  changes.length = 0;
  navigation.mergeRecentCandles([candle(4_800), candle(4_801)]);
  assert.equal(navigation.candles.length, 4_802);
  assert.equal(navigation.candles[0].openTime, 0);
  assert.deepEqual(navigation.viewport, { start: 1_000.5, count: 120 });
  assert.deepEqual(changes, [0]);
  assert.equal(navigation.historyStartReached, true);
  assert.equal(navigation.historyMessage, "已到达历史起点");
  assert.equal(navigation.canLoadOlder, false);
});

test("an aligned latest view follows live candles without dropping the earliest loaded history", () => {
  const navigation = new ChartNavigation(page(10_000, 12_000), {
    loadPage: async () => page(9_760), onChange: () => {},
  });
  navigation.mergeRecentCandles(page(22_000, 3).candles);
  assert.deepEqual(navigation.viewport, { start: 12_003 - 120, count: 120 });
  assert.equal(navigation.candles[0].openTime, 10_000);
  assert.equal(navigation.candles.at(-1)?.openTime, 22_002);
  assert.equal(navigation.canLoadOlder, true);
});

test("a pending zoom retains its pointer time anchor while recent candles arrive", () => {
  const request = deferred<CandleHistoryPage>();
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => request.promise, onChange: () => {},
  });
  navigation.setViewport({ start: 180, count: 120 });
  const anchorTime = navigation.candles[0].openTime + 180 + 120 * 0.25;
  navigation.zoom(0.2, 0.25);
  navigation.mergeRecentCandles(page(10_240, 2).candles);
  assert.equal(navigation.viewport.count, 242);
  assert.equal(navigation.candles[0].openTime + navigation.viewport.start + navigation.viewport.count * 0.25,
    anchorTime);
  assert.equal(navigation.needsOlder, true);
  navigation.mergeRecentCandles(page(10_242, 400).candles);
  assert.equal(navigation.viewport.count, 600);
  assert.equal(navigation.candles[0].openTime + navigation.viewport.start + navigation.viewport.count * 0.25,
    anchorTime);
  assert.equal(navigation.needsOlder, false);
  navigation.cancel();
});

test("a pending older page and an intervening live tail are both retained across 4,800 candles", async () => {
  const request = deferred<CandleHistoryPage>();
  const changes: number[] = [];
  const navigation = new ChartNavigation(page(10_000, 4_790), {
    loadPage: async () => request.promise, onChange: (shift) => changes.push(shift),
  });
  navigation.setViewport({ start: -1, count: 120 });
  assert.equal(navigation.loadingOlder, true);
  navigation.mergeRecentCandles(page(14_790, 20).candles, false);
  assert.equal(navigation.candles.length, 4_810);
  assert.deepEqual(navigation.viewport, { start: -1, count: 120 });
  request.resolve({ ...page(9_760), historyComplete: true });
  await settle();
  assert.equal(navigation.candles.length, 5_050);
  assert.equal(navigation.candles[0].openTime, 9_760);
  assert.equal(navigation.candles.at(-1)?.openTime, 14_809);
  assert.deepEqual(navigation.viewport, { start: 239, count: 120 });
  assert.equal(navigation.historyStartReached, true);
  assert.equal(navigation.loadingOlder, false);
  assert.deepEqual(changes.filter(shift => shift !== 0), [240]);
});

test("cancelled navigation ignores recent updates without notifying or replacing its series", () => {
  let changes = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => page(9_760), onChange: () => { changes += 1; },
  });
  const before = navigation.candles;
  navigation.cancel();
  navigation.mergeRecentCandles([candle(10_240)]);
  assert.equal(navigation.candles, before);
  assert.equal(changes, 0);
});

test("initial zoom-out reveals more loaded history and keeps the latest edge", () => {
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => { requests += 1; return page(9_760); },
    onChange: () => {},
  });
  assert.deepEqual(navigation.viewport, { start: 120, count: 120 });
  navigation.zoom(0.8);
  assert.deepEqual(navigation.viewport, { start: 90, count: 150 });
  navigation.zoom(0.8);
  assert.deepEqual(navigation.viewport, { start: 52.5, count: 187.5 });
  assert.equal(requests, 0);
  navigation.zoom(2);
  assert.deepEqual(navigation.viewport, { start: 146.25, count: 93.75 });
});

test("repeated zoom-out stops at half a CSS pixel per slot and reverses immediately", () => {
  const nav = new ChartNavigation(page(10_000, 10_000), {
    loadPage: async () => assert.fail("unexpected fetch"), onChange() {},
  });
  nav.setPlotWidth(600.75);
  for (let i = 0; i < 12; i++) nav.zoom(0.5);
  assert.equal(nav.maximumViewportCount, 1_201);
  assert.deepEqual(nav.viewport, { start: 8_799, count: 1_201 });
  assert.equal(nav.needsOlder, false);
  nav.zoom(2);
  assert.deepEqual(nav.viewport, { start: 9_399.5, count: 600.5 });
});

test("a narrower plot keeps the latest margin or the inspected historical center", () => {
  const nav = new ChartNavigation(page(0, 2_000), {
    futureRatio: 1 / 8, loadPage: async () => assert.fail("unexpected fetch"), onChange() {},
  });
  nav.setPlotWidth(540);
  nav.zoom(0.125);
  nav.setPlotWidth(270);
  assert.deepEqual(nav.viewport, { start: 1_520, count: 540 });
  nav.pan(-500);
  const center = nav.viewport.start + nav.viewport.count / 2;
  nav.setPlotWidth(180);
  assert.deepEqual(nav.viewport, { start: center - 180, count: 360 });
});

test("a complete short series fits with blank space bounded by both history and plot width", () => {
  const nav = new ChartNavigation(page(0), {
    loadPage: async () => assert.fail("unexpected fetch"), onChange() {},
  });
  for (const [width, count] of [[600, 480], [180, 360]]) {
    nav.setPlotWidth(width);
    nav.zoom(0.01);
    assert.equal(nav.maximumViewportCount, count);
    assert.deepEqual(nav.viewport, { start: 240 - count, count });
    assert.deepEqual(candleViewportBounds(nav.viewport, 240), { startIndex: 0, endIndex: 240 });
  }
});

test("date presets fit the latest edge and widening does not replay discarded zoom", () => {
  const nav = new ChartNavigation(page(0, 1_000), {
    futureRatio: 1 / 8, loadPage: async () => assert.fail("unexpected fetch"), onChange() {},
  });
  nav.setPlotWidth(135);
  const range = nav.fitLatest({ start: 635, count: 365 });
  assert.deepEqual(range, { start: 760, count: 270 });
  nav.setViewport(range);
  assert.deepEqual(nav.viewport, range);
  nav.zoom(0.01, 0.2);
  nav.setPlotWidth(500);
  assert.deepEqual(nav.viewport, range);
  nav.zoom(0.5);
  assert.deepEqual(nav.viewport, { start: 520, count: 540 });
});

test("narrowing a pending zoom bounds late history while panning can still load older bars", async () => {
  const pending = deferred<CandleHistoryPage>();
  const cursors: number[] = [];
  const nav = new ChartNavigation(page(10_000), {
    loadPage: async before => {
      cursors.push(before);
      return cursors.length === 1 ? pending.promise : page(before - 240);
    },
    onChange() {},
  });
  nav.setPlotWidth(600);
  nav.zoom(0.01);
  assert.equal(nav.loadingOlder, true);
  nav.setPlotWidth(180);
  pending.resolve(page(9_760));
  await settle();
  assert.deepEqual(cursors, [10_000]);
  assert.deepEqual(nav.viewport, { start: 120, count: 360 });
  assert.equal(nav.needsOlder, false);
  nav.pan(-121);
  await settle();
  assert.deepEqual(cursors, [10_000, 9_760]);
  assert.deepEqual(nav.viewport, { start: 239, count: 360 });
});

test("zooming beyond loaded candles prepends history and preserves a pointer anchor", async () => {
  const pending = deferred<CandleHistoryPage>();
  const changes: number[] = [];
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async (before) => { assert.equal(before, 10_000); return pending.promise; },
    onChange: (added) => changes.push(added),
  });
  navigation.setViewport({ start: 10, count: 120 });
  const anchorTime = navigation.candles[0].openTime + navigation.viewport.start + navigation.viewport.count * 0.25;
  navigation.zoom(0.5, 0.25);
  assert.equal(navigation.loadingOlder, true);
  pending.resolve(page(9_760));
  await settle();
  assert.deepEqual(navigation.viewport, { start: 220, count: 240 });
  assert.equal(navigation.candles[0].openTime + navigation.viewport.start + navigation.viewport.count * 0.25, anchorTime);
  assert.equal(changes.filter((added) => added > 0).length, 1);
  assert.equal(changes.includes(240), true);
  assert.equal(navigation.loadingOlder, false);
});

test("successive zoom-out intents share one request and reveal more than 240 candles", async () => {
  const pending = deferred<CandleHistoryPage>();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => { requests += 1; return pending.promise; },
    onChange: () => {},
  });
  navigation.zoom(0.4);
  navigation.zoom(0.75);
  assert.equal(requests, 1);
  assert.equal(navigation.viewport.count, 240);
  pending.resolve(page(9_760));
  await settle();
  assert.deepEqual(navigation.viewport, { start: 80, count: 400 });
  assert.equal(requests, 1);
  assert.equal(navigation.candles.at(-1)?.openTime, 10_239);
});

for (const action of ["reset", "zoom-in", "pan-newer"] as const) {
  test(`${action} during an older request wins over the previous viewport intent`, async () => {
    const pending = deferred<CandleHistoryPage>();
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      loadPage: async () => { requests += 1; return pending.promise; },
      onChange: () => {},
    });
    navigation.zoom(0.25);
    if (action === "reset") navigation.reset();
    else if (action === "zoom-in") navigation.zoom(2);
    else {
      navigation.setViewport({ start: -100, count: 120 });
      navigation.pan(220);
    }
    pending.resolve(page(9_760));
    await settle();
    assert.deepEqual(navigation.viewport, { start: 360, count: 120 });
    assert.equal(requests, 1);
    assert.equal(navigation.needsOlder, false);
  });
}

test("a small zoom-in immediately enlarges the rendered candles and abandons a large pending range", async () => {
  const pending = deferred<CandleHistoryPage>();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => { requests += 1; return pending.promise; },
    onChange: () => {},
  });
  navigation.zoom(0.01);
  assert.equal(navigation.viewport.count, 240);
  navigation.zoom(1.25);
  assert.deepEqual(navigation.viewport, { start: 48, count: 192 });
  pending.resolve(page(9_760));
  await settle();
  assert.deepEqual(navigation.viewport, { start: 288, count: 192 });
  assert.equal(requests, 1);
  assert.equal(navigation.needsOlder, false);
});

test("End abandons a pending older range and keeps the rendered scale at the latest edge", async () => {
  const pending = deferred<CandleHistoryPage>();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => { requests += 1; return pending.promise; },
    onChange: () => {},
  });
  navigation.zoom(0.01);
  navigation.pan(Number.POSITIVE_INFINITY);
  assert.deepEqual(navigation.viewport, { start: 0, count: 240 });
  assert.equal(navigation.needsOlder, false);
  pending.resolve(page(9_760));
  await settle();
  assert.deepEqual(navigation.viewport, { start: 240, count: 240 });
  assert.equal(requests, 1);
});

test("an initially empty scan can continue into earlier history and show the newest 120 available candles", async () => {
  const beforeValues: number[] = [];
  const navigation = new ChartNavigation({ candles: [], nextBefore: 10_000 }, {
    loadPage: async (before) => { beforeValues.push(before); return page(9_760); },
    onChange: () => {},
  });
  assert.deepEqual(navigation.viewport, { start: 0, count: 0 });
  assert.equal(navigation.canLoadOlder, true);
  assert.deepEqual(beforeValues, []);
  navigation.continueLoading();
  await settle();
  assert.deepEqual(beforeValues, [10_000]);
  assert.deepEqual(navigation.viewport, { start: 120, count: 120 });
  assert.equal(navigation.needsOlder, false);
});

test("continuing an empty first page reserves space after the first real candles arrive", async () => {
  const navigation = new ChartNavigation({ candles: [], nextBefore: 10_000 }, {
    futureRatio: 1 / 8, loadPage: async () => page(9_760), onChange() {},
  });
  navigation.continueLoading();
  await settle();
  assert.deepEqual(navigation.viewport, { start: 120, count: 135 });
  assert.equal(navigation.needsOlder, false);
});

test("cancel aborts and ignores a late response after zooming beyond 4,800 candles", async () => {
  const pending = deferred<CandleHistoryPage>();
  let signal: AbortSignal | undefined;
  let changes = 0;
  const navigation = new ChartNavigation(page(10_000, 5_000), {
    loadPage: async (_before, requestSignal) => { signal = requestSignal; return pending.promise; },
    onChange: () => { changes += 1; },
  });
  navigation.zoom(0.01);
  navigation.cancel();
  const changesBeforeResponse = changes;
  assert.equal(signal?.aborted, true);
  pending.resolve(page(9_760));
  await settle();
  assert.equal(changes, changesBeforeResponse);
  assert.equal(navigation.candles.length, 5_000);
  assert.equal(navigation.loadingOlder, false);
  assert.equal(navigation.canLoadOlder, false);
});

test("a failed older page preserves the chart and retries only on user action", async () => {
  const beforeValues: number[] = [];
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async (before) => {
      beforeValues.push(before);
      if (beforeValues.length === 1) throw new Error("network failure");
      return page(9_760);
    },
    onChange: () => {},
  });
  navigation.zoom(0.25);
  await settle();
  assert.deepEqual(beforeValues, [10_000]);
  assert.equal(navigation.candles.length, 240);
  assert.equal(navigation.viewport.count, 240);
  assert.match(navigation.historyMessage, /失败.*保留.*重试/);
  assert.equal(navigation.needsOlder, true);
  navigation.continueLoading();
  await settle();
  assert.deepEqual(beforeValues, [10_000, 10_000]);
  assert.equal(navigation.viewport.count, 480);
  assert.equal(navigation.historyMessage, "");
});

test("a failed request for an abandoned range does not overwrite reset status", async () => {
  const pending = deferred<CandleHistoryPage>();
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => pending.promise,
    onChange: () => {},
  });
  navigation.zoom(0.25);
  navigation.reset();
  pending.reject(new Error("obsolete network failure"));
  await settle();
  assert.deepEqual(navigation.viewport, { start: 120, count: 120 });
  assert.equal(navigation.historyMessage, "");
  assert.equal(navigation.loadingOlder, false);
  assert.equal(navigation.needsOlder, false);
});

test("empty and sparse pages advance their scan cursor, with at most four pages per batch", async () => {
  const beforeValues: number[] = [];
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async (before) => {
      beforeValues.push(before);
      return { candles: beforeValues.length === 5 ? [candle(before - 1)] : [], nextBefore: before - 240 };
    },
    onChange: () => {},
  });
  navigation.pan(-121);
  await settle();
  assert.deepEqual(beforeValues, [10_000, 9_760, 9_520, 9_280]);
  assert.equal(navigation.candles.length, 240);
  assert.equal(navigation.needsOlder, true);
  assert.equal(navigation.canLoadOlder, true);
  assert.match(navigation.historyMessage, /尚未确认历史起点.*继续查询/);
  navigation.continueLoading();
  await settle();
  assert.deepEqual(beforeValues, [10_000, 9_760, 9_520, 9_280, 9_040]);
  assert.equal(navigation.candles.length, 241);
  assert.deepEqual(navigation.viewport, { start: 0, count: 120 });
  assert.equal(navigation.needsOlder, false);
});

test("prepending sorts and deduplicates older candles without replacing loaded data", async () => {
  const changes: number[] = [];
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => ({
      candles: [candle(9_999), candle(9_998), candle(9_999), { ...candle(10_000), close: 999 }],
      nextBefore: 9_760,
    }),
    onChange: (added) => changes.push(added),
  });
  navigation.pan(-122);
  await settle();
  assert.equal(navigation.candles.length, 242);
  assert.deepEqual(navigation.candles.slice(0, 3).map(({ openTime }) => openTime), [9_998, 9_999, 10_000]);
  assert.equal(navigation.candles[2].close, 101);
  assert.equal(changes.includes(2), true);
  assert.equal(navigation.needsOlder, false);
});

test("panning past 4,800 candles keeps full older pages and the next exclusive cursor", async () => {
  const cursors: number[] = [];
  const navigation = new ChartNavigation(page(10_000, 4_790), {
    loadPage: async (before) => { cursors.push(before); return page(before - 240); },
    onChange: () => {},
  });
  navigation.setViewport({ start: -100, count: 120 });
  await settle();
  assert.equal(navigation.candles.length, 5_030);
  assert.equal(navigation.candles[0].openTime, 9_760);
  assert.deepEqual(navigation.viewport, { start: 140, count: 120 });
  assert.equal(navigation.canLoadOlder, true);
  assert.equal(navigation.needsOlder, false);
  assert.equal(navigation.historyMessage, "");
  navigation.pan(-200);
  await settle();
  assert.deepEqual(cursors, [10_000, 9_760]);
  assert.deepEqual(navigation.viewport, { start: 180, count: 120 });
  assert.equal(navigation.candles.length, 5_270);
  assert.equal(navigation.candles[0].openTime, 9_520);
  assert.equal(navigation.candles.at(-1)?.openTime, 14_789);
});

test("completed history allows extra zoom without requesting more data regardless of size", async () => {
  for (const initial of [page(0, 1), page(0, 9), page(0), page(0, 12_000)]) {
    let requests = 0;
    const clock = fakeClock();
    const navigation = new ChartNavigation(initial, {
      ...clock,
      loadPage: async () => { requests += 1; return page(0); }, onChange: () => {},
    });
    const total = initial.candles.length;
    const reset = navigation.viewport;
    navigation.startPrefetch();
    navigation.setViewport({ start: 0, count: total });
    navigation.zoom(0.8);
    assert.deepEqual(navigation.viewport, { start: -total * 0.25, count: total * 1.25 });
    navigation.zoom(0.01);
    assert.equal(navigation.maximumViewportCount, total * 2);
    assert.deepEqual(navigation.viewport, { start: -total, count: total * 2 });
    navigation.zoom(0.5);
    assert.deepEqual(navigation.viewport, { start: -total, count: total * 2 });
    navigation.zoom(2);
    assert.deepEqual(navigation.viewport, { start: 0, count: total });
    navigation.continueLoading();
    navigation.reset();
    assert.deepEqual(navigation.viewport, reset);
    await clock.advance(10_000);
    assert.equal(requests, 0);
    assert.equal(clock.pending(), 0);
    assert.equal(navigation.historyStartReached, true);
  }
});

test("pending zoom resolves around its anchor when the final page is empty or partial", async () => {
  for (const added of [0, 60]) {
    for (const requestedCount of [400, 2_400]) {
      const pending = deferred<CandleHistoryPage>();
      let requests = 0;
      const navigation = new ChartNavigation(page(10_000), {
        loadPage: async () => { requests += 1; return pending.promise; }, onChange: () => {},
      });
      const anchor = 0.25;
      const anchorTime = 10_000 + navigation.viewport.start + navigation.viewport.count * anchor;
      navigation.zoom(navigation.viewport.count / requestedCount, anchor);
      assert.equal(navigation.viewport.count, 240);
      pending.resolve({ ...page(10_000 - added, added), historyComplete: true });
      await settle();
      const count = Math.min(requestedCount, (240 + added) * 2);
      assert.equal(navigation.viewport.count, count);
      assert.equal(navigation.candles[0].openTime + navigation.viewport.start + count * anchor, anchorTime);
      assert.equal(navigation.needsOlder, false);
      assert.equal(navigation.historyStartReached, true);
      navigation.continueLoading();
      await settle();
      assert.equal(requests, 1);
    }
  }
});

test("pending zoom keeps its pointer anchor past 4,800 candles and waits for the actual origin", async () => {
  for (const live of [false, true]) {
    const pending = deferred<CandleHistoryPage>();
    const last = deferred<CandleHistoryPage>();
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000, 4_790), {
      loadPage: async () => ++requests === 1 ? pending.promise : last.promise, onChange: () => {},
    });
    const anchor = 0.25;
    const anchorTime = () => navigation.candles[0].openTime + navigation.viewport.start
      + navigation.viewport.count * anchor;
    const original = anchorTime();
    navigation.zoom(0.01, anchor);
    if (live) navigation.mergeRecentCandles(page(14_790, 20).candles);
    pending.resolve(page(9_760));
    await settle();
    const total = live ? 5_050 : 5_030;
    assert.equal(navigation.candles.length, total);
    assert.equal(navigation.viewport.count, total);
    assert.equal(anchorTime(), original);
    assert.equal(navigation.canLoadOlder, true);
    assert.equal(navigation.needsOlder, true);
    assert.equal(navigation.historyStartReached, false);
    assert.equal(requests, 2);
    last.resolve({ ...page(9_760, 0), historyComplete: true });
    await settle();
    assert.equal(navigation.viewport.count, total * 2);
    assert.equal(anchorTime(), original);
    assert.equal(navigation.canLoadOlder, false);
    assert.equal(navigation.needsOlder, false);
    assert.equal(navigation.historyStartReached, true);
    assert.equal(requests, 2);
  }
});

test("live appends retain the expanded scale and follow only an aligned latest edge", () => {
  for (const initial of [page(0), page(0, 12_000)]) {
    for (const anchor of [0.5, 1]) {
      const navigation = new ChartNavigation(initial, {
        loadPage: async () => { throw new Error("unexpected request"); }, onChange: () => {},
      });
      const total = initial.candles.length;
      navigation.setViewport({ start: 0, count: total });
      navigation.zoom(0.5, anchor);
      const before = navigation.viewport;
      const startTime = navigation.candles[0].openTime + before.start;
      const nextTime = navigation.candles.at(-1)!.openTime + 1;
      navigation.mergeRecentCandles([candle(nextTime)]);
      assert.equal(navigation.viewport.count, before.count);
      assert.equal(navigation.candles[0].openTime + navigation.viewport.start,
        startTime + (anchor === 1 ? 1 : 0));
      assert.equal(navigation.needsOlder, false);
    }
  }
});

test("a zero cursor honestly stops at the queryable history boundary", async () => {
  const navigation = new ChartNavigation(page(240), {
    loadPage: async () => page(0),
    onChange: () => {},
  });
  navigation.zoom(0.1);
  await settle();
  assert.equal(navigation.candles.length, 480);
  assert.deepEqual(navigation.viewport, { start: -480, count: 960 });
  assert.equal(navigation.canLoadOlder, false);
  assert.equal(navigation.historyStartReached, true);
  assert.match(navigation.historyMessage, /历史起点/);
});

test("confirmed origin stops demand and prefetch and keeps its status through pan and reset", async () => {
  const clock = fakeClock();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    ...clock,
    loadPage: async () => {
      requests += 1;
      return { ...page(9_760), historyComplete: true };
    },
    onChange: () => {},
  });
  navigation.startPrefetch();
  assert.equal(navigation.historyStartReached, false);
  navigation.pan(-500);
  await settle();
  assert.equal(navigation.historyStartReached, true);
  assert.equal(navigation.canLoadOlder, false);
  assert.equal(navigation.needsOlder, false);
  assert.equal(navigation.historyMessage, "已到达历史起点");
  navigation.pan(-500);
  navigation.continueLoading();
  navigation.reset();
  await clock.advance(10_000);
  assert.equal(requests, 1);
  assert.equal(clock.pending(), 0);
  assert.equal(navigation.historyMessage, "已到达历史起点");
});

test("confirmed empty older range establishes the first retained candle as the origin", async () => {
  const navigation = new ChartNavigation(page(10_000, 8), {
    loadPage: async () => ({ candles: [], nextBefore: 10_000, historyComplete: true }),
    onChange: () => {},
  });
  navigation.pan(-10);
  await settle();
  assert.equal(navigation.candles[0].openTime, 10_000);
  assert.equal(navigation.historyStartReached, true);
  assert.equal(navigation.canLoadOlder, false);
  assert.equal(navigation.viewport.count, 8);
});

test("short pages and four empty windows remain unconfirmed instead of inventing an origin", async () => {
  let calls = 0;
  const navigation = new ChartNavigation(page(10_000, 8), {
    loadPage: async (before) => { calls += 1; return { candles: [], nextBefore: before - 240 }; },
    onChange: () => {},
  });
  assert.equal(navigation.historyStartReached, false);
  navigation.pan(-20);
  await settle();
  assert.equal(calls, 4);
  assert.equal(navigation.historyStartReached, false);
  assert.equal(navigation.canLoadOlder, true);
  assert.equal(navigation.historyMessage, "尚未确认历史起点，可继续查询");
});

test("a final older page beyond 4,800 candles retains the actual origin", async () => {
  const navigation = new ChartNavigation(page(10_000, 4_790), {
    loadPage: async () => ({ ...page(9_760), historyComplete: true }),
    onChange: () => {},
  });
  navigation.pan(-4_800);
  await settle();
  assert.equal(navigation.candles[0].openTime, 9_760);
  assert.equal(navigation.historyStartReached, true);
  assert.equal(navigation.canLoadOlder, false);
  assert.equal(navigation.historyMessage, "已到达历史起点");
});

test("a large initial series keeps every candle and honors explicit source completion", () => {
  for (const count of [4_800, 4_801, 12_000]) {
    const navigation = new ChartNavigation({ ...page(1, count), historyComplete: true }, {
      loadPage: async () => { throw new Error("unexpected request"); }, onChange: () => {},
    });
    assert.equal(navigation.candles.length, count);
    assert.equal(navigation.candles[0].openTime, 1);
    assert.equal(navigation.historyStartReached, true);
    assert.equal(navigation.historyMessage, "已到达历史起点");
  }
});

test("confirmed all-empty history stops queries without creating a candle or flag", async () => {
  const navigation = new ChartNavigation({ candles: [], nextBefore: 10_000 }, {
    loadPage: async () => ({ candles: [], nextBefore: 9_760, historyComplete: true }),
    onChange: () => {},
  });
  navigation.continueLoading();
  await settle();
  assert.equal(navigation.canLoadOlder, false);
  assert.equal(navigation.historyStartReached, false);
  assert.match(navigation.historyMessage, /暂无可查询/);
});

test("an explicitly unconfirmed zero cursor does not manufacture an origin", () => {
  const navigation = new ChartNavigation({ ...page(0), historyComplete: false }, {
    loadPage: async () => { throw new Error("unexpected request"); }, onChange: () => {},
  });
  assert.equal(navigation.canLoadOlder, false);
  assert.equal(navigation.historyStartReached, false);
  assert.match(navigation.historyMessage, /历史起点尚未确认/);
});

test("invalid query time does not prove that the oldest loaded candle is the origin", async () => {
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => { throw new CandleHistoryError("invalid-time", "invalid cursor"); },
    onChange: () => {},
  });
  navigation.pan(-500);
  await settle();
  assert.equal(navigation.historyStartReached, false);
  assert.equal(navigation.canLoadOlder, false);
  assert.match(navigation.historyMessage, /时间无效/);
});

test("a late confirmed origin from a cancelled selection cannot establish a boundary", async () => {
  const pending = deferred<CandleHistoryPage>();
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => pending.promise, onChange: () => {},
  });
  navigation.pan(-500);
  navigation.cancel();
  pending.resolve({ ...page(9_760), historyComplete: true });
  await settle();
  assert.equal(navigation.historyStartReached, false);
  assert.equal(navigation.candles.length, 240);
});

test("origin metadata cooldown preserves candles and pauses demand and speculation", async () => {
  for (const delay of [60_000, 600_000]) {
    const clock = fakeClock();
    let calls = 0;
    const navigation = new ChartNavigation(page(10_000), {
      ...clock,
      loadPage: async (before) => {
        calls += 1;
        return { candles: [candle(before - 1)], nextBefore: before - 240,
          ...(calls === 1 ? { olderRetryAfterMs: delay } : { historyComplete: true }) };
      }, onChange: () => {},
    });
    navigation.startPrefetch(); navigation.pan(-500);
    await settle();
    assert.equal(calls, 1);
    assert.equal(navigation.candles.length, 241);
    assert.equal(navigation.historyStartReached, false);
    assert.match(navigation.historyMessage, /请求受限/);
    navigation.continueLoading(); await clock.advance(delay - 1);
    navigation.continueLoading(); await settle(); assert.equal(calls, 1);
    await clock.advance(1); navigation.continueLoading(); await settle();
    assert.equal(calls, 2);
    assert.equal(navigation.historyStartReached, true);
  }
});

test("initial metadata cooldown does not discard the first page or start prefetch", async () => {
  const clock = fakeClock();
  let calls = 0;
  const navigation = new ChartNavigation({ ...page(10_000, 80), olderRetryAfterMs: 60_000 }, {
    ...clock, loadPage: async () => { calls += 1; return page(9_760); }, onChange: () => {},
  });
  navigation.startPrefetch(); await clock.advance(2_000);
  assert.equal(calls, 0); assert.equal(navigation.candles.length, 80);
  navigation.pan(-80); await settle();
  assert.equal(calls, 0); assert.match(navigation.historyMessage, /请求受限/);
  navigation.cancel();
});

test("a nonadvancing cursor cannot spin or silently declare history exhausted", async () => {
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async (before) => { requests += 1; return { candles: [], nextBefore: before }; },
    onChange: () => {},
  });
  navigation.zoom(0.25);
  await settle();
  assert.equal(requests, 1);
  assert.equal(navigation.canLoadOlder, true);
  assert.equal(navigation.needsOlder, true);
  assert.match(navigation.historyMessage, /未返回更早.*重试/);
});

test("demand pacing credits network latency and skips the delay on cached ranges", async () => {
  for (const [duration, cached, expectedDelay] of [
    [75, false, 200], [220, false, 0], [2, true, 0],
  ] as const) {
    let elapsed = 0;
    const delays: number[] = [];
    const navigation = new ChartNavigation(page(10_000), {
      now: () => elapsed,
      schedule: (_callback, delay) => { delays.push(delay); return () => {}; },
      loadPage: async before => {
        elapsed += duration;
        // A rollover may leave only a few cached candles before the cursor.
        return cached ? { ...page(before - 3, 3), fromCache: true } : page(before - 240);
      },
      onChange: () => {},
    });
    navigation.zoom(0.01);
    await settle();
    assert.deepEqual(delays, [expectedDelay]);
    assert.equal(navigation.loadingOlder, true);
    navigation.cancel();
  }
});

test("a warm cache can finish prefetch immediately after the first lookup", async () => {
  const clock = fakeClock();
  const navigation = new ChartNavigation(page(10_000), {
    ...clock,
    loadPage: async before => ({ ...page(before - 240), fromCache: true }),
    onChange: () => {},
  });
  navigation.startPrefetch();
  await clock.advance(250);
  assert.equal(navigation.candles.length, 720);
  assert.equal(clock.pending(), 0);
});

test("prefetch warms a bounded left buffer at 250ms per page without moving the visible candles", async () => {
  const clock = fakeClock();
  const requests: number[] = [];
  const changes: number[] = [];
  const navigation = new ChartNavigation(page(10_000), {
    ...clock,
    loadPage: async (before) => { requests.push(before); return page(before - 240); },
    onChange: (added) => changes.push(added),
  });
  const visibleTime = navigation.candles[navigation.viewport.start].openTime;
  navigation.startPrefetch();
  navigation.startPrefetch();
  assert.equal(clock.pending(), 1);
  await clock.advance(249);
  assert.deepEqual(requests, []);
  await clock.advance(1);
  assert.deepEqual(requests, [10_000]);
  assert.deepEqual(navigation.viewport, { start: 360, count: 120 });
  assert.equal(navigation.historyMessage, "");
  await clock.advance(250);
  assert.deepEqual(requests, [10_000, 9_760]);
  assert.equal(navigation.candles.length, 720);
  assert.deepEqual(navigation.viewport, { start: 600, count: 120 });
  assert.equal(navigation.candles[navigation.viewport.start].openTime, visibleTime);
  assert.deepEqual(changes.filter((added) => added > 0), [240, 240]);
  assert.equal(clock.pending(), 0);
  await clock.advance(100_000);
  assert.equal(requests.length, 2);
});

test("approaching the buffered left edge schedules more history before any candle is missing", async () => {
  const clock = fakeClock();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000, 720), {
    ...clock,
    loadPage: async (before) => { requests += 1; return page(before - 240); },
    onChange: () => {},
  });
  navigation.startPrefetch();
  assert.equal(clock.pending(), 0);
  navigation.pan(-150);
  assert.equal(navigation.needsOlder, false);
  assert.deepEqual(navigation.viewport, { start: 450, count: 120 });
  assert.equal(requests, 0);
  const firstVisible = navigation.candles[450].openTime;
  await clock.advance(250);
  assert.equal(requests, 1);
  assert.deepEqual(navigation.viewport, { start: 690, count: 120 });
  assert.equal(navigation.candles[690].openTime, firstVisible);
  assert.equal(clock.pending(), 0);
});

test("zoom-out prefetch tracks two visible screens and caps its buffer without stopping after four dense pages", async () => {
  const clock = fakeClock();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000, 720), {
    ...clock,
    loadPage: async (before) => { requests += 1; return page(before - 240); },
    onChange: () => {},
  });
  navigation.startPrefetch();
  navigation.zoom(0.25);
  assert.equal(navigation.viewport.count, 480);
  await clock.advance(750);
  assert.equal(requests, 3);
  assert.equal(navigation.viewport.start, 960);
  assert.equal(clock.pending(), 0);

  navigation.zoom(0.5);
  assert.equal(navigation.viewport.count, 960);
  await clock.advance(1_500);
  assert.equal(requests, 9);
  assert.equal(navigation.viewport.start, 1_920);
  assert.equal(clock.pending(), 0);

  navigation.zoom(0.5);
  assert.equal(navigation.viewport.count, 1_920);
  await clock.advance(1_000);
  assert.equal(requests, 13);
  assert.equal(navigation.viewport.start, 1_920);
  assert.equal(navigation.candles.length, 3_840);
  assert.equal(navigation.candles.at(-1)?.openTime, 10_719);
  assert.equal(clock.pending(), 0);
  await clock.advance(100_000);
  assert.equal(requests, 13);
});

test("a slow response counts toward prefetch spacing without overlapping the next request", async () => {
  const clock = fakeClock();
  const first = deferred<CandleHistoryPage>();
  const started: number[] = [];
  const navigation = new ChartNavigation(page(10_000), {
    ...clock,
    loadPage: async (before) => {
      started.push(clock.now());
      return started.length === 1 ? first.promise : page(before - 240);
    },
    onChange: () => {},
  });
  navigation.startPrefetch();
  await clock.advance(1_250);
  assert.deepEqual(started, [250]);
  assert.equal(clock.pending(), 0);
  first.resolve(page(9_760));
  await settle();
  assert.deepEqual(started, [250]);
  await clock.advance(0);
  assert.deepEqual(started, [250, 1_250]);
  assert.equal(navigation.candles.length, 720);
  assert.equal(clock.pending(), 0);
});

test("foreground demand bypasses a queued prefetch delay and cancels that timer", async () => {
  const clock = fakeClock();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    ...clock,
    loadPage: async (before) => { requests += 1; return page(before - 240); },
    onChange: () => {},
  });
  navigation.startPrefetch();
  navigation.zoom(0.25);
  assert.equal(requests, 1);
  assert.equal(clock.pending(), 0);
  await settle();
  assert.equal(navigation.viewport.count, 480);
  assert.equal(clock.pending(), 1);
  navigation.cancel();
  await clock.advance(10_000);
  assert.equal(requests, 1);
});

test("demand arriving during prefetch reuses its request and continues paced foreground batches", async () => {
  const clock = fakeClock();
  const pending = deferred<CandleHistoryPage>();
  const requests: number[] = [];
  let inFlight = 0;
  let peakInFlight = 0;
  const navigation = new ChartNavigation(page(10_000), {
    ...clock,
    loadPage: async (before) => {
      requests.push(before);
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      try { return requests.length === 1 ? await pending.promise : page(before - 240); }
      finally { inFlight -= 1; }
    },
    onChange: () => {},
  });
  navigation.startPrefetch();
  await clock.advance(250);
  navigation.zoom(0.01);
  assert.equal(requests.length, 1);
  assert.match(navigation.historyMessage, /正在加载/);
  pending.resolve(page(9_760));
  await settle();
  assert.equal(peakInFlight, 1);
  assert.deepEqual(requests, [10_000, 9_760, 9_520, 9_280]);
  assert.equal(navigation.candles.length, 1_200);
  assert.equal(navigation.needsOlder, true);
  assert.match(navigation.historyMessage, /正在加载/);
  assert.equal(clock.pending(), 1);
  assert.equal(navigation.loadingOlder, true);
  await clock.advance(499);
  assert.equal(requests.length, 4);
  await clock.advance(1);
  assert.equal(requests.length, 8);
  assert.equal(peakInFlight, 1);
  navigation.cancel();
  assert.equal(clock.pending(), 0);
});

test("dense history loads 12,000 candles in paced batches and stops at the requested zoom", async () => {
  const clock = fakeClock();
  const started: number[] = [];
  const renderedCounts: number[] = [];
  let inFlight = 0;
  let peakInFlight = 0;
  const navigation = new ChartNavigation(page(20_000), {
    ...clock,
    loadPage: async (before) => {
      started.push(clock.now());
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await settle();
      inFlight -= 1;
      return page(before - 240);
    },
    onChange: (added) => {
      if (added > 0) renderedCounts.push(navigation.viewport.count);
    },
  });
  navigation.zoom(0.01);
  for (let pageNumber = 0; pageNumber < 4; pageNumber += 1) await settle();
  assert.deepEqual(renderedCounts, [480, 720, 960, 1_200]);
  assert.equal(started.length, 4);
  assert.equal(clock.pending(), 1);
  await clock.advance(499);
  assert.equal(started.length, 4);
  for (let batch = 0; batch < 12; batch += 1) {
    await clock.advance(batch === 0 ? 1 : 500);
    for (let pageNumber = 0; pageNumber < 4; pageNumber += 1) await settle();
  }
  assert.equal(peakInFlight, 1);
  assert.deepEqual(started, Array.from({ length: 49 }, (_, i) => Math.floor(i / 4) * 500));
  assert.deepEqual(renderedCounts, Array.from({ length: 49 }, (_, i) => (i + 2) * 240));
  assert.equal(navigation.candles.length, 12_000);
  assert.equal(navigation.candles[0].openTime, 8_240);
  assert.equal(navigation.candles.at(-1)?.openTime, 20_239);
  assert.deepEqual(navigation.viewport, { start: 0, count: 12_000 });
  assert.equal(navigation.canLoadOlder, true);
  assert.equal(navigation.needsOlder, false);
  assert.equal(navigation.loadingOlder, false);
  assert.equal(navigation.historyMessage, "");
  assert.equal(clock.pending(), 0);
  await clock.advance(100_000);
  assert.equal(started.length, 49);
});

for (const action of ["reset", "zoom-in", "End", "loaded-pan", "cancel"] as const) {
  test(`${action} cancels a queued dense-history batch without restoring the old zoom`, async () => {
    const clock = fakeClock();
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      ...clock,
      loadPage: async (before) => { requests += 1; return page(before - 240); },
      onChange: () => {},
    });
    navigation.zoom(0.01);
    await settle();
    assert.equal(requests, 4);
    assert.equal(clock.pending(), 1);
    if (action === "reset") navigation.reset();
    else if (action === "zoom-in") navigation.zoom(2);
    else if (action === "End") navigation.pan(Number.POSITIVE_INFINITY);
    else if (action === "loaded-pan") navigation.setViewport({ start: 100, count: 120 });
    else navigation.cancel();
    const visible = navigation.viewport;
    assert.equal(clock.pending(), 0);
    assert.equal(navigation.loadingOlder, false);
    await clock.advance(10_000);
    assert.equal(requests, 4);
    assert.deepEqual(navigation.viewport, visible);
  });
}

test("a queued dense batch honors a replacement historical range without bypassing its pacing", async () => {
  const clock = fakeClock();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    ...clock,
    loadPage: async (before) => { requests += 1; return page(before - 240); },
    onChange: () => {},
  });
  navigation.zoom(0.01);
  await settle();
  navigation.setViewport({ start: -100, count: 120 });
  assert.match(navigation.historyMessage, /正在加载/);
  const firstVisible = navigation.candles[0].openTime + navigation.viewport.start;
  await clock.advance(499);
  assert.equal(requests, 4);
  await clock.advance(1);
  assert.equal(requests, 5);
  assert.deepEqual(navigation.viewport, { start: 140, count: 120 });
  assert.equal(navigation.candles[0].openTime + navigation.viewport.start, firstVisible);
  assert.equal(navigation.needsOlder, false);
  assert.equal(clock.pending(), 0);
});

test("a live append reaching 4,800 preserves queued older work until the user changes course", async () => {
  const clock = fakeClock();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000, 3_600), {
    ...clock,
    loadPage: async (before) => { requests += 1; return page(before - 240); },
    onChange: () => {},
  });
  navigation.zoom(0.01);
  await settle();
  assert.equal(requests, 4);
  assert.equal(clock.pending(), 1);
  navigation.mergeRecentCandles(page(13_600).candles);
  assert.equal(navigation.candles.length, 4_800);
  assert.equal(navigation.viewport.count, 4_800);
  assert.equal(navigation.needsOlder, true);
  assert.equal(clock.pending(), 1);
  await clock.advance(500);
  assert.equal(requests, 8);
  assert.equal(navigation.candles.length, 5_760);
  assert.equal(navigation.candles[0].openTime, 8_080);
  assert.equal(navigation.candles.at(-1)?.openTime, 13_839);
  assert.equal(navigation.needsOlder, true);
  navigation.reset();
  assert.equal(clock.pending(), 0);
  await clock.advance(10_000);
  assert.equal(requests, 8);
  assert.deepEqual(navigation.viewport, { start: 5_640, count: 120 });
});

for (const failure of ["sparse", "empty", "duplicate", "nonadvancing", "network"] as const) {
  test(`${failure} history stops dense automatic continuation and repeated gestures cannot restart it`, async () => {
    const clock = fakeClock();
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      ...clock,
      loadPage: async (before) => {
        requests += 1;
        if (requests !== 8) return page(before - 240);
        if (failure === "network") throw new Error("offline");
        return {
          candles: failure === "sparse" ? [candle(before - 1)]
            : failure === "duplicate" ? page(before).candles : [],
          nextBefore: failure === "nonadvancing" ? before : before - 240,
        };
      },
      onChange: () => {},
    });
    navigation.zoom(0.01);
    await settle();
    await clock.advance(500);
    assert.equal(requests, 8);
    assert.equal(navigation.needsOlder, true);
    assert.equal(clock.pending(), 0);
    for (let gesture = 0; gesture < 50; gesture += 1) {
      navigation.setViewport({ start: -119, count: 120 });
      navigation.zoom(0.9);
      await settle();
    }
    await clock.advance(10_000);
    assert.equal(requests, 8);
    assert.equal(clock.pending(), 0);
    navigation.continueLoading();
    await settle();
    assert.equal(requests, 9);
    assert.equal(navigation.needsOlder, false);
  });
}

for (const status of [429, 403]) {
  test(`HTTP ${status} during an automatic batch stops all continuation until explicit retry after cooldown`, async () => {
    const clock = fakeClock();
    const cooldown = status === 403 ? 600_000 : 60_000;
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      ...clock,
      loadPage: async (before) => {
        requests += 1;
        if (requests === 5) throw new CandleHistoryError("http", "rate limited", status);
        return page(before - 240);
      },
      onChange: () => {},
    });
    navigation.zoom(0.01);
    await settle();
    await clock.advance(500);
    assert.equal(requests, 5);
    assert.equal(clock.pending(), 0);
    assert.match(navigation.historyMessage, /请求受限/);
    await clock.advance(cooldown - 1);
    navigation.continueLoading();
    assert.equal(requests, 5);
    await clock.advance(1);
    assert.equal(requests, 5);
    navigation.continueLoading();
    await settle();
    assert.equal(requests, 9);
    navigation.cancel();
    assert.equal(clock.pending(), 0);
  });
}

test("origin metadata cooldown on the fourth full page prevents a healthy batch from scheduling continuation", async () => {
  for (const delay of [60_000, 600_000]) {
    const clock = fakeClock();
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      ...clock,
      loadPage: async (before) => {
        requests += 1;
        return { ...page(before - 240), ...(requests === 4 ? { olderRetryAfterMs: delay } : {}) };
      },
      onChange: () => {},
    });
    navigation.zoom(0.01);
    await settle();
    assert.equal(requests, 4);
    assert.equal(navigation.candles.length, 1_200);
    assert.equal(clock.pending(), 0);
    assert.equal(navigation.loadingOlder, false);
    assert.match(navigation.historyMessage, /请求受限/);
    await clock.advance(delay - 1);
    navigation.continueLoading();
    assert.equal(requests, 4);
    await clock.advance(1);
    assert.equal(requests, 4);
    navigation.continueLoading();
    await settle();
    assert.equal(requests, 8);
    assert.equal(navigation.loadingOlder, true);
    navigation.cancel();
  }
});

for (const action of ["reset", "zoom-in", "End"] as const) {
  test(`an in-flight prefetch preserves ${action} and its visible scale`, async () => {
    const clock = fakeClock();
    const pending = deferred<CandleHistoryPage>();
    const navigation = new ChartNavigation(page(10_000), {
      ...clock,
      loadPage: async () => pending.promise,
      onChange: () => {},
    });
    navigation.startPrefetch();
    await clock.advance(250);
    navigation.zoom(0.01);
    if (action === "reset") navigation.reset();
    else if (action === "zoom-in") navigation.zoom(2);
    else navigation.pan(Number.POSITIVE_INFINITY);
    const current = navigation.viewport;
    const visibleStart = navigation.candles[0].openTime + current.start;
    pending.resolve(page(9_760));
    await settle();
    assert.equal(navigation.viewport.count, current.count);
    assert.equal(navigation.candles[0].openTime + navigation.viewport.start, visibleStart);
    assert.equal(navigation.needsOlder, false);
    navigation.cancel();
  });
}

test("prefetch waits after completion, and cancellation aborts its request and discards a late page", async () => {
  const clock = fakeClock();
  const pending = deferred<CandleHistoryPage>();
  let requests = 0;
  let signal: AbortSignal | undefined;
  let changes = 0;
  const navigation = new ChartNavigation(page(10_000), {
    ...clock,
    loadPage: async (_before, requestSignal) => {
      requests += 1;
      signal = requestSignal;
      return pending.promise;
    },
    onChange: () => { changes += 1; },
  });
  navigation.startPrefetch();
  await clock.advance(10_000);
  assert.equal(requests, 1);
  assert.equal(clock.pending(), 0);
  navigation.cancel();
  const finalChanges = changes;
  assert.equal(signal?.aborted, true);
  pending.resolve(page(9_760));
  await settle();
  await clock.advance(10_000);
  assert.equal(requests, 1);
  assert.equal(changes, finalChanges);
  assert.equal(navigation.candles.length, 240);
});

for (const failure of ["empty", "nonadvancing", "network"] as const) {
  test(`${failure} prefetch pauses silently until a successful explicit demand fetch`, async () => {
    const clock = fakeClock();
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      ...clock,
      loadPage: async (before) => {
        requests += 1;
        if (requests === 1) {
          if (failure === "network") throw new Error("offline");
          return { candles: [], nextBefore: failure === "empty" ? before - 240 : before };
        }
        return page(before - 240);
      },
      onChange: () => {},
    });
    navigation.startPrefetch();
    await clock.advance(100_000);
    assert.equal(requests, 1);
    assert.equal(navigation.historyMessage, "");
    navigation.pan(-20);
    navigation.reset();
    navigation.startPrefetch();
    await clock.advance(100_000);
    assert.equal(requests, 1);
    navigation.zoom(0.25);
    await settle();
    assert.equal(requests, 2);
    assert.equal(navigation.viewport.count, 480);
    assert.equal(clock.pending(), 1);
    navigation.cancel();
  });
}

test("sparse prefetch performs no more than four paced pages per refill", async () => {
  const clock = fakeClock();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    ...clock,
    loadPage: async (before) => {
      requests += 1;
      return { candles: [candle(before - 1)], nextBefore: before - 240 };
    },
    onChange: () => {},
  });
  navigation.startPrefetch();
  await clock.advance(100_000);
  assert.equal(requests, 4);
  assert.equal(navigation.candles.length, 244);
  assert.deepEqual(navigation.viewport, { start: 124, count: 120 });
  assert.equal(navigation.needsOlder, false);
  assert.equal(navigation.historyMessage, "");
  navigation.pan(-5);
  await clock.advance(100_000);
  assert.equal(requests, 4);
});

test("full aggregate pages can refill the prefetch buffer beyond four pages", async () => {
  const capacity = 34;
  const clock = fakeClock();
  let requests = 0;
  const navigation = new ChartNavigation({ ...page(10_000, capacity), capacity }, {
    ...clock,
    loadPage: async (before) => {
      requests += 1;
      return { ...page(before - capacity, capacity), capacity };
    },
    onChange: () => {},
  });
  navigation.startPrefetch();
  await clock.advance(100_000);
  assert.equal(requests, Math.ceil(480 / capacity));
  assert.equal(navigation.candles.length, (requests + 1) * capacity);
  assert.equal(clock.pending(), 0);
  navigation.cancel();
});

test("dense prefetch pages do not reset the four-sparse-page budget within the same refill", async () => {
  const clock = fakeClock();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000, 1_200), {
    ...clock,
    loadPage: async (before) => {
      requests += 1;
      return requests % 2 === 0 ? page(before - 240)
        : { candles: [candle(before - 1)], nextBefore: before - 240 };
    },
    onChange: () => {},
  });
  navigation.setViewport({ start: 240, count: 960 });
  navigation.startPrefetch();
  await clock.advance(100_000);
  assert.equal(requests, 7);
  assert.equal(navigation.candles.length, 1_924);
  assert.deepEqual(navigation.viewport, { start: 964, count: 960 });
  assert.equal(clock.pending(), 0);
  assert.equal(navigation.needsOlder, false);
});

for (const status of [429, 403]) {
  test(`HTTP ${status} pauses speculative work and repeated manual retries until the cooldown expires`, async () => {
    const clock = fakeClock();
    const cooldown = status === 403 ? 600_000 : 60_000;
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      ...clock,
      loadPage: async (before) => {
        requests += 1;
        if (requests === 1) throw new CandleHistoryError("http", "rate limited", status);
        return page(before - 240);
      },
      onChange: () => {},
    });
    navigation.startPrefetch();
    await clock.advance(250);
    navigation.zoom(0.25);
    navigation.continueLoading();
    navigation.pan(-1);
    assert.equal(requests, 1);
    assert.match(navigation.historyMessage, /请求受限.*稍后重试/);
    assert.equal(clock.pending(), 0);
    await clock.advance(cooldown - 1);
    navigation.continueLoading();
    assert.equal(requests, 1);
    await clock.advance(1);
    assert.equal(requests, 1);
    navigation.reset();
    navigation.zoom(0.25);
    await settle();
    assert.equal(requests, 2);
    assert.equal(navigation.viewport.count, 480);
    assert.equal(clock.pending(), 1);
    navigation.cancel();
  });
}

test("prefetch can cross 4,800 candles and still stops when the left buffer is ready", async () => {
  const clock = fakeClock();
  const cursors: number[] = [];
  const navigation = new ChartNavigation(page(10_000, 4_800), {
    ...clock,
    loadPage: async (before) => { cursors.push(before); return page(before - 240); },
    onChange: () => {},
  });
  navigation.startPrefetch();
  assert.equal(clock.pending(), 0);
  navigation.setViewport({ start: 0, count: 120 });
  await clock.advance(10_000);
  assert.deepEqual(cursors, [10_000, 9_760]);
  assert.equal(navigation.candles.length, 5_280);
  assert.deepEqual(navigation.viewport, { start: 480, count: 120 });
  assert.equal(navigation.candles[navigation.viewport.start].openTime, 10_000);
  assert.equal(clock.pending(), 0);
});

test("prefetch never starts on an empty initial range or at a historical boundary", async () => {
  const clock = fakeClock();
  let requests = 0;
  for (const initial of [{ candles: [], nextBefore: 10_000 }, page(0, 4_800), page(0)]) {
    const navigation = new ChartNavigation(initial, {
      ...clock,
      loadPage: async () => { requests += 1; return page(0); },
      onChange: () => {},
    });
    navigation.startPrefetch();
    await clock.advance(10_000);
    assert.equal(clock.pending(), 0);
    navigation.cancel();
  }
  assert.equal(requests, 0);
});

test("both data ends allow blank-space pan even when all data are visible or history cannot grow", () => {
  let requests = 0;
  for (const initial of [page(0, 1), page(0, 8), page(0), page(0, 12_000)]) {
    const navigation = new ChartNavigation(initial, {
      loadPage: async () => { requests += 1; return page(0); },
      onChange: () => {},
    });
    const count = navigation.viewport.count;
    const geometry = candleBarGeometry(1_200, count);
    navigation.pan(-1e300);
    assert.deepEqual(navigation.viewport, { start: 1 - count, count });
    assert.deepEqual(candleViewportBounds(navigation.viewport, navigation.candles.length), {
      startIndex: 0, endIndex: 1,
    });
    navigation.pan(1e300);
    assert.deepEqual(navigation.viewport, { start: initial.candles.length - 1, count });
    assert.deepEqual(candleViewportBounds(navigation.viewport, navigation.candles.length), {
      startIndex: initial.candles.length - 1, endIndex: initial.candles.length,
    });
    assert.deepEqual(candleBarGeometry(1_200, navigation.viewport.count), geometry);
    navigation.pan(Number.POSITIVE_INFINITY);
    assert.deepEqual(navigation.viewport, { start: initial.candles.length - count, count });
    assert.equal(navigation.needsOlder, false);
  }
  assert.equal(requests, 0);
});

test("an extreme older drag bounds its demand and preserves the end candle while a page is pending", async () => {
  const pending = deferred<CandleHistoryPage>();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => { requests += 1; return pending.promise; },
    onChange: () => {},
  });
  navigation.pan(Number.NEGATIVE_INFINITY);
  assert.deepEqual(navigation.viewport, { start: -119, count: 120 });
  assert.equal(requests, 1);
  const oldCandlePosition = 0.5 - navigation.viewport.start;
  pending.resolve(page(9_760));
  await settle();
  assert.deepEqual(navigation.viewport, { start: 121, count: 120 });
  assert.equal(240.5 - navigation.viewport.start, oldCandlePosition);
  assert.equal(navigation.needsOlder, false);
  assert.equal(requests, 1);
});

test("a sparse older response fills blank space without stretching or moving the loaded candles", async () => {
  const pending = deferred<CandleHistoryPage>();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async (before) => {
      requests += 1;
      if (requests === 1) return pending.promise;
      return { candles: [], nextBefore: before - 240 };
    },
    onChange: () => {},
  });
  navigation.setViewport({ start: -80.25, count: 120 });
  pending.resolve({ candles: [candle(9_997), candle(9_999)], nextBefore: 9_760 });
  await settle();
  assert.equal(requests, 4);
  assert.deepEqual(navigation.viewport, { start: -78.25, count: 120 });
  assert.deepEqual(candleViewportBounds(navigation.viewport, 242), { startIndex: 0, endIndex: 42 });
  assert.equal(navigation.needsOlder, true);
  assert.match(navigation.historyMessage, /尚未确认历史起点.*继续查询/);
});

test("starting a drag while a large zoom waits uses the visible scale and clears hidden demand", async () => {
  const pending = deferred<CandleHistoryPage>();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => { requests += 1; return pending.promise; },
    onChange: () => {},
  });
  navigation.zoom(0.01);
  assert.deepEqual(navigation.viewport, { start: 0, count: 240 });
  navigation.pan(1e300);
  assert.deepEqual(navigation.viewport, { start: 239, count: 240 });
  assert.equal(navigation.needsOlder, false);
  pending.resolve(page(9_760));
  await settle();
  assert.deepEqual(navigation.viewport, { start: 479, count: 240 });
  assert.equal(requests, 1);
});

for (const action of ["reset", "zoom-in", "End"] as const) {
  test(`${action} after an older blank-space drag wins over late history`, async () => {
    const pending = deferred<CandleHistoryPage>();
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      loadPage: async () => { requests += 1; return pending.promise; },
      onChange: () => {},
    });
    navigation.pan(-1e300);
    if (action === "reset") navigation.reset();
    else if (action === "zoom-in") navigation.zoom(2, 1);
    else navigation.pan(Number.POSITIVE_INFINITY);
    const current = navigation.viewport;
    pending.resolve(page(9_760));
    await settle();
    assert.deepEqual(navigation.viewport, { start: current.start + 240, count: current.count });
    assert.equal(navigation.needsOlder, false);
    assert.equal(requests, 1);
  });
}

test("prefetch prepends behind a newer blank-space pan without changing its scale or latest position", async () => {
  const clock = fakeClock();
  const pending = deferred<CandleHistoryPage>();
  const navigation = new ChartNavigation(page(10_000), {
    ...clock,
    loadPage: async () => pending.promise,
    onChange: () => {},
  });
  navigation.startPrefetch();
  await clock.advance(250);
  navigation.pan(1e300);
  assert.deepEqual(navigation.viewport, { start: 239, count: 120 });
  pending.resolve(page(9_760));
  await settle();
  assert.deepEqual(navigation.viewport, { start: 479, count: 120 });
  assert.equal(navigation.candles.length - 0.5 - navigation.viewport.start, 0.5);
  navigation.cancel();
});

test("zooming out in newer blank space still fulfills its requested scale from bounded history", async () => {
  const pending = deferred<CandleHistoryPage>();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => { requests += 1; return pending.promise; },
    onChange: () => {},
  });
  navigation.pan(1e300);
  navigation.zoom(0.25, 0);
  assert.equal(requests, 1);
  assert.deepEqual(navigation.viewport, { start: 239, count: 240 });
  pending.resolve(page(9_760));
  await settle();
  assert.deepEqual(navigation.viewport, { start: 479, count: 480 });
  assert.equal(navigation.needsOlder, false);
  assert.equal(requests, 1);
});

test("a progressive larger zoom retains its pointer anchor through blank space and successive pages", async () => {
  const first = deferred<CandleHistoryPage>();
  const second = deferred<CandleHistoryPage>();
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async () => ++requests === 1 ? first.promise : second.promise,
    onChange: () => {},
  });
  navigation.setViewport({ start: 180, count: 120 });
  const anchor = navigation.candles[0].openTime + 180 + 120 * 0.25;
  const visibleAnchor = (): number => navigation.candles[0].openTime
    + navigation.viewport.start + navigation.viewport.count * 0.25;
  navigation.zoom(0.2, 0.25);
  assert.equal(navigation.viewport.count, 240);
  assert.equal(visibleAnchor(), anchor);
  first.resolve(page(9_760));
  await settle();
  assert.equal(requests, 2);
  assert.equal(navigation.viewport.count, 480);
  assert.equal(visibleAnchor(), anchor);
  second.resolve(page(9_520));
  await settle();
  assert.equal(navigation.viewport.count, 600);
  assert.equal(visibleAnchor(), anchor);
  assert.equal(navigation.needsOlder, false);
});

test("an empty series remains empty under both pan directions and zoom", () => {
  let requests = 0;
  const navigation = new ChartNavigation({ candles: [], nextBefore: 10_000 }, {
    loadPage: async () => { requests += 1; return page(9_760); },
    onChange: () => {},
  });
  navigation.pan(Number.NEGATIVE_INFINITY);
  navigation.pan(1e300);
  navigation.zoom(0.01);
  assert.deepEqual(navigation.viewport, { start: 0, count: 0 });
  assert.equal(requests, 0);
});

for (const failure of ["http", "nonadvancing"] as const) {
  test(`${failure} demand stops repeated drag retries at the same cursor until explicit continuation`, async () => {
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      loadPage: async (before) => {
        requests += 1;
        if (requests === 1) {
          if (failure === "http") throw new CandleHistoryError("http", "unavailable", 503);
          return { candles: [], nextBefore: before };
        }
        return page(before - 240);
      },
      onChange: () => {},
    });
    navigation.setViewport({ start: -1, count: 120 });
    await settle();
    const failureMessage = navigation.historyMessage;
    assert.match(failureMessage, /重试/);
    for (let move = 1; move <= 50; move += 1) {
      navigation.setViewport({ start: -move, count: 120 });
      await settle();
    }
    assert.equal(requests, 1);
    assert.equal(navigation.historyMessage, failureMessage);
    assert.deepEqual(navigation.viewport, { start: -50, count: 120 });
    assert.equal(navigation.needsOlder, true);
    navigation.continueLoading();
    await settle();
    assert.equal(requests, 2);
    assert.deepEqual(navigation.viewport, { start: 190, count: 120 });
    assert.equal(navigation.needsOlder, false);
    assert.equal(navigation.historyMessage, "");
  });
}

test("four sparse demand pages stay bounded while a held older drag keeps moving", async () => {
  let requests = 0;
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async (before) => {
      requests += 1;
      return { candles: [candle(before - 1)], nextBefore: before - 240 };
    },
    onChange: () => {},
  });
  navigation.pan(-1e300);
  await settle();
  assert.equal(requests, 4);
  assert.deepEqual(navigation.viewport, { start: -115, count: 120 });
  for (let move = 0; move < 50; move += 1) {
    navigation.setViewport({ start: -119, count: 120 });
    await settle();
  }
  assert.equal(requests, 4);
  assert.match(navigation.historyMessage, /尚未确认历史起点.*继续查询/);
  navigation.continueLoading();
  await settle();
  assert.equal(requests, 8);
  assert.deepEqual(navigation.viewport, { start: -115, count: 120 });
});

for (const retreat of ["pan", "reset"] as const) {
  test(`${retreat} to loaded candles permits one fresh later demand after a paused failure`, async () => {
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      loadPage: async () => { requests += 1; throw new Error("offline"); },
      onChange: () => {},
    });
    navigation.pan(-121);
    await settle();
    assert.equal(requests, 1);
    if (retreat === "pan") navigation.setViewport({ start: 0, count: 120 });
    else navigation.reset();
    assert.equal(navigation.needsOlder, false);
    navigation.setViewport({ start: -1, count: 120 });
    await settle();
    assert.equal(requests, 2);
    navigation.pan(-1);
    await settle();
    assert.equal(requests, 2);
  });
}

test("moving the wheel anchor during a pending zoom cannot throw the candles off either edge", async () => {
  for (const [first, second] of [[0.9, 0.8], [0.8, 0.9]]) {
    const older = deferred<CandleHistoryPage>(), last = deferred<CandleHistoryPage>();
    let requests = 0;
    const navigation = new ChartNavigation(page(10_000), {
      loadPage: () => ++requests === 1 ? older.promise : last.promise, onChange: () => {},
    });
    const timeAt = (ratio: number) => navigation.candles[0].openTime
      + navigation.viewport.start + navigation.viewport.count * ratio;
    navigation.zoom(0.01, first);
    const visible = navigation.viewport;
    const anchor = timeAt(second);
    navigation.zoom(0.8, second);
    assert.deepEqual(navigation.viewport, visible);
    assert.equal(requests, 1);

    older.resolve(page(9_760));
    await settle();
    assert.equal(navigation.viewport.count, 480);
    assert.equal(timeAt(second), anchor);
    const beforeFinal = navigation.viewport;
    const finalAnchor = timeAt(0.25);
    navigation.zoom(0.8, 0.25);
    assert.deepEqual(navigation.viewport, beforeFinal);
    last.resolve({ ...page(9_520), historyComplete: true });
    await settle();
    assert.equal(navigation.viewport.count, 1_440);
    assert.equal(timeAt(0.25), finalAnchor);
    assert.equal(navigation.historyStartReached, true);
  }
});

test("switching from pointer to button zoom preserves visible center and accumulated demand", async () => {
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: async before => page(before - 240), onChange: () => {},
  });
  navigation.zoom(0.25, 0.9);
  assert.deepEqual(navigation.viewport, { start: 12, count: 240 });
  navigation.zoom(0.8);
  assert.deepEqual(navigation.viewport, { start: 12, count: 240 });
  await settle();
  assert.deepEqual(navigation.viewport, { start: 312, count: 600 });
  assert.equal(navigation.needsOlder, false);
});

test("extreme pending demand preserves fractional positions and zoom-in supersedes it immediately", async () => {
  const older = deferred<CandleHistoryPage>();
  const navigation = new ChartNavigation(page(10_000), {
    loadPage: () => older.promise, onChange: () => {},
  });
  navigation.setViewport({ start: 100.125, count: 120 });
  navigation.zoom(Number.MIN_VALUE, 0.625);
  assert.deepEqual(navigation.viewport, { start: 25.125, count: 240 });
  navigation.zoom(0.5, 0.375);
  assert.deepEqual(navigation.viewport, { start: 25.125, count: 240 });
  navigation.zoom(2, 0.375);
  assert.deepEqual(navigation.viewport, { start: 70.125, count: 120 });
  assert.equal(navigation.needsOlder, false);
  older.resolve(page(9_760));
  await settle();
  assert.deepEqual(navigation.viewport, { start: 310.125, count: 120 });
});

function canvasInput() {
  let captured: number | undefined;
  let viewport = { start: 20, count: 100 };
  const zooms: [number, number | undefined][] = [];
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 10, top: 0, width: 600, height: 300 }),
    setPointerCapture: (id: number) => { captured = id; },
    hasPointerCapture: (id: number) => captured === id,
    releasePointerCapture: () => { captured = undefined; },
    focus() {},
  }) as unknown as HTMLCanvasElement;
  const button = () => new EventTarget() as HTMLButtonElement;
  const elements = {
    canvas, toggleCrosshair: button(), goToStart: button(), goToLatest: button(),
  };
  const input = bindChartInput(elements, {
    scale: { low: 1, high: 10, mode: "linear", ticks: [], plot: { left: 0, top: 0, width: 500, height: 250 } },
    clearCrosshair() {}, trackCrosshair() {}, toggleCrosshair() {}, scheduleDraw() {},
  }, { manualRange: null, setManualRange() {} }, {
    navigation: {
      setViewport(next) { viewport = next; },
      zoom(scale, anchor) { zooms.push([scale, anchor]); },
      pan() {},
    },
    candleCount: 300, get viewport() { return viewport; }, clearDateRange() {}, resetViewport() {},
  });
  function send(type: string, fields: Record<string, unknown>) {
    const event = Object.assign(new Event(type, { cancelable: true }), fields);
    canvas.dispatchEvent(event);
    return event.defaultPrevented;
  }
  return {
    elements, input, send, zooms, get viewport() { return viewport; },
    prepend(count: number) {
      viewport = { ...viewport, start: viewport.start + count };
      input.prependHistory(count);
    },
  };
}

test("a drag keeps its candle anchor when history arrives and releases capture on cancellation", () => {
  const chart = canvasInput();
  const pointer = { pointerId: 3, button: 0, isPrimary: true, clientX: 260, clientY: 100 };
  assert.equal(chart.send("pointerdown", pointer), true);
  assert.equal(chart.input.panning, true);
  assert.equal(chart.send("pointermove", { ...pointer, clientX: 210 }), true);
  assert.deepEqual(chart.viewport, { start: 30, count: 100 });
  chart.prepend(100);
  assert.equal(chart.send("pointermove", { ...pointer, clientX: 205 }), true);
  assert.deepEqual(chart.viewport, { start: 131, count: 100 });
  assert.equal(chart.send("pointercancel", pointer), true);
  assert.equal(chart.input.panning, false);
  assert.equal(chart.elements.canvas.hasPointerCapture(pointer.pointerId), false);
  assert.equal(chart.send("pointermove", pointer), false);
});

test("wheel and keyboard zoom reach navigation synchronously with the original factors", () => {
  const chart = canvasInput();
  assert.equal(chart.send("wheel", { clientX: 135, deltaY: -2, deltaMode: 1 }), true);
  assert.deepEqual(chart.zooms, [[Math.exp(32 * 0.002), 0.25]]);
  assert.equal(chart.send("keydown", { key: "+" }), true);
  assert.equal(chart.send("keydown", { key: "-" }), true);
  assert.deepEqual(chart.zooms.slice(1), [[1.4, undefined], [1 / 1.4, undefined]]);
  assert.equal(chart.send("keydown", { key: "+", ctrlKey: true }), false);
  assert.equal(chart.zooms.length, 3);
});
