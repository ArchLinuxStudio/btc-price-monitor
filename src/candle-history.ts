import type { MarketSource } from "./price-feed-types.js";
import { validStoredRange } from "./candle-history-validation.js";
import type { HistoryStore } from "./candle-history-store.js";
import type { Product } from "./product-model.js";
import {
  CandleHistoryError, SOURCE_LABELS, candleBucketStart, intervalConfig, usesEndCursor,
  type Candle, type CandleInterval,
} from "./candle-intervals.js";
import { abortError, isAbortError, nativeHistory, resolveTarget } from "./candle-native-history.js";

export {
  CANDLE_HISTORY_LIMIT, CANDLE_INTERVALS, CandleHistoryError, candleBucketStart, candleIntervalDurationMs,
  candleIntervalLabel, candleSourceLabel, supportedCandleIntervals,
  type Candle, type CandleHistoryErrorCode, type CandleInterval, type CandleIntervalOption,
} from "./candle-intervals.js";

export interface FetchCandleHistoryOptions {
  product: Product;
  marketSource: MarketSource | null | undefined;
  interval: CandleInterval;
  now?: () => number;
  signal?: AbortSignal;
}

export interface CandleHistoryPage {
  /** Maximum output bars for a provider-specific page size or an aggregate. */
  readonly capacity?: number;
  candles: Candle[];
  /** Exclusive older cursor; zero means that no older query remains. */
  nextBefore: number;
  /** Only true after a provider-wide query or verified lower bound proves completion. */
  readonly historyComplete?: boolean;
  /** A metadata request can be limited after the candle page has already succeeded. */
  readonly olderRetryAfterMs?: number;
  /** Local data advances the cursor without consuming a provider request. */
  readonly fromCache?: true;
}

export interface HistoryTransport {
  page(series: string, recent: boolean, before?: number, signal?: AbortSignal): Promise<CandleHistoryPage>;
  origin(series: string, signal?: AbortSignal): Promise<number | null>;
}

function selection(options: FetchCandleHistoryOptions) {
  const target = resolveTarget(options.product, options.marketSource);
  const config = intervalConfig(options.interval);
  if (config[target.source] === null) {
    throw new CandleHistoryError("invalid-interval", `${SOURCE_LABELS[target.source]} 暂不支持 ${config.label} K 线`);
  }
  const series = JSON.stringify([target.source, target.symbol, options.product.id, options.interval]);
  return { source: target.source, series };
}

/** Refresh real recent OHLC without probing or changing the older-history origin. */
export async function fetchRecentCandleHistory(
  options: FetchCandleHistoryOptions, transport: HistoryTransport = nativeHistory(),
): Promise<CandleHistoryPage> {
  return transport.page(selection(options).series, true, undefined, options.signal);
}

/** Recheck disk data before allowing it to advance the exclusive history cursor. */
async function cachedPage(
  store: HistoryStore, series: string, before: number, closedBefore: number,
): Promise<CandleHistoryPage | undefined> {
  try {
    const range = await store.read(series, before);
    if (!validStoredRange(range) || range.series !== series
      || range.before < before || range.before > closedBefore || range.nextBefore >= before) return;
    const candles = range.before === before ? range.candles : range.candles.filter(row => row.openTime < before);
    // The current snapshot may have moved the cursor partway into this range.
    // Do not reuse an origin flag, retry delay or candles from the newer snapshot.
    return { candles, nextBefore: range.nextBefore, fromCache: true };
  } catch {
    return undefined;
  }
}

async function saveClosedCandles(
  store: HistoryStore, series: string, page: CandleHistoryPage, before: number | undefined, closedBefore: number,
): Promise<void> {
  // On an initial snapshot only the prefix before the last observed candle
  // is known to be closed. A later live update must never be replayed from disk.
  const end = Math.min(before ?? page.candles.at(-1)?.openTime ?? 0, closedBefore);
  const candles = page.candles.filter(candle => candle.openTime < end);
  if (!candles.length) return;
  await store.write({ series, candles, before: end, nextBefore: candles[0].openTime, savedAt: Date.now() });
}

/** Reuses one lazy origin probe for a frozen chart selection and interval. */
export function createCandleHistoryLoader(
  options: FetchCandleHistoryOptions, store?: HistoryStore, transport: HistoryTransport = nativeHistory(),
): (
  before?: number,
  signal?: AbortSignal,
) => Promise<CandleHistoryPage> {
  const frozen = { ...options, product: { ...options.product } };
  const { source, series } = selection(frozen);
  let lowerBound: Promise<number | null> | null = null;
  let contradicted = false;
  let oldestObserved = Number.POSITIVE_INFINITY;
  let pendingCooldownMs: number | undefined;
  return async (before, signal = frozen.signal) => {
    if (signal?.aborted) throw abortError();
    let closedBefore = 0;
    if (store) {
      try {
        const now = (frozen.now ?? Date.now)();
        if (Number.isSafeInteger(now)) closedBefore = candleBucketStart(now, frozen.interval);
      } catch { /* The request path handles invalid clocks. Disable caching for this page. */ }
    }
    let page: CandleHistoryPage | undefined;
    if (store && before !== undefined && before > 0 && before <= closedBefore
      && candleBucketStart(before, frozen.interval) === before) {
      page = await cachedPage(store, series, before, closedBefore);
      if (signal?.aborted) throw abortError();
    }
    if (!page) {
      page = await transport.page(series, false, before, signal);
      if (signal?.aborted) throw abortError();
      if (store) {
        void saveClosedCandles(store, series, page, before, closedBefore).catch(() => { /* Optional cache. */ });
      }
    }
    oldestObserved = Math.min(oldestObserved, page.candles[0]?.openTime ?? Number.POSITIVE_INFINITY);
    if (usesEndCursor(source) || contradicted) return page;
    // Deliver every nonempty page immediately, even in a sparse interval.
    // Only an empty range needs an origin probe; cached proof still applies
    // to later pages, and probe failures never discard candle data.
    if (lowerBound === null && page.candles.length === 0) {
      lowerBound = transport.origin(series, signal).catch((error: unknown) => {
        if (signal?.aborted || isAbortError(error)) throw error;
        if (error instanceof CandleHistoryError && (error.status === 429 || error.status === 403)) {
          pendingCooldownMs = error.status === 429 ? 60_000 : 600_000;
        }
        return null;
      });
    }
    if (lowerBound === null) return page;
    const origin = await lowerBound;
    if (signal?.aborted) throw abortError();
    if (origin === null) {
      if (pendingCooldownMs === undefined) return page;
      const olderRetryAfterMs = pendingCooldownMs;
      pendingCooldownMs = undefined;
      return { ...page, olderRetryAfterMs };
    }
    const bucket = candleBucketStart(origin, frozen.interval);
    // Metadata cannot supersede older candles already observed in any page.
    // Future/invalid clocks also cannot prove an origin.
    let currentTime = Number.NaN;
    try { currentTime = Number((frozen.now ?? Date.now)()); } catch { /* Keep the page. */ }
    if (!Number.isSafeInteger(currentTime) || origin > currentTime || oldestObserved < bucket) {
      contradicted = true;
      return page;
    }
    return page.nextBefore <= bucket ? { ...page, historyComplete: true } : page;
  };
}
