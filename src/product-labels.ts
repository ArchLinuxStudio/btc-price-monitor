import type { Product } from "./watchlist.js";

export function productQuoteCurrency(product: Product): "USD" | "USDT" {
  return product.quoteCurrency === "USDT" ? "USDT" : "USD";
}

export function productMarketDescription(product: Product): string {
  if (product.marketType !== "perpetual") return "现货";
  const classes: Record<string, string> = {
    crypto: "加密", equity: "股票类", commodity: "商品", forex: "外汇", bond: "债券",
  };
  return `${classes[product.assetClass ?? "equity"] ?? ""}永续合约`;
}

export function productMarketBadge(product: Product): string {
  return `${productQuoteCurrency(product)}${product.marketType === "perpetual" ? "永续" : "现货"}`;
}

export function productManagerDescription(product: Product): string {
  if (!product.okxSymbol) return product.name;
  const category = productMarketDescription(product).replace("合约", "");
  return `${category} · ${product.name}`;
}
