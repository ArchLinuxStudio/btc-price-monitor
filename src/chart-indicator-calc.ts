import type { Candle } from "./candle-intervals.js";
import { INDICATORS, type Indicator, type IndicatorSource } from "./chart-indicator-model.js";

function price(c: Candle, source: IndicatorSource): number {
  switch (source) {
    case "hl2": return (c.high + c.low) / 2;
    case "hlc3": return (c.high + c.low + c.close) / 3;
    case "ohlc4": return (c.open + c.high + c.low + c.close) / 4;
    default: return c[source];
  }
}

function ema(src: number[], out: number[], from: number, length: number): void {
  const alpha = 2 / (length + 1);
  for (let i = from; i < src.length; i++) {
    out[i] = i === 0 ? src[i] : out[i - 1] + alpha * (src[i] - out[i - 1]);
  }
}

/** Wilder smoothing begins at the arithmetic mean of the first complete window. */
function rma(out: number[], from: number, end: number, first: number, length: number, at: (i: number) => number): void {
  const seed = first + length - 1;
  for (let i = from; i < end; i++) {
    if (i < seed) out[i] = NaN;
    else if (i === seed) {
      let sum = 0;
      for (let j = first; j <= i; j++) sum += at(j);
      out[i] = sum / length;
    } else out[i] = out[i - 1] + (at(i) - out[i - 1]) / length;
  }
}

/** A missing oscillator sample leaves a gap until a new window is complete. */
function average(src: number[], out: number[], from: number, length: number, weighted = false): void {
  let sum = 0, weights = 0, valid = 0;
  const start = Math.max(0, from - length + 1);
  for (let i = start; i < src.length; i++) {
    const value = src[i];
    if (!Number.isFinite(value)) {
      sum = weights = valid = 0;
    } else if (valid === length && (i - start) % Math.max(256, length) !== 0) {
      if (weighted) weights += length * value - sum;
      sum += value - src[i - length];
    } else if (valid === length) {
      // Periodically rebase long running sums, especially the weighted recurrence.
      sum = weights = 0;
      for (let j = i - length + 1; j <= i; j++) {
        sum += src[j];
        if (weighted) weights += (j - i + length) * src[j];
      }
    } else {
      sum += value;
      valid++;
      if (weighted) weights += valid * value;
    }
    if (i >= from) out[i] = valid < length ? NaN : weighted ? weights / (length * (length + 1) / 2) : sum / length;
  }
}

/** Keep the difference series across edits so the last smoothing window can span the changed suffix. */
function hull(src: number[], out: number[], half: number[], difference: number[], from: number, length: number): void {
  average(src, half, from, Math.max(1, Math.floor(length / 2)), true);
  average(src, difference, from, length, true);
  for (let i = from; i < src.length; i++) difference[i] = 2 * half[i] - difference[i];
  average(difference, out, from, Math.round(Math.sqrt(length)), true);
}

/** Population variance, centered before squaring so small spreads survive a large price level. */
function bands(src: number[], [mid, upper, lower]: number[][], from: number, length: number, factor: number): void {
  let mean = 0, m2 = 0, equal = 0;
  for (let i = from; i < src.length; i++) {
    equal = src[i] === src[i - 1] ? equal + 1 : 1;
    if (i + 1 < length) {
      mid[i] = upper[i] = lower[i] = NaN;
      continue;
    }
    if (equal >= length) {
      mean = src[i];
      m2 = 0;
    } else if (i === from || i + 1 === length || i % Math.max(256, length) === 0) {
      mean = m2 = 0;
      equal = 0;
      for (let j = i + 1 - length; j <= i; j++) {
        equal = src[j] === src[j - 1] ? equal + 1 : 1;
        const delta = src[j] - mean;
        mean += delta / (j - i + length);
        m2 += delta * (src[j] - mean);
      }
    } else {
      const old = src[i - length], prev = mean;
      mean += (src[i] - old) / length;
      m2 += (src[i] - old) * (src[i] - mean + (old - prev));
    }
    const deviation = factor * Math.sqrt(Math.max(0, m2 / length));
    mid[i] = mean;
    upper[i] = mean + deviation;
    lower[i] = mean - deviation;
  }
}

function trueRange(candles: readonly Candle[], i: number): number {
  const { high, low } = candles[i];
  const prev = candles[i - 1]?.close ?? low;
  return Math.max(high, prev) - Math.min(low, prev);
}

function atr(candles: readonly Candle[], out: number[], from: number, length: number): void {
  rma(out, from, candles.length, 0, length, i => trueRange(candles, i));
}

/** Directional movement and its range start with the first pair of bars.
 * A tie contributes to neither direction. ADX needs a complete window of DX. */
function dmi(candles: readonly Candle[], [adx, plus, minus]: number[][], range: number[], up: number[], down: number[],
  from: number, length: number, smoothing: number): void {
  const end = candles.length;
  rma(range, from, end, 1, length, i => trueRange(candles, i));
  rma(up, from, end, 1, length, i => {
    const gain = candles[i].high - candles[i - 1].high;
    return gain > 0 && gain > candles[i - 1].low - candles[i].low ? gain : 0;
  });
  rma(down, from, end, 1, length, i => {
    const loss = candles[i - 1].low - candles[i].low;
    return loss > 0 && loss > candles[i].high - candles[i - 1].high ? loss : 0;
  });
  for (let i = from; i < end; i++) {
    plus[i] = range[i] === 0 ? 0 : 100 * up[i] / range[i];
    minus[i] = range[i] === 0 ? 0 : 100 * down[i] / range[i];
  }
  rma(adx, from, end, length, smoothing, i => {
    const sum = plus[i] + minus[i];
    return sum === 0 ? 0 : 100 * Math.abs(plus[i] - minus[i]) / sum;
  });
}

function rsi(src: number[], out: number[], gain: number[], loss: number[], from: number, length: number): void {
  rma(gain, from, src.length, 1, length, i => Math.max(0, src[i] - src[i - 1]));
  rma(loss, from, src.length, 1, length, i => Math.max(0, src[i - 1] - src[i]));
  for (let i = from; i < src.length; i++) out[i] = loss[i] === 0 ? 100 : 100 * gain[i] / (gain[i] + loss[i]);
}

/** Monotonic queues for both price channels and oscillators. Skip incomplete windows. */
function rollingRange(from: number, end: number, length: number,
  highAt: (i: number) => number, lowAt: (i: number) => number,
  emit: (i: number, high: number, low: number) => void): void {
  const highs: number[] = [], lows: number[] = [];
  let h = 0, l = 0, valid = 0;
  for (let i = Math.max(0, from - length + 1); i < end; i++) {
    const high = highAt(i), low = lowAt(i);
    if (!Number.isFinite(high) || !Number.isFinite(low)) {
      highs.length = lows.length = h = l = valid = 0;
    } else {
      valid++;
      if (highs[h] <= i - length) h++;
      if (lows[l] <= i - length) l++;
      while (highs.length > h && highAt(highs[highs.length - 1]) <= high) highs.pop();
      while (lows.length > l && lowAt(lows[lows.length - 1]) >= low) lows.pop();
      highs.push(i);
      lows.push(i);
    }
    if (i < from) continue;
    if (valid < length) emit(i, NaN, NaN);
    else emit(i, highAt(highs[h]), lowAt(lows[l]));
  }
}

/** K and D start at the neutral midpoint after warm-up or a gap in RSV. */
function kdj(raw: number[], [k, d, j]: number[][], from: number, smoothK: number, smoothD: number): void {
  for (let i = from; i < raw.length; i++) {
    const prevK = Number.isFinite(k[i - 1]) ? k[i - 1] : 50;
    const prevD = Number.isFinite(d[i - 1]) ? d[i - 1] : 50;
    k[i] = prevK + (raw[i] - prevK) / smoothK;
    d[i] = prevD + (k[i] - prevD) / smoothD;
    j[i] = 3 * k[i] - 2 * d[i];
  }
}

function cci(src: number[], out: number[], from: number, length: number): void {
  for (let i = from; i < src.length; i++) {
    const start = i + 1 - length;
    if (start < 0) { out[i] = NaN; continue; }
    // Center on the current price to preserve tiny spreads and exact flat windows.
    let offset = 0;
    for (let j = start; j <= i; j++) offset += src[j] - src[i];
    offset /= length;
    let deviation = 0;
    for (let j = start; j <= i; j++) deviation += Math.abs((src[j] - src[i]) - offset);
    out[i] = deviation === 0 ? NaN : -offset / (0.015 * deviation / length);
  }
}

function volume(c: Candle): number {
  const value = c.volume ?? NaN;
  return Number.isFinite(value) && value >= 0 ? value : NaN;
}

/** Compensate additions and removals so small trades survive a large outlier leaving the window. */
function rollingSum() {
  let total = 0, error = 0;
  return (value: number) => {
    const next = total + value;
    error += Math.abs(total) >= Math.abs(value) ? (total - next) + value : (value - next) + total;
    total = next;
    return total + error;
  };
}

function vwma(candles: readonly Candle[], src: number[], out: number[], from: number, length: number): void {
  const quantities = rollingSum(), amounts = rollingSum();
  const start = Math.max(0, from - length + 1);
  let valid = 0, lastTrade = -1;
  for (let i = start; i < candles.length; i++) {
    if (i >= start + length) {
      const old = volume(candles[i - length]);
      if (old > 0) {
        quantities(-old);
        amounts(-old * src[i - length]);
      }
    }
    const qty = volume(candles[i]);
    valid = Number.isFinite(qty) ? valid + 1 : 0;
    if (qty > 0) lastTrade = i;
    const total = quantities(qty || 0), amount = amounts((qty || 0) * src[i]);
    if (i >= from) out[i] = valid >= length && lastTrade > i - length && total > 0 ? amount / total : NaN;
  }
}

function obv(candles: readonly Candle[], out: number[], from: number): void {
  for (let i = from; i < candles.length; i++) {
    const qty = volume(candles[i]);
    if (!Number.isFinite(qty)) out[i] = NaN;
    else if (!Number.isFinite(out[i - 1])) out[i] = 0;
    else out[i] = out[i - 1] + Math.sign(candles[i].close - candles[i - 1].close) * qty;
  }
}

/** One instance per indicator. Only a changed candle suffix and its dependent values are recalculated. */
export class IndicatorCalculation {
  private signature = "";
  private buffers: number[][] = [];
  private lines: number[][] = [];

  update(candles: readonly Candle[], item: Indicator, changedFrom = 0): readonly (readonly number[])[] {
    const { kind, params, source } = item;
    const signature = [kind, source, !!item.filterHidden, ...params].join("/");
    const n = candles.length;
    const from = this.signature === signature ? Math.max(0, Math.min(changedFrom, this.lines[0].length, n)) : 0;
    if (signature !== this.signature) {
      this.signature = signature;
      this.buffers = [];
      const count = kind === "MACD" ? 3 : INDICATORS[kind].lines.length;
      this.lines = Array.from({ length: count }, () => []);
    }
    for (const line of [...this.lines, ...this.buffers]) line.length = n;
    if (from === n) return this.lines;
    const buffer = (index: number): number[] => this.buffers[index] ??= new Array<number>(n);
    const [a, b, c, d] = params;
    const [main, second, third] = this.lines;
    if (kind === "ATR") atr(candles, main, from, a);
    else if (kind === "DMI") dmi(candles, this.lines, buffer(0), buffer(1), buffer(2), from, a, b);
    else if (kind === "OBV") obv(candles, main, from);
    else if (kind === "DC") {
      rollingRange(from, n, a, i => candles[i].high, i => candles[i].low, (i, high, low) => {
        main[i] = (high + low) / 2;
        second[i] = high;
        third[i] = low;
      });
    } else if (kind === "STOCH" || kind === "KDJ") {
      const raw = buffer(0);
      rollingRange(from, n, a, i => candles[i].high, i => candles[i].low, (i, high, low) => {
        raw[i] = high === low ? NaN : 100 * (candles[i].close - low) / (high - low);
      });
      if (kind === "KDJ") kdj(raw, this.lines, from, b, c);
      else {
        average(raw, main, from, b);
        average(main, second, from, c);
      }
    } else {
      const src = buffer(0);
      for (let i = from; i < n; i++) src[i] = price(candles[i], source);
      if (kind === "EMA") ema(src, main, from, a);
      else if (kind === "HMA") hull(src, main, buffer(1), buffer(2), from, a);
      else if (kind === "ROC") {
        for (let i = from; i < n; i++) {
          const base = src[i - a];
          main[i] = base > 0 ? 100 * (src[i] - base) / base : NaN;
        }
      } else if (kind === "WR") {
        rollingRange(from, n, a, i => candles[i].high, i => candles[i].low, (i, high, low) => {
          main[i] = high === low ? NaN : 100 * (src[i] - high) / (high - low);
        });
      } else if (kind === "VEGAS") {
        params.forEach((length, i) => {
          if (i === 0 && item.filterHidden) this.lines[i].fill(NaN, from);
          else ema(src, this.lines[i], from, length);
        });
      } else if (kind === "BB") bands(src, this.lines, from, a, b);
      else if (kind === "VWMA") vwma(candles, src, main, from, a);
      else if (kind === "CCI") cci(src, main, from, a);
      else if (kind === "KC") {
        const range = buffer(1);
        ema(src, main, from, a);
        atr(candles, range, from, c);
        for (let i = from; i < n; i++) {
          second[i] = main[i] + b * range[i];
          third[i] = main[i] - b * range[i];
        }
      } else if (kind === "MACD") {
        const fast = buffer(1), slow = buffer(2);
        ema(src, fast, from, a);
        ema(src, slow, from, b);
        for (let i = from; i < n; i++) main[i] = fast[i] - slow[i];
        ema(main, second, from, c);
        for (let i = from; i < n; i++) third[i] = main[i] - second[i];
      } else if (kind === "RSI") {
        rsi(src, main, buffer(1), buffer(2), from, a);
        average(main, second, from, b);
      } else if (kind === "STOCHRSI") {
        const strength = buffer(3), raw = buffer(4);
        rsi(src, strength, buffer(1), buffer(2), from, a);
        const at = (i: number) => strength[i];
        rollingRange(from, n, b, at, at, (i, high, low) => {
          raw[i] = high === low ? NaN : 100 * (strength[i] - low) / (high - low);
        });
        average(raw, main, from, c);
        average(main, second, from, d);
      } else average(src, main, from, a, kind === "WMA");
    }
    return this.lines;
  }
}
