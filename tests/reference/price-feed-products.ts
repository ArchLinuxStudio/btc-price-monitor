import {
  DEFAULT_PRODUCTS, MARKET_VENUES, isMarketVenue, normalizeBitgetForexProduct, productKey,
  venueInstrument, type Product,
} from "../../src/product-model.js";
import type { MarketSource } from "./price-feed-types.js";

export function byMarket<T>(create: (source: MarketSource) => T): Record<MarketSource, T> {
  return Object.fromEntries(
    MARKET_VENUES.map((source) => [source, create(source)]),
  ) as Record<MarketSource, T>;
}

function normalizeProduct(raw: Record<string, unknown> | null | undefined): Product | null {
  if (!raw || typeof raw !== "object") return null;
  const rawId = raw.id || raw.coinbaseProductId || raw.productId;
  const id = typeof rawId === "string" ? rawId.trim().toUpperCase() : "";
  if (!id || (raw.venue !== undefined && !isMarketVenue(raw.venue))) return null;
  if (id.endsWith("-CFD") || raw.venue === "bitget" || raw.marketType === "cfd" || raw.bitgetSymbol != null) {
    return normalizeBitgetForexProduct(raw);
  }

  const perpetualMatch = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-(?:(CRYPTO|COMMODITY|FOREX|BOND)-)?PERP$/.exec(id);
  const usdtSpotMatch = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT$/.exec(id);
  const isSpotId = /^[A-Z0-9][A-Z0-9._-]{0,63}-USD$/.test(id);
  if (!isSpotId && !usdtSpotMatch && !perpetualMatch) return null;

  const parsedBybitSymbol = typeof raw.bybitSymbol === "string" && /^[A-Z0-9]+USDT$/.test(raw.bybitSymbol.trim().toUpperCase())
    ? raw.bybitSymbol.trim().toUpperCase()
    : null;
  const parsedGateSymbol = typeof raw.gateSymbol === "string" && /^[A-Z0-9]+_USDT$/.test(raw.gateSymbol.trim().toUpperCase())
    ? raw.gateSymbol.trim().toUpperCase()
    : null;
  const isPerpetual = Boolean(perpetualMatch);
  const assetClass = (perpetualMatch?.[2]?.toLowerCase() || (isPerpetual ? "equity" : "crypto")) as Product["assetClass"];
  const quoteCurrency = isSpotId ? "USD" : "USDT";
  const marketType = isPerpetual ? "perpetual" : "spot";
  const bybitSymbol = assetClass === "equity" ? parsedBybitSymbol : null;
  const gateSymbol = assetClass === "equity"
    && parsedGateSymbol === `${perpetualMatch![1]}_USDT`
    ? parsedGateSymbol
    : null;
  const ticker = perpetualMatch?.[1] || usdtSpotMatch?.[1];
  const expectedOkx = ticker ? `${ticker}-USDT${isPerpetual ? "-SWAP" : ""}` : null;
  const okxSymbol = expectedOkx && raw.okxSymbol === expectedOkx
    && raw.quoteCurrency === quoteCurrency && raw.marketType === marketType
    && raw.assetClass === assetClass ? expectedOkx : null;
  const inactiveOkx = raw.okxSymbol === null && raw.quoteCurrency === quoteCurrency
    && raw.marketType === marketType && raw.assetClass === assetClass;
  const unavailableVenue = isMarketVenue(raw.venue) && raw.venueUnavailable === true;
  if (((isPerpetual && !bybitSymbol && !gateSymbol && !okxSymbol) || (usdtSpotMatch && !okxSymbol))
    && !inactiveOkx && !unavailableVenue) {
    return null;
  }

  const rawSymbol = isPerpetual
    ? `${perpetualMatch![1]}.P`
    : usdtSpotMatch ? `${usdtSpotMatch[1]}/USDT`
    : typeof raw.symbol === "string"
    ? raw.symbol.trim().toUpperCase()
    : id.split("-")[0];
  if (!rawSymbol) return null;

  const rawKrakenSymbol = raw.krakenSymbol || raw.krakenWsSymbol || raw.krakenPair;
  const krakenSymbol = isSpotId && typeof rawKrakenSymbol === "string" && rawKrakenSymbol.trim()
    ? rawKrakenSymbol.trim().toUpperCase()
    : null;
  const bitstampSymbol = isSpotId && typeof raw.bitstampSymbol === "string" && raw.bitstampSymbol.trim()
    ? raw.bitstampSymbol.trim().toLowerCase()
    : null;
  const bitfinexSymbol = isSpotId && typeof raw.bitfinexSymbol === "string" && raw.bitfinexSymbol.trim()
    ? raw.bitfinexSymbol.trim()
    : null;

  return {
    ...raw,
    id,
    symbol: rawSymbol,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : rawSymbol,
    krakenSymbol,
    bitstampSymbol,
    bitfinexSymbol,
    bybitSymbol,
    gateSymbol,
    okxSymbol,
    quoteCurrency,
    marketType,
    assetClass,
    fixed: false,
  };
}

export function normalizeProducts(products: unknown): Product[] {
  if (Array.isArray(products) && products.length === 0) return [];
  const normalized: Product[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(products) ? products : []) {
    const product = normalizeProduct(raw as Record<string, unknown> | null | undefined);
    if (!product || seen.has(productKey(product))) continue;
    seen.add(productKey(product));
    normalized.push(product);
  }

  if (normalized.length > 0 || products === DEFAULT_PRODUCTS) return normalized;
  return normalizeProducts(DEFAULT_PRODUCTS);
}

// One subscription per exchange and canonical product, shared by automatic and pinned rows.
export type Subscriptions = Record<MarketSource, Map<string, Product>>;

export function collectSubscriptions(products: readonly Product[]): Subscriptions {
  return byMarket((source) => {
    const subscriptions = new Map<string, Product>();
    for (const product of products) {
      if (!venueInstrument(product, source)) continue;
      // A saved automatic row can temporarily have older directory metadata.
      if (!subscriptions.has(product.id) || product.venue === source) subscriptions.set(product.id, product);
    }
    return subscriptions;
  });
}

export function sameSubscriptions(a: Subscriptions, b: Subscriptions): boolean {
  return MARKET_VENUES.every((source) => a[source].size === b[source].size
    && Array.from(a[source]).every(([id, product]) => {
      const next = b[source].get(id);
      return next && venueInstrument(product, source) === venueInstrument(next, source);
    }));
}
