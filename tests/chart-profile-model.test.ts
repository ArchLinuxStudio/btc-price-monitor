import assert from "node:assert/strict";
import test from "node:test";
import type { Candle } from "../src/candle-intervals.ts";
import { buildPriceProfile, profileIndexAt, type PriceProfile } from "../src/chart-profile-model.ts";

function bar(low: number, high: number, volume?: number, rising = true): Candle {
  return { openTime: 0, open: rising ? low : high, close: rising ? high : low, high, low, volume };
}

function profile(...args: Parameters<typeof buildPriceProfile>): PriceProfile {
  const result = buildPriceProfile(...args);
  assert.ok(typeof result === "object", String(result));
  return result;
}

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, expected), `${actual} vs ${expected}`);
}

test("volume conserves direction and fractional overlaps across equal price bins", () => {
  const bars = [bar(100, 104, 40), bar(100.5, 102.5, 60, false), bar(102, 102, 20), bar(104, 104, 4), bar(101, 103, 0)];
  const result = profile(bars, 0, 4, "volume", 4, 70);
  assert.equal(result.total, 124);
  assert.deepEqual(result.rows.map(row => row.up), [10, 10, 30, 14]);
  assert.deepEqual(result.rows.map(row => row.down), [15, 30, 15, 0]);
  assert.deepEqual(result.rows.map(row => row.total), [25, 40, 45, 14]);
  // 45 + 40 fits the target of 86.8. Adding the next adjacent bin would exceed it.
  assert.deepEqual([result.poc, result.vaLow, result.vaHigh, result.valueTotal], [2, 1, 2, 85]);
});

test("TPO counts each touched bin once per bar including the exact high and reaches the target", () => {
  const bars = [bar(100, 104), bar(100.5, 102, 1000, false), bar(103, 103), bar(104, 104, 0)];
  const result = profile(bars, 0, 3, "tpo", 4, 70);
  assert.equal(result.total, 9);
  assert.deepEqual(result.rows.map(row => row.up), [1, 1, 1, 3]);
  assert.deepEqual(result.rows.map(row => row.down), [1, 1, 1, 0]);
  assert.deepEqual([result.poc, result.vaLow, result.vaHigh, result.valueTotal], [3, 1, 3, 7]);
});

test("equal peaks use the middle then higher bin and equal neighbors expand nearest then higher", () => {
  const bars = [bar(1, 6, 50)];
  const even = profile(bars, 0, 0, "volume", 4, 50);
  assert.deepEqual([even.poc, even.vaLow, even.vaHigh], [2, 2, 3]);
  for (const metric of ["volume", "tpo"] as const) {
    const odd = profile(bars, 0, 0, metric, 5, 60);
    assert.deepEqual([odd.poc, odd.vaLow, odd.vaHigh], [2, 1, 3]);
    const tiny = profile(bars, 0, 0, metric, 5, 1);
    assert.deepEqual([tiny.vaLow, tiny.vaHigh], [2, 2]);
    const full = profile(bars, 0, 0, metric, 5, 100);
    assert.deepEqual([full.vaLow, full.vaHigh, full.valueTotal], [0, 4, full.total]);
  }
});

test("side selection compares adjacent totals, retaining empty gaps between traded prices", () => {
  const bars = [bar(1, 1, 30), bar(3.5, 3.5, 50), bar(4.5, 4.5, 20), bar(6, 6, 0)];
  const result = profile(bars, 0, 3, "volume", 5, 100);
  assert.deepEqual(result.rows.map(row => row.total), [30, 0, 50, 20, 0]);
  assert.deepEqual([result.vaLow, result.vaHigh], [0, 3]);
});

test("a single flat price has one bin regardless of the requested density", () => {
  const bars = [bar(6.77777, 6.77777, 2), bar(6.77777, 6.77777, 1)];
  const result = profile(bars, 0, 1, "volume", 120, 70);
  assert.deepEqual(result.rows, [{ low: 6.77777, high: 6.77777, up: 3, down: 0, total: 3 }]);
  assert.equal(profileIndexAt(result, 6.77777), 0);
  assert.equal(profileIndexAt(result, 6.77778), -1);
  assert.equal(profile(bars, 0, 1, "tpo", 10, 70).total, 2);
  const tight = profile([bar(1, 1 + Number.EPSILON, 10)], 0, 0, "volume", 120, 70);
  assert.equal(tight.rows.length, 1);
  assert.equal(tight.total, 10);
  const narrow = profile([bar(99999, 99999.000001, 10)], 0, 0, "volume", 120, 70);
  for (const [i, row] of narrow.rows.entries()) assert.equal(profileIndexAt(narrow, row.low), i);
});

test("FX decimal edges and lookup consistently include the lower bound and the final high", () => {
  const bars = [bar(6.72121, 6.72125, 8), bar(6.72122, 6.72123, 10), bar(6.72123, 6.72123, 7)];
  const result = profile(bars, 0, 2, "volume", 4, 70);
  assert.deepEqual(result.rows.map(row => row.total), [2, 12, 9, 2]);
  assert.deepEqual(profile(bars, 0, 2, "tpo", 4, 70).rows.map(row => row.total), [1, 2, 3, 1]);
  for (const [i, row] of result.rows.entries()) {
    assert.equal(profileIndexAt(result, row.low), i);
    assert.equal(profileIndexAt(result, row.high), Math.min(i + 1, 3));
  }
  assert.equal(profileIndexAt(result, 6.72123), 2);
  for (const price of [6.7212, 6.72126, Infinity, NaN]) assert.equal(profileIndexAt(result, price), -1);
});

test("only included bars can affect bounds or invalidate a profile, including during replay", () => {
  const ref = { ...bar(1, 10), reference: true as const };
  const bars = [ref, bar(12, 16, 10), bar(16, 20, 10), bar(21, 500)];
  for (const metric of ["volume", "tpo"] as const) {
    assert.deepEqual(profile(bars, 1, 2, metric, 4, 70), profile(bars.slice(1, 3), 0, 1, metric, 4, 70));
    assert.equal(buildPriceProfile(bars, 0, 2, metric, 4, 70), "reference");
    assert.equal(buildPriceProfile([bars[3], ref], 0, 1, metric, 4, 70), "reference");
  }
  for (const missing of [undefined, NaN, Infinity, -1]) {
    const candles = [bars[1], bar(18, 19, missing)];
    assert.equal(buildPriceProfile(candles, 0, 1, "volume", 4, 70), "missing");
    assert.equal(profile(candles, 0, 1, "tpo", 1, 70).total, 2);
  }
  assert.equal(buildPriceProfile([bar(1, 2, 0)], 0, 0, "volume", 5, 70), "zero");
});

test("invalid prices, bounds and settings return no data", () => {
  const bars = [bar(1, 2, 3)];
  assert.equal(buildPriceProfile([], 0, 0, "tpo", 5, 70), "empty");
  for (const [start, end, count, percent] of [[-1, 0, 1, 5], [0, 1, 5, 70], [0, -1, 5, 70],
    [0, 0, 0, 70], [0, 0, 1.5, 70], [0, 0, 121, 70], [0, 0, 1, 0], [0, 0, 1, 101], [0, 0, 1, NaN]]) {
    assert.equal(buildPriceProfile(bars, start, end, "volume", count, percent), "empty");
  }
  for (const invalid of [bar(0, 1), bar(3, 1), bar(1, Infinity), { ...bars[0], close: NaN }]) {
    assert.equal(buildPriceProfile([invalid], 0, 0, "tpo", 1, 70), "empty");
  }
});

test("long mixed ranges match a direct per-row overlap calculation", () => {
  const bars = Array.from({ length: 2000 }, (_, i) => {
    const low = 10 + (i * 37 % 141) / 7;
    return bar(low, low + 1 + (i * 13 % 90) / 11, (i * 3 % 57) / 23, i % 3 === 0);
  });
  const result = profile(bars, 0, bars.length - 1, "volume", 120, 70);
  near(result.total, bars.reduce((sum, b) => sum + b.volume!, 0));
  for (const row of result.rows) {
    let up = 0, down = 0;
    for (const b of bars) {
      const overlap = Math.min(b.high, row.high) - Math.max(b.low, row.low);
      if (overlap <= 0) continue;
      const weight = b.volume! * overlap / (b.high - b.low);
      if (b.close >= b.open) up += weight;
      else down += weight;
    }
    near(row.up, up);
    near(row.down, down);
  }
});
