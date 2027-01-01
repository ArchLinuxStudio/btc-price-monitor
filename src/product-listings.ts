import { MARKET_NAMES } from "./market-names.js";
import {
  cleanText, cloneProduct, DEFAULT_PRODUCTS, EASTMONEY_PRODUCTS, inferProduct, isMarketVenue, isRecord, MARKET_VENUES,
  normalizeBitgetForexProduct, normalizeEastmoneyProduct, productKey, storedBitfinexSymbol, storedBitstampSymbol, storedBybitSymbol,
  storedGateSymbol, storedOkxSymbol, venueInstrument, venueSupportsProduct,
  type BackupSourceMappings, type MarketVenue, type Product, type ProductCatalogSnapshot,
} from "./product-model.js";

export function venueListing(product: Product, venue: MarketVenue, available: boolean): Product {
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
  if ("eastmoneySymbol" in listing && (!available || venue !== "eastmoney")) listing.eastmoneySymbol = null;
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

/** Keep local listings and verified BTC/USD and ETH/USD backups searchable while catalogs load. */
export function searchableMarketListings(mappedCatalog: readonly Product[], backups: BackupSourceMappings): Product[] {
  const missingDefaults = DEFAULT_PRODUCTS.filter((base) => !mappedCatalog.some((product) => product.id === base.id));
  const independent = marketListings(applyBackupSourceMappings(missingDefaults, backups))
    .filter((listing) => listing.venue !== "coinbase");
  const exchangeProducts = mappedCatalog.filter(product => product.venue !== "eastmoney");
  return marketListings(exchangeProducts).concat(independent, EASTMONEY_PRODUCTS.map(cloneProduct));
}

function normalizeInstrument(value: unknown): Product | null {
  if (!isRecord(value)) return null;
  const inferred = inferProduct(value.id);
  if (!inferred) return null;
  if (inferred.venue === "eastmoney" || value.venue === "eastmoney" || value.eastmoneySymbol != null
    || value.marketType === "index" || value.marketType === "etf" || value.quoteCurrency === "POINTS"
    || value.assetClass === "index" || value.assetClass === "etf") return normalizeEastmoneyProduct(value);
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

export function normalizeProduct(value: unknown): Product | null {
  const product = normalizeInstrument(value);
  if (!product || !isRecord(value) || value.venue === undefined) return product;
  if (!isMarketVenue(value.venue) || !venueSupportsProduct(product, value.venue)) return null;
  const unavailable = value.venueUnavailable === true;
  if (!unavailable && !venueInstrument(product, value.venue)) return null;
  return venueListing(product, value.venue, !unavailable);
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
      if (venue === "eastmoney") return cloneProduct(product);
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
