import { prepareChartCanvas } from "./chart-canvas.js";
import type { ChartPoint } from "./chart-crosshair.js";
import { paintDrawingText, type LabelBox } from "./chart-drawing-text.js";
import { drawingColors, fibLevelColor, type DrawingColors } from "./chart-drawing-colors.js";
import { paintCrossLineMarkers, paintExtensionLabels, paintFibTimeLabels } from "./chart-drawing-labels.js";
import { HIGHLIGHTER_WIDTH, paintDrawingPath } from "./chart-drawing-path.js";
import {
  channelCorners, drawingPath, drawingRangeLabel, drawingSegments, fibTimeLevels, rangeCorners,
} from "./chart-drawing-geometry.js";
import {
  isArrowMark, isFibTimeTool, isFreehand, isMultiPoint, isPathTool, isRangeTool, type ChartDrawing, type DrawingAnchor,
} from "./chart-drawing-model.js";
import { projectDrawingAnchor, projectToolAnchor, type DrawingView } from "./chart-drawing-projection.js";

const anchorHandles = ["start", "end", "third", "fourth"] as const;
/** A numeric handle indexes the points after the start of a multi-point drawing. */
export type Handle = typeof anchorHandles[number] | "body" | number;

interface DrawingScene {
  readonly drawings: readonly ChartDrawing[];
  readonly selected: number;
  readonly edit: ChartDrawing | null;
  readonly preview?: ChartDrawing;
  readonly cursor?: { tool: "brush" | "highlighter"; point: ChartPoint };
}

function lineDistance(point: ChartPoint, a: ChartPoint, b: ChartPoint): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

/** A solid marker can be wider than the normal hit tolerance. Include its filled interior. */
function hitsMarker(point: ChartPoint, path: ChartPoint[]): boolean {
  let inside = false;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (lineDistance(point, a, b) <= 6) return true;
    if ((a.y > point.y) !== (b.y > point.y)
      && point.x < a.x + (b.x - a.x) * (point.y - a.y) / (b.y - a.y)) inside = !inside;
  }
  return inside;
}

/** Hit testing uses the labels and stacking order of the painted overlay. */
export class DrawingPainter {
  private readonly overlay = document.querySelector<HTMLCanvasElement>("#drawing-canvas")!;
  private readonly legend = document.querySelector<HTMLElement>("#chart-legend")!;
  private readonly labels = new Map<number, LabelBox[]>();
  private readonly crossings: DrawingAnchor[] = [];
  private readonly isLocked: (drawing: ChartDrawing) => boolean;
  private readonly editingIndex: () => number | undefined;

  constructor(isLocked: (drawing: ChartDrawing) => boolean, editingIndex: () => number | undefined) {
    this.isLocked = isLocked;
    this.editingIndex = editingIndex;
  }

  paintAxisMarkers(
    ctx: CanvasRenderingContext2D, bounds: DOMRect, reserved: readonly LabelBox[],
    view: DrawingView | null, formatTime: (time: number) => string,
  ): LabelBox[] {
    if (!this.crossings.length || !view) return [];
    const colors = drawingColors(document.documentElement.dataset.theme);
    return paintCrossLineMarkers(ctx, this.crossings, view, bounds, formatTime, colors, reserved);
  }

  hit(
    point: ChartPoint, view: DrawingView, drawings: readonly ChartDrawing[], selected: number,
  ): { index: number; handle: Handle } | null {
    const { plot } = view;
    if (point.x < plot.left || point.x > plot.left + plot.width || point.y < plot.top || point.y > plot.top + plot.height) return null;
    const drawing = drawings[selected];
    if (drawing && drawing.tool !== "text" && !isFreehand(drawing.tool) && !this.isLocked(drawing)) {
      for (const handle of anchorHandles) {
        const anchor = drawing[handle];
        if (!anchor) continue;
        const p = projectToolAnchor(drawing.tool, anchor, view);
        if (Math.hypot(p.x - point.x, p.y - point.y) <= 8) return { index: selected, handle };
      }
      if (isMultiPoint(drawing.tool) && drawing.points) {
        for (const [handle, anchor] of drawing.points.entries()) {
          const p = projectToolAnchor(drawing.tool, anchor, view);
          if (Math.hypot(p.x - point.x, p.y - point.y) <= 8) return { index: selected, handle };
        }
      }
    }
    // Match paint order. The selected item is drawn above newer objects.
    const hitsBody = (i: number) => {
      if (this.labels.get(i)?.some(label => point.x >= label.left && point.x <= label.left + label.width
        && point.y >= label.top && point.y <= label.top + label.height)) return true;
      const target = drawings[i];
      if (isArrowMark(target.tool)) return hitsMarker(point, drawingPath(target, view));
      const tolerance = target.tool === "highlighter" ? HIGHLIGHTER_WIDTH / 2 + 2 : 6;
      return drawingSegments(target, view).some(line => lineDistance(point, line.start, line.end) <= tolerance);
    };
    if (drawing && hitsBody(selected)) return { index: selected, handle: "body" };
    for (let i = drawings.length - 1; i >= 0; i--) {
      if (i !== selected && hitsBody(i)) return { index: i, handle: "body" };
    }
    return null;
  }

  private paintRangeLabel(
    ctx: CanvasRenderingContext2D, drawing: ChartDrawing, view: DrawingView, colors: DrawingColors, color: string,
    a: ChartPoint, b: ChartPoint,
  ): LabelBox | null {
    const { plot } = view;
    const right = plot.left + plot.width;
    const bottom = plot.top + plot.height;
    const x0 = Math.max(plot.left, Math.min(a.x, b.x));
    const x1 = Math.min(right, Math.max(a.x, b.x));
    const y0 = Math.max(plot.top, Math.min(a.y, b.y));
    const y1 = Math.min(bottom, Math.max(a.y, b.y));
    if (!Number.isFinite(y0) || !Number.isFinite(y1) || x1 < x0 || y1 < y0) return null;

    const lines = drawingRangeLabel(drawing, view);
    const padding = 6;
    const lineHeight = 15;
    const width = Math.min(plot.width, Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width))) + 2 * padding);
    const height = lineHeight * lines.length + padding;
    const left = Math.max(plot.left, Math.min(right - width, (x0 + x1 - width) / 2));
    const limit = Math.max(plot.top, this.legend.offsetHeight + 2);
    if (bottom - height < limit) return null;
    const top = y0 >= limit + height + 4 ? y0 - height - 4
      : Math.max(limit, Math.min(bottom - height, y1 + 4));
    ctx.fillStyle = colors.rangeLabel;
    ctx.fillRect(left, top, width, height);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);
    ctx.fillStyle = colors.labelText;
    lines.forEach((line, i) => ctx.fillText(line, left + padding, top + 14 + i * lineHeight, Math.max(1, width - 2 * padding)));
    return { left, top, width, height };
  }

  private paint(
    ctx: CanvasRenderingContext2D, drawing: ChartDrawing, view: DrawingView, colors: DrawingColors, handles: boolean, index?: number,
  ): void {
    if (drawing.tool === "text") {
      if (index === undefined || index === this.editingIndex() || !drawing.text) return;
      const box = paintDrawingText(ctx, drawing.start, drawing.text, view, handles, colors);
      if (box) this.labels.set(index, [box]);
      return;
    }
    const selected = handles && index !== undefined;
    if (isPathTool(drawing.tool)) {
      paintDrawingPath(ctx, drawing, view, colors, selected, handles && (!selected || !this.isLocked(drawing)));
      return;
    }
    const color = (drawing.tool === "range" || drawing.tool === "price-range")
      && drawing.end && drawing.end.price < drawing.start.price
      ? colors.rangeDown : colors.tools[drawing.tool];
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    if (drawing.tool === "cross-line") this.crossings.push(drawing.start);
    const levels = fibTimeLevels(drawing, view);
    if (levels.length) {
      // Keep the alternating bands in phase even when their left edge is outside the plot.
      const { left, top, width, height } = view.plot;
      ctx.globalAlpha = 0.065;
      for (let i = 1; i < levels.length; i += 2) {
        const a = levels[i - 1].x, b = levels[i].x;
        const x = Math.max(left, Math.min(a, b));
        const end = Math.min(left + width, Math.max(a, b));
        if (end > x) ctx.fillRect(x, top, end - x, height);
      }
      ctx.globalAlpha = 1;
    }
    const boxCorners = isRangeTool(drawing.tool) && drawing.end
      ? rangeCorners(drawing.tool, projectToolAnchor(drawing.tool, drawing.start, view),
        projectToolAnchor(drawing.tool, drawing.end, view)) : null;
    const fillCorners = boxCorners ?? (drawing.tool === "rectangle" && drawing.end && colors.rectangleOpacity
      ? [projectToolAnchor(drawing.tool, drawing.start, view), projectToolAnchor(drawing.tool, drawing.end, view)] : null);
    if (drawing.tool === "channel" || fillCorners || drawing.tool === "triangle") {
      if (fillCorners) {
        ctx.globalAlpha = boxCorners ? colors.rangeOpacity : colors.rectangleOpacity;
        const [a, b] = fillCorners;
        ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      } else {
        ctx.globalAlpha = colors.channelOpacity;
        const corners = drawing.tool === "triangle" && drawing.end && drawing.third
          ? [drawing.start, drawing.end, drawing.third].map(anchor => projectDrawingAnchor(anchor, view))
          : channelCorners(drawing, view);
        if (corners.length && corners.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) {
          ctx.beginPath();
          ctx.moveTo(corners[0].x, corners[0].y);
          for (const corner of corners.slice(1)) ctx.lineTo(corner.x, corner.y);
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }
    const lineWidth = selected ? 2.5 : handles ? 2 : 1.5;
    ctx.lineWidth = lineWidth;
    let lastLabelY = -Infinity;
    const segments = drawingSegments(drawing, view, levels);
    for (const {start, end, label, dashed, pitchforkMedian} of segments) {
      ctx.setLineDash(dashed ? [5, 4] : []);
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      if (selected) {
        // Keep the selection visible along the full stroke, even with both anchors offscreen.
        ctx.strokeStyle = colors.selection;
        ctx.lineWidth = 9;
        ctx.globalAlpha = 0.32;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.lineWidth = lineWidth;
      }
      ctx.strokeStyle = label ? fibLevelColor(colors, drawing.tool, label)
        : drawing.tool === "pitchfork" && (pitchforkMedian || dashed) ? colors.pitchforkCenter : color;
      ctx.stroke();
      if (label && drawing.tool === "fibonacci" && end.x - start.x >= 34 && Math.abs(start.y - lastLabelY) >= 12) {
        ctx.fillStyle = fibLevelColor(colors, drawing.tool, label, true);
        ctx.fillText(label, start.x + 3, start.y - 2);
        lastLabelY = start.y;
      }
    }
    ctx.setLineDash([]);
    if (boxCorners) {
      const box = this.paintRangeLabel(ctx, drawing, view, colors, color, ...boxCorners);
      if (box && index !== undefined) this.labels.set(index, [box]);
    } else if (isFibTimeTool(drawing.tool)) {
      const boxes = paintFibTimeLabels(ctx, segments, view.plot, colors, drawing.tool, this.legend.offsetHeight);
      if (index !== undefined) this.labels.set(index, boxes);
    } else if (drawing.tool === "fib-extension") {
      const boxes = paintExtensionLabels(ctx, segments, view.plot, colors, this.legend.offsetHeight);
      if (index !== undefined) this.labels.set(index, boxes);
    }
    if (!handles || (selected && this.isLocked(drawing))) return;
    for (const handle of anchorHandles) {
      const anchor = drawing[handle];
      if (!anchor) continue;
      const {x, y} = projectToolAnchor(drawing.tool, anchor, view);
      const {plot} = view;
      if (!Number.isFinite(y) || x < plot.left - 5 || x > plot.left + plot.width + 5 || y < plot.top - 5 || y > plot.top + plot.height + 5) continue;
      ctx.beginPath();
      ctx.arc(x, y, selected ? 5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = colors.handle;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = selected ? colors.selection : color;
      ctx.stroke();
    }
  }

  /** Returns whether fixed cross-line markers need to be repainted or cleared. */
  render(bounds: DOMRect, view: DrawingView | null, scene: DrawingScene): boolean {
    this.labels.clear();
    const hadCrossings = this.crossings.length > 0;
    this.crossings.length = 0;
    const ctx = prepareChartCanvas(this.overlay, bounds);
    if (!ctx || !view) return hadCrossings;
    ctx.save();
    const {plot} = view;
    ctx.beginPath();
    ctx.rect(plot.left, plot.top, plot.width, plot.height);
    ctx.clip();
    ctx.font = "11px system-ui, sans-serif";
    const colors = drawingColors(document.documentElement.dataset.theme);
    scene.drawings.forEach((drawing, i) => {
      if (i !== scene.selected) this.paint(ctx, drawing, view, colors, false, i);
    });
    const selected = scene.drawings[scene.selected];
    if (selected) this.paint(ctx, scene.edit ?? selected, view, colors, true, scene.selected);
    if (scene.preview) this.paint(ctx, scene.preview, view, colors, !isFreehand(scene.preview.tool));
    if (scene.cursor) {
      const { tool, point } = scene.cursor;
      ctx.beginPath();
      ctx.arc(point.x, point.y, tool === "highlighter" ? HIGHLIGHTER_WIDTH / 2 : 2, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = colors.tools[tool];
      ctx.stroke();
    }
    ctx.restore();
    return hadCrossings || this.crossings.length > 0;
  }
}
