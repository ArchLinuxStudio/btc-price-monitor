import type { Candle, CandleInterval } from "./candle-intervals.js";
import { chartColors, type ChartScale } from "./chart-canvas.js";
import { button, element } from "./chart-dialog-elements.js";
import {
  levelLabels, levelPeriod, levelPeriodData, levelPrices, parseLevelOptions,
  type LevelName, type LevelOptions, type LevelPeriod, type LevelPeriodData, type LevelPrices,
} from "./chart-level-model.js";
import { paintLevels } from "./chart-level-painter.js";
import { setText } from "./chart-sidebar-range.js";
import type { CandleViewport } from "./chart-viewport.js";
import { chartPercentMagnitude, formatQuotePrice } from "./price-format.js";

const KEY = "crypto-top.chart-levels.v1";
const units = { day: "日", week: "周", month: "月" };
const issues = {
  incomplete: "本期起点缺失。向左拖动加载更早的 K 线，或切换周期。",
  missing: "缺少前期交易数据。可向左加载历史，或切换周期。",
  partial: "前期数据从中途开始。请向左加载历史，或切换周期。",
};

function preferences(): LevelOptions {
  try { return parseLevelOptions(JSON.parse(localStorage.getItem(KEY) ?? "null")); }
  catch { return parseLevelOptions(null); }
}

function periodLabel(time: number, unit: LevelPeriod) {
  return new Date(time).toISOString().slice(0, unit === "month" ? 7 : 10);
}

export function createChartLevels(root: HTMLElement, redraw: () => void) {
  const options = preferences();
  const toggle = document.getElementById("sidebar-levels-toggle");
  const settings = element("div", "levels-settings");
  const groups = element("div", "levels-groups");
  const dates = element("div", "levels-dates");
  const current = element("span"), previous = element("span");
  const reference = element("div", "levels-comparison");
  const source = element("span"), close = element("strong");
  const note = element("p", "levels-note");
  const table = element("div", "levels-table");
  const head = element("div", "levels-head");
  const hint = element("p", "levels-hint",
    "按可见区最右一根 K 线确定周期，已加载的 K 线按 UTC 开盘时间分组。点选价位突出显示，再点取消。");
  const weekly = element("p", "levels-note", "周线仅按周计算。");
  weekly.hidden = true;
  dates.append(current, previous);
  reference.append(source, close);
  head.append(element("span", "", "价位"), element("span", "", "价格"), element("span", "", "相对收盘"));
  table.append(head);
  const rows = new Map<LevelName, { item: HTMLButtonElement; price: HTMLElement; delta: HTMLElement; notice: HTMLElement }>();
  let open = false;
  let selected: LevelName | undefined;
  let candles: readonly Candle[] = [];
  let data: LevelPeriodData | null = null;
  let values: LevelPrices = {};
  let inspected: number | null | undefined;
  let digits: number | undefined;

  function pinState() {
    toggle?.classList.toggle("is-pinned", options.pin && (options.ohlc || options.pivots));
  }

  function change() {
    selected = undefined;
    pinState();
    try { localStorage.setItem(KEY, JSON.stringify(options)); }
    catch { /* Keep the chart usable without storage. */ }
    redraw();
  }

  function select(key: "period" | "method", text: string, choices: Record<string, string>) {
    const label = element("label", "", text);
    const input = element("select");
    input.id = "levels-" + key;
    input.setAttribute("aria-label", text);
    for (const [value, name] of Object.entries(choices)) {
      const choice = element("option", "", name);
      choice.value = value;
      input.append(choice);
    }
    input.value = options[key];
    input.addEventListener("change", () => {
      Object.assign(options, parseLevelOptions({ ...options, [key]: input.value }));
      change();
    });
    label.append(input);
    settings.append(label);
    return input;
  }

  function checkbox(key: "pin" | "ohlc" | "pivots", text: string) {
    const item = element("label");
    const input = element("input");
    input.type = "checkbox";
    input.id = "levels-" + key;
    input.checked = options[key];
    input.addEventListener("change", () => {
      options[key] = input.checked;
      change();
    });
    item.append(input, text);
    return item;
  }

  const period = select("period", "统计周期", { auto: "自动", ...units });
  const method = select("method", "枢轴算法", { traditional: "传统", fibonacci: "斐波那契" });
  groups.append(checkbox("ohlc", "开盘与前高低收"), checkbox("pivots", "枢轴点"));
  const pin = checkbox("pin", "关闭面板后保留价位线");
  pin.className = "levels-pin";
  for (const key of Object.keys(levelLabels) as LevelName[]) {
    const item = button("", () => {
      selected = selected === key ? undefined : key;
      redraw();
    });
    item.dataset.level = key;
    const label = element("span", "", key === "P" ? "枢轴 P" : levelLabels[key]);
    const price = element("span"), delta = element("span"), notice = element("small");
    notice.hidden = true;
    item.append(label, price, delta, notice);
    item.setAttribute("aria-pressed", "false");
    rows.set(key, { item, price, delta, notice });
    table.append(item);
  }
  root.append(settings, groups, pin, weekly, dates, note, reference, table,
    element("p", "levels-hint", "R1–R3 为阻力位，S1–S3 为支撑位。"), hint);
  pinState();

  /** Moving the crosshair only changes the comparison column. */
  function compare() {
    if (!open || !data || table.hidden) return;
    const anchor = inspected === undefined ? data.last : inspected;
    const bar = anchor === null ? undefined : candles[anchor];
    const base = !bar?.reference ? bar?.close : undefined;
    setText(source, inspected === undefined ? "右端收盘" : bar?.reference ? "参考价不参与比较" : "光标收盘");
    setText(close, formatQuotePrice(base, digits));
    for (const [key, { delta }] of rows) {
      const value = values[key];
      if (value === undefined) continue;
      const diff = base && base > 0 ? value - base : NaN;
      const sign = diff > 0 ? "+" : diff < 0 ? "−" : "";
      setText(delta, base && Number.isFinite(diff) ? sign + chartPercentMagnitude(diff, base) : "—");
    }
  }

  function show(unit: LevelPeriod, interval?: CandleInterval, scale?: ChartScale) {
    const weekOnly = interval === "1w";
    weekly.hidden = !weekOnly;
    period.disabled = weekOnly;
    period.value = weekOnly ? "week" : options.period;
    setText(period.options[0], interval ? "自动 · " + units[levelPeriod(interval, "auto")] : "自动");
    method.disabled = !options.pivots;
    dates.hidden = !data;
    if (data) {
      setText(current, "本" + units[unit] + " " + periodLabel(data.time, unit));
      setText(previous, data.previous ? "前" + units[unit] + " " + periodLabel(data.previous.time, unit) : "");
    }
    const message = !options.ohlc && !options.pivots ? "选择至少一组价位以显示。"
      : !data ? "可见区内暂无交易 K 线。" : data.issue ? issues[data.issue] : "";
    note.hidden = !message;
    setText(note, message);
    reference.hidden = table.hidden = !Object.keys(values).length;
    for (const [key, { item, price, notice }] of rows) {
      const value = values[key];
      item.hidden = value === undefined;
      setText(price, formatQuotePrice(value, digits));
      const outside = key === selected && scale && value !== undefined && (value > scale.high || value < scale.low);
      if (outside) setText(notice, value > scale.high ? "在主图上方" : "在主图下方");
      notice.hidden = !outside;
      const pressed = String(key === selected);
      if (item.getAttribute("aria-pressed") !== pressed) item.setAttribute("aria-pressed", pressed);
    }
    compare();
  }

  function clear() {
    data = null;
    candles = [];
    values = {};
    selected = undefined;
    inspected = undefined;
    if (open) show("day");
  }

  function paint(ctx: CanvasRenderingContext2D, scale: ChartScale, viewport: CandleViewport,
    bars: readonly Candle[], interval: CandleInterval, precision: number | undefined, rightInset = 0) {
    if (!open && (!options.pin || (!options.pivots && !options.ohlc))) return;
    const unit = levelPeriod(interval, options.period);
    data = levelPeriodData(bars, viewport, unit);
    values = levelPrices(data, options);
    if (selected && values[selected] === undefined) selected = undefined;
    if (open) {
      candles = bars;
      digits = precision;
      show(unit, interval, scale);
    }
    paintLevels(ctx, scale, values, selected, rightInset, chartColors());
  }

  return {
    paint, clear,
    setOpen(value: boolean) {
      if (open === value) return;
      open = value;
      clear();
      redraw();
    },
    inspect(index?: number | null) {
      if (!open || inspected === index) return;
      inspected = index;
      compare();
    },
  };
}
