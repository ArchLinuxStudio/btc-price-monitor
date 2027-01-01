import type { ChartPoint } from "./chart-crosshair.js";
import { yToPrice } from "./chart-price-scale.js";
import { magnetAnchor, snapDrawingAnchor } from "./chart-drawing-snap.js";
import { DrawingModes } from "./chart-drawing-modes.js";
import { DrawingTextEditor, type LabelBox } from "./chart-drawing-text.js";
import { DrawingLocks, LockedDrawingRemoval } from "./chart-drawing-locks.js";
import { StrokeDraft } from "./chart-drawing-path.js";
import { formatAxisPrice } from "./chart-price-axis.js";
import type { MarketSource } from "./price-feed-types.js";
import { DRAWING_JOURNAL_PREFIX, DrawingStore, drawingStorageKey } from "./chart-drawing-store.js";
import {
  drawingAnchorCount, isClosedPolyline, isFreehand, isMultiPoint, isPathTool, isRangeTool, STROKE_POINT_LIMIT,
  type ChartDrawing, type DrawingAnchor, type DrawingTool,
} from "./chart-drawing-model.js";
import {
  doubleCurveControls, drawingAnchorAt, projectToolAnchor, translateDrawing, type DrawingView,
} from "./chart-drawing-projection.js";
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
  clone: boolean;
  stroke?: StrokeDraft;
}

function sameAnchor(a: DrawingAnchor, b: DrawingAnchor | undefined): boolean {
  return a.time === b?.time && a.price === b.price;
}

function hasDistinctAnchors(drawing: ChartDrawing, view: DrawingView): boolean {
  const { start, end, third } = drawing;
  if (!end) return true;
  if (sameAnchor(start, end)) return false;
  if (drawing.tool === "double-curve") return true; // Controls can pass through the baseline.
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

function moveVertex(drawing: ChartDrawing, handle: "start" | number, anchor: DrawingAnchor): ChartDrawing | null {
  if (!drawing.points) return null;
  const points = drawing.points.slice();
  if (handle === "start") {
    if (sameAnchor(anchor, points[0])) return null;
    if (isClosedPolyline(drawing)) {
      if (sameAnchor(anchor, points.at(-2))) return null;
      points[points.length - 1] = anchor;
    }
    return { ...drawing, start: anchor, points };
  }
  if (sameAnchor(anchor, points[handle - 1] ?? drawing.start) || sameAnchor(anchor, points[handle + 1])) return null;
  points[handle] = anchor;
  return { ...drawing, points };
}

export class ChartDrawingController {
  private readonly canvas: HTMLCanvasElement;
  private readonly getView: () => DrawingView | null;
  private readonly painter: DrawingPainter;
  private readonly status = document.querySelector<HTMLElement>("#drawing-status")!;
  private readonly hideButton = document.querySelector<HTMLButtonElement>("#hide-all-drawings")!;
  private readonly removeButton = document.querySelector<HTMLButtonElement>("#delete-drawing")!;
  private readonly undoButton = document.querySelector<HTMLButtonElement>("#undo-drawing")!;
  private readonly redoButton = document.querySelector<HTMLButtonElement>("#redo-drawing")!;
  private readonly buttons = document.querySelectorAll<HTMLButtonElement>("[data-drawing-tool]");
  private readonly store = new DrawingStore();
  private productId: string | null = null;
  private source: MarketSource | null = null;
  private drawings: readonly ChartDrawing[] = [];
  private hidden = false;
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
  private snapped = false;
  private readonly modes = new DrawingModes(() => this.render());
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
      if (this.tool === "text") {
        if (text && this.modes.stay) this.selected = -1;
        else this.tool = null;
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
        this.hidden = false;
        this.tool = next;
        this.canvas.focus({ preventScroll: true });
        this.render();
      });
    }
    this.hideButton.addEventListener("click", () => this.setDrawingsHidden(!this.hidden));
    this.removeButton.addEventListener("click", () => this.removeSelected());
    this.undoButton.addEventListener("click", () => this.restoreHistory(false));
    this.redoButton.addEventListener("click", () => this.restoreHistory(true));
    canvas.addEventListener("pointerdown", event => this.pointerDown(event), true);
    canvas.addEventListener("pointermove", event => this.pointerMove(event), true);
    canvas.addEventListener("pointerup", event => this.pointerUp(event), true);
    canvas.addEventListener("pointerleave", () => {
      if (this.tool && !this.gesture) {
        this.pointer = this.hover = null;
        this.modes.invert(false);
        this.render();
      }
    });
    const cancelPointer = (event: PointerEvent) => {
      if (this.gesture?.pointerId === event.pointerId) this.cancelInteraction();
    };
    canvas.addEventListener("pointercancel", cancelPointer);
    canvas.addEventListener("lostpointercapture", cancelPointer);
    canvas.addEventListener("contextmenu", event => {
      if (!isMultiPoint(this.tool)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.finishPath();
    }, true);
    canvas.addEventListener("dblclick", event => {
      if (this.hidden) return;
      const view = this.getView();
      if (view && event.button === 0 && isMultiPoint(this.tool) && this.placingOnPress) {
        // Both pointer releases have already run. Only finish the draft here.
        event.preventDefault();
        event.stopImmediatePropagation();
        this.finishPath();
        return;
      }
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
    // Capture runs before dialog buttons. A WebView can also drop focus to the
    // document on a backdrop click while the dialog still owns the keyboard.
    const keysBlocked = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || this.textEditor.index !== undefined) return true;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return true;
      return Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).some(panel => panel.getClientRects().length);
    };
    const refreshModifiers = (event: KeyboardEvent) => {
      if (event.repeat || !this.pointer || keysBlocked(event)) return;
      if (event.key === "Shift") this.shiftHeld = event.type === "keydown";
      else if (event.key === "Control" || event.key === "Meta") this.updateMagnet(event);
      else return;
      this.render();
    };
    document.addEventListener("keydown", refreshModifiers);
    document.addEventListener("keyup", refreshModifiers);
    window.addEventListener("blur", () => {
      this.shiftHeld = false;
      this.modes.invert(false);
      if (this.pointer) this.render();
    });
    document.addEventListener("keydown", event => {
      if (keysBlocked(event)) return;
      if (event.code === "KeyH" && event.ctrlKey && event.altKey && !event.shiftKey && !event.metaKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) this.setDrawingsHidden(!this.hidden);
        return;
      }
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
      if (isMultiPoint(this.tool) && (event.key === "Escape"
        || (event.key === "Enter" && (event.target === canvas || event.target === document)))) {
        this.finishPath(event.key === "Escape");
      } else if (isMultiPoint(this.tool) && event.key === "Backspace" && !this.gesture) {
        this.placed.pop();
        this.render();
      } else if (event.key === "Enter" && event.target === canvas && selected?.tool === "text" && !this.gesture) {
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

  get drawingsHidden(): boolean { return this.hidden; }

  get canMeasure(): boolean {
    return !this.tool && !this.gesture && this.selected < 0 && this.textEditor.index === undefined;
  }

  /** Only the current chart session changes. Leave objects, locks and history intact. */
  setDrawingsHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.finishTextEdit();
    this.hidden = hidden;
    this.placingOnPress = false;
    this.cancelInteraction();
  }

  /** Pin quick actions to the original time and price, even if the live scale moves. */
  markAt(anchor: DrawingAnchor, tool: "horizontal" | "vertical" | "cross-line" | "horizontal-ray" | "text"): boolean {
    if (!this.productId || !this.source || this.gesture || this.textEditor.index !== undefined
      || (this.tool && this.tool !== tool)) return false;
    const view = this.getView();
    if (!view) return false;
    this.hidden = false;
    if (tool === "text") {
      this.openText(anchor, -1, view);
      return true;
    }
    this.endGesture();
    this.hover = null;
    this.place(tool, anchor, view);
    this.canvas.focus({ preventScroll: true });
    this.render();
    return true;
  }

  markLine(point: ChartPoint, tool: "horizontal" | "vertical" | "cross-line"): boolean {
    const view = this.getView();
    const anchor = view && drawingAnchorAt(point, view);
    return !!anchor && this.markAt(anchor, tool);
  }

  /** An active tool owns right-click. Never discard its draft to open a menu. */
  contextAt(point: ChartPoint) {
    const view = this.getView();
    if (!view || this.tool || this.gesture || this.textEditor.index !== undefined) return null;
    const hit = this.hidden ? null : this.painter.hit(point, view, this.drawings, this.selected);
    const drawing = hit ? this.drawings[hit.index] : null;
    this.selectObject(drawing);
    return {
      drawing, allLocked: this.locks.allLocked,
      // A sync or a market switch can replace the drawing while the menu is open.
      remove: () => { if (drawing && this.drawings[this.selected] === drawing) this.removeSelected(); },
    };
  }

  /** Render alongside price ticks so their text never shows through an axis marker. */
  paintAxisMarkers(ctx: CanvasRenderingContext2D, bounds: DOMRect, reserved: readonly LabelBox[]): LabelBox[] {
    if (this.hidden) return [];
    return this.painter.paintAxisMarkers(ctx, bounds, reserved, this.getView(), this.formatTime);
  }

  /** Paint committed objects without the active gesture, selection or edit handles. */
  renderSnapshot(includeDrawings: boolean): void {
    const view = includeDrawings && !this.hidden ? this.getView() : null;
    this.painter.render(this.canvas.getBoundingClientRect(), view, {
      drawings: this.drawings, selected: -1, edit: null,
    });
  }

  private openText(start: DrawingAnchor, index: number, view: DrawingView): void {
    if (index >= 0 && this.locks.isLocked(this.drawings[index])) return;
    this.endGesture();
    if (!this.modes.stay || this.tool !== "text" || index >= 0) this.tool = null;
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
    if (drawing) this.hidden = false;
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
    this.modes.invert(false);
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

  private get canRestore(): boolean {
    return !this.hidden && !this.gesture && this.textEditor.index === undefined && !this.placed.length
      && (!this.tool || isFreehand(this.tool) || this.modes.stay);
  }

  private restoreHistory(redo: boolean): boolean {
    if (!this.canRestore || !this.getView()) return false;
    const previous = (redo ? this.redoStack : this.undoStack).pop();
    if (!previous) return false;
    (redo ? this.undoStack : this.redoStack).push(this.drawings);
    this.save(previous);
    if (this.tool) this.render();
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

  private updateMagnet(event: MouseEvent | KeyboardEvent): void {
    // Ctrl/Command on an object's body starts a copy drag, never a change to its geometry.
    const eligible = this.tool ? !isFreehand(this.tool) : this.gesture?.handle !== "body";
    this.modes.invert(eligible && !!(event.ctrlKey || event.metaKey));
  }

  private pointerDown(event: PointerEvent): void {
    if (this.hidden || !event.isPrimary || event.button !== 0) return;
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
    if (hit?.handle !== "body") this.updateMagnet(event);
    const anchor = this.pointerAnchor(point, view, hit, event.shiftKey);
    // Leave the margin before loaded history available for panning.
    if (this.tool && !anchor) {
      this.modes.invert(false);
      return;
    }
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      this.modes.invert(false);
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
    const clone = hit?.handle === "body" && !!(event.ctrlKey || event.metaKey);
    this.gesture = { pointerId: event.pointerId, origin: point, anchor, handle: hit?.handle ?? "body", clone };
    if (anchor && isFreehand(this.tool)) this.gesture.stroke = new StrokeDraft(this.tool, point, anchor);
    this.render();
  }

  private pointerAnchor(
    point: ChartPoint, view: DrawingView, hit: { index: number; handle: Handle } | null, shift: boolean,
  ): DrawingAnchor | null {
    this.snapped = false;
    const drawing = hit && this.drawings[hit.index];
    // The horizontal line spans the blank margins too. Moving its body changes only price.
    if (drawing?.tool === "horizontal" && hit?.handle === "body") {
      const { plot } = view;
      if (point.x < plot.left || point.x > plot.left + plot.width || point.y < plot.top || point.y > plot.top + plot.height) return null;
      return { time: drawing.start.time, price: yToPrice(point.y, plot, view) };
    }
    const tool = this.tool ?? drawing?.tool;
    const exact = !!tool && isPathTool(tool);
    const anchor = drawingAnchorAt(point, view, exact);
    if (anchor && this.tool === "polyline" && this.placed.length >= 3) {
      const start = projectToolAnchor(this.tool, this.placed[0], view);
      if (Math.hypot(point.x - start.x, point.y - start.y) <= 8) return this.placed[0];
    }
    if (!anchor || isFreehand(tool) || (!this.tool && hit?.handle === "body")) return anchor;
    let fixed: DrawingAnchor | undefined;
    if (this.tool && (isMultiPoint(this.tool) || (angleTools.has(this.tool) && this.placed.length < 2))) {
      fixed = this.placed.at(-1) ?? (this.moved(point) ? this.gesture?.anchor ?? undefined : undefined);
    } else if (drawing && isMultiPoint(drawing.tool) && drawing.points) {
      if (hit?.handle === "start") fixed = drawing.points[0];
      if (typeof hit?.handle === "number") fixed = drawing.points[hit.handle - 1] ?? drawing.start;
    } else if (drawing && angleTools.has(drawing.tool)) {
      if (hit?.handle === "start") fixed = drawing.end;
      if (hit?.handle === "end") fixed = drawing.start;
    }
    if (shift && fixed) return snapDrawingAnchor(fixed, anchor, view, exact);
    const snapped = magnetAnchor(point, view, this.modes.magnet);
    this.snapped = !!snapped;
    return snapped ?? anchor;
  }

  private editedDrawing(anchor: DrawingAnchor, view: DrawingView): ChartDrawing | null {
    const gesture = this.gesture;
    const drawing = this.drawings[this.selected];
    if (!gesture || !drawing || this.locks.isLocked(drawing)) return null;
    if (gesture.handle !== "body") {
      if (isMultiPoint(drawing.tool) && (gesture.handle === "start" || typeof gesture.handle === "number")) {
        return moveVertex(drawing, gesture.handle, anchor);
      }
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
    this.updateMagnet(event);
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

  private commitPath(tool: "path" | "polyline"): void {
    const [start, ...points] = this.placed;
    this.addDrawing({ tool, start, points });
  }

  private finishPath(exit = false): void {
    if (!isMultiPoint(this.tool)) return;
    if (this.placed.length < 2) return this.cancelInteraction();
    this.commitPath(this.tool);
    if (exit) this.tool = null;
    this.endGesture();
    this.hover = null;
    this.render();
  }

  private place(tool: DrawingTool, anchor: DrawingAnchor, view: DrawingView): void {
    if (isMultiPoint(tool)) {
      // A double-click contributes only one vertex, including slight pointer jitter.
      const last = this.placed.at(-1);
      if (last) {
        const a = projectToolAnchor(tool, last, view), b = projectToolAnchor(tool, anchor, view);
        if (Math.hypot(a.x - b.x, a.y - b.y) < 3) return;
      }
      const close = tool === "polyline" && this.placed.length >= 3 && sameAnchor(anchor, this.placed[0]);
      this.placed.push(anchor);
      if (close || this.placed.length === STROKE_POINT_LIMIT + 1) this.commitPath(tool);
      return;
    }
    const anchors = [...this.placed, anchor];
    const [start, end, third] = anchors;
    const drawing = { tool, start, end, third };
    if (!hasDistinctAnchors(drawing, view)) return;
    if (tool === "double-curve" && end) {
      this.addDrawing({ tool, start, end, ...doubleCurveControls(start, end, view) });
    } else if (anchors.length < drawingAnchorCount(tool)) {
      this.placed = anchors;
    } else {
      this.addDrawing(drawing);
    }
  }

  private addDrawing(drawing: ChartDrawing): void {
    this.commit([...this.drawings, drawing]);
    if (!this.modes.stay || this.tool !== drawing.tool) this.tool = null;
    this.selected = this.tool ? -1 : this.drawings.length - 1;
    this.placed = [];
  }

  private pointerUp(event: PointerEvent): void {
    if (this.gesture?.pointerId !== event.pointerId) return;
    this.updateMagnet(event);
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
      if (!this.placed.length && (drawingAnchorCount(this.tool) > 1 || isMultiPoint(this.tool)) && this.moved(point)) {
        this.placed = [this.gesture.anchor];
      }
      this.place(this.tool, end, view);
    } else if (view && !this.tool && end && this.moved(point)) {
      const edit = this.editedDrawing(end, view);
      if (edit && this.gesture.clone) this.addDrawing(edit);
      else if (edit) this.commit(this.drawings.map((drawing, i) => i === this.selected ? edit : drawing));
    }
    this.endGesture();
    this.edit = null;
    this.hover = null;
    this.render();
  }

  private draft(view: DrawingView | null): ChartDrawing | undefined {
    const tool = this.tool;
    if (!view || !tool || tool === "text") return undefined;
    if (isFreehand(tool)) return this.gesture?.stroke?.drawing() ?? undefined;
    const single = drawingAnchorCount(tool) === 1 && !isMultiPoint(tool);
    const start = this.placed[0] ?? (single ? this.hover : this.gesture?.anchor) ?? this.hover;
    if (!start) return undefined;
    if (isMultiPoint(tool)) {
      const points = this.placed.slice(1);
      if (this.hover && !sameAnchor(this.hover, points.at(-1) ?? start)) points.push(this.hover);
      return { tool, start, points };
    }
    const end = this.placed[1] ?? (!single && (this.placed.length || this.gesture) ? this.hover ?? undefined : undefined);
    if (tool === "double-curve" && end) return { tool, start, end, ...doubleCurveControls(start, end, view) };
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
    this.hideButton.setAttribute("aria-pressed", String(this.hidden));
    this.hideButton.setAttribute("aria-label", this.hidden ? "显示所有图形" : "隐藏所有图形");
    this.removeButton.disabled = !view || this.selected < 0;
    const canRestore = !!view && this.canRestore;
    this.undoButton.disabled = !canRestore || !this.undoStack.length;
    this.redoButton.disabled = !canRestore || !this.redoStack.length;
    let message = "";
    if (this.textEditor.index !== undefined) {
      message = "文字注释 · Enter 保存 · Esc 取消";
    } else if (isFreehand(this.tool)) {
      message = toolNames[this.tool] + " · 按住拖动，松开后可继续画 · Esc 退出";
    } else if (this.tool) {
      message = (this.modes.stay ? "连续绘图 · " : "") + placementHint(this.tool, this.placed.length);
    } else if (this.selected >= 0) {
      const drawing = this.edit ?? this.drawings[this.selected];
      message = "已选中" + toolNames[drawing.tool] + (this.locks.isLocked(drawing) ? " · 已锁定 · 拖动平移图表"
        : isFreehand(drawing.tool) ? " · 拖动移动整笔"
        : drawing.tool === "text" ? " · 双击编辑 · 拖动移动"
        : drawing.tool === "double-curve" ? " · 拖动端点或控制点调整"
        : drawing.tool === "arrow-up" || drawing.tool === "arrow-down" ? " · 拖动移动"
        : isMultiPoint(drawing.tool) ? " · 拖动顶点调整 · 拖动线段移动" : " · 拖动线条或端点调整");
      if (isRangeTool(drawing.tool) && view) message += " · " + drawingRangeLabel(drawing, view).join("，");
      if (drawing.tool === "cross-line" && view) {
        const price = formatAxisPrice(drawing.start.price, view, view.plot.height, view.quoteDigits);
        message = toolNames[drawing.tool] + " · " + this.formatTime(drawing.start.time) + " · " + price;
      }
    }
    if (this.gesture?.clone) {
      message = "复制" + toolNames[this.drawings[this.selected].tool] + " · 松开鼠标放置副本 · Esc 取消";
    }
    if (this.snapped && this.hover && view) {
      message += " · 吸附 " + formatAxisPrice(this.hover.price, view, view.plot.height, view.quoteDigits);
    }
    if (!this.saved) message += (message ? " · " : "") + "绘图仅在本次运行中保留";
    if (this.status.textContent !== message) this.status.textContent = message;
    this.status.hidden = !message;
    if (view) this.textEditor.position(view);
    const bounds = this.canvas.getBoundingClientRect();
    // An empty projection also clears cached hit boxes and repaints any fixed axis labels.
    const clone = this.gesture?.clone && this.edit;
    const refresh = this.painter.render(bounds, this.hidden ? null : view, {
      drawings: clone ? [...this.drawings, clone] : this.drawings, selected: clone ? this.drawings.length : this.selected,
      edit: this.edit, preview: this.draft(view),
      cursor: isFreehand(this.tool) && this.hover && this.pointer ? { tool: this.tool, point: this.pointer } : undefined,
    });
    if (refresh) this.refreshAxes();
  }
}
