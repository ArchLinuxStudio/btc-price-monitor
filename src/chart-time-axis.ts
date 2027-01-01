import type { CandleViewport } from "./chart-viewport.js";

export interface ChartTimeMark {
  readonly label: string;
  readonly weight: number;
  readonly major: boolean;
  readonly boundary?: "day" | "month" | "year";
}

export interface ChartTimeAxisTick {
  readonly index: number;
  /** Center of the label, which may move inward to avoid clipping its text. */
  readonly x: number;
  readonly width: number;
  readonly label: string;
  readonly major: boolean;
}

export interface ChartTimeAxisStartMarker {
  /** The real oldest candle center; the marker's stem stays at this coordinate. */
  readonly x: number;
  readonly left: number;
  readonly width: number;
}

export interface ChartTimeAxisLayout {
  readonly ticks: readonly ChartTimeAxisTick[];
  readonly startMarker: ChartTimeAxisStartMarker | null;
}

const MIN_TICK_SPACING = 52;
const LABEL_GAP = 12;

/** Drawings and time labels share actual opens across gaps and fixed intervals beyond the series. */
export function slotOpen(index: number, { candles, intervalMs }: {
  readonly candles: readonly { readonly openTime: number }[];
  readonly intervalMs: number;
}): number {
  const nearest = Math.max(0, Math.min(index, candles.length - 1));
  return candles[nearest].openTime + (index - nearest) * intervalMs;
}

/**
 * Extend ticks through visible future slots. Leave space before the first
 * candle undated and reserve room for the confirmed history origin.
 */
export function layoutChartTimeAxis(
  viewport: CandleViewport,
  total: number,
  plot: { readonly left: number; readonly width: number },
  markAt: (index: number, previousIndex: number) => ChartTimeMark,
  measureLabel: (label: string, major: boolean) => number,
  startMarkerWidth: number | null,
): ChartTimeAxisLayout {
  const empty: ChartTimeAxisLayout = { ticks: [], startMarker: null };
  const right = plot.left + plot.width;
  const end = viewport.start + viewport.count;
  if (!Number.isSafeInteger(total) || total <= 0
    || !Number.isFinite(viewport.start) || !Number.isFinite(viewport.count) || viewport.count <= 0
    || !Number.isFinite(plot.left) || !Number.isFinite(plot.width) || plot.width <= 0
    || !Number.isFinite(right) || !Number.isFinite(end)
    || (startMarkerWidth !== null
      && (!Number.isFinite(startMarkerWidth) || startMarkerWidth <= 0))) return empty;

  const firstIndex = Math.max(0, Math.ceil(viewport.start - 0.5));
  const lastIndex = Math.floor(end - 0.5);
  if (firstIndex >= total || firstIndex > lastIndex || !Number.isSafeInteger(lastIndex)) return empty;

  const center = (index: number): number =>
    plot.left + ((index + 0.5 - viewport.start) / viewport.count) * plot.width;
  const clampedLeft = (x: number, width: number): number =>
    Math.min(right - width, Math.max(plot.left, x - width / 2));
  let startMarker: ChartTimeAxisStartMarker | null = null;
  if (firstIndex === 0 && startMarkerWidth !== null) {
    const width = Math.min(plot.width, startMarkerWidth);
    const x = Math.min(right, Math.max(plot.left, center(0)));
    startMarker = { x, left: clampedLeft(x, width), width };
  }

  const ticks: ChartTimeAxisTick[] = [];
  const candidates = [];
  for (let index = firstIndex; index < total && index <= lastIndex; index++) {
    if (index === 0 && startMarker) continue;
    candidates.push({ index, mark: markAt(index, index - 1) });
  }
  // Future dates have no candle cache. Sample at pixel resolution on dense
  // charts and compare successive samples to retain calendar boundaries.
  const stride = Math.max(1, Math.floor(viewport.count / plot.width));
  for (let index = total; index <= lastIndex; index += stride) {
    candidates.push({ index, mark: markAt(index, index === total ? total - 1 : index - stride) });
  }
  // A year or month boundary keeps its priority as the last candle rolls over.
  // At the far pan limit, protect the only remaining observed label.
  const priority = (index: number, mark: ChartTimeMark): number =>
    firstIndex === total - 1 && index === firstIndex ? Infinity : mark.weight;
  candidates.sort((a, b) => priority(b.index, b.mark) - priority(a.index, a.mark) || a.index - b.index);
  const regularWidths = new Map<string, number>();
  const majorWidths = new Map<string, number>();
  for (const { index, mark } of candidates) {
    const x = center(index);
    let lo = 0, hi = ticks.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (ticks[mid].index < index) lo = mid + 1;
      else hi = mid;
    }
    const before = ticks[lo - 1];
    const after = ticks[lo];
    if (before && x - center(before.index) < MIN_TICK_SPACING) continue;
    if (after && center(after.index) - x < MIN_TICK_SPACING) continue;
    const widths = mark.major ? majorWidths : regularWidths;
    let width = widths.get(mark.label);
    if (width === undefined) {
      width = measureLabel(mark.label, mark.major);
      widths.set(mark.label, width);
    }
    if (!Number.isFinite(width) || width < 0 || width > plot.width) continue;
    const left = clampedLeft(x, width);
    if (startMarker && left < startMarker.left + startMarker.width + LABEL_GAP
      && left + width + LABEL_GAP > startMarker.left) continue;
    if (before && left < before.x + before.width / 2 + LABEL_GAP) continue;
    if (after && left + width + LABEL_GAP > after.x - after.width / 2) continue;
    ticks.splice(lo, 0, { index, x: left + width / 2, width, label: mark.label, major: mark.major });
  }
  return { ticks, startMarker };
}
