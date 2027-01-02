import { isCandleSource } from "./candle-intervals.js";
import { describeChartAsset } from "./chart-asset-description.js";
import type { ChartSelection } from "./chart-selection.js";
import { marketApi } from "./market-client.js";
import { venueInstrument, type Product } from "./product-model.js";

export interface AssetInfo {
  source: string;
  marketCapUsd: number | null;
  rank: number | null;
  circulatingSupply: number | null;
  asOf: number | null;
  name: string | null;
  description: string | null;
  industry: string | null;
}

type Snapshot = { info: AssetInfo | null; fetchedAt: number };
export type AssetStats = Snapshot | "loading" | "failed" | "hidden";
const lifetime = 5 * 60_000;
const compact = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 5 });

export function formatAssetAmount(value: number): string {
  // Round before picking the unit so a near-trillion amount carries correctly.
  const rounded = Number(value.toPrecision(5));
  for (const [scale, suffix] of [[1e12, "万亿"], [1e8, "亿"], [1e4, "万"]] as const) {
    if (rounded >= scale) return compact.format(rounded / scale) + suffix;
  }
  return compact.format(rounded);
}

function marketTarget(selection: ChartSelection | null) {
  if (!selection) return null;
  const { product, marketSource } = selection;
  if (!isCandleSource(marketSource)) return null;
  const instrument = venueInstrument(product, marketSource);
  if (!instrument) return null;
  const pinned = { ...product, venue: marketSource };
  const about = describeChartAsset(pinned);
  if (about.noMarketCap) return null;
  return {
    key: JSON.stringify([marketSource, product.id, instrument]),
    product: pinned,
    includeProfile: product.assetClass === "equity" && !!about.generic,
  };
}

/** One open panel. Neither pointer movement nor candle refreshes trigger requests. */
export function createAssetStats(
  show: (stats: AssetStats) => void,
  read = (product: Product, includeProfile: boolean) =>
    marketApi().invoke<AssetInfo | null>("fetch_asset_info", { product, includeProfile }),
  schedule = (task: () => void, delay: number) => {
    const timer = window.setTimeout(task, delay);
    return () => window.clearTimeout(timer);
  },
) {
  const cache = new Map<string, Snapshot>();
  const pending = new Map<string, Promise<Snapshot>>();
  let revision = 0;
  let cancel: (() => void) | undefined;

  async function load({ key, product, includeProfile }: NonNullable<ReturnType<typeof marketTarget>>): Promise<Snapshot> {
    const info = await read(product, includeProfile);
    const snapshot = { info, fetchedAt: Date.now() };
    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    cache.set(key, snapshot);
    return snapshot;
  }

  function select(selection: ChartSelection | null) {
    const id = ++revision;
    cancel?.();
    const target = marketTarget(selection);
    if (!target) {
      show("hidden");
      return;
    }
    // Include the venue's actual contract, even for listings sharing a ticker.
    const { key } = target;
    function present(snapshot: Snapshot, delay: number) {
      if (revision !== id) return;
      show(snapshot);
      cancel = schedule(() => select(selection), delay);
    }
    const cached = cache.get(key);
    if (cached) {
      const age = Date.now() - cached.fetchedAt;
      if (age >= 0 && age < lifetime) return present(cached, lifetime - age);
      cache.delete(key);
    }
    show("loading");
    // Skip intermediate selections while cycling through a watchlist.
    cancel = schedule(() => {
      const request = pending.get(key) ?? load(target).finally(() => pending.delete(key));
      pending.set(key, request);
      void request.then(result => present(result, lifetime), () => {
        if (revision !== id) return;
        show("failed");
        cancel = schedule(() => select(selection), 60_000);
      });
    }, 150);
  }
  return { select };
}
