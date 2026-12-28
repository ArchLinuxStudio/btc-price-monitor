import type { ChartLiveCandlesState } from "./chart-live-candles.js";
import type { ChartSelection } from "./chart-selection.js";
import { formatQuotePrice, productPriceDigits } from "./price-format.js";
import { marketSourceNames, productDisplaySymbol } from "./product-labels.js";

interface TauriEvent<T> {
  payload: T;
}

interface TauriApi {
  core?: {
    invoke?: <T>(command: string, args?: unknown) => Promise<T>;
  };
  event?: {
    listen?: <T>(event: string, handler: (event: TauriEvent<T>) => void) => Promise<() => void>;
  };
}

type TauriGlobal = typeof globalThis & {
  __TAURI__?: TauriApi;
};

export function tauriApi(): TauriApi | null {
  const tauri = (globalThis as TauriGlobal).__TAURI__;
  return tauri && tauri.core && typeof tauri.core.invoke === "function" ? tauri : null;
}

export function invokeTauri<T>(
  command: "get_chart_selection" | "close_chart_window" | "set_chart_fullscreen" | "set_chart_title",
  args?: { fullscreen: boolean | null } | { title: string },
): Promise<T> {
  const invoke = tauriApi()?.core?.invoke;
  if (!invoke) return Promise.reject(new Error("Tauri API is unavailable"));
  return invoke<T>(command, args);
}

export function chartWindowTitle(
  selection: ChartSelection | null,
  current: ChartLiveCandlesState,
  lastClose?: number,
): string {
  if (!selection) return "Crypto Top — K线图";
  const { product, marketSource } = selection;
  const venue = marketSource ?? product.venue;
  const symbol = productDisplaySymbol(product, venue);
  const price = current.price ?? lastClose;
  const status = current.price === null ? "收盘" : current.stale ? "滞后" : current.syncing ? "同步中" : "";
  const value = price === undefined ? "" : " " + formatQuotePrice(price, productPriceDigits(product))
    + (status ? `（${status}）` : "");
  const name = product.name === symbol || product.name === product.symbol ? "" : product.name;
  return [symbol + value, name, venue && marketSourceNames[venue]].filter(Boolean).join(" · ");
}

/** A slow native update must never overwrite a newer selection or queue every tick. */
export function createChartTitleUpdater(
  write = (title: string) => invokeTauri<void>("set_chart_title", { title }),
) {
  let applied = "";
  let requested = "";
  let writing = false;
  return async (title: string): Promise<void> => {
    requested = title;
    if (writing || applied === requested) return;
    writing = true;
    try {
      // Installing history and replaying an existing quote happen in the same turn.
      // Publish their final price once, without briefly labelling it as a close.
      await Promise.resolve();
      while (applied !== requested) {
        const next = requested;
        try {
          await write(next);
          applied = next;
        } catch {
          // Keep chart rendering independent. A later refresh can retry the same title.
          if (next === requested) break;
        }
      }
    } finally {
      writing = false;
    }
  };
}

export function createWindowShortcut(windowMessage: HTMLElement, closeChart: () => Promise<void>) {
  let windowCommandPending = false;
  let windowMessageTimer: number | undefined;

  async function handleWindowShortcut(key: "F11" | "Escape"): Promise<void> {
    if (windowCommandPending) return;
    windowCommandPending = true;
    window.clearTimeout(windowMessageTimer);
    windowMessage.textContent = "";
    try {
      // The OS can also change fullscreen. Only close on Escape from a normal window.
      const wasFullscreen = await invokeTauri<boolean>("set_chart_fullscreen", {
        fullscreen: key === "F11" ? null : false,
      });
      if (key === "Escape" && !wasFullscreen) await closeChart();
    } catch {
      windowMessage.textContent = "无法切换全屏，请重试";
      windowMessageTimer = window.setTimeout(() => { windowMessage.textContent = ""; }, 3000);
    } finally {
      windowCommandPending = false;
    }
  }

  return handleWindowShortcut;
}
