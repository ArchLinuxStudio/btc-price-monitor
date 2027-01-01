import assert from "node:assert/strict";
import test from "node:test";
import { chartContextAt } from "../src/chart-context-menu.ts";
import { candleTable } from "../src/chart-copy.ts";
import { inferProduct } from "../src/product-model.ts";

const minute = 60_000;
const btc = { version: 1, product: inferProduct("BTC-USD")!, marketSource: "coinbase" } as const;
const bars = Array.from({ length: 16 }, (_, i) => ({
  openTime: (i + 1) * minute, open: 105.01234, high: 110, low: 99.9, close: 109, volume: i,
}));
const context = {
  selection: btc, interval: "1m" as const, replaying: false,
  view: {
    viewport: { start: 6, count: 12 }, plot: { left: 0, top: 0, width: 600, height: 100 },
    candles: bars, low: 100, high: 200, intervalMs: minute,
  },
};

test("the menu keeps the clicked time, price and visible range when older candles arrive", () => {
  const view = { ...context.view, candles: bars.slice() };
  const target = chartContextAt({ ...context, view }, { x: 75, y: 30 }, 16 * minute)!;
  view.candles.unshift({ ...bars[0], openTime: 0 });
  view.low = 50;
  assert.equal(target.price, "170.00");
  assert.deepEqual(target.anchor, { time: 8 * minute, price: 170 });
  assert.equal(target.canReplay, true);
  assert.equal(target.bar, bars[7]);
  assert.deepEqual(target.visible, bars.slice(6));
});

test("a future slot can be marked but offers neither a candle nor replay, and the price axis stays separate", () => {
  const future = chartContextAt(context, { x: 525, y: 55 }, 18 * minute)!;
  assert.deepEqual(future.anchor, { time: 17 * minute, price: 145 });
  assert.equal(future.bar, null);
  assert.equal(future.canReplay, false);
  assert.equal(chartContextAt(context, { x: 601, y: 30 }, 18 * minute), null);
  assert.equal(chartContextAt(context, { x: 50, y: 130 }, 18 * minute), null);
});

test("replay requires a closed bar, and copying in replay only sees the revealed prefix", () => {
  const point = { x: 475, y: 50 };
  assert.equal(chartContextAt(context, point, 17 * minute - 1)?.canReplay, false);
  assert.equal(chartContextAt(context, point, 17 * minute)?.canReplay, true);
  const view = { ...context.view, candles: bars.slice(0, 10) };
  const replay = chartContextAt({ ...context, view, replaying: true }, { x: 50, y: 50 }, 18 * minute)!;
  assert.equal(replay.canReplay, false);
  assert.deepEqual(replay.visible, bars.slice(6, 10));
  assert.ok(!candleTable(btc, "1m", replay.visible).includes(new Date(11 * minute).toISOString()));
});

test("tabular copy uses UTC, source units, raw precision and zero without giving reference bars a volume", () => {
  const rows = candleTable(btc, "1m", [bars[0], { ...bars[1], reference: true }]).split("\n");
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1].split("\t"), ["Coinbase", "BTCUSD", "1m", "1970-01-01T00:01:00.000Z",
    "105.01234", "110", "99.9", "109", "0", "BTC", "交易所行情"]);
  assert.deepEqual(rows[2].split("\t").slice(-3), ["", "", "上线前 · 前复权参考价"]);
  const gate = { ...btc, marketSource: "gate" as const, product: inferProduct("AMD-USDT-PERP")! };
  assert.match(candleTable(gate, "1h", [bars[1]]), /Gate\tAMDUSDT\.P\t1h\t.*\t1\t张\t/);
});

test("forex copy preserves the pair without invented volume and spreadsheet labels stay single text cells", () => {
  const fx = { ...btc, product: inferProduct("USD-CNH-CFD")!, marketSource: "bitget" as const };
  const row = candleTable(fx, "1d", [bars[5]]).split("\n")[1].split("\t");
  assert.deepEqual(row.slice(0, 3), ["Bitget", "USD/CNH", "1d"]);
  assert.deepEqual(row.slice(-3), ["", "", "交易所行情"]);
  const product = { ...btc.product, symbol: "=1+2\t\nfoo" };
  const table = candleTable({ ...btc, product }, "1m", [bars[0]]);
  assert.equal(table.split("\n").length, 2);
  const cells = table.split("\n")[1].split("\t");
  assert.equal(cells.length, 11);
  assert.ok(cells[1].startsWith("'=") && cells[9].startsWith("'="));
  assert.equal(candleTable({ ...btc, marketSource: null }, "1m", bars), "");
});
