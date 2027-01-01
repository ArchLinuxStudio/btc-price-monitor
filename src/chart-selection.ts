import type { MarketSource } from "./price-feed-types.js";
import {
  inferProduct, getOkxSymbol, isMarketVenue, normalizeBitgetForexProduct, normalizeEastmoneyProduct,
  venueInstrument, venueSupportsProduct, type Product,
} from "./product-model.js";

const SPOT_PRODUCT_ID_PATTERN = /^([A-Z0-9][A-Z0-9._-]{0,63})-USD$/;
const PERPETUAL_PRODUCT_ID_PATTERN = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-PERP$/;
const PRODUCT_KEYS = new Set([
  "id",
  "symbol",
  "name",
  "krakenSymbol",
  "bitstampSymbol",
  "bitfinexSymbol",
  "bybitSymbol",
  "gateSymbol",
  "okxSymbol",
  "bitgetSymbol",
  "eastmoneySymbol",
  "quoteCurrency",
  "marketType",
  "assetClass",
  "fixed",
  "venue",
  "venueUnavailable",
]);

type UnknownRecord = Record<string, unknown>;

export interface ChartSelection {
  version: 1;
  product: Product;
  marketSource: MarketSource | null;
}

function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOnlyKeys(value: UnknownRecord, allowed: ReadonlySet<string>): boolean {
  return Object.keys(value).every((key) => allowed.has(key));
}

function cleanRemoteText(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  return cleaned || fallback;
}

function exactNullableString(value: unknown, expected: string): string | null | undefined {
  if (value === null) return null;
  if (value === expected) return expected;
  return undefined;
}

function normalizeBitstampSymbol(value: unknown, ticker: string): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string" || !/^[A-Z0-9]+$/.test(ticker)) return undefined;
  const expected = `${ticker.toLowerCase()}usd`;
  return value === expected ? expected : undefined;
}

function normalizeBitfinexSymbol(value: unknown, ticker: string): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const expected = `t${ticker}USD`;
  return value === expected ? expected : undefined;
}

function normalizeSpotProduct(value: UnknownRecord, id: string, ticker: string): Product | null {
  if (
    value.symbol !== ticker
    || typeof value.name !== "string"
    || typeof value.fixed !== "boolean"
    // Older snapshots marked the two automatic USD defaults as fixed.
    || (value.fixed && (value.venue !== undefined || (id !== "BTC-USD" && id !== "ETH-USD")))
  ) return null;

  const krakenSymbol = exactNullableString(value.krakenSymbol, `${ticker}/USD`);
  const bitstampSymbol = normalizeBitstampSymbol(value.bitstampSymbol, ticker);
  const bitfinexSymbol = normalizeBitfinexSymbol(value.bitfinexSymbol, ticker);
  if (
    krakenSymbol === undefined
    || bitstampSymbol === undefined
    || bitfinexSymbol === undefined
  ) return null;
  if (value.bybitSymbol !== undefined || value.gateSymbol !== undefined) return null;
  if (value.okxSymbol !== undefined) return null;
  if (value.quoteCurrency !== undefined && value.quoteCurrency !== "USD") return null;
  if (value.marketType !== undefined && value.marketType !== "spot") return null;
  if (value.assetClass !== undefined && value.assetClass !== "crypto") return null;

  return {
    id,
    symbol: ticker,
    name: cleanRemoteText(value.name, ticker),
    krakenSymbol,
    bitstampSymbol,
    bitfinexSymbol,
    quoteCurrency: "USD",
    marketType: "spot",
    assetClass: "crypto",
    fixed: false,
  };
}

function normalizePerpetualProduct(value: UnknownRecord, id: string, ticker: string): Product | null {
  if (
    value.symbol !== `${ticker}.P`
    || typeof value.name !== "string"
    || value.fixed !== false
    || value.krakenSymbol !== null
    || value.bitstampSymbol !== null
    || value.bitfinexSymbol !== null
    || value.quoteCurrency !== "USDT"
    || value.marketType !== "perpetual"
    || value.assetClass !== "equity"
  ) return null;

  const bybitSymbol = value.bybitSymbol === null ? null
    : typeof value.bybitSymbol === "string" && /^[A-Z0-9]{2,80}USDT$/.test(value.bybitSymbol) ? value.bybitSymbol : undefined;
  const gateSymbol = exactNullableString(value.gateSymbol, `${ticker}_USDT`);
  if (
    bybitSymbol === undefined
    || gateSymbol === undefined
    || (bybitSymbol === null && gateSymbol === null && !value.okxSymbol && !value.venueUnavailable)
  ) return null;

  return {
    id,
    symbol: `${ticker}.P`,
    name: cleanRemoteText(value.name, ticker),
    krakenSymbol: null,
    bitstampSymbol: null,
    bitfinexSymbol: null,
    bybitSymbol,
    gateSymbol,
    ...(value.okxSymbol === undefined ? {} : { okxSymbol: value.okxSymbol as string | null }),
    quoteCurrency: "USDT",
    marketType: "perpetual",
    assetClass: "equity",
    fixed: false,
  };
}

function normalizeInstrument(value: UnknownRecord & { id: string }): Product | null {
  if (value.venue === "eastmoney" || value.marketType === "index" || value.marketType === "etf"
    || value.eastmoneySymbol !== undefined) return normalizeEastmoneyProduct(value);
  if (value.venue === "bitget" || value.marketType === "cfd" || value.bitgetSymbol !== undefined) {
    return normalizeBitgetForexProduct(value);
  }
  const spotMatch = SPOT_PRODUCT_ID_PATTERN.exec(value.id);
  if (spotMatch) return normalizeSpotProduct(value, value.id, spotMatch[1]);

  const inferred = inferProduct(value.id);
  if (inferred?.quoteCurrency === "USDT" && value.okxSymbol !== undefined) {
    if (typeof value.name !== "string" || value.fixed !== false
      || value.symbol !== inferred.symbol || value.quoteCurrency !== inferred.quoteCurrency
      || value.marketType !== inferred.marketType || value.assetClass !== inferred.assetClass
      || value.krakenSymbol !== null || value.bitstampSymbol !== null || value.bitfinexSymbol !== null) return null;
    const product = { ...inferred, name: cleanRemoteText(value.name, inferred.symbol), okxSymbol: value.okxSymbol } as Product;
    if (value.okxSymbol !== null && !getOkxSymbol(product)) return null;
    if (inferred.assetClass === "equity") {
      if (value.okxSymbol === null && value.bybitSymbol === null && value.gateSymbol === null) return product;
      return normalizePerpetualProduct(value, value.id, inferred.symbol.slice(0, -2));
    }
    if (value.bybitSymbol != null || value.gateSymbol != null) return null;
    return product;
  }

  const perpetualMatch = PERPETUAL_PRODUCT_ID_PATTERN.exec(value.id);
  if (perpetualMatch) return normalizePerpetualProduct(value, value.id, perpetualMatch[1]);
  return null;
}

function normalizeProduct(value: unknown): Product | null {
  if (!isRecord(value) || !hasOnlyKeys(value, PRODUCT_KEYS) || typeof value.id !== "string") return null;
  const product = normalizeInstrument({ ...value, id: value.id });
  if (!product) return null;
  if (value.venue === undefined) return value.venueUnavailable === undefined ? product : null;
  if (!isMarketVenue(value.venue) || !venueSupportsProduct(product, value.venue) || value.fixed !== false
    || (value.venueUnavailable !== undefined && typeof value.venueUnavailable !== "boolean")) return null;
  const listing: Product = { ...product, venue: value.venue, fixed: false };
  if (value.venueUnavailable === true) listing.venueUnavailable = true;
  else if (!venueInstrument(listing, value.venue)) return null;
  return listing;
}

function parseSelectionValue(value: unknown): UnknownRecord | null {
  if (typeof value !== "string") return isRecord(value) ? value : null;
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function createChartSelection(
  product: Product,
  marketSource: MarketSource | null,
): ChartSelection {
  const normalizedProduct = normalizeProduct(product);
  if (!normalizedProduct) throw new TypeError("Invalid chart product");
  if (marketSource !== null && (!isMarketVenue(marketSource)
    || ((marketSource === "bitget" || marketSource === "eastmoney") && normalizedProduct.venue !== marketSource)
    || (normalizedProduct.venue && normalizedProduct.venue !== marketSource))) {
    throw new TypeError("Invalid chart market source");
  }
  const source = normalizedProduct.venueUnavailable ? null : normalizedProduct.venue ?? marketSource;
  return { version: 1, product: normalizedProduct, marketSource: source };
}

export function serializeChartSelection(selection: ChartSelection): string {
  const normalized = createChartSelection(selection.product, selection.marketSource);
  return JSON.stringify(normalized);
}

export function parseChartSelection(value: unknown): ChartSelection | null {
  const parsed = parseSelectionValue(value);
  if (
    !parsed
    || parsed.version !== 1
    || Object.keys(parsed).length !== 3
    || !("product" in parsed)
    || !("marketSource" in parsed)
  ) return null;

  const product = normalizeProduct(parsed.product);
  const marketSource = parsed.marketSource;
  if (!product || (marketSource !== null && !isMarketVenue(marketSource))) return null;
  if ((marketSource === "bitget" || marketSource === "eastmoney") && product.venue !== marketSource) return null;
  if (product.venue && marketSource !== (product.venueUnavailable ? null : product.venue)) return null;
  return { version: 1, product, marketSource };
}
