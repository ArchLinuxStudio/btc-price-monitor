import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { ChartCurrentPrice } from "../src/chart-current-price.js";
import { PriceFeed } from "../src/price-feed.js";
import type { MarketApi } from "../src/market-client.js";
import { fetchBackupSourceMappings, fetchProductCatalogSnapshot } from "../src/market-directory.js";
import { DEFAULT_PRODUCTS, venueInstrument, type Product } from "../src/product-model.js";
import type { PriceFeedState, Quote } from "../src/price-feed-types.js";
import { PriceFeed as OriginalFeed, utcDayStart } from "./reference/price-feed.js";

class Channel {
  onmessage!: (snapshot: PriceFeedState & { revision: number }) => void;
}

function fakeApi() {
  const calls: Array<{ command: string; args: Record<string, unknown> }> = [];
  const api: MarketApi = {
    Channel,
    async invoke<T>(command: string, args: Record<string, unknown> = {}) {
      calls.push({ command, args });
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
