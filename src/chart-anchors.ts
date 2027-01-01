import type { Candle, CandleInterval } from "./candle-intervals.js";
import { findCandleAt } from "./chart-navigation.js";
import { formatChartChange } from "./price-format.js";

export type AnchorKind = "compare" | "vwap";

export function canAnchorVwap(bar: Candle): bar is Candle & { volume: number } {
  return !bar.reference && bar.volume !== undefined && Number.isFinite(bar.volume) && bar.volume >= 0;
}

/** Indexes move on prepend. A missing anchor must never snap to a nearby candle. */
export function anchorIndex(candles: readonly Candle[], interval: CandleInterval, time: number | undefined) {
  if (time === undefined) return -1;
  const index = findCandleAt(candles, time, interval);
  return candles[index]?.openTime === time ? index : -1;
}

export function compareCloses(base: Candle, bar: Candle | undefined, digits?: number) {
  if (!bar || !!bar.reference !== !!base.reference || base.close <= 0) return "—";
  return formatChartChange(bar.close, base.close, digits);
}

/** One running mean and total per bar since the anchor. Only repairs to the
 * observed suffix require new work on a tick. Unknown volume invalidates all
 * later cumulative values until the source repairs it or a new anchor is set. */
export class AnchoredVwap {
  private source?: readonly Candle[];
  private start = -1;
  private totals: number[] = [];
  private means: number[] = [];

  invalidate(from: number): void {
    this.means.length = this.totals.length = Math.min(this.means.length, Math.max(0, from - this.start));
  }

  update(candles: readonly Candle[], index: number): void {
    if (this.source !== candles || this.start !== index) {
      this.source = index < 0 ? undefined : candles;
      this.start = index;
      this.means.length = this.totals.length = 0;
    }
    if (index < 0) return;
    this.invalidate(candles.length);
    for (let i = index + this.means.length; i < candles.length; i++) {
      const bar = candles[i];
      const volume = canAnchorVwap(bar) ? bar.volume : NaN;
      const prior = this.totals.at(-1) ?? 0;
      const total = prior + volume;
      const price = (bar.high + bar.low + bar.close) / 3;
      const previous = this.means.at(-1) ?? NaN;
      // A reported zero has no weight. There is no mean until a positive trade.
      const mean = !Number.isFinite(total) || total <= 0 ? NaN : prior === 0 ? price
        : previous + (price - previous) * (volume / total);
      this.totals.push(total);
      this.means.push(mean);
    }
  }

  valueAt(index: number): number { return this.means[index - this.start] ?? NaN; }

  missingVolume(index: number): boolean {
    const total = this.totals[index - this.start];
    return total !== undefined && !Number.isFinite(total);
  }
}
