import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { createAssetStats, formatAssetAmount, type AssetInfo, type AssetStats } from "../src/chart-asset-stats.ts";
import type { ChartSelection } from "../src/chart-selection.ts";
import { defaultProducts, inferProduct, type Product } from "../src/product-model.ts";

const [btc, eth] = defaultProducts().map((product): ChartSelection => ({
  version: 1, product, marketSource: "coinbase",
}));
const coin: AssetInfo = {
  source: "Coinbase", marketCapUsd: 980_500_000_000, circulatingSupply: 20_001_000,
  rank: 1, asOf: null, name: "Bitcoin", description: null, industry: null,
};

function fixture(read: (product: Product, includeProfile: boolean) => Promise<AssetInfo | null>) {
  const shown: AssetStats[] = [];
  const jobs = new Map<() => void, number>();
  const loader = createAssetStats(state => shown.push(state), read, (task, delay) => {
    jobs.set(task, delay);
    return () => jobs.delete(task);
  });
  return {
    select: loader.select, shown, jobs,
    run(delay = 150) {
      assert.equal(jobs.size, 1);
      const [fn, ms] = [...jobs][0];
      assert.equal(ms, delay);
      jobs.delete(fn);
      fn();
    },
  };
}

test("market caps and circulating supply use compact Chinese amounts with unit rollover", () => {
  assert.equal(formatAssetAmount(3_236_400_000_000), "3.2364万亿");
  assert.equal(formatAssetAmount(980_500_000_000), "9,805亿");
  assert.equal(formatAssetAmount(99_999_999), "1亿");
  assert.equal(formatAssetAmount(23_450), "2.345万");
  assert.equal(formatAssetAmount(500), "500");
});

test("details debounce watchlist navigation, ignore hidden, missing and noncompany markets", () => {
  const f = fixture(async () => assert.fail("unexpected network request"));
  f.select(btc);
  f.select(eth);
  assert.equal(f.jobs.size, 1);
  for (const selection of [
    null, { ...btc, marketSource: null }, { ...btc, product: { ...btc.product, venueUnavailable: true } },
    { ...btc, product: inferProduct("DIA-ETF")!, marketSource: "eastmoney" as const },
    { ...btc, product: { ...inferProduct("QQQ-USDT-PERP")!, gateSymbol: "QQQ_USDT" }, marketSource: "gate" as const },
    { ...btc, product: inferProduct("USD-CNH-CFD")!, marketSource: "bitget" as const },
    { ...btc, marketSource: "okx" as const },
  ]) {
    f.select(selection);
    assert.equal(f.shown.at(-1), "hidden");
    assert.equal(f.jobs.size, 0);
  }
});

test("late snapshots never replace a new symbol, hidden panel or replay", async () => {
  let finish!: (info: AssetInfo) => void;
  let calls = 0;
  const f = fixture(async p => {
    assert.equal(p.venue, "coinbase");
    calls++;
    if (p.id === "ETH-USD") return null;
    return new Promise<AssetInfo>(resolve => { finish = resolve; });
  });
  f.select(btc);
  f.run();
  f.select(null);
  f.select(btc);
  f.run();
  assert.equal(calls, 1);
  f.select(eth);
  f.run();
  await setImmediate();
  const latest = f.shown.at(-1);
  assert.ok(latest && typeof latest === "object" && latest.info === null);
  finish(coin);
  await setImmediate();
  assert.equal(f.shown.at(-1), latest);
  f.select(btc);
  const restored = f.shown.at(-1);
  assert.ok(restored && typeof restored === "object" && restored.info === coin);
  f.select(null);
  assert.equal(f.jobs.size, 0);
  assert.equal(calls, 2);
});

test("cache refreshes on expiry and handles clock rollback, transport failure and retry", async t => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  const f = fixture(async () => {
    if (++calls === 2) throw new Error("offline");
    return coin;
  });
  f.select(btc);
  f.run();
  await setImmediate();
  assert.deepEqual(f.shown.at(-1), { info: coin, fetchedAt: now });
  now += 60_000;
  f.select(btc);
  now += 240_000;
  f.run(240_000);
  f.run();
  await setImmediate();
  assert.equal(f.shown.at(-1), "failed");
  f.run(60_000);
  f.run();
  await setImmediate();
  assert.deepEqual(f.shown.at(-1), { info: coin, fetchedAt: now });
  now -= 1;
  f.select(btc);
  assert.equal(f.shown.at(-1), "loading");
  f.run();
  f.select(null);
  await setImmediate();
  assert.equal(f.shown.at(-1), "hidden");
  assert.equal(f.jobs.size, 0);
});

test("the same underlying ID on two venues does not share company statistics", async () => {
  const contract = { ...inferProduct("ANTA-USDT-PERP")!, bybitSymbol: "ANTAUSDT", gateSymbol: "ANTA_USDT" };
  const calls: string[] = [];
  const f = fixture(async p => {
    calls.push(p.venue!);
    return null;
  });
  for (const venue of ["bybit", "gate"] as const) {
    f.select({ version: 1, product: { ...contract, venue }, marketSource: venue });
    f.run();
    await setImmediate();
  }
  assert.deepEqual(calls, ["bybit", "gate"]);
});

test("only equity listings without a local business summary request an extra profile", async () => {
  const requests: boolean[] = [];
  const f = fixture(async (_product, profile) => { requests.push(profile); return null; });
  for (const ticker of ["NVDA", "BA"]) {
    const product = { ...inferProduct(ticker + "-USDT-PERP")!, gateSymbol: ticker + "_USDT" };
    f.select({ version: 1, product, marketSource: "gate" });
    f.run();
    await setImmediate();
  }
  assert.deepEqual(requests, [false, true]);
});
