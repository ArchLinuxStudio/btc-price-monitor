import assert from "node:assert/strict";
import test from "node:test";
import type { Candle } from "../src/candle-intervals.ts";
import { PATTERNS, patternsAt } from "../src/chart-pattern-model.ts";
import { parsePatternFilters, PatternIndex, patternNames } from "../src/chart-patterns.ts";
import { closedBarCount } from "../src/chart-replay-model.ts";

test("closed matches survive chart scope changes and are rebuilt on repairs and replay rewind", () => {
  const list = history(12);
  list[10] = { ...list[10], high: 16, close: 15, volume: 24 };
  list[11] = { ...list[11], high: 18, close: 17, volume: 30 };
  const prefs = parsePatternFilters({ period: 10, kinds: ["highBreak", "volume"] });
  const index = new PatternIndex();
  index.update(list, closedBarCount(list, "1m", 11 * 60_000), prefs, true);
  assert.equal(index.matches.length, 1);
  assert.equal(patternNames(index.at(10)!, prefs), "突破前10根最高价、放量 ≥ 10根均量 × 2");
  index.update(list, 12, prefs, true);
  assert.equal(index.lowerBound(11), 1);
  assert.equal(index.matches.length, 2);
  index.update(list, 10, prefs, true);
  assert.equal(index.at(10), undefined);
  assert.equal(index.matches.length, 0);
  index.update(list, 12, prefs, true);
  list[10] = { ...list[10], high: 22, close: 11, volume: 100 };
  index.invalidate(10);
  index.update(list, 12, prefs, true);
  assert.deepEqual(index.matches.map(h => h.kinds), [["volume"]]);
  index.update(list, 12, prefs, false);
  assert.equal(index.matches.length, 0);
  const prepended = [{ ...list[0], openTime: -60_000 }, ...list];
  index.update(prepended, 13, prefs, true);
  assert.equal(index.at(11)?.time, list[10].openTime);
  index.update(prepended, 13, { ...prefs, kinds: [] }, true);
  assert.equal(index.matches.length, 0);
});

test("filters preserve explicit empty selections and reject invalid stored values", () => {
  assert.deepEqual(parsePatternFilters({ kinds: [], loaded: true, pin: true, period: 50, multiple: 3 }),
    { kinds: [], loaded: true, pin: true, period: 50, multiple: 3, requireVolume: false });
  assert.deepEqual(parsePatternFilters({ period: -1, multiple: "3", kinds: ["__proto__"], pin: 1 }), parsePatternFilters(null));
  assert.deepEqual(parsePatternFilters({ kinds: ["inside", "inside"] }).kinds, ["inside"]);
});

test("volume confirmation requires both an enabled price condition and actual volume", () => {
  const bars = history(13);
  bars[10] = { ...bars[10], volume: 50 };
  bars[11] = { ...bars[11], high: 16, close: 15 };
  bars[12] = { ...bars[12], high: 19, close: 18, volume: 50 };
  const prefs = parsePatternFilters({ kinds: ["highBreak"], period: 10, requireVolume: true });
  const index = new PatternIndex();
  index.update(bars, 13, prefs, true);
  assert.deepEqual(index.matches.map(h => [h.index, h.kinds]), [[12, ["highBreak", "volume"]]]);
  index.update(bars, 13, prefs, false);
  assert.deepEqual(index.matches.map(h => h.index), [11, 12]);
});

function bar(open: number, close: number, low: number, high: number, volume?: number): Candle {
  return { openTime: 0, open, close, low, high, volume };
}

function scan(...bars: Candle[]) {
  return patternsAt(bars, bars.length - 1, 10, 2, true);
}

function history(n: number) {
  return Array.from({ length: n }, (_, i) => ({ ...bar(10, 12, 9, 13, 10), openTime: i * 60_000 }));
}

test("engulfing compares opposite bodies with at least one strictly wider edge", () => {
  const bear = bar(12, 10, 9, 14), bull = bar(10, 12, 9, 14);
  assert.deepEqual(scan(bear, bar(10, 13, 9, 14)), ["bullEngulf"]);
  assert.deepEqual(scan(bull, bar(13, 10, 9, 14)), ["bearEngulf"]);
  assert.deepEqual(scan(bear, bull), []);
  assert.deepEqual(scan(bull, bear), []);
  assert.deepEqual(scan(bear, bar(10.1, 13, 9, 14)), []);
  assert.deepEqual(scan(bull, bar(9, 13, 9, 14)), []);
  assert.deepEqual(scan(bar(11, 11, 9, 14), bull), []);
});

test("doji and long wicks respect inclusive decimal thresholds and short opposite shadows", () => {
  assert.deepEqual(scan(bar(7.00004, 7.00005, 7, 7.0001)), ["doji"]);
  assert.deepEqual(scan(bar(7.00004, 7.00006, 7, 7.00007)), ["lowerWick"]);
  assert.deepEqual(scan(bar(7.00003, 7.00001, 7, 7.00007)), ["upperWick"]);
  assert.deepEqual(scan(bar(19, 20, 10, 20)), ["doji"]);
  assert.deepEqual(scan(bar(14, 16, 10, 17.01)), []);
  assert.deepEqual(scan(bar(13.99, 15.99, 10, 16)), []);
  assert.deepEqual(scan(bar(11, 11, 11, 11)), []);
});

test("inside and outside require both strict wick edges and can coexist with body patterns", () => {
  const prev = bar(13, 11, 9, 15);
  assert.deepEqual(scan(prev, bar(10, 14, 10, 14)), ["bullEngulf", "inside"]);
  assert.deepEqual(scan(prev, bar(11, 13, 8, 16)), ["outside"]);
  assert.deepEqual(scan(prev, bar(11, 13, 9, 16)), []);
  assert.deepEqual(scan(prev, bar(11, 13, 10, 15)), []);
  assert.deepEqual(scan(prev, bar(12, 12, 12, 12)), []);
});

test("breakouts and volume compare only with a full prior observed window, excluding the evaluated bar", () => {
  for (const n of [10, 20, 50]) {
    const current = { ...bar(11, 14, 10, 15, 20), openTime: 90_000_000 };
    const bars = [...history(n), current];
    const tags = patternsAt(bars, n, n, 2, true);
    assert.deepEqual(tags, ["highBreak", "volume"]);
    assert.deepEqual(patternsAt([...bars, bar(11, 50, 1, 60, 1000)], n, n, 2, true), tags);
    assert.deepEqual(patternsAt([bar(11, 50, 1, 60, 1000), ...bars], n + 1, n, 2, true), tags);
    assert.deepEqual(patternsAt(bars.slice(1), n - 1, n, 2, true), []);
    assert.deepEqual(patternsAt(bars, n, n, 2, false), ["highBreak"]);
    assert.deepEqual(patternsAt(bars, n, n, 3, true), ["highBreak"]);
  }
  assert.deepEqual(scan(...history(10), bar(11, 13, 10, 15)), []);
  assert.deepEqual(scan(...history(10), bar(11, 9, 7, 12)), []);
  assert.deepEqual(scan(...history(10), bar(11, 8, 7, 12)), ["lowBreak"]);
});

test("missing or invalid quantities suppress volume only, while reported zeros count toward the mean", () => {
  const bars = history(10);
  const current = bar(11, 14, 10, 15, 18);
  for (const volume of [undefined, -1, Infinity, NaN]) {
    bars[0].volume = volume;
    assert.deepEqual(scan(...bars, current), ["highBreak"]);
  }
  bars[0].volume = 0;
  assert.deepEqual(scan(...bars, current), ["highBreak", "volume"]);
  assert.deepEqual(scan(...bars.map(b => ({ ...b, volume: 0 })), current), ["highBreak"]);
  assert.deepEqual(scan(...bars, { ...current, volume: undefined }), ["highBreak"]);
  const fractional = history(20).map(b => ({ ...b, volume: 0.1 }));
  assert.deepEqual(patternsAt([...fractional, { ...current, volume: 0.2 }], 20, 20, 2, true), ["highBreak", "volume"]);
  assert.deepEqual(patternsAt([...fractional, { ...current, volume: 0.19999 }], 20, 20, 2, true), ["highBreak"]);
});

test("invalid and reference bars cannot supply pattern context or corrupt valid single-bar matches", () => {
  const ref = { ...bar(13, 11, 10, 14), reference: true as const };
  assert.deepEqual(scan(ref, bar(11, 14, 9, 15)), []);
  assert.deepEqual(scan(ref, bar(14, 14, 9, 15)), ["doji"]);
  assert.deepEqual(scan(ref, ...history(9), bar(11, 14, 10, 15, 100)), []);
  assert.deepEqual(scan(...history(10), { ...ref, close: 15, high: 16, volume: 100 }), []);
  assert.deepEqual(scan(bar(10, 14, 12, 16)), []);
  assert.deepEqual(scan(bar(10, 14, 9, Infinity)), []);
  assert.deepEqual(scan(), []);
  assert.equal(Object.keys(PATTERNS).length, 10);
});
