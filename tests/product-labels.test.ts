import assert from "node:assert/strict";
import test from "node:test";
import {
  candleVolumeUnit, marketSourceNames, productDisplaySymbol, productQuoteCurrency, productMarketBadge,
  productMarketDescription,
} from "../src/product-labels.js";
import { DEFAULT_PRODUCTS, inferProduct, type Product } from "../src/watchlist.js";

test("Eastmoney labels distinguish delayed index points from the USD fund and share volume", () => {
  const index = inferProduct("DJIA-INDEX")!;
  const fund = inferProduct("DIA-ETF")!;
  assert.equal(marketSourceNames.eastmoney, "东财·延时");
  assert.equal(productDisplaySymbol(index), "DJIA指数");
  assert.equal(productQuoteCurrency(index), "点");
  assert.equal(productMarketBadge(index), "指数");
  assert.equal(productMarketDescription(index), "指数");
  assert.equal(candleVolumeUnit(index, "eastmoney"), "");
  assert.equal(productDisplaySymbol(fund), "DIA ETF");
  assert.equal(productQuoteCurrency(fund), "USD");
  assert.equal(productMarketBadge(fund), "USD ETF");
  assert.equal(productMarketDescription(fund), "交易所交易基金");
  assert.equal(candleVolumeUnit(fund, "eastmoney"), "股");
});

test("Bitget FX pairs show their own counter currency and never acquire spot or perpetual suffixes", () => {
  assert.equal(marketSourceNames.bitget, "Bitget");
  for (const pair of ["EUR/USD", "USD/JPY", "EUR/GBP", "USD/CNH"]) {
    const product = inferProduct(pair.replace("/", "-") + "-CFD")!;
    assert.equal(productDisplaySymbol(product), pair);
    assert.equal(productQuoteCurrency(product), pair.slice(-3));
    assert.equal(productMarketDescription(product), "外汇 CFD");
    assert.equal(productMarketBadge(product), "外汇 CFD");
    assert.equal(candleVolumeUnit(product, "bitget"), "");
  }
});

test("display pairs distinguish real USD, USDT spot, perpetuals and exact Bybit aliases", () => {
  assert.equal(productDisplaySymbol(inferProduct("ETH-USD")!), "ETHUSD");
  assert.equal(productDisplaySymbol(inferProduct("ETH-USDT")!), "ETHUSDT");
  assert.equal(productDisplaySymbol(inferProduct("ETH-USDT-CRYPTO-PERP")!), "ETHUSDT.P");
  const aliased: Product = { ...inferProduct("AMD-USDT-PERP")!, bybitSymbol: "AMDSTOCKUSDT", venue: "bybit" };
  assert.equal(productDisplaySymbol(aliased), "AMDSTOCKUSDT.P");
  assert.equal(productDisplaySymbol(aliased, "gate"), "AMDUSDT.P");
  assert.equal(candleVolumeUnit(aliased, "bybit"), "AMDSTOCK");
  assert.equal(candleVolumeUnit(aliased, "gate"), "张");
  for (const [ticker, kind] of [["BTC", "CRYPTO-"], ["ETH", "CRYPTO-"], ["AAPL", ""],
    ["XAU", "COMMODITY-"], ["EURUSD", "FOREX-"], ["US10Y", "BOND-"]]) {
    const product = inferProduct(ticker + "-USDT-" + kind + "PERP")!;
    assert.equal(candleVolumeUnit(product, "okx"), ticker);
  }
  assert.equal(candleVolumeUnit(inferProduct("ETH-USDT")!, "okx"), "ETH");
});

test("OKX market labels distinguish USD, USDT spot and every perpetual class", () => {
  assert.equal(productMarketBadge(DEFAULT_PRODUCTS[0]), "USD现货");
  const spot: Product = { ...DEFAULT_PRODUCTS[0], id: "BTC-USDT", symbol: "BTC/USDT", quoteCurrency: "USDT", okxSymbol: "BTC-USDT", fixed: false };
  assert.equal(productQuoteCurrency(spot), "USDT");
  assert.equal(productMarketBadge(spot), "USDT现货");
  assert.equal(productMarketDescription(spot), "现货");
  for (const [assetClass, expected] of Object.entries({crypto:"加密",equity:"股票类",commodity:"商品",forex:"外汇",bond:"债券"})) {
    const product: Product = { ...spot, marketType: "perpetual", assetClass: assetClass as Product["assetClass"] };
    assert.equal(productMarketBadge(product), "USDT永续");
    assert.equal(productMarketDescription(product), `${expected}永续合约`);
  }
});
