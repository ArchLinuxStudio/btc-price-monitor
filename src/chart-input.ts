import type { ChartElements } from "./chart-elements.js";
import type { ChartNavigation } from "./chart-navigation.js";
import type { ChartPriceControls } from "./chart-price-controls.js";
import { panPriceRange, type ChartPriceRange } from "./chart-price-scale.js";
import type { createChartRenderer } from "./chart-renderer.js";
import type { CandleViewport } from "./chart-viewport.js";

interface PanState {
  readonly kind: "pan";
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startPriceRange: ChartPriceRange | null;
  readonly startViewport: CandleViewport;
}

interface TimeScaleDrag {
  readonly kind: "time";
  readonly pointerId: number;
  lastClientX: number;
}

interface NavigationState {
  readonly navigation: Pick<ChartNavigation, "setViewport" | "zoom" | "pan"> | null;
  readonly candleCount: number;
  readonly viewport: CandleViewport;
  clearDateRange(): void;
  resetViewport(): void;
}

export interface ChartInput {
  readonly panning: boolean;
  cancelPan(): void;
  prependHistory(count: number): void;
}

type InputElements = Pick<ChartElements,
  "canvas" | "toggleCrosshair" | "goToStart" | "goToLatest"
>;
type InputRenderer = Pick<ReturnType<typeof createChartRenderer>,
  "scale" | "trackCrosshair" | "clearCrosshair" | "toggleCrosshair" | "scheduleDraw"
>;

export function bindChartInput(
  elements: InputElements,
  renderer: InputRenderer,
  priceControls: Pick<ChartPriceControls, "manualRange" | "setManualRange">,
  state: NavigationState,
): ChartInput {
  const { trackCrosshair, clearCrosshair, scheduleDraw } = renderer;
  let panState: PanState | TimeScaleDrag | null = null;
  let axisCursor = false;

  function showAxisCursor(show: boolean): void {
    if (axisCursor === show) return;
    axisCursor = show;
    elements.canvas.style.cursor = show ? "ew-resize" : "";
  }

  function updateCursor(event: PointerEvent): void {
    const scale = renderer.scale;
    if (!scale) return showAxisCursor(false);
    const { plot } = scale;
    showAxisCursor(event.offsetX >= plot.left && event.offsetX <= plot.left + plot.width
      && event.offsetY > (scale.timeAxisTop ?? plot.top + plot.height));
  }

  function cancelPan(releaseCapture = true): void {
    const activePan = panState;
    panState = null;
    if (activePan?.kind === "time") showAxisCursor(false);
    if (!activePan || !releaseCapture || !elements.canvas.hasPointerCapture(activePan.pointerId)) {
      return;
    }
    try {
      elements.canvas.releasePointerCapture(activePan.pointerId);
    } catch {
      // The WebView may already have released capture while hiding the window.
    }
  }

  // Older bars change indices, including the origin of an in-progress drag.
  function prependHistory(prepended: number): void {
    if (panState?.kind === "pan" && prepended !== 0) {
      panState = {
        ...panState,
        startViewport: {
          ...panState.startViewport,
          start: panState.startViewport.start + prepended,
        },
      };
    }
  }

  function zoomViewport(scale: number, anchor?: number): void {
    if (state.candleCount === 0) return;
    state.clearDateRange();
    cancelPan();
    state.navigation?.zoom(scale, anchor);
  }

  function panViewport(delta: number): void {
    if (state.candleCount === 0) return;
    state.clearDateRange();
    cancelPan();
    state.navigation?.pan(delta);
  }

  function stepViewport(direction: -1 | 1): void {
    panViewport(direction * Math.max(1, state.viewport.count * 0.1));
  }

  function goToStart(): void {
    state.clearDateRange();
    cancelPan();
    state.navigation?.setViewport({ start: 0, count: state.viewport.count });
  }

  function wheelDeltaPixels(delta: number, mode: number, pageSize: number): number {
    if (mode === 1) return delta * 16;
    if (mode === 2) return delta * Math.max(1, pageSize);
    return delta;
  }

  function handleCanvasWheel(event: WheelEvent): void {
    const crosshairScale = renderer.scale;
    if (!crosshairScale || event.defaultPrevented || state.candleCount === 0) return;
    const { plot } = crosshairScale;
    // Some WebViews already translate Shift + wheel into deltaX. Use only
    // the dominant axis so a diagonal swipe never both pans and zooms.
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    if (!event.ctrlKey && !event.metaKey && (horizontal || event.shiftKey)) {
      const delta = horizontal ? event.deltaX : event.deltaY;
      if (!delta || plot.width <= 0) return;
      event.preventDefault();
      panViewport(wheelDeltaPixels(delta, event.deltaMode, plot.width) * state.viewport.count / plot.width);
      return;
    }
    if (!event.deltaY) return;
    const canvasBounds = elements.canvas.getBoundingClientRect();
    const anchor = Math.min(
      1,
      Math.max(0, (event.clientX - canvasBounds.left - plot.left) / plot.width),
    );
    const deltaPixels = Math.min(
      240,
      Math.max(-240, wheelDeltaPixels(event.deltaY, event.deltaMode, canvasBounds.height)),
    );
    event.preventDefault();
    zoomViewport(Math.exp(-deltaPixels * 0.002), anchor);
  }

  function handlePointerDown(event: PointerEvent): void {
    trackCrosshair(event);
    const crosshairScale = renderer.scale;
    if (
      !crosshairScale
      || state.candleCount === 0
      || event.defaultPrevented
      || !event.isPrimary
      || event.button !== 0
    ) {
      return;
    }
    const canvasBounds = elements.canvas.getBoundingClientRect();
    const { plot } = crosshairScale;
    const localX = event.clientX - canvasBounds.left;
    const localY = event.clientY - canvasBounds.top;
    if (
      localX < plot.left
      || localX > plot.left + plot.width
      || localY < plot.top
      || localY > canvasBounds.height
    ) {
      return;
    }

    cancelPan();
    try {
      elements.canvas.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    if (localY > (crosshairScale.timeAxisTop ?? plot.top + plot.height)) {
      panState = { kind: "time", pointerId: event.pointerId, lastClientX: event.clientX };
      showAxisCursor(true);
    } else {
      state.navigation?.setViewport(state.viewport);
      panState = {
        kind: "pan",
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPriceRange: localY <= plot.top + plot.height ? priceControls.manualRange : null,
        startViewport: state.viewport,
      };
    }
    elements.canvas.focus({ preventScroll: true });
    event.preventDefault();
  }

  function handlePointerMove(event: PointerEvent): void {
    trackCrosshair(event);
    const crosshairScale = renderer.scale;
    if (!crosshairScale || !event.isPrimary) return;
    const { plot } = crosshairScale;
    if (!panState) return updateCursor(event);
    if (event.pointerId !== panState.pointerId) return;
    if (panState.kind === "time") {
      // Zoom the displayed range incrementally, including when a history
      // page arrives or the user reverses direction at a spacing limit.
      const dx = panState.lastClientX - event.clientX;
      panState.lastClientX = event.clientX;
      event.preventDefault();
      if (dx !== 0) {
        state.clearDateRange();
        state.navigation?.zoom(Math.exp(dx / Math.max(120, plot.width / 3)));
      }
      return;
    }
    const delta = (
      (panState.startClientX - event.clientX) * panState.startViewport.count / plot.width
    );
    const requestedStart = panState.startViewport.start + delta;
    if (delta !== 0) state.clearDateRange();
    if (panState.startPriceRange && panState.startPriceRange.mode === priceControls.manualRange?.mode) {
      priceControls.setManualRange(panPriceRange(panState.startPriceRange, event.clientY - panState.startClientY, plot.height));
    }
    state.navigation?.setViewport({
      start: requestedStart,
      count: panState.startViewport.count,
    });
    if (Math.abs(state.viewport.start - requestedStart) > 1e-8) {
      // Discard movement beyond the edge so reversing a held drag responds at once.
      panState = { ...panState, startClientX: event.clientX, startViewport: state.viewport };
    }
    event.preventDefault();
  }

  function finishPointerPan(event: PointerEvent): void {
    if (!panState || event.pointerId !== panState.pointerId) return;
    event.preventDefault();
    cancelPan();
    if (event.type === "pointerup") updateCursor(event);
    scheduleDraw();
  }

  function handleCanvasKeydown(event: KeyboardEvent): void {
    if (state.candleCount === 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    let handled = true;
    switch (event.key) {
      case "+":
      case "=":
        zoomViewport(1.4);
        break;
      case "-":
      case "_":
        zoomViewport(1 / 1.4);
        break;
      case "ArrowLeft":
        stepViewport(-1);
        break;
      case "ArrowRight":
        stepViewport(1);
        break;
      case "Home":
        goToStart();
        break;
      case "End":
        panViewport(Number.POSITIVE_INFINITY);
        break;
      case "0":
        state.resetViewport();
        break;
      default:
        handled = false;
    }
    if (handled) event.preventDefault();
  }

  elements.toggleCrosshair.addEventListener("click", renderer.toggleCrosshair);
  elements.goToStart.addEventListener("click", goToStart);
  elements.goToLatest.addEventListener("click", () => panViewport(Number.POSITIVE_INFINITY));
  elements.canvas.addEventListener("wheel", handleCanvasWheel, { passive: false });
  elements.canvas.addEventListener("pointerdown", handlePointerDown);
  elements.canvas.addEventListener("pointermove", handlePointerMove);
  elements.canvas.addEventListener("pointerup", finishPointerPan);
  elements.canvas.addEventListener("pointerleave", () => {
    if (panState?.kind !== "time") showAxisCursor(false);
    clearCrosshair();
  });
  elements.canvas.addEventListener("pointercancel", (event) => {
    finishPointerPan(event);
    clearCrosshair();
  });
  elements.canvas.addEventListener("lostpointercapture", (event) => {
    if (panState?.pointerId === event.pointerId) cancelPan(false);
  });
  elements.canvas.addEventListener("dblclick", (event) => {
    const crosshairScale = renderer.scale;
    if (!crosshairScale || state.candleCount === 0
      || event.clientY - elements.canvas.getBoundingClientRect().top <=
        (crosshairScale.timeAxisTop ?? crosshairScale.plot.top + crosshairScale.plot.height)) return;
    event.preventDefault();
    state.resetViewport();
  });
  elements.canvas.addEventListener("keydown", handleCanvasKeydown);

  return { get panning() { return panState !== null; }, cancelPan, prependHistory };
}
