import assert from "node:assert/strict";
import test from "node:test";
import type { Candle } from "../src/candle-intervals.ts";
import { anchorIndex, AnchoredVwap, canAnchorVwap, compareCloses } from "../src/chart-anchors.ts";

function bar(i: number, close: number, volume?: number): Candle {
  return { openTime: i * 60_000, open: close, high: close + 5, low: close - 2, close, volume };
}

test("timestamps follow prepends, never select a neighbor in a gap or look ahead in replay", () => {
  const bars = [bar(2, 90), bar(4, 120)];
  const time = bars[1].openTime;
  assert.equal(anchorIndex(bars, "1m", time), 1);
  assert.equal(anchorIndex(bars, "1m", time - 1), -1);
  assert.equal(anchorIndex(bars.slice(0, 1), "1m", time), -1);
  bars.unshift(bar(1, 80));
  assert.equal(anchorIndex(bars, "1m", time), 2);
  assert.equal(anchorIndex([], "1m", time), -1);
  assert.equal(anchorIndex(bars, "1m", undefined), -1);
});

test("comparison respects forex precision, signed moves and the reference boundary", () => {
  const base = bar(1, 7.12345);
  assert.equal(compareCloses(base, bar(2, 7.12344), 5), "−0.00001 (−0.00014%)");
  assert.equal(compareCloses(base, base, 5), "0.00000 (0.00%)");
  assert.equal(compareCloses(base, undefined), "—");
  const reference: Candle = { ...bar(1, 100), reference: true };
  assert.equal(compareCloses(reference, base), "—");
  assert.equal(compareCloses(reference, { ...bar(2, 110), reference: true }), "+10.00 (+10.00%)");
});

test("only real candles with a finite nonnegative quantity can anchor VWAP", () => {
  assert.ok(canAnchorVwap(bar(1, 100, 0)));
  for (const volume of [undefined, -1, NaN, Infinity]) assert.ok(!canAnchorVwap(bar(1, 100, volume)));
  assert.ok(!canAnchorVwap({ ...bar(1, 100, 5), reference: true }));
});

test("the anchored average weights typical prices from the selected candle including zero quantities", () => {
  const curve = new AnchoredVwap();
  const series = [bar(1, 1000, 200), bar(2, 150, 0), bar(3, 100, 2), bar(4, 130, 1), bar(6, 300, 0)];
  curve.update(series, 1);
  assert.ok(Number.isNaN(curve.valueAt(0)) && Number.isNaN(curve.valueAt(1)));
  assert.equal(curve.missingVolume(1), false);
  assert.equal(curve.valueAt(2), 101);
  assert.equal(curve.valueAt(3), 111);
  assert.equal(curve.valueAt(4), 111);
  curve.update(series, 3);
  assert.equal(curve.valueAt(4), 131);
  curve.update(series, -1);
  assert.ok(Number.isNaN(curve.valueAt(4)));
});

test("missing volume leaves the rest blank until repaired and a later anchor ignores earlier gaps", () => {
  const curve = new AnchoredVwap();
  const bars = [bar(1, 100, 1), bar(2, 105), bar(3, 110, 3)];
  curve.update(bars, 0);
  assert.equal(curve.valueAt(0), 101);
  assert.ok(curve.missingVolume(1) && curve.missingVolume(2) && Number.isNaN(curve.valueAt(2)));
  bars[1] = bar(2, 120, 2);
  curve.invalidate(1);
  curve.update(bars, 0);
  assert.equal(curve.missingVolume(2), false);
  assert.ok(Math.abs(curve.valueAt(2) - (101 + 242 + 333) / 6) < 1e-10);
  bars[1] = bar(2, 105);
  curve.update(bars, 2);
  assert.equal(curve.valueAt(2), 111);
});

test("incremental repairs, appends, prepends and rewind match independent batch calculations", () => {
  const curve = new AnchoredVwap();
  const bars = Array.from({ length: 600 }, (_, i) => bar(i + 1, 100 + i % 13, i % 5));
  function check(series: Candle[], anchor: number) {
    curve.update(series, anchor);
    let sum = 0, amount = 0;
    for (let i = anchor; i < series.length; i++) {
      const { high, low, close, volume } = series[i];
      amount += volume!;
      sum += (high + low + close) / 3 * volume!;
      if (amount) assert.ok(Math.abs(curve.valueAt(i) - sum / amount) < 1e-9);
    }
    assert.ok(Number.isNaN(curve.valueAt(series.length)));
  }
  check(bars, 32);
  bars[579] = bar(580, 215, 400);
  curve.invalidate(579);
  bars.push(bar(601, 122, 888));
  check(bars, 32);
  check([bar(0, 20, 1), ...bars], 33);
  check(bars.slice(0, 36), 32);
});
