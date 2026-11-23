import assert from "node:assert/strict";
import test from "node:test";
import { productQuoteCurrency, productMarketBadge, productMarketDescription, productManagerDescription } from "../src/product-labels.js";
import { DEFAULT_PRODUCTS, type Product } from "../src/watchlist.js";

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
    assert.ok(productManagerDescription(product).startsWith(`${expected}永续 · `));
  }
});
