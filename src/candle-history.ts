import type { FetchImpl, MarketSource } from "./price-feed.js";
import { getBitgetSymbol, getOkxSymbol, type Product } from "./watchlist.js";

export type CandleInterval = keyof typeof INTERVAL_CONFIG;

export interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Exchange-reported quantity for this candle, in its venue's native unit. */
  volume?: number;
}

export interface CandleIntervalOption {
  value: CandleInterval;
  label: string;
}

export const CANDLE_HISTORY_LIMIT = 240;
const BITGET_HISTORY_LIMIT = 100;

export type CandleHistoryErrorCode =
  | "unsupported-source"
  | "invalid-product"
  | "missing-symbol"
  | "invalid-interval"
  | "invalid-time"
  | "fetch-unavailable"
  | "http"
  | "provider"
  | "malformed-response"
  | "timeout"
  | "network";

export class CandleHistoryError extends Error {
  readonly code: CandleHistoryErrorCode;
  readonly status: number | null;

  constructor(code: CandleHistoryErrorCode, message: string, status: number | null = null) {
    super(message);
    this.name = "CandleHistoryError";
    this.code = code;
    this.status = status;
  }
}

export interface FetchCandleHistoryOptions {
  product: Product;
  marketSource: MarketSource | null | undefined;
  interval: CandleInterval;
  fetchImpl?: FetchImpl | null;
  now?: () => number;
  signal?: AbortSignal;
}

export interface FetchCandleHistoryPageOptions extends FetchCandleHistoryOptions {
  /** Exclusive candle open time, in milliseconds, for an older history page. */
  before?: number;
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
}

type CandleSource = "coinbase" | "bybit" | "gate" | "okx" | "bitget";

interface IntervalConfig {
  label: string;
  durationMs: number;
  coinbase: number | null;
  bybit: string | null;
  gate: string | null;
  okx: string | null;
  bitget: string | null;
}

interface CandleTarget {
  source: CandleSource;
  symbol: string;
}

interface RequestWindow {
  startAt: number;
  endAt: number;
}

const REQUEST_TIMEOUT_MS = 8_000;
const COINBASE_API_ROOT = "https://api.exchange.coinbase.com/products";
const BYBIT_API_ROOT = "https://api.bybit.com/v5/market";
const GATE_API_ROOT = "https://api.gateio.ws/api/v4/futures/usdt";
const OKX_API_ROOT = "https://www.okx.com/api/v5/market";
const BITGET_CFD_CANDLES = "https://api.bitget.com/api/v3/cfd/market/history-candlestick";

// Coinbase values identify the exchange candle granularity in seconds. A smaller
// granularity than the display period means that this same-source series is aggregated.
const INTERVAL_CONFIG = {
  "1m": { label: "1分", durationMs: 60_000, coinbase: 60, bybit: "1", gate: "1m", okx: "1m", bitget: "1m" },
  "3m": { label: "3分", durationMs: 180_000, coinbase: null, bybit: "3", gate: null, okx: "3m", bitget: null },
  "5m": { label: "5分", durationMs: 300_000, coinbase: 300, bybit: "5", gate: "5m", okx: "5m", bitget: null },
  "15m": { label: "15分", durationMs: 900_000, coinbase: 900, bybit: "15", gate: "15m", okx: "15m", bitget: "15m" },
  "30m": { label: "30分", durationMs: 1_800_000, coinbase: 900, bybit: "30", gate: "30m", okx: "30m", bitget: null },
  "1h": { label: "1小时", durationMs: 3_600_000, coinbase: 3600, bybit: "60", gate: "1h", okx: "1H", bitget: "1h" },
  "2h": { label: "2小时", durationMs: 7_200_000, coinbase: null, bybit: "120", gate: null, okx: "2H", bitget: null },
  "4h": { label: "4小时", durationMs: 14_400_000, coinbase: 3600, bybit: "240", gate: "4h", okx: "4H", bitget: "4h" },
  "6h": { label: "6小时", durationMs: 21_600_000, coinbase: 21600, bybit: "360", gate: null, okx: "6Hutc", bitget: null },
  "8h": { label: "8小时", durationMs: 28_800_000, coinbase: null, bybit: null, gate: "8h", okx: null, bitget: null },
  "12h": { label: "12小时", durationMs: 43_200_000, coinbase: null, bybit: "720", gate: null, okx: "12Hutc", bitget: null },
  "1d": { label: "1天", durationMs: 86_400_000, coinbase: 86400, bybit: "D", gate: "1d", okx: "1Dutc", bitget: "1d" },
  "1w": { label: "1周", durationMs: 604_800_000, coinbase: 86400, bybit: "W", gate: "1w", okx: "1Wutc", bitget: null },
} as const satisfies Record<string, IntervalConfig>;

export const CANDLE_INTERVALS: readonly Readonly<CandleIntervalOption>[] = Object.freeze(
  (Object.keys(INTERVAL_CONFIG) as CandleInterval[]).map((value) =>
    Object.freeze({ value, label: INTERVAL_CONFIG[value].label })),
);

const SOURCE_LABELS: Readonly<Record<CandleSource, string>> = Object.freeze({
  coinbase: "Coinbase",
  bybit: "Bybit",
  gate: "Gate",
  okx: "OKX",
  bitget: "Bitget",
});

function intervalConfig(interval: CandleInterval): Readonly<IntervalConfig> {
  const config = INTERVAL_CONFIG[interval];
  if (!Object.prototype.hasOwnProperty.call(INTERVAL_CONFIG, interval)) {
    throw new CandleHistoryError("invalid-interval", "不支持的 K 线周期");
  }
  return config;
}

export function candleIntervalLabel(interval: CandleInterval): string {
  return intervalConfig(interval).label;
}

export function candleIntervalDurationMs(interval: CandleInterval): number {
  return intervalConfig(interval).durationMs;
}

export function candleBucketStart(timestamp: number, interval: CandleInterval): number {
  // Unix epoch was a Thursday. ISO calendar weeks begin on Monday at 00:00 UTC.
  const origin = interval === "1w" ? 4 * 86_400_000 : 0;
  const duration = candleIntervalDurationMs(interval);
  return origin + Math.floor((timestamp - origin) / duration) * duration;
}

function isCandleSource(source: MarketSource | null | undefined): source is CandleSource {
  return typeof source === "string" && Object.prototype.hasOwnProperty.call(SOURCE_LABELS, source);
}

function usesEndCursor(source: CandleSource): boolean {
  return source === "bybit" || source === "okx" || source === "bitget";
}

export function supportedCandleIntervals(source: MarketSource | null | undefined): readonly Readonly<CandleIntervalOption>[] {
  if (!isCandleSource(source)) return [];
  return CANDLE_INTERVALS.filter(({ value }) => INTERVAL_CONFIG[value][source] !== null);
}

export function candleSourceLabel(source: MarketSource | null | undefined): string | null {
  return isCandleSource(source) ? SOURCE_LABELS[source] : null;
}

function resolveTarget(product: Product, marketSource: MarketSource | null | undefined): CandleTarget {
  if (!isCandleSource(marketSource)) {
    throw new CandleHistoryError(
      "unsupported-source",
      marketSource
        ? `当前数据源 ${marketSource} 暂不支持 K 线`
        : "当前报价数据源尚不可用",
    );
  }

  if (marketSource === "bitget") {
    const symbol = getBitgetSymbol(product);
    if (!symbol) throw new CandleHistoryError("missing-symbol", "缺少已验证的 Bitget 外汇 CFD 映射");
    return { source: "bitget", symbol };
  }

  if (marketSource === "okx") {
    const symbol = getOkxSymbol(product);
    if (!symbol) {
      throw new CandleHistoryError("missing-symbol", "缺少与产品类别一致的 OKX USDT 产品映射");
    }
    return { source: "okx", symbol };
  }

  if (marketSource === "coinbase") {
    const validSpot = (product.marketType === undefined || product.marketType === "spot")
      && (product.quoteCurrency === undefined || product.quoteCurrency === "USD")
      && (product.assetClass === undefined || product.assetClass === "crypto")
      && /^[A-Z0-9][A-Z0-9._-]{0,63}-USD$/.test(product.id);
    if (!validSpot) {
      throw new CandleHistoryError("invalid-product", "Coinbase K 线仅支持真实 USD 加密现货");
    }
    return { source: "coinbase", symbol: product.id };
  }

  const validPerpetual = product.marketType === "perpetual"
    && product.quoteCurrency === "USDT"
    && product.assetClass === "equity"
    && /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-PERP$/.test(product.id);
  if (!validPerpetual) {
    throw new CandleHistoryError("invalid-product", "该数据源仅支持已验证的股票相关 USDT 永续合约");
  }

  if (marketSource === "bybit") {
    const symbol = typeof product.bybitSymbol === "string"
      ? product.bybitSymbol.trim().toUpperCase()
      : "";
    if (!/^[A-Z0-9]{2,80}USDT$/.test(symbol)) {
      throw new CandleHistoryError("missing-symbol", "缺少已验证的 Bybit 合约映射");
    }
    return { source: "bybit", symbol };
  }

  const symbol = typeof product.gateSymbol === "string"
    ? product.gateSymbol.trim().toUpperCase()
    : "";
  const ticker = product.id.slice(0, -"-USDT-PERP".length);
  if (!/^[A-Z0-9]{1,80}_USDT$/.test(symbol) || symbol !== `${ticker}_USDT`) {
    throw new CandleHistoryError("missing-symbol", "缺少已验证的 Gate 合约映射");
  }
  return { source: "gate", symbol };
}

function requestWindow(
  now: () => number,
  interval: CandleInterval,
  capacity: number,
  before: number | undefined,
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
    endAt = (capacity < CANDLE_HISTORY_LIMIT ? candleBucketStart(before, interval) : before) - 1;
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
function bitgetPageSize(interval: string): number {
  return interval === "1d" ? 90 : BITGET_HISTORY_LIMIT;
}

/** CFD "buy" bars track the bid1 prices shown on the monitor. endTime is exclusive. */
export function bitgetCandlesUrl(symbol: string, interval: string, limit: number, endAt?: number): string {
  return `${BITGET_CFD_CANDLES}?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}`
    + `&side=buy&limit=${limit}` + (endAt === undefined ? "" : `&endTime=${endAt}`);
}

function requestUrl(
  target: CandleTarget,
  config: Readonly<IntervalConfig>,
  window: RequestWindow,
  recent: boolean,
): string {
  if (target.source === "bitget") {
    return bitgetCandlesUrl(target.symbol, config.bitget!, bitgetPageSize(config.bitget!), window.endAt + 1);
  }
  if (target.source === "okx") {
    // OKX's after is exclusive; do not use 1D (UTC+8) or adjusted stock prices.
    return `${OKX_API_ROOT}/${recent ? "candles" : "history-candles"}`
      + `?instId=${encodeURIComponent(target.symbol)}&bar=${config.okx}`
      + `&after=${window.endAt + 1}&limit=${CANDLE_HISTORY_LIMIT}`;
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
      + `&limit=${CANDLE_HISTORY_LIMIT}`;
  }
  return `${GATE_API_ROOT}/candlesticks?contract=${encodeURIComponent(target.symbol)}`
    + `&interval=${config.gate}`
    + `&from=${Math.floor(window.startAt / 1_000)}`
    + `&to=${Math.floor(window.endAt / 1_000)}`;
}

function finiteNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizedOpenTime(value: unknown, multiplier: number): number | null {
  const number = finiteNumber(value);
  if (number === null || number <= 0) return null;
  const openTime = Math.trunc(number * multiplier);
  return Number.isSafeInteger(openTime) && openTime > 0 ? openTime : null;
}

function parseCandle(
  openTimeValue: unknown,
  multiplier: number,
  openValue: unknown,
  highValue: unknown,
  lowValue: unknown,
  closeValue: unknown,
  volumeValue: unknown,
): Candle | null {
  const openTime = normalizedOpenTime(openTimeValue, multiplier);
  const open = finiteNumber(openValue);
  const high = finiteNumber(highValue);
  const low = finiteNumber(lowValue);
  const close = finiteNumber(closeValue);
  if (
    openTime === null
    || open === null
    || high === null
    || low === null
    || close === null
    || open <= 0
    || high <= 0
    || low <= 0
    || close <= 0
    || high < low
    || high < Math.max(open, close)
    || low > Math.min(open, close)
  ) return null;
  const candle: Candle = { openTime, open, high, low, close };
  if (typeof volumeValue === "number" || (typeof volumeValue === "string" && volumeValue.trim() !== "")) {
    const volume = Number(volumeValue);
    if (Number.isFinite(volume) && volume >= 0) candle.volume = volume;
  }
  return candle;
}

function parseCoinbasePayload(payload: unknown): Candle[] {
  if (!Array.isArray(payload)) {
    throw new CandleHistoryError("malformed-response", "Coinbase K 线响应格式无效");
  }
  return payload.map((row) => (
    Array.isArray(row)
      ? parseCandle(row[0], 1_000, row[3], row[2], row[1], row[4], row[5])
      : null
  )).filter((candle): candle is Candle => candle !== null);
}

function parseBybitPayload(payload: unknown, expectedSymbol: string): Candle[] {
  if (!payload || typeof payload !== "object") {
    throw new CandleHistoryError("malformed-response", "Bybit K 线响应格式无效");
  }
  const value = payload as Record<string, unknown>;
  if (value.retCode !== 0) {
    throw new CandleHistoryError("provider", "Bybit 拒绝了 K 线请求");
  }
  const result = value.result;
  if (!result || typeof result !== "object") {
    throw new CandleHistoryError("malformed-response", "Bybit K 线响应格式无效");
  }
  const resultRecord = result as Record<string, unknown>;
  if (
    typeof resultRecord.symbol === "string"
    && resultRecord.symbol !== expectedSymbol
  ) {
    throw new CandleHistoryError("malformed-response", "Bybit K 线响应标的与请求不一致");
  }
  if (!Array.isArray(resultRecord.list)) {
    throw new CandleHistoryError("malformed-response", "Bybit K 线响应格式无效");
  }
  return resultRecord.list.map((row) => (
    Array.isArray(row)
      ? parseCandle(row[0], 1, row[1], row[2], row[3], row[4], row[5])
      : null
  )).filter((candle): candle is Candle => candle !== null);
}

function parseGatePayload(payload: unknown): Candle[] {
  if (!Array.isArray(payload)) {
    throw new CandleHistoryError("malformed-response", "Gate K 线响应格式无效");
  }
  return payload.map((row) => {
    if (!row || typeof row !== "object") return null;
    const candle = row as Record<string, unknown>;
    return parseCandle(candle.t, 1_000, candle.o, candle.h, candle.l, candle.c, candle.v);
  }).filter((candle): candle is Candle => candle !== null);
}

function parseOkxPayload(payload: unknown): Candle[] {
  if (!payload || typeof payload !== "object") {
    throw new CandleHistoryError("malformed-response", "OKX K 线响应格式无效");
  }
  const value = payload as Record<string, unknown>;
  if (value.code === "50011" || value.code === "50040") {
    throw new CandleHistoryError("http", "OKX K 线请求过于频繁，请稍后重试", 429);
  }
  if (value.code !== "0") throw new CandleHistoryError("provider", "OKX 拒绝了 K 线请求");
  if (!Array.isArray(value.data)) {
    throw new CandleHistoryError("malformed-response", "OKX K 线响应格式无效");
  }
  return value.data.map((row) => {
    if (!Array.isArray(row) || row.length !== 9
      || typeof row[0] !== "string" || !/^\d+$/.test(row[0])
      || !Number.isSafeInteger(Number(row[0]))
      || !row.slice(1, 8).every((entry: unknown) => typeof entry === "string"
        && entry.trim() !== "" && Number.isFinite(Number(entry)) && Number(entry) >= 0)
      || (row[8] !== "0" && row[8] !== "1")) return null;
    return parseCandle(row[0], 1, row[1], row[2], row[3], row[4], row[5]);
  }).filter((candle): candle is Candle => candle !== null);
}

/** Strict five-field bid OHLC. The CFD endpoint supplies no traded volume. */
export function parseBitgetCandles(payload: unknown, interval: CandleInterval): Candle[] {
  const malformed = () => new CandleHistoryError("malformed-response", "Bitget 外汇 K 线响应格式无效");
  if (!payload || typeof payload !== "object") throw malformed();
  const value = payload as Record<string, unknown>;
  if (value.code === "429" || value.code === "25004") {
    throw new CandleHistoryError("http", "Bitget K 线请求过于频繁，请稍后重试", 429);
  }
  if (value.code !== "00000") throw new CandleHistoryError("provider", "Bitget 拒绝了 K 线请求");
  if (!Array.isArray(value.data) || value.data.length > BITGET_HISTORY_LIMIT) throw malformed();
  return value.data.map((row) => {
    if (!Array.isArray(row) || row.length !== 5 || typeof row[0] !== "string" || !/^\d+$/.test(row[0])
      || !row.slice(1).every((price: unknown) => typeof price === "string" && /^\d+(?:\.\d+)?$/.test(price))) {
      throw malformed();
    }
    const candle = parseCandle(row[0], 1, row[1], row[2], row[3], row[4], undefined);
    if (!candle || candle.openTime !== candleBucketStart(candle.openTime, interval)) throw malformed();
    return candle;
  });
}

function normalizeCandles(
  source: CandleSource,
  payload: unknown,
  expectedSymbol: string,
  interval: CandleInterval,
  window: RequestWindow,
): { candles: Candle[]; allRowsValid: boolean } {
  const rawLength = source === "bybit"
    ? (payload as { result?: { list?: unknown } } | null)?.result?.list
    : source === "okx" || source === "bitget" ? (payload as { data?: unknown } | null)?.data : payload;
  const rows = Array.isArray(rawLength) ? rawLength.length : 0;
  let parsed: Candle[];
  switch (source) {
    case "coinbase": parsed = parseCoinbasePayload(payload); break;
    case "bybit": parsed = parseBybitPayload(payload, expectedSymbol); break;
    case "gate": parsed = parseGatePayload(payload); break;
    case "okx": parsed = parseOkxPayload(payload); break;
    case "bitget": parsed = parseBitgetCandles(payload, interval); break;
  }
  if (rows > 0 && parsed.length === 0) {
    throw new CandleHistoryError("malformed-response", "K 线响应中没有有效数据");
  }

  const seen = new Set<number>();
  const normalized: Candle[] = [];
  for (const candle of parsed) {
    if (
      candle.openTime < window.startAt
      || candle.openTime > window.endAt
      || seen.has(candle.openTime)
    ) continue;
    seen.add(candle.openTime);
    normalized.push(candle);
  }
  normalized.sort((left, right) => left.openTime - right.openTime);
  return { candles: normalized.slice(-CANDLE_HISTORY_LIMIT), allRowsValid: parsed.length === rows };
}

/** Input is sorted and deduplicated. Coinbase omits trade-free source intervals. */
function aggregateCandles(rows: readonly Candle[], interval: CandleInterval): Candle[] {
  const candles: Candle[] = [];
  for (const row of rows) {
    const openTime = candleBucketStart(row.openTime, interval);
    const last = candles.at(-1);
    if (last && last.openTime === openTime) {
      last.high = Math.max(last.high, row.high);
      last.low = Math.min(last.low, row.low);
      last.close = row.close;
      const volume = (last.volume ?? NaN) + (row.volume ?? NaN);
      if (Number.isFinite(volume)) last.volume = volume;
      else delete last.volume;
    } else {
      candles.push({ ...row, openTime });
    }
  }
  return candles;
}

function abortError(): Error {
  if (typeof DOMException === "function") {
    return new DOMException("The operation was aborted", "AbortError");
  }
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function resolveFetch(fetchImpl: FetchImpl | null | undefined): FetchImpl {
  if (fetchImpl !== undefined) {
    if (typeof fetchImpl !== "function") {
      throw new CandleHistoryError("fetch-unavailable", "当前环境无法请求 K 线数据");
    }
    return fetchImpl;
  }
  if (typeof globalThis.fetch !== "function") {
    throw new CandleHistoryError("fetch-unavailable", "当前环境无法请求 K 线数据");
  }
  return globalThis.fetch.bind(globalThis) as FetchImpl;
}

async function fetchJson(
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

async function fetchHistoryPageDetails({
  product,
  marketSource,
  interval,
  fetchImpl,
  now = () => Date.now(),
  signal,
  before,
}: FetchCandleHistoryPageOptions, recent = false): Promise<{ page: CandleHistoryPage; allRowsValid: boolean }> {
  const target = resolveTarget(product, marketSource);
  const config = intervalConfig(interval);
  if (config[target.source] === null) {
    throw new CandleHistoryError("invalid-interval", `${SOURCE_LABELS[target.source]} 暂不支持 ${config.label} K 线`);
  }
  const sourceDuration = target.source === "coinbase" ? config.coinbase! * 1_000 : config.durationMs;
  const capacity = Math.floor(CANDLE_HISTORY_LIMIT / (config.durationMs / sourceDuration));
  const window = requestWindow(now, interval, capacity, before);
  const payload = await fetchJson(requestUrl(target, config, window, recent), resolveFetch(fetchImpl), signal);
  // End-only queries skip gaps such as a weekend market close in a single request.
  const endOnly = usesEndCursor(target.source);
  const normalized = normalizeCandles(target.source, payload, target.symbol, interval,
    endOnly ? { startAt: 0, endAt: window.endAt } : window);
  const page: CandleHistoryPage = { candles: normalized.candles, nextBefore: window.startAt };
  if (capacity < CANDLE_HISTORY_LIMIT) {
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
    page: target.source === "bitget" ? { ...page, capacity: bitgetPageSize(interval) } : page,
    allRowsValid: normalized.allRowsValid,
  };
}

export async function fetchCandleHistoryPage(options: FetchCandleHistoryPageOptions): Promise<CandleHistoryPage> {
  return (await fetchHistoryPageDetails(options)).page;
}

/** Refresh real recent OHLC without probing or changing the older-history origin. */
export async function fetchRecentCandleHistory(options: FetchCandleHistoryOptions): Promise<CandleHistoryPage> {
  const { page, allRowsValid } = await fetchHistoryPageDetails(options, true);
  if (!allRowsValid) {
    throw new CandleHistoryError("malformed-response", "最新 K 线包含无效数据，请重试");
  }
  return page;
}

function metadataTime(value: unknown, multiplier: number): number | null {
  if ((typeof value !== "number" && typeof value !== "string") || value === "") return null;
  return normalizedOpenTime(value, multiplier);
}

async function fetchHistoryLowerBound(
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

/** Reuses one lazy origin probe for a frozen chart selection and interval. */
export function createCandleHistoryLoader(options: FetchCandleHistoryOptions): (
  before?: number,
  signal?: AbortSignal,
) => Promise<CandleHistoryPage> {
  const frozen = { ...options, product: { ...options.product } };
  const target = resolveTarget(frozen.product, frozen.marketSource);
  intervalConfig(frozen.interval);
  let lowerBound: Promise<number | null> | null = null;
  let contradicted = false;
  let oldestObserved = Number.POSITIVE_INFINITY;
  let pendingCooldownMs: number | undefined;
  return async (before, signal = frozen.signal) => {
    const { page, allRowsValid } = await fetchHistoryPageDetails({ ...frozen, before, signal });
    if (!allRowsValid) {
      throw new CandleHistoryError("malformed-response", "K 线历史包含无效数据，请重试");
    }
    oldestObserved = Math.min(oldestObserved, page.candles[0]?.openTime ?? Number.POSITIVE_INFINITY);
    if (usesEndCursor(target.source) || contradicted) return page;
    // Deliver every nonempty page immediately, even in a sparse interval.
    // Only an empty range needs an origin probe; cached proof still applies
    // to later pages, and probe failures never discard candle data.
    if (lowerBound === null && page.candles.length === 0) {
      lowerBound = fetchHistoryLowerBound(target, resolveFetch(frozen.fetchImpl), signal).catch((error: unknown) => {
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

export async function fetchCandleHistory(options: FetchCandleHistoryOptions): Promise<Candle[]> {
  return (await fetchCandleHistoryPage(options)).candles;
}
