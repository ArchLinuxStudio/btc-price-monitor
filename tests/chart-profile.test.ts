import assert from "node:assert/strict";
import test from "node:test";
import { inferProduct } from "../src/product-model.ts";
import {
  ProfileCache, ProfileRanges, profileBounds, profileMetric, profilePreferences, profileTable,
} from "../src/chart-profile.ts";
import { buildPriceProfile } from "../src/chart-profile-model.ts";

const btc = { version: 1, product: inferProduct("BTC-USD")!, marketSource: "coinbase" } as const;
const fx = { version: 1, product: inferProduct("USD-CNH-CFD")!, marketSource: "bitget" } as const;
const minute = 60_000;
const series = () => Array.from({ length: 30 }, (_, i) => ({
  openTime: (i + 1) * minute, open: 100, high: 105 + i, low: 90, close: 101, volume: i + 1,
}));
const viewport = { start: 10.25, count: 12 };

test("the visible distribution uses partly visible bars and strips future blank slots", () => {
  const bars = series();
  assert.deepEqual(profileBounds(bars, "1m", viewport, null), { first: 10, last: 22 });
  assert.deepEqual(profileBounds(bars, "1m", { start: 24, count: 12 }, null), { first: 24, last: 29 });
  assert.equal(profileBounds([], "1m", viewport, null), null);
});

test("exact inclusive profile endpoints survive prepends, reversed order and viewport changes", () => {
  const bars = series();
  const fixed = { start: 20 * minute, end: 10 * minute };
  assert.deepEqual(profileBounds(bars, "1m", viewport, fixed), { first: 9, last: 19 });
  bars.unshift({ ...bars[0], openTime: 0 });
  assert.deepEqual(profileBounds(bars, "1m", { start: 0, count: 12 }, fixed), { first: 10, last: 20 });
  assert.deepEqual(profileBounds(bars, "1m", viewport, { start: 0 }), { first: 0, last: 30 });
  assert.equal(profileBounds(bars, "1m", viewport, { start: 1000 }), null);
  assert.equal(profileBounds(bars.slice(0, 18), "1m", viewport, fixed), null);
});

test("replay never inherits live times and rewinding past the start hides the result", () => {
  const ranges = new ProfileRanges();
  ranges.setEndpoint(22 * minute, false);
  ranges.setEndpoint(25 * minute, true);
  ranges.setReplay(true);
  assert.equal(ranges.active, null);
  ranges.setEndpoint(12 * minute, false);
  const bars = series();
  assert.deepEqual(profileBounds(bars.slice(0, 15), "1m", viewport, ranges.active), { first: 11, last: 14 });
  assert.equal(profileBounds(bars.slice(0, 11), "1m", viewport, ranges.active), null);
  ranges.setReplay(false);
  assert.deepEqual(ranges.active, { start: 22 * minute, end: 25 * minute });
  ranges.setReplay(true);
  assert.equal(ranges.active, null);
  ranges.reset();
  ranges.setReplay(false);
  assert.equal(ranges.active, null);
});

test("fresh candles and repairs invalidate affected distributions without recomputing a frozen range", () => {
  const bars = series(), cache = new ProfileCache();
  const bounds = { first: 4, last: 9 };
  const get = () => cache.get(bars, bounds, "volume", 36, 70);
  const original = get();
  assert.equal(typeof original, "object");
  cache.invalidate(10);
  assert.equal(get(), original);
  bars[9].volume = 0;
  cache.invalidate(9);
  const repaired = get();
  assert.ok(typeof original !== "string" && typeof repaired !== "string");
  assert.ok(Math.abs(repaired.total - (original.total - 10)) < 1e-8);
  assert.notEqual(cache.get([...bars], bounds, "volume", 36, 70), repaired);
  assert.notEqual(cache.get(bars, bounds, "tpo", 36, 70), repaired);
});

test("invalid saved controls fall back safely and no-volume charts never imply observed volume", () => {
  assert.deepEqual(profilePreferences({ metric: "price", rows: 4, target: 1000, width: "40", pin: 1 }), profilePreferences(null));
  const prefs = profilePreferences({ metric: "volume", rows: 48, target: 80, side: "left", width: 30, split: false, pin: true });
  assert.deepEqual(prefs, { metric: "volume", rows: 48, target: 80, side: "left", width: 30, split: false, levels: true, pin: true });
  assert.equal(profileMetric(prefs.metric, fx), "tpo");
  assert.equal(profileMetric(prefs.metric, { ...btc, marketSource: "eastmoney", product: { ...btc.product, marketType: "index" } }), "tpo");
  assert.equal(profileMetric(prefs.metric, btc), "volume");
});

test("a copied price distribution has UTC bounds, explicit units, protected text and all three markers", () => {
  const bars = series();
  const result = buildPriceProfile(bars, 0, 3, "volume", 12, 70);
  assert.ok(typeof result !== "string");
  const table = profileTable(btc, "1m", minute, 4 * minute, result, "volume");
  assert.equal(table.split("\n").length, 13);
  assert.match(table, /00:01:00.000Z\t1970-01-01T00:04:00.000Z\t估算成交量\tBTC\t/);
  for (const marker of ["POC", "VAL", "VAH"]) assert.equal(table.split(marker).length, 2);
  const odd = { ...btc, product: { ...btc.product, symbol: "=X\tY" } };
  assert.ok(profileTable(odd, "1m", minute, minute, result, "volume").includes("'=X Y"));
  assert.equal(profileTable(fx, "1m", minute, minute, result, "volume"), "");
  const tpo = buildPriceProfile(bars, 0, 3, "tpo", 12, 70);
  assert.ok(typeof tpo !== "string");
  const visits = profileTable(fx, "1m", minute, 4 * minute, tpo, "tpo");
  assert.match(visits, /时间分布\t触及次数/);
  assert.doesNotMatch(visits, /成交量|上涨 K 线量/);
});
