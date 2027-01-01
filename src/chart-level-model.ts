import { candleIntervalDurationMs, type Candle, type CandleInterval } from "./candle-intervals.js";
import { candleViewportBounds, type CandleViewport } from "./chart-viewport.js";

const DAY = 86_400_000;
export type LevelPeriod = "day" | "week" | "month";
export interface LevelOptions {
  period: LevelPeriod | "auto";
  method: "traditional" | "fibonacci";
  ohlc: boolean;
  pivots: boolean;
  pin: boolean;
}

export function parseLevelOptions(value: unknown): LevelOptions {
  const data = value && typeof value === "object" ? value as Partial<LevelOptions> : {};
  return {
    period: data.period === "day" || data.period === "week" || data.period === "month" ? data.period : "auto",
    method: data.method === "fibonacci" ? "fibonacci" : "traditional",
    ohlc: data.ohlc !== false,
    pivots: data.pivots !== false,
    pin: data.pin === true,
  };
}

export function levelPeriod(interval: CandleInterval, choice: LevelOptions["period"]): LevelPeriod {
  // A weekly candle can straddle two calendar months. Keep it intact.
  if (interval === "1w") return "week";
  if (choice !== "auto") return choice;
  if (interval === "1d") return "month";
  return candleIntervalDurationMs(interval) <= 15 * 60_000 ? "day" : "week";
}

function periodStart(time: number, unit: LevelPeriod): number {
  const day = Math.floor(time / DAY);
  if (unit === "day") return day * DAY;
  if (unit === "week") return (Math.floor((day + 3) / 7) * 7 - 3) * DAY; // Monday UTC
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

interface PreviousPeriod {
  time: number;
  high: number;
  low: number;
  close: number;
}

export interface LevelPeriodData {
  time: number;
  last: number;
  open?: number;
  previous?: PreviousPeriod;
  issue?: "incomplete" | "missing" | "partial";
}

/** End at the rightmost observed bar. Earlier empty periods are skipped and
 * a partial leading bucket must never donate its open or its pivot inputs. */
export function levelPeriodData(candles: readonly Candle[], viewport: CandleViewport,
  period: LevelPeriod): LevelPeriodData | null {
  const { startIndex, endIndex } = candleViewportBounds(viewport, candles.length);
  const last = endIndex - 1;
  // The only reference prices in a chart are a prefix before the first trade.
  if (last < startIndex || candles[last].reference) return null;

  function first(time: number, hi: number): number {
    let lo = 0;
    while (lo < hi) {
      const middle = Math.floor((lo + hi) / 2);
      if (candles[middle].openTime < time) lo = middle + 1;
      else hi = middle;
    }
    return lo;
  }

  // A known prior trading period establishes a boundary even when the first
  // actual bar is after midnight, e.g. after a weekend or overnight closure.
  function hasStart(index: number, time: number) {
    return !candles[index].reference &&
      (candles[index].openTime === time || (index > 0 && !candles[index - 1].reference));
  }

  const time = periodStart(candles[last].openTime, period);
  const start = first(time, last);
  if (!hasStart(start, time)) return { time, last, issue: "incomplete" };
  const open = candles[start].open;
  if (start === 0 || candles[start - 1].reference) return { time, last, open, issue: "missing" };
  const priorTime = periodStart(candles[start - 1].openTime, period);
  const priorStart = first(priorTime, start - 1);
  if (!hasStart(priorStart, priorTime)) return { time, last, open, issue: "partial" };
  let high = -Infinity, low = Infinity;
  for (let i = priorStart; i < start; i++) {
    high = Math.max(high, candles[i].high);
    low = Math.min(low, candles[i].low);
  }
  return { time, last, open, previous: { time: priorTime, high, low, close: candles[start - 1].close } };
}

/** TradingView Pivot Points Standard, traditional and Fibonacci through level 3. */
export function pivotLevels({ high, low, close }: Omit<PreviousPeriod, "time">, method: LevelOptions["method"]) {
  const range = high - low;
  const p = low + (range + (close - low)) / 3;
  if (method === "fibonacci") {
    return {
      R3: p + range, R2: p + range * .618, R1: p + range * .382, P: p,
      S1: p - range * .382, S2: p - range * .618, S3: p - range,
    };
  }
  const r1 = p + (p - low), s1 = p - (high - p);
  return { R3: r1 + range, R2: p + range, R1: r1, P: p, S1: s1, S2: p - range, S3: s1 - range };
}

export const levelLabels = {
  open: "本期开", high: "前高", low: "前低", close: "前收",
  R3: "R3", R2: "R2", R1: "R1", P: "P", S1: "S1", S2: "S2", S3: "S3",
} as const;
export type LevelName = keyof typeof levelLabels;
export type LevelPrices = Partial<Record<LevelName, number>>;

export function levelPrices(data: LevelPeriodData | null, options: LevelOptions): LevelPrices {
  const values: LevelPrices = {};
  if (!data) return values;
  if (options.ohlc && data.open !== undefined) values.open = data.open;
  if (data.previous) {
    const { high, low, close } = data.previous;
    if (options.ohlc) Object.assign(values, { high, low, close });
    if (options.pivots) Object.assign(values, pivotLevels(data.previous, options.method));
  }
  for (const key of Object.keys(values) as LevelName[]) {
    if (!Number.isFinite(values[key]) || values[key]! <= 0) delete values[key];
  }
  return values;
}
