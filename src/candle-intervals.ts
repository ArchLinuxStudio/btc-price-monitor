import type { MarketSource } from "./price-feed-types.js";

export type CandleInterval = keyof typeof INTERVAL_CONFIG;

export interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Venue quantity. OKX spot and perpetuals both use the underlying asset unit. */
  volume?: number;
  /** Pre-listing reference prices reported by OKX, without contract volume. */
  reference?: true;
}

export interface CandleIntervalOption {
  value: CandleInterval;
  label: string;
}

export const CANDLE_HISTORY_LIMIT = 240;
export const BITGET_HISTORY_LIMIT = 100;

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

export type CandleSource = "coinbase" | "bybit" | "gate" | "okx" | "bitget" | "eastmoney";

export interface IntervalConfig {
  label: string;
  durationMs: number;
  coinbase: number | null;
  bybit: string | null;
  gate: string | null;
  okx: string | null;
  bitget: string | null;
  eastmoney: string | null;
}

export interface RequestWindow {
  startAt: number;
  endAt: number;
}

// Coinbase values identify the exchange candle granularity in seconds. A smaller
// granularity than the display period means that this same-source series is aggregated.
const INTERVAL_CONFIG = {
  "1m": { label: "1分", durationMs: 60_000, coinbase: 60, bybit: "1", gate: "1m", okx: "1m", bitget: "1m", eastmoney: "1" },
  "3m": { label: "3分", durationMs: 180_000, coinbase: null, bybit: "3", gate: null, okx: "3m", bitget: null, eastmoney: null },
  "5m": { label: "5分", durationMs: 300_000, coinbase: 300, bybit: "5", gate: "5m", okx: "5m", bitget: null, eastmoney: "5" },
  "15m": { label: "15分", durationMs: 900_000, coinbase: 900, bybit: "15", gate: "15m", okx: "15m", bitget: "15m", eastmoney: "15" },
  "30m": { label: "30分", durationMs: 1_800_000, coinbase: 900, bybit: "30", gate: "30m", okx: "30m", bitget: null, eastmoney: "30" },
  "1h": { label: "1小时", durationMs: 3_600_000, coinbase: 3600, bybit: "60", gate: "1h", okx: "1H", bitget: "1h", eastmoney: null },
  "2h": { label: "2小时", durationMs: 7_200_000, coinbase: null, bybit: "120", gate: null, okx: "2H", bitget: null, eastmoney: null },
  "4h": { label: "4小时", durationMs: 14_400_000, coinbase: 3600, bybit: "240", gate: "4h", okx: "4H", bitget: "4h", eastmoney: null },
  "6h": { label: "6小时", durationMs: 21_600_000, coinbase: 21600, bybit: "360", gate: null, okx: "6Hutc", bitget: null, eastmoney: null },
  "8h": { label: "8小时", durationMs: 28_800_000, coinbase: null, bybit: null, gate: "8h", okx: null, bitget: null, eastmoney: null },
  "12h": { label: "12小时", durationMs: 43_200_000, coinbase: null, bybit: "720", gate: null, okx: "12Hutc", bitget: null, eastmoney: null },
  "1d": { label: "1天", durationMs: 86_400_000, coinbase: 86400, bybit: "D", gate: "1d", okx: "1Dutc", bitget: "1d", eastmoney: "101" },
  "1w": { label: "1周", durationMs: 604_800_000, coinbase: 86400, bybit: "W", gate: "1w", okx: "1Wutc", bitget: null, eastmoney: "102" },
} as const satisfies Record<string, IntervalConfig>;

export const CANDLE_INTERVALS: readonly Readonly<CandleIntervalOption>[] = Object.freeze(
  (Object.keys(INTERVAL_CONFIG) as CandleInterval[]).map((value) =>
    Object.freeze({ value, label: INTERVAL_CONFIG[value].label })),
);

export const SOURCE_LABELS: Readonly<Record<CandleSource, string>> = Object.freeze({
  coinbase: "Coinbase",
  bybit: "Bybit",
  gate: "Gate",
  okx: "OKX",
  bitget: "Bitget",
  eastmoney: "东财·延时",
});

export function intervalConfig(interval: CandleInterval): Readonly<IntervalConfig> {
  const config = INTERVAL_CONFIG[interval];
  if (!Object.prototype.hasOwnProperty.call(INTERVAL_CONFIG, interval)) {
    throw new CandleHistoryError("invalid-interval", "不支持的 K 线周期");
  }
  return config;
}

export function candleIntervalLabel(interval: CandleInterval): string {
  return intervalConfig(interval).label;
}

export function chartIntervalLabel(interval: CandleInterval): string {
  return candleIntervalLabel(interval).replace("分", " 分钟");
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

export function isCandleSource(source: MarketSource | null | undefined): source is CandleSource {
  return typeof source === "string" && Object.prototype.hasOwnProperty.call(SOURCE_LABELS, source);
}

export function usesEndCursor(source: CandleSource): boolean {
  return source === "bybit" || source === "okx" || source === "bitget" || source === "eastmoney";
}

export function supportedCandleIntervals(source: MarketSource | null | undefined): readonly Readonly<CandleIntervalOption>[] {
  if (!isCandleSource(source)) return [];
  return CANDLE_INTERVALS.filter(({ value }) => INTERVAL_CONFIG[value][source] !== null);
}

export function candleSourceLabel(source: MarketSource | null | undefined): string | null {
  return isCandleSource(source) ? SOURCE_LABELS[source] : null;
}
