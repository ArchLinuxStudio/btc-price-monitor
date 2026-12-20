import { prepareChartCanvas } from "./chart-canvas.js";
import type { ChartPoint } from "./chart-crosshair.js";
import { yToPrice } from "./chart-price-scale.js";
import { snapDrawingAnchor } from "./chart-drawing-snap.js";
import { DrawingTextEditor, paintDrawingText, type LabelBox } from "./chart-drawing-text.js";
import type { MarketSource } from "./price-feed.js";
import {
  DRAWING_JOURNAL_PREFIX, DrawingStore, channelCorners, drawingAnchorAt, drawingAnchorCount, drawingRangeLabel, drawingSegments, drawingStorageKey, projectDrawingAnchor, translateDrawing,
  type ChartDrawing, type DrawingAnchor, type DrawingTool, type DrawingView,
} from "./chart-drawings.js";

export const toolNames: Readonly<Record<DrawingTool, string>> = {
  text: "文字注释",
  trend: "趋势线", horizontal: "水平线", vertical: "垂直线", rectangle: "矩形", fibonacci: "斐波那契回撤",
  "horizontal-ray": "水平射线", ray: "射线", extended: "延长线", channel: "平行通道", range: "日期和价格范围",
};
const colors: Record<DrawingTool, string> = {
  text: "#b1d1ff",
  trend: "#76a8ff", horizontal: "#eab64e", vertical: "#b0b8c5", rectangle: "#ad94f1", fibonacci: "#68c5ba",
  "horizontal-ray": "#eab64e", ray: "#83b6ff", extended: "#91a2ff", channel: "#68bee8", range: "#58d4ad",
};

const anchorHandles = ["start", "end", "third"] as const;
type Handle = typeof anchorHandles[number] | "body";
const angleTools = new Set<DrawingTool>(["trend", "ray", "extended", "channel"]);
interface Gesture {
  pointerId: number;
  origin: ChartPoint;
  anchor: DrawingAnchor | null;
  handle: Handle;
}

function hasDistinctAnchors(drawing: ChartDrawing, view: DrawingView): boolean {
  const { start, end, third } = drawing;
  if (!end) return true;
  if (start.time === end.time && start.price === end.price) return false;
  if (!third) return true;
  const a = projectDrawingAnchor(start, view);
  const b = projectDrawingAnchor(end, view);
  const c = projectDrawingAnchor(third, view);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // The two channel boundaries must have a visible perpendicular separation.
  return Math.abs(dx * (c.y - a.y) - dy * (c.x - a.x)) > Math.hypot(dx, dy);
}

function lineDistance(point: ChartPoint, a: ChartPoint, b: ChartPoint): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

export class ChartDrawingController {
  private readonly canvas: HTMLCanvasElement;
  private readonly getView: () => DrawingView | null;
  private readonly overlay = document.querySelector<HTMLCanvasElement>("#drawing-canvas")!;
  private readonly status = document.querySelector<HTMLElement>("#drawing-status")!;
  private readonly removeButton = document.querySelector<HTMLButtonElement>("#delete-drawing")!;
  private readonly undoButton = document.querySelector<HTMLButtonElement>("#undo-drawing")!;
  private readonly redoButton = document.querySelector<HTMLButtonElement>("#redo-drawing")!;
  private readonly buttons = document.querySelectorAll<HTMLButtonElement>("[data-drawing-tool]");
  private readonly store = new DrawingStore();
  private productId: string | null = null;
  private source: MarketSource | null = null;
  private drawings: readonly ChartDrawing[] = [];
  private readonly undoStack: (readonly ChartDrawing[])[] = [];
  private readonly redoStack: (readonly ChartDrawing[])[] = [];
  private saved = true;
  private tool: DrawingTool | null = null;
  private selected = -1;
  private gesture: Gesture | null = null;
  private placed: DrawingAnchor[] = [];
  private readonly labels = new Map<number, LabelBox>();
  private readonly textEditor: DrawingTextEditor;
  private pointer: ChartPoint | null = null;
  private shiftHeld = false;
  private hover: DrawingAnchor | null = null;
  private edit: ChartDrawing | null = null;
  private placingOnPress = false;
  private reportObjects?: (drawings: readonly ChartDrawing[], selected: number, editable: boolean) => void;

  constructor(canvas: HTMLCanvasElement, getView: () => DrawingView | null) {
    this.canvas = canvas;
    this.getView = getView;
    this.textEditor = new DrawingTextEditor(({ start, index }, text, focus) => {
      if (text && text !== this.drawings[index]?.text) {
        const note: ChartDrawing = { tool: "text", start, text };
        const next = this.drawings.slice();
        this.selected = index < 0 ? next.length : index;
        next[this.selected] = note;
        this.commit(next);
      }
      this.render();
      if (focus) canvas.focus({ preventScroll: true });
    });
    window.addEventListener("storage", event => {
      if (!this.productId || !this.source || !event.key) return;
      const market = drawingStorageKey(this.productId, this.source);
      const acknowledged = event.key.startsWith(DRAWING_JOURNAL_PREFIX) && event.key.endsWith("." + market + ".ack");
      if (event.key !== market && !acknowledged) return;
      const next = this.store.refresh(this.productId, this.source);
      if (next === this.drawings) return;
      this.undoStack.length = this.redoStack.length = 0;
      this.drawings = next;
      this.saved = this.store.canPersist(this.productId, this.source);
      // Handles and selections refer to the former snapshot's array positions.
      this.cancelInteraction();
    });
    for (const button of this.buttons) {
      const tool = button.dataset.drawingTool as DrawingTool;
      button.addEventListener("click", () => {
        const next = this.tool === tool ? null : tool;
        this.cancelInteraction();
        this.tool = next;
        this.canvas.focus({ preventScroll: true });
        this.render();
      });
    }
    this.removeButton.addEventListener("click", () => this.removeSelected());
    this.undoButton.addEventListener("click", () => this.restoreHistory(false));
    this.redoButton.addEventListener("click", () => this.restoreHistory(true));
    canvas.addEventListener("pointerdown", event => this.pointerDown(event), true);
    canvas.addEventListener("pointermove", event => this.pointerMove(event), true);
    canvas.addEventListener("pointerup", event => this.pointerUp(event), true);
    canvas.addEventListener("pointerleave", () => {
      if (this.tool && !this.gesture) { this.pointer = this.hover = null; this.render(); }
    });
    const cancelPointer = (event: PointerEvent) => {
      if (this.gesture?.pointerId === event.pointerId) this.cancelInteraction();
    };
    canvas.addEventListener("pointercancel", cancelPointer);
    canvas.addEventListener("lostpointercapture", cancelPointer);
    canvas.addEventListener("dblclick", event => {
      const view = this.getView();
      // A rapid second click can also be the final anchor of a line.
      if (!view || !this.productId || !this.source || event.button !== 0 || this.tool || this.gesture || this.placingOnPress) return;
      const point = this.point(event);
      const hit = this.hit(point, view);
      const note = hit && this.drawings[hit.index];
      const start = note?.tool === "text" ? note.start : drawingAnchorAt(point, view);
      if (!start) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.openText(start, note?.tool === "text" && hit ? hit.index : -1, view);
    }, true);
    const refreshAngle = (event: KeyboardEvent) => {
      if (event.key !== "Shift" || event.repeat || !this.pointer) return;
      this.shiftHeld = event.type === "keydown";
      this.render();
    };
    document.addEventListener("keydown", refreshAngle);
    document.addEventListener("keyup", refreshAngle);
    document.addEventListener("keydown", event => {
      if (this.textEditor.index !== undefined || event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === "z" || (key === "y" && event.ctrlKey && !event.shiftKey)) {
          if (this.restoreHistory(event.shiftKey || key === "y")) {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        }
        return;
      }
      if (event.target instanceof Element && event.target.closest("#price-scale-menu, .chart-sidebar, #show-symbol-details")) return;
      const selected = this.drawings[this.selected];
      if (event.key === "Enter" && event.target === canvas && selected?.tool === "text" && !this.gesture) {
        const view = this.getView();
        if (view) this.openText(selected.start, this.selected, view);
      } else if (event.key === "Escape" && (this.tool || this.selected >= 0)) {
        this.cancelInteraction();
      } else if ((event.key === "Delete" || event.key === "Backspace") && this.selected >= 0
        && (event.target === canvas || event.target === this.removeButton)) {
        this.removeSelected();
      } else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }

  setMarket(productId: string | null, source: MarketSource | null): void {
    if (productId === this.productId && source === this.source) return;
    this.undoStack.length = this.redoStack.length = 0;
    this.productId = productId;
    this.source = source;
    this.drawings = productId && source ? this.store.refresh(productId, source) : [];
    this.saved = !productId || !source || this.store.canPersist(productId, source);
    this.cancelInteraction();
  }

  cancelInteraction(): void {
    this.selectObject(null);
  }

  finishTextEdit(): void {
    this.textEditor.finish(true, false);
  }

  private openText(start: DrawingAnchor, index: number, view: DrawingView): void {
    this.endGesture();
    this.tool = null;
    this.placed = [];
    this.hover = null;
    this.edit = null;
    this.selected = index;
    this.textEditor.open(start, index, this.drawings[index]?.text ?? "", view);
    this.render();
  }

  observeObjects(listener: (drawings: readonly ChartDrawing[], selected: number, editable: boolean) => void): void {
    this.reportObjects = listener;
    listener(this.drawings, this.selected, !!this.getView());
  }

  selectObject(drawing: ChartDrawing | null): void {
    const index = drawing ? this.drawings.indexOf(drawing) : -1;
    if (drawing && (index < 0 || !this.getView())) return;
    this.textEditor.discard();
    this.endGesture();
    this.tool = null;
    this.selected = index;
    this.placed = [];
    this.hover = null;
    this.edit = null;
    this.render();
  }

  private endGesture(): void {
    this.pointer = null;
    const id = this.gesture?.pointerId;
    this.gesture = null;
    if (id === undefined || !this.canvas.hasPointerCapture(id)) return;
    try {
      this.canvas.releasePointerCapture(id);
    } catch {
      // Hiding the native chart can release capture before this handler runs.
    }
  }

  private commit(drawings: readonly ChartDrawing[]): void {
    this.undoStack.push(this.drawings);
    if (this.undoStack.length > 50) this.undoStack.shift();
    this.redoStack.length = 0;
    this.save(drawings);
  }

  private restoreHistory(redo: boolean): boolean {
    if (!this.getView() || this.tool || this.gesture) return false;
    const previous = (redo ? this.redoStack : this.undoStack).pop();
    if (!previous) return false;
    (redo ? this.undoStack : this.redoStack).push(this.drawings);
    this.save(previous);
    this.cancelInteraction();
    this.canvas.focus({ preventScroll: true });
    return true;
  }

  private save(drawings: readonly ChartDrawing[]): void {
    if (!this.productId || !this.source) return;
    this.saved = this.store.write(this.productId, this.source, drawings);
    this.drawings = this.store.read(this.productId, this.source);
  }

  removeSelected(focusCanvas = true): void {
    if (this.selected < 0 || !this.getView()) return;
    this.commit(this.drawings.filter((_, i) => i !== this.selected));
    this.cancelInteraction();
    if (focusCanvas) this.canvas.focus({ preventScroll: true });
  }

  private point(event: MouseEvent): ChartPoint {
    const bounds = this.canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  private hit(point: ChartPoint, view: DrawingView): { index: number; handle: Handle } | null {
    const { plot } = view;
    if (point.x < plot.left || point.x > plot.left + plot.width || point.y < plot.top || point.y > plot.top + plot.height) return null;
    const drawing = this.drawings[this.selected];
    if (drawing && drawing.tool !== "text") {
      for (const handle of anchorHandles) {
        const anchor = drawing[handle];
        if (!anchor) continue;
        const p = projectDrawingAnchor(anchor, view);
        if (Math.hypot(p.x - point.x, p.y - point.y) <= 8) return { index: this.selected, handle };
      }
    }
    // Match paint order. The selected item is drawn above newer objects.
    const hitsBody = (i: number) => {
      const label = this.labels.get(i);
      if (label && point.x >= label.left && point.x <= label.left + label.width
        && point.y >= label.top && point.y <= label.top + label.height) return true;
      return drawingSegments(this.drawings[i], view).some(line => lineDistance(point, line.start, line.end) <= 6);
    };
    if (drawing && hitsBody(this.selected)) return { index: this.selected, handle: "body" };
    for (let i = this.drawings.length - 1; i >= 0; i--) {
      if (i !== this.selected && hitsBody(i)) return { index: i, handle: "body" };
    }
    return null;
  }

  private pointerDown(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0) return;
    this.finishTextEdit();
    if (this.gesture) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    this.placingOnPress = false;
    const view = this.getView();
    if (!view || !this.productId || !this.source) return;
    const point = this.point(event);
    const hit = this.tool ? null : this.hit(point, view);
    if (!this.tool && !hit) {
      if (this.selected >= 0) {
        this.selected = -1;
        this.render();
      }
      return;
    }
    const anchor = this.pointerAnchor(point, view, hit, event.shiftKey);
    // Leave the margin before loaded history available for panning.
    if (this.tool && !anchor) return;
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    this.selected = hit?.index ?? -1;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.placingOnPress = !!this.tool;
    this.shiftHeld = event.shiftKey;
    this.pointer = point;
    this.hover = anchor;
    this.canvas.focus({ preventScroll: true });
    this.gesture = { pointerId: event.pointerId, origin: point, anchor, handle: hit?.handle ?? "body" };
    this.render();
  }

  private pointerAnchor(
    point: ChartPoint, view: DrawingView, hit: { index: number; handle: Handle } | null, shift: boolean,
  ): DrawingAnchor | null {
    const drawing = hit && this.drawings[hit.index];
    // The horizontal line spans the blank margins too. Moving its body changes only price.
    if (drawing?.tool === "horizontal" && hit?.handle === "body") {
      const { plot } = view;
      if (point.x < plot.left || point.x > plot.left + plot.width || point.y < plot.top || point.y > plot.top + plot.height) return null;
      return { time: drawing.start.time, price: yToPrice(point.y, plot, view) };
    }
    const anchor = drawingAnchorAt(point, view);
    if (!anchor || !shift) return anchor;
    let fixed: DrawingAnchor | undefined;
    if (this.tool && angleTools.has(this.tool) && this.placed.length < 2) {
      fixed = this.placed[0] ?? (this.moved(point) ? this.gesture?.anchor ?? undefined : undefined);
    } else if (drawing && angleTools.has(drawing.tool)) {
      if (hit?.handle === "start") fixed = drawing.end;
      if (hit?.handle === "end") fixed = drawing.start;
    }
    return fixed ? snapDrawingAnchor(fixed, anchor, view) : anchor;
  }

  private editedDrawing(anchor: DrawingAnchor, view: DrawingView): ChartDrawing | null {
    const gesture = this.gesture;
    const drawing = this.drawings[this.selected];
    if (!gesture || !drawing) return null;
    if (gesture.handle !== "body") {
      const edit = { ...drawing, [gesture.handle]: anchor };
      return hasDistinctAnchors(edit, view) ? edit : null;
    }
    if (!gesture.anchor) return null;
    const to = drawing.tool === "vertical" ? { ...anchor, price: gesture.anchor.price } : anchor;
    if (to.time === gesture.anchor.time && to.price === gesture.anchor.price) return null;
    return translateDrawing(drawing, gesture.anchor, to, view);
  }

  private pointerMove(event: PointerEvent): void {
    if (!event.isPrimary || (!this.tool && !this.gesture)) return;
    if (this.gesture && event.pointerId !== this.gesture.pointerId) return;
    this.pointer = this.point(event);
    this.shiftHeld = event.shiftKey;
    this.render();
  }

  private preview(point: ChartPoint, view: DrawingView): void {
    this.hover = this.pointerAnchor(point, view, this.gesture && { index: this.selected, handle: this.gesture.handle }, this.shiftHeld);
    this.edit = !this.tool && this.hover && this.moved(point) ? this.editedDrawing(this.hover, view) : null;
  }

  private moved(point: ChartPoint): boolean {
    const origin = this.gesture?.origin;
    return !!origin && Math.hypot(origin.x - point.x, origin.y - point.y) >= 4;
  }

  private place(tool: DrawingTool, anchor: DrawingAnchor, view: DrawingView): void {
    const anchors = [...this.placed, anchor];
    const [start, end, third] = anchors;
    const drawing = { tool, start, end, third };
    if (!hasDistinctAnchors(drawing, view)) return;
    if (anchors.length < drawingAnchorCount(tool)) {
      this.placed = anchors;
      return;
    }
    this.commit([...this.drawings, drawing]);
    this.selected = this.drawings.length - 1;
    this.tool = null;
    this.placed = [];
  }

  private pointerUp(event: PointerEvent): void {
    if (this.gesture?.pointerId !== event.pointerId) return;
    const view = this.getView();
    const point = this.point(event);
    const end = view && this.pointerAnchor(point, view, { index: this.selected, handle: this.gesture.handle }, event.shiftKey);
    if (view && this.tool && end && this.gesture.anchor) {
      if (this.tool === "text") {
        this.openText(end, -1, view);
        return;
      }
      if (!this.placed.length && drawingAnchorCount(this.tool) > 1 && this.moved(point)) {
        this.placed = [this.gesture.anchor];
      }
      this.place(this.tool, end, view);
    } else if (view && !this.tool && end && this.moved(point)) {
      const edit = this.editedDrawing(end, view);
      if (edit) this.commit(this.drawings.map((drawing, i) => i === this.selected ? edit : drawing));
    }
    this.endGesture();
    this.edit = null;
    this.hover = null;
    this.render();
  }

  private paintRangeLabel(ctx: CanvasRenderingContext2D, drawing: ChartDrawing, view: DrawingView, color: string): LabelBox | null {
    if (!drawing.end) return null;
    const a = projectDrawingAnchor(drawing.start, view);
    const b = projectDrawingAnchor(drawing.end, view);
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
    const top = Math.max(plot.top, Math.min(bottom - height, y0 >= plot.top + height + 4 ? y0 - height - 4 : y0 + 4));
    ctx.fillStyle = "#1e222d";
    ctx.fillRect(left, top, width, height);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);
    ctx.fillStyle = "#f2f4f8";
    lines.forEach((line, i) => ctx.fillText(line, left + padding, top + 14 + i * lineHeight, Math.max(1, width - 2 * padding)));
    return { left, top, width, height };
  }

  private paint(ctx: CanvasRenderingContext2D, drawing: ChartDrawing, view: DrawingView, handles: boolean, index?: number): void {
    if (drawing.tool === "text") {
      if (index === undefined || index === this.textEditor.index || !drawing.text) return;
      const box = paintDrawingText(ctx, drawing.start, drawing.text, view, handles);
      if (box) this.labels.set(index, box);
      return;
    }
    const selected = handles && index !== undefined;
    const color = drawing.tool === "range" && drawing.end && drawing.end.price < drawing.start.price
      ? "#ff797f" : colors[drawing.tool];
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    if (drawing.tool === "channel" || drawing.tool === "range") {
      ctx.globalAlpha = 0.12;
      if (drawing.tool === "range" && drawing.end) {
        const a = projectDrawingAnchor(drawing.start, view);
        const b = projectDrawingAnchor(drawing.end, view);
        ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      } else {
        const corners = channelCorners(drawing, view);
        if (corners.length) {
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
    for (const {start, end, label, dashed} of drawingSegments(drawing, view)) {
      ctx.setLineDash(dashed ? [5, 4] : []);
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      if (selected) {
        // Keep the selection visible along the full stroke, even with both anchors offscreen.
        ctx.strokeStyle = "#5398ff";
        ctx.lineWidth = 9;
        ctx.globalAlpha = 0.32;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
      }
      ctx.stroke();
      if (label && end.x - start.x >= 34 && Math.abs(start.y - lastLabelY) >= 12) {
        ctx.fillText(label, start.x + 3, start.y - 2);
        lastLabelY = start.y;
      }
    }
    ctx.setLineDash([]);
    if (drawing.tool === "range") {
      const box = this.paintRangeLabel(ctx, drawing, view, color);
      if (box && index !== undefined) this.labels.set(index, box);
    }
    if (!handles) return;
    for (const handle of anchorHandles) {
      const anchor = drawing[handle];
      if (!anchor) continue;
      const {x, y} = projectDrawingAnchor(anchor, view);
      const {plot} = view;
      if (!Number.isFinite(y) || x < plot.left - 5 || x > plot.left + plot.width + 5 || y < plot.top - 5 || y > plot.top + plot.height + 5) continue;
      ctx.beginPath();
      ctx.arc(x, y, selected ? 5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = selected ? "#14213c" : "#17181b";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = selected ? "#96bcff" : color;
      ctx.stroke();
    }
  }

  render(): void {
    const view = this.getView();
    // Recompute the endpoint when zoom or live auto-scaling changes the projection.
    if (view && this.pointer) this.preview(this.pointer, view);
    this.reportObjects?.(this.drawings, this.selected, !!view);
    for (const button of this.buttons) {
      button.disabled = !view || !this.productId || !this.source;
      button.setAttribute("aria-pressed", String(button.dataset.drawingTool === this.tool));
    }
    this.removeButton.disabled = !view || this.selected < 0;
    const canRestore = !!view && !this.tool && !this.gesture;
    this.undoButton.disabled = !canRestore || !this.undoStack.length;
    this.redoButton.disabled = !canRestore || !this.redoStack.length;
    let message = "";
    if (this.textEditor.index !== undefined) {
      message = "文字注释 · Enter 保存 · Esc 取消";
    } else if (this.tool) {
      let step = "点选位置";
      if (this.tool === "channel") {
        step = ["点选通道起点", "点选基线终点", "点选另一侧边界，确定宽度"][this.placed.length];
      } else if (drawingAnchorCount(this.tool) === 2) {
        step = this.placed.length ? "点选终点" : "点选起点，再点终点";
      }
      if (angleTools.has(this.tool) && this.placed.length < 2) step += " · Shift 按 45° 吸附";
      message = toolNames[this.tool] + " · " + step + " · Esc 取消";
    } else if (this.selected >= 0) {
      const drawing = this.edit ?? this.drawings[this.selected];
      message = "已选中" + toolNames[drawing.tool] + (drawing.tool === "text"
        ? " · 双击编辑 · 拖动移动" : " · 拖动线条或端点调整");
      if (drawing.tool === "range" && view) message += " · " + drawingRangeLabel(drawing, view).join("，");
    }
    if (!this.saved) message += (message ? " · " : "") + "绘图仅在本次运行中保留";
    if (this.status.textContent !== message) this.status.textContent = message;
    this.status.hidden = !message;
    this.labels.clear();
    if (view) this.textEditor.position(view);
    const bounds = this.canvas.getBoundingClientRect();
    const ctx = prepareChartCanvas(this.overlay, bounds);
    if (!ctx || !view) return;
    ctx.save();
    const {plot} = view;
    ctx.beginPath();
    ctx.rect(plot.left, plot.top, plot.width, plot.height);
    ctx.clip();
    ctx.font = "11px system-ui, sans-serif";
    this.drawings.forEach((drawing, i) => {
      if (i !== this.selected) this.paint(ctx, drawing, view, false, i);
    });
    const selected = this.drawings[this.selected];
    if (selected) this.paint(ctx, this.edit ?? selected, view, true, this.selected);
    if (this.tool && this.tool !== "text") {
      const single = drawingAnchorCount(this.tool) === 1;
      const start = this.placed[0] ?? (single ? this.hover : this.gesture?.anchor) ?? this.hover;
      if (start) {
        const end = this.placed[1] ?? (!single && (this.placed.length || this.gesture) ? this.hover ?? undefined : undefined);
        const third = this.placed[1] ? this.hover ?? undefined : undefined;
        this.paint(ctx, { tool: this.tool, start, end, third }, view, true);
      }
    }
    ctx.restore();
  }
}
