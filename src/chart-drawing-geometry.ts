import { arrowOutline, shapePath } from "./chart-drawing-shapes.js";
import { priceToY } from "./chart-price-scale.js";
import type { ChartPlot, ChartPoint } from "./chart-crosshair.js";
import { formatPriceDifference, formatQuotePrice } from "./price-format.js";
import {
  drawingAnchorCount, isArrowMark, isFibTimeTool, isFreehand, isMultiPoint, isPathTool, isRangeTool,
  type ChartDrawing, type DrawingAnchor, type DrawingTool,
} from "./chart-drawing-model.js";
import { candleSlot, projectDrawingAnchor, projectToolAnchor, type DrawingView } from "./chart-drawing-projection.js";

export interface DrawingSegment {
  readonly start: ChartPoint;
  readonly end: ChartPoint;
  readonly label?: string;
  readonly dashed?: boolean;
  readonly pitchforkMedian?: boolean;
}

// Clip each segment parametrically to the plot, keeping the slope even when
// both stored endpoints are outside the viewport and history is incomplete.
function clipSegment(start: ChartPoint, end: ChartPoint, plot: ChartPlot, enter = 0, leave = 1): DrawingSegment | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (![start.x, start.y, dx, dy].every(Number.isFinite)) return null;
  if (dx === 0 && dy === 0 && (!Number.isFinite(enter) || !Number.isFinite(leave))) return null;
  for (const [position, delta, min, max] of [
    [start.x, dx, plot.left, plot.left + plot.width],
    [start.y, dy, plot.top, plot.top + plot.height],
  ]) {
    if (delta === 0) {
      if (position < min || position > max) return null;
    } else {
      const first = (min - position) / delta;
      const second = (max - position) / delta;
      enter = Math.max(enter, Math.min(first, second));
      leave = Math.min(leave, Math.max(first, second));
      if (enter > leave) return null;
    }
  }
  return {
    start: { x: start.x + enter * dx, y: start.y + enter * dy },
    end: { x: start.x + leave * dx, y: start.y + leave * dy },
  };
}

/** Both parallel boundaries cover all three handles, including a width handle beyond the baseline. */
export function channelCorners(drawing: ChartDrawing, view: DrawingView): ChartPoint[] {
  if (drawing.tool !== "channel" || !drawing.end || !drawing.third) return [];
  const a = projectDrawingAnchor(drawing.start, view);
  const b = projectDrawingAnchor(drawing.end, view);
  const c = projectDrawingAnchor(drawing.third, view);
  if (![a.y, b.y, c.y].every(Number.isFinite)) return [];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0 && drawing.start.time !== drawing.end.time) {
    // Two equal-price anchors can project onto a single coarser candle.
    const left = Math.min(a.x, c.x);
    const right = Math.max(a.x, c.x);
    return [{ x: left, y: a.y }, { x: right, y: a.y }, { x: right, y: c.y }, { x: left, y: c.y }];
  }
  if (dx === 0) {
    if (dy === 0) return [];
    const top = Math.min(a.y, b.y, c.y);
    const bottom = Math.max(a.y, b.y, c.y);
    return [{ x: a.x, y: top }, { x: a.x, y: bottom }, { x: c.x, y: bottom }, { x: c.x, y: top }];
  }
  const left = Math.min(a.x, b.x, c.x);
  const right = Math.max(a.x, b.x, c.x);
  const yAt = (x: number) => a.y + dy * ((x - a.x) / dx);
  const offset = c.y - yAt(c.x);
  const leftY = yAt(left);
  const rightY = yAt(right);
  return [{ x: left, y: leftY }, { x: right, y: rightY },
    { x: right, y: rightY + offset }, { x: left, y: leftY + offset }];
}

function elapsedTime(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes % 1440 / 60);
  const parts: string[] = [];
  if (days) parts.push(`${days}天`);
  if (hours) parts.push(`${hours}小时`);
  if (minutes % 60 || !parts.length) parts.push(`${minutes % 60}分`);
  return parts.join(" ");
}

function loadedBarIndex(time: number, view: DrawingView): number | null {
  const index = candleSlot(time, view);
  // A sub-period anchor may be inside its larger candle. A market gap, or
  // an extrapolated slot outside the cache, has no observed bar to count.
  return Number.isInteger(index) && index >= 0 && index < view.candles.length ? index : null;
}

export function drawingRangeLabel(drawing: ChartDrawing, view: DrawingView): string[] {
  if (!isRangeTool(drawing.tool) || !drawing.end) return [];
  const { start, end } = drawing;
  const lines: string[] = [];
  if (drawing.tool !== "date-range") {
    const delta = end.price - start.price;
    const sign = delta < 0 ? "−" : delta > 0 ? "+" : "";
    const amount = sign + formatPriceDifference(delta, view.quoteDigits);
    const percent = Math.abs(delta / start.price) * 100;
    const change = start.price > 0 && Number.isFinite(percent) ? `（${sign}${percent.toFixed(2)}%）` : "";
    lines.push(`价差 ${amount}${change}`);
  }
  if (drawing.tool !== "price-range") {
    const from = loadedBarIndex(start.time, view);
    const to = loadedBarIndex(end.time, view);
    const bars = from !== null && to !== null ? ` · ${Math.abs(to - from)} 根` : "";
    lines.push(`${elapsedTime(Math.abs(end.time - start.time))}${bars}`);
  }
  return lines;
}

/** Leave room for an arrow even for a perfectly horizontal or vertical measurement. */
export function rangeCorners(tool: DrawingTool, a: ChartPoint, b: ChartPoint): [ChartPoint, ChartPoint] {
  if (tool === "price-range" && Math.abs(a.x - b.x) < 18) {
    const x = (a.x + b.x) / 2;
    return [{ x: x - 9, y: a.y }, { x: x + 9, y: b.y }];
  }
  if (tool === "date-range" && Math.abs(a.y - b.y) < 18) {
    const y = (a.y + b.y) / 2;
    return [{ x: a.x, y: y - 9 }, { x: b.x, y: y + 9 }];
  }
  return [a, b];
}

const zoneSteps = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144];
const trendTimeSteps = [0, 0.382, 0.5, 0.618, 1, 1.618, 2, 2.618];

/** Use signed chart columns, so non-trading gaps stay compressed and reversed legs project left. */
export function fibTimeLevels(drawing: ChartDrawing, view: DrawingView): { x: number; label: string }[] {
  if (!isFibTimeTool(drawing.tool) || !drawing.end) return [];
  const trendBased = drawing.tool === "trend-fib-time";
  const origin = trendBased ? drawing.third : drawing.start;
  if (!origin) return [];
  const start = candleSlot(drawing.start.time, view, "exact");
  const span = candleSlot(drawing.end.time, view, "exact") - start;
  const base = trendBased ? candleSlot(origin.time, view, "exact") : start;
  if (!span || !Number.isFinite(span) || !Number.isFinite(base)) return [];
  const { plot, viewport } = view;
  return (trendBased ? trendTimeSteps : zoneSteps).map(step => ({
    x: plot.left + (base + step * span + 0.5 - viewport.start) / viewport.count * plot.width,
    label: String(step),
  }));
}

/** Keep the head in screen pixels and attach it only to the real tip, never a clipping edge. */
function arrowWings(a: ChartPoint, b: ChartPoint, plot: ChartPlot): ChartPoint[] {
  if (b.x < plot.left || b.x > plot.left + plot.width || b.y < plot.top || b.y > plot.top + plot.height) return [];
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!length || !Number.isFinite(length)) return [];
  const scale = Math.min(12 / length, 0.6);
  const x = dx * scale, y = dy * scale;
  return [-1, 1].map(side => ({ x: b.x - x + side * y * 0.45, y: b.y - y - side * x * 0.45 }));
}

export function pathArrowWings(path: readonly ChartPoint[], plot: ChartPlot): ChartPoint[] {
  return path.length < 2 ? [] : arrowWings(path[path.length - 2], path[path.length - 1], plot);
}

/** One continuous path is used for rendering (including translucent ink) and hit testing. */
export function drawingPath(drawing: ChartDrawing, view: DrawingView): ChartPoint[] {
  const project = (anchor: DrawingAnchor) => projectDrawingAnchor(anchor, view, "exact");
  const start = project(drawing.start);
  if (isArrowMark(drawing.tool)) {
    if (drawing.tool === "arrow-marker") return drawing.end ? arrowOutline(project(drawing.end), start, false) : [];
    const tail = { x: start.x, y: start.y + (drawing.tool === "arrow-up" ? 22 : -22) };
    return arrowOutline(start, tail, true);
  }
  if (isFreehand(drawing.tool) || isMultiPoint(drawing.tool)) {
    const path = [start, ...(drawing.points ?? []).map(project)];
    return path.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)) ? path : [];
  }
  if (!drawing.end) return [];
  const end = project(drawing.end);
  const third = drawing.third && project(drawing.third);
  const fourth = drawing.fourth && project(drawing.fourth);
  const path = shapePath(drawing.tool, start, end, third, fourth);
  // A change of scale can align three previously valid points. Keep the
  // baseline selectable so the user can still adjust the third point.
  if (!path.length && third && !fourth && Number.isFinite(third.y)) return shapePath(drawing.tool, start, end);
  return path;
}

export function drawingSegments(
  drawing: ChartDrawing, view: DrawingView, timeLevels = fibTimeLevels(drawing, view),
): DrawingSegment[] {
  const { plot } = view;
  const a = projectToolAnchor(drawing.tool, drawing.start, view);
  const result: DrawingSegment[] = [];
  function add(start: ChartPoint, end: ChartPoint, style?: Pick<DrawingSegment, "label" | "dashed">): void {
    const line = clipSegment(start, end, plot);
    if (line) result.push(style ? { ...line, ...style } : line);
  }
  if (isPathTool(drawing.tool)) {
    const path = drawingPath(drawing, view);
    for (let i = 1; i < path.length; i++) add(path[i - 1], path[i]);
    if (drawing.tool === "path") {
      for (const wing of pathArrowWings(path, plot)) add(path[path.length - 1], wing);
    }
    return result;
  }
  if (drawing.tool === "horizontal" || drawing.tool === "cross-line") {
    add({ x: plot.left, y: a.y }, { x: plot.left + plot.width, y: a.y });
  } else if (drawing.tool === "horizontal-ray") {
    if (a.x <= plot.left + plot.width) add(a, { x: plot.left + plot.width, y: a.y });
  }
  if (drawing.tool === "vertical" || drawing.tool === "cross-line") {
    add({ x: a.x, y: plot.top }, { x: a.x, y: plot.top + plot.height });
  } else if (drawing.end) {
    const b = projectToolAnchor(drawing.tool, drawing.end, view);
    if (isFibTimeTool(drawing.tool)) {
      add(a, b, { dashed: true });
      if (drawing.third) add(b, projectToolAnchor(drawing.tool, drawing.third, view), { dashed: true });
      for (const { x, label } of timeLevels) {
        add({ x, y: plot.top }, { x, y: plot.top + plot.height }, { label });
      }
    } else if (drawing.tool === "trend" || (drawingAnchorCount(drawing.tool) === 3 && !drawing.third)) {
      add(a, b);
    } else if (drawing.tool === "arrow") {
      add(a, b);
      for (const wing of arrowWings(a, b, plot)) add(b, wing);
    } else if (drawing.tool === "ray" || drawing.tool === "extended") {
      const direction = a.x === b.x && a.y === b.y && drawing.start.time !== drawing.end.time
        ? { x: a.x + Math.sign(drawing.end.time - drawing.start.time), y: a.y } : b;
      const line = clipSegment(a, direction, plot, drawing.tool === "ray" ? 0 : -Infinity, Infinity);
      if (line) result.push(line);
    } else if (drawing.tool === "channel") {
      const corners = channelCorners(drawing, view);
      if (!corners.length) {
        add(a, b);
      } else {
        const [first, second, oppositeSecond, oppositeFirst] = corners;
        const midpoint = (p: ChartPoint, q: ChartPoint) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
        add(first, second);
        add(oppositeFirst, oppositeSecond);
        add(midpoint(first, oppositeFirst), midpoint(second, oppositeSecond), { dashed: true });
      }
    } else if (drawing.tool === "triangle" && drawing.third) {
      const c = projectDrawingAnchor(drawing.third, view);
      add(a, b);
      add(b, c);
      add(c, a);
    } else if (drawing.tool === "pitchfork" && drawing.third) {
      const c = projectDrawingAnchor(drawing.third, view);
      // The classic median passes through the displayed midpoint, including on log axes.
      const dx = (b.x + c.x) / 2 - a.x;
      const dy = (b.y + c.y) / 2 - a.y;
      for (const p of [a, b, c]) {
        const ray = clipSegment(p, { x: p.x + dx, y: p.y + dy }, plot, 0, Infinity);
        if (ray) result.push(p === a ? { ...ray, pitchforkMedian: true } : ray);
      }
      add(b, c, { dashed: true });
    } else if (drawing.tool === "fib-extension" && drawing.third) {
      const c = projectDrawingAnchor(drawing.third, view);
      add(a, b, { dashed: true });
      add(b, c, { dashed: true });
      const right = plot.left + plot.width;
      if (c.x >= right) return result;
      const delta = drawing.end.price - drawing.start.price;
      let lastPrice: number | undefined;
      for (const percentage of [0, 38.2, 61.8, 100, 161.8, 200, 261.8]) {
        // As with retracements, derive the quote price before applying the chart scale.
        const price = drawing.third.price + delta * (percentage / 100);
        if (price <= 0 || price < view.low || price > view.high || price === lastPrice) continue;
        const y = priceToY(price, plot, view);
        add({ x: c.x, y }, { x: right, y }, { label: `${percentage}% ${formatQuotePrice(price, view.quoteDigits)}` });
        lastPrice = price;
      }
    } else if (drawing.tool === "rectangle" || isRangeTool(drawing.tool)) {
      const [first, last] = rangeCorners(drawing.tool, a, b);
      const topRight = { x: last.x, y: first.y };
      const bottomLeft = { x: first.x, y: last.y };
      add(first, topRight);
      add(topRight, last);
      add(last, bottomLeft);
      add(bottomLeft, first);
      if (drawing.tool === "date-range" || drawing.tool === "price-range") {
        const horizontal = drawing.tool === "date-range";
        const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
        const tail = horizontal ? { x: a.x, y } : { x, y: a.y };
        const tip = horizontal ? { x: b.x, y } : { x, y: b.y };
        add(tail, tip);
        for (const wing of arrowWings(tail, tip, plot)) add(tip, wing);
      }
    } else if (drawing.tool === "fibonacci") {
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      for (const percentage of [0, 23.6, 38.2, 50, 61.8, 78.6, 100]) {
        const price = drawing.end.price + (drawing.start.price - drawing.end.price) * (percentage / 100);
        const y = priceToY(price, plot, view);
        add({ x: left, y }, { x: right, y }, { label: `${percentage}%` });
      }
    }
  }
  return result;
}
