import type { ChartPoint } from "./chart-crosshair.js";
import type { DrawingColors } from "./chart-drawing-colors.js";
import {
  STROKE_POINT_LIMIT, isArrowMark, isClosedPolyline, isFreehand, type ChartDrawing, type DrawingAnchor,
} from "./chart-drawing-model.js";
import { projectToolAnchor, type DrawingView } from "./chart-drawing-projection.js";
import { drawingPath, pathArrowWings } from "./chart-drawing-geometry.js";

interface Sample {
  point: ChartPoint;
  anchor: DrawingAnchor;
}

/** A stroke is private to one captured pointer until release. */
export class StrokeDraft {
  private readonly samples: Sample[];
  private readonly tool: "brush" | "highlighter";

  constructor(tool: "brush" | "highlighter", point: ChartPoint, anchor: DrawingAnchor) {
    this.tool = tool;
    this.samples = [{ point, anchor }];
  }

  append(point: ChartPoint, anchor: DrawingAnchor, final = false): void {
    const samples = this.samples;
    const last = samples[samples.length - 1];
    const distance = Math.hypot(point.x - last.point.x, point.y - last.point.y);
    if (distance < 2) {
      if (final && samples.length > 1) samples[samples.length - 1] = { point, anchor };
      return;
    }
    samples.push({ point, anchor });
    if (samples.length <= STROKE_POINT_LIMIT + 1) return;
    // Drop the least visible bend, never the first or last point. Even a very
    // long stroke continues to follow the pointer with bounded storage.
    let smallest = Infinity, drop = 1;
    for (let i = 1; i < samples.length - 1; i++) {
      const a = samples[i - 1].point, b = samples[i].point, c = samples[i + 1].point;
      const area = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
      // Preserve a reversal on an otherwise straight line.
      const reversal = (a.x - b.x) * (c.x - b.x) + (a.y - b.y) * (c.y - b.y);
      const score = area + Math.max(0, reversal);
      if (score < smallest) { smallest = score; drop = i; }
    }
    samples.splice(drop, 1);
  }

  drawing(): ChartDrawing | null {
    if (this.samples.length < 2) return null;
    return { tool: this.tool, start: this.samples[0].anchor, points: this.samples.slice(1).map(s => s.anchor) };
  }
}

export const HIGHLIGHTER_WIDTH = 20;

/** Draw the whole stroke once so adjacent translucent segments have no dark seams. */
export function paintDrawingPath(
  ctx: CanvasRenderingContext2D, drawing: ChartDrawing, view: DrawingView, colors: DrawingColors,
  selected: boolean, editable: boolean,
): void {
  const { tool, start, end, third, fourth } = drawing;
  const ink = isFreehand(tool);
  const marker = isArrowMark(tool);
  const closed = isClosedPolyline(drawing);
  const highlight = tool === "highlighter";
  const color = colors.tools[tool];
  const width = highlight ? HIGHLIGHTER_WIDTH : ink ? 3 : marker ? 1 : selected ? 2.5 : 1.8;
  const path = drawingPath(drawing, view);
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  if (path.length > 1) {
    ctx.beginPath();
    ctx.moveTo(path[0].x, path[0].y);
    for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y);
    if (tool === "path") {
      const tip = path[path.length - 1];
      for (const wing of pathArrowWings(path, view.plot)) {
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(wing.x, wing.y);
      }
    }
    if (marker || closed || tool === "circle"
      || (path.length > 2 && (tool === "ellipse" || tool === "rotated-rectangle" || tool === "arc"))) {
      ctx.fillStyle = color;
      ctx.globalAlpha = marker ? 1 : colors.shapeOpacity;
      ctx.fill();
    }
    if (selected) {
      ctx.globalAlpha = 0.32;
      ctx.strokeStyle = colors.selection;
      ctx.lineWidth = width + 6;
      ctx.stroke();
    }
    ctx.strokeStyle = color;
    ctx.globalAlpha = highlight ? 0.36 : 1;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  if (!ink && editable) {
    const anchors = [start, end, third, fourth].filter((p): p is DrawingAnchor => !!p);
    if (drawing.points) anchors.push(...(closed ? drawing.points.slice(0, -1) : drawing.points));
    const handles = anchors.map(p => projectToolAnchor(tool, p, view));
    const [a, b, c, d] = handles;
    if (b && (tool === "circle" || tool === "ellipse" || tool === "rotated-rectangle"
      || tool === "arc" || tool === "double-curve")) {
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      if (tool === "double-curve" && c && d) {
        ctx.lineTo(c.x, c.y);
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(d.x, d.y);
      } else {
        ctx.lineTo(b.x, b.y);
        if (c && path.length > 2) {
          const tip = tool === "rotated-rectangle"
            ? { x: (path[0].x + path[1].x) / 2, y: (path[0].y + path[1].y) / 2 }
            : path[(path.length - 1) / (tool === "arc" ? 2 : 4)];
          ctx.moveTo((a.x + b.x) / 2, (a.y + b.y) / 2);
          ctx.lineTo(tip.x, tip.y);
          ctx.lineTo(c.x, c.y);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2;
    ctx.strokeStyle = selected ? colors.selection : color;
    ctx.fillStyle = colors.handle;
    for (const { x, y } of handles) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      ctx.beginPath();
      ctx.arc(x, y, selected ? 5 : 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}
