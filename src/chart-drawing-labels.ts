import type { DrawingAnchor, DrawingTool } from "./chart-drawing-model.js";
import type { ChartPlot } from "./chart-crosshair.js";
import { fibLevelColor, type DrawingColors } from "./chart-drawing-colors.js";
import type { LabelBox } from "./chart-drawing-text.js";
import type { DrawingSegment } from "./chart-drawing-geometry.js";
import { projectDrawingAnchor, type DrawingView } from "./chart-drawing-projection.js";
import { formatScaleLabel } from "./chart-price-axis.js";

/** The last object painted (selection or preview) gets first choice of axis space. */
export function paintCrossLineMarkers(
  ctx: CanvasRenderingContext2D, anchors: readonly DrawingAnchor[], view: DrawingView,
  bounds: Pick<DOMRect, "width" | "height">, formatTime: (time: number) => string, colors: DrawingColors,
  reserved: readonly LabelBox[],
): LabelBox[] {
  const { plot } = view;
  const right = plot.left + plot.width;
  const bottom = plot.top + plot.height;
  const axisTop = view.timeAxisTop ?? bottom;
  const height = 20;
  const occupied = reserved.slice();
  ctx.save();
  ctx.font = "600 11px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  function marker(text: string, left: number, top: number, width: number): void {
    if (width < 12 || occupied.some(box => left < box.left + box.width + 2 && left + width + 2 > box.left
      && top < box.top + box.height + 2 && top + height + 2 > box.top)) return;
    occupied.push({ left, top, width, height });
    ctx.fillStyle = colors.tools["cross-line"];
    ctx.fillRect(left, top, width, height);
    ctx.fillStyle = colors.markerText;
    ctx.fillText(text, left + width / 2, top + height / 2, width - 8);
  }
  for (let i = anchors.length - 1; i >= 0; i--) {
    const anchor = anchors[i];
    const { x, y } = projectDrawingAnchor(anchor, view);
    if (y >= plot.top && y <= bottom && plot.height >= height) {
      const price = formatScaleLabel(anchor.price, view, plot.height, view.quoteDigits);
      marker(price, right, Math.max(plot.top, Math.min(bottom - height, y - height / 2)), bounds.width - right);
    }
    if (x >= plot.left && x <= right && bounds.height - axisTop >= height) {
      const time = formatTime(anchor.time);
      const width = Math.min(plot.width, Math.ceil(ctx.measureText(time).width) + 14);
      marker(time, Math.max(plot.left, Math.min(right - width, x - width / 2)), (axisTop + bounds.height - height) / 2, width);
    }
  }
  ctx.restore();
  return occupied.slice(reserved.length);
}

/** Put the level on the other side of the pivot when the future margin is narrow. */
export function paintExtensionLabels(
  ctx: CanvasRenderingContext2D, segments: readonly DrawingSegment[], plot: ChartPlot, colors: DrawingColors, legendBottom = 0,
): LabelBox[] {
  const boxes: LabelBox[] = [];
  const height = 16;
  const topLimit = Math.max(plot.top, legendBottom);
  if (plot.width < 40 || plot.top + plot.height - topLimit < height) return boxes;
  ctx.save();
  ctx.textBaseline = "middle";
  for (const { label, start, end } of segments) {
    if (!label || start.y < topLimit - height / 2) continue;
    const width = Math.min(plot.width, Math.ceil(ctx.measureText(label).width) + 10);
    const left = start.x + width + 10 <= end.x ? start.x + 8 : Math.max(plot.left, start.x - width - 8);
    const top = Math.max(topLimit, Math.min(plot.top + plot.height - height, start.y - height / 2));
    if (boxes.some(box => Math.abs(box.top - top) < height + 1)) continue;
    ctx.fillStyle = colors.label;
    ctx.fillRect(left, top, width, height);
    ctx.fillStyle = fibLevelColor(colors, "fib-extension", label, true);
    ctx.fillText(label, left + 5, top + height / 2, width - 10);
    boxes.push({ left, top, width, height });
  }
  ctx.restore();
  return boxes;
}

/** Keep the origin and unit interval legible when several time ratios fall close together. */
export function paintFibTimeLabels(
  ctx: CanvasRenderingContext2D, segments: readonly DrawingSegment[], plot: ChartPlot, colors: DrawingColors,
  tool: DrawingTool, legendBottom: number,
): LabelBox[] {
  const height = 18;
  const top = Math.max(plot.top, legendBottom) + 4;
  const boxes: LabelBox[] = [];
  if (top + height > plot.top + plot.height || plot.width < 24) return boxes;
  ctx.save();
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const priority = (s: DrawingSegment) => s.label === "0" || s.label === "1" ? 0 : 1;
  for (const { label, start } of segments.filter(s => s.label).sort((a, b) => priority(a) - priority(b))) {
    if (!label) continue;
    const width = Math.ceil(ctx.measureText(label).width) + 10;
    if (width > plot.width) continue;
    const left = Math.max(plot.left, Math.min(plot.left + plot.width - width, start.x - width / 2));
    if (boxes.some(b => left < b.left + b.width + 3 && left + width + 3 > b.left)) continue;
    ctx.fillStyle = colors.label;
    ctx.fillRect(left, top, width, height);
    ctx.fillStyle = fibLevelColor(colors, tool, label, true);
    ctx.fillText(label, left + width / 2, top + height / 2);
    boxes.push({ left, top, width, height });
  }
  ctx.restore();
  return boxes;
}
