import type { Candle } from "./candle-intervals.js";

export type ProfileMetric = "volume" | "tpo";

export interface ProfileRow {
  low: number;
  high: number;
  up: number;
  down: number;
  total: number;
}

export interface PriceProfile {
  /** Low to high, with inclusive POC and value area indexes. */
  rows: readonly ProfileRow[];
  poc: number;
  vaLow: number;
  vaHigh: number;
  total: number;
  valueTotal: number;
}

// Price bins include their low edge. Only the last bin includes its high edge.
// Snap exact decimal boundaries that became fractional after subtracting FX prices.
function coordinate(price: number, low: number, high: number, count: number): number {
  if (low === high) return 0;
  const position = (price - low) / (high - low) * count;
  const edge = Math.round(position);
  const error = Math.min(1e-4, 4 * Number.EPSILON * high / (high - low) * count);
  return Math.abs(position - edge) <= error || price === low + (high - low) * (edge / count) ? edge : position;
}

export function profileIndexAt(profile: PriceProfile, price: number): number {
  const { rows } = profile;
  if (!rows.length || !(price >= rows[0].low && price <= rows[rows.length - 1].high)) return -1;
  const position = coordinate(price, rows[0].low, rows[rows.length - 1].high, rows.length);
  return Math.min(rows.length - 1, Math.floor(position));
}

/** Uniformly distribute a candle's volume over its range. TPO counts each
 * visited row once, even where only the high touched the bottom of a row.
 * Accumulate fully covered runs by their edges so long ranges cost O(bars + rows). */
function weights(candles: readonly Candle[], first: number, last: number, metric: ProfileMetric,
  low: number, high: number, count: number, rising: boolean): Float64Array {
  const amounts = new Float64Array(count);
  const changes = new Float64Array(count + 1);
  const active = new Int32Array(count + 1);
  for (let i = first; i <= last; i++) {
    const bar = candles[i];
    if ((bar.close >= bar.open) !== rising) continue;
    const from = coordinate(bar.low, low, high, count);
    const to = coordinate(bar.high, low, high, count);
    let start = Math.min(count - 1, Math.floor(from));
    let end = Math.min(count - 1, Math.floor(to));
    let amount = 1;
    if (metric === "volume") {
      const volume = bar.volume!;
      if (!volume) continue;
      if (start === end) {
        amounts[start] += volume;
        continue;
      }
      const width = to - from;
      amounts[start] += volume * ((start + 1 - from) / width);
      amounts[end] += volume * ((to - end) / width);
      start++;
      end--;
      if (end < start) continue;
      amount = volume / width;
    }
    changes[start] += amount;
    changes[end + 1] -= amount;
    active[start]++;
    active[end + 1]--;
  }
  let sum = 0, runs = 0;
  for (let i = 0; i < count; i++) {
    runs += active[i];
    // Never carry rounding residue across an empty price gap.
    sum = runs ? sum + changes[i] : 0;
    amounts[i] += Math.max(0, sum);
  }
  return amounts;
}

function tied(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(a, b) * 1e-12;
}

function valueArea(rows: ProfileRow[], total: number, metric: ProfileMetric, percent: number): PriceProfile {
  let poc = 0;
  const center = (rows.length - 1) / 2;
  for (let i = 1; i < rows.length; i++) {
    const candidate = rows[i].total, peak = rows[poc].total;
    // Break equal peaks towards the center, then towards the higher price.
    if (tied(candidate, peak) ? Math.abs(i - center) <= Math.abs(poc - center) : candidate > peak) poc = i;
  }
  let vaLow = poc, vaHigh = poc, valueTotal = rows[poc].total;
  const target = total * (percent / 100);
  while (valueTotal < target && !tied(valueTotal, target) && (vaLow > 0 || vaHigh + 1 < rows.length)) {
    const above = rows[vaHigh + 1]?.total;
    const below = rows[vaLow - 1]?.total;
    const higher = below === undefined || (above !== undefined &&
      (tied(above, below) ? vaHigh - poc <= poc - vaLow : above > below));
    const next = valueTotal + (higher ? above : below);
    // The volume profile stops before exceeding its target. TPO includes
    // the first row that reaches or passes it. Both keep at least the POC.
    if (metric === "volume" && next > target && !tied(next, target)) break;
    if (higher) vaHigh++;
    else vaLow--;
    valueTotal = next;
  }
  return { rows, poc, vaLow, vaHigh, total, valueTotal };
}

/** Only the inclusive requested slice contributes. Do not splice reference
 * prices, infer missing quantities or inspect unrevealed bars during replay. */
export function buildPriceProfile(candles: readonly Candle[], first: number, last: number,
  metric: ProfileMetric, rowCount: number, valuePercent: number): PriceProfile | "empty" | "reference" | "missing" | "zero" {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || first > last || last >= candles.length
    || !Number.isInteger(rowCount) || rowCount < 1 || rowCount > 120 || !(valuePercent >= 1 && valuePercent <= 100)
    || (metric !== "volume" && metric !== "tpo")) return "empty";
  let low = Infinity, high = -Infinity, missing = false;
  for (let i = first; i <= last; i++) {
    const bar = candles[i];
    if (bar?.reference) return "reference";
    if (!bar || !(bar.low > 0 && bar.low <= Math.min(bar.open, bar.close)
      && bar.high >= Math.max(bar.open, bar.close) && Number.isFinite(bar.high))) return "empty";
    low = Math.min(low, bar.low);
    high = Math.max(high, bar.high);
    if (metric === "volume" && !(bar.volume !== undefined && bar.volume >= 0 && Number.isFinite(bar.volume))) missing = true;
  }
  if (missing) return "missing";
  // A flat range needs exactly one row. Avoid indistinguishable bin edges
  // if the entire range spans only a few representable floating point prices.
  const span = high - low;
  const count = span === 0 ? 1 : Math.min(rowCount, Math.max(1, Math.floor(span / (high * Number.EPSILON))));
  const up = weights(candles, first, last, metric, low, high, count, true);
  const down = weights(candles, first, last, metric, low, high, count, false);
  const rows: ProfileRow[] = [];
  let total = 0, edge = low;
  for (let i = 0; i < count; i++) {
    const next = i === count - 1 ? high : low + span * ((i + 1) / count);
    const weight = up[i] + down[i];
    rows.push({ low: edge, high: next, up: up[i], down: down[i], total: weight });
    total += weight;
    edge = next;
  }
  if (!Number.isFinite(total)) return "missing";
  return total > 0 ? valueArea(rows, total, metric, valuePercent) : "zero";
}
