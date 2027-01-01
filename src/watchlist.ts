import { defaultProducts, isRecord, productKey, type Product } from "./product-model.js";
import { normalizeProduct, venueListing } from "./product-listings.js";

// Keep the original public API for consumers of the watchlist.
export {
  type ForexCurrency,
  type ProductQuoteCurrency,
  type ProductAssetClass,
  MARKET_VENUES,
  type MarketVenue,
  type Product,
  type BackupSourceMappings,
  type ProductCatalogAvailability,
  type ProductCatalogSnapshot,
  type SearchableProduct,
  DEFAULT_PRODUCTS,
  EASTMONEY_PRODUCTS,
  bitgetPriceDigits,
  inferProduct,
  getOkxSymbol,
  normalizeBitgetForexProduct,
  getBitgetSymbol,
  normalizeEastmoneyProduct,
  getEastmoneySymbol,
  isMarketVenue,
  productKey,
  venueSupportsProduct,
  venueInstrument,
} from "./product-model.js";
export {
  marketListings,
  searchableMarketListings,
  refreshProductsFromCatalog,
  applyBackupSourceMappings,
} from "./product-listings.js";
export { isForexSearch, searchProducts } from "./product-search.js";

const STORAGE_KEY = "crypto-top.watchlist.v1";
const STORAGE_VERSION = 1;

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
