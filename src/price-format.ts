import { bitgetPriceDigits, type Product } from "./product-model.js";

/** Venue-specific precision also applies to OHLC and prices with trailing zeros. */
export function productPriceDigits(product?: Product): number | undefined {
  if (product?.venue === "eastmoney") return product.marketType === "etf" ? 3 : 2;
  return product?.marketType === "cfd"
    ? bitgetPriceDigits(product.bitgetSymbol ?? product.symbol.replace("/", ""))
    : undefined;
}

export function formatQuotePrice(value: unknown, digits?: number): string {
  if (digits === undefined) return formatUsdPrice(value);
  const price = Number(value);
  return Number.isFinite(price) && price > 0 ? price.toFixed(digits) : "—";
}

export function formatPriceDifference(delta: number, digits?: number): string {
  return delta === 0 ? (0).toFixed(digits ?? 2) : formatQuotePrice(Math.abs(delta), digits);
}

/** Preserve small forex moves in the chart legend, comparisons and data window. */
export function chartPercentMagnitude(delta: number, base: number): string {
  const percent = Math.abs(delta) / base * 100;
  return (percent > 0 && percent < 0.01 ? percent.toPrecision(2) : percent.toFixed(2)) + "%";
}

export function formatChartChange(close: number, base: number, digits?: number): string {
  const delta = close - base;
  const sign = delta < 0 ? "−" : delta > 0 ? "+" : "";
  return sign + formatPriceDifference(delta, digits) + " (" + sign + chartPercentMagnitude(delta, base) + ")";
}

const formatters: Readonly<Record<"high" | "medium" | "small" | "tiny", Intl.NumberFormat>> = {
  high: new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
  medium: new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }),
  small: new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  }),
  tiny: new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 6,
    maximumFractionDigits: 8,
  }),
};

export function formatUsdPrice(value: unknown): string {
  const price = Number(value);
  if (!Number.isFinite(price) || price <= 0) return "—";

  if (price >= 100) return formatters.high.format(price);
  if (price >= 0.01) return formatters.medium.format(price);
  if (price >= 0.0001) return formatters.small.format(price);
  if (price >= 0.00000001) return formatters.tiny.format(price);
  return price.toExponential(2).replace("e-0", "e-").replace("e+", "e");
}
