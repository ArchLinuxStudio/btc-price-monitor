const PRODUCT_ID_PATTERN = /^([A-Z0-9][A-Z0-9._-]{0,63})-USD$/;
export const PERPETUAL_PRODUCT_ID_PATTERN = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-PERP$/;
const USDT_SPOT_PRODUCT_ID_PATTERN = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT$/;
const CLASS_PERPETUAL_PRODUCT_ID_PATTERN = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-(CRYPTO|COMMODITY|FOREX|BOND)-PERP$/;
export const SYMBOL_PATTERN = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;

// The CFD ticker list also includes metals, indices and energy contracts.
// Only a pair of recognized fiat currencies can be a forex listing.
const FOREX_CURRENCIES = {
  AUD: "澳元", BRL: "巴西雷亚尔", CAD: "加元", CHF: "瑞士法郎", CLP: "智利比索",
  CNH: "离岸人民币", COP: "哥伦比亚比索", CZK: "捷克克朗", DKK: "丹麦克朗", EUR: "欧元",
  GBP: "英镑", HUF: "匈牙利福林", IDR: "印尼盾", ILS: "以色列新谢克尔", INR: "印度卢比",
  JPY: "日元", KRW: "韩元", MXN: "墨西哥比索", NOK: "挪威克朗", NZD: "新西兰元",
  PLN: "波兰兹罗提", SEK: "瑞典克朗", SGD: "新加坡元", THB: "泰铢", TRY: "土耳其里拉",
  TWD: "新台币", USD: "美元", ZAR: "南非兰特",
} as const;

export type ForexCurrency = keyof typeof FOREX_CURRENCIES;
export type ProductQuoteCurrency = ForexCurrency | "USDT" | "POINTS";

export type ProductAssetClass = "crypto" | "equity" | "commodity" | "forex" | "bond" | "index" | "etf";
export const MARKET_VENUES = ["coinbase", "kraken", "bitstamp", "bitfinex", "bybit", "gate", "okx", "bitget", "eastmoney"] as const;
export type MarketVenue = typeof MARKET_VENUES[number];

export interface Product {
  id: string;
  symbol: string;
  name: string;
  krakenSymbol: string | null;
  bitstampSymbol: string | null;
  bitfinexSymbol: string | null;
  bybitSymbol?: string | null;
  gateSymbol?: string | null;
  okxSymbol?: string | null;
  bitgetSymbol?: string | null;
  eastmoneySymbol?: string | null;
  quoteCurrency?: ProductQuoteCurrency;
  marketType?: "spot" | "perpetual" | "cfd" | "index" | "etf";
  assetClass?: ProductAssetClass;
  fixed: boolean;
  venue?: MarketVenue;
  venueUnavailable?: boolean;
}

export interface BackupSourceMappings {
  bitstamp: Map<string, string> | null;
  bitfinex: Map<string, string> | null;
}

export interface ProductCatalogAvailability {
  coinbase: boolean;
  bybit: boolean;
  gate: boolean;
  okxSpot?: boolean;
  okxSwap?: boolean;
  bitget?: boolean;
}

export interface ProductCatalogSnapshot {
  products: Product[];
  availability: ProductCatalogAvailability;
}

export interface SearchableProduct {
  id: string;
  symbol: string;
  name: string;
  venue?: MarketVenue;
}

export type UnknownRecord = Record<string, unknown>;

interface BitfinexPairParts {
  base: string;
  quote: string;
  pair: string;
}

export const DEFAULT_PRODUCTS: readonly Readonly<Product>[] = Object.freeze([
  Object.freeze({
    id: "BTC-USD",
    symbol: "BTC",
    name: "Bitcoin",
    krakenSymbol: "BTC/USD",
    bitstampSymbol: "btcusd",
    bitfinexSymbol: "tBTCUSD",
    fixed: false,
  }),
  Object.freeze({
    id: "ETH-USD",
    symbol: "ETH",
    name: "Ethereum",
    krakenSymbol: "ETH/USD",
    bitstampSymbol: "ethusd",
    bitfinexSymbol: "tETHUSD",
    fixed: false,
  }),
]);

// The market number is part of each verified security ID. Neither listing
// participates in crypto fallback selection or exchange directory discovery.
export const EASTMONEY_PRODUCTS: readonly Readonly<Product>[] = Object.freeze([
  Object.freeze({
    id: "DJIA-INDEX", symbol: "DJIA", name: "道琼斯工业平均指数",
    venue: "eastmoney", eastmoneySymbol: "100.DJIA",
    marketType: "index", assetClass: "index", quoteCurrency: "POINTS",
    krakenSymbol: null, bitstampSymbol: null, bitfinexSymbol: null, fixed: false,
  }),
  Object.freeze({
    id: "DIA-ETF", symbol: "DIA", name: "道琼斯工业平均指数 ETF（SPDR）",
    venue: "eastmoney", eastmoneySymbol: "107.DIA",
    marketType: "etf", assetClass: "etf", quoteCurrency: "USD",
    krakenSymbol: null, bitstampSymbol: null, bitfinexSymbol: null, fixed: false,
  }),
]);

export function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === "object";
}

export function cloneProduct(product: Readonly<Product>): Product {
  // Older v1 watchlists marked the two automatic USD rows as fixed.
  return { ...product, fixed: false };
}

export function defaultProducts(): Product[] {
  return DEFAULT_PRODUCTS.map(cloneProduct);
}

export function cleanText(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  return cleaned || fallback;
}

function isForexCurrency(code: string): code is ForexCurrency {
  return Object.prototype.hasOwnProperty.call(FOREX_CURRENCIES, code);
}

export function forexProduct(base: string, quote: string, bitgetSymbol: string | null): Product | null {
  if (!isForexCurrency(base) || !isForexCurrency(quote) || base === quote) return null;
  return {
    id: `${base}-${quote}-CFD`,
    symbol: `${base}/${quote}`,
    name: `${FOREX_CURRENCIES[base]}兑${FOREX_CURRENCIES[quote]} 外汇 CFD`,
    krakenSymbol: null, bitstampSymbol: null, bitfinexSymbol: null, bitgetSymbol,
    quoteCurrency: quote, marketType: "cfd", assetClass: "forex", venue: "bitget", fixed: false,
  };
}

// Display precision observed on the public CFD ticker, including currencies
// whose prices are conventionally quoted with fewer than five decimal places.
const BITGET_DIGITS: Partial<Record<ForexCurrency, number>> = {
  IDR: 1, CLP: 2, COP: 2, KRW: 2, HUF: 3, INR: 3, JPY: 3, THB: 3, TWD: 3, CZK: 4,
};

export function bitgetPriceDigits(symbol: string): number {
  const quote = symbol.slice(-3);
  return isForexCurrency(quote) ? BITGET_DIGITS[quote] ?? 5 : 5;
}

export function inferProduct(productId: unknown): Product | null {
  if (typeof productId !== "string") return null;
  const id = productId.trim().toUpperCase();
  const eastmoney = EASTMONEY_PRODUCTS.find(product => product.id === id);
  if (eastmoney) return cloneProduct(eastmoney);
  const forex = /^([A-Z]{3})-([A-Z]{3})-CFD$/.exec(id);
  if (forex) return forexProduct(forex[1], forex[2], null);
  const usdtSpotMatch = USDT_SPOT_PRODUCT_ID_PATTERN.exec(id);
  const classPerpetualMatch = CLASS_PERPETUAL_PRODUCT_ID_PATTERN.exec(id);
  if (usdtSpotMatch || classPerpetualMatch) {
    const ticker = (usdtSpotMatch || classPerpetualMatch)![1];
    return {
      id,
      symbol: usdtSpotMatch ? `${ticker}/USDT` : `${ticker}.P`,
      name: ticker,
      krakenSymbol: null,
      bitstampSymbol: null,
      bitfinexSymbol: null,
      okxSymbol: null,
      quoteCurrency: "USDT",
      marketType: usdtSpotMatch ? "spot" : "perpetual",
      assetClass: usdtSpotMatch ? "crypto" : classPerpetualMatch![2].toLowerCase() as ProductAssetClass,
      fixed: false,
    };
  }
  const perpetualMatch = PERPETUAL_PRODUCT_ID_PATTERN.exec(id);
  if (perpetualMatch) {
    const ticker = perpetualMatch[1];
    return {
      id,
      symbol: `${ticker}.P`,
      name: ticker,
      krakenSymbol: null,
      bitstampSymbol: null,
      bitfinexSymbol: null,
      bybitSymbol: null,
      gateSymbol: null,
      quoteCurrency: "USDT",
      marketType: "perpetual",
      assetClass: "equity",
      fixed: false,
    };
  }
  const match = PRODUCT_ID_PATTERN.exec(id);
  if (!match) return null;

  const builtin = DEFAULT_PRODUCTS.find((product) => product.id === id);
  if (builtin) return cloneProduct(builtin);

  const symbol = match[1];
  return {
    id,
    symbol,
    name: symbol,
    krakenSymbol: null,
    bitstampSymbol: null,
    bitfinexSymbol: null,
    fixed: false,
  };
}

export function storedBitstampSymbol(value: unknown, productSymbol: unknown): string | null {
  if (typeof value !== "string") return null;
  const marketSymbol = value.trim().toLowerCase();
  if (
    typeof productSymbol !== "string"
    || !/^[A-Z0-9]+$/.test(productSymbol)
    || !/^[a-z0-9]{2,80}$/.test(marketSymbol)
    || !marketSymbol.endsWith("usd")
  ) return null;
  const base = marketSymbol.slice(0, -3);
  return base.toUpperCase() === productSymbol ? marketSymbol : null;
}

export function bitfinexPairParts(value: unknown): BitfinexPairParts | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const pair = (trimmed.startsWith("t") ? trimmed.slice(1) : trimmed).toUpperCase();
  if (!/^[A-Z0-9._-]+(?::[A-Z0-9._-]+)?$/.test(pair)) return null;
  if (pair.includes(":")) {
    const parts = pair.split(":");
    return parts.length === 2 && parts[0] && parts[1]
      ? { base: parts[0], quote: parts[1], pair }
      : null;
  }
  if (!/^[A-Z0-9]+$/.test(pair) || !pair.endsWith("USD") || pair.length <= 3) return null;
  return { base: pair.slice(0, -3), quote: "USD", pair };
}

export function storedBitfinexSymbol(value: unknown, productSymbol: unknown): string | null {
  const parts = bitfinexPairParts(value);
  if (!parts || parts.quote !== "USD") return null;
  return typeof productSymbol === "string" && parts.base === productSymbol.toUpperCase()
    ? `t${parts.pair}`
    : null;
}

export function storedBybitSymbol(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const symbol = value.trim().toUpperCase();
  return /^[A-Z0-9]{2,80}USDT$/.test(symbol) ? symbol : null;
}

export function storedGateSymbol(value: unknown, productTicker?: unknown): string | null {
  if (typeof value !== "string") return null;
  const symbol = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,80}_USDT$/.test(symbol)) return null;
  if (typeof productTicker === "string") {
    const ticker = symbol.slice(0, -"_USDT".length);
    if (ticker !== productTicker.trim().toUpperCase()) return null;
  }
  return symbol;
}

// Validate a persisted official mapping; never synthesize a subscription for an
// instrument that was not returned by the OKX directory.
export function storedOkxSymbol(value: unknown, product: Product): string | null {
  if (typeof value !== "string" || product.quoteCurrency !== "USDT") return null;
  const match = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT(-SWAP)?$/.exec(value);
  if (!match) return null;
  const perpetual = product.marketType === "perpetual";
  if (Boolean(match[2]) !== perpetual) return null;
  const classSuffix = product.assetClass === "equity" ? "" : `-${product.assetClass?.toUpperCase()}`;
  const expectedId = perpetual
    ? `${match[1]}-USDT${classSuffix}-PERP`
    : `${match[1]}-USDT`;
  return product.id === expectedId ? value : null;
}

export function getOkxSymbol(product: Readonly<Product>): string | null {
  const inferred = inferProduct(product.id);
  if (!inferred || inferred.id !== product.id || inferred.symbol !== product.symbol
    || inferred.quoteCurrency !== "USDT" || product.quoteCurrency !== inferred.quoteCurrency
    || product.marketType !== inferred.marketType || product.assetClass !== inferred.assetClass) return null;
  return storedOkxSymbol(product.okxSymbol, inferred);
}

/** A saved CFD is always venue-bound. An ID alone never supplies a trading symbol. */
export function normalizeBitgetForexProduct(value: unknown): Product | null {
  if (!isRecord(value) || value.venue !== "bitget" || value.assetClass !== "forex"
    || value.marketType !== "cfd" || value.fixed !== false || typeof value.name !== "string"
    || value.krakenSymbol !== null || value.bitstampSymbol !== null || value.bitfinexSymbol !== null
    || value.bybitSymbol != null || value.gateSymbol != null || value.okxSymbol != null || value.eastmoneySymbol != null
    || (value.venueUnavailable !== undefined && typeof value.venueUnavailable !== "boolean")) return null;
  const product = inferProduct(value.id);
  if (product?.marketType !== "cfd" || product.id !== value.id
    || product.symbol !== value.symbol || product.quoteCurrency !== value.quoteCurrency) return null;
  if (value.venueUnavailable) {
    if (value.bitgetSymbol !== null) return null;
    product.venueUnavailable = true;
  } else {
    if (value.bitgetSymbol !== product.symbol.replace("/", "")) return null;
    product.bitgetSymbol = value.bitgetSymbol;
  }
  return product;
}

export function getBitgetSymbol(product: Readonly<Product>): string | null {
  return normalizeBitgetForexProduct(product)?.bitgetSymbol ?? null;
}

export function normalizeEastmoneyProduct(value: unknown): Product | null {
  if (!isRecord(value) || value.venue !== "eastmoney" || value.fixed !== false
    || typeof value.name !== "string" || (value.venueUnavailable !== undefined && value.venueUnavailable !== false)
    || value.krakenSymbol !== null || value.bitstampSymbol !== null || value.bitfinexSymbol !== null
    || value.bybitSymbol != null || value.gateSymbol != null || value.okxSymbol != null || value.bitgetSymbol != null) return null;
  const listing = EASTMONEY_PRODUCTS.find(product => product.id === value.id);
  if (!listing || listing.symbol !== value.symbol || listing.eastmoneySymbol !== value.eastmoneySymbol
    || listing.assetClass !== value.assetClass || listing.marketType !== value.marketType
    || listing.quoteCurrency !== value.quoteCurrency) return null;
  return cloneProduct(listing);
}

export function getEastmoneySymbol(product: Readonly<Product>): string | null {
  return normalizeEastmoneyProduct(product)?.eastmoneySymbol ?? null;
}

export function isMarketVenue(value: unknown): value is MarketVenue {
  return MARKET_VENUES.some((venue) => venue === value);
}

export function productKey(product: Pick<Product, "id" | "venue">): string {
  return product.venue ? `${product.venue}:${product.id}` : product.id;
}

export function venueSupportsProduct(product: Product, venue: MarketVenue): boolean {
  if (venue === "eastmoney") return !!getEastmoneySymbol(product);
  if (product.marketType === "index" || product.marketType === "etf" || product.eastmoneySymbol != null) return false;
  if (venue === "bitget") return product.marketType === "cfd" && product.assetClass === "forex";
  if (product.marketType === "cfd") return false;
  if (venue === "okx") return product.quoteCurrency === "USDT";
  if (venue === "bybit" || venue === "gate") return product.marketType === "perpetual" && product.assetClass === "equity";
  return PRODUCT_ID_PATTERN.test(product.id);
}

export function venueInstrument(product: Product, venue: MarketVenue): string | null {
  if (product.venueUnavailable || (product.venue && product.venue !== venue) || !venueSupportsProduct(product, venue)) return null;
  switch (venue) {
    case "coinbase": return product.id;
    case "kraken": return product.krakenSymbol;
    case "bitstamp": return storedBitstampSymbol(product.bitstampSymbol, product.symbol);
    case "bitfinex": return storedBitfinexSymbol(product.bitfinexSymbol, product.symbol);
    case "bybit": return storedBybitSymbol(product.bybitSymbol);
    case "gate": return storedGateSymbol(product.gateSymbol, product.symbol.replace(/\.P$/, ""));
    case "okx": return getOkxSymbol(product);
    case "bitget": return getBitgetSymbol(product);
    case "eastmoney": return product.eastmoneySymbol ?? null;
  }
}

export function compareProducts(left: SearchableProduct, right: SearchableProduct): number {
  if (left.symbol < right.symbol) return -1;
  if (left.symbol > right.symbol) return 1;
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}
