import assert from "node:assert/strict";
import test from "node:test";
import { curveIndices, practiceStats, practiceTable } from "../src/chart-practice-stats.ts";
import type { PracticeTrade } from "../src/chart-practice-types.ts";
import { inferProduct } from "../src/product-model.ts";

function trade(net: number, index = 0): PracticeTrade {
  return {
    side: "long", entry: 100, quantity: 1, feePercent: 1, entryFee: 1,
    exit: (net + 101) / .99, exitFee: (net + 101) / 99, reason: "close", net,
    entryTime: index * 60_000, exitTime: (index + 1) * 60_000, entryIndex: index, exitIndex: index + 1,
  };
}
const selection = { version: 1, product: inferProduct("BTC-USD")!, marketSource: "coinbase" } as const;

test("practice score includes flat trades in the denominator and never charges fees twice", () => {
  const trades = [10, 0, -12, 4, -8, 30].map(trade);
  const stats = practiceStats(trades);
  assert.deepEqual(stats.curve, [0, 10, 10, -2, 2, -6, 24]);
  assert.equal(stats.profits, 44);
  assert.equal(stats.deficits, -20);
  assert.equal(stats.net, 24);
  assert.equal(stats.drawdown, 16);
  assert.equal(stats.peak, 24);
  assert.equal(stats.trough, -6);
  assert.ok(Math.abs(stats.fees - trades.reduce((sum, t) => sum + t.entryFee + t.exitFee, 0)) < 1e-9);
  assert.deepEqual([stats.wins, stats.losses, stats.flat, stats.winRate], [3, 2, 1, .5]);
});

test("the first loss counts towards drawdown and a rewind removes later peaks", () => {
  const trades = [-15, -4, 30, -21].map(trade);
  assert.deepEqual(practiceStats(trades).curve, [0, -15, -19, 11, -10]);
  assert.equal(practiceStats(trades).drawdown, 21);
  const earlier = practiceStats(trades.slice(0, 2));
  assert.deepEqual(earlier.curve, [0, -15, -19]);
  assert.equal(earlier.peak, 0);
  assert.equal(earlier.drawdown, 19);
  assert.equal(earlier.winRate, 0);
  assert.equal(practiceStats([]).winRate, null);
  assert.deepEqual(practiceStats([]).curve, [0]);
  assert.equal(practiceStats([trade(0)]).drawdown, 0);
});

test("the plot retains both extreme points in each column regardless of their order", () => {
  const curve = [0, 9, 3, 4, -1, 3, -2, -1, 5, 2];
  const indices = curveIndices(curve, 2);
  assert.deepEqual(indices, [0, 1, 4, 6, 8, 9]);
  assert.deepEqual(curveIndices(curve, 208), curve.map((_, i) => i));
  const long = Array.from({ length: 50000 }, (_, i) => i === 268 ? -1 : i === 6000 ? 3 : 0);
  const kept = curveIndices(long, 208);
  assert.ok(kept.length <= 418);
  assert.equal(kept[0], 0);
  assert.equal(kept.at(-1), long.length - 1);
  assert.ok(kept.includes(268) && kept.includes(6000));
  assert.ok(kept.every((i, n) => !n || kept[n - 1] < i));
});

test("clipboard data uses the whole visible timeline and includes local simulation labels, fees and UTC opens", () => {
  const deals = Array.from({ length: 15 }, (_, i) => trade(i, i));
  const first = deals[0];
  deals[0] = { ...first, side: "short", reason: "target", target: 98, stop: 110 };
  const rows = practiceTable(deals, selection, "1m").split("\n").map(row => row.split("\t"));
  assert.equal(rows.length, 16);
  assert.ok(rows.every(row => row.length === rows[0].length));
  assert.deepEqual(rows[1].slice(0, 9), ["本地模拟", "Coinbase", "BTCUSD", "1m", "USD", "1", "空", "1", "1970-01-01T00:00:00.000Z"]);
  assert.equal(rows[1][10], "1970-01-01T00:01:00.000Z");
  assert.deepEqual(rows[1].slice(12, 17), ["止盈", "110", "98", "1", "1"]);
  assert.equal(rows[1][17], String(first.exitFee));
  assert.deepEqual(rows[2].slice(13, 15), ["", ""]);
  assert.deepEqual(rows.at(-1)?.slice(-2), ["14", "105"]);
  assert.equal(practiceTable(deals.slice(0, 3), selection, "1m").split("\n").length, 4);
  assert.equal(practiceTable([], selection, "1m"), "");
  assert.equal(practiceTable(deals, { ...selection, marketSource: null }, "1m"), "");
});

test("non-USD quote units and text escaping survive a spreadsheet copy", () => {
  const fx = { version: 1, product: inferProduct("USD-CNH-CFD")!, marketSource: "bitget" } as const;
  const table = practiceTable([trade(0)], fx, "1m");
  assert.match(table, /Bitget\tUSD\/CNH\t1m\tCNH\t/);
  const index = { ...selection, marketSource: "eastmoney",
    product: { ...selection.product, marketType: "index", symbol: "DJIA", quoteCurrency: "POINTS" } } as const;
  assert.match(practiceTable([trade(1)], index, "1d"), /DJIA指数\t1d\t点\t/);
  const odd = { ...selection, product: { ...selection.product, symbol: "=X\nY\tZ" } };
  assert.match(practiceTable([trade(0)], odd, "1d"), /\t'=X Y ZUSD\t/);
});
