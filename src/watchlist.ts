import { productDisplaySymbol } from "./product-labels.js";
import { MARKET_NAMES } from "./market-names.js";

const STORAGE_KEY = "crypto-top.watchlist.v1";
const STORAGE_VERSION = 1;
const PRODUCT_ID_PATTERN = /^([A-Z0-9][A-Z0-9._-]{0,63})-USD$/;
const PERPETUAL_PRODUCT_ID_PATTERN = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-PERP$/;
const USDT_SPOT_PRODUCT_ID_PATTERN = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT$/;
const CLASS_PERPETUAL_PRODUCT_ID_PATTERN = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-(CRYPTO|COMMODITY|FOREX|BOND)-PERP$/;
const SYMBOL_PATTERN = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;
const PRODUCTS_ENDPOINT = "https://api.exchange.coinbase.com/products";
const CURRENCIES_ENDPOINT = "https://api.exchange.coinbase.com/currencies";
const BITSTAMP_MARKETS_ENDPOINT = "https://www.bitstamp.net/api/v2/markets/";
const BYBIT_STOCKS_ENDPOINT = "https://api.bybit.com/v5/market/instruments-info"
  + "?category=linear&symbolType=stock&status=Trading&limit=1000";
const GATE_CONTRACTS_ENDPOINT = "https://api.gateio.ws/api/v4/futures/usdt/contracts";
const OKX_INSTRUMENTS_ENDPOINT = "https://www.okx.com/api/v5/public/instruments";
export const BITGET_TICKERS_ENDPOINT = "https://api.bitget.com/api/v3/cfd/market/tickers";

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
export type ProductQuoteCurrency = ForexCurrency | "USDT";

export type ProductAssetClass = "crypto" | "equity" | "commodity" | "forex" | "bond";
export const MARKET_VENUES = ["coinbase", "kraken", "bitstamp", "bitfinex", "bybit", "gate", "okx", "bitget"] as const;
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
  quoteCurrency?: ProductQuoteCurrency;
  marketType?: "spot" | "perpetual" | "cfd";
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

export type FetchImplementation = (url: string, options: RequestInit) => Promise<unknown>;

type UnknownRecord = Record<string, unknown>;

interface BitfinexPairParts {
  base: string;
  quote: string;
  pair: string;
}

interface ResponseLike {
  ok: unknown;
  status?: unknown;
  json(): unknown;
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

function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === "object";
}

function cloneProduct(product: Readonly<Product>): Product {
  // Older v1 watchlists marked the two automatic USD rows as fixed.
  return { ...product, fixed: false };
}

function defaultProducts(): Product[] {
  return DEFAULT_PRODUCTS.map(cloneProduct);
}

function cleanText(value: unknown, fallback: string): string {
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

function forexProduct(base: string, quote: string, bitgetSymbol: string | null): Product | null {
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

function storedBitstampSymbol(value: unknown, productSymbol: unknown): string | null {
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

function bitfinexPairParts(value: unknown): BitfinexPairParts | null {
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

function storedBitfinexSymbol(value: unknown, productSymbol: unknown): string | null {
  const parts = bitfinexPairParts(value);
  if (!parts || parts.quote !== "USD") return null;
  return typeof productSymbol === "string" && parts.base === productSymbol.toUpperCase()
    ? `t${parts.pair}`
    : null;
}

function storedBybitSymbol(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const symbol = value.trim().toUpperCase();
  return /^[A-Z0-9]{2,80}USDT$/.test(symbol) ? symbol : null;
}

function storedGateSymbol(value: unknown, productTicker?: unknown): string | null {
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
function storedOkxSymbol(value: unknown, product: Product): string | null {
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
    || value.bybitSymbol != null || value.gateSymbol != null || value.okxSymbol != null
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

export function isMarketVenue(value: unknown): value is MarketVenue {
  return MARKET_VENUES.some((venue) => venue === value);
}

export function productKey(product: Pick<Product, "id" | "venue">): string {
  return product.venue ? `${product.venue}:${product.id}` : product.id;
}

export function venueSupportsProduct(product: Product, venue: MarketVenue): boolean {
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
  }
}

function venueListing(product: Product, venue: MarketVenue, available: boolean): Product {
  const listing = { ...product, venue, fixed: false };
  // A merged Bybit name can refer to a different issuer on another venue.
  const directoryName = listing.assetClass === "equity" && venue !== "bybit"
    ? listing.symbol.replace(/\.P$/, "") : listing.name.split(" · ")[0];
  listing.name = MARKET_NAMES[productKey(listing)] ?? directoryName;
  delete listing.venueUnavailable;
  if (!available) listing.venueUnavailable = true;
  if (!available || venue !== "kraken") listing.krakenSymbol = null;
  if (!available || venue !== "bitstamp") listing.bitstampSymbol = null;
  if (!available || venue !== "bitfinex") listing.bitfinexSymbol = null;
  if ("bybitSymbol" in listing && (!available || venue !== "bybit")) listing.bybitSymbol = null;
  if ("gateSymbol" in listing && (!available || venue !== "gate")) listing.gateSymbol = null;
  if ("okxSymbol" in listing && (!available || venue !== "okx")) listing.okxSymbol = null;
  if ("bitgetSymbol" in listing && (!available || venue !== "bitget")) listing.bitgetSymbol = null;
  return listing;
}

export function marketListings(products: readonly Product[]): Product[] {
  const listings: Product[] = [];
  for (const product of products) {
    for (const venue of MARKET_VENUES) {
      if (venueInstrument(product, venue)) listings.push(venueListing(product, venue, true));
    }
  }
  return listings;
}

/** Extend the already-mapped online catalog with independently verified BTC/USD and ETH/USD backups. */
export function searchableMarketListings(mappedCatalog: readonly Product[], backups: BackupSourceMappings): Product[] {
  const missingDefaults = DEFAULT_PRODUCTS.filter((base) => !mappedCatalog.some((product) => product.id === base.id));
  const independent = marketListings(applyBackupSourceMappings(missingDefaults, backups))
    .filter((listing) => listing.venue !== "coinbase");
  return marketListings(mappedCatalog).concat(independent);
}

function normalizeInstrument(value: unknown): Product | null {
  if (!isRecord(value)) return null;
  const inferred = inferProduct(value.id);
  if (!inferred) return null;
  if (inferred.marketType === "cfd" || value.venue === "bitget" || value.bitgetSymbol != null
    || value.marketType === "cfd") return normalizeBitgetForexProduct(value);
  if (DEFAULT_PRODUCTS.some((product) => product.id === inferred.id)) return inferred;
  if (inferred.quoteCurrency === "USDT" && (
    (value.quoteCurrency !== undefined && value.quoteCurrency !== inferred.quoteCurrency)
    || (value.marketType !== undefined && value.marketType !== inferred.marketType)
    || (value.assetClass !== undefined && value.assetClass !== inferred.assetClass)
  )) return null;
  const hasOkxField = Object.prototype.hasOwnProperty.call(value, "okxSymbol");
  const okxSymbol = storedOkxSymbol(value.okxSymbol, inferred);
  if (hasOkxField) inferred.okxSymbol = okxSymbol;
  const inactiveOkxProduct = value.okxSymbol === null
    && value.quoteCurrency === inferred.quoteCurrency
    && value.marketType === inferred.marketType
    && value.assetClass === inferred.assetClass;
  if (inferred.marketType === "perpetual") {
    inferred.name = cleanText(value.name, inferred.name);
    if (inferred.assetClass === "equity") {
      inferred.bybitSymbol = storedBybitSymbol(value.bybitSymbol);
      inferred.gateSymbol = storedGateSymbol(value.gateSymbol, inferred.id.slice(0, -"-USDT-PERP".length));
    }
    return inferred.bybitSymbol || inferred.gateSymbol || okxSymbol || inactiveOkxProduct
      || (isMarketVenue(value.venue) && value.venueUnavailable === true) ? inferred : null;
  }
  if (inferred.quoteCurrency === "USDT") {
    inferred.name = cleanText(value.name, inferred.name);
    return okxSymbol || inactiveOkxProduct ? inferred : null;
  }
  inferred.name = cleanText(value.name, inferred.symbol);
  inferred.bitstampSymbol = storedBitstampSymbol(value.bitstampSymbol, inferred.symbol);
  inferred.bitfinexSymbol = storedBitfinexSymbol(value.bitfinexSymbol, inferred.symbol);
  return inferred;
}

function normalizeProduct(value: unknown): Product | null {
  const product = normalizeInstrument(value);
  if (!product || !isRecord(value) || value.venue === undefined) return product;
  if (!isMarketVenue(value.venue) || !venueSupportsProduct(product, value.venue)) return null;
  const unavailable = value.venueUnavailable === true;
  if (!unavailable && !venueInstrument(product, value.venue)) return null;
  return venueListing(product, value.venue, !unavailable);
}

function normalizeWatchlist(products: unknown): Product[] {
  if (!Array.isArray(products)) return defaultProducts();

  const normalized: Product[] = [];
  const seen = new Set<string>();

  for (const value of products) {
    let product = normalizeProduct(value);
    if (!product) continue;
    if (!product.venue && product.id === "ANTA-USDT-PERP") {
      if (product.bybitSymbol) product = venueListing(product, "bybit", true);
      else if (product.gateSymbol) product = venueListing(product, "gate", true);
    }
    const key = productKey(product);
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(product);
  }

  // An explicit empty array is a saved choice. Recover only a wholly invalid list.
  return products.length > 0 && normalized.length === 0 ? defaultProducts() : normalized;
}

function resolveStorage(storage?: unknown): unknown {
  if (storage) return storage;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export function loadWatchlist(storage?: unknown): Product[] {
  const target = resolveStorage(storage);
  const candidate = target as { getItem?: unknown } | null | undefined;
  if (!candidate || typeof candidate.getItem !== "function") return defaultProducts();

  try {
    const raw = candidate.getItem(STORAGE_KEY);
    if (typeof raw !== "string") return defaultProducts();
    const payload: unknown = JSON.parse(raw);
    if (
      !isRecord(payload)
      || payload.version !== STORAGE_VERSION
      || !Array.isArray(payload.products)
    ) return defaultProducts();
    return normalizeWatchlist(payload.products);
  } catch {
    return defaultProducts();
  }
}

export function saveWatchlist(products: unknown, storage?: unknown): Product[] {
  const normalized = normalizeWatchlist(products);
  const target = resolveStorage(storage);
  const candidate = target as { setItem?: unknown } | null | undefined;
  if (!candidate || typeof candidate.setItem !== "function") return normalized;

  try {
    candidate.setItem(STORAGE_KEY, JSON.stringify({
      version: STORAGE_VERSION,
      products: normalized,
    }));
  } catch {
    // Persistence can be unavailable in private or restricted WebViews.
  }
  return normalized;
}

export function reorderWatchlist(
  products: readonly Product[],
  movingProductId: string,
  targetProductId: string,
  placeAfter: boolean,
): Product[] {
  const normalized = normalizeWatchlist(products);
  const movingIndex = normalized.findIndex((product) => productKey(product) === movingProductId);
  const targetIndex = normalized.findIndex((product) => productKey(product) === targetProductId);
  if (movingIndex < 0 || targetIndex < 0 || movingIndex === targetIndex) return normalized;

  const reordered = normalized.slice();
  const [movingProduct] = reordered.splice(movingIndex, 1);
  const remainingTargetIndex = reordered.findIndex((product) => productKey(product) === targetProductId);
  const insertionIndex = remainingTargetIndex + (placeAfter ? 1 : 0);
  reordered.splice(insertionIndex, 0, movingProduct);
  return reordered;
}

function currencyNames(currenciesPayload: unknown): Map<string, string> {
  const names = new Map<string, string>();
  if (!Array.isArray(currenciesPayload)) return names;

  for (const currency of currenciesPayload) {
    if (!isRecord(currency)) continue;
    if (typeof currency.id !== "string" || !SYMBOL_PATTERN.test(currency.id)) continue;
    names.set(currency.id, cleanText(currency.name, currency.id));
  }
  return names;
}

function compareProducts(left: SearchableProduct, right: SearchableProduct): number {
  if (left.symbol < right.symbol) return -1;
  if (left.symbol > right.symbol) return 1;
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

export function parseProductCatalog(productsPayload: unknown, currenciesPayload: unknown): Product[] {
  if (!Array.isArray(productsPayload)) return [];
  const names = currencyNames(currenciesPayload);
  const seen = new Set<string>();
  const catalog: Product[] = [];

  for (const product of productsPayload) {
    if (!isRecord(product)) continue;
    if (
      product.status !== "online"
      || product.quote_currency !== "USD"
      || product.trading_disabled
      || product.cancel_only
      || product.post_only
    ) continue;

    const inferred = inferProduct(product.id);
    if (!inferred || inferred.quoteCurrency === "USDT" || product.id !== inferred.id) continue;
    if (product.base_currency !== inferred.symbol || seen.has(inferred.id)) continue;

    inferred.name = names.get(inferred.symbol) || inferred.symbol;
    seen.add(inferred.id);
    catalog.push(inferred);
  }

  return catalog.sort(compareProducts);
}

export function parseBybitStockCatalog(payload: unknown): Product[] {
  if (!isRecord(payload) || payload.retCode !== 0 || !isRecord(payload.result)) return [];
  const entries = payload.result.list;
  if (!Array.isArray(entries)) return [];
  const seen = new Set<string>();
  const catalog: Product[] = [];

  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const ticker = typeof entry.underlyingTicker === "string"
      ? entry.underlyingTicker.trim().toUpperCase()
      : "";
    const bybitSymbol = storedBybitSymbol(entry.symbol);
    if (
      !PERPETUAL_PRODUCT_ID_PATTERN.test(`${ticker}-USDT-PERP`)
      || !bybitSymbol
      || entry.symbolType !== "stock"
      || entry.marketRegion !== "US"
      || entry.contractType !== "LinearPerpetual"
      || entry.status !== "Trading"
      || entry.quoteCoin !== "USDT"
      || entry.settleCoin !== "USDT"
      || seen.has(ticker)
    ) continue;

    seen.add(ticker);
    catalog.push({
      id: `${ticker}-USDT-PERP`,
      symbol: `${ticker}.P`,
      name: `${cleanText(entry.fullName, ticker)} · USDT永续`,
      krakenSymbol: null,
      bitstampSymbol: null,
      bitfinexSymbol: null,
      bybitSymbol,
      gateSymbol: null,
      quoteCurrency: "USDT",
      marketType: "perpetual",
      assetClass: "equity",
      fixed: false,
    });
  }
  return catalog.sort(compareProducts);
}

export function parseGateStockMappings(payload: unknown): Map<string, string> | null {
  if (!Array.isArray(payload)) return null;
  const mappings = new Map(
    parseGateStockCatalog(payload).map((product) => [
      product.id.slice(0, -"-USDT-PERP".length),
      product.gateSymbol as string,
    ]),
  );
  return mappings.size > 0 ? mappings : null;
}

export function parseGateStockCatalog(payload: unknown): Product[] {
  if (!Array.isArray(payload)) return [];
  const seen = new Set<string>();
  const catalog: Product[] = [];
  for (const entry of payload) {
    if (
      !isRecord(entry)
      || entry.contract_type !== "stocks"
      || entry.status !== "trading"
      || entry.in_delisting === true
    ) continue;
    const gateSymbol = storedGateSymbol(entry.name);
    if (!gateSymbol) continue;
    const ticker = gateSymbol.slice(0, -"_USDT".length);
    if (
      !PERPETUAL_PRODUCT_ID_PATTERN.test(`${ticker}-USDT-PERP`)
      || seen.has(ticker)
    ) continue;

    seen.add(ticker);
    catalog.push({
      id: `${ticker}-USDT-PERP`,
      symbol: `${ticker}.P`,
      name: `${ticker} · Gate USDT永续`,
      krakenSymbol: null,
      bitstampSymbol: null,
      bitfinexSymbol: null,
      bybitSymbol: null,
      gateSymbol,
      quoteCurrency: "USDT",
      marketType: "perpetual",
      assetClass: "equity",
      fixed: false,
    });
  }
  return catalog.sort(compareProducts);
}

export function mergeStockCatalogs(
  bybitProducts: readonly Product[],
  gateProducts: readonly Product[],
): Product[] {
  const merged = new Map<string, Product>();
  for (const product of gateProducts) merged.set(product.id, cloneProduct(product));
  for (const product of bybitProducts) {
    const gateProduct = merged.get(product.id);
    merged.set(product.id, {
      ...product,
      gateSymbol: gateProduct?.gateSymbol || null,
    });
  }
  return [...merged.values()].sort(compareProducts);
}

const OKX_ASSET_CLASSES: Readonly<Record<string, ProductAssetClass>> = Object.freeze({
  "1": "crypto", "3": "equity", "4": "commodity", "5": "forex", "6": "bond",
});
const ASSET_CLASS_NAMES: Readonly<Record<ProductAssetClass, string>> = Object.freeze({
  crypto: "加密货币", equity: "股票/ETF/指数", commodity: "商品", forex: "外汇", bond: "债券",
});

function isOkxCatalogPayload(payload: unknown): payload is UnknownRecord & { data: unknown[] } {
  return isRecord(payload) && payload.code === "0" && Array.isArray(payload.data);
}

function parseOkxCatalog(payload: unknown, type: "SPOT" | "SWAP"): Product[] {
  if (!isOkxCatalogPayload(payload)) return [];
  const products = new Map<string, Product>();
  for (const entry of payload.data) {
    if (!isRecord(entry) || entry.instType !== type || entry.state !== "live"
      || entry.ruleType !== "normal" || typeof entry.instId !== "string"
      || typeof entry.instCategory !== "string") continue;
    const assetClass = OKX_ASSET_CLASSES[entry.instCategory];
    if (!assetClass) continue;
    const match = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT(-SWAP)?$/.exec(entry.instId);
    if (!match || Boolean(match[2]) !== (type === "SWAP")) continue;
    const ticker = match[1];
    if (type === "SPOT") {
      // Stock/commodity tokens and consolidated USD/USDC books are separate
      // products, not the approved standalone USDT crypto spot category.
      if (assetClass !== "crypto" || entry.baseCcy !== ticker || entry.quoteCcy !== "USDT") continue;
    } else if (entry.ctType !== "linear" || entry.settleCcy !== "USDT"
      || entry.instFamily !== `${ticker}-USDT` || entry.uly !== entry.instFamily) continue;
    const suffix = assetClass === "equity" ? "" : `-${assetClass.toUpperCase()}`;
    const id = type === "SPOT" ? `${ticker}-USDT` : `${ticker}-USDT${suffix}-PERP`;
    if (products.has(id)) continue;
    products.set(id, {
      id,
      symbol: type === "SPOT" ? `${ticker}/USDT` : `${ticker}.P`,
      name: `${ticker} · OKX ${ASSET_CLASS_NAMES[assetClass]} USDT${type === "SPOT" ? "现货" : "永续"}`,
      krakenSymbol: null,
      bitstampSymbol: null,
      bitfinexSymbol: null,
      ...(assetClass === "equity" ? { bybitSymbol: null, gateSymbol: null } : {}),
      okxSymbol: entry.instId,
      quoteCurrency: "USDT",
      marketType: type === "SPOT" ? "spot" : "perpetual",
      assetClass,
      fixed: false,
    });
  }
  return [...products.values()].sort(compareProducts);
}

export function parseOkxSpotCatalog(payload: unknown): Product[] {
  return parseOkxCatalog(payload, "SPOT");
}

export function parseOkxSwapCatalog(payload: unknown): Product[] {
  return parseOkxCatalog(payload, "SWAP");
}

function bitgetForexDirectory(payload: unknown): { products: Product[]; available: boolean } {
  if (!isRecord(payload) || payload.code !== "00000" || !Array.isArray(payload.data)) {
    return { products: [], available: false };
  }
  const products = new Map<string, Product>();
  let complete = true;
  for (const row of payload.data) {
    if (!isRecord(row) || typeof row.symbol !== "string") {
      complete = false;
      continue;
    }
    // Only the exact, unsuffixed CFD pair reported by this endpoint is eligible.
    if (!/^[A-Z]{6}$/.test(row.symbol)) continue;
    const product = forexProduct(row.symbol.slice(0, 3), row.symbol.slice(3), row.symbol);
    if (!product) continue;
    if (typeof row.bid1 !== "string" || !/^\d+(?:\.\d+)?$/.test(row.bid1)
      || !Number.isFinite(Number(row.bid1)) || Number(row.bid1) <= 0
      || typeof row.quoteTime !== "string" || !/^\d{13}$/.test(row.quoteTime) || Number(row.quoteTime) <= 0) {
      complete = false;
      continue;
    }
    products.set(product.id, product);
  }
  // A well-formed response can still omit a pair that has no current quote.
  return { products: [...products.values()].sort(compareProducts), available: complete && products.size > 0 };
}

export function parseBitgetForexCatalog(payload: unknown): Product[] {
  return bitgetForexDirectory(payload).products;
}

export function mergeOkxCatalog(
  products: readonly Product[],
  okxProducts: readonly Product[],
): Product[] {
  const merged = new Map(products.map((product) => [product.id, cloneProduct(product)]));
  for (const product of okxProducts) {
    const current = merged.get(product.id);
    // IDs also encode the class, but keep the class guard explicit so a future
    // category cannot accidentally become an existing product's backup feed.
    if (current && (current.assetClass !== product.assetClass
      || current.marketType !== product.marketType || current.quoteCurrency !== product.quoteCurrency)) continue;
    merged.set(product.id, current ? { ...current, okxSymbol: product.okxSymbol } : cloneProduct(product));
  }
  return [...merged.values()].sort(compareProducts);
}

export function applyGateStockMappings(
  products: readonly Product[],
  mappings: ReadonlyMap<string, string> | null,
): Product[] {
  return products.map((product) => {
    if (product.marketType !== "perpetual" || product.assetClass !== "equity" || !mappings) return cloneProduct(product);
    const ticker = product.id.slice(0, -"-USDT-PERP".length);
    return { ...product, gateSymbol: mappings.get(ticker) || null };
  });
}

async function responseJson(response: unknown, label: string): Promise<unknown> {
  const candidate = response as ResponseLike | null | undefined;
  if (!candidate || candidate.ok !== true) {
    const status = candidate && Number.isFinite(candidate.status as number)
      ? ` ${candidate.status}`
      : "";
    throw new Error(`${label} request failed${status}`);
  }
  return candidate.json();
}

async function optionalResponseJson(response: unknown, label: string): Promise<unknown> {
  try {
    return await responseJson(response, label);
  } catch {
    return null;
  }
}

async function fetchOptionalCatalogPayload(
  fetchImpl: FetchImplementation,
  url: string,
  label: string,
  options: RequestInit,
  timeoutMs = 5_000,
): Promise<unknown> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      Promise.resolve()
        .then(() => fetchImpl(url, options))
        .then((response) => optionalResponseJson(response, label))
        .catch(() => null),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timeout!);
  }
}

function isBybitCatalogPayload(payload: unknown): boolean {
  return isRecord(payload)
    && payload.retCode === 0
    && isRecord(payload.result)
    && Array.isArray(payload.result.list);
}

export async function fetchProductCatalogSnapshot(
  fetchImpl?: FetchImplementation | null,
): Promise<ProductCatalogSnapshot> {
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  const options: RequestInit = {
    cache: "no-store",
    headers: { Accept: "application/json" },
  };
  const [productsPayload, currenciesPayload, bybitPayload, gatePayload, okxSpotPayload, okxSwapPayload, bitgetPayload] = await Promise.all([
    fetchOptionalCatalogPayload(fetchImpl, PRODUCTS_ENDPOINT, "Coinbase products", options),
    fetchOptionalCatalogPayload(fetchImpl, CURRENCIES_ENDPOINT, "Coinbase currencies", options),
    fetchOptionalCatalogPayload(fetchImpl, BYBIT_STOCKS_ENDPOINT, "Bybit stock instruments", options),
    fetchOptionalCatalogPayload(fetchImpl, GATE_CONTRACTS_ENDPOINT, "Gate stock contracts", options),
    fetchOptionalCatalogPayload(fetchImpl, `${OKX_INSTRUMENTS_ENDPOINT}?instType=SPOT`, "OKX spot instruments", options),
    fetchOptionalCatalogPayload(fetchImpl, `${OKX_INSTRUMENTS_ENDPOINT}?instType=SWAP`, "OKX perpetual instruments", options),
    fetchOptionalCatalogPayload(fetchImpl, BITGET_TICKERS_ENDPOINT, "Bitget forex CFDs", options),
  ]);

  const catalog = parseProductCatalog(productsPayload, currenciesPayload);
  const bitget = bitgetForexDirectory(bitgetPayload);
  catalog.push(...bitget.products);
  const seen = new Set(catalog.map((product) => product.id));
  const stockCatalog = mergeStockCatalogs(
    parseBybitStockCatalog(bybitPayload),
    parseGateStockCatalog(gatePayload),
  );
  for (const product of stockCatalog) {
    if (!seen.has(product.id)) catalog.push(cloneProduct(product));
  }
  const completeCatalog = mergeOkxCatalog(catalog, [
    ...parseOkxSpotCatalog(okxSpotPayload), ...parseOkxSwapCatalog(okxSwapPayload),
  ]);
  if (completeCatalog.length === 0) throw new Error("product catalogs are unavailable or empty");
  return {
    products: completeCatalog,
    availability: {
      coinbase: Array.isArray(productsPayload),
      bybit: isBybitCatalogPayload(bybitPayload),
      gate: Array.isArray(gatePayload),
      okxSpot: isOkxCatalogPayload(okxSpotPayload),
      okxSwap: isOkxCatalogPayload(okxSwapPayload),
      bitget: bitget.available,
    },
  };
}

export async function fetchProductCatalog(
  fetchImpl?: FetchImplementation | null,
): Promise<Product[]> {
  return (await fetchProductCatalogSnapshot(fetchImpl)).products;
}

export function refreshProductsFromCatalog(
  selectedProducts: readonly Product[],
  snapshot: ProductCatalogSnapshot,
): Product[] {
  const catalogById = new Map(snapshot.products.map((product) => [product.id, product]));
  return selectedProducts.map((product) => {
    const current = catalogById.get(product.id);
    const okxAvailable = product.marketType === "perpetual"
      ? snapshot.availability.okxSwap : snapshot.availability.okxSpot;
    if (product.venue) {
      const venue = product.venue;
      // USD backup directories refresh independently of the Coinbase snapshot.
      if (venue === "bitstamp" || venue === "bitfinex" || venue === "kraken") return cloneProduct(product);
      if (current && venueInstrument(current, venue)) return venueListing(current, venue, true);
      // Bitget's ticker snapshot can omit a listed pair. Keep its last verified
      // mapping, or leave a legacy inactive row untouched until an exact match.
      if (venue === "bitget") return cloneProduct(product);
      const available = venue === "okx" ? okxAvailable : snapshot.availability[venue];
      return available ? venueListing(product, venue, false) : cloneProduct(product);
    }
    if (!current) {
      // Keep the user's row/order while removing a mapping authoritatively
      // delisted by its own successful directory response.
      return product.okxSymbol && okxAvailable === true
        ? { ...product, okxSymbol: null } : cloneProduct(product);
    }
    const next = cloneProduct(current);
    if (product.marketType === "perpetual") {
      if (!snapshot.availability.bybit && !next.bybitSymbol) {
        next.bybitSymbol = product.bybitSymbol || null;
      }
      if (!snapshot.availability.gate && !next.gateSymbol) {
        next.gateSymbol = product.gateSymbol || null;
      }
    }
    if (!okxAvailable && !next.okxSymbol && product.okxSymbol) next.okxSymbol = product.okxSymbol;
    if (okxAvailable === true && product.okxSymbol && !next.okxSymbol) next.okxSymbol = null;
    return next;
  });
}

export function parseBitstampMarkets(payload: unknown): Map<string, string> | null {
  if (!Array.isArray(payload)) return null;
  const mappings = new Map<string, string>();
  for (const market of payload) {
    if (!isRecord(market)) continue;
    if (
      market.counter_currency !== "USD"
      || market.market_type !== "SPOT"
      || market.trading !== "Enabled"
      || typeof market.base_currency !== "string"
      || !SYMBOL_PATTERN.test(market.base_currency)
    ) continue;
    const symbol = storedBitstampSymbol(market.market_symbol, market.base_currency);
    if (!symbol || mappings.has(market.base_currency)) continue;
    mappings.set(market.base_currency, symbol);
  }
  return mappings;
}

export function parseBitfinexPairs(payload: unknown): Map<string, string> | null {
  if (!Array.isArray(payload) || !Array.isArray(payload[0])) return null;
  const mappings = new Map<string, string>();
  for (const value of payload[0]) {
    const parts = bitfinexPairParts(value);
    if (
      !parts
      || parts.quote !== "USD"
      || !SYMBOL_PATTERN.test(parts.base)
      || parts.base.startsWith("TEST")
      || mappings.has(parts.base)
    ) continue;
    mappings.set(parts.base, `t${parts.pair}`);
  }
  return mappings;
}

export function applyBackupSourceMappings(
  products: readonly Product[],
  sourceMappings: Partial<BackupSourceMappings> | null | undefined,
): Product[];
export function applyBackupSourceMappings<T>(
  products: readonly T[],
  sourceMappings: unknown,
): Array<T | Product>;
export function applyBackupSourceMappings(products: unknown, sourceMappings: unknown): unknown[];
export function applyBackupSourceMappings(products: unknown, sourceMappings: unknown): unknown[] {
  const mappingContainer = sourceMappings as {
    bitstamp?: unknown;
    bitfinex?: unknown;
  } | null | undefined;
  const bitstamp = mappingContainer && mappingContainer.bitstamp;
  const bitfinex = mappingContainer && mappingContainer.bitfinex;
  return (Array.isArray(products) ? products : []).map((raw) => {
    const product = normalizeProduct(raw);
    if (!product) return raw;
    if (product.quoteCurrency === "USDT" || product.marketType === "perpetual" || product.marketType === "cfd") return product;
    if (product.venue) {
      if (product.venue === "bitstamp" && bitstamp instanceof Map) {
        product.bitstampSymbol = storedBitstampSymbol(bitstamp.get(product.symbol), product.symbol);
        return venueListing(product, product.venue, !!product.bitstampSymbol);
      }
      if (product.venue === "bitfinex" && bitfinex instanceof Map) {
        product.bitfinexSymbol = storedBitfinexSymbol(bitfinex.get(product.symbol), product.symbol);
        return venueListing(product, product.venue, !!product.bitfinexSymbol);
      }
      return product;
    }
    if (bitstamp instanceof Map) {
      product.bitstampSymbol = bitstamp.get(product.symbol) || null;
    }
    if (bitfinex instanceof Map) {
      product.bitfinexSymbol = bitfinex.get(product.symbol) || null;
    }
    return product;
  });
}

async function fetchOptionalDirectory(
  fetchImpl: FetchImplementation,
  url: string,
  label: string,
  parser: (payload: unknown) => Map<string, string> | null,
  options: RequestInit,
): Promise<Map<string, string> | null> {
  try {
    const payload = await responseJson(await fetchImpl(url, options), label);
    const parsed = parser(payload);
    return parsed instanceof Map && parsed.size > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export async function fetchBackupSourceMappings(
  fetchImpl?: FetchImplementation | null,
): Promise<BackupSourceMappings> {
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  const options: RequestInit = {
    cache: "no-store",
    headers: { Accept: "application/json" },
  };
  const bitstamp = await fetchOptionalDirectory(
    fetchImpl,
    BITSTAMP_MARKETS_ENDPOINT,
    "Bitstamp markets",
    parseBitstampMarkets,
    options,
  );
  // Bitfinex's public REST configuration endpoint does not allow browser CORS.
  // BTC/ETH therefore use verified built-in symbols, while custom-product
  // mappings remain disabled unless a future browser-safe official directory
  // becomes available.
  return { bitstamp, bitfinex: null };
}

export function isForexSearch(query: string): boolean {
  return /^(?:外汇|fx|forex|cfd|bitget(?:[:\s].*)?)$/i.test(query.trim());
}

function searchRank(product: SearchableProduct, query: string): number | null {
  if (!query) return 0;
  const symbol = product.symbol.toLowerCase();
  if (product.venue === "bitget") {
    const compact = symbol.replace("/", "");
    if (isForexSearch(query) || compact === query) return 0;
    if (compact.startsWith(query)) return 1;
  }
  const underlying = symbol.endsWith(".p") ? symbol.slice(0, -2) : symbol;
  const id = product.id.toLowerCase();
  const name = product.name.toLowerCase();
  const pair = productDisplaySymbol(product).toLowerCase();
  if (symbol === query || underlying === query || id === query || pair === query) return 0;
  if (symbol.startsWith(query) || underlying.startsWith(query) || pair.startsWith(query)) return 1;
  if (id.startsWith(query)) return 2;
  if (name.startsWith(query)) return 3;
  if (symbol.includes(query)) return 4;
  if (id.includes(query)) return 5;
  if (name.includes(query)) return 6;
  return null;
}

function isSearchableProduct(value: unknown): value is SearchableProduct {
  const candidate = value as Partial<SearchableProduct> | null | undefined;
  return !!candidate
    && typeof candidate.id === "string"
    && typeof candidate.symbol === "string"
    && typeof candidate.name === "string";
}

export function searchProducts<T extends SearchableProduct>(
  catalog: readonly T[],
  query: unknown,
  limit?: unknown,
): T[];
export function searchProducts(
  catalog: unknown,
  query: unknown,
  limit?: unknown,
): SearchableProduct[];
export function searchProducts(
  catalog: unknown,
  query: unknown,
  limit?: unknown,
): SearchableProduct[] {
  if (!Array.isArray(catalog)) return [];
  let normalizedQuery = query == null ? "" : String(query).trim().toLowerCase();
  const venuePrefix = /^([a-z]+)(?::\s*|\s+|$)(.*)$/.exec(normalizedQuery);
  const venue = venuePrefix && isMarketVenue(venuePrefix[1]) ? venuePrefix[1] : null;
  if (venue && venuePrefix) normalizedQuery = venuePrefix[2].trim();
  const requestedLimit = limit == null ? catalog.length : Number(limit);
  if (!Number.isFinite(requestedLimit) || requestedLimit <= 0) return [];
  const resultLimit = Math.floor(requestedLimit);

  return catalog
    .filter(isSearchableProduct)
    .filter((product) => !venue || product.venue === venue)
    .map((product) => ({ product, rank: searchRank(product, normalizedQuery) }))
    .filter((entry): entry is { product: SearchableProduct; rank: number } => entry.rank !== null)
    .sort((left, right) => left.rank - right.rank || compareProducts(left.product, right.product))
    .slice(0, resultLimit)
    .map((entry) => entry.product);
}
