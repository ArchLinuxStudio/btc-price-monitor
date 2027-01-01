import { fetchBackupSourceMappings, fetchProductCatalogSnapshot } from "./market-directory.js";
import { productDisplaySymbol, productQuoteCurrency } from "./product-labels.js";
import {
  applyBackupSourceMappings, productKey,
  refreshProductsFromCatalog, saveWatchlist, searchableMarketListings,
  type BackupSourceMappings, type Product,
} from "./watchlist.js";

type CatalogState = "idle" | "loading" | "ready" | "error";

export interface CatalogView {
  readonly catalogState: CatalogState;
  readonly catalogListings: readonly Product[];
  readonly catalogPartial: boolean;
}

interface CatalogEvents {
  getSelectedProducts: () => readonly Product[];
  replaceProducts: (products: Product[]) => void;
  updateFeed: (products: Product[]) => void;
  rebuildQuoteRows: () => void;
  renderManager: () => void;
}

function backupCoverageSignature(products: readonly Product[]): string {
  return products.map((product) => (
    `${productKey(product)}\u0000${product.bitstampSymbol || ""}\u0000${product.bitfinexSymbol || ""}`
  )).join("\u0001");
}

function sourceCoverageSignature(products: readonly Product[]): string {
  return products.map((product) => (
    `${productKey(product)}\u0000${product.venueUnavailable === true}\u0000${product.krakenSymbol || ""}\u0000${product.bitstampSymbol || ""}`
      + `\u0000${product.bitfinexSymbol || ""}\u0000${product.bybitSymbol || ""}`
      + `\u0000${product.gateSymbol || ""}\u0000${product.okxSymbol || ""}\u0000${product.bitgetSymbol || ""}`
      + `\u0000${product.eastmoneySymbol || ""}`
  )).join("\u0001");
}

export function createMonitorCatalog(events: CatalogEvents) {
  const { getSelectedProducts, replaceProducts, updateFeed, rebuildQuoteRows, renderManager } = events;

  let catalogState: CatalogState = "idle";
  let catalog: Product[] = [];
  let catalogPartial = false;
  let catalogRequest: Promise<Product[]> | null = null;
  let backupSourceMappings: BackupSourceMappings = { bitstamp: null, bitfinex: null };
  let catalogListings = searchableMarketListings(catalog, backupSourceMappings);
  let backupSourceMappingState: CatalogState = "idle";
  let backupSourceMappingRequest: Promise<BackupSourceMappings> | null = null;

  function persistProducts(products: readonly Product[]): Product[] {
    return applyBackupSourceMappings(saveWatchlist(products), backupSourceMappings);
  }

  async function ensureCatalog(force: boolean): Promise<Product[]> {
    if (catalogRequest) return catalogRequest;
    if (catalogState === "ready" && !force) return catalog;
    void ensureBackupSourceMappings(force);
    catalogState = "loading";
    renderManager();

    catalogRequest = fetchProductCatalogSnapshot()
      .then((snapshot) => {
        const products = snapshot.products;
        if (products.length === 0) throw new Error("catalog is empty");
        catalog = applyBackupSourceMappings(products, backupSourceMappings);
        catalogListings = searchableMarketListings(catalog, backupSourceMappings);
        catalogPartial = Object.values(snapshot.availability).some((available) => !available);
        catalogState = "ready";
        const selectedProducts = getSelectedProducts();
        const enriched = refreshProductsFromCatalog(selectedProducts, {
          ...snapshot,
          products: catalog,
        });
        const displayChanged = enriched.some((product, index) => (
          product.name !== selectedProducts[index].name
          || productDisplaySymbol(product) !== productDisplaySymbol(selectedProducts[index])
          || productQuoteCurrency(product) !== productQuoteCurrency(selectedProducts[index])
        ));
        const sourceCoverageBefore = sourceCoverageSignature(selectedProducts);
        const refreshed = persistProducts(enriched);
        replaceProducts(refreshed);
        if (sourceCoverageSignature(refreshed) !== sourceCoverageBefore) {
          updateFeed(refreshed);
        }
        if (displayChanged) rebuildQuoteRows();
        renderManager();
        return catalog;
      })
      .catch(() => {
        catalog = [];
        catalogListings = searchableMarketListings(catalog, backupSourceMappings);
        catalogState = "error";
        renderManager();
        return [];
      })
      .finally(() => {
        catalogRequest = null;
      });
    return catalogRequest;
  }

  async function ensureBackupSourceMappings(force: boolean): Promise<BackupSourceMappings> {
    if (backupSourceMappingRequest) return backupSourceMappingRequest;
    if (backupSourceMappingState === "ready" && !force) return backupSourceMappings;

    backupSourceMappingState = "loading";
    backupSourceMappingRequest = fetchBackupSourceMappings()
      .then((mappings) => {
        if (!(mappings.bitstamp instanceof Map) && !(mappings.bitfinex instanceof Map)) {
          throw new Error("backup source directories are unavailable");
        }
        const selectedProducts = getSelectedProducts();
        const before = backupCoverageSignature(selectedProducts);
        backupSourceMappings = {
          bitstamp: mappings.bitstamp instanceof Map
            ? mappings.bitstamp
            : backupSourceMappings.bitstamp,
          bitfinex: mappings.bitfinex instanceof Map
            ? mappings.bitfinex
            : backupSourceMappings.bitfinex,
        };
        const refreshed = persistProducts(applyBackupSourceMappings(selectedProducts, backupSourceMappings));
        replaceProducts(refreshed);
        if (catalogState === "ready") {
          catalog = applyBackupSourceMappings(catalog, backupSourceMappings);
        }
        catalogListings = searchableMarketListings(catalog, backupSourceMappings);
        backupSourceMappingState = "ready";
        if (backupCoverageSignature(refreshed) !== before) {
          updateFeed(refreshed);
        }
        renderManager();
        return backupSourceMappings;
      })
      .catch(() => {
        backupSourceMappingState = "error";
        return backupSourceMappings;
      })
      .finally(() => {
        backupSourceMappingRequest = null;
      });
    return backupSourceMappingRequest;
  }

  return {
    ensureCatalog, ensureBackupSourceMappings, persistProducts,
    get catalogState() { return catalogState; },
    get catalogListings() { return catalogListings; },
    get catalogPartial() { return catalogPartial; },
  };
}
