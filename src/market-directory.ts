import { marketApi, type MarketApi } from "./market-client.js";
import {
  compareProducts, inferProduct, type BackupSourceMappings, type Product, type ProductCatalogSnapshot,
} from "./product-model.js";

// Only directory-supplied fields cross IPC. The same local model supplies
// default mappings, class-specific display labels and localized currency names.
type Listing = Pick<Product, "id" | "bybitSymbol" | "gateSymbol" | "okxSymbol" | "bitgetSymbol"> & { name?: string };

export async function fetchProductCatalogSnapshot(api: MarketApi = marketApi()): Promise<ProductCatalogSnapshot> {
  const snapshot = await api.invoke<{
    products: Listing[];
    availability: ProductCatalogSnapshot["availability"];
  }>("market_catalog");
  const products: Product[] = [];
  for (const listing of snapshot.products) {
    const product = inferProduct(listing.id);
    if (product && product.venue !== "eastmoney") products.push({ ...product, ...listing });
  }
  return { products: products.sort(compareProducts), availability: snapshot.availability };
}

export async function fetchBackupSourceMappings(api: MarketApi = marketApi()): Promise<BackupSourceMappings> {
  const mappings = await api.invoke<Record<string, string>>("market_backups");
  return { bitstamp: new Map(Object.entries(mappings)), bitfinex: null };
}
