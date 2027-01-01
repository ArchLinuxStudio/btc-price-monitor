import { candleIntervalDurationMs, type Candle, type CandleInterval } from "./candle-intervals.js";
import type { MarketSource } from "./price-feed-types.js";
import { createCandleViewport, type CandleViewport } from "./chart-viewport.js";

// Weekly bars keep the one-year preset compact where the source provides them.
const presets = {
  "1D": { interval: "15m", days: 1 },
  "5D": { interval: "1h", days: 5 },
  "1M": { interval: "4h", months: 1 },
  "3M": { interval: "1d", months: 3 },
  "6M": { interval: "1d", months: 6 },
  "1Y": { interval: "1w", months: 12 },
} as const;

export type ChartDateRange = keyof typeof presets;

export function isChartDateRange(value: string | undefined): value is ChartDateRange {
  return value !== undefined && Object.prototype.hasOwnProperty.call(presets, value);
}

export function rangeInterval(range: ChartDateRange, source?: MarketSource | null): CandleInterval {
  if (source === "eastmoney" && (range === "5D" || range === "1M")) return range === "5D" ? "30m" : "1d";
  if (range === "1Y" && source === "bitget") return "1d";
  return presets[range].interval;
}

export function dateRangeViewport(candles: readonly Candle[], range: ChartDateRange, interval = rangeInterval(range)): CandleViewport {
  const last = candles[candles.length - 1];
  if (!last) return createCandleViewport(0);
  const preset = presets[range];
  const duration = candleIntervalDurationMs(interval);
  const until = last.openTime + duration;
  const cutoff = new Date(until);
  if ("days" in preset) {
    cutoff.setUTCDate(cutoff.getUTCDate() - preset.days);
  } else {
    const day = cutoff.getUTCDate();
    cutoff.setUTCDate(1);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - preset.months + 1, 0);
    cutoff.setUTCDate(Math.min(day, cutoff.getUTCDate()));
  }
  const from = cutoff.getTime();
  // Include the candle spanning the boundary. Trading gaps need no synthetic bars.
  const start = candles.findIndex((candle) => candle.openTime + duration > from);
  const viewport = createCandleViewport(candles.length, candles.length - start);
  return { start, count: viewport.count };
}
