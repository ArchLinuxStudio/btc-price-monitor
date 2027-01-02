import { DEFAULT_FUTURE_RATIO } from "./chart-viewport.js";

/** A real bar's position in the plot, or the live edge when following new bars. */
export interface SavedChartView {
  readonly time: number | null;
  readonly ratio: number;
  /** Fractional timeline slots, including any blank space. */
  readonly count: number;
}

function validView(value: unknown): value is SavedChartView {
  if (!value || typeof value !== "object") return false;
  const { count, time, ratio } = value as Partial<SavedChartView>;
  return typeof count === "number" && count >= 1 && count <= Number.MAX_SAFE_INTEGER
    && typeof ratio === "number" && ratio >= 0 && ratio <= 1
    && (time === null || (typeof time === "number" && Number.isSafeInteger(time) && time >= 0 && time <= 8.64e15));
}

export function createChartViewPreference(
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> = () => localStorage,
) {
  const key = "crypto-top.chart-view.v1";
  let current: SavedChartView | null = null;
  try {
    const saved: unknown = JSON.parse(storage().getItem(key) ?? "null");
    if (validView(saved)) current = saved;
  } catch { /* Start with the default view. */ }
  function remember(view: SavedChartView | null) {
    current = view;
    try {
      if (view) storage().setItem(key, JSON.stringify(view));
      else storage().removeItem(key);
    } catch { /* Keep the selection for the lifetime of this WebView. */ }
  }
  return {
    get value() { return current; },
    remember,
    followLatest() {
      if (!current || current.time === null) return;
      remember({ count: current.count, time: null, ratio: 1 / (1 + DEFAULT_FUTURE_RATIO) });
    },
  };
}
