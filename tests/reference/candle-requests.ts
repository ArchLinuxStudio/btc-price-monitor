import type { FetchImpl } from "./price-feed-types.js";
import { abortError, isAbortError, resolveTarget } from "../../src/candle-native-history.js";
import {
  BITGET_HISTORY_LIMIT, CandleHistoryError, candleBucketStart, candleIntervalDurationMs,
  type CandleInterval, type IntervalConfig, type RequestWindow,
} from "../../src/candle-intervals.js";
import { normalizedOpenTime } from "./candle-payloads.js";
import {
  COINBASE_API_ROOT, BYBIT_API_ROOT, GATE_API_ROOT, OKX_API_ROOT, BITGET_CFD_CANDLES,
} from "./market-endpoints.js";

type CandleTarget = ReturnType<typeof resolveTarget>;

const REQUEST_TIMEOUT_MS = 8_000;

export function requestWindow(
  now: () => number,
  interval: CandleInterval,
  capacity: number,
  before: number | undefined,
  aggregate: boolean,
): RequestWindow {
  let endAt: number;
  if (before === undefined) {
    try {
      endAt = Number(now());
    } catch {
      throw new CandleHistoryError("invalid-time", "无法确定 K 线请求时间");
    }
    if (!Number.isFinite(endAt) || endAt <= 0) {
      throw new CandleHistoryError("invalid-time", "无法确定 K 线请求时间");
    }
    endAt = Math.trunc(endAt);
  } else {
    if (!Number.isSafeInteger(before) || before <= 0 || !Number.isFinite(new Date(before).getTime())) {
      throw new CandleHistoryError("invalid-time", "K 线历史分页时间无效");
    }
    // Providers may include their end boundary; the next page must not repeat it.
    // Aggregate history starts and ends on complete chart buckets. An arbitrary
    // older cursor must not turn part of a past bucket into a finished candle.
    endAt = (aggregate ? candleBucketStart(before, interval) : before) - 1;
  }
  if (!Number.isSafeInteger(endAt) || !Number.isFinite(new Date(endAt).getTime())) {
    throw new CandleHistoryError("invalid-time", "K 线请求时间超出支持范围");
  }
  const currentBucketStart = candleBucketStart(endAt, interval);
  const rawStartAt = currentBucketStart - ((capacity - 1) * candleIntervalDurationMs(interval));
  if (!Number.isSafeInteger(rawStartAt) || (before === undefined && rawStartAt <= 0)) {
    throw new CandleHistoryError("invalid-time", "K 线请求时间超出支持范围");
  }
  return { startAt: Math.max(0, rawStartAt), endAt };
}

// Bitget caps daily results at 90 bars even when asked for 100. A full page
// should count as productive when the chart preloads an older date range.
export function bitgetPageSize(interval: string): number {
  return interval === "1d" ? 90 : BITGET_HISTORY_LIMIT;
}

/** CFD "buy" bars track the bid1 prices shown on the monitor. endTime is exclusive. */
export function bitgetCandlesUrl(symbol: string, interval: string, limit: number, endAt?: number): string {
  return `${BITGET_CFD_CANDLES}?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}`
    + `&side=buy&limit=${limit}` + (endAt === undefined ? "" : `&endTime=${endAt}`);
}

export function requestUrl(
  target: CandleTarget,
  config: Readonly<IntervalConfig>,
  window: RequestWindow,
  recent: boolean,
  limit: number,
): string {
  if (target.source === "bitget") {
    return bitgetCandlesUrl(target.symbol, config.bitget!, bitgetPageSize(config.bitget!), window.endAt + 1);
  }
  if (target.source === "okx") {
    // OKX's after is exclusive; do not use 1D (UTC+8) or adjusted stock prices.
    return `${OKX_API_ROOT}/${recent ? "candles" : "history-candles"}`
      + `?instId=${encodeURIComponent(target.symbol)}&bar=${config.okx}`
      + `&after=${window.endAt + 1}&limit=${limit}`;
  }
  if (target.source === "coinbase") {
    return `${COINBASE_API_ROOT}/${encodeURIComponent(target.symbol)}/candles`
      + `?granularity=${config.coinbase}`
      + `&start=${encodeURIComponent(new Date(window.startAt).toISOString())}`
      + `&end=${encodeURIComponent(new Date(window.endAt).toISOString())}`;
  }
  if (target.source === "bybit") {
    return `${BYBIT_API_ROOT}/kline?category=linear`
      + `&symbol=${encodeURIComponent(target.symbol)}`
      + `&interval=${config.bybit}`
      + `&end=${window.endAt}`
      + `&limit=${limit}`;
  }
  return `${GATE_API_ROOT}/candlesticks?contract=${encodeURIComponent(target.symbol)}`
    + `&interval=${config.gate}`
    + `&from=${Math.floor(window.startAt / 1_000)}`
    + `&to=${Math.floor(window.endAt / 1_000)}`;
}

export function resolveFetch(fetchImpl: FetchImpl | null | undefined): FetchImpl {
  if (typeof fetchImpl !== "function") {
    throw new CandleHistoryError("fetch-unavailable", "当前环境无法请求 K 线数据");
  }
  return fetchImpl;
}

export async function fetchJson(
  url: string,
  fetcher: FetchImpl,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  if (signal?.aborted) throw abortError();

  const controller = new AbortController();
  let timedOut = false;
  const forwardAbort = (): void => controller.abort();
  signal?.addEventListener("abort", forwardAbort, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetcher(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (controller.signal.aborted) throw abortError();
    if (!response || typeof response !== "object" || typeof response.json !== "function") {
      throw new CandleHistoryError("malformed-response", "K 线 HTTP 响应格式无效");
    }
    if (!response.ok) {
      const status = Number.isFinite(response.status) ? response.status as number : null;
      throw new CandleHistoryError("http", `K 线请求失败${status === null ? "" : ` (${status})`}`, status);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new CandleHistoryError("malformed-response", "K 线响应不是有效 JSON");
    }
    if (controller.signal.aborted) throw abortError();
    return payload;
  } catch (error) {
    if (signal?.aborted) throw abortError();
    if (timedOut) {
      throw new CandleHistoryError("timeout", "K 线请求超时");
    }
    if (isAbortError(error)) throw error;
    if (error instanceof CandleHistoryError) throw error;
    throw new CandleHistoryError("network", "无法连接 K 线数据源");
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", forwardAbort);
  }
}

function metadataTime(value: unknown, multiplier: number): number | null {
  if ((typeof value !== "number" && typeof value !== "string") || value === "") return null;
  return normalizedOpenTime(value, multiplier);
}

export async function fetchHistoryLowerBound(
  target: CandleTarget,
  fetcher: FetchImpl,
  signal: AbortSignal | undefined,
): Promise<number | null> {
  if (target.source === "coinbase") {
    const root = `${COINBASE_API_ROOT}/${encodeURIComponent(target.symbol)}/trades`;
    const payload = await fetchJson(`${root}?after=2&limit=1`, fetcher, signal);
    if (!Array.isArray(payload) || payload.length !== 1) return null;
    const trade = payload[0] as Record<string, unknown> | null;
    if (!trade || typeof trade !== "object" || trade.trade_id !== 1 || typeof trade.time !== "string"
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(trade.time)) return null;
    const time = Date.parse(trade.time);
    if (!Number.isSafeInteger(time) || time <= 0) return null;
    const earlier = await fetchJson(`${root}?after=1&limit=1`, fetcher, signal);
    return Array.isArray(earlier) && earlier.length === 0 ? time : null;
  }
  if (target.source === "gate") {
    const payload = await fetchJson(`${GATE_API_ROOT}/contracts/${encodeURIComponent(target.symbol)}`, fetcher, signal);
    if (!payload || typeof payload !== "object") return null;
    const contract = payload as Record<string, unknown>;
    return contract.name === target.symbol ? metadataTime(contract.create_time, 1_000) : null;
  }
  return null;
}
