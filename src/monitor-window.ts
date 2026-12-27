import type { MonitorElements } from "./monitor-elements.js";

export interface QuoteLayout {
  rowCount: number;
  sectionCount: number;
}

interface MonitorLayout extends QuoteLayout {
  managementOpen: boolean;
  fitToContents?: boolean;
}

interface MonitorHeightRequest extends QuoteLayout {
  requestedHeight: number;
}

interface ChartWindowRequest {
  selectionJson: string;
}

interface ResizeDragState {
  startHeight: number;
  startClientY: number;
  pointerId: number | null;
}

interface TauriApi {
  core?: {
    invoke?: <T = unknown>(command: string, args?: unknown) => Promise<T>;
  };
}

type TauriGlobal = typeof globalThis & {
  __TAURI__?: TauriApi;
};

export function getTauriInvoke() {
  return (globalThis as TauriGlobal).__TAURI__?.core?.invoke;
}

type TauriCommand =
  | "close_window"
  | "ensure_always_on_top"
  | "set_monitor_layout"
  | "resize_monitor_height"
  | "show_chart_window";

export function tauriInvoke(command: "set_monitor_layout", args: MonitorLayout): Promise<unknown>;
export function tauriInvoke(command: "resize_monitor_height", args: MonitorHeightRequest): Promise<unknown>;
export function tauriInvoke(command: "show_chart_window", args: ChartWindowRequest): Promise<unknown>;
export function tauriInvoke(command: "close_window" | "ensure_always_on_top"): Promise<unknown>;
export function tauriInvoke(
  command: TauriCommand,
  args?: MonitorLayout | MonitorHeightRequest | ChartWindowRequest,
): Promise<unknown> {
  const invoke = getTauriInvoke();
  if (!invoke) return Promise.resolve();
  return invoke(command, args).catch(() => undefined);
}

export function bindMonitorWindow(
  elements: Pick<MonitorElements, "monitor" | "resizeHandle">,
  isManagementOpen: () => boolean,
  quoteLayout: () => QuoteLayout,
) {
  let fitOnNextQuoteLayout = false;
  let layoutFrame: number | null = null;
  let layoutQueue: Promise<unknown> = Promise.resolve();
  let pendingResizeHeight: number | null = null;
  let resizeFrame: number | null = null;
  let resizeInFlight = false;
  let resizeDrag: ResizeDragState | null = null;

  function fitNextQuoteLayout(): void {
    fitOnNextQuoteLayout = true;
  }

  function scheduleMonitorHeight(): void {
    if (resizeFrame !== null || resizeInFlight || pendingResizeHeight === null) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = null;
      if (pendingResizeHeight === null) return;
      const height = pendingResizeHeight!;
      pendingResizeHeight = null;
      resizeInFlight = true;
      layoutQueue = layoutQueue
        .then(() => isManagementOpen() ? undefined : tauriInvoke("resize_monitor_height", {
          ...quoteLayout(),
          requestedHeight: height,
        }))
        .catch(() => undefined)
        .finally(() => {
          resizeInFlight = false;
          scheduleMonitorHeight();
        });
    });
  }

  function queueMonitorHeight(requestedHeight: number): void {
    pendingResizeHeight = Math.max(0, Math.round(requestedHeight));
    scheduleMonitorHeight();
  }

  function resizeHeightAt(clientY: number): number | null {
    if (!resizeDrag) return null;
    return resizeDrag.startHeight + clientY - resizeDrag.startClientY;
  }

  function clearResizeDrag(clearPending: boolean): void {
    resizeDrag = null;
    if (clearPending) pendingResizeHeight = null;
    elements.monitor.classList.remove("is-resizing");
  }

  function setMonitorLayout(): void {
    if (layoutFrame !== null) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = null;
      layoutQueue = layoutQueue
        .then(() => {
          // Read the current mode after any earlier resize finishes. A quick
          // return to management must leave the fit pending for the quote view.
          const requestedLayout: MonitorLayout = { ...quoteLayout(), managementOpen: isManagementOpen() };
          if (!requestedLayout.managementOpen && fitOnNextQuoteLayout) {
            requestedLayout.fitToContents = true;
            fitOnNextQuoteLayout = false;
          }
          return tauriInvoke("set_monitor_layout", requestedLayout);
        })
        .catch(() => undefined);
    });
  }

  function beginResizeDrag(clientY: number, pointerId: number | null): void {
    resizeDrag = {
      startHeight: globalThis.innerHeight,
      startClientY: clientY,
      pointerId,
    };
    elements.monitor.classList.add("is-resizing");
  }

  if ("PointerEvent" in globalThis) {
    elements.resizeHandle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary || isManagementOpen() || quoteLayout().rowCount <= 4) {
        return;
      }
      event.preventDefault();
      beginResizeDrag(event.clientY, event.pointerId);
      elements.resizeHandle.setPointerCapture(event.pointerId);
    });

    elements.resizeHandle.addEventListener("pointermove", (event) => {
      if (!resizeDrag || resizeDrag.pointerId !== event.pointerId) return;
      event.preventDefault();
      const height = resizeHeightAt(event.clientY);
      if (height !== null) queueMonitorHeight(height);
    });

    elements.resizeHandle.addEventListener("pointerup", (event) => {
      if (!resizeDrag || resizeDrag.pointerId !== event.pointerId) return;
      event.preventDefault();
      const height = resizeHeightAt(event.clientY);
      if (height !== null) queueMonitorHeight(height);
      if (elements.resizeHandle.hasPointerCapture(event.pointerId)) {
        elements.resizeHandle.releasePointerCapture(event.pointerId);
      }
      clearResizeDrag(false);
    });

    elements.resizeHandle.addEventListener("pointercancel", () => clearResizeDrag(false));
    elements.resizeHandle.addEventListener("lostpointercapture", (event) => {
      if (resizeDrag?.pointerId === event.pointerId) clearResizeDrag(false);
    });
  } else {
    elements.resizeHandle.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || isManagementOpen() || quoteLayout().rowCount <= 4) return;
      event.preventDefault();
      beginResizeDrag(event.clientY, null);
    });

    globalThis.addEventListener("mousemove", (event) => {
      if (!resizeDrag) return;
      if ((event.buttons & 1) === 0) {
        clearResizeDrag(false);
        return;
      }
      event.preventDefault();
      const height = resizeHeightAt(event.clientY);
      if (height !== null) queueMonitorHeight(height);
    });

    globalThis.addEventListener("mouseup", (event) => {
      if (!resizeDrag || event.button !== 0) return;
      event.preventDefault();
      const height = resizeHeightAt(event.clientY);
      if (height !== null) queueMonitorHeight(height);
      clearResizeDrag(false);
    });
  }

  elements.resizeHandle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    queueMonitorHeight(globalThis.innerHeight + (event.key === "ArrowDown" ? 33 : -33));
  });

  return { clearResizeDrag, fitNextQuoteLayout, setMonitorLayout };
}
