import type { ChartPoint } from "./chart-crosshair.js";
import { yToPrice } from "./chart-price-scale.js";
import { snapDrawingAnchor } from "./chart-drawing-snap.js";
import { DrawingTextEditor, type LabelBox } from "./chart-drawing-text.js";
import { DrawingLocks, LockedDrawingRemoval } from "./chart-drawing-locks.js";
import { StrokeDraft } from "./chart-drawing-path.js";
import { formatAxisPrice } from "./chart-price-axis.js";
import type { MarketSource } from "./price-feed-types.js";
import { DRAWING_JOURNAL_PREFIX, DrawingStore, drawingStorageKey } from "./chart-drawing-store.js";
import {
  drawingAnchorCount, isFreehand, isPathTool, isRangeTool,
  type ChartDrawing, type DrawingAnchor, type DrawingTool,
} from "./chart-drawing-model.js";
import { drawingAnchorAt, projectToolAnchor, translateDrawing, type DrawingView } from "./chart-drawing-projection.js";
import { drawingRangeLabel } from "./chart-drawing-geometry.js";
import { DrawingPainter, type Handle } from "./chart-drawing-painter.js";
import { angleTools, placementHint, toolNames } from "./chart-drawing-tools.js";

export { toolNames };

type ObjectListener = (drawings: readonly ChartDrawing[], selected: number, editable: boolean, allLocked: boolean) => void;

interface Gesture {
  pointerId: number;
  origin: ChartPoint;
  anchor: DrawingAnchor | null;
  handle: Handle;
  stroke?: StrokeDraft;
}

function hasDistinctAnchors(drawing: ChartDrawing, view: DrawingView): boolean {
  const { start, end, third } = drawing;
  if (!end) return true;
  if (start.time === end.time && start.price === end.price) return false;
  if (drawing.tool === "price-range") return start.price !== end.price;
  if (drawing.tool === "date-range" || drawing.tool === "fib-time-zone") return start.time !== end.time;
  // The third point can be collinear. The first leg must span the axis being projected.
  if (drawing.tool === "fib-extension" || drawing.tool === "trend-fib-time") {
    const hasSpan = drawing.tool === "fib-extension" ? start.price !== end.price : start.time !== end.time;
    return hasSpan && (!third || [start, end].every(anchor => anchor.time !== third.time || anchor.price !== third.price));
  }
  if (!third) return true;
  const a = projectToolAnchor(drawing.tool, start, view);
  const b = projectToolAnchor(drawing.tool, end, view);
  const c = projectToolAnchor(drawing.tool, third, view);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // Keep a visible perpendicular separation from the baseline.
  return Math.abs(dx * (c.y - a.y) - dy * (c.x - a.x)) > Math.hypot(dx, dy);
}

export class ChartDrawingController {
  private readonly canvas: HTMLCanvasElement;
  private readonly getView: () => DrawingView | null;
  private readonly painter: DrawingPainter;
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
  private readonly formatTime: (time: number) => string;
  private readonly refreshAxes: () => void;
  private readonly textEditor: DrawingTextEditor;
  private pointer: ChartPoint | null = null;
  private shiftHeld = false;
  private hover: DrawingAnchor | null = null;
  private edit: ChartDrawing | null = null;
  private placingOnPress = false;
  private readonly locks: DrawingLocks;
  private readonly removal = new LockedDrawingRemoval();
  private reportObjects?: ObjectListener;

  constructor(
    canvas: HTMLCanvasElement, getView: () => DrawingView | null,
    formatTime: (time: number) => string, refreshAxes: () => void,
  ) {
    this.canvas = canvas;
    this.getView = getView;
    this.formatTime = formatTime;
    this.refreshAxes = refreshAxes;
    this.locks = new DrawingLocks(() => {
      this.finishTextEdit();
      this.endGesture();
      this.hover = this.edit = null;
      this.render();
    }, () => {
      const drawing = this.drawings[this.selected];
      if (drawing) this.toggleDrawingLock(drawing);
      canvas.focus({ preventScroll: true });
    });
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
    this.painter = new DrawingPainter(drawing => this.locks.isLocked(drawing), () => this.textEditor.index);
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
      const hit = this.painter.hit(point, view, this.drawings, this.selected);
      const note = hit && this.drawings[hit.index];
      if (note && this.locks.isLocked(note)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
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

  /** Alt+C marks the current pointer without replacing a draft or interrupting a drag. */
  markCrossLine(point: ChartPoint): boolean {
    if (!this.productId || !this.source || this.gesture || this.textEditor.index !== undefined
      || (this.tool && this.tool !== "cross-line")) return false;
    const view = this.getView();
    const anchor = view && drawingAnchorAt(point, view);
    if (!view || !anchor) return false;
    this.place("cross-line", anchor, view);
    this.canvas.focus({ preventScroll: true });
    this.render();
    return true;
  }

  /** Render alongside price ticks so their text never shows through an axis marker. */
  paintAxisMarkers(ctx: CanvasRenderingContext2D, bounds: DOMRect, reserved: readonly LabelBox[]): LabelBox[] {
    return this.painter.paintAxisMarkers(ctx, bounds, reserved, this.getView(), this.formatTime);
  }

  private openText(start: DrawingAnchor, index: number, view: DrawingView): void {
    if (index >= 0 && this.locks.isLocked(this.drawings[index])) return;
    this.endGesture();
    this.tool = null;
    this.placed = [];
    this.hover = null;
    this.edit = null;
    this.selected = index;
    this.textEditor.open(start, index, this.drawings[index]?.text ?? "", view);
    this.render();
  }

  observeObjects(listener: ObjectListener): void {
    this.reportObjects = listener;
    listener(this.drawings, this.selected, !!this.getView(), this.locks.allLocked);
  }

  toggleDrawingLock(drawing: ChartDrawing): void {
    if (this.locks.allLocked || this.gesture || this.textEditor.index !== undefined || !this.getView()) return;
    const index = this.drawings.indexOf(drawing);
    if (index < 0) return;
    const { locked, ...unlocked } = drawing;
    const next = this.drawings.slice();
    next[index] = locked ? unlocked : { ...unlocked, locked: true };
    this.commit(next);
    this.render();
  }

  selectObject(drawing: ChartDrawing | null): void {
    const index = drawing ? this.drawings.indexOf(drawing) : -1;
    if (drawing && (index < 0 || !this.getView())) return;
    this.removal.dismiss();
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
    if (!this.getView() || (this.tool && !isFreehand(this.tool)) || this.gesture) return false;
    const previous = (redo ? this.redoStack : this.undoStack).pop();
    if (!previous) return false;
    (redo ? this.undoStack : this.redoStack).push(this.drawings);
    this.save(previous);
    if (isFreehand(this.tool)) this.render();
    else this.cancelInteraction();
    this.canvas.focus({ preventScroll: true });
    return true;
  }

  private save(drawings: readonly ChartDrawing[]): void {
    if (!this.productId || !this.source) return;
    this.saved = this.store.write(this.productId, this.source, drawings);
    this.drawings = this.store.read(this.productId, this.source);
  }

  removeSelected(focusCanvas = true): boolean {
    const drawing = this.drawings[this.selected];
    if (!drawing || !this.getView() || this.gesture) return false;
    const remove = () => {
      // A market switch or an incoming snapshot may invalidate the dialog's selection.
      if (this.drawings[this.selected] !== drawing || !this.getView()) return;
      this.commit(this.drawings.filter((_, i) => i !== this.selected));
      this.cancelInteraction();
      if (focusCanvas) this.canvas.focus({ preventScroll: true });
    };
    if (this.locks.isLocked(drawing)) {
      this.removal.open(toolNames[drawing.tool], () => {
        remove();
        if (!focusCanvas) {
          const next = document.querySelector<HTMLButtonElement>("#sidebar-object-list [data-object-index]:enabled");
          (next ?? this.canvas).focus({ preventScroll: true });
        }
      });
      return false;
    }
    remove();
    return true;
  }

  private point(event: MouseEvent): ChartPoint {
    const bounds = this.canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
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
    const hit = this.tool ? null : this.painter.hit(point, view, this.drawings, this.selected);
    if (hit && this.locks.isLocked(this.drawings[hit.index])) {
      // Select the object but leave capture to the chart's normal pan handler.
      this.selected = hit.index;
      this.render();
      return;
    }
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
    if (anchor && isFreehand(this.tool)) this.gesture.stroke = new StrokeDraft(this.tool, point, anchor);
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
    const tool = this.tool ?? drawing?.tool;
    const anchor = drawingAnchorAt(point, view, !!tool && isPathTool(tool));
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
    if (!gesture || !drawing || this.locks.isLocked(drawing)) return null;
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
    if (this.gesture?.stroke) {
      const view = this.getView();
      const anchor = view && drawingAnchorAt(this.pointer, view, true);
      if (anchor) this.gesture.stroke.append(this.pointer, anchor);
    }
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
    if (view && this.gesture.stroke) {
      if (end) this.gesture.stroke.append(point, end, true);
      const stroke = this.gesture.stroke.drawing();
      if (stroke) this.commit([...this.drawings, stroke]);
    } else if (view && this.tool && end && this.gesture.anchor) {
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

  private draft(): ChartDrawing | undefined {
    const tool = this.tool;
    if (!tool || tool === "text") return undefined;
    if (isFreehand(tool)) return this.gesture?.stroke?.drawing() ?? undefined;
    const single = drawingAnchorCount(tool) === 1;
    const start = this.placed[0] ?? (single ? this.hover : this.gesture?.anchor) ?? this.hover;
    if (!start) return undefined;
    const end = this.placed[1] ?? (!single && (this.placed.length || this.gesture) ? this.hover ?? undefined : undefined);
    const third = this.placed[1] ? this.hover ?? undefined : undefined;
    return { tool, start, end, third };
  }

  render(): void {
    const view = this.getView();
    // Recompute the endpoint when zoom or live auto-scaling changes the projection.
    if (view && this.pointer) this.preview(this.pointer, view);
    this.reportObjects?.(this.drawings, this.selected, !!view, this.locks.allLocked);
    this.locks.showSelection(view && this.textEditor.index === undefined ? this.drawings[this.selected] : undefined);
    for (const button of this.buttons) {
      button.disabled = !view || !this.productId || !this.source;
      button.setAttribute("aria-pressed", String(button.dataset.drawingTool === this.tool));
    }
    this.removeButton.disabled = !view || this.selected < 0;
    const canRestore = !!view && (!this.tool || isFreehand(this.tool)) && !this.gesture;
    this.undoButton.disabled = !canRestore || !this.undoStack.length;
    this.redoButton.disabled = !canRestore || !this.redoStack.length;
    let message = "";
    if (this.textEditor.index !== undefined) {
      message = "文字注释 · Enter 保存 · Esc 取消";
    } else if (isFreehand(this.tool)) {
      message = toolNames[this.tool] + " · 按住拖动，松开后可继续画 · Esc 退出";
    } else if (this.tool) {
      message = placementHint(this.tool, this.placed.length);
    } else if (this.selected >= 0) {
      const drawing = this.edit ?? this.drawings[this.selected];
      message = "已选中" + toolNames[drawing.tool] + (this.locks.isLocked(drawing) ? " · 已锁定 · 拖动平移图表"
        : isFreehand(drawing.tool) ? " · 拖动移动整笔"
        : drawing.tool === "text" ? " · 双击编辑 · 拖动移动" : " · 拖动线条或端点调整");
      if (isRangeTool(drawing.tool) && view) message += " · " + drawingRangeLabel(drawing, view).join("，");
      if (drawing.tool === "cross-line" && view) {
        const price = formatAxisPrice(drawing.start.price, view, view.plot.height, view.quoteDigits);
        message = toolNames[drawing.tool] + " · " + this.formatTime(drawing.start.time) + " · " + price;
      }
    }
    if (!this.saved) message += (message ? " · " : "") + "绘图仅在本次运行中保留";
    if (this.status.textContent !== message) this.status.textContent = message;
    this.status.hidden = !message;
    if (view) this.textEditor.position(view);
    const bounds = this.canvas.getBoundingClientRect();
    const refresh = this.painter.render(bounds, view, {
      drawings: this.drawings, selected: this.selected, edit: this.edit, preview: this.draft(),
      cursor: isFreehand(this.tool) && this.hover && this.pointer ? { tool: this.tool, point: this.pointer } : undefined,
    });
    if (refresh) this.refreshAxes();
  }
}
