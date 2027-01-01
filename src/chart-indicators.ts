import type { Candle } from "./candle-intervals.js";
import { createIndicatorDialog } from "./chart-indicator-dialog.js";
import {
  INDICATOR_KEY, INDICATORS, defaultIndicator, indicatorCaption, parseIndicatorPreferences,
  type Indicator, type IndicatorSeries,
} from "./chart-indicator-model.js";
import { indicatorLayout, IndicatorSeriesCache, MIN_PANE_HEIGHT } from "./chart-indicator-series.js";
import { formatIndicatorValue, macdColor } from "./chart-indicator-painter.js";
import { indicatorAction as action } from "./chart-indicator-action.js";
import { duplicateIndicator, focusedIndicators, moveIndicator, nextIndicatorId } from "./chart-indicator-order.js";

export function createChartIndicators(stage: HTMLElement, redraw: () => void, clearPointer: () => void) {
  const trigger = document.querySelector<HTMLButtonElement>("#show-indicators")!;
  const legends = document.querySelector<HTMLElement>("#indicator-legends")!;
  const rows = document.querySelector<HTMLElement>("#indicator-rows")!;
  const fold = document.querySelector<HTMLButtonElement>("#fold-indicators")!;
  const paneLayer = document.querySelector<HTMLElement>("#indicator-panes")!;
  const cache = new IndicatorSeriesCache();
  const heights = new Map<string, number>();
  let raw: string | null = null;
  try { raw = localStorage.getItem(INDICATOR_KEY); } catch { /* Use session state. */ }
  const preferences = parseIndicatorPreferences(raw);
  const { favorites } = preferences;
  let items = preferences.items;
  let previous: { items: Indicator[]; sizes: Map<string, number> } | null = null;
  let soloId: string | null = null;
  const restore = document.createElement("button");
  restore.id = "restore-indicators";
  restore.type = "button";
  restore.textContent = "还原指标";
  restore.hidden = true;
  restore.addEventListener("click", () => {
    solo();
    stage.querySelector<HTMLElement>("#candle-canvas")?.focus({ preventScroll: true });
  });
  legends.prepend(restore);
  let layoutKey = "";
  let compact = false;
  let folded = false;
  let maxPaneHeight = MIN_PANE_HEIGHT;
  let data: IndicatorSeries[] = [];
  const labels = new Map<string, HTMLSpanElement[]>();

  function save() {
    try { localStorage.setItem(INDICATOR_KEY, JSON.stringify({ items, favorites })); }
    catch { /* Keep all controls usable even if storage is unavailable. */ }
  }
  function changed() {
    layoutKey = "";
    save();
    redraw();
  }
  function update(next: Indicator) {
    const i = items.findIndex(item => item.id === next.id);
    if (i < 0) return;
    items[i] = next;
    changed();
  }

  function toggle(item: Indicator, parked = false) {
    const index = items.indexOf(item);
    if (index < 0) return;
    if (soloId && item.id !== soloId && !item.hidden) {
      solo();
      return;
    }
    soloId = null;
    if ((item.hidden || parked) && INDICATORS[item.kind].pane) {
      items.splice(index, 1);
      items.push({ ...item, hidden: false });
      changed();
    } else update({ ...item, hidden: !item.hidden });
  }

  function remove(item: Indicator) {
    const index = items.indexOf(item);
    if (index < 0) return;
    if (item.id === soloId) soloId = null;
    items.splice(index, 1);
    heights.delete(item.id);
    changed();
  }

  function solo(item?: Indicator) {
    if (item && (item.hidden || !items.includes(item))) return;
    soloId = item && soloId !== item.id ? item.id : null;
    layoutKey = "";
    redraw();
  }

  function duplicate(item: Indicator) {
    const copy = duplicateIndicator(items, item, heights);
    if (!copy) return;
    soloId = null;
    changed();
    return copy;
  }

  function move(item: Indicator, by: -1 | 1) {
    if (moveIndicator(items, item, by)) changed();
  }

  function replace(next: readonly Indicator[], sizes?: ReadonlyMap<string, number>) {
    soloId = null;
    previous = { items: items.slice(), sizes: new Map(heights) };
    items = next.slice();
    heights.clear();
    sizes?.forEach((height, id) => heights.set(id, height));
    folded = false;
    setFold(compact);
    changed();
  }

  const dialog = createIndicatorDialog({
    getIndicators: () => items,
    getPrevious: () => previous?.items,
    apply: replace,
    restore() { if (previous) replace(previous.items, previous.sizes); },
    isFavorite: kind => favorites.includes(kind),
    toggleFavorite(kind) {
      const i = favorites.indexOf(kind);
      if (i < 0) favorites.push(kind);
      else favorites.splice(i, 1);
      save();
    },
    add(kind) {
      soloId = null;
      const item = defaultIndicator(kind, nextIndicatorId(items));
      const copies = items.filter(i => i.kind === kind).length;
      const palette = ["#e040fb", "#00bfa5", "#f23645", "#7986cb", "#f9a825"];
      if (copies && item.colors.length === 1 && !INDICATORS[kind].pane) {
        items.push({ ...item, colors: [palette[(copies - 1) % palette.length]] });
      } else items.push(item);
      folded = false;
      setFold(compact);
      changed();
    },
    update,
  });
  trigger.addEventListener("click", dialog.open);
  document.querySelector("#show-indicator-templates")!.addEventListener("click", dialog.templates);
  document.addEventListener("keydown", e => {
    if (e.key !== "/" || (e.shiftKey && e.code === "Slash") || e.repeat || e.defaultPrevented
      || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229
      || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      || e.target instanceof HTMLSelectElement
      || Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"]')).some(panel => panel.getClientRects().length)) return;
    e.preventDefault();
    dialog.open();
  });

  function setFold(value: boolean) {
    rows.hidden = value;
    fold.setAttribute("aria-expanded", String(!value));
    fold.setAttribute("aria-label", value ? "展开指标图例" : "收起指标图例");
    redraw();
  }
  fold.addEventListener("click", () => {
    if (!compact) folded = !rows.hidden;
    setFold(!rows.hidden);
  });
  document.addEventListener("pointerdown", event => {
    if (compact && !rows.hidden && event.target instanceof Node && !legends.contains(event.target)) setFold(true);
  });

  function makeLegend(item: Indicator, parked: boolean) {
    const row = document.createElement("div");
    row.className = "indicator-legend";
    row.dataset.indicator = item.kind;
    row.dataset.id = item.id;
    row.dataset.muted = String(item.hidden || parked);
    row.addEventListener("pointerenter", clearPointer);
    const title = document.createElement("button");
    title.type = "button";
    title.className = "indicator-label";
    const caption = indicatorCaption(item);
    title.textContent = caption;
    title.setAttribute("aria-label", "设置 " + caption);
    title.addEventListener("click", () => dialog.edit(item));
    const actions = document.createElement("div");
    actions.className = "indicator-actions";
    const dim = item.hidden || parked;
    actions.append(action(dim ? "show" : "hide", (dim ? "显示 " : "隐藏 ") + caption, () => toggle(item, parked)),
      action("edit", "调整 " + caption, () => dialog.edit(item)), action("remove", "移除 " + caption, () => remove(item)));
    row.append(title, actions);
    if (!dim) {
      const values = document.createElement("div");
      values.className = "indicator-values";
      const cells = Array.from({ length: item.kind === "MACD" ? 3 : item.colors.length }, (_, index) => {
        const cell = document.createElement("span");
        if (index === 0 && item.filterHidden) cell.hidden = true;
        cell.style.color = item.colors[index] ?? "";
        cell.setAttribute("aria-label", INDICATORS[item.kind].lines[index]?.name ?? "柱状图");
        return cell;
      });
      labels.set(item.id, cells);
      values.append(...cells);
      row.append(values);
    } else if (parked) {
      const expand = document.createElement("button");
      expand.type = "button";
      expand.textContent = "展开副图";
      expand.addEventListener("click", () => actions.querySelector("button")!.click());
      row.append(expand);
    }
    return row;
  }

  function divider(id: string, kind: string) {
    const bar = document.createElement("div");
    bar.className = "indicator-divider";
    bar.setAttribute("role", "separator");
    bar.setAttribute("aria-label", "调整 " + kind + " 副图高度");
    bar.setAttribute("aria-orientation", "horizontal");
    bar.tabIndex = 0;
    let start = 0, initial = 0;
    function resize(value: number) {
      heights.set(id, Math.max(MIN_PANE_HEIGHT, Math.min(maxPaneHeight, value)));
      redraw();
    }
    bar.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !event.isPrimary) return;
      start = event.clientY;
      initial = bar.parentElement!.offsetHeight;
      bar.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    bar.addEventListener("pointermove", event => {
      if (bar.hasPointerCapture(event.pointerId)) resize(initial + start - event.clientY);
    });
    bar.addEventListener("dblclick", () => { heights.delete(id); redraw(); });
    bar.addEventListener("keydown", event => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      resize(bar.parentElement!.offsetHeight + (event.key === "ArrowUp" ? 12 : -12));
    });
    return bar;
  }

  function prepare(candles: readonly Candle[], axisTop: number) {
    const displayed = focusedIndicators(items, soloId);
    data = cache.read(candles, displayed);
    const layout = indicatorLayout(data, axisTop, heights);
    const { panes, paneHeight } = layout;
    maxPaneHeight = layout.maxPaneHeight;
    const paneIds = panes.map(p => p.series.item.id);
    const key = JSON.stringify(paneIds);
    legends.hidden = paneLayer.hidden = !candles.length || !items.length;
    restore.hidden = !soloId;
    const useCompact = axisTop - paneHeight < 205;
    if (compact !== useCompact) {
      compact = useCompact;
      legends.dataset.compact = String(compact);
      setFold(compact || folded);
    }
    if (layoutKey !== key) {
      const focusId = document.activeElement?.closest<HTMLElement>(".indicator-legend")?.dataset.id;
      labels.clear();
      rows.replaceChildren();
      paneLayer.replaceChildren();
      for (const item of displayed) {
        if (!paneIds.includes(item.id)) rows.append(makeLegend(item, !item.hidden && INDICATORS[item.kind].pane));
      }
      fold.querySelector("span")!.textContent = String(rows.childElementCount);
      for (const pane of panes) {
        const { item } = pane.series;
        const container = document.createElement("div");
        container.className = "indicator-pane";
        container.append(divider(item.id, item.kind), makeLegend(item, false));
        paneLayer.append(container);
      }
      if (focusId) {
        const restored = Array.from(stage.querySelectorAll<HTMLElement>(".indicator-legend"))
          .find(row => row.dataset.id === focusId)?.querySelector("button");
        (restored ?? trigger).focus({ preventScroll: true });
      }
      layoutKey = key;
    }
    fold.hidden = !rows.childElementCount;
    legends.hidden ||= fold.hidden && restore.hidden;
    const rowArea = compact ? axisTop - 116 : (axisTop - paneHeight) * 0.36;
    rows.style.maxHeight = Math.max(22, Math.floor(rowArea / 22) * 22) + "px";
    stage.style.setProperty("--indicator-height", paneHeight + "px");
    panes.forEach((pane, i) => {
      const node = paneLayer.children[i] as HTMLElement;
      node.style.top = pane.top + "px";
      node.style.height = pane.height + "px";
      const bar = node.firstElementChild!;
      bar.setAttribute("aria-valuemin", String(Math.min(MIN_PANE_HEIGHT, layout.maxPaneHeight)));
      bar.setAttribute("aria-valuemax", String(layout.maxPaneHeight));
      bar.setAttribute("aria-valuenow", String(pane.height));
    });
    return layout;
  }

  function inspect(index: number | null, digits?: number) {
    for (const series of data) {
      const cells = labels.get(series.item.id);
      if (!cells) continue;
      cells.forEach((cell, i) => {
        const line = series.values[i];
        const value = index === null ? NaN : line[index];
        if (i === 2 && series.item.kind === "MACD") cell.style.color = macdColor(value, line[(index ?? 0) - 1]);
        const text = formatIndicatorValue(value, series.item.kind, digits);
        if (cell.textContent !== text) cell.textContent = text;
      });
    }
  }

  return {
    prepare, inspect, invalidate: (i: number) => cache.invalidate(i), close: dialog.close,
    getItems: () => items, getSeries: () => data, edit: dialog.edit, toggle, remove,
    getSolo: () => soloId, solo, duplicate, move,
  };
}
