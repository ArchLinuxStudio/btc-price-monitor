import type { CandleHistoryPage } from "./candle-history.js";
import { CandleHistoryError, candleBucketStart, candleIntervalDurationMs } from "./candle-intervals.js";
import { abortError, isAbortError } from "./candle-native-history.js";

const DAY = candleIntervalDurationMs("1d");
const WEEK = candleIntervalDurationMs("1w");

/**
 * Keep OKX weekly prices. Some historical swap weeks report inconsistent
 * quantities, so sum the same instrument's UTC daily volCcy across whole pages.
 */
export async function aggregateSwapWeeks(
  page: CandleHistoryPage, loadDays: (before?: number) => Promise<CandleHistoryPage>,
  now: number, signal: AbortSignal | undefined, recent: boolean,
): Promise<CandleHistoryPage> {
  if (!page.candles.length) return page;
  const first = page.candles[0].openTime;
  const end = page.candles[page.candles.length - 1].openTime + WEEK;
  const today = candleBucketStart(now, "1d");
  const days = new Map<number, number | undefined>();
  let before = recent || end > today ? undefined : end;
  let oldest = Infinity;
  let originKnown = false;
  let olderRetryAfterMs = page.olderRetryAfterMs;

  try {
    while (oldest > first) {
      if (signal?.aborted) throw abortError();
      const daily = await loadDays(before);
      if (signal?.aborted) throw abortError();
      for (const { openTime, volume } of daily.candles) {
        if (openTime >= (before ?? today + DAY)) continue;
        oldest = Math.min(oldest, openTime);
        days.set(openTime, volume);
      }
      if (daily.historyComplete) {
        originKnown = true;
        break;
      }
      if (!daily.candles.length || daily.nextBefore <= 0 || daily.nextBefore !== oldest
        || (before !== undefined && daily.nextBefore >= before)) break;
      before = daily.nextBefore;
    }
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw abortError();
    // A failed live repair must not replace previously verified volumes.
    if (recent) throw error;
    if (error instanceof CandleHistoryError) {
      if (error.status === 429) olderRetryAfterMs = 60_000;
      if (error.status === 403) olderRetryAfterMs = 600_000;
    }
  }

  const candles = page.candles.map(week => {
    // A listing can start mid-week. Only a proven daily origin may shorten
    // the first week. The current week includes the current day's live amount.
    const start = originKnown && week.openTime === first ? Math.max(first, oldest) : week.openTime;
    const stop = Math.min(week.openTime + WEEK, today + DAY);
    let total = 0;
    for (let time = start; time < stop; time += DAY) {
      const amount = days.get(time);
      if (amount === undefined || amount < 0) return { ...week, volume: undefined };
      total += amount;
    }
    return { ...week, volume: start < stop && Number.isFinite(total) ? total : undefined };
  });
  return olderRetryAfterMs ? { ...page, candles, olderRetryAfterMs } : { ...page, candles };
}
