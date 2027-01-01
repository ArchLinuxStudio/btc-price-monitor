import test from "node:test";
import assert from "node:assert/strict";

import {
  createChartSelection,
  parseChartSelection,
  serializeChartSelection,
} from "../src/chart-selection.ts";
import { DEFAULT_PRODUCTS, parseBitgetForexCatalog, type Product } from "./reference/watchlist.ts";
import { chartWindowTitle, createChartTitleUpdater } from "../src/chart-window.ts";
import { EASTMONEY_PRODUCTS } from "../src/product-model.ts";
import { rangeInterval } from "../src/chart-date-range.ts";

test("cash index and ETF chart selections require the exact listing, class and units", () => {
  for (const listing of EASTMONEY_PRODUCTS) {
    const selected = createChartSelection(listing, "eastmoney");
    assert.deepEqual(parseChartSelection(serializeChartSelection(selected)), selected);
    assert.match(chartWindowTitle(selected, { price: 123, stale: false, syncing: false }), /东财·延时/);
    assert.equal(parseChartSelection({ ...selected, marketSource: "okx" }), null);
    for (const change of [{ eastmoneySymbol: "107.AAPL" }, { venue: "coinbase" },
      { quoteCurrency: "USDT" }, { marketType: "perpetual" }, { okxSymbol: "DIA-USDT-SWAP" }]) {
      assert.equal(parseChartSelection({ ...selected, product: { ...listing, ...change } }), null);
    }
  }
  assert.equal(rangeInterval("5D", "eastmoney"), "30m");
  assert.equal(rangeInterval("1M", "eastmoney"), "1d");
  assert.equal(rangeInterval("1Y", "eastmoney"), "1w");
});

const bitcoin: Product = {
  id: "BTC-USD",
  symbol: "BTC",
  name: "  Bit\u0000coin\n  Core  ",
  krakenSymbol: "BTC/USD",
  bitstampSymbol: "btcusd",
  bitfinexSymbol: "tBTCUSD",
  fixed: false,
};

const applePerpetual: Product = {
  id: "AAPL-USDT-PERP",
  symbol: "AAPL.P",
  name: " Apple\u202e   Inc. ",
  krakenSymbol: null,
  bitstampSymbol: null,
  bitfinexSymbol: null,
  bybitSymbol: "AAPLUSDT",
  gateSymbol: "AAPL_USDT",
  quoteCurrency: "USDT",
  marketType: "perpetual",
  assetClass: "equity",
  fixed: false,
};

test("creates a canonical versioned spot selection and cleans remote text", () => {
  const selection = createChartSelection(bitcoin, "kraken");

  assert.deepEqual(selection, {
    version: 1,
    product: {
      ...bitcoin,
      name: "Bit coin Core",
      quoteCurrency: "USD",
      marketType: "spot",
      assetClass: "crypto",
    },
    marketSource: "kraken",
  });
  assert.deepEqual(parseChartSelection(serializeChartSelection(selection)), selection);
});

test("opens removable USD defaults and reads legacy fixed chart selections", () => {
  for (const product of DEFAULT_PRODUCTS) {
    const selection = createChartSelection(product, "coinbase");
    assert.equal(selection.product.fixed, false);
    assert.deepEqual(parseChartSelection(serializeChartSelection(selection)), selection);
    const legacy = { ...selection, product: { ...product, fixed: true } };
    assert.deepEqual(parseChartSelection(legacy), selection);
  }
});

test("round-trips exact perpetual mappings while removing bidi controls from names", () => {
  const selection = createChartSelection(applePerpetual, "bybit");
  const parsed = parseChartSelection(serializeChartSelection(selection));

  assert.ok(parsed);
  assert.equal(parsed.product.name, "Apple Inc.");
  assert.equal(parsed.product.bybitSymbol, "AAPLUSDT");
  assert.equal(parsed.product.gateSymbol, "AAPL_USDT");
  assert.equal(parsed.marketSource, "bybit");
});

test("a venue-bound chart opens on its selected exchange before the first quote", () => {
  const gate: Product = { ...applePerpetual, venue: "gate", bybitSymbol: null };
  const selection = createChartSelection(gate, null);
  assert.equal(selection.marketSource, "gate");
  assert.deepEqual(parseChartSelection(serializeChartSelection(selection)), selection);
  assert.throws(() => createChartSelection(gate, "bybit"), /Invalid chart market source/);
  assert.equal(parseChartSelection({ ...selection, marketSource: "bybit" }), null);
  const usd: Product = { ...bitcoin, venue: "kraken", fixed: false };
  assert.equal(parseChartSelection(serializeChartSelection(createChartSelection(usd, null)))?.marketSource, "kraken");
});

test("a delisted venue survives chart selection without an active source", () => {
  const delisted: Product = { ...applePerpetual, venue: "gate", venueUnavailable: true,
    bybitSymbol: null, gateSymbol: null };
  const chart = parseChartSelection(serializeChartSelection(createChartSelection(delisted, null)));
  assert.equal(chart?.marketSource, null);
  assert.equal(chart?.product.venue, "gate");
  assert.equal(chart?.product.venueUnavailable, true);
});

test("a Bitget forex chart preserves the exact pair, currency and CFD identity through serialization", () => {
  const [yen] = parseBitgetForexCatalog({ code: "00000", data: [
    { symbol: "USDJPY", bid1: "162.012", ask1: "162.015", quoteTime: "1797401200298" },
  ] });
  const selection = createChartSelection(yen, null);
  assert.equal(selection.marketSource, "bitget");
  assert.deepEqual(parseChartSelection(serializeChartSelection(selection)), { version: 1, product: yen, marketSource: "bitget" });
  const inactive = { ...yen, bitgetSymbol: null, venueUnavailable: true };
  const delisted = createChartSelection(inactive, "bitget");
  assert.deepEqual(parseChartSelection(serializeChartSelection(delisted)), { version: 1, product: inactive, marketSource: null });
  for (const altered of [
    { symbol: "USDJPY" }, { bitgetSymbol: "EURUSD" }, { bitgetSymbol: "USDJPY.s" }, { bitgetSymbol: null },
    { quoteCurrency: "USD" }, { assetClass: "crypto" }, { marketType: "perpetual" }, { id: "USD-JPY" },
    { venue: "coinbase" }, { venue: undefined }, { krakenSymbol: "USD/JPY" }, { okxSymbol: "USDJPY-USDT-SWAP" },
  ]) assert.equal(parseChartSelection({ ...selection, product: { ...yen, ...altered } }), null);
  assert.equal(parseChartSelection({ ...selection, marketSource: "coinbase" }), null);
  assert.equal(parseChartSelection({ ...selection, product: bitcoin }), null);
  assert.throws(() => createChartSelection(bitcoin, "bitget"), /Invalid chart market source/);
  assert.throws(() => createChartSelection({ ...bitcoin, bitgetSymbol: "USDJPY" }, "coinbase"), /Invalid chart product/);
});

test("native chart titles follow the selected pair, source and quote precision", () => {
  const live = { price: 96_327.42, stale: false, syncing: false };
  const loading = { price: null, stale: true, syncing: false };
  const spot = createChartSelection(bitcoin, "coinbase");
  const stock = createChartSelection(applePerpetual, "bybit");
  assert.equal(chartWindowTitle(spot, live, 94_000), "BTCUSD 96,327.42 · Bit coin Core · Coinbase");
  assert.equal(chartWindowTitle(stock, loading), "AAPLUSDT.P · Apple Inc. · Bybit");
  assert.equal(chartWindowTitle(stock, loading, 125), "AAPLUSDT.P 125.00（收盘） · Apple Inc. · Bybit");
  assert.match(chartWindowTitle(spot, { ...live, stale: true }), /96,327\.42（滞后）/);
  assert.match(chartWindowTitle(spot, { ...live, syncing: true }), /96,327\.42（同步中）/);
  assert.equal(chartWindowTitle(null, live), "Crypto Top — K线图");
  const [yen] = parseBitgetForexCatalog({ code: "00000", data: [
    { symbol: "USDJPY", bid1: "162.010", ask1: "162.015", quoteTime: "1797401200298" },
  ] });
  assert.match(chartWindowTitle(createChartSelection(yen, null), { ...live, price: 162.01 }),
    /^USD\/JPY 162\.010 .*Bitget$/);
});

test("native title updates skip duplicates, keep the newest selection and recover after a failed write", async () => {
  const calls: string[] = [];
  let finish!: () => void;
  const slow = new Promise<void>(resolve => { finish = resolve; });
  const setTitle = createChartTitleUpdater(async title => {
    calls.push(title);
    if (calls.length === 1) await slow;
    if (calls.length === 3) throw new Error("unavailable");
  });
  const first = setTitle("BTCUSD 89,900.00（收盘）");
  void setTitle("BTCUSD 90,000.00");
  await Promise.resolve();
  void setTitle("BTCUSD 90,010.00");
  void setTitle("ETHUSDT.P");
  finish();
  await first;
  await setTitle("ETHUSDT.P");
  await setTitle("ETHUSDT.P 2,450.00");
  await setTitle("ETHUSDT.P 2,450.00");
  assert.deepEqual(calls, ["BTCUSD 90,000.00", "ETHUSDT.P", "ETHUSDT.P 2,450.00", "ETHUSDT.P 2,450.00"]);
});

test("accepts null or every known live market source", () => {
  for (const source of [null, "coinbase", "kraken", "bitstamp", "bitfinex", "bybit", "gate"] as const) {
    const selection = createChartSelection(bitcoin, source);
    assert.equal(parseChartSelection(serializeChartSelection(selection))?.marketSource, source);
  }
});

test("strictly rejects malformed envelopes, ids, product metadata, and sources", () => {
  const valid = JSON.parse(serializeChartSelection(createChartSelection(applePerpetual, "gate"))) as {
    version: number;
    product: Record<string, unknown>;
    marketSource: unknown;
    extra?: unknown;
  };

  assert.equal(parseChartSelection("not json"), null);
  assert.equal(parseChartSelection(null), null);
  assert.equal(parseChartSelection({}), null);

  assert.equal(parseChartSelection({ ...valid, version: 2 }), null);
  assert.equal(parseChartSelection({ ...valid, extra: true }), null);
  assert.equal(parseChartSelection({ ...valid, marketSource: "binance" }), null);
  assert.equal(parseChartSelection({ ...valid, product: { ...valid.product, id: "AAPL-USDT" } }), null);
  assert.equal(parseChartSelection({ ...valid, product: { ...valid.product, symbol: "AAPL" } }), null);
  assert.equal(
    parseChartSelection({ ...valid, product: { ...valid.product, bybitSymbol: "../TSLAUSDT" } }),
    null,
  );
  assert.equal(
    parseChartSelection({ ...valid, product: { ...valid.product, gateSymbol: "TSLA_USDT" } }),
    null,
  );
  assert.equal(
    parseChartSelection({
      ...valid,
      product: { ...valid.product, bybitSymbol: null, gateSymbol: null },
    }),
    null,
  );
  assert.equal(
    parseChartSelection({ ...valid, product: { ...valid.product, unexpectedRemoteField: true } }),
    null,
  );
});

test("create and serialization reject values that only satisfy the TypeScript shape", () => {
  assert.throws(
    () => createChartSelection({ ...applePerpetual, bybitSymbol: "MSFT/USDT" }, "bybit"),
    /Invalid chart product/,
  );
  assert.throws(
    () => serializeChartSelection({
      version: 1,
      product: applePerpetual,
      marketSource: "unsupported" as "coinbase",
    }),
    /Invalid chart market source/,
  );
});
