import { candleIntervalDurationMs, type CandleInterval } from "./candle-intervals.js";

/** An expired or future candle never starts a timer for a bar that has not arrived. */
export function activeBarClose(openTime: number, interval: CandleInterval, now: number): number | null {
  const close = openTime + candleIntervalDurationMs(interval);
  return openTime <= now && now < close ? close : null;
}

export function remainingBarTime(close: number, now: number): string {
  const seconds = Math.ceil((close - now) / 1000);
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const two = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = two(Math.floor(seconds / 60) % 60);
  if (hours >= 24) return Math.floor(hours / 24) + "天 " + two(hours % 24) + ":" + minutes;
  return (hours ? two(hours) + ":" : "") + minutes + ":" + two(seconds % 60);
}
