import type { CandleViewport } from "./chart-viewport.js";

export interface ChartTimeAxisTick {
  readonly index: number;
  /** Center of the label, which may move inward to avoid clipping its text. */
  readonly x: number;
  readonly width: number;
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

const MAX_TICKS = 40;
const MIN_TICK_SPACING = 84;
const LABEL_GAP = 12;

/**
 * Places date labels only at visible real candles, leaving blank pan regions
 * undated. Pass null until the history origin is confirmed; its marker then
 * takes precedence over nearby date labels when the first candle is visible.
 */
export function layoutChartTimeAxis(
  viewport: CandleViewport,
  total: number,
  plot: { readonly left: number; readonly width: number },
  measureLabel: (index: number, previous: number | null) => number,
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
  const lastIndex = Math.min(total - 1, Math.floor(end - 0.5));
  if (firstIndex > lastIndex) return empty;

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
  // Estimate density from the real candle span (blank pan margins get no grid).
  // Every chosen date is still measured before placement, including outliers.
  const firstWidth = measureLabel(firstIndex, null);
  const sampleWidth = Number.isFinite(firstWidth) && firstWidth >= 0 && firstWidth <= plot.width
    ? firstWidth : 0;
  const targetSpacing = Math.max(MIN_TICK_SPACING, sampleWidth + 32);
  const indexSpacing = Math.max(1, Math.ceil(targetSpacing / (plot.width / viewport.count)));
  const firstLabelX = clampedLeft(center(firstIndex), sampleWidth) + sampleWidth / 2;
  const lastLabelX = clampedLeft(center(lastIndex), sampleWidth) + sampleWidth / 2;
  const labelSpan = lastLabelX - firstLabelX;
  const candidateCount = Math.min(MAX_TICKS, 1 + Math.floor(labelSpan / targetSpacing),
    1 + Math.floor((lastIndex - firstIndex) / indexSpacing));
  for (let slot = 0; slot < candidateCount; slot += 1) {
    let index = firstIndex;
    if (slot > 0) {
      const x = firstLabelX + (slot / (candidateCount - 1)) * labelSpan;
      index = slot === candidateCount - 1 ? lastIndex
        : Math.round(viewport.start + ((x - plot.left) / plot.width) * viewport.count - 0.5);
    }
    if (index === 0 && startMarker) continue;
    const previous = ticks[ticks.length - 1];
    const width = index === firstIndex ? firstWidth : measureLabel(index, previous?.index ?? null);
    if (!Number.isFinite(width) || width < 0 || width > plot.width) continue;
    const left = clampedLeft(center(index), width);
    if (startMarker && left < startMarker.left + startMarker.width + LABEL_GAP
      && left + width + LABEL_GAP > startMarker.left) continue;
    if (previous && left < previous.x + previous.width / 2 + LABEL_GAP) continue;
    ticks.push({ index, x: left + width / 2, width });
  }
  return { ticks, startMarker };
}
