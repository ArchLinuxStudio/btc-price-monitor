import { chartIntervalLabel, type CandleInterval } from "./candle-intervals.js";
import type { ChartSelection } from "./chart-selection.js";
import { button, element, icon } from "./chart-dialog-elements.js";
import { adjacentSymbol, chartSymbols, filterSymbols, sameListing, switchInterval, symbolFilters,
  type ChartSymbol, type SymbolFilter } from "./chart-symbol-model.js";
import { requestChartWatchlist, watchSelections } from "./chart-watch-source.js";
import { productKey } from "./product-model.js";
import { createProductIcon } from "./product-icons.js";
import { loadWatchlist } from "./watchlist.js";
import { flagNames, loadWatchlistFlags } from "./watchlist-flags.js";
import { loadWatchRows } from "./watchlist-sections.js";

interface Options {
  canvas: HTMLCanvasElement;
  preferredInterval(): CandleInterval;
  current(): ChartSelection | null;
  canStep(): boolean;
  select(selection: ChartSelection): void;
}

export function createChartSymbols(options: Options) {
  const trigger = document.querySelector<HTMLButtonElement>("#show-chart-symbols")!;
  const overlay = document.querySelector<HTMLElement>("#chart-symbol-overlay")!;
  const panel = overlay.querySelector<HTMLElement>("#chart-symbols")!;
  const query = panel.querySelector<HTMLInputElement>("#chart-symbol-query")!;
  const clear = panel.querySelector<HTMLButtonElement>("#clear-symbol-query")!;
  const dismiss = panel.querySelector<HTMLButtonElement>("#close-chart-symbols")!;
  const filters = panel.querySelector<HTMLElement>("#chart-symbol-filters")!;
  const count = panel.querySelector<HTMLElement>("#symbol-search-count")!;
  const list = panel.querySelector<HTMLElement>("#chart-symbol-results")!;
  const empty = panel.querySelector<HTMLElement>("#chart-symbol-empty")!;
  const note = panel.querySelector<HTMLElement>("#symbol-search-note")!;
  let previous: HTMLElement | null = null;
  let revision = 0;
  let pendingChoice: ChartSymbol | null = null;
  let currentFilter: SymbolFilter = "全部";
  let choices: ChartSymbol[] = [];
  let matches: ChartSymbol[] = [];
  let cursor = -1;
  let recent: string[] = [];
  let offline = false;
  let loading = false;

  const tabs = symbolFilters.map(name => {
    const tab = button(name, () => {
      currentFilter = name;
      refilter();
      query.focus({ preventScroll: true });
    });
    filters.append(tab);
    return tab;
  });

  function currentKey() {
    const selection = options.current();
    return selection ? productKey(selection.product) : "";
  }

  function close(restore = false) {
    revision++;
    pendingChoice = null;
    if (overlay.hidden) return;
    overlay.hidden = true;
    list.replaceChildren();
    choices = matches = [];
    if (restore) (previous?.getClientRects().length ? previous : trigger).focus({ preventScroll: true });
    previous = null;
  }

  function highlight(index: number) {
    list.children[cursor]?.setAttribute("aria-selected", "false");
    cursor = index;
    const target = list.children[cursor] as HTMLElement | undefined;
    const row = matches[index];
    if (target) {
      target.setAttribute("aria-selected", "true");
      query.setAttribute("aria-activedescendant", target.id);
      target.scrollIntoView({ block: "nearest" });
    } else query.removeAttribute("aria-activedescendant");
    const preferred = options.preferredInterval();
    const label = chartIntervalLabel(preferred);
    note.textContent = offline ? "主窗未响应，仅可切换固定来源" : row && switchInterval(preferred, row.selection) !== preferred
      ? `该来源不支持${label}，暂用日线` : `切换时使用${label}周期`;
  }

  function render(preferred = "") {
    clear.hidden = !query.value;
    tabs.forEach((tab, i) => tab.setAttribute("aria-pressed", String(symbolFilters[i] === currentFilter)));
    matches = filterSymbols(choices, query.value, currentFilter, recent);
    const active = options.current();
    const fragment = document.createDocumentFragment();
    for (const [i, row] of matches.entries()) {
      const item = element("div", "chart-symbol-option");
      item.id = "symbol-result-" + i;
      item.dataset.symbolKey = row.key;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", "false");
      item.setAttribute("aria-disabled", String(!!row.status));
      const flag = element("span", "symbol-list-flag");
      if (row.flag) {
        flag.dataset.color = row.flag;
        flag.setAttribute("aria-label", flagNames[row.flag] + "标记");
      }
      const info = element("div", "symbol-list-info");
      const title = element("div", "symbol-list-name");
      title.append(element("strong", "", row.symbol));
      if (!row.selection.product.venue) title.append(element("small", "", "自动"));
      if (sameListing(row.selection, active)) {
        item.setAttribute("aria-current", "true");
        title.append(element("small", "symbol-current", "当前"));
      }
      const name = row.selection.product.name;
      info.append(title, element("span", "", [name, row.group].filter(Boolean).join(" · ")));
      const venue = element("div", "symbol-list-venue");
      venue.append(element("span", "", row.source), element("small", "", row.status || row.badge));
      item.append(flag, createProductIcon(row.selection.product), info, venue, icon("m9 5 7 7-7 7"));
      fragment.append(item);
    }
    list.replaceChildren(fragment);
    list.scrollTop = 0;
    count.textContent = loading ? "" : matches.length + " / " + choices.length;
    empty.hidden = !!matches.length;
    empty.textContent = loading ? "正在读取自选…" : !choices.length ? "暂无自选品种，请在小窗添加"
      : "没有匹配的品种，试试其他关键词或分类";
    const index = matches.findIndex(row => !row.status && row.key === preferred);
    highlight(index >= 0 ? index : matches.findIndex(row => !row.status));
  }

  // A slow confirmation must not open a row the user has since moved away from.
  function refilter() {
    pendingChoice = null;
    render();
  }

  async function snapshot() {
    const data = await requestChartWatchlist();
    const selections = data ?? watchSelections(loadWatchlist(), {});
    const keys = selections.map(s => productKey(s.product));
    return { rows: chartSymbols(selections, loadWatchRows(keys), loadWatchlistFlags()), offline: !data };
  }

  function present(data: Awaited<ReturnType<typeof snapshot>>, preferred = "") {
    loading = false;
    choices = data.rows;
    offline = data.offline;
    render(preferred);
  }

  async function refresh() {
    pendingChoice = null;
    const id = ++revision;
    const data = await snapshot();
    if (id === revision) present(data, matches[cursor]?.key ?? currentKey());
  }

  function show() {
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : trigger;
    currentFilter = "全部";
    query.value = "";
    overlay.hidden = false;
    query.focus({ preventScroll: true });
  }

  function open() {
    if (!overlay.hidden) return;
    show();
    loading = true;
    render();
    void refresh();
  }

  function select(row: ChartSymbol) {
    close();
    options.select(row.selection);
    options.canvas.focus({ preventScroll: true });
  }

  async function confirm(row: ChartSymbol | undefined) {
    if (!row || row.status) return;
    pendingChoice = row;
    const id = ++revision;
    // A failover or delisting while search is open must not silently change venue.
    const data = await snapshot();
    if (id !== revision || pendingChoice !== row) return;
    pendingChoice = null;
    const current = data.rows.find(choice => choice.key === row.key);
    if (!current || current.status || !sameListing(current.selection, row.selection)) {
      present(data, row.key);
      note.textContent = "自选或行情源已变化，请重新选择";
      return;
    }
    select(current);
  }

  async function step(direction: 1 | -1) {
    const id = ++revision;
    const data = await snapshot();
    if (id !== revision || document.activeElement !== options.canvas || !options.canStep()) return;
    const next = adjacentSymbol(data.rows, currentKey(), direction);
    if (next) select(next);
    else {
      show();
      present(data, currentKey());
      if (!offline) note.textContent = "没有其他可切换的 K 线";
    }
  }

  function handleKey(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || event.isComposing || event.keyCode === 229
      || (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable],[role="textbox"]'))) return false;
    const search = (event.ctrlKey || event.metaKey) && !event.shiftKey && event.code === "KeyK";
    const cycle = !event.ctrlKey && !event.metaKey && event.code === "Space"
      && event.target === options.canvas && options.canStep();
    if (!search && !cycle) return false;
    const busy = '[role="dialog"],[role="alertdialog"],[role="menu"],.chart-tool-popup,#drawing-text-editor';
    if (Array.from(document.querySelectorAll(busy)).some(node => node.getClientRects().length)) return false;
    event.preventDefault();
    if (!event.repeat) {
      if (search) open();
      else void step(event.shiftKey ? -1 : 1);
    }
    return true;
  }

  trigger.addEventListener("click", open);
  dismiss.addEventListener("click", () => close(true));
  overlay.addEventListener("click", event => { if (event.target === overlay) close(true); });
  query.addEventListener("input", refilter);
  clear.addEventListener("click", () => { query.value = ""; refilter(); query.focus(); });
  list.addEventListener("click", event => {
    const item = event.target instanceof Element && event.target.closest<HTMLElement>('[role="option"]');
    if (item) void confirm(matches.find(row => row.key === item.dataset.symbolKey));
  });
  overlay.addEventListener("keydown", event => {
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "Tab") {
      const last = tabs[tabs.length - 1];
      if (event.target === (event.shiftKey ? dismiss : last)) {
        event.preventDefault();
        (event.shiftKey ? last : dismiss).focus();
      }
    } else if (event.target === query && event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) void confirm(matches[cursor]);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      query.focus();
      const dir = event.key === "ArrowUp" ? -1 : 1;
      for (let n = 1; n <= matches.length; n++) {
        const index = (cursor + dir * n + matches.length) % matches.length;
        if (!matches[index].status) { pendingChoice = null; highlight(index); break; }
      }
    }
  });
  document.addEventListener("keydown", event => {
    if (overlay.hidden || (event.target instanceof Node && overlay.contains(event.target))) return;
    event.stopPropagation();
    if (event.key === "Escape") close(true);
    else if (event.key === "Tab") { event.preventDefault(); query.focus(); }
  }, true);
  window.addEventListener("storage", event => {
    if (!overlay.hidden && event.key?.startsWith("crypto-top.watchlist")) void refresh();
  });
  return {
    close, handleKey,
    remember(selection: ChartSelection) {
      const key = productKey(selection.product);
      recent = [key, ...recent.filter(entry => entry !== key)];
    },
  };
}
