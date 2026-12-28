import { candleIntervalDurationMs, type Candle, type CandleInterval } from "./candle-intervals.js";
import { ChartNavigation } from "./chart-navigation.js";
import { normalizeCandleViewport } from "./chart-viewport.js";

/** Exclude the forming candle and any future-dated buckets. Keep exchange gaps intact. */
export function closedBarCount(candles: readonly Candle[], interval: CandleInterval, now: number): number {
  const cutoff = now - candleIntervalDurationMs(interval);
  let count = candles.length;
  while (count && candles[count - 1].openTime > cutoff) count--;
  return count;
}

/** The live navigation replaces repaired bars. A snapshot of its references
 * therefore survives live repairs, appends and pagination without a deep copy. */
export class ReplaySeries {
  private readonly snapshot: readonly Candle[];
  private view: ChartNavigation;
  private preferredCount: number;
  private readonly onChange: (changedFrom?: number) => void;

  constructor(candles: readonly Candle[], interval: CandleInterval, now: number, index: number,
    count: number, onChange: (changedFrom?: number) => void) {
    this.snapshot = candles.slice(0, closedBarCount(candles, interval, now));
    if (!Number.isInteger(index) || !this.snapshot[index]) throw new RangeError("回放起点必须是已收盘的 K 线");
    this.onChange = onChange;
    this.preferredCount = count;
    this.view = this.createView(index + 1, count);
  }

  get navigation(): ChartNavigation { return this.view; }
  get length(): number { return this.snapshot.length; }
  get position(): number { return this.view.candles.length; }

  private createView(end: number, count: number): ChartNavigation {
    const view = new ChartNavigation({
      candles: this.snapshot.slice(0, end), nextBefore: 0, historyComplete: false,
    }, {
      futureRatio: 1 / 8,
      loadPage: async () => { throw new Error("回放仅支持已加载历史"); },
      onChange: (_, from) => { if (view === this.view) this.onChange(from); },
    });
    const slots = normalizeCandleViewport({ count, start: 0 }, end).count;
    view.setViewport({ count: slots, start: end - slots * 8 / 9 });
    return view;
  }

  /** One-based slider position equals the number of bars exposed to the renderer. */
  move(position: number): void {
    if (!Number.isFinite(position)) return;
    const end = Math.max(1, Math.min(this.length, Math.round(position)));
    const previous = this.position;
    if (end === previous) return;
    // A scrub to the first few bars temporarily clamps the viewport. Remember
    // its requested width unless the user zoomed while inspecting that prefix.
    const priorCount = this.view.viewport.count;
    const clamped = normalizeCandleViewport({ count: this.preferredCount, start: 0 }, previous);
    if (priorCount !== clamped.count) this.preferredCount = priorCount;
    if (end !== previous + 1) {
      this.view.cancel();
      this.view = this.createView(end, this.preferredCount);
      this.onChange(0);
      return;
    }
    this.view.mergeRecentCandles([this.snapshot[previous]]);
    const { start, count: currentCount } = this.view.viewport;
    const { count } = normalizeCandleViewport({ count: this.preferredCount, start: 0 }, end);
    const right = end - count * 8 / 9;
    if (currentCount !== count || Math.abs(start - right) > 1e-8) this.view.setViewport({ start: right, count });
  }
}
