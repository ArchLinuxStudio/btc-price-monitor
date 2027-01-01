import { productDisplaySymbol } from "./product-labels.js";
import { compareProducts, isMarketVenue, type SearchableProduct } from "./product-model.js";

export function isForexSearch(query: string): boolean {
  return /^(?:外汇|fx|forex|cfd|bitget(?:[:\s].*)?)$/i.test(query.trim());
}

/** Search aliases are local display text, never substitute instruments. */
export function eastmoneySearchAliases(id: string): string {
  if (id === "DJIA-INDEX") return "道指 道琼斯指数 道琼工业指数 Dow Jones Industrial Average DJIA ^DJI 100.DJIA 东方财富 东财";
  if (id === "DIA-ETF") return "道指ETF 道琼斯ETF SPDR Dow Jones Industrial Average ETF Trust 107.DIA 东方财富 东财";
  return "";
}

export function searchRank(product: SearchableProduct, query: string): number | null {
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
  if (product.venue === "eastmoney") {
    const alias = eastmoneySearchAliases(product.id).toLowerCase();
    const compact = query.replace(/\s+/g, "");
    if (product.id === "DJIA-INDEX" && /^(?:指数|道指|道琼斯|dow|dowjones|\^?dji)$/.test(compact)) return 0;
    if (product.id === "DIA-ETF" && /^(?:etf|道琼斯指数etf|diaetf)$/.test(compact)) return 0;
    if (alias.includes(query) || alias.split(" ").some(term => term.includes(compact))) return 1;
  }
  if (symbol.startsWith(query) || underlying.startsWith(query) || pair.startsWith(query)) return 1;
  if (id.startsWith(query)) return 2;
  if (name.startsWith(query)) return 3;
  if (symbol.includes(query)) return 4;
  if (id.includes(query)) return 5;
  if (name.includes(query)) return 6;
  return null;
}

export function isSearchableProduct(value: unknown): value is SearchableProduct {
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
  normalizedQuery = normalizedQuery.replace(/^(?:东方财富|东财)(?=[:：\s]|$)/, "eastmoney").replace("：", ":");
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
