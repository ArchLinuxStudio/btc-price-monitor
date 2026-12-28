import test from "node:test";
import assert from "node:assert/strict";
import { createHistoryStore, type StoredHistoryRange } from "../src/candle-history-store.ts";
import type { HistoryKey, LegacyHistory } from "../src/candle-history-legacy.ts";
import { createCandleHistoryLoader } from "../src/candle-history.ts";
import { DEFAULT_PRODUCTS } from "../src/product-model.ts";
import { validStoredRange } from "../src/candle-history-validation.ts";

const series = JSON.stringify(["coinbase", "BTC-USD", "BTC-USD", "1m"]);
const key: HistoryKey = [series, 180000];
const range: StoredHistoryRange = {
  series, savedAt: 180001, before: 180000, nextBefore: 60000,
  candles: [
    { openTime: 60000, open: 1.2, high: 3, low: 1, close: 2 },
    { openTime: 120000, open: 2, high: 3, low: 1, close: 1.25, volume: 0 },
  ],
};
const done = { after: null, complete: true };

test("reference candles can never satisfy the contract cache validator", () => {
  const okx = { ...range, series: JSON.stringify(["okx", "NVDA-USDT-SWAP", "NVDA-USDT-PERP", "1m"]) };
  assert.equal(validStoredRange(okx), true);
  const candles = [{ ...range.candles[0], reference: true }, range.candles[1]];
  assert.equal(validStoredRange({ ...okx, candles }), false);
});

const empty: LegacyHistory = {
  async read() { assert.fail("unexpected legacy lookup"); },
  async batch() { assert.fail("unexpected migration scan"); },
};

function wire() {
  const data = new ArrayBuffer(104);
  const view = new DataView(data);
  // Same fixture as the Rust encoder test, including missing vs zero volume.
  [180001, 60000, 1.2, 3, 1, 2, -1, 120000, 2, 3, 1, 1.25, 0]
    .forEach((n, index) => view.setFloat64(index * 8, n, true));
  return data;
}

test("a completed native cache reads a binary page, bypasses IndexedDB and accepts closed pages", async () => {
  const calls: unknown[] = [];
  const store = createHistoryStore(async (command, args) => {
    calls.push([command, args]);
    if (command === "candle_migration_status") return done;
    if (command === "read_candle_history") return wire();
  }, empty);
  await store.migrate();
  await store.migrate();
  const load = createCandleHistoryLoader({
    product: DEFAULT_PRODUCTS[0], marketSource: "coinbase", interval: "1m", now: () => 240000,
  }, store);
  assert.deepEqual(await load(180000), { fromCache: true, candles: range.candles, nextBefore: 60000 });
  await store.write(range);
  assert.deepEqual(calls, [
    ["candle_migration_status", undefined],
    ["read_candle_history", { series, before: 180000 }],
    ["write_candle_history", { range }],
  ]);
});

test("the postMessage fallback also accepts byte arrays and rejects invalid bytes", async () => {
  const bytes = Array.from(new Uint8Array(wire()));
  const store = createHistoryStore(async command => command === "candle_migration_status" ? done : bytes, empty);
  await store.migrate();
  assert.deepEqual(await store.read(series, range.before), range);
  bytes[0] = 256;
  assert.equal(await store.read(series, range.before), undefined);
});

test("the first migration is single-flight, reads through to IndexedDB and persists each key with its page", async () => {
  const scans: Array<HistoryKey | null> = [];
  const batches: unknown[] = [];
  let reads = 0;
  let resume!: () => void;
  const blocked = new Promise<void>(resolve => { resume = resolve; });
  const legacy: LegacyHistory = {
    async read() { reads++; return range; },
    async batch(after) {
      scans.push(after);
      if (!after) {
        await blocked;
        return { after: key, ranges: [range], complete: false };
      }
      return { after, ranges: [], complete: true };
    },
  };
  const store = createHistoryStore(async (command, args) => {
    if (command === "candle_migration_status") return { after: null, complete: false };
    if (command === "read_candle_history") return new ArrayBuffer(0);
    batches.push(args?.batch);
    return { after: key, complete: batches.length === 2 };
  }, legacy);
  const migration = store.migrate();
  assert.equal(migration, store.migrate());
  assert.deepEqual(await store.read(series, range.before), range);
  resume();
  await migration;
  assert.equal(await store.read(series, range.before), undefined);
  assert.equal(reads, 1);
  assert.deepEqual(scans, [null, key]);
  assert.deepEqual(batches, [
    { previous: null, after: key, ranges: [range], complete: false },
    { previous: key, after: key, ranges: [], complete: true },
  ]);
});

test("restart after a failed migration continues from the last native commit even for other markets", async () => {
  let persisted: HistoryKey | null = null;
  const other = JSON.stringify(["okx", "BTC-USDT", "BTC-USDT", "1m"]);
  const last: HistoryKey = [other, range.before];
  const scans: Array<HistoryKey | null> = [];
  let attempts = 0;
  const legacy: LegacyHistory = {
    async read() { return range; },
    async batch(after) {
      scans.push(after);
      return after ? { after: last, ranges: [{ ...range, series: other }], complete: true }
        : { after: key, ranges: [range], complete: false };
    },
  };
  const open = () => createHistoryStore(async (command, args) => {
    if (command === "candle_migration_status") return { after: persisted, complete: false };
    if (++attempts === 2) throw Error("disk full");
    const batch = args!.batch as { after: HistoryKey; complete: boolean };
    persisted = batch.after;
    return { after: persisted, complete: batch.complete };
  }, legacy);
  await open().migrate();
  assert.deepEqual(persisted, key);
  await open().migrate();
  assert.deepEqual(persisted, last);
  assert.deepEqual(scans, [null, key, key]);
});

test("an interrupted IndexedDB scan never records completion and keeps legacy reads available", async () => {
  const commands: string[] = [];
  const store = createHistoryStore(async command => {
    commands.push(command);
    if (command === "candle_migration_status") return { after: null, complete: false };
    throw Error("database busy");
  }, { async read() { return range; }, async batch() { throw Error("transaction aborted"); } });
  await store.migrate();
  assert.deepEqual(await store.read(series, range.before), range);
  assert.deepEqual(commands, ["candle_migration_status", "read_candle_history"]);
});

test("failed SQLite writes cannot disable reads, and a broken binary frame cannot block network fallback", async () => {
  let count = 0;
  const store = createHistoryStore(async command => {
    if (command === "candle_migration_status") return done;
    if (command === "write_candle_history") throw Error("read only");
    return ++count === 1 ? wire() : new ArrayBuffer(57);
  }, empty);
  await store.migrate();
  await store.write(range);
  assert.deepEqual(await store.read(series, range.before), range);
  assert.equal(await store.read(series, range.before), undefined);
});

test("a stalled native lookup cannot stall pagination or overwrite the network result", async () => {
  const store = createHistoryStore(async command => {
    if (command === "candle_migration_status") return done;
    return new Promise(() => {});
  }, empty);
  await store.migrate();
  assert.equal(await store.read(series, range.before), undefined);
  assert.equal(await store.read(series, range.before), undefined);
});
