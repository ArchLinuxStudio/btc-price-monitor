export type PriceScaleMode = "linear" | "log";

export interface ChartPriceRange {
  readonly low: number;
  readonly high: number;
  readonly mode?: PriceScaleMode;
}

interface VerticalPlot {
  readonly top: number;
  readonly height: number;
}

// Relative differences preserve adjacent high-priced values on narrow log scales.
// Subtracting logarithms also works when the ratio of distant prices overflows.
function logDistance(value: number, origin: number): number {
  const relative = (value - origin) / origin;
  return Math.abs(relative) < 0.5 ? Math.log1p(relative) : Math.log(value) - Math.log(origin);
}

function shiftLogPrice(price: number, offset: number): number {
  return Math.abs(offset) < 1
    ? price + price * Math.expm1(offset)
    : Math.exp(Math.log(price) + offset);
}

export function priceToY(price: number, plot: VerticalPlot, range: ChartPriceRange): number {
  if (range.mode === "log" && (price <= 0 || range.low <= 0)) return NaN;
  const fraction = range.mode === "log"
    ? logDistance(range.high, price) / logDistance(range.high, range.low)
    : (range.high - price) / (range.high - range.low);
  return plot.top + fraction * plot.height;
}

export function yToPrice(y: number, plot: VerticalPlot, range: ChartPriceRange): number {
  if (range.mode === "log" && range.low <= 0) return NaN;
  const fraction = (y - plot.top) / plot.height;
  if (fraction === 0) return range.high;
  if (fraction === 1) return range.low;
  return range.mode === "log"
    ? shiftLogPrice(range.high, -fraction * logDistance(range.high, range.low))
    : range.high - fraction * (range.high - range.low);
}

/** Fit the visible wick extrema with a margin in the active scale's units. */
export function autoPriceRange(lowest: number, highest: number, mode: PriceScaleMode): ChartPriceRange {
  if (mode === "log") {
    const padding = highest > lowest ? logDistance(highest, lowest) * 0.06 : 0.006;
    const low = Math.max(Number.MIN_VALUE, shiftLogPrice(lowest, -padding));
    const high = Math.min(Number.MAX_VALUE, shiftLogPrice(highest, padding));
    // A flat subnormal price may be too small for the margin to be representable.
    return { low, high: high > low ? high : high + Number.MIN_VALUE, mode };
  }
  const span = highest - lowest;
  const padding = span > 0 ? span * 0.06 : Math.max(highest * 0.006, Number.MIN_VALUE);
  return {
    low: Math.max(0, lowest - padding),
    high: Math.min(Number.MAX_VALUE, highest + padding),
    mode,
  };
}

/** A factor greater than one widens the range around the arithmetic or geometric center. */
export function zoomPriceRange(range: ChartPriceRange, factor: number): ChartPriceRange {
  if (!Number.isFinite(factor) || factor <= 0 || factor === 1) return range;
  const { low, high, mode } = range;
  let nextLow: number;
  let nextHigh: number;
  if (mode === "log") {
    const offset = logDistance(high, low) * ((factor - 1) / 2);
    nextLow = Math.max(Number.MIN_VALUE, shiftLogPrice(low, -offset));
    nextHigh = Math.min(Number.MAX_VALUE, shiftLogPrice(high, offset));
  } else {
    const span = (high - low) * factor;
    if (!Number.isFinite(span)) return range;
    nextLow = Math.max(0, low + ((high - low) - span) / 2);
    nextHigh = Math.min(Number.MAX_VALUE, nextLow + span);
  }
  if (!(nextHigh > nextLow) || (factor < 1 && nextHigh - nextLow < nextHigh * Number.EPSILON * 8)) {
    return range;
  }
  return { low: nextLow, high: nextHigh, mode };
}

/** Dragging the chart downward moves each existing price downward by deltaY pixels. */
export function panPriceRange(range: ChartPriceRange, deltaY: number, plotHeight: number): ChartPriceRange {
  if (!Number.isFinite(deltaY) || !Number.isFinite(plotHeight) || plotHeight <= 0 || deltaY === 0) return range;
  const { low, high, mode } = range;
  if (mode === "log") {
    const offset = logDistance(high, low) * (deltaY / plotHeight);
    // Limit the translation of the whole interval, preserving its log span at either edge.
    const limited = Math.max(logDistance(Number.MIN_VALUE, low), Math.min(logDistance(Number.MAX_VALUE, high), offset));
    const nextLow = Math.max(Number.MIN_VALUE, shiftLogPrice(low, limited));
    const nextHigh = Math.min(Number.MAX_VALUE, shiftLogPrice(high, limited));
    return nextHigh > nextLow ? { low: nextLow, high: nextHigh, mode } : range;
  }
  const span = high - low;
  const offset = Math.max(-low, Math.min(Number.MAX_VALUE - high, span * (deltaY / plotHeight)));
  const nextLow = low + offset;
  const nextHigh = high + offset;
  return nextHigh > nextLow ? { low: nextLow, high: nextHigh, mode } : range;
}
