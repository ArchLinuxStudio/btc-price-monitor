import type { Product, ProductQuoteCurrency } from "./watchlist.js";
import type { MarketSource } from "./price-feed.js";

export const marketSourceNames: Readonly<Record<MarketSource, string>> = Object.freeze({
  coinbase: "Coinbase", kraken: "Kraken", bitstamp: "Bitstamp", bitfinex: "Bitfinex",
  bybit: "Bybit", gate: "Gate", okx: "OKX", bitget: "Bitget",
});

/** Display only. Feed requests use the exact instrument stored in the catalog. */
export function productDisplaySymbol(
  product: Pick<Product, "symbol" | "venue" | "bybitSymbol" | "quoteCurrency" | "marketType">,
  source = product.venue,
): string {
  if (product.marketType === "cfd") return product.symbol;
  const base = product.symbol.replace(/(?:\/USDT|\.P)$/, "");
  const pair = source === "bybit" && product.bybitSymbol
    ? product.bybitSymbol
    : base + productQuoteCurrency(product);
  return product.marketType === "perpetual" ? `${pair}.P` : pair;
}

export function productQuoteCurrency(product: Pick<Product, "quoteCurrency">): ProductQuoteCurrency {
  return product.quoteCurrency ?? "USD";
}

export function watchlistCurrencyLabel(products: readonly Product[]): { text: string; description: string } {
  const currencies = [...new Set(products.map(productQuoteCurrency))];
  if (!currencies.length) return { text: "USD", description: "美元计价" };
  const text = currencies.length > 2 ? "多币种" : currencies.sort().join("/");
  return { text, description: `计价货币为 ${currencies.join("、")}` };
}

/** Unit of the quantity field returned by this venue's candle endpoint. */
export function candleVolumeUnit(product: Product, source: MarketSource | null): string {
  if (product.marketType === "cfd") return "";
  if (source === "gate" || (source === "okx" && product.marketType === "perpetual")) return "张";
  if (source === "bybit" && product.bybitSymbol) return product.bybitSymbol.slice(0, -"USDT".length);
  return product.symbol.replace(/(?:\/USDT|\.P)$/, "");
}

export function productMarketDescription(product: Product): string {
  if (product.marketType === "cfd") return "外汇 CFD";
  if (product.marketType !== "perpetual") return "现货";
  const classes: Record<string, string> = {
    crypto: "加密", equity: "股票类", commodity: "商品", forex: "外汇", bond: "债券",
  };
  return `${classes[product.assetClass ?? "equity"] ?? ""}永续合约`;
}

export function productMarketBadge(product: Product): string {
  if (product.marketType === "cfd") return "外汇 CFD";
  return `${productQuoteCurrency(product)}${product.marketType === "perpetual" ? "永续" : "现货"}`;
}
