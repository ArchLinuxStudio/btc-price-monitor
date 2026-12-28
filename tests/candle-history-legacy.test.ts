import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { legacyHistory, type HistoryKey } from "../src/candle-history-legacy.ts";
import { createHistoryStore, type StoredHistoryRange } from "../src/candle-history-store.ts";
import { createCandleHistoryLoader } from "../src/candle-history.ts";
import { inferProduct } from "../src/product-model.ts";

const hour = 3_600_000;
const start = Date.UTC(2022, 0, 1);
const btc = JSON.stringify(["coinbase", "BTC-USD", "BTC-USD", "1h"]);
const eth = JSON.stringify(["coinbase", "ETH-USD", "ETH-USD", "1h"]);

function range(end: number, count = 2, series = btc): StoredHistoryRange {
  const before = start + end * hour;
  const nextBefore = before - count * hour;
  const candles = Array.from({ length: count }, (_, i) => ({
    openTime: nextBefore + i * hour, open: 100, high: 110, low: 90, close: 105,
  }));
  return { series, before, nextBefore, candles, savedAt: Date.UTC(2023, 0, 1) };
}

type Entry = [HistoryKey, unknown];
type KeyFilter = (key: HistoryKey) => boolean;
type Failure = "missing" | "denied" | "blocked" | "open" | "cursor" | "abort" | "timeout";

function entry(value: StoredHistoryRange): Entry {
  return [[value.series, value.before], value];
}

function compare([a, x]: HistoryKey, [b, y]: HistoryKey): number {
  return a < b ? -1 : a > b ? 1 : x - y;
}

interface Request<T> {
  result: T;
  error?: DOMException;
  onerror?: () => void;
  onsuccess?: () => void;
}

/** Only the version-one readonly API. A request must be scheduled in the preceding callback. */
function fixture(t: TestContext, entries: Entry[] = []) {
  const stats = { failure: undefined as Failure | undefined, visited: 0, closed: 0, upgradesAborted: 0, transactions: 0 };
  const keys = {
    lowerBound: (lower: HistoryKey, open: boolean) => (key: HistoryKey) =>
      open ? compare(key, lower) > 0 : compare(key, lower) >= 0,
    bound: (lower: HistoryKey, upper: HistoryKey) => (key: HistoryKey) =>
      compare(key, lower) >= 0 && compare(key, upper) <= 0,
  };
  function transaction(store: string, mode: string) {
    assert.equal(store, "ranges");
    assert.equal(mode, "readonly");
    stats.transactions++;
    const tx = {
      oncomplete: undefined as (() => void) | undefined,
      onabort: undefined as (() => void) | undefined,
      objectStore(name: string) {
        assert.equal(name, store);
        return { openCursor };
      },
    };
    function openCursor(filter?: KeyFilter) {
      const rows = entries.filter(([key]) => !filter || filter(key)).sort(([a], [b]) => compare(a, b));
      const request: Request<{ key: HistoryKey; value: unknown; continue(): void } | null> = { result: null };
      function next() {
        if (stats.failure === "cursor") return request.onerror?.();
        const row = rows.shift();
        let active = true;
        let advanced = false;
        if (row) stats.visited++;
        request.result = row ? {
          key: row[0], value: row[1],
          continue() {
            assert.ok(active && !advanced);
            advanced = true;
            queueMicrotask(next);
          },
        } : null;
        request.onsuccess?.();
        active = false;
        if (!advanced) queueMicrotask(() => stats.failure === "abort" ? tx.onabort?.() : tx.oncomplete?.());
      }
      queueMicrotask(next);
      return request;
    }
    return tx;
  }
  function open(name: string, version: number) {
    assert.equal(name, "crypto-top.candle-history");
    assert.equal(version, 1);
    if (stats.failure === "denied") throw new Error("denied");
    const db = { transaction, close() { stats.closed++; } };
    const request: Request<typeof db> & {
      transaction: { abort(): void };
      onupgradeneeded?: (event: { oldVersion: number }) => void;
      onblocked?: () => void;
    } = { result: db, transaction: { abort() { stats.upgradesAborted++; } } };
    queueMicrotask(() => {
      if (stats.failure === "timeout") return;
      if (stats.failure === "open") return request.onerror?.();
      if (stats.failure === "missing") {
        request.onupgradeneeded?.({ oldVersion: 0 });
        request.error = new DOMException("aborted", "AbortError");
        return request.onerror?.();
      }
      if (stats.failure === "blocked") request.onblocked?.();
      request.onsuccess?.();
    });
    return request;
  }
  for (const [name, value] of Object.entries({ indexedDB: { open }, IDBKeyRange: keys })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  return stats;
}

test("legacy batches resume strictly after the last key, even if every value was corrupt", async t => {
  const bad = range(3);
  bad.candles[0].low = 500;
  const last = range(4, 1001);
  const valid = range(5);
  const stats = fixture(t, [
    [[btc, start + hour], null], [[btc, start + 2 * hour], range(8)], entry(bad), entry(last),
    entry(valid), entry(range(2, 1, eth)),
  ]);
  const first = await legacyHistory.batch(null);
  assert.deepEqual(first, { ranges: [], after: [btc, last.before], complete: false });
  assert.equal(stats.visited, 4);
  const next = await legacyHistory.batch(first.after);
  assert.deepEqual(next.ranges, [valid, range(2, 1, eth)]);
  assert.equal(next.complete, true);
  assert.equal(stats.visited, 6);
  assert.equal(stats.closed, 2);
});

test("legacy OKX swap counts advance the cursor without being read or imported as base volume", async t => {
  const swap = JSON.stringify(["okx", "BTC-USDT-SWAP", "BTC-USDT-CRYPTO-PERP", "1h"]);
  const stock = JSON.stringify(["okx", "AMD-USDT-SWAP", "AMD-USDT-PERP", "1h"]);
  const spot = range(2, 2, JSON.stringify(["okx", "XRP-USDT", "XRP-USDT", "1h"]));
  const old = [range(2, 2, stock), ...[2, 4, 6].map(end => range(end, 2, swap))];
  const stats = fixture(t, [...old.map(entry), entry(spot)]);
  assert.equal(await legacyHistory.read(swap, old[1].before), undefined);
  assert.equal(await legacyHistory.read(stock, old[0].before), undefined);
  assert.equal(stats.transactions, 0);
  const first = await legacyHistory.batch(null);
  assert.deepEqual(first, { ranges: [], after: [swap, old[3].before], complete: false });
  assert.deepEqual(await legacyHistory.batch(first.after), {
    ranges: [spot], after: [spot.series, spot.before], complete: true,
  });
  assert.deepEqual(await legacyHistory.read(spot.series, spot.before), spot);
});

test("an OKX swap cache miss refetches and writes base volume even during a failed legacy migration", async t => {
  const product = { ...inferProduct("BTC-USDT-CRYPTO-PERP")!, okxSymbol: "BTC-USDT-SWAP" };
  const series = JSON.stringify(["okx", product.okxSymbol, product.id, "1h"]);
  const old = range(2, 2, series);
  old.candles[0].volume = 10000;
  fixture(t, [entry(old)]);
  const fresh = old.candles.map(bar => ({ ...bar, volume: 1.25 }));
  const writes: StoredHistoryRange[] = [];
  const store = createHistoryStore(async (command, args) => {
    if (command === "candle_migration_status") throw Error("migration unavailable");
    if (command === "read_candle_history") return new ArrayBuffer(0);
    if (command === "write_candle_history") writes.push(args?.range as StoredHistoryRange);
  });
  const load = createCandleHistoryLoader({ product, marketSource: "okx", interval: "1h" }, store, {
    async page(target, recent, before) {
      assert.deepEqual([target, recent, before], [series, false, old.before]);
      return { candles: fresh, nextBefore: old.nextBefore };
    },
    async origin() { return null; },
  });
  const result = await load(old.before);
  assert.deepEqual(result.candles, fresh);
  assert.equal(result.fromCache, undefined);
  assert.equal(writes.length, 1);
  assert.ok(writes[0].savedAt > old.savedAt);
  assert.deepEqual(writes[0], { ...old, candles: fresh, savedAt: writes[0].savedAt });
});

test("legacy batches skip unrepresentable keys and copy only bounded history fields", async t => {
  const value = range(1_100, 1_000, JSON.stringify(["bybit", "MUUSDT", "MU-USDT-PERP", "1h"]));
  Object.assign(value.candles[1], { volume: 0 });
  const raw = structuredClone(value);
  Object.assign(raw, { unexpected: raw });
  Object.assign(raw.candles[0], { extra: "ignored" });
  const [key] = entry(raw);
  fixture(t, [
    entry(raw), [[btc, Number.MAX_SAFE_INTEGER + 1], null], [["界".repeat(200), 1], null], [["\ud800", 1], null],
  ]);
  assert.deepEqual(await legacyHistory.batch(null), { ranges: [value], after: key, complete: true });
  assert.deepEqual(await legacyHistory.batch(key), { ranges: [], after: key, complete: true });
});

test("a full migration batch needs one final cursor check and never publishes a future page", async t => {
  const ranges = [range(2), range(4), range(6)];
  const future = range(Math.ceil((Date.now() - start) / hour) + 1);
  const [key] = entry(future);
  fixture(t, [...ranges.map(entry), entry(future)]);
  assert.deepEqual(await legacyHistory.batch(null), { ranges, after: key, complete: false });
  assert.deepEqual(await legacyHistory.batch(key), { ranges: [], after: key, complete: true });
});

test("an on-demand miss stops after four candidate records", async t => {
  const stats = fixture(t, [entry(range(7, 5)), ...[3, 4, 5, 6].map(end => entry(range(end, 1)))]);
  assert.equal(await legacyHistory.read(btc, start + 2 * hour), undefined);
  assert.equal(stats.visited, 4);
});

test("on-demand lookup accepts exact and overlapping boundaries within the requested series", async t => {
  const covering = range(7, 4);
  fixture(t, [entry(range(3)), entry(range(6, 1)), entry(covering), entry(range(9, 9, eth))]);
  assert.deepEqual(await legacyHistory.read(btc, covering.before), covering);
  assert.deepEqual(await legacyHistory.read(btc, start + 5 * hour), covering);
  assert.equal(await legacyHistory.read(btc, start + 8 * hour), undefined);
});

test("a fresh installation aborts database creation without attempting any store access", async t => {
  const stats = fixture(t);
  stats.failure = "missing";
  assert.deepEqual(await legacyHistory.batch(null), { ranges: [], after: null, complete: true });
  assert.equal(stats.upgradesAborted, 1);
  assert.equal(stats.transactions, 0);
});

test("unavailable IndexedDB, blocked opens and failed transactions never report migration success", async t => {
  const stats = fixture(t, [entry(range(2))]);
  for (const failure of ["denied", "open", "blocked", "cursor", "abort"] as const) {
    stats.failure = failure;
    await assert.rejects(legacyHistory.batch(null));
  }
  stats.failure = "timeout";
  await assert.rejects(legacyHistory.read(btc, start + 2 * hour), /timed out/);
  stats.failure = undefined;
  assert.deepEqual((await legacyHistory.batch(null)).ranges, [range(2)]);
});
