import { candleSourceLabel, supportedCandleIntervals, type CandleInterval } from "./candle-intervals.js";
import type { ChartSelection } from "./chart-selection.js";
import { marketSourceNames, productDisplaySymbol, productMarketBadge, productMarketDescription } from "./product-labels.js";
import { productKey, venueInstrument } from "./product-model.js";
import { eastmoneySearchAliases } from "./product-search.js";
import { flagNames, type FlagColor } from "./watchlist-flags.js";
import type { WatchRow } from "./watchlist-sections.js";

export const symbolFilters = ["全部", "最近", "已标记", "现货", "永续", "外汇", "指数/ETF"] as const;
export type SymbolFilter = typeof symbolFilters[number];

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[-_/.]/g, "");
}

export function chartSymbols(selections: readonly ChartSelection[], layout: readonly WatchRow[],
  flags: ReadonlyMap<string, FlagColor>) {
  const groups = new Map<string, string>();
  let section = "";
  for (const row of layout) {
    if (typeof row === "string") groups.set(row, section);
    else section = row.name;
  }
  return selections.map(selection => {
    const { product, marketSource } = selection;
    const key = productKey(product);
    const venue = marketSource ?? product.venue;
    const source = venue ? marketSourceNames[venue] : "自动";
    const symbol = product.marketType === "spot" && product.quoteCurrency === "USDT"
      ? product.symbol : productDisplaySymbol(product, venue);
    const badge = productMarketBadge(product);
    const flag = flags.get(key);
    const group = groups.get(key) ?? "";
    const status = product.venueUnavailable ? "目录不可用" : !marketSource ? "等待行情源"
      : !candleSourceLabel(marketSource) || !venueInstrument(product, marketSource) ? "暂无 K 线" : "";
    const searchable = normalize([symbol, product.id, product.name, source, badge, productMarketDescription(product),
      group, flag && flagNames[flag], !product.venue && "自动",
      product.venue === "eastmoney" && eastmoneySearchAliases(product.id)].filter(Boolean).join(" "));
    return { key, selection, symbol, source, badge, group, flag, status, searchable };
  });
}

export type ChartSymbol = ReturnType<typeof chartSymbols>[number];

/** Even a stable watchlist key can resolve to a different exchange or contract. */
export function sameListing(a: ChartSelection, b: ChartSelection | null): boolean {
  const source = a.marketSource;
  return !!b && productKey(a.product) === productKey(b.product) && source === b.marketSource
    && (!source || venueInstrument(a.product, source) === venueInstrument(b.product, source));
}

export function filterSymbols(rows: readonly ChartSymbol[], query: string, filter: SymbolFilter, recent: readonly string[]) {
  const terms = normalize(query).trim().split(/\s+/);
  const items = rows.filter(row => {
    if (filter === "已标记" && !row.flag) return false;
    const { product } = row.selection;
    if (filter === "现货" && product.marketType !== "spot") return false;
    if (filter === "永续" && product.marketType !== "perpetual") return false;
    if (filter === "外汇" && product.assetClass !== "forex") return false;
    if (filter === "指数/ETF" && product.marketType !== "index" && product.marketType !== "etf") return false;
    return terms.every(word => row.searchable.includes(word));
  });
  if (filter !== "最近") return items;
  const byKey = new Map(items.map(row => [row.key, row]));
  return recent.flatMap(key => byKey.get(key) ?? []);
}

/** Keep unavailable entries discoverable in search, but skip them when cycling charts. */
export function adjacentSymbol(rows: readonly ChartSymbol[], current: string, step: 1 | -1) {
  let i = rows.findIndex(row => row.key === current);
  if (i < 0 && step < 0) i = 0;
  for (let n = 0; n < rows.length; n++) {
    i = (i + step + rows.length) % rows.length;
    if (rows[i].key !== current && !rows[i].status) return rows[i];
  }
  return null;
}

export function switchInterval(current: CandleInterval, selection: ChartSelection): CandleInterval {
  return supportedCandleIntervals(selection.marketSource).some(period => period.value === current) ? current : "1d";
}
