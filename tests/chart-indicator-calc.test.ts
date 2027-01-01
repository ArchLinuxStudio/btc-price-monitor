import assert from "node:assert/strict";
import test from "node:test";
import type { Candle } from "../src/candle-intervals.ts";
import { IndicatorCalculation } from "../src/chart-indicator-calc.ts";
import { defaultIndicator, INDICATOR_KINDS, type Indicator, type IndicatorKind } from "../src/chart-indicator-model.ts";

function candle(close: number, low = close, high = close, open = close): Candle {
  return { openTime: 0, open, high, low, close };
}

function prices(...closes: number[]): Candle[] {
  return closes.map((close, i) => ({ ...candle(close), openTime: i * 60_000 }));
}

function calculate(kind: IndicatorKind, params: number[], candles: Candle[]) {
  return new IndicatorCalculation().update(candles, { ...defaultIndicator(kind, kind), params });
}

type Lines = readonly (readonly number[])[];

function check(actual: Lines, expected: Lines): void {
  assert.equal(actual.length, expected.length);
  expected.forEach((line, k) => {
    assert.equal(actual[k].length, line.length);
    line.forEach((value, i) => {
      const sample = actual[k][i];
      assert.ok(Number.isNaN(value) ? Number.isNaN(sample)
        : Math.abs(sample - value) <= 1e-10 * Math.max(1, Math.abs(value)),
      `line ${k}, bar ${i} expected ${value}, got ${sample}`);
    });
  });
}

test("simple and linear weighted means wait for a full window while EMA starts at the first price", () => {
  const bars = prices(2, 4, 3, 9, 6);
  check(calculate("SMA", [3], bars), [[NaN, NaN, 3, 16 / 3, 6]]);
  check(calculate("WMA", [3], bars), [[NaN, NaN, 19 / 6, 37 / 6, 39 / 6]]);
  check(calculate("EMA", [3], bars), [[2, 3, 3, 6, 6]]);
});

test("Hull uses floor half-length, rounded root-length and a second complete weighted window", () => {
  const bars = Array.from({ length: 10 }, (_, i) => candle(1, 1, i + 1));
  const item = { ...defaultIndicator("HMA", "h"), params: [7], source: "high" as const };
  // With linearly rising highs, the 7- and 3-period means lag by 2 and 2/3 respectively.
  check(new IndicatorCalculation().update(bars, item), [[NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, 9, 10]]);
  check(calculate("HMA", [1], prices(6, 9, 1)), [[6, 9, 1]]);
  check(calculate("HMA", [4], prices(1, 2, 3, 4, 8)), [[NaN, NaN, NaN, NaN, 5 + 28 / 15]]);
});

test("directional movement uses complete bar pairs, then Wilder smooths DX on its own schedule", () => {
  check(calculate("DMI", [2, 2], prices(10, 12, 11, 9, 13)), [
    [NaN, NaN, NaN, 800 / 21, (800 / 21 + 1300 / 23) / 2],
    [NaN, NaN, 200 / 3, 200 / 7, 1800 / 23],
    [NaN, NaN, 100 / 3, 500 / 7, 500 / 23],
  ]);
  const gap = [candle(10), candle(13, 12, 14), candle(6, 5, 7), candle(8, 4, 8)];
  check(calculate("DMI", [1, 1], gap), [[NaN, 100, 100, 0], [NaN, 100, 0, 0], [NaN, 0, 87.5, 0]]);
  check(calculate("DMI", [2, 3], prices(5, 5, 5, 5, 5, 6)), [
    [NaN, NaN, NaN, NaN, 0, 100 / 3],
    [NaN, NaN, 0, 0, 0, 100],
    [NaN, NaN, 0, 0, 0, 0],
  ]);
});

test("Williams %R uses rolling wick extremes, omits flat ranges and supports a selected source", () => {
  const bars = [candle(6, 4, 8), candle(9, 7, 12), candle(7), candle(7), candle(9)];
  check(calculate("WR", [2], bars), [[NaN, -37.5, -100, NaN, 0]]);
  const item = { ...defaultIndicator("WR", "w"), params: [2], source: "high" as const };
  check(new IndicatorCalculation().update(bars, item), [[NaN, 0, -100, NaN, 0]]);
});

test("ROC compares the selected price with exactly n bars earlier, excluding zero bases", () => {
  check(calculate("ROC", [2], prices(8, 10, 12, 8, 12)), [[NaN, NaN, 50, -20, 0]]);
  const bars = [candle(3, 0, 5, 0), candle(3, 1, 5, 2), candle(3, 2, 7, 5)];
  const item = { ...defaultIndicator("ROC", "r"), params: [1], source: "open" as const };
  check(new IndicatorCalculation().update(bars, item), [[NaN, NaN, 150]]);
});

test("switching price sources recalculates even with an unchanged candle range", () => {
  const calc = new IndicatorCalculation();
  const bars = [candle(5, 1, 10, 2)];
  const values = { open: 2, high: 10, low: 1, close: 5, hl2: 11 / 2, hlc3: 16 / 3, ohlc4: 18 / 4 };
  for (const source of Object.keys(values) as Indicator["source"][]) {
    const item = { ...defaultIndicator("SMA", "a"), source, params: [1] };
    check(calc.update(bars, item, bars.length), [[values[source]]]);
  }
});

test("Bollinger bands use population deviation and preserve narrow spreads at high prices", () => {
  const base = 100_000_000;
  const bars = prices(base - 0.125, base, base + 0.125, base - 0.125);
  const width = 1.5 * Math.sqrt(2 / 3) * 0.125;
  const [middle, upper, lower] = calculate("BB", [3, 1.5], bars);
  for (const line of [middle, upper, lower]) assert.deepEqual(line.slice(0, 2), [NaN, NaN]);
  for (const i of [2, 3]) {
    assert.ok(Math.abs(middle[i] - base) < 1e-7);
    assert.ok(Math.abs(upper[i] - base - width) < 1e-7);
    assert.ok(Math.abs(lower[i] - base + width) < 1e-7);
  }
  check(calculate("BB", [1, 2], prices(3, 2)), [[3, 2], [3, 2], [3, 2]]);
});

test("Bollinger bands collapse exactly when a prior outlier leaves a constant decimal window", () => {
  const bars = prices(100.08, 100.03, 100.03, 100.03, 100.16);
  const item = { ...defaultIndicator("BB", "bands"), params: [2, 2] };
  const calc = new IndicatorCalculation();
  const lines = calc.update(bars, item);
  for (const line of lines) assert.deepEqual(line.slice(2, 4), [100.03, 100.03]);
  assert.ok(lines[1][4] > lines[0][4] && lines[2][4] < lines[0][4]);
  bars[4] = { ...candle(100.03), openTime: bars[4].openTime };
  for (const line of calc.update(bars, item, 4)) assert.equal(line[4], 100.03);
});

test("Wilder RSI seeds from price changes and its SMA waits for complete RSI values", () => {
  const second = 800 / 13, third = 4300 / 53;
  check(calculate("RSI", [3, 2], prices(10, 12, 11, 13, 12, 15)), [
    [NaN, NaN, NaN, 80, second, third],
    [NaN, NaN, NaN, NaN, (80 + second) / 2, (second + third) / 2],
  ]);
  check(calculate("RSI", [2, 1], prices(5, 5, 5, 4, 3)), [
    [NaN, NaN, 100, 0, 0], [NaN, NaN, 100, 0, 0],
  ]);
});

test("MACD returns fast minus slow EMA, signal EMA and signed histogram in that order", () => {
  check(calculate("MACD", [2, 3, 2], prices(2, 8, 5, 11)), [
    [0, 1, 1 / 3, 10 / 9], [0, 2 / 3, 4 / 9, 8 / 9], [0, 1 / 3, -1 / 9, 2 / 9],
  ]);
});

test("ATR includes the first high-low range and both directions of gaps before Wilder smoothing", () => {
  const bars = [candle(4, 3, 6), candle(10, 9, 11), candle(7, 6, 8), candle(6, 5, 10)];
  check(calculate("ATR", [1], bars), [[3, 7, 4, 5]]);
  check(calculate("ATR", [2], bars), [[NaN, 5, 4.5, 4.75]]);
});

test("stochastic uses the rolling high and low, then smooths K before D", () => {
  const bars = [
    candle(8, 4, 14), candle(10, 6, 14), candle(9, 6, 11),
    candle(8, 5, 10), candle(15, 9, 15), candle(9, 8, 12),
  ];
  check(calculate("STOCH", [3, 2, 2], bars), [
    [NaN, NaN, NaN, 125 / 3, 200 / 3, 70],
    [NaN, NaN, NaN, NaN, 325 / 6, 205 / 3],
  ]);
});

test("a flat stochastic range leaves a gap and each smoothing window recovers independently", () => {
  check(calculate("STOCH", [2, 2, 2], prices(1, 2, 3, 4, 4, 3, 2, 1)), [
    [NaN, NaN, 100, 100, NaN, NaN, 0, 0],
    [NaN, NaN, NaN, 100, NaN, NaN, NaN, 0],
  ]);
});

test("Vegas applies all five exponential weights to the chosen source, with an optional filter", () => {
  const item = { ...defaultIndicator("VEGAS", "tunnel"), source: "high" as const };
  const bars = history(1_400);
  const calc = new IndicatorCalculation();
  const lines = calc.update(bars, item);
  assert.equal(lines.length, 5);
  [12, 144, 169, 576, 676].forEach((length, line) => {
    const decay = (length - 1) / (length + 1);
    for (const end of [0, 1, 170, 676, 1399]) {
      let expected = bars[0].high * decay ** end;
      for (let i = 1; i <= end; i++) expected += (1 - decay) * decay ** (end - i) * bars[i].high;
      assert.ok(Math.abs(lines[line][end] - expected) < 1e-9);
    }
  });
  const noFilter = { ...item, filterHidden: true };
  const filtered = calc.update(bars, noFilter, bars.length);
  assert.ok(filtered[0].every(Number.isNaN));
  check(filtered.slice(1), lines.slice(1));
  check(calc.update(bars, item, bars.length), lines);
  check(calculate("VEGAS", [1, 2, 3, 4, 5], prices(10, 16)),
    [[10, 16], [10, 14], [10, 13], [10, 12.4], [10, 12]]);
});

test("VWMA respects missing and zero quantities and retains small trades when an outlier leaves", () => {
  const volumes = [1e20, 1, 3, 0, 0, 2, undefined, 1, 1];
  const bars = prices(100, 10, 20, 4, 21, 11, 3, 100, 200).map((bar, i) => ({ ...bar, volume: volumes[i] }));
  check(calculate("VWMA", [2], bars), [[NaN, 100, 17.5, 20, NaN, 11, NaN, NaN, 150]]);
  check(calculate("VWMA", [1], prices(8, 9)), [[NaN, NaN]]);
});

test("OBV accumulates signed volume, ignores flat closes and restarts after a data gap", () => {
  const volumes = [12, 3, 15, 7, undefined, 10, 1, 0];
  const bars = prices(8, 11, 11, 10, 13, 12, 11, 13).map((bar, i) => ({ ...bar, volume: volumes[i] }));
  check(calculate("OBV", [], bars), [[0, 3, 3, -4, NaN, 0, -1, -1]]);
  check(calculate("OBV", [], prices(8, 9)), [[NaN, NaN]]);
});

test("Donchian channels include current wicks and drop both expired extremes", () => {
  const bars = [candle(10, 2, 20), candle(13, 11, 14), candle(10, 7, 11), candle(6, 5, 9)];
  check(calculate("DC", [2], bars), [[NaN, 11, 10.5, 8], [NaN, 20, 14, 11], [NaN, 2, 7, 5]]);
});

test("Keltner uses EMA as its basis and Wilder true range for channel width", () => {
  const bars = [candle(4, 3, 6), candle(10, 9, 11), candle(7, 6, 8), candle(6, 5, 10)];
  check(calculate("KC", [3, 1.5, 2], bars), [
    [4, 7, 7, 6.5], [NaN, 14.5, 13.75, 13.625], [NaN, -0.5, 0.25, -0.625],
  ]);
});

test("KDJ seeds at 50, leaves J unclipped and restarts when a flat window ends", () => {
  check(calculate("KDJ", [2, 2, 2], prices(1, 2, 3, 2, 1, 1, 2)), [
    [NaN, 75, 87.5, 43.75, 21.875, NaN, 75],
    [NaN, 62.5, 75, 59.375, 40.625, NaN, 62.5],
    [NaN, 100, 112.5, 12.5, -15.625, NaN, 100],
  ]);
});

test("Stoch RSI normalizes complete RSI windows before successive K and D averages", () => {
  const bars = prices(10, 12, 11, 13, 12, 15, 14, 17, 11, 19);
  // Wilder sums for lengths 2, scaled by successive powers of two.
  const strength = [NaN, NaN, 2 / 3, 6 / 7, 6 / 11, 30 / 35, 30 / 51, 126 / 147, 126 / 531, 1150 / 1555];
  const raw = strength.map((value, i) => {
    if (i < 4) return NaN;
    const window = strength.slice(i - 2, i + 1);
    return 100 * (value - Math.min(...window)) / (Math.max(...window) - Math.min(...window));
  });
  const k = raw.map((v, i) => (v + raw[i - 1]) / 2);
  const d = k.map((v, i) => (v + k[i - 1] + k[i - 2]) / 3);
  check(calculate("STOCHRSI", [2, 3, 2, 3], bars), [k, d]);
  check(calculate("STOCHRSI", [1, 2, 1, 1], prices(1, 2, 3, 2)), [[NaN, NaN, NaN, 0], [NaN, NaN, NaN, 0]]);
});

test("CCI uses typical price and mean absolute deviation, with a gap at zero deviation", () => {
  const bars = [candle(10), candle(10, 10, 13), candle(10, 10, 25), candle(10, 10, 13)];
  check(calculate("CCI", [3], bars), [[NaN, NaN, 100, -50]]);
  check(calculate("CCI", [2], prices(9.1, 9.1, 9.2)), [[NaN, NaN, 1 / 0.015]]);
});

function history(count: number): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const close = 100 + Math.sin(i / 7) * 8 + (i % 17) / 3;
    return { ...candle(close, close - 2, close + 3, close + 1), openTime: i * 60_000, volume: (i % 23) * 1.5 };
  });
}

test("parameter and kind changes discard incompatible buffers even when no candles changed", () => {
  const calc = new IndicatorCalculation();
  const bars = prices(1, 2, 3, 4);
  const item = { ...defaultIndicator("SMA", "a"), params: [2] };
  check(calc.update(bars, item), [[NaN, 1.5, 2.5, 3.5]]);
  check(calc.update(bars, { ...item, params: [3] }, 4), [[NaN, NaN, 2, 3]]);
  check(calc.update(bars, { ...defaultIndicator("BB", "a"), params: [2, 2] }, 4), [
    [NaN, 1.5, 2.5, 3.5], [NaN, 2.5, 3.5, 4.5], [NaN, 0.5, 1.5, 2.5],
  ]);
});

for (const kind of INDICATOR_KINDS) {
  test(`${kind} incremental appends, repairs, truncation and restart match fresh calculations`, () => {
    const item = defaultIndicator(kind, "test");
    const calc = new IndicatorCalculation();
    const all = history(600);
    const bars: Candle[] = [];
    function compare(from: number) {
      check(calc.update(bars, item, from), new IndicatorCalculation().update(bars, item));
    }
    compare(0);
    for (let i = 0; i < 32; i++) {
      bars.push(all[i]);
      compare(i);
    }
    bars.push(...all.slice(32));
    compare(32);
    bars[599] = { ...bars[599], close: 120, high: 121 };
    compare(599);
    bars[240] = { ...bars[240], close: 72, low: 70 };
    compare(240);
    bars.length = 10;
    compare(10);
    bars.push(...all.slice(10));
    compare(10);
    bars.unshift({ ...candle(50), openTime: -60_000 });
    compare(0);
  });

  test(`${kind} reuses unchanged values and limits live candle reads to the tail`, () => {
    const item = defaultIndicator(kind, "live");
    const calc = new IndicatorCalculation();
    const bars = history(600);
    const original = calc.update(bars, item);
    let earliest = bars.length;
    const watched = new Proxy(bars, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) earliest = Math.min(earliest, Number(key));
        return Reflect.get(target, key, receiver);
      },
    });
    const styled = { ...item, width: 2, hidden: true, colors: item.colors.map(() => "#ffffff") };
    assert.equal(calc.update(watched, styled, bars.length), original);
    assert.equal(earliest, bars.length);
    bars[599] = { ...bars[599], close: 65, low: 64 };
    const result = calc.update(watched, item, 599);
    assert.ok(earliest >= bars.length - 26);
    check(result, new IndicatorCalculation().update(bars, item));
  });
}
