import type { Candle } from "./candle-intervals.js";
import { PATTERNS, patternsAt, type PatternKind } from "./chart-pattern-model.js";

export const patternKinds = Object.keys(PATTERNS) as PatternKind[];
export const PATTERN_KEY = "crypto-top.chart-patterns.v1";
export interface PatternFilters {
  kinds: PatternKind[];
  period: number;
  multiple: number;
  requireVolume: boolean;
  loaded: boolean;
  pin: boolean;
}

export function parsePatternFilters(raw: unknown): PatternFilters {
  const value = raw && typeof raw === "object" ? raw as Partial<PatternFilters> : {};
  const list = value.kinds;
  return {
    kinds: Array.isArray(list) && list.every(key => patternKinds.includes(key))
      ? patternKinds.filter(key => list.includes(key)) : [...patternKinds],
    period: value.period === 10 || value.period === 50 ? value.period : 20,
    multiple: value.multiple === 1.5 || value.multiple === 3 ? value.multiple : 2,
    requireVolume: value.requireVolume === true,
    loaded: value.loaded === true,
    pin: value.pin === true,
  };
}

export interface PatternMatch {
  index: number;
  time: number;
  kinds: PatternKind[];
}

/** Sparse, chronological index. Price repairs invalidate the affected suffix;
 * changing the visible range only changes the two binary searches. */
export class PatternIndex {
  private input?: readonly Candle[];
  private signature = "";
  private end = 0;
  private readonly results: PatternMatch[] = [];
  get matches(): readonly PatternMatch[] { return this.results; }

  lowerBound(index: number): number {
    let lo = 0, hi = this.results.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.results[mid].index < index) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  at(index: number): PatternMatch | undefined {
    const hit = this.results[this.lowerBound(index)];
    return hit?.index === index ? hit : undefined;
  }

  invalidate(from: number): void {
    if (from >= this.end) return;
    this.end = Math.max(0, from);
    this.results.length = this.lowerBound(this.end);
  }

  clear(): void {
    this.input = undefined;
    this.invalidate(0);
  }

  update(bars: readonly Candle[], closed: number, filters: PatternFilters, volume: boolean): void {
    const { period, multiple, kinds, requireVolume } = filters;
    const signature = [period, multiple, volume, requireVolume, ...kinds].join("|");
    if (this.input !== bars || signature !== this.signature) {
      this.clear();
      this.input = bars;
      this.signature = signature;
    }
    const end = Math.max(0, Math.min(closed, bars.length));
    this.invalidate(end);
    if (this.end === end) return;
    const allowed = new Set(kinds);
    for (let i = this.end; allowed.size && i < end; i++) {
      const hits = patternsAt(bars, i, period, multiple, volume);
      if (requireVolume && volume && !hits.includes("volume")) continue;
      const found = hits.filter(kind => allowed.has(kind) && !(requireVolume && kind === "volume"));
      if (found.length && requireVolume && volume) found.push("volume");
      if (found.length) this.results.push({ index: i, time: bars[i].openTime, kinds: found });
    }
    this.end = end;
  }
}

export function patternNames(hit: PatternMatch, filters: PatternFilters): string {
  return hit.kinds.map(key => {
    if (key === "highBreak") return "突破前" + filters.period + "根最高价";
    if (key === "lowBreak") return "跌破前" + filters.period + "根最低价";
    if (key === "volume") return "放量 ≥ " + filters.period + "根均量 × " + filters.multiple;
    return PATTERNS[key].name;
  }).join("、");
}
