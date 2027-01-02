import type { ChartPriceRange, PriceScaleMode } from "./chart-price-scale.js";
import { priceToY } from "./chart-price-scale.js";
import { formatQuotePrice } from "./price-format.js";

// A 12px axis label gets two and a half lines of room on the price scale.
const PRICE_TICK_SPACING = 30;
const MIN_LINEAR_TICK_SPACING = 24;
const MAX_PRICE_TICKS = 256;
const NICE_STEP_MULTIPLIERS = [1, 2, 2.5, 4, 5, 10] as const;
const preciseFormats = new Map<number, Intl.NumberFormat>();

export type RelativeMode = "percent" | "indexed";
export interface RelativeAxis {
  readonly kind: RelativeMode;
  readonly base: number;
  readonly digits: number;
}

/** Only labels and grid intervals change. Every canvas still projects actual prices. */
export function relativeAxis(kind: RelativeMode | undefined, base: number, range: ChartPriceRange, height: number): RelativeAxis | undefined {
  if (!kind || range.mode === "log" || !Number.isFinite(base) || base <= 0 || !Number.isFinite(range.high / base * 100)) return;
  const span = (range.high - range.low) / base * 100;
  if (!(span > 0)) return;
  const step = span / Math.max(1, Math.min(MAX_PRICE_TICKS, height / PRICE_TICK_SPACING));
  const digits = Math.min(14, Math.max(2, Math.ceil(-Math.log10(step)) + 1));
  return { kind, base, digits };
}

function relativeValue(price: number, { base, kind }: RelativeAxis): number {
  return kind === "percent" ? (price - base) / base * 100 : price / base * 100;
}

export function formatScaleLabel(
  price: number, range: ChartPriceRange & { relative?: RelativeAxis }, height: number, quoteDigits?: number,
): string {
  const axis = range.relative;
  if (!axis) return formatAxisPrice(price, range, height, quoteDigits);
  const value = relativeValue(price, axis);
  if (!Number.isFinite(value)) return "—";
  const amount = Math.abs(value);
  const text = amount >= 1e9 || (amount > 0 && amount < 1e-13 && axis.kind === "indexed")
    ? amount.toExponential(3) : amount.toFixed(axis.digits);
  if (axis.kind === "indexed") return text;
  const sign = Number(text) === 0 ? "" : value < 0 ? "−" : "+";
  return sign + text + "%";
}

export function scalePriceTicks(range: ChartPriceRange & { relative?: RelativeAxis }, height: number): readonly number[] {
  const { low, high, mode, relative } = range;
  // Aim for ten intervals on the main plot, with closer ticks in short windows.
  const spacing = Math.max(PRICE_TICK_SPACING, Math.min(height / 10, 80));
  if (!relative) return chartPriceTicks(low, high, height, mode, spacing);
  const from = relativeValue(low, relative), to = relativeValue(high, relative);
  if (!(to > from)) return [low];
  const ticks = linearTicks(from, to, height, true, spacing);
  const prices = ticks.map(value => relative.kind === "percent"
    ? relative.base + relative.base * (value / 100) : relative.base * (value / 100));
  return prices.filter((price, i) => price > 0 && price >= low && price <= high && (!i || price < prices[i - 1]));
}

/** Align decimals down the scale and add precision as a manual zoom narrows. */
export function formatAxisPrice(price: number, range?: ChartPriceRange, height = PRICE_TICK_SPACING, quoteDigits?: number): string {
  if (price === 0) return (0).toFixed(quoteDigits ?? 2);
  if (!range || !Number.isFinite(price) || !(price > 0) || !(height > 0)) return formatQuotePrice(price, quoteDigits);
  const intervals = Math.max(1, Math.min(MAX_PRICE_TICKS, height / PRICE_TICK_SPACING));
  const step = range.mode === "log" && range.high > range.low * 2
    ? price * Math.expm1((Math.log(range.high) - Math.log(range.low)) / intervals)
    : (range.high - range.low) / intervals;
  const logStep = Math.log10(Math.max(Number.MIN_VALUE, step));
  const ordinaryDigits = price >= 100 ? 2 : price >= 0.01 ? 4 : price >= 0.0001 ? 6 : 8;
  const digits = Math.max(quoteDigits ?? ordinaryDigits, Math.ceil(-logStep) + 1);
  if (price < 1e-8 || price >= 1e12 || digits > 20) {
    const precision = Math.min(16, Math.max(2, Math.ceil(Math.log10(price) - logStep) + 1));
    return price.toExponential(precision);
  }
  let format = preciseFormats.get(digits);
  if (!format) {
    format = new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
    preciseFormats.set(digits, format);
  }
  return format.format(price);
}

function logarithmicTicks(low: number, high: number, height: number, targetCount: number, spacing: number): readonly number[] {
  const range = { low, high, mode: "log" } as const;
  const plot = { top: 0, height };
  const minGap = Math.min(height, spacing);
  if (high < low * 5) {
    // Within one small price band use familiar decimal amounts at their true log positions.
    const ticks: number[] = [];
    for (const price of chartPriceTicks(low, high, height, "linear", spacing)) {
      const last = ticks.at(-1);
      if (last === undefined || priceToY(price, plot, range) - priceToY(last, plot, range) >= minGap) ticks.push(price);
    }
    return ticks.length ? ticks : [low];
  }
  const decades = Math.log10(high) - Math.log10(low);
  const step = decades / (targetCount - 1);
  const stride = Math.max(1, Math.ceil(step - 1e-12));
  const multiples = step > Math.log10(3) ? [1] : step > Math.log10(2) ? [3, 1]
    : step > Math.log10(1.4) ? [5, 2, 1] : [9, 8, 7, 6, 5, 4, 3, 2, 1];
  const ticks: number[] = [];
  const top = Math.floor(Math.log10(high) / stride) * stride;
  const bottom = Math.floor(Math.log10(low));
  for (let exponent = top; exponent >= bottom && ticks.length < MAX_PRICE_TICKS; exponent -= stride) {
    for (const multiple of multiples) {
      const price = Number(`${multiple}e${exponent}`);
      if (price > high || price < low || !Number.isFinite(price)) continue;
      const last = ticks.at(-1);
      if (last !== undefined && priceToY(price, plot, range) - priceToY(last, plot, range) < minGap) continue;
      ticks.push(price);
      if (ticks.length === MAX_PRICE_TICKS) break;
    }
  }
  return ticks.length ? ticks : [low];
}

/** Visible positive grid prices, descending; the supplied price scale is unchanged. */
export function chartPriceTicks(
  low: number, high: number, height: number, mode: PriceScaleMode = "linear", spacing = PRICE_TICK_SPACING,
): readonly number[] {
  if (!Number.isFinite(low) || !Number.isFinite(high) || !Number.isFinite(height)
    || height <= 0 || high <= 0 || low > high || (mode === "log" && low <= 0)) return [];
  if (low === high) return [high];

  const targetCount = Math.max(2, Math.min(MAX_PRICE_TICKS, height / spacing + 1));
  if (mode === "log") return logarithmicTicks(low, high, height, targetCount, spacing);
  return linearTicks(low, high, height, false, spacing);
}

function linearTicks(low: number, high: number, height: number, signed: boolean, spacing: number): number[] {
  const intervals = Math.max(1, Math.min(MAX_PRICE_TICKS - 1, height / spacing));
  const span = high - low;
  const floor = Math.max(Math.abs(high), Math.abs(low)) * Number.EPSILON;
  // Divide first only when subtraction overflows. The precision floor keeps
  // adjacent tick indices distinguishable even for a very narrow large-price range.
  const rawStep = Math.max(
    Number.MIN_VALUE,
    floor,
    Math.min(Number.MAX_VALUE, Number.isFinite(span) ? span / intervals : high / intervals - low / intervals),
  );
  const [coefficientText, exponentText] = rawStep.toExponential().split("e");
  const coefficient = Number(coefficientText);
  const exponent = Number(exponentText);
  const upperIndex = NICE_STEP_MULTIPLIERS.findIndex(candidate => candidate >= coefficient);
  let multiplier = NICE_STEP_MULTIPLIERS[upperIndex] ?? 10;
  const lower = NICE_STEP_MULTIPLIERS[upperIndex - 1];
  // Prefer the closer round price when it still leaves two label heights of room.
  // Keep the same numerical precision floor and work bound on huge canvases.
  if (lower !== undefined && coefficient - lower < multiplier - coefficient && Number.isFinite(span)) {
    const lowerStep = Number(`${lower}e${exponent}`);
    if (lowerStep >= floor && span / lowerStep <= Math.min(MAX_PRICE_TICKS - 1, height / MIN_LINEAR_TICK_SPACING)) {
      multiplier = lower;
    }
  }
  let step = Number(`${multiplier}e${exponent}`);
  if (!Number.isFinite(step)) {
    // The next nice step above 1e308 is outside JavaScript's finite range.
    multiplier = 1;
    step = Number(`1e${exponent}`);
  }

  const firstIndex = Math.floor(high / step) + 1;
  const ticks: number[] = [];
  for (let offset = 0; offset < MAX_PRICE_TICKS + 2 && ticks.length < MAX_PRICE_TICKS; offset += 1) {
    const index = firstIndex - offset;
    // Decimal construction avoids both 10 ** -324 underflow and multiplication
    // noise that would otherwise exclude a boundary tick such as 0.3.
    const price = Number(`${index * multiplier}e${exponent}`);
    if (price < low || (!signed && price <= 0)) break;
    if (!Number.isFinite(price) || price > high) continue;
    const previous = ticks.at(-1);
    if (previous === undefined || price < previous) ticks.push(price);
  }
  return ticks;
}
