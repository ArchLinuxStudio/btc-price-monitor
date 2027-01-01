import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { ChartCurrentPrice } from "../src/chart-current-price.js";
import { PriceFeed } from "../src/price-feed.js";
import type { MarketApi } from "../src/market-client.js";
import { fetchBackupSourceMappings, fetchProductCatalogSnapshot } from "../src/market-directory.js";
import { DEFAULT_PRODUCTS, venueInstrument, type Product } from "../src/product-model.js";
import type { PriceFeedState } from "../src/price-feed-types.js";
import type { Quote } from "./reference/price-feed-types.js";
import { PriceFeed as OriginalFeed, utcDayStart } from "./reference/price-feed.js";

class Channel {
  onmessage!: (snapshot: PriceFeedState & { revision: number }) => void;
}

function fakeApi(fail?: (command: string, args: Record<string, unknown>) => boolean) {
  const calls: Array<{ command: string; args: Record<string, unknown> }> = [];
  const api: MarketApi = {
    Channel,
    async invoke<T>(command: string, args: Record<string, unknown> = {}) {
      calls.push({ command, args });
      if (fail?.(command, args)) throw new Error("Market IPC unavailable");
      return calls.length as T;
    },
  };
  return { api, calls };
}

const btc = DEFAULT_PRODUCTS[0];
const eth = DEFAULT_PRODUCTS[1];
const quote = {
  source: "coinbase", marketSource: "coinbase", price: 42, sourceLabel: "Coinbase",
  asset: btc.id, receivedAt: 15, exchangeAt: 14, stale: false, changeUtc: 1,
} as const;

test("monitor refuses old snapshots, even before native product replacement completes", async () => {
  const { api, calls } = fakeApi();
  const feed = new PriceFeed({ products: [btc] }, api);
  feed.start();
  feed.start();
  await setImmediate();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "start_market_feed");
  const channel = calls[0].args.onEvent as Channel;
  const first = { ...feed.getState(), prices: { [btc.id]: quote }, revision: 0 };
  channel.onmessage(first);
  assert.equal(feed.getState().prices[btc.id]?.price, 42);
  feed.setProducts([eth]);
  const second = { ...first, prices: { [eth.id]: null }, revision: 1 };
  channel.onmessage(second);
  channel.onmessage(first);
  assert.equal(feed.getState(), second);
  feed.reconnectAll();
  await setImmediate();
  assert.deepEqual(calls[1].args, { id: 1, control: { action: "replace", products: [eth], revision: 1 } });
  assert.deepEqual(calls[2].args, { id: 1, control: { action: "reconnect" } });
  feed.stop();
  channel.onmessage({ ...second, prices: {} });
  assert.equal(feed.getState(), second);
  await setImmediate();
  assert.deepEqual(calls[3].args, { id: 1, control: { action: "stop" } });
});

test("a rejected monitor start retries without window events, respects backoff and uses the latest list", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let unavailable = true;
  const { api, calls } = fakeApi(() => unavailable);
  const feed = new PriceFeed({ products: [btc] }, api);
  feed.start();
  await setImmediate();
  feed.start();
  feed.setProducts([eth]);
  assert.deepEqual(feed.getState().prices, { [eth.id]: null });
  for (const [i, delay] of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000].entries()) {
    t.mock.timers.tick(delay - 1);
    await setImmediate();
    assert.equal(calls.length, i + 1);
    if (i === 6) unavailable = false;
    t.mock.timers.tick(1);
    await setImmediate();
    assert.equal(calls.length, i + 2);
    assert.equal(calls[i + 1].command, "start_market_feed");
    assert.deepEqual(calls[i + 1].args.products, [eth]);
  }
  const channel = calls.at(-1)!.args.onEvent as Channel;
  const snapshot = { ...feed.getState(), revision: 0, status: "reconnecting" as const };
  channel.onmessage(snapshot);
  t.mock.timers.tick(90_000);
  await setImmediate();
  assert.equal(calls.length, 8);
  assert.equal(feed.getState(), snapshot);
  feed.stop();
  await setImmediate();
});

test("a rejected control retires the old channel and only a delivered snapshot resets IPC backoff", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { api, calls } = fakeApi((command, args) =>
    command === "update_market_feed" && (args.control as { action: string }).action !== "stop");
  const feed = new PriceFeed({ products: [btc] }, api);
  feed.start();
  await setImmediate();
  const old = calls[0].args.onEvent as Channel;
  feed.setProducts([eth]);
  await setImmediate();
  assert.deepEqual(calls[2].args, { id: 1, control: { action: "stop" } });
  t.mock.timers.tick(1_000);
  await setImmediate();
  assert.deepEqual(calls[3].args.products, [eth]);
  old.onmessage({ ...feed.getState(), prices: { [btc.id]: quote }, revision: 1 });
  assert.deepEqual(feed.getState().prices, { [eth.id]: null });
  feed.reconnectAll();
  await setImmediate();
  t.mock.timers.tick(1_999);
  await setImmediate();
  assert.equal(calls.length, 6);
  t.mock.timers.tick(1);
  await setImmediate();
  const current = calls[6].args.onEvent as Channel;
  current.onmessage({ ...feed.getState(), revision: 0 });
  feed.reconnectAll();
  await setImmediate();
  t.mock.timers.tick(1_000);
  await setImmediate();
  assert.equal(calls[9].command, "start_market_feed");
  feed.stop();
  await setImmediate();
});

test("online skips the wait and cancels the previous scheduled attempt", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { api, calls } = fakeApi(() => true);
  const feed = new PriceFeed({ products: [btc] }, api);
  feed.start();
  await setImmediate();
  t.mock.timers.tick(100);
  feed.reconnectAll();
  await setImmediate();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1_999);
  await setImmediate();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.equal(calls.length, 3);
  feed.stop();
  t.mock.timers.tick(60_000);
  await setImmediate();
  assert.equal(calls.length, 3);
});

test("an empty watchlist cancels IPC retries until a product is added and stop wins over later updates", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { api, calls } = fakeApi(() => true);
  const feed = new PriceFeed({ products: [] }, api);
  feed.start();
  feed.reconnectAll();
  await setImmediate();
  assert.equal(calls.length, 0);
  feed.setProducts([btc]);
  await setImmediate();
  feed.setProducts([]);
  feed.reconnectAll();
  t.mock.timers.tick(60_000);
  await setImmediate();
  assert.equal(calls.length, 1);
  feed.setProducts([eth]);
  await setImmediate();
  assert.deepEqual(calls[1].args.products, [eth]);
  feed.stop();
  feed.setProducts([btc]);
  feed.reconnectAll();
  t.mock.timers.tick(60_000);
  await setImmediate();
  assert.equal(calls.length, 2);
});

test("chart pins its own exchange, rejects late callbacks and serializes rapid close/reopen", async () => {
  const { api, calls } = fakeApi();
  const changes: (number | null)[] = [];
  const first = new ChartCurrentPrice({
    product: btc, marketSource: "coinbase", onChange: state => changes.push(state.quote?.price ?? null),
  }, api);
  first.start();
  await setImmediate();
  assert.deepEqual(calls[0].args.products, [{ ...btc, venue: "coinbase" }]);
  const channel = calls[0].args.onEvent as Channel;
  const state = new PriceFeed({ products: [btc] }, api).getState();
  const key = "coinbase:BTC-USD";
  channel.onmessage({ ...state, revision: 0, prices: { [key]: { ...quote, marketSource: "kraken" } } });
  const event = { ...state, revision: 0, prices: { [key]: quote } };
  channel.onmessage(event);
  channel.onmessage(event);
  first.stop();
  const next = new ChartCurrentPrice({ product: eth, marketSource: "coinbase", onChange: () => {} }, api);
  next.start();
  channel.onmessage(event);
  await setImmediate();
  assert.deepEqual(changes, [42, null]);
  assert.deepEqual(calls.map(c => c.command), ["start_market_feed", "update_market_feed", "start_market_feed"]);
  assert.throws(() => new ChartCurrentPrice({ product: btc, marketSource: "okx", onChange: () => {} }, api));
  next.stop();
  await setImmediate();
});

test("native directories retain exact contracts, independently verified USD pairs and localized FX names", async () => {
  const { api } = fakeApi();
  api.invoke = async <T>(command: string) => (command === "market_catalog" ? {
    products: [{ id: "BTC-USD", name: "Bitcoin" }, { id: "USD-CNH-CFD", bitgetSymbol: "USDCNH" },
      { id: "BRK.B-USDT-PERP", bybitSymbol: "BRKBSTOCKUSDT" }, { id: "BTC-USDT", okxSymbol: "BTC-USDT" }],
    availability: { coinbase: true, bybit: true, gate: false, okxSpot: true, okxSwap: false, bitget: true },
  } : { BTC: "btcusd" }) as T;
  const { products, availability } = await fetchProductCatalogSnapshot(api);
  assert.equal(availability.gate, false);
  assert.equal(venueInstrument(products[0], "bybit"), "BRKBSTOCKUSDT");
  assert.equal(venueInstrument(products[1], "kraken"), "BTC/USD");
  assert.equal(venueInstrument(products[2], "okx"), "BTC-USDT");
  assert.equal(venueInstrument(products[3], "bitget"), "USDCNH");
  assert.match(products[3].name, /离岸人民币/);
  assert.equal((await fetchBackupSourceMappings(api)).bitstamp?.get("BTC"), "btcusd");
});

test("the pre-migration engine matches the shared Rust replay fixture", () => {
  const fixture = JSON.parse(readFileSync(new URL("./market-replay.json", import.meta.url), "utf8")) as {
    products: Product[]; start: number; opens: Record<"coinbase" | "kraken", number>;
    steps: { at: number; source?: Quote["source"]; price: number; expected: unknown[] }[];
  };
  let now = fixture.start;
  const feed = new OriginalFeed({ products: fixture.products, now: () => now, fetchImpl: null,
    WebSocketImpl: class { readyState = 0; addEventListener() {} send() {} close() {} } });
  for (const v of ["coinbase", "kraken"] as const) {
    feed.utcOpens[v][btc.id] = { dayStart: utcDayStart(now), price: fixture.opens[v] };
  }
  for (const step of fixture.steps) {
    now = fixture.start + step.at;
    if (step.source) feed.handleQuotes([{
      source: step.source, asset: btc.id, price: step.price, receivedAt: now, exchangeAt: now, sourceLabel: step.source,
    }]);
    const { status, prices } = feed.getState();
    const change = (id: string) => {
      const value = prices[id]?.changeUtc;
      return value == null ? null : Math.round(value);
    };
    assert.deepEqual([status, prices[btc.id]?.source, prices[btc.id]?.stale, change(btc.id), change("kraken:BTC-USD")],
      step.expected);
  }
});

test("the desktop frontend has no exchange network transport", () => {
  for (const file of readdirSync("src").filter(file => file.endsWith(".ts"))) {
    assert.doesNotMatch(readFileSync("src/" + file, "utf8"), /\bfetch\s*\(|globalThis\.fetch|new WebSocket\b|wss:\/\//, file);
  }
});
