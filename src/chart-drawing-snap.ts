import { projectChartCrosshair, type ChartPoint } from "./chart-crosshair.js";
import { isAnchor, type DrawingAnchor } from "./chart-drawing-model.js";
import {
  drawingAnchorAt, projectDrawingAnchor, type DrawingView,
} from "./chart-drawing-projection.js";
import { priceToY, yToPrice } from "./chart-price-scale.js";

const axisSlope = Math.tan(Math.PI / 8);
const pixelEpsilon = 1e-7;

export type MagnetMode = "off" | "weak" | "strong";

/** Compare displayed distances so log scales, price precision and zoom share one sensitivity. */
export function magnetAnchor(point: ChartPoint, view: DrawingView, mode: MagnetMode): DrawingAnchor | null {
  if (mode === "off") return null;
  const hit = projectChartCrosshair(point, view.plot, view.viewport, view.candles.length, view);
  if (!hit || hit.index === null) return null;
  const bar = view.candles[hit.index];
  let nearest: DrawingAnchor | null = null;
  let distance = mode === "weak" ? 8 + pixelEpsilon : Infinity;
  for (const price of [bar.open, bar.high, bar.low, bar.close]) {
    if (price === undefined || price < view.low || price > view.high) continue;
    const delta = Math.abs(priceToY(price, view.plot, view) - point.y);
    if (delta < distance) {
      distance = delta;
      nearest = { time: bar.openTime, price };
    }
  }
  return isAnchor(nearest) ? nearest : null;
}

/** Constrain an endpoint to the closest multiple of 45° on the displayed chart. */
export function snapDrawingAnchor(fixed: DrawingAnchor, target: DrawingAnchor, view: DrawingView, exact = false): DrawingAnchor {
  if (!Number.isFinite(target.price) || !Number.isSafeInteger(target.time)) return fixed;
  const projection = exact ? "exact" : "candle";
  const a = projectDrawingAnchor(fixed, view, projection);
  const b = projectDrawingAnchor(target, view, projection);
  const dx = b.x - a.x, dy = b.y - a.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return target;

  const { plot, viewport } = view;
  const bottom = plot.top + plot.height;
  const horizontal = a.y >= plot.top && a.y <= bottom ? { time: target.time, price: fixed.price } : target;
  if (Math.abs(dy) <= Math.abs(dx) * axisSlope) return horizontal;
  if (Math.abs(dx) <= Math.abs(dy) * axisSlope) {
    return a.x >= plot.left && a.x <= plot.left + plot.width ? { time: fixed.time, price: target.price } : target;
  }

  // Keep the pointed candle unless a 45° diagonal would leave the price range.
  // Step back in displayed columns, which can span a weekend or extend into the future.
  let distance = Math.abs(dx);
  let time = target.time;
  const available = dy > 0 ? bottom - a.y : a.y - plot.top;
  if (distance > available + pixelEpsilon) {
    const spacing = plot.width / viewport.count;
    const columns = Math.ceil((distance - available - pixelEpsilon) / spacing);
    const x = exact ? a.x + Math.sign(dx) * available : b.x - Math.sign(dx) * columns * spacing;
    const clipped = drawingAnchorAt({ x, y: dy > 0 ? bottom : plot.top }, view, exact);
    if (!clipped) return horizontal;
    const offset = projectDrawingAnchor(clipped, view, projection).x - a.x;
    if (Math.sign(offset) !== Math.sign(dx)) return horizontal;
    distance = Math.abs(offset);
    time = clipped.time;
  }

  const y = a.y + Math.sign(dy) * distance;
  if (y < plot.top - pixelEpsilon || y > bottom + pixelEpsilon) return target;
  const price = yToPrice(Math.max(plot.top, Math.min(bottom, y)), plot, view);
  return Number.isFinite(price) && price >= 0 ? { time, price } : target;
}
