import assert from "node:assert/strict";
import test from "node:test";
import { createIntervalPreference } from "../src/chart-instrument.ts";
import { adjacentSymbol, chartSymbols, filterSymbols, sameListing, switchInterval } from "../src/chart-symbol-model.ts";
import { parseWatchResponse, watchSelections } from "../src/chart-watch-source.ts";
import { defaultProducts, forexProduct, inferProduct, productKey, type Product } from "../src/product-model.ts";
import type { DisplayQuote, MarketSource } from "../src/price-feed-types.ts";

const [btc, eth] = defaultProducts();
const fx = forexProduct("USD", "CNH", "USDCNH")!;
const spot: Product = { ...inferProduct("BTC-USDT")!, okxSymbol: "BTC-USDT", venue: "okx" };
const swap: Product = { ...inferProduct("EURUSD-USDT-FOREX-PERP")!, okxSymbol: "EURUSD-USDT-SWAP", venue: "okx" };
const equity: Product = { ...inferProduct("AAPL-USDT-PERP")!, bybitSymbol: "AAPLUSDT", gateSymbol: "AAPL_USDT" };
const aapl: Product = { ...equity, venue: "bybit" };
const gate: Product = { ...equity, venue: "gate" };
const products = [btc, eth, spot, fx, swap, aapl, gate];

function quote(asset: string, source: MarketSource): DisplayQuote {
  return { asset, source, marketSource: source, price: 7, sourceLabel: source, receivedAt: 1,
    exchangeAt: 1, changeUtc: null, stale: false };
}
const selections = watchSelections(products, {
  "BTC-USD": quote("BTC-USD", "coinbase"), "ETH-USD": quote("ETH-USD", "kraken"),
});
const rows = chartSymbols(selections, ["BTC-USD", "ETH-USD", productKey(spot),
  { id: "section:fx", name: "汇率观察", collapsed: true }, productKey(fx), productKey(swap),
  { id: "section:us", name: "美股", collapsed: false }, productKey(aapl), productKey(gate)],
  new Map([[productKey(fx), "orange"], [productKey(gate), "blue"]]));

test("chart watchlist round trips the monitor order and exact venue bindings without quotes", () => {
  const message = JSON.stringify({ id: "r-1", rows: selections });
  assert.deepEqual(parseWatchResponse(message, "r-1"), selections);
  assert.deepEqual(rows.map(row => row.key), products.map(productKey));
  assert.deepEqual(rows.map(row => row.selection.marketSource), ["coinbase", "kraken", "okx", "bitget", "okx", "bybit", "gate"]);
  assert.doesNotMatch(message, /"price"|"receivedAt"/);
  assert.deepEqual(parseWatchResponse('{"id":"r","rows":[]}', "r"), []);
});

test("chart search finds pinned Dow products without a previous quote", () => {
  const cash = [inferProduct("DJIA-INDEX")!, inferProduct("DIA-ETF")!];
  const all = chartSymbols(watchSelections([btc, ...cash], {}), [], new Map());
  const matches = filterSymbols(all, "道指", "指数/ETF", []);
  assert.deepEqual(matches.map(row => row.key), cash.map(productKey));
  assert.ok(matches.every(row => !row.status));
  assert.equal(filterSymbols(all, "SPDR", "全部", [])[0].key, "eastmoney:DIA-ETF");
  assert.equal(filterSymbols(all, "DJI", "全部", [])[0].key, "eastmoney:DJIA-INDEX");
});

test("stale, duplicate, malformed, cross-venue and unmapped responses are rejected", () => {
  const message = (...rows: unknown[]) => JSON.stringify({ id: "live", rows });
  assert.equal(parseWatchResponse(message(selections[0]), "stale"), null);
  assert.equal(parseWatchResponse(message(selections[0], selections[0]), "live"), null);
  assert.equal(parseWatchResponse("{", "live"), null);
  assert.equal(parseWatchResponse(message({ ...selections[3], marketSource: "okx" }), "live"), null);
  assert.equal(parseWatchResponse(message({ ...selections[0], marketSource: "gate" }), "live"), null);
});

test("missing or mismatched auto quotes never imply a fallback exchange, pinned rows keep exact sources", () => {
  const result = watchSelections([btc, eth, fx, { ...gate, venueUnavailable: true }], {
    "BTC-USD": quote("ETH-USD", "coinbase"), [productKey(fx)]: quote(fx.id, "okx"),
  });
  assert.deepEqual(result.map(row => row.marketSource), [null, null, "bitget", null]);
  assert.deepEqual(chartSymbols(result, [], new Map()).map(row => row.status),
    ["等待行情源", "等待行情源", "", "目录不可用"]);
  assert.equal(rows[1].status, "暂无 K 线");
  assert.deepEqual(watchSelections([{ ...btc, symbol: "WRONG" }, fx], {}), [selections[3]]);
});

test("search supports folded groups, full-width codes, flag colors and distinct spot / perpetual / CFD labels", () => {
  const search = (query: string) => filterSymbols(rows, query, "全部", []);
  assert.deepEqual(search("ＵＳＤ／ＣＮＨ 汇率 橙色 bitget"), [rows[3]]);
  assert.deepEqual(search("美股 aapl gate"), [rows[6]]);
  assert.deepEqual(search("btc-usdt OKX"), [rows[2]]);
  assert.equal(rows[2].symbol, "BTC/USDT");
  assert.equal(rows[3].badge, "外汇 CFD");
  assert.equal(rows[4].badge, "USDT永续");
  assert.match(rows[4].symbol, /\.P$/);
  assert.deepEqual(filterSymbols(rows, "", "外汇", []), [rows[3], rows[4]]);
  assert.deepEqual(filterSymbols(rows, "", "现货", []), rows.slice(0, 3));
  assert.deepEqual(filterSymbols(rows, "", "永续", []), rows.slice(4));
  assert.deepEqual(filterSymbols(rows, "", "已标记", []), [rows[3], rows[6]]);
  assert.deepEqual(filterSymbols(rows, "", "最近", [rows[5].key, "removed", rows[0].key]), [rows[5], rows[0]]);
});

test("cycling skips unsupported sources, wraps, and handles an empty, single or removed selection", () => {
  assert.equal(adjacentSymbol(rows, rows[0].key, 1), rows[2]);
  assert.equal(adjacentSymbol(rows, rows[0].key, -1), rows[6]);
  assert.equal(adjacentSymbol(rows, rows[6].key, 1), rows[0]);
  assert.equal(adjacentSymbol(rows, "removed", -1), rows[6]);
  assert.equal(adjacentSymbol(rows, "removed", 1), rows[0]);
  assert.equal(adjacentSymbol(rows.slice(0, 2), rows[0].key, 1), null);
  assert.equal(adjacentSymbol([], "", 1), null);
});

test("confirmation checks the actual venue and contract and preserves only supported intervals", () => {
  assert.equal(sameListing(selections[0], { ...selections[0], marketSource: "kraken" }), false);
  assert.equal(sameListing(selections[5], watchSelections([{ ...aapl, bybitSymbol: "AAPLXUSDT" }], {})[0]), false);
  assert.equal(sameListing(selections[3], watchSelections([fx], {})[0]), true);
  assert.equal(switchInterval("5m", selections[3]), "1d");
  assert.equal(switchInterval("15m", selections[3]), "15m");
  assert.equal(switchInterval("5m", selections[0]), "5m");
});

test("a shared interval survives chart recreation and temporary daily fallbacks across sources", () => {
  const saved = new Map<string, string>();
  const storage = () => ({
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => { saved.set(key, value); },
  });
  const chart = createIntervalPreference(storage);
  assert.equal(chart.value, "1h");
  chart.remember("3m");
  assert.equal(switchInterval(chart.value, selections[2]), "3m"); // OKX
  assert.equal(switchInterval(chart.value, selections[0]), "1d"); // Coinbase
  assert.equal(switchInterval(chart.value, selections[3]), "1d"); // Bitget
  const reopened = createIntervalPreference(storage);
  assert.equal(switchInterval(reopened.value, selections[5]), "3m"); // Bybit
  assert.equal(switchInterval(reopened.value, selections[0]), "1d");
  reopened.remember("1d");
  assert.equal(switchInterval(createIntervalPreference(storage).value, selections[2]), "1d");
});

test("invalid or blocked storage keeps the initial interval and allows session changes", () => {
  for (const raw of ["", "constructor", "1M", "60", "3h", '"5m"']) {
    const choice = createIntervalPreference(() => ({ getItem: () => raw, setItem() {} }));
    assert.equal(choice.value, "1h");
  }
  const session = createIntervalPreference(() => { throw Error("blocked"); });
  assert.equal(session.value, "1h");
  session.remember("5m");
  assert.equal(switchInterval(session.value, selections[3]), "1d");
  assert.equal(switchInterval(session.value, selections[0]), "5m");
});

test("the chart picker preserves large watchlists and the last matching entry", () => {
  const many = Array.from({ length: 350 }, (_, i) => ({ ...inferProduct("TEST" + i + "-USD")!, venue: "coinbase" as const }));
  const data = parseWatchResponse(JSON.stringify({ id: "bulk", rows: watchSelections(many, {}) }), "bulk")!;
  assert.equal(data.length, many.length);
  const all = chartSymbols(data, [], new Map());
  assert.equal(adjacentSymbol(all, all[0].key, -1)?.key, "coinbase:TEST349-USD");
});
