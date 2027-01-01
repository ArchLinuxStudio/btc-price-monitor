import {
  bitfinexPairParts, cleanText, cloneProduct, compareProducts, forexProduct, inferProduct, isRecord,
  PERPETUAL_PRODUCT_ID_PATTERN, storedBitstampSymbol, storedBybitSymbol, storedGateSymbol, SYMBOL_PATTERN,
  type Product, type ProductAssetClass, type UnknownRecord,
} from "../../src/product-model.js";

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

export function isBybitCatalogPayload(payload: unknown): boolean {
  return isRecord(payload)
    && payload.retCode === 0
    && isRecord(payload.result)
    && Array.isArray(payload.result.list);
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

type OkxAssetClass = Exclude<ProductAssetClass, "index" | "etf">;
const OKX_ASSET_CLASSES: Readonly<Record<string, OkxAssetClass>> = Object.freeze({
  "1": "crypto", "3": "equity", "4": "commodity", "5": "forex", "6": "bond",
});
const ASSET_CLASS_NAMES: Readonly<Record<OkxAssetClass, string>> = Object.freeze({
  crypto: "加密货币", equity: "股票/ETF/指数", commodity: "商品", forex: "外汇", bond: "债券",
});

export function isOkxCatalogPayload(payload: unknown): payload is UnknownRecord & { data: unknown[] } {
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

export function bitgetForexDirectory(payload: unknown): { products: Product[]; available: boolean } {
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
