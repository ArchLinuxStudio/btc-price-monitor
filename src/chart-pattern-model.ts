import type { Candle } from "./candle-intervals.js";

/** Descriptive filters on observed prices. The tone controls marker color only. */
export const PATTERNS = {
  bullEngulf: { name: "阳包阴", tone: "up", description: "阳线实体覆盖前一根阴线实体，至少一端超出。" },
  bearEngulf: { name: "阴包阳", tone: "down", description: "阴线实体覆盖前一根阳线实体，至少一端超出。" },
  lowerWick: { name: "长下影", tone: "up", description: "排除十字星，下影线至少为实体的 2 倍，上影线不超过实体的一半。" },
  upperWick: { name: "长上影", tone: "down", description: "排除十字星，上影线至少为实体的 2 倍，下影线不超过实体的一半。" },
  doji: { name: "十字星", tone: "neutral", description: "高低价不同，实体不超过高低差的 10%。" },
  inside: { name: "内包线", tone: "neutral", description: "最高价低于前高，最低价高于前低。" },
  outside: { name: "外包线", tone: "neutral", description: "最高价高于前高，最低价低于前低。" },
  highBreak: { name: "突破前高", tone: "up", description: "收盘价高于回看区间内所有 K 线的最高价。" },
  lowBreak: { name: "跌破前低", tone: "down", description: "收盘价低于回看区间内所有 K 线的最低价。" },
  volume: { name: "放量", tone: "neutral", description: "成交量达到回看区间均量的指定倍数。区间成交量须完整且均量大于零。" },
} as const;

export type PatternKind = keyof typeof PATTERNS;

function traded(bar: Candle | undefined): bar is Candle {
  return !!bar && !bar.reference && bar.low > 0 && Number.isFinite(bar.high)
    && bar.low <= Math.min(bar.open, bar.close) && bar.high >= Math.max(bar.open, bar.close);
}

function quantity(bar: Candle): number {
  const value = bar.volume;
  return value !== undefined && value >= 0 && Number.isFinite(value) ? value : NaN;
}

/** The caller supplies the closed-bar boundary. Never inspect a bar after i. */
export function patternsAt(candles: readonly Candle[], i: number, lookback: number,
  volumeFactor: number, hasVolume: boolean): PatternKind[] {
  const bar = candles[i];
  if (!traded(bar)) return [];
  const { open, high, low, close } = bar;
  const prev = candles[i - 1];
  const pair = traded(prev) && high > low && prev.high > prev.low;
  const hits: PatternKind[] = [];
  if (pair) {
    // Equal bodies with reversed direction do not engulf one another.
    if (close > open && prev.close < prev.open && open <= prev.close && close >= prev.open
      && (open < prev.close || close > prev.open)) hits.push("bullEngulf");
    if (close < open && prev.close > prev.open && open >= prev.close && close <= prev.open
      && (open > prev.close || close < prev.open)) hits.push("bearEngulf");
  }
  if (high > low) {
    const body = Math.abs(close - open);
    const lower = Math.min(open, close) - low;
    const upper = high - Math.max(open, close);
    // Subtracting nearby FX prices can put an exact ratio just over its limit.
    const epsilon = 4 * Number.EPSILON * high;
    if (body <= (high - low) / 10 + epsilon) hits.push("doji");
    else if (lower + epsilon >= 2 * body && upper <= body / 2 + epsilon) hits.push("lowerWick");
    else if (upper + epsilon >= 2 * body && lower <= body / 2 + epsilon) hits.push("upperWick");
  }
  if (pair) {
    if (high < prev.high && low > prev.low) hits.push("inside");
    if (high > prev.high && low < prev.low) hits.push("outside");
  }
  if (!Number.isInteger(lookback) || lookback < 1 || i < lookback) return hits;
  let top = -Infinity, bottom = Infinity, total = 0;
  for (let j = i - lookback; j < i; j++) {
    const past = candles[j];
    if (!traded(past)) return hits;
    top = Math.max(top, past.high);
    bottom = Math.min(bottom, past.low);
    if (hasVolume) total += quantity(past);
  }
  if (close > top) hits.push("highBreak");
  if (close < bottom) hits.push("lowBreak");
  if (hasVolume && total > 0 && volumeFactor > 0) {
    const threshold = total / lookback * volumeFactor;
    // Summed fractional lots can round an exact match a few ULPs below the threshold.
    if (Number.isFinite(threshold) && quantity(bar) >= threshold * (1 - (lookback + 2) * Number.EPSILON)) {
      hits.push("volume");
    }
  }
  return hits;
}
