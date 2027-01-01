import type { Indicator } from "./chart-indicator-model.js";

/** Presets and saved combinations carry their own instance ids. */
export function nextIndicatorId(items: readonly Indicator[]): string {
  const used = new Set(items.map(item => item.id));
  let i = 1;
  while (used.has("i" + i)) i++;
  return "i" + i;
}

export function duplicateIndicator(items: Indicator[], item: Indicator, heights: Map<string, number>): Indicator | undefined {
  const index = items.indexOf(item);
  if (index < 0) return;
  const copy = { ...item, id: nextIndicatorId(items), params: item.params.slice(), colors: item.colors.slice() };
  const height = heights.get(item.id);
  if (height !== undefined) heights.set(copy.id, height);
  items.splice(index + 1, 0, copy);
  return copy;
}

/** Keep overlay and pane identity intact so manual heights and calculations follow the item. */
export function moveIndicator(items: Indicator[], item: Indicator, by: -1 | 1): boolean {
  const from = items.indexOf(item);
  const to = from + by;
  if (from < 0 || to < 0 || to >= items.length) return false;
  items.splice(from, 1);
  items.splice(to, 0, item);
  return true;
}

/** A temporary selection is independent of persisted visibility and templates. */
export function focusedIndicators(items: readonly Indicator[], id: string | null): readonly Indicator[] {
  const selected = id && items.find(item => item.id === id && !item.hidden);
  return selected ? [selected] : items;
}
