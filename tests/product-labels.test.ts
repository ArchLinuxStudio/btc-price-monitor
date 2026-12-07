import assert from "node:assert/strict";
import test from "node:test";
import { candleVolumeUnit, productDisplaySymbol, productQuoteCurrency, productMarketBadge, productMarketDescription } from "../src/product-labels.js";
import { DEFAULT_PRODUCTS, inferProduct, type Product } from "../src/watchlist.js";

test("display pairs distinguish real USD, USDT spot, perpetuals and exact Bybit aliases", () => {
  assert.equal(productDisplaySymbol(inferProduct("ETH-USD")!), "ETHUSD");
  assert.equal(productDisplaySymbol(inferProduct("ETH-USDT")!), "ETHUSDT");
  assert.equal(productDisplaySymbol(inferProduct("ETH-USDT-CRYPTO-PERP")!), "ETHUSDT.P");
  const aliased: Product = { ...inferProduct("AMD-USDT-PERP")!, bybitSymbol: "AMDSTOCKUSDT", venue: "bybit" };
  assert.equal(productDisplaySymbol(aliased), "AMDSTOCKUSDT.P");
  assert.equal(productDisplaySymbol(aliased, "gate"), "AMDUSDT.P");
  assert.equal(candleVolumeUnit(aliased, "bybit"), "AMDSTOCK");
  assert.equal(candleVolumeUnit(aliased, "gate"), "张");
  assert.equal(candleVolumeUnit(inferProduct("ETH-USDT-CRYPTO-PERP")!, "okx"), "张");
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
