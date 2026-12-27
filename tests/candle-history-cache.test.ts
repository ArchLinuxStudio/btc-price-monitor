import assert from "node:assert/strict";
import test from "node:test";
import { createCandleHistoryLoader, type FetchCandleHistoryOptions } from "./reference/candle-history.ts";
import type { HistoryStore, StoredHistoryRange } from "../src/candle-history-store.ts";
import type { Product } from "../src/watchlist.ts";

const hour = 3_600_000;
const current = Date.UTC(2026, 9, 15);
const before = current - 240 * hour;
const btc: Product = {
  id: "BTC-USD", symbol: "BTC", name: "Bitcoin", fixed: true,
  krakenSymbol: "BTC/USD", bitstampSymbol: "btcusd", bitfinexSymbol: "tBTCUSD",
};

function response(payload: unknown) {
  return { ok: true, status: 200, json: async () => payload };
}

function fixture() {
  const records: StoredHistoryRange[] = [];
  const reads: string[] = [];
  const calls: URL[] = [];
  const store: HistoryStore = {
    async read(series, cursor) {
      reads.push(series);
      const found = records.filter(range => range.series === series
        && range.nextBefore < cursor && cursor <= range.before)
        .sort((a, b) => a.before - b.before)[0];
      return structuredClone(found);
    },
    async write(range) { records.push(structuredClone(range)); },
  };
  const options: FetchCandleHistoryOptions = {
    marketSource: "coinbase", product: btc, interval: "1h", now: () => current + 10_000,
    fetchImpl: async input => {
      const url = new URL(input);
      calls.push(url);
      const start = Date.parse(url.searchParams.get("start")!);
      const end = Date.parse(url.searchParams.get("end")!);
      const step = Number(url.searchParams.get("granularity")) * 1_000;
      const length = 1 + Math.floor((end - start) / step);
      // The varying close distinguishes a live snapshot from a stale replay.
      return response(Array.from({ length }, (_, i) =>
        [(start + i * step) / 1_000, 90, 150, 100, 100 + calls.length, i]));
    },
  };
  return { records, reads, calls, store, options };
}

test("reopening refreshes the latest page and reuses only closed history with its original cursor", async () => {
  const { options, store, calls, records, reads } = fixture();
  const load = createCandleHistoryLoader(options, store);
  const snapshot = await load();
  assert.equal(snapshot.candles.length, 240);
  assert.equal(snapshot.candles.at(-1)?.openTime, current);
  assert.equal(reads.length, 0);
  assert.equal(records[0].before, current);
  assert.deepEqual(records[0].candles, snapshot.candles.slice(0, -1));
  const older = await load(snapshot.nextBefore);
  assert.equal(older.candles.length, 300);
  assert.equal(older.nextBefore, snapshot.nextBefore - 300 * hour);
  const reopen = createCandleHistoryLoader(options, store);
  const fresh = await reopen();
  assert.notEqual(fresh.candles.at(-1)?.close, snapshot.candles.at(-1)?.close);
  const cached = await reopen(fresh.nextBefore);
  assert.equal(cached.fromCache, true);
  assert.equal(cached.nextBefore, older.nextBefore);
  assert.deepEqual(cached.candles, older.candles);
  assert.equal(calls.length, 3);
});

test("one-hour rollover reuses adjacent ranges without repeating or skipping the split candle", async () => {
  const { options, store, calls } = fixture();
  const load = createCandleHistoryLoader(options, store);
  const first = await load();
  const older = await load(first.nextBefore);
  const reopen = createCandleHistoryLoader({ ...options, now: () => current + hour + 10_000 }, store);
  const fresh = await reopen();
  assert.equal(fresh.nextBefore, first.nextBefore + hour);
  const split = await reopen(fresh.nextBefore);
  assert.equal(split.fromCache, true);
  assert.deepEqual(split.candles, [first.candles[0]]);
  assert.equal(split.nextBefore, first.nextBefore);
  const continued = await reopen(split.nextBefore);
  assert.equal(continued.fromCache, true);
  assert.deepEqual(continued.candles, older.candles);
  const series = [...continued.candles, ...split.candles, ...fresh.candles];
  assert.ok(series.every(({ openTime }, index) => openTime === older.nextBefore + index * hour));
  assert.equal(calls.length, 3);
});

test("product, period and exchange are independent cache namespaces", async () => {
  const { options, store, calls, reads } = fixture();
  const eth = { ...btc, id: "ETH-USD", symbol: "ETH", name: "Ethereum" };
  await createCandleHistoryLoader(options, store)(before);
  await createCandleHistoryLoader({ ...options, product: eth }, store)(before);
  await createCandleHistoryLoader({ ...options, interval: "1d" }, store)(before);
  assert.equal(calls.length, 3);
  const product: Product = {
    id: "MU-USDT-PERP", symbol: "MU.P", name: "Micron", fixed: false, marketType: "perpetual",
    quoteCurrency: "USDT", assetClass: "equity", bybitSymbol: "MUUSDT", gateSymbol: "MU_USDT",
    krakenSymbol: null, bitstampSymbol: null, bitfinexSymbol: null,
  };
  for (const marketSource of ["bybit", "gate"] as const) {
    const fetchImpl = async () => response(marketSource === "bybit"
      ? { retCode: 0, result: { symbol: "MUUSDT", list: [[String(before - hour), "100", "105", "99", "104"]] } }
      : [{ t: (before - hour) / 1_000, o: 100, h: 105, l: 99, c: 101 }]);
    const result = await createCandleHistoryLoader({ ...options, product, marketSource, fetchImpl }, store)(before);
    assert.equal(result.candles[0].close, marketSource === "bybit" ? 104 : 101);
  }
  assert.equal(new Set(reads).size, 5);
});

test("valid closed history stays reusable across years without another network request", async () => {
  const { options, store, calls, records } = fixture();
  const original = await createCandleHistoryLoader(options, store)(before);
  records[0].savedAt = Date.now() - 5 * 365 * 86_400_000;
  const reopened = createCandleHistoryLoader(options, store);
  const cached = await reopened(before);
  assert.equal(cached.fromCache, true);
  assert.deepEqual(cached.candles, original.candles);
  assert.equal(cached.nextBefore, original.nextBefore);
  assert.equal(calls.length, 1);
});

test("mismatched and malformed cache records fall back to the exact exchange window", async () => {
  const { options, store, calls, records } = fixture();
  const original = await createCandleHistoryLoader(options, store)(before);
  const edits: ((range: StoredHistoryRange) => void)[] = [
    range => { range.savedAt = Number.NaN; },
    range => { range.series += "-other-market"; },
    range => { range.before -= hour; },
    range => { range.nextBefore = before; },
    range => { range.candles[1].openTime = range.candles[0].openTime; },
    range => { range.candles[2].high = 1; },
    range => { range.candles[3].volume = -1; },
    range => { range.candles[4].close = NaN; },
  ];
  for (const edit of edits) {
    const bad = structuredClone(records[0]);
    edit(bad);
    const reload = createCandleHistoryLoader(options, { ...store, read: async () => bad });
    const result = await reload(before);
    assert.equal(result.fromCache, undefined, edit.toString());
    assert.equal(result.nextBefore, original.nextBefore);
    assert.equal(result.candles.length, 300);
    assert.equal(calls.at(-1)?.href, calls[0].href);
  }
  assert.equal(calls.length, edits.length + 1);
});

test("failed cache reads and writes do not interrupt same-source history", async () => {
  const { options, calls } = fixture();
  const load = createCandleHistoryLoader(options, {
    async read() { throw new Error("database unavailable"); },
    async write() { throw new Error("disk full"); },
  });
  const older = await load(before);
  assert.equal(older.candles.length, 300);
  assert.equal(older.nextBefore, before - 300 * hour);
  assert.equal(calls.length, 1);
});

test("a mixed valid and malformed exchange page never becomes a reusable history range", async () => {
  const { options, store, records } = fixture();
  const load = createCandleHistoryLoader({
    ...options,
    fetchImpl: async () => response([
      [(before - 2 * hour) / 1_000, 90, 150, 100, 101, 1],
      [(before - hour) / 1_000, 90, 95, 100, 101, 1],
    ]),
  }, store);
  await assert.rejects(load(before), { code: "malformed-response" });
  assert.equal(records.length, 0);
  const retry = await createCandleHistoryLoader(options, store)(before);
  assert.equal(retry.fromCache, undefined);
  assert.equal(retry.candles.length, 300);
});

test("cancelling a cache lookup prevents late data or a replacement network request", async () => {
  const { options, store, calls, records } = fixture();
  await createCandleHistoryLoader(options, store)(before);
  for (const result of [records[0], undefined]) {
    let release!: () => void;
    const pending = new Promise<StoredHistoryRange | undefined>(resolve => { release = () => resolve(result); });
    const load = createCandleHistoryLoader(options, { ...store, read: () => pending });
    const controller = new AbortController();
    const page = load(before, controller.signal);
    controller.abort();
    release();
    await assert.rejects(page, { name: "AbortError" });
  }
  assert.equal(calls.length, 1);
});

test("only exchange evidence can establish origin, and it cannot contradict cached candles", async () => {
  const { options, store } = fixture();
  const oldest = await createCandleHistoryLoader(options, store)(before);
  for (const offset of [0, hour]) {
    const probes: string[] = [];
    const fetchImpl = async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith("/candles")) return response([]);
      const after = url.searchParams.get("after")!;
      probes.push(after);
      const time = new Date(oldest.nextBefore + offset + 1000).toISOString();
      return response(after === "2" ? [{ trade_id: 1, time }] : []);
    };
    const load = createCandleHistoryLoader({ ...options, fetchImpl }, store);
    const cached = await load(before);
    assert.equal(cached.fromCache, true);
    assert.equal(cached.historyComplete, undefined);
    assert.deepEqual(probes, []);
    const boundary = await load(cached.nextBefore);
    assert.deepEqual(probes, ["2", "1"]);
    assert.equal(boundary.historyComplete === true, offset === 0);
  }
});
