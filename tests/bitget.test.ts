import test from "node:test";
import assert from "node:assert/strict";
import { ChartCurrentPrice } from "./reference/chart-current-price.js";
import { bitgetForexBreak } from "./reference/bitget-forex-hours.js";
import { PriceFeed, parseBitgetTickers, type FetchResponseLike } from "./reference/price-feed.js";
import { BITGET_TICKERS_ENDPOINT, DEFAULT_PRODUCTS, inferProduct, productKey, type Product } from "./reference/watchlist.js";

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

const friday = Date.parse("2026-12-18T21:56:48.374Z");
const sunday = Date.parse("2026-12-20T09:14:00Z");
const reopen = Date.parse("2026-12-20T22:00:00Z");

test("Bitget breaks use the actual quote cutoff and each side of the New York DST transition", () => {
  for (const [symbol, close, open] of [
    ["USDCNH", "2026-12-18T21:57Z", "2026-12-20T22:00Z"],
    ["EURUSD", "2026-07-10T20:57Z", "2026-07-12T21:00Z"],
    ["USDCNH", "2026-03-06T21:57Z", "2026-03-08T21:00Z"],
    ["USDCNH", "2026-10-30T20:57Z", "2026-11-01T22:00Z"],
    ["USDJPY", "2026-12-16T21:58Z", "2026-12-16T22:00Z"],
    ["USDCNH", "2026-12-24T21:58Z", "2026-12-27T22:00Z"],
    ["USDCNH", "2026-12-31T21:58Z", "2027-01-03T22:00Z"],
    ["USDKRW", "2026-12-18T21:00Z", "2026-12-21T00:00Z"],
    ["USDTWD", "2026-12-17T20:00Z", "2026-12-18T00:10Z"],
    ["USDINR", "2026-07-10T20:00Z", "2026-07-13T02:00Z"],
    ["USDCLP", "2026-12-18T17:30Z", "2026-12-21T12:30Z"],
    ["USDIDR", "2026-12-23T21:00Z", "2026-12-28T01:00Z"],
    ["USDTRY", "2026-12-18T22:00Z", "2026-12-20T22:00Z"],
  ]) {
    const from = Date.parse(close), until = Date.parse(open);
    assert.deepEqual(bitgetForexBreak(symbol, from - 25_000), { from, until }, symbol + " " + close);
  }
  assert.equal(bitgetForexBreak("USDTRY", Date.parse("2026-12-17T21:59Z")), null);
  assert.equal(bitgetForexBreak("USDCNH", friday - 3_600_000), null);
  assert.equal(bitgetForexBreak("USDCNH", sunday), null);
});

test("a confirmed closing bid does not turn a live BTC watchlist yellow or hide an actual outage", () => {
  let now = sunday;
  const btc = DEFAULT_PRODUCTS[0];
  // Both sources are injected below. Node 20 does not provide a global WebSocket.
  class OfflineSocket {
    readonly readyState = 3;
    addEventListener() {}
    send() { assert.fail("this test supplies its own BTC quotes"); }
    close() {}
  }
  const feed = new PriceFeed({
    products: [btc, cnh], now: () => now, WebSocketImpl: OfflineSocket, fetchImpl: null,
  });
  const bitcoin = () => feed.handleQuotes([{ asset: btc.id, price: 94_500, source: "coinbase",
    sourceLabel: "Coinbase", exchangeAt: now, receivedAt: now }]);
  const forex = (timestamp: number) => feed.handleQuotes(parseBitgetTickers([cnh], ok([tick("USDCNH", "6.712", timestamp)]), now));
  bitcoin();
  assert.equal(feed.getState().status, "partial");
  forex(friday - 3_600_000);
  assert.equal(feed.getState().status, "partial");
  forex(friday);
  const price = feed.getState().prices[productKey(cnh)]!;
  assert.equal(feed.getState().status, "live");
  assert.equal(price.marketClosed, true);
  assert.equal(price.stale, false);
  assert.equal(price.exchangeAt, friday);
  assert.equal(price.receivedAt, friday);
  assert.equal(price.changeUtc, null);
  now += 13_000;
  forex(friday);
  assert.equal(feed.getState().status, "reconnecting");
  bitcoin();
  assert.equal(feed.getState().status, "live");
  now += 13_000;
  bitcoin();
  forex(friday - 1);
  assert.equal(feed.getState().status, "partial");
  assert.equal(feed.getState().prices[productKey(cnh)]?.stale, true);
  now = reopen - 1;
  bitcoin();
  forex(friday);
  assert.equal(feed.getState().status, "live");
  now = reopen;
  assert.equal(feed.getState().status, "partial");
  assert.equal(feed.getState().prices[productKey(cnh)]?.marketClosed, undefined);
  forex(friday);
  assert.equal(feed.getState().status, "partial");
  forex(reopen);
  assert.equal(feed.getState().status, "live");
});

test("a weekend forex-only monitor requires a recent valid response for every individual pair", async () => {
  let now = sunday;
  let mode = "both";
  const feed = new PriceFeed({ products: [cnh, eur], now: () => now, fetchImpl: async () => {
    if (mode === "throttled") return response(null, 429);
    if (mode === "offline") throw new Error("offline");
    const rows = [tick("USDCNH", "6.712", friday)];
    if (mode === "both") rows.push(tick("EURUSD", "1.06656", friday + 4000));
    return response(ok(rows));
  } });
  try {
    feed.start();
    await settle();
    assert.equal(feed.getState().status, "closed");
    assert.equal(feed.getState().lastUpdateAt, friday + 4000);
    now += 13_000;
    mode = "missing";
    await feed.pollRestFallback();
    const prices = feed.getState().prices;
    assert.equal(prices[productKey(cnh)]?.marketClosed, true);
    assert.equal(prices[productKey(eur)]?.stale, true);
    assert.equal(feed.getState().status, "reconnecting");
    now += 13_000;
    mode = "offline";
    await feed.pollRestFallback();
    assert.ok(Object.values(feed.getState().prices).every(p => p?.stale && !p.marketClosed));
    mode = "both";
    await feed.pollRestFallback();
    assert.equal(feed.getState().status, "closed");
    mode = "throttled";
    now += 13_000;
    await feed.pollRestFallback();
    assert.equal(feed.getState().status, "reconnecting");
  } finally { feed.stop(); }
});

test("a daily quote break ends on time and does not carry yesterday's close into a later session", () => {
  const end = Date.parse("2026-12-16T21:58Z");
  let now = end - 1000;
  const feed = new PriceFeed({ products: [cnh], now: () => now });
  const poll = () => feed.handleQuotes(parseBitgetTickers([cnh], ok([tick("USDCNH", "6.712", end - 2000)]), now));
  poll();
  assert.equal(feed.getState().status, "live");
  now = end;
  assert.equal(feed.getState().status, "closed");
  now = end + 119_999;
  poll();
  assert.equal(feed.getState().status, "closed");
  now++;
  assert.equal(feed.getState().status, "reconnecting");
  now = sunday;
  poll();
  assert.equal(feed.getState().status, "reconnecting");
});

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
