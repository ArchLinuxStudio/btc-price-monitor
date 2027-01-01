import test from "node:test";
import assert from "node:assert/strict";

import { formatPriceDifference, formatQuotePrice, formatUsdPrice, productPriceDigits } from "../src/price-format.ts";
import { inferProduct } from "../src/watchlist.ts";

test("Eastmoney preserves index hundredths and the three-decimal DIA OHLC feed", () => {
  const index = productPriceDigits(inferProduct("DJIA-INDEX")!);
  const fund = productPriceDigits(inferProduct("DIA-ETF")!);
  assert.equal(formatQuotePrice(50455.94, index), "50455.94");
  assert.equal(formatQuotePrice(503.8, fund), "503.800");
  assert.equal(formatPriceDifference(-0.005, fund), "0.005");
});

test("forex bids, OHLC and changes keep the venue precision, including trailing zeroes", () => {
  const euro = productPriceDigits({ ...inferProduct("EUR-USD-CFD")!, bitgetSymbol: "EURUSD" });
  const yen = productPriceDigits({ ...inferProduct("USD-JPY-CFD")!, bitgetSymbol: "USDJPY" });
  assert.equal(formatQuotePrice(1.08456, euro), "1.08456");
  assert.equal(formatQuotePrice(1.08, euro), "1.08000");
  assert.equal(formatQuotePrice(151.239, yen), "151.239");
  assert.equal(formatQuotePrice(151, yen), "151.000");
  assert.equal(formatPriceDifference(0, yen), "0.000");
  assert.equal(formatPriceDifference(1.08456 - 1.08457, euro), "0.00001");
  assert.equal(formatQuotePrice(null, yen), "—");
  assert.equal(formatQuotePrice(0, euro), "—");
  assert.equal(formatQuotePrice(1.08456, productPriceDigits(inferProduct("ETH-USD")!)), "1.0846");
});

test("formats large prices compactly with grouping and cents", () => {
  assert.equal(formatUsdPrice(999999.999), "1,000,000.00");
  assert.equal(formatUsdPrice(12345.6), "12,345.60");
});

test("keeps useful precision for inexpensive coins", () => {
  assert.equal(formatUsdPrice(12.34567), "12.3457");
  assert.equal(formatUsdPrice(0.123456), "0.1235");
  assert.equal(formatUsdPrice(0.00123456), "0.001235");
  assert.equal(formatUsdPrice(0.00000123), "0.00000123");
  assert.equal(formatUsdPrice(0.00000000123), "1.23e-9");
});

test("rejects unavailable or invalid prices", () => {
  assert.equal(formatUsdPrice(null), "—");
  assert.equal(formatUsdPrice(0), "—");
  assert.equal(formatUsdPrice(-1), "—");
  assert.equal(formatUsdPrice(Number.NaN), "—");
});
