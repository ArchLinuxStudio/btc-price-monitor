import type { Candle, CandleInterval } from "./candle-intervals.js";
import { anchorIndex } from "./chart-anchors.js";
import { textCell } from "./chart-copy.js";
import { buildPriceProfile, type ProfileMetric, type PriceProfile } from "./chart-profile-model.js";
import type { ChartSelection } from "./chart-selection.js";
import { candleViewportBounds, type CandleViewport } from "./chart-viewport.js";
import { candleVolumeUnit, marketSourceNames, productDisplaySymbol } from "./product-labels.js";

export const PROFILE_KEY = "crypto-top.chart-profile.v1";
export interface ProfilePreferences {
  metric: ProfileMetric;
  rows: number;
  target: number;
  side: "left" | "right";
  width: number;
  split: boolean;
  levels: boolean;
  pin: boolean;
}

export function profilePreferences(raw: unknown): ProfilePreferences {
  const prefs = (raw && typeof raw === "object" ? raw : {}) as Partial<ProfilePreferences>;
  const pick = (v: unknown, choices: number[], fallback: number) =>
    typeof v === "number" && choices.includes(v) ? v : fallback;
  return {
    metric: prefs.metric === "tpo" ? "tpo" : "volume",
    rows: pick(prefs.rows, [12, 24, 36, 48, 72, 100], 36),
    target: pick(prefs.target, [50, 60, 68, 70, 80, 90], 70),
    side: prefs.side === "left" ? "left" : "right",
    width: pick(prefs.width, [10, 20, 30, 40], 20),
    split: prefs.split !== false,
    levels: prefs.levels !== false,
    pin: prefs.pin === true,
  };
}

export function profileMetric(preferred: ProfileMetric, selection: ChartSelection): ProfileMetric {
  return selection.marketSource === "bitget" || !candleVolumeUnit(selection.product, selection.marketSource)
    ? "tpo" : preferred;
}

export type ProfileRange = { start: number; end?: number } | null;
export interface ProfileBounds { first: number; last: number; }

/** An absent endpoint is never rounded to a nearby candle, even in a sparse or rewound series. */
export function profileBounds(candles: readonly Candle[], interval: CandleInterval, view: CandleViewport,
  range: ProfileRange): ProfileBounds | null {
  if (!candles.length) return null;
  if (!range) {
    const { startIndex, endIndex } = candleViewportBounds(view, candles.length);
    return { first: startIndex, last: endIndex - 1 };
  }
  const first = anchorIndex(candles, interval, range.start);
  const last = range.end === undefined ? candles.length - 1 : anchorIndex(candles, interval, range.end);
  if (first < 0 || last < 0) return null;
  return { first: Math.min(first, last), last: Math.max(first, last) };
}

/** Separate temporary ranges. Never let live anchors reveal dates in replay. */
export class ProfileRanges {
  private live: ProfileRange = null;
  private replay: ProfileRange = null;
  private replaying = false;
  get active() { return this.replaying ? this.replay : this.live; }
  set active(range: ProfileRange) {
    if (this.replaying) this.replay = range;
    else this.live = range;
  }
  setReplay(value: boolean) {
    if (value !== this.replaying) this.replay = null;
    this.replaying = value;
  }
  setEndpoint(time: number, end: boolean) {
    this.active = end && this.active ? { start: this.active.start, end: time } : { start: time };
  }
  reset() { this.live = this.replay = null; }
}

/** Panning a fixed range and changing its appearance reuse the same distribution. */
export class ProfileCache {
  private entry?: ProfileBounds & {
    candles: readonly Candle[]; metric: ProfileMetric; rows: number; target: number;
    result: ReturnType<typeof buildPriceProfile>;
  };
  invalidate(from = 0) {
    if (this.entry && from <= this.entry.last) this.entry = undefined;
  }
  get(candles: readonly Candle[], { first, last }: ProfileBounds, metric: ProfileMetric, rows: number, target: number) {
    const cached = this.entry;
    if (cached && candles === cached.candles && cached.first === first && cached.last === last
      && cached.metric === metric && cached.rows === rows && cached.target === target) return cached.result;
    const result = buildPriceProfile(candles, first, last, metric, rows, target);
    this.entry = { candles, first, last, metric, rows, target, result };
    return result;
  }
}

export function profileTable(selection: ChartSelection, interval: CandleInterval, first: number, last: number,
  profile: PriceProfile, metric: ProfileMetric): string {
  const { marketSource, product } = selection;
  if (!marketSource || metric !== profileMetric(metric, selection)) return "";
  const volume = metric === "volume";
  const common = [marketSourceNames[marketSource], textCell(productDisplaySymbol(product, marketSource)), interval,
    new Date(first).toISOString(), new Date(last).toISOString(),
    volume ? "估算成交量" : "时间分布", volume ? textCell(candleVolumeUnit(product, marketSource)) : "触及次数"];
  const rows = ["交易所\t标的\t周期\t起始开盘 (UTC)\t结束开盘 (UTC)\t方式\t单位\t档下沿\t档上沿\t合计\t占比 (%)"
    + (volume ? "\t上涨 K 线量\t下跌 K 线量" : "") + "\t价值区内\t标记"];
  profile.rows.forEach((row, i) => {
    const marks = [i === profile.poc && "POC", i === profile.vaLow && "VAL", i === profile.vaHigh && "VAH"];
    rows.push([...common, row.low, row.high, row.total, row.total / profile.total * 100,
      ...(volume ? [row.up, row.down] : []), i >= profile.vaLow && i <= profile.vaHigh ? "是" : "否",
      marks.filter(Boolean).join(" ")].join("\t"));
  });
  return rows.join("\n");
}
