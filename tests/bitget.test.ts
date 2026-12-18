import test from "node:test";
import assert from "node:assert/strict";
import { ChartCurrentPrice } from "../src/chart-current-price.js";
import { PriceFeed, parseBitgetTickers, type FetchResponseLike } from "../src/price-feed.js";
import { BITGET_TICKERS_ENDPOINT, inferProduct, productKey, type Product } from "../src/watchlist.js";

const DAY = Date.UTC(2026, 11, 16);
const NOW = DAY + 3_600_000;
const pair = (id: string): Product => {
  const product = inferProduct(id)!;
  return { ...product, bitgetSymbol: product.symbol.replace("/", "") };
};
const eur = pair("EUR-USD-CFD");
const jpy = pair("USD-JPY-CFD");
const gbp = pair("GBP-USD-CFD");
const cnh = pair("USD-CNH-CFD");
const tick = (symbol: string, bid1 = "1.12345", time = NOW) => ({
  symbol, bid1, ask1: "9.9", quoteTime: String(time), bidOpenPriceChange: "0.9",
});
const ok = (data: unknown[]) => ({ code: "00000", data });
const response = (payload: unknown, status = 200) => ({
  ok: status === 200, status, json: async () => payload,
});
const daily = (day: number, open: string) => [String(day), open, "200", "1", "1.12"];
const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test("Bitget accepts only the selected CFD bid and exchange time, irrespective of ticker order", () => {
  const row = tick("EURUSD");
  const quotes = parseBitgetTickers([eur], ok([
    tick("EURUSD.s"), tick("USDJPY"), null, row, tick("EURUSD", "2", NOW - 1000),
  ]), NOW);
  assert.equal(quotes.length, 1);
  assert.deepEqual(quotes[0], { asset: eur.id, price: 1.12345, source: "bitgetRest", transport: "rest",
    sourceLabel: "Bitget", marketSource: "bitget", exchangeAt: NOW, receivedAt: NOW });
  for (const payload of [null, [], { code: "40006", data: [row] }, ok([tick("USDEUR")]),
    ...[0, "-1", "Infinity", [], "0x12", true, "0", undefined].map(bid1 => ok([{ ...row, bid1 }])),
    ...["abc", String(NOW + 100_000), String(NOW / 1000), null].map(quoteTime => ok([{ ...row, quoteTime }]))]) {
    assert.deepEqual(parseBitgetTickers([eur], payload, NOW), []);
  }
  assert.deepEqual(parseBitgetTickers([{ ...eur, bitgetSymbol: "USDJPY" }], ok([row, tick("USDJPY")]), NOW), []);
});

test("a forex-only monitor batches current prices and reads only matching UTC bid opens", async () => {
  let now = NOW;
  const urls: string[] = [];
  const feed = new PriceFeed({ products: [eur, jpy], now: () => now, fetchImpl: async url => {
    urls.push(url);
    if (url === BITGET_TICKERS_ENDPOINT) return response(ok([tick("EURUSD"), tick("USDJPY", "162.123")]));
    const params = new URL(url).searchParams;
    assert.equal(params.get("side"), "buy");
    assert.equal(params.get("interval"), "1d");
    return response(ok([daily(DAY - 86_400_000, "50"), daily(DAY, params.get("symbol") === "EURUSD" ? "1.1" : "160")]));
  } });
  try {
    feed.start();
    await settle();
    assert.equal(feed.connections.length, 0);
    assert.equal(urls.length, 3);
    assert.equal(urls[0], BITGET_TICKERS_ENDPOINT);
    assert.equal(feed.getState().status, "live");
    const prices = feed.getState().prices;
    assert.equal(prices[productKey(eur)]?.changeUtc, (1.12345 / 1.1 - 1) * 100);
    assert.equal(prices[productKey(jpy)]?.changeUtc, (162.123 / 160 - 1) * 100);
    feed.setProducts([jpy, eur]);
    assert.equal(urls.length, 3);
    await feed.pollRestFallback();
    assert.equal(urls.length, 4);
    now += 86_400_000;
    await feed.pollRestFallback();
    assert.equal(feed.getState().prices[productKey(eur)]?.stale, true);
    assert.equal(feed.getState().prices[productKey(eur)]?.changeUtc, null);
    assert.equal(urls.length, 5);
  } finally { feed.stop(); }
});

test("Bitget limits UTC opens to three per second while preserving the entire FX selection", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let now = NOW;
  const products = [eur, jpy, cnh, gbp];
  const opens: string[] = [];
  const feed = new PriceFeed({ products, now: () => now, fetchImpl: async url => {
    if (url === BITGET_TICKERS_ENDPOINT) return response(ok(products.map(p => tick(p.bitgetSymbol!))));
    opens.push(new URL(url).searchParams.get("symbol")!);
    return response(ok([daily(DAY, "1.1")]));
  } });
  try {
    feed.start();
    await settle();
    assert.equal(opens.length, 3);
    now += 1000;
    t.mock.timers.tick(1000);
    await settle();
    assert.deepEqual(new Set(opens), new Set(products.map(p => p.bitgetSymbol)));
    assert.ok(Object.values(feed.getState().prices).every(p => p?.changeUtc != null));
  } finally { feed.stop(); }
});

test("Bitget throttling and network failure retain the last price, and older data cannot overwrite it", async () => {
  let now = NOW;
  let calls = 0;
  const feed = new PriceFeed({ products: [eur], now: () => now, fetchImpl: async url => {
    if (url.includes("history-candlestick")) return response(ok([daily(DAY, "1.1")]));
    calls++;
    if (calls === 2) return response(null, 429);
    if (calls === 3) throw new Error("offline");
    if (calls === 4) return response(ok([tick("EURUSD", "1", NOW - 1)]));
    return response(ok([tick("EURUSD", calls === 1 ? "1.2" : "1.3", now)]));
  } });
  try {
    feed.start();
    await settle();
    now += 5000;
    await feed.pollRestFallback();
    now += 30_000;
    await feed.pollRestFallback();
    assert.equal(calls, 2);
    assert.equal(feed.getState().prices[productKey(eur)]?.stale, true);
    now += 30_000;
    await feed.pollRestFallback();
    await feed.pollRestFallback();
    assert.equal(feed.getState().prices[productKey(eur)]?.price, 1.2);
    await feed.pollRestFallback();
    assert.equal(feed.getState().prices[productKey(eur)]?.price, 1.3);
    assert.equal(feed.getState().status, "live");
  } finally { feed.stop(); }
});

test("stopping or removing the last FX row aborts the public ticker and ignores delayed results", async () => {
  let release!: (result: FetchResponseLike) => void;
  const signals: AbortSignal[] = [];
  const feed = new PriceFeed({ products: [eur], now: () => NOW, fetchImpl: async (url, init) => {
    signals.push(init.signal!);
    return new Promise(resolve => { release = resolve; });
  } });
  try {
    feed.start();
    await feed.pollRestFallback();
    assert.equal(signals.length, 1);
    feed.setProducts([]);
    assert.equal(signals[0].aborted, true);
    release(response(ok([tick("EURUSD")])));
    await settle();
    assert.deepEqual(feed.getState().prices, {});
    assert.equal(signals.length, 1);
  } finally { feed.stop(); }
});

test("the frozen FX chart uses one exact bid endpoint and stops with the window", async () => {
  const urls: string[] = [];
  const options = { product: cnh, marketSource: "bitget" as const, now: () => NOW, onChange: () => {},
    fetchImpl: async (url: string) => {
      urls.push(url);
      return response(ok([tick("USDCNH", "7.03651"), tick("EURUSD")]));
    } };
  assert.throws(() => new ChartCurrentPrice({ ...options, product: { ...cnh, bitgetSymbol: null } }));
  const chart = new ChartCurrentPrice(options);
  try {
    chart.start();
    await settle();
    assert.deepEqual(urls, [BITGET_TICKERS_ENDPOINT + "?symbol=USDCNH"]);
    assert.equal(chart.state.quote?.price, 7.03651);
    assert.equal(chart.state.quote?.asset, cnh.id);
    assert.equal(chart.state.quote?.marketSource, "bitget");
  } finally { chart.stop(); }
  assert.equal(chart.state.quote, null);
});
