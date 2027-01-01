import type { ChartSelection } from "./chart-selection.js";
import type { DrawingAnchor } from "./chart-drawing-model.js";
import { drawingRangeLabel } from "./chart-drawing-geometry.js";
import {
  candleSlot, drawingAnchorAt, projectDrawingAnchor, type DrawingView,
} from "./chart-drawing-projection.js";
import { candleVolumeUnit } from "./product-labels.js";

const quantity = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6 });

/** Elapsed bars count intervals. Volume includes both endpoint candles, even for a single bar. */
export function quickMeasureLines(
  start: DrawingAnchor, end: DrawingAnchor, view: DrawingView, selection: ChartSelection | null,
): string[] {
  const lines = drawingRangeLabel({ tool: "range", start, end }, view);
  const unit = selection && candleVolumeUnit(selection.product, selection.marketSource);
  if (!unit) return lines;
  const first = Math.min(start.time, end.time), last = Math.max(start.time, end.time);
  const from = candleSlot(first, view), to = candleSlot(last, view);
  if (view.candles[from]?.openTime !== first || view.candles[to]?.openTime !== last) return lines;
  let total = 0;
  for (let i = from; i <= to; i++) {
    const { reference, volume } = view.candles[i];
    if (reference || volume === undefined || !Number.isFinite(volume) || volume < 0) return lines;
    total += volume;
  }
  if (Number.isFinite(total)) lines.push(`累计量 ${quantity.format(total)} ${unit}`);
  return lines;
}

/** Register after the drawing controller and before chart pan. No drawing store or journal is involved. */
export function createQuickMeasure(
  canvas: HTMLCanvasElement, getView: () => DrawingView | null, getSelection: () => ChartSelection | null,
  canMeasure: () => boolean,
) {
  const doc = canvas.ownerDocument;
  const overlay = doc.createElement("div");
  overlay.id = "quick-measure";
  overlay.hidden = true;
  const area = doc.createElement("div"), label = doc.createElement("div");
  area.className = "measure-area";
  label.className = "measure-label";
  label.setAttribute("role", "status");
  overlay.append(area, label);
  canvas.after(overlay);

  let range: { start: DrawingAnchor; end: DrawingAnchor; pending: boolean } | null = null;
  let drag: PointerEvent | null = null;

  function release(): void {
    const id = drag?.pointerId;
    drag = null;
    if (id === undefined || !canvas.hasPointerCapture(id)) return;
    try { canvas.releasePointerCapture(id); } catch { /* WebView lost capture while hiding. */ }
  }

  function clear(): void {
    release();
    range = null;
    overlay.hidden = true;
  }

  function render(): void {
    if (!range) return;
    const view = getView();
    if (!view || !canMeasure()) return clear();
    const { plot } = view;
    const { start, end, pending } = range;
    const a = projectDrawingAnchor(start, view), b = projectDrawingAnchor(end, view);
    const left = Math.min(a.x, b.x) - plot.left, right = Math.max(a.x, b.x) - plot.left;
    const top = Math.min(a.y, b.y) - plot.top, bottom = Math.max(a.y, b.y) - plot.top;
    overlay.hidden = ![left, right, top, bottom].every(Number.isFinite)
      || right < 0 || left > plot.width || bottom < 0 || top > plot.height;
    if (overlay.hidden) return;
    overlay.dataset.direction = end.price < start.price ? "down" : "up";
    Object.assign(overlay.style, {
      left: plot.left + "px", top: plot.top + "px", width: plot.width + "px", height: plot.height + "px",
    });
    Object.assign(area.style, {
      left: left + "px", top: top + "px", width: right - left + "px", height: bottom - top + "px",
    });
    const lines = quickMeasureLines(start, end, view, getSelection());
    if (pending && !drag) lines.push("单击确定终点 · Esc 取消");
    const text = lines.join("\n");
    if (label.textContent !== text) label.textContent = text;
    const center = (Math.max(0, left) + Math.min(plot.width, right)) / 2;
    const width = label.offsetWidth, height = label.offsetHeight;
    const above = top - height - 8, below = bottom + 8;
    const y = above >= 0 && (b.y <= a.y || below + height > plot.height) ? above : below;
    label.style.left = Math.max(0, Math.min(center - width / 2, plot.width - width)) + "px";
    label.style.top = Math.max(0, Math.min(y, plot.height - height)) + "px";
  }

  function anchor(event: PointerEvent, clamp: boolean): DrawingAnchor | null {
    const view = getView();
    if (!view) return null;
    const bounds = canvas.getBoundingClientRect(), { plot } = view;
    const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    return drawingAnchorAt(clamp ? {
      x: Math.max(plot.left, Math.min(plot.left + plot.width, x)),
      y: Math.max(plot.top, Math.min(plot.top + plot.height, y)),
    } : { x, y }, view);
  }

  function begin(event: PointerEvent, start?: DrawingAnchor): void {
    if (!event.isPrimary || event.button !== 0 || event.defaultPrevented || !canMeasure()
      || event.altKey || event.ctrlKey || event.metaKey) return;
    const point = anchor(event, false);
    if (!point) return;
    try { canvas.setPointerCapture(event.pointerId); } catch { return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    drag = event;
    range = { start: start ?? point, end: point, pending: !start };
    canvas.focus({ preventScroll: true });
    render();
  }

  // Start only on unclaimed presses. Once measuring, a second click can land
  // on an existing drawing without selecting or moving it.
  doc.addEventListener("pointerdown", event => {
    if (!range || !event.isPrimary) return;
    const secondStart = range.pending && !drag && event.target === canvas ? range.start : null;
    clear();
    if (secondStart) begin(event, secondStart);
  }, true);
  canvas.addEventListener("pointerdown", event => {
    if (event.shiftKey) begin(event);
  });

  function move(event: PointerEvent): void {
    if (!range || !event.isPrimary || (drag ? drag.pointerId !== event.pointerId : !range.pending)) return;
    const end = anchor(event, true);
    if (end) range.end = end;
    if (drag && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) >= 4) range.pending = false;
  }

  canvas.addEventListener("pointermove", event => {
    if (!drag && !range?.pending) return;
    move(event);
    render();
  });
  canvas.addEventListener("pointerup", event => {
    if (drag?.pointerId !== event.pointerId) return;
    move(event);
    release();
    render();
  });
  const cancel = (event: PointerEvent) => { if (drag?.pointerId === event.pointerId) clear(); };
  canvas.addEventListener("pointercancel", cancel);
  canvas.addEventListener("lostpointercapture", cancel);
  doc.defaultView?.addEventListener("blur", () => { if (drag || range?.pending) clear(); });
  doc.addEventListener("dblclick", event => {
    // The second endpoint may be close enough to count as a native double-click.
    if (!range || event.target !== canvas) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  doc.addEventListener("keydown", event => {
    if (!range || event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    clear();
  });
  return { clear, render };
}
