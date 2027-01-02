import { candleIntervalDurationMs, type Candle, type CandleInterval } from "./candle-intervals.js";
import { chartWallClock } from "./chart-jump.js";
import { ChartNavigation } from "./chart-navigation.js";
import { DEFAULT_FUTURE_RATIO, normalizeCandleViewport } from "./chart-viewport.js";
import type { Quote } from "./price-feed-types.js";

/** A delayed minute bar can still be forming long after its wall-clock end.
 * The next bar proves its predecessor closed. At the end of the session the
 * final index timestamp can be just before the scheduled close. */
export function cashIntradayTime(now: number, last: Candle | undefined,
  quote: Pick<Quote, "exchangeAt" | "marketClosed"> | null): number {
  if (!last) return now;
  const confirmed = quote ? quote.exchangeAt + (quote.marketClosed ? 300_000 : 0) : 0;
  return Math.min(now, Math.max(last.openTime, confirmed));
}

/** Exclude the forming candle and any future-dated buckets. Keep exchange gaps intact. */
export function closedBarCount(candles: readonly Candle[], interval: CandleInterval, now: number): number {
  const cutoff = now - candleIntervalDurationMs(interval);
  let count = candles.length;
  while (count && candles[count - 1].openTime > cutoff) count--;
  return count;
}

/** Leave at least one real closed bar to play after the random starting point. */
export function randomReplayIndex(closedCount: number, random = Math.random): number {
  return closedCount < 2 ? -1 : Math.floor(random() * (closedCount - 1));
}

/** Navigate by observed opening dates in the display zone. Work on dates, not
 * fixed-hour offsets, across DST changes. Only inspect timestamps when seeking. */
function calendarPosition(candles: readonly Candle[], position: number, direction: -1 | 1,
  unit: "day" | "week" | "month", zone: string): number {
  const clock = chartWallClock(zone);
  function period(index: number): number {
    const { date } = clock.fields(candles[index].openTime);
    const [year, month, day] = date.split("-").map(Number);
    if (unit === "month") return year * 12 + month - 1;
    const ordinal = Date.UTC(year, month - 1, day) / 86_400_000;
    return unit === "week" ? Math.floor((ordinal + 3) / 7) : ordinal; // Monday starts the week.
  }
  function first(target: number, lo: number, hi: number): number {
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (period(mid) < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  const current = period(position - 1);
  if (direction > 0) return Math.min(first(current + 1, position, candles.length) + 1, candles.length);
  const before = first(current, 0, position - 1) - 1;
  return before < 0 ? 1 : first(period(before), 0, before) + 1;
}

/** The live navigation replaces repaired bars. A snapshot of its references
 * therefore survives live repairs, appends and pagination without a deep copy. */
export class ReplaySeries {
  readonly startPosition: number;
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
    this.startPosition = index + 1;
    this.view = this.createView(this.startPosition, count);
  }

  get navigation(): ChartNavigation { return this.view; }
  get length(): number { return this.snapshot.length; }
  get position(): number { return this.view.candles.length; }

  /** Manual controls share the selected increment. The timer still reveals one bar per tick. */
  step(direction: -1 | 1, increment: string, zone: string): void {
    if (increment === "day" || increment === "week" || increment === "month") {
      this.move(calendarPosition(this.snapshot, this.position, direction, increment, zone));
    } else {
      const count = Number(increment);
      if (Number.isSafeInteger(count) && count > 0) this.move(this.position + direction * count);
    }
  }

  private createView(end: number, count: number): ChartNavigation {
    const view = new ChartNavigation({
      candles: this.snapshot.slice(0, end), nextBefore: 0, historyComplete: false,
    }, {
      futureRatio: DEFAULT_FUTURE_RATIO,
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
