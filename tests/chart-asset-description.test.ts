import assert from "node:assert/strict";
import test from "node:test";
import { describeChartAsset } from "../src/chart-asset-description.ts";
import { defaultProducts, inferProduct, type Product } from "../src/product-model.ts";

function about(id: string, options: Partial<Product> = {}) {
  const product = inferProduct(id);
  assert.ok(product);
  return describeChartAsset({ ...product, ...options });
}

test("built-in USD defaults, spot and perpetual coins share offline underlying descriptions", () => {
  const [btc, eth] = defaultProducts().map(describeChartAsset);
  assert.match(btc.description, /比特币.*转账/);
  assert.match(eth.description, /以太坊.*手续费/);
  assert.equal(btc.generic, undefined);
  assert.equal(btc.noMarketCap, undefined);
  assert.deepEqual(about("BTC-USDT"), btc);
  assert.deepEqual(about("ETH-USDT-CRYPTO-PERP"), eth);
  assert.match(about("SOL-USDT-CRYPTO-PERP").description, /Solana/);
});

test("asset descriptions use the underlying and distinguish class and venue collisions", () => {
  assert.match(about("AMD-USDT-PERP", { bybitSymbol: "AMDSTOCKUSDT" }).description, /处理器/);
  assert.match(about("NVDA-USDT-PERP").description, /英伟达.*GPU/);
  assert.equal(about("TSLA-USDT-PERP").noMarketCap, undefined);
  assert.match(about("META-USDT-PERP").description, /Facebook/);
  assert.doesNotMatch(about("META-USD", { name: "MetaDAO" }).description, /Facebook/);
  assert.match(about("DIA-USD").description, /链上/);
  assert.match(about("DIA-ETF").description, /跟踪道琼斯/);
  assert.equal(about("DIA-USD").noMarketCap, undefined);
  assert.match(about("DJIA-INDEX").description, /股价加权/);
  const anta = "ANTA-USDT-PERP";
  assert.match(about(anta, { venue: "gate", name: "Antalpha" }).description, /安踏体育/);
  assert.match(about(anta, { venue: "bybit", name: "安踏体育" }).description, /Antalpha/);
  assert.doesNotMatch(about(anta, { name: "Antalpha" }).description, /安踏体育|Antalpha/);
});

test("funds, indexes, forex and commodities do not show a company or token market cap", () => {
  for (const id of ["DJIA-INDEX", "DIA-ETF", "SPY-USDT-PERP", "QQQ-USDT-PERP", "IBIT-USDT-PERP",
    "XLF-USDT-PERP", "XAU-USDT-COMMODITY-PERP", "USD-CNH-CFD", "US10Y-USDT-BOND-PERP"]) {
    assert.equal(about(id).noMarketCap, true, id);
  }
  assert.match(about("TQQQ-USDT-PERP").description, /单日/);
  assert.match(about("CL-USDT-COMMODITY-PERP").description, /WTI/);
  assert.match(about("BZ-USDT-COMMODITY-PERP").description, /布伦特/);
  assert.match(about("XAU-USDT-COMMODITY-PERP").description, /黄金/);
  assert.doesNotMatch(about("XAU-USDT-CRYPTO-PERP").description, /黄金/);
  assert.equal(about("QQQ-USD").noMarketCap, undefined);
});

test("currency direction comes from the actual forex pair for CFD and swap listings", () => {
  assert.match(about("USD-CNH-CFD").description, /1 美元可兑换多少离岸人民币/);
  assert.match(about("EURUSD-USDT-FOREX-PERP").description, /1 欧元可兑换多少美元/);
  assert.match(about("JPY-USD-CFD").description, /日元相对美元升值/);
  assert.equal(about("OTHER-USDT-FOREX-PERP").generic, true);
});

test("unrecognized symbols retain their listing and permit a verified online description", () => {
  for (const id of ["ZZ-USD", "ZZ-USDT", "ZZ-USDT-PERP", "ZZ-USDT-CRYPTO-PERP"]) {
    const profile = about(id, { name: "Example" });
    assert.equal(profile.generic, true);
    assert.match(profile.description, /Example/);
    assert.equal(profile.noMarketCap, undefined);
  }
  assert.match(about("ZZ-USD").description, /美元/);
  assert.match(about("ZZ-USDT").description, /USDT/);
  assert.doesNotMatch(about("BTC.P-USD").description, /比特币/);
});
