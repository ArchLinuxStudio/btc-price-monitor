import type { Candle } from "./candle-intervals.js";
import type { RelativeAxis } from "./chart-price-axis.js";
import { projectChartCrosshair } from "./chart-crosshair.js";
import { slotOpen } from "./chart-time-axis.js";
import { priceToY, yToPrice } from "./chart-price-scale.js";
import type { ChartPlot, ChartPoint, ChartPriceRange } from "./chart-crosshair.js";
import type { CandleViewport } from "./chart-viewport.js";
import {
  isAnchor, isDrawing, isFibTimeTool, isPathTool, type ChartDrawing, type DrawingAnchor, type DrawingTool,
} from "./chart-drawing-model.js";

export interface DrawingView extends ChartPriceRange {
  readonly relative?: RelativeAxis;
  readonly quoteDigits?: number;
  readonly timeAxisTop?: number;
  readonly plot: ChartPlot;
  readonly viewport: CandleViewport;
  /** Exchange candles in ascending open-time order. */
  readonly candles: readonly (Pick<Candle, "openTime"> & Partial<Candle>)[];
  readonly intervalMs: number;
}

/** Snap to candle opens unless the tool requires continuous horizontal coordinates. */
export function drawingAnchorAt(point: ChartPoint, view: DrawingView, exact = false): DrawingAnchor | null {
  const hit = projectChartCrosshair(point, view.plot, view.viewport, view.candles.length, view);
  if (!hit) return null;
  const index = hit.index ?? hit.rightMarginIndex;
  if (index === undefined) return null;
  const time = exact
    ? timeAtSlot(view.viewport.start + (point.x - view.plot.left) / view.plot.width * view.viewport.count - 0.5, view)
    : slotOpen(index, view);
  const anchor = { time, price: hit.price };
  return isAnchor(anchor) ? anchor : null;
}

type TimeProjection = "candle" | "exact";

export function candleSlot(time: number, { candles, intervalMs }: DrawingView, projection: TimeProjection = "candle"): number {
  if (candles.length === 0 || !Number.isFinite(intervalMs) || intervalMs <= 0) return NaN;
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (candles[mid].openTime <= time) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) {
    const offset = (time - candles[0].openTime) / intervalMs;
    return projection === "exact" ? offset : Math.floor(offset);
  }
  const index = lo - 1;
  const open = candles[index].openTime;
  const offset = (time - open) / intervalMs;
  // Exact projections preserve the original time even when two anchors
  // fall in the same candle after an interval change.
  if (projection === "candle" && offset < 1) return index;
  if (lo === candles.length) return index + (projection === "exact" ? offset : Math.floor(offset));
  // Trading gaps occupy one column, regardless of the elapsed time.
  return index + (time - open) / (candles[lo].openTime - open);
}

export function projectDrawingAnchor(
  anchor: DrawingAnchor, view: DrawingView, projection: TimeProjection = "candle",
): ChartPoint {
  const { plot, viewport } = view;
  return {
    x: plot.left + ((candleSlot(anchor.time, view, projection) + 0.5 - viewport.start) / viewport.count) * plot.width,
    y: priceToY(anchor.price, plot, view),
  };
}

/** Project handles, strokes and hit tests with the same time precision. */
export function projectToolAnchor(tool: DrawingTool, anchor: DrawingAnchor, view: DrawingView): ChartPoint {
  const exact = isPathTool(tool) || isFibTimeTool(tool) || tool === "date-range" || tool === "price-range";
  return projectDrawingAnchor(anchor, view, exact ? "exact" : "candle");
}

/** Inverse of the exact projection, including fractional positions across session gaps. */
function timeAtSlot(position: number, view: DrawingView): number {
  const index = Math.floor(position);
  const open = slotOpen(index, view);
  return open + Math.round((position - index) * (slotOpen(index + 1, view) - open));
}

/** Seed opposite Bézier handles in screen space, then persist their own times and prices. */
export function doubleCurveControls(start: DrawingAnchor, end: DrawingAnchor, view: DrawingView): {
  third: DrawingAnchor; fourth: DrawingAnchor;
} {
  const { plot, viewport } = view;
  const a = projectDrawingAnchor(start, view, "exact");
  const b = projectDrawingAnchor(end, view, "exact");
  const offsetX = (b.y - a.y) * 0.3, offsetY = (a.x - b.x) * 0.3;
  function control(origin: ChartPoint, direction: number, fallback: DrawingAnchor): DrawingAnchor {
    const x = Math.max(0, Math.min(plot.width, origin.x + direction * offsetX - plot.left));
    const y = Math.max(plot.top, Math.min(plot.top + plot.height, origin.y + direction * offsetY));
    const time = timeAtSlot(viewport.start + x / plot.width * viewport.count - 0.5, view);
    const anchor = { time, price: yToPrice(y, plot, view) };
    return isAnchor(anchor) ? anchor : fallback;
  }
  return { third: control(a, 1, start), fourth: control(b, -1, end) };
}

function shiftDrawingTime(time: number, bars: number, view: DrawingView): number {
  if (bars === 0) return time;
  const position = candleSlot(time, view);
  const index = Math.floor(position);
  const target = index + bars;
  const open = slotOpen(target, view);
  if (Number.isInteger(position)) {
    // Preserve a finer-period anchor's offset within its displayed candle.
    return open + (time - slotOpen(index, view));
  }
  // An existing anchor in a compressed gap keeps its relative position in
  // the destination interval. It may now fall within an observed candle.
  return open + Math.round((position - index) * (slotOpen(target + 1, view) - open));
}

/** Translate by observed chart columns so a session gap cannot stretch a drawing. */
export function translateDrawing(
  drawing: ChartDrawing, from: DrawingAnchor, to: DrawingAnchor, view: DrawingView,
): ChartDrawing | null {
  const exact = isPathTool(drawing.tool);
  const projection = exact ? "exact" : "candle";
  const bars = candleSlot(to.time, view, projection) - candleSlot(from.time, view, projection);
  if (!Number.isFinite(bars) || (!exact && !Number.isSafeInteger(bars))) return null;
  const move = (anchor: DrawingAnchor): DrawingAnchor => ({
    time: exact ? timeAtSlot(candleSlot(anchor.time, view, "exact") + bars, view)
      : shiftDrawingTime(anchor.time, bars, view),
    price: view.mode === "log"
      ? anchor.price * (to.price / from.price)
      : anchor.price + (to.price - from.price),
  });
  const translated: ChartDrawing = {
    ...drawing,
    start: move(drawing.start),
    ...(drawing.end && { end: move(drawing.end) }),
    ...(drawing.third && { third: move(drawing.third) }),
    ...(drawing.fourth && { fourth: move(drawing.fourth) }),
    ...(drawing.points && { points: drawing.points.map(move) }),
  };
  return isDrawing(translated) ? translated : null;
}
