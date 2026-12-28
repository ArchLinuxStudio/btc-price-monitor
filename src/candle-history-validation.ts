import { candleBucketStart, isCandleSource, supportedCandleIntervals } from "./candle-intervals.js";
import type { StoredHistoryRange } from "./candle-history-store.js";

// Bound each IPC response, not the total amount retained for a market.
export const HISTORY_PAGE_SIZE = 1_000;

/** Shared validation for old WebView records and data crossing the native boundary. */
export function validStoredRange(value: unknown, now = Date.now()): value is StoredHistoryRange {
  if (!value || typeof value !== "object") return false;
  const range = value as StoredHistoryRange;
  if (typeof range.series !== "string" || range.series.length > 192
    || !Number.isSafeInteger(range.savedAt) || range.savedAt <= 0 || range.savedAt > now
    || !Number.isSafeInteger(range.before) || range.before <= 0
    || !Number.isSafeInteger(range.nextBefore) || range.nextBefore <= 0 || range.nextBefore >= range.before
    || !Array.isArray(range.candles) || !range.candles.length || range.candles.length > HISTORY_PAGE_SIZE
    || range.candles[0]?.openTime !== range.nextBefore) return false;

  let key: unknown;
  try { key = JSON.parse(range.series); } catch { return false; }
  if (!Array.isArray(key) || key.length !== 4 || !isCandleSource(key[0])
    || !key.every(field => typeof field === "string" && field.length > 0)
    || JSON.stringify(key) !== range.series) return false;
  const interval = supportedCandleIntervals(key[0]).find(item => item.value === key[3])?.value;
  if (!interval || candleBucketStart(range.before, interval) !== range.before) return false;

  let previous = 0;
  for (const candle of range.candles) {
    if (!candle || typeof candle !== "object" || candle.reference !== undefined) return false;
    const { openTime, open, high, low, close, volume } = candle;
    if (!Number.isSafeInteger(openTime) || openTime <= previous || openTime >= range.before
      || candleBucketStart(openTime, interval) !== openTime
      || ![open, high, low, close].every(Number.isFinite)
      || low <= 0 || high < Math.max(open, close) || low > Math.min(open, close)
      || (volume !== undefined && (!Number.isFinite(volume) || volume < 0))) return false;
    previous = openTime;
  }
  return true;
}
