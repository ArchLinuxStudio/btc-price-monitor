// Pre-migration exchange behavior for deterministic fixtures only. The real
// loader still handles cache coverage, metadata evidence and rate limits.
import type { FetchImpl } from "./price-feed-types.js";
import { CANDLE_HISTORY_LIMIT, CandleHistoryError, SOURCE_LABELS, candleBucketStart,
  intervalConfig, usesEndCursor } from "../../src/candle-intervals.js";
import type { HistoryStore } from "../../src/candle-history-store.js";
import {
  createCandleHistoryLoader as createLoader, fetchRecentCandleHistory as recentHistory,
  type FetchCandleHistoryOptions as Options, type CandleHistoryPage, type HistoryTransport, type Candle,
} from "../../src/candle-history.js";
import { resolveTarget } from "../../src/candle-native-history.js";
import { aggregateCandles, normalizeCandles } from "./candle-payloads.js";
import { bitgetPageSize, fetchHistoryLowerBound, fetchJson, requestUrl, requestWindow, resolveFetch } from "./candle-requests.js";

export * from "../../src/candle-intervals.js";
export { parseBitgetCandles } from "./candle-payloads.js";
export { bitgetCandlesUrl } from "./candle-requests.js";

// Keep the initial snapshot and live refresh small. A backward scan can
// cover more time per round trip within each venue's endpoint limits.
const OLDER_PAGE_ROWS = { coinbase: 300, bybit: 1_000, gate: 1_000, okx: 300, bitget: 100 };

export interface FetchCandleHistoryOptions extends Options {
  fetchImpl?: FetchImpl | null;
}

export interface FetchCandleHistoryPageOptions extends FetchCandleHistoryOptions {
  /** Exclusive candle open time, in milliseconds, for an older history page. */
  before?: number;
}

async function fetchHistoryPageDetails({
  product,
  marketSource,
  interval,
  fetchImpl,
  now = () => Date.now(),
  signal,
  before,
}: FetchCandleHistoryPageOptions, recent = false, limit = CANDLE_HISTORY_LIMIT): Promise<{ page: CandleHistoryPage; allRowsValid: boolean }> {
  const target = resolveTarget(product, marketSource);
  if (target.source === "eastmoney") throw new Error("Eastmoney uses only the native history transport");
  const config = intervalConfig(interval);
  if (config[target.source] === null) {
    throw new CandleHistoryError("invalid-interval", `${SOURCE_LABELS[target.source]} 暂不支持 ${config.label} K 线`);
  }
  const sourceDuration = target.source === "coinbase" ? config.coinbase! * 1_000 : config.durationMs;
  const aggregate = sourceDuration < config.durationMs;
  const capacity = Math.floor(limit / (config.durationMs / sourceDuration));
  const window = requestWindow(now, interval, capacity, before, aggregate);
  const payload = await fetchJson(requestUrl(target, config, window, recent, limit), resolveFetch(fetchImpl), signal);
  // End-only queries skip gaps such as a weekend market close in a single request.
  const endOnly = usesEndCursor(target.source);
  const normalized = normalizeCandles(target.source, payload, target.symbol, interval,
    endOnly ? { startAt: 0, endAt: window.endAt } : window, limit);
  const page: CandleHistoryPage = { candles: normalized.candles, nextBefore: window.startAt };
  if (aggregate) {
    if (!normalized.allRowsValid || page.candles.some((row) => row.openTime % sourceDuration !== 0)) {
      throw new CandleHistoryError("malformed-response", "聚合 K 线的原始数据无效");
    }
    return { page: { ...page, capacity, candles: aggregateCandles(page.candles, interval) }, allRowsValid: true };
  }
  if (interval === "1w" && page.candles.some((row) => row.openTime !== candleBucketStart(row.openTime, interval))) {
    throw new CandleHistoryError("malformed-response", "交易所周 K 线未按 UTC 周一开盘");
  }
  if (endOnly) {
    const list = target.source === "bybit"
      ? (payload as { result: { list: unknown[] } }).result.list
      : (payload as { data: unknown[] }).data;
    if (list.length === 0) {
      page.nextBefore = 0;
      return { page: { ...page, historyComplete: !recent }, allRowsValid: true };
    }
    if (page.candles.length === 0) {
      throw new CandleHistoryError("malformed-response", "K 线响应没有请求边界内的数据");
    }
    page.nextBefore = page.candles[0].openTime;
  }
  return {
    page: target.source === "bitget" ? { ...page, capacity: bitgetPageSize(interval) }
      : capacity === CANDLE_HISTORY_LIMIT ? page : { ...page, capacity },
    allRowsValid: normalized.allRowsValid,
  };
}

export async function fetchCandleHistoryPage(options: FetchCandleHistoryPageOptions): Promise<CandleHistoryPage> {
  return (await fetchHistoryPageDetails(options)).page;
}

function reference(options: FetchCandleHistoryOptions): HistoryTransport {
  const frozen = { ...options, product: { ...options.product } };
  return {
    async page(_series, recent, before, signal) {
      const target = resolveTarget(frozen.product, frozen.marketSource);
      if (target.source === "eastmoney") throw new Error("Eastmoney uses only the native history transport");
      const limit = before === undefined ? CANDLE_HISTORY_LIMIT : OLDER_PAGE_ROWS[target.source];
      const result = await fetchHistoryPageDetails({ ...frozen, before, signal }, recent, limit);
      if (!result.allRowsValid) throw new CandleHistoryError("malformed-response", "K 线历史包含无效数据，请重试");
      return result.page;
    },
    async origin(_series, signal) {
      const target = resolveTarget(frozen.product, frozen.marketSource);
      return fetchHistoryLowerBound(target, resolveFetch(frozen.fetchImpl), signal);
    },
  };
}

export function createCandleHistoryLoader(options: FetchCandleHistoryOptions, store?: HistoryStore) {
  return createLoader(options, store, reference(options));
}

export async function fetchRecentCandleHistory(options: FetchCandleHistoryOptions) {
  return recentHistory(options, reference(options));
}

export async function fetchCandleHistory(options: FetchCandleHistoryOptions): Promise<Candle[]> {
  return (await fetchCandleHistoryPage(options)).candles;
}
