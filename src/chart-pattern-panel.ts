import { candleIntervalDurationMs, type Candle, type CandleInterval } from "./candle-intervals.js";
import type { ChartSelection } from "./chart-selection.js";
import type { ChartTimeFormatter } from "./chart-timezone.js";
import { candleViewportBounds, type CandleViewport } from "./chart-viewport.js";
import type { ChartScale } from "./chart-canvas.js";
import { candleTable, copyChartText } from "./chart-copy.js";
import { closedBarCount } from "./chart-replay-model.js";
import { PATTERNS, type PatternKind } from "./chart-pattern-model.js";
import { parsePatternFilters, PATTERN_KEY, PatternIndex, patternKinds, patternNames } from "./chart-patterns.js";
import { paintPatternMarks } from "./chart-pattern-painter.js";
import { productPriceDigits, formatQuotePrice } from "./price-format.js";

const PAGE_SIZE = 20;
interface ChartData {
  selection: ChartSelection | null;
  selectedInterval: CandleInterval;
  candles: readonly Candle[];
  replaying: boolean;
  chartClock: { readonly formatter: ChartTimeFormatter };
}
interface Actions {
  analysisTime(): number;
  redraw(): void;
  locate(time: number): void;
  replay(time: number): void;
}

function preferences() {
  try { return parsePatternFilters(JSON.parse(localStorage.getItem(PATTERN_KEY) ?? "null")); }
  catch { return parsePatternFilters(null); }
}

export function createPatternPanel(actions: Actions) {
  const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const panel = el("sidebar-patterns");
  const toggle = el("sidebar-patterns-toggle");
  const controls = el("pattern-options");
  const filter = el("patterns-filter");
  const visible = el("patterns-visible");
  const loaded = el("patterns-loaded");
  const pin = el<HTMLInputElement>("patterns-pin");
  const period = el<HTMLSelectElement>("patterns-period");
  const multiple = el<HTMLSelectElement>("patterns-multiple");
  const confirmVolume = el<HTMLInputElement>("patterns-confirm");
  const entries = el("pattern-list");
  const pages = panel.querySelector<HTMLElement>(".pattern-pages")!;
  const next = el<HTMLButtonElement>("patterns-older");
  const prev = el<HTMLButtonElement>("patterns-newer");
  const count = el("pattern-count");
  const copy = el<HTMLButtonElement>("pattern-copy");
  const inspection = el("pattern-inspection");
  const note = el("pattern-note");
  const filters = preferences();
  const index = new PatternIndex();
  const boxes = new Map<PatternKind, HTMLInputElement>();
  let data: ChartData | undefined;
  let closed = 0;
  let selected: number | undefined;
  let first = 0, end = 0, page = 0;
  let shown = "";
  let lastFormatter: ChartTimeFormatter | undefined;
  let copyNotice = 0;
  let deadline = Infinity;
  let volume = true;

  for (const key of patternKinds) {
    const item = PATTERNS[key];
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = key;
    input.addEventListener("change", () => {
      filters.kinds = patternKinds.filter(k => boxes.get(k)!.disabled ? filters.kinds.includes(k) : boxes.get(k)!.checked);
      change();
    });
    boxes.set(key, input);
    label.append(input, item.name);
    el("pattern-kinds").append(label);
    const title = document.createElement("dt");
    title.textContent = item.name;
    const definition = document.createElement("dd");
    definition.textContent = item.description;
    el("pattern-rules").append(title, definition);
  }

  function updateControls(): void {
    visible.setAttribute("aria-pressed", String(!filters.loaded));
    loaded.setAttribute("aria-pressed", String(filters.loaded));
    pin.checked = filters.pin;
    toggle.classList.toggle("is-pinned", filters.pin);
    period.value = String(filters.period);
    multiple.value = String(filters.multiple);
    let enabled = 0;
    for (const [kind, box] of boxes) {
      box.checked = kind === "volume" ? volume && (filters.requireVolume || filters.kinds.includes(kind)) : filters.kinds.includes(kind);
      box.disabled = kind === "volume" && (!volume || filters.requireVolume);
      if (!box.disabled && box.checked) enabled++;
    }
    el("patterns-volume-row").hidden = !volume;
    el("patterns-confirm-row").hidden = !volume;
    confirmVolume.checked = filters.requireVolume;
    filter.lastChild!.textContent = "筛选 " + enabled;
  }

  function reset(): void {
    index.clear();
    data = undefined;
    selected = undefined;
    deadline = Infinity;
    first = end = page = 0;
    shown = "";
    entries.replaceChildren();
    inspection.textContent = "";
    count.textContent = "匹配 0 根";
    note.textContent = "";
    copy.disabled = true;
    pages.hidden = true;
    clearCopy();
  }

  function change(): void {
    try { localStorage.setItem(PATTERN_KEY, JSON.stringify(filters)); } catch { /* session only */ }
    page = 0;
    selected = undefined;
    shown = "";
    clearCopy();
    updateControls();
    actions.redraw();
  }

  filter.addEventListener("click", () => {
    controls.hidden = !controls.hidden;
    filter.setAttribute("aria-expanded", String(!controls.hidden));
  });
  for (const button of controls.querySelectorAll<HTMLButtonElement>("[data-pattern-set]")) {
    button.addEventListener("click", () => {
      const set = button.dataset.patternSet;
      filters.requireVolume = false;
      filters.kinds = patternKinds.filter(k => set === "all"
        || (set === "break" && (k === "highBreak" || k === "lowBreak"))
        || (set === "shape" && k !== "highBreak" && k !== "lowBreak" && k !== "volume"));
      change();
    });
  }
  period.addEventListener("change", () => { filters.period = Number(period.value); change(); });
  multiple.addEventListener("change", () => { filters.multiple = Number(multiple.value); change(); });
  confirmVolume.addEventListener("change", () => { filters.requireVolume = confirmVolume.checked; change(); });
  pin.addEventListener("change", () => { filters.pin = pin.checked; change(); });
  visible.addEventListener("click", () => { filters.loaded = false; change(); });
  loaded.addEventListener("click", () => { filters.loaded = true; change(); });
  updateControls();

  function clearCopy(): void {
    window.clearTimeout(copyNotice);
    copy.textContent = "复制结果";
  }

  copy.addEventListener("click", async () => {
    if (!data?.selection?.marketSource || end <= first) return;
    const hits = index.matches.slice(first, end);
    const bars = hits.map(hit => data!.candles[hit.index]);
    const table = candleTable(data.selection, data.selectedInterval, bars).split("\n");
    const text = table.map((row, i) => row + "\t" + (i ? patternNames(hits[i - 1], filters) : "匹配条件")).join("\n");
    const success = await copyChartText(text);
    clearCopy();
    copy.textContent = success ? "已复制 " + hits.length + " 根" : "复制失败";
    copyNotice = window.setTimeout(clearCopy, 2200);
  });

  function inspect(i: number | null): void {
    if (!data || panel.hidden) return;
    const bar = i === null ? undefined : data.candles[i];
    const hit = i === null ? undefined : index.at(i);
    const summary = !bar ? "移动十字线查看对应形态" : bar.reference ? "参考价不参与筛选"
      : i! >= closed ? "本根尚未收盘" : hit ? hit.kinds.map(k => PATTERNS[k].name).join(" · ") : "无匹配";
    const value = (bar ? data.chartClock.formatter.detail(bar.openTime).slice(5, 16) + "　" : "") + summary;
    if (inspection.textContent !== value) inspection.textContent = value;
  }

  function list(): void {
    if (!data || panel.hidden) return;
    const { candles, chartClock, selection, replaying } = data;
    const total = end - first;
    const max = Math.max(1, Math.ceil(total / PAGE_SIZE));
    page = Math.min(Math.max(0, page), max - 1);
    const upper = end - page * PAGE_SIZE;
    const hits = index.matches.slice(Math.max(first, upper - PAGE_SIZE), upper).reverse();
    const signature = [first, end, page, replaying, closed >= 2,
      ...hits.map(h => h.time + "/" + h.kinds.join(",") + "/" + candles[h.index].close)].join("|");
    if (signature === shown && lastFormatter === chartClock.formatter) return;
    shown = signature;
    lastFormatter = chartClock.formatter;
    const digits = productPriceDigits(selection?.product);
    copy.disabled = !total;
    pages.hidden = max === 1;
    prev.disabled = page === 0;
    next.disabled = page === max - 1;
    el("patterns-page").textContent = (page + 1) + " / " + max;
    count.textContent = "匹配 " + total + " 根";
    const noFilters = !filters.kinds.some(k => k !== "volume" || (volume && !filters.requireVolume));
    note.textContent = noFilters ? "请在筛选中选择可用条件。"
      : !total ? "当前范围没有匹配的已收盘交易 K 线。"
      : filters.requireVolume && volume ? "仅含同时放量的已收盘匹配 · 点击定位" : "仅含已收盘交易 K 线 · 点击定位";
    if (!volume) note.textContent += selection?.product.marketType === "index" ? "　指数不筛选成交量" : "　外汇不筛选成交量";
    const rows = document.createDocumentFragment();
    for (const hit of hits) {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.patternTime = String(hit.time);
      button.setAttribute("aria-pressed", String(hit.time === selected));
      const when = chartClock.formatter.detail(hit.time);
      const price = formatQuotePrice(candles[hit.index].close, digits);
      button.setAttribute("aria-label", "定位 " + when + " " + patternNames(hit, filters) + " 收盘 " + price);
      const title = document.createElement("span");
      for (const key of hit.kinds) {
        const chip = document.createElement("span");
        chip.dataset.tone = PATTERNS[key].tone;
        chip.textContent = PATTERNS[key].name;
        title.append(chip);
      }
      const values = document.createElement("small");
      values.textContent = when.slice(0, 16) + "　" + price;
      button.append(title, values);
      row.append(button);
      if (!replaying && closed >= 2) {
        const play = document.createElement("button");
        play.type = "button";
        play.textContent = "回放";
        play.dataset.patternReplay = String(hit.time);
        play.setAttribute("aria-label", "从 " + when + " 开始回放");
        row.append(play);
      }
      rows.append(row);
    }
    entries.replaceChildren(rows);
  }

  prev.addEventListener("click", () => { page--; list(); });
  next.addEventListener("click", () => { page++; list(); });
  entries.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || !data) return;
    const time = Number(button.dataset.patternTime ?? button.dataset.patternReplay);
    if (button.dataset.patternReplay) { actions.replay(time); return; }
    selected = time;
    for (const row of entries.querySelectorAll<HTMLButtonElement>("[data-pattern-time]")) {
      row.setAttribute("aria-pressed", String(row === button));
    }
    actions.locate(time);
  });

  function prepare(frame: ChartData): void {
    if (panel.hidden && !filters.pin) {
      if (data) reset();
      return;
    }
    data = frame;
    const nextVolume = frame.selection?.marketSource !== "bitget" && frame.selection?.product.marketType !== "index";
    if (nextVolume !== volume) {
      volume = nextVolume;
      updateControls();
      shown = "";
    }
    closed = frame.replaying ? frame.candles.length : closedBarCount(frame.candles, frame.selectedInterval, actions.analysisTime());
    const delayed = frame.selection?.marketSource === "eastmoney" && frame.selectedInterval.endsWith("m");
    deadline = delayed || closed === frame.candles.length ? Infinity
      : frame.candles[closed].openTime + candleIntervalDurationMs(frame.selectedInterval);
    index.update(frame.candles, closed, filters, volume);
    if (!frame.candles.length) { first = end = 0; list(); }
  }

  function paint(ctx: CanvasRenderingContext2D, scale: ChartScale, viewport: CandleViewport, legend: HTMLElement): void {
    if (!data) return;
    const range = candleViewportBounds(viewport, data.candles.length);
    const start = index.lowerBound(range.startIndex);
    const stop = index.lowerBound(range.endIndex);
    first = filters.loaded ? 0 : start;
    end = filters.loaded ? index.matches.length : stop;
    list();
    if (start < stop) {
      paintPatternMarks(ctx, scale, viewport, data.candles, index.matches, start, stop,
        panel.hidden ? undefined : selected, { width: legend.offsetLeft + legend.offsetWidth, height: legend.offsetTop + legend.offsetHeight });
    }
  }

  return {
    prepare, paint, reset, inspect,
    invalidate: (from: number) => index.invalidate(from),
    get deadline() { return deadline; },
  };
}
