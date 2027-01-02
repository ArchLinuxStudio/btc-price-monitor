import { describeChartAsset } from "./chart-asset-description.js";
import { createAssetStats, formatAssetAmount, type AssetStats } from "./chart-asset-stats.js";
import type { ChartLiveCandlesState } from "./chart-live-candles.js";
import type { ChartSelection } from "./chart-selection.js";
import { setText } from "./chart-sidebar-range.js";
import { formatQuotePrice, productPriceDigits } from "./price-format.js";
import { productMarketDescription, productQuoteCurrency } from "./product-labels.js";

function positive(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function statRow(field: HTMLElement, value: string) {
  field.parentElement!.hidden = !value;
  field.textContent = value;
}

export function createChartAssetInfo() {
  const field = (name: string) => document.getElementById("asset-" + name)!;
  const stats = field("stats");
  const price = field("price");
  const unit = field("unit");
  const cap = field("cap");
  const retry = field("retry");
  const contract = field("contract");
  let selection: ChartSelection | null = null;
  let about: ReturnType<typeof describeChartAsset> | null = null;
  let open = false;
  let replaying = false;
  let current: ChartLiveCandlesState = { price: null, stale: true, syncing: false };
  let lastClose: number | undefined;
  let reference = false;

  function showPrice() {
    if (!open) return;
    const product = selection?.product;
    const value = current.price ?? lastClose;
    const label = replaying ? reference ? "回放参考价" : "回放"
      : current.marketClosed || current.price === null ? "收盘"
      : current.stale ? "滞后" : current.syncing ? "同步中" : product?.marketType === "cfd" ? "买一价" : "";
    setText(price, value === undefined ? "—" : formatQuotePrice(value, productPriceDigits(product)));
    setText(unit, product ? [productQuoteCurrency(product), value !== undefined && label].filter(Boolean).join(" · ") : "");
  }

  function render(state: AssetStats) {
    const product = selection?.product;
    stats.hidden = state === "hidden";
    if (!product || !open || !about) return;
    const info = typeof state === "object" ? state.info : null;
    const equity = product.assetClass === "equity";
    const base = product.symbol.replace(/(?:\/USDT|\.P)$/, "");
    const alias = info?.name;
    field("name").textContent = alias && alias !== product.name
      ? equity && product.name !== product.symbol ? alias + " · " + product.name : alias
      : product.name;
    const market = productMarketDescription(product);
    const category = info?.industry || about.category;
    field("type").textContent = market.includes(category) ? market : market + " · " + category;
    field("description").textContent = about.generic && info?.description ? info.description : about.description;
    contract.hidden = product.marketType !== "perpetual";
    contract.textContent = "永续合约以 USDT 结算，持有合约不代表持有标的资产。";

    field("cap-label").textContent = equity ? "标的公司总市值" : product.marketType === "perpetual" ? "标的流通市值" : "流通市值";
    const amount = info?.marketCapUsd;
    cap.classList.toggle("has-value", positive(amount));
    cap.textContent = positive(amount) ? formatAssetAmount(amount) + " 美元"
      : state === "failed" ? "暂时无法获取" : state === "loading" ? "加载中…" : "暂无数据";
    retry.hidden = state !== "failed";
    statRow(field("rank"), positive(info?.rank) ? "#" + info.rank : "");
    statRow(field("supply"), positive(info?.circulatingSupply) ? formatAssetAmount(info.circulatingSupply) + " " + base : "");
    const time = typeof state === "object" && info ? info.asOf ?? state.fetchedAt : null;
    field("source").textContent = info ? "数据来源 · " + info.source : "";
    field("time").textContent = info && time
      ? (info.asOf ? "截至 " : "获取于 ") + new Date(time).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "";
  }

  const loader = createAssetStats(render);
  function refresh() {
    loader.select(open && !replaying && !document.hidden ? selection : null);
  }
  retry.addEventListener("click", refresh);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);

  return {
    setOpen(next: boolean) {
      if (open === next) return;
      open = next;
      showPrice();
      refresh();
    },
    select(next: ChartSelection | null) {
      selection = next;
      about = next && describeChartAsset({ ...next.product, venue: next.marketSource ?? next.product.venue });
      if (open) document.querySelector<HTMLElement>(".sidebar-content")!.scrollTop = 0;
      field("summary").hidden = field("about").hidden = !next;
      refresh();
    },
    setPrice(state: ChartLiveCandlesState, close?: number, replayReference = false) {
      current = state;
      lastClose = close;
      reference = replayReference;
      showPrice();
    },
    setReplay(next: boolean) {
      if (next === replaying) return;
      replaying = next;
      refresh();
    },
  };
}
