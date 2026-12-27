import type { ChartElements } from "./chart-elements.js";
import type { ChartNavigation } from "./chart-navigation.js";
import type { ChartPriceControls } from "./chart-price-controls.js";
import { panPriceRange, type ChartPriceRange } from "./chart-price-scale.js";
import type { createChartRenderer } from "./chart-renderer.js";
import { isCandleViewportReset, type CandleViewport } from "./chart-viewport.js";

interface PanState {
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startPriceRange: ChartPriceRange | null;
  readonly startViewport: CandleViewport;
}

interface NavigationState {
  readonly navigation: Pick<ChartNavigation, "setViewport" | "zoom" | "pan" | "needsOlder"> | null;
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
  "canvas" | "zoomIn" | "zoomOut" | "panLeft" | "panRight" | "resetView" | "toggleCrosshair" | "goToStart" | "goToLatest"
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
  let panState: PanState | null = null;

  function cancelPan(releaseCapture = true): void {
    const activePan = panState;
    panState = null;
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
    if (panState && prepended !== 0) {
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

  function wheelDeltaPixels(event: WheelEvent, pageHeight: number): number {
    if (event.deltaMode === 1) return event.deltaY * 16;
    if (event.deltaMode === 2) return event.deltaY * Math.max(1, pageHeight);
    return event.deltaY;
  }

  function handleCanvasWheel(event: WheelEvent): void {
    const crosshairScale = renderer.scale;
    if (!crosshairScale || event.deltaY === 0) return;
    const canvasBounds = elements.canvas.getBoundingClientRect();
    const { plot } = crosshairScale;
    const anchor = Math.min(
      1,
      Math.max(0, (event.clientX - canvasBounds.left - plot.left) / plot.width),
    );
    const deltaPixels = Math.min(
      240,
      Math.max(-240, wheelDeltaPixels(event, canvasBounds.height)),
    );
    event.preventDefault();
    zoomViewport(Math.exp(-deltaPixels * 0.002), anchor);
  }

  function handlePointerDown(event: PointerEvent): void {
    trackCrosshair(event);
    const crosshairScale = renderer.scale;
    if (
      !crosshairScale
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
      || localY > plot.top + plot.height
    ) {
      return;
    }

    cancelPan();
    try {
      elements.canvas.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    state.navigation?.setViewport(state.viewport);
    panState = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPriceRange: priceControls.manualRange,
      startViewport: state.viewport,
    };
    elements.canvas.focus({ preventScroll: true });
    event.preventDefault();
  }

  function handlePointerMove(event: PointerEvent): void {
    trackCrosshair(event);
    const crosshairScale = renderer.scale;
    if (!panState || !crosshairScale || event.pointerId !== panState.pointerId) return;
    const { plot } = crosshairScale;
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

  elements.zoomOut.addEventListener("click", () => zoomViewport(1 / 1.4));
  elements.zoomIn.addEventListener("click", () => zoomViewport(1.4));
  elements.panLeft.addEventListener("click", () => stepViewport(-1));
  elements.panRight.addEventListener("click", () => stepViewport(1));
  elements.resetView.addEventListener("click", state.resetViewport);
  elements.toggleCrosshair.addEventListener("click", renderer.toggleCrosshair);
  elements.goToStart.addEventListener("click", goToStart);
  elements.goToLatest.addEventListener("click", () => panViewport(Number.POSITIVE_INFINITY));
  elements.canvas.addEventListener("wheel", handleCanvasWheel, { passive: false });
  elements.canvas.addEventListener("pointerdown", handlePointerDown);
  elements.canvas.addEventListener("pointermove", handlePointerMove);
  elements.canvas.addEventListener("pointerup", finishPointerPan);
  elements.canvas.addEventListener("pointerleave", clearCrosshair);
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
      || event.clientY - elements.canvas.getBoundingClientRect().top <= crosshairScale.plot.top + crosshairScale.plot.height
      || (isCandleViewportReset(state.viewport, state.candleCount) && !state.navigation?.needsOlder && !priceControls.manualRange)) return;
    event.preventDefault();
    state.resetViewport();
  });
  elements.canvas.addEventListener("keydown", handleCanvasKeydown);

  return { get panning() { return panState !== null; }, cancelPan, prependHistory };
}
