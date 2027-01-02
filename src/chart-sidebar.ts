import type { Candle } from "./candle-intervals.js";
import { toolNames } from "./chart-drawing-tools.js";
import type { ChartDrawingController } from "./chart-drawing-controller.js";
import { isFibTimeTool, type ChartDrawing } from "./chart-drawing-model.js";
import { formatAxisPrice } from "./chart-price-axis.js";
import type { ChartSelection } from "./chart-selection.js";
import type { ChartTimeFormatter } from "./chart-timezone.js";
import type { IndicatorSeries } from "./chart-indicator-model.js";
import { createStudyData, createStudyObjects, type SidebarIndicators } from "./chart-sidebar-studies.js";
import { createSidebarCandle } from "./chart-sidebar-candle.js";
import { appendField, createSidebarRange, setChange, setText, sidebarRange, sidebarVolume } from "./chart-sidebar-range.js";
import { formatQuotePrice, productPriceDigits } from "./price-format.js";
import { createProductIcon } from "./product-icons.js";
import { marketSourceNames, productDisplaySymbol } from "./product-labels.js";

export { sidebarRange, sidebarVolume };

const titles = {
  info: "品种详情", data: "数据窗口", objects: "对象树", patterns: "K 线形态筛选", profile: "价格分布", levels: "关键价位", practice: "回放模拟",
};
type Panel = keyof typeof titles;

function drawingLockButton(index: number, name: string, locked: boolean, allLocked: boolean): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "drawing-padlock";
  button.dataset.lockIndex = String(index);
  button.setAttribute("aria-pressed", String(locked));
  button.setAttribute("aria-label", allLocked ? `已锁定所有图形，${name}` : `${locked ? "解锁" : "锁定"}${name}`);
  button.append(document.querySelector("#lock-all-drawings svg")!.cloneNode(true));
  return button;
}

export function createChartSidebar(controller: ChartDrawingController, clock: { readonly formatter: ChartTimeFormatter },
  indicators: SidebarIndicators, onPanelChange: (panel: Panel | null) => void) {
  const side = document.querySelector<HTMLElement>(".chart-sidebar")!;
  // The practice toggle lives in the replay transport, outside the side rail.
  const field = (name: string) => document.getElementById("sidebar-" + name)!;
  const panel = side.querySelector<HTMLElement>("#chart-sidebar-panel")!;
  const heading = side.querySelector<HTMLElement>("#chart-sidebar-title")!;
  const close = side.querySelector<HTMLButtonElement>("#chart-sidebar-close")!;
  const sections = (Object.keys(titles) as Panel[]).map(name => ({
    name, body: field(name), button: field(name + "-toggle"),
  }));
  const dataButton = field("data-toggle");
  const objectButton = field("objects-toggle");
  const details = document.querySelector<HTMLButtonElement>("#show-symbol-details");
  const remove = side.querySelector<HTMLButtonElement>("#sidebar-delete-selected")!;
  const list = field("object-list");
  const count = field("object-count");
  const empty = field("empty");
  const icon = field("product-icon");
  const symbol = field("symbol");
  const source = field("source");
  const data = field("data");
  const objects = field("objects");
  const interval = field("interval");
  const time = field("time");
  const timeLabel = field("time-label");
  const prices = { open: field("open"), high: field("high"), low: field("low"), close: field("close") };
  const change = field("change");
  const ohlc = data.querySelector<HTMLElement>(".sidebar-ohlc")!;
  const range = appendField(ohlc, "sidebar-range", "高低差");
  const volume = appendField(ohlc, "sidebar-volume", "成交量");
  const showCandle = createSidebarCandle(data);
  const visible = createSidebarRange(data, clock, () => selection);
  const showStudyData = createStudyData(data);
  const showStudyObjects = createStudyObjects(objects, indicators, objectButton);

  let active: Panel | null = null;
  let opener: HTMLElement = dataButton;
  let selection: ChartSelection | null = null;
  let currentInterval = "";
  let currentCandle: Candle | undefined;
  let currentTime = "—";
  let candleLabel = "最新 K 线";
  let previousClose: number | undefined;
  let currentSeries: readonly IndicatorSeries[] = [];
  let currentIndex: number | null = null;
  let shownSelection: ChartSelection | null | undefined;
  let drawings: readonly ChartDrawing[] = [];
  let shownDrawings: readonly ChartDrawing[] | undefined;
  let shownFormatter: ChartTimeFormatter | undefined;
  let selected = -1;
  let editable = false;
  let allLocked = false;
  let shownAllLocked = false;

  function showValues(): void {
    if (!active) return;
    if (shownSelection !== selection) {
      shownSelection = selection;
      const market = selection?.marketSource;
      symbol.textContent = selection ? productDisplaySymbol(selection.product, market ?? selection.product.venue) : "—";
      source.textContent = market === "bitget" ? "Bitget · 外汇 CFD" : market ? marketSourceNames[market] : "—";
      icon.replaceChildren(...(selection ? [createProductIcon(selection.product)] : []));
    }
    if (active === "objects") {
      showStudyObjects();
      return;
    }
    if (active !== "data") return;
    setText(interval, selection ? currentInterval : "—");
    setText(timeLabel, candleLabel);
    setText(time, currentCandle ? currentTime : "—");
    const digits = productPriceDigits(selection?.product);
    for (const key of ["open", "high", "low", "close"] as const) {
      setText(prices[key], currentCandle ? formatQuotePrice(currentCandle[key], digits) : "—");
    }
    setChange(change, currentCandle?.close, previousClose, digits);
    setText(range, sidebarRange(currentCandle, digits));
    setText(volume, sidebarVolume(currentCandle?.volume, selection));
    showCandle(currentCandle, previousClose, digits);
    showStudyData(currentSeries, currentIndex, digits);
  }

  function showObjects(): void {
    if (active !== "objects") return;
    const focused = document.activeElement;
    const focusData = focused instanceof HTMLButtonElement && list.contains(focused) ? focused.dataset : undefined;
    const focusIndex = focusData?.objectIndex ?? focusData?.lockIndex;
    if (shownDrawings !== drawings || shownFormatter !== clock.formatter || shownAllLocked !== allLocked) {
      shownDrawings = drawings;
      shownFormatter = clock.formatter;
      shownAllLocked = allLocked;
      const fragment = document.createDocumentFragment();
      for (let index = drawings.length - 1; index >= 0; index--) {
        const drawing = drawings[index];
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.objectIndex = String(index);
        const toolIcon = document.querySelector('[data-drawing-tool="' + drawing.tool + '"] svg');
        if (toolIcon) button.append(toolIcon.cloneNode(true));
        const label = document.createElement("span");
        label.textContent = drawing.text ?? toolNames[drawing.tool];
        button.append(label);
        const value = document.createElement("small");
        value.textContent = drawing.tool === "vertical" || drawing.tool === "date-range" || isFibTimeTool(drawing.tool)
          ? clock.formatter.detail(drawing.tool === "trend-fib-time" && drawing.third ? drawing.third.time : drawing.start.time)
          : formatAxisPrice(drawing.start.price, undefined, undefined, productPriceDigits(selection?.product));
        button.append(value);
        const name = `${label.textContent}，${value.textContent}`;
        const lock = drawingLockButton(index, name, allLocked || !!drawing.locked, allLocked);
        const item = document.createElement("li");
        item.append(button, lock);
        fragment.append(item);
      }
      list.replaceChildren(fragment);
      count.textContent = "绘图 (" + drawings.length + ")";
      empty.hidden = drawings.length > 0;
    }
    for (const button of list.querySelectorAll<HTMLButtonElement>("[data-object-index]")) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.objectIndex) === selected));
      button.disabled = !editable;
    }
    for (const lock of list.querySelectorAll<HTMLButtonElement>("[data-lock-index]")) {
      lock.disabled = !editable || allLocked;
    }
    remove.disabled = selected < 0 || !editable;
    if (focusIndex !== undefined && focused && !focused.isConnected) {
      const attribute = focusData?.lockIndex !== undefined && !allLocked ? "data-lock-index" : "data-object-index";
      const next = list.querySelector<HTMLButtonElement>(`[${attribute}="${Math.min(Number(focusIndex), drawings.length - 1)}"]`);
      (next && !next.disabled ? next : objectButton).focus({ preventScroll: true });
    }
  }

  function open(next: Panel | null, trigger: HTMLElement, focusPanel = false): void {
    active = next;
    opener = trigger;
    panel.hidden = !next;
    for (const { name, body, button } of sections) {
      body.hidden = next !== name;
      button.setAttribute("aria-expanded", String(next === name));
    }
    if (next) heading.textContent = titles[next];
    side.querySelector<HTMLElement>(".sidebar-content")!.scrollTop = 0;
    onPanelChange(next);
    details?.setAttribute("aria-expanded", String(next === "info"));
    showValues();
    visible.show();
    showObjects();
    if (next && focusPanel) close.focus({ preventScroll: true });
  }

  function dismiss(): void {
    open(null, opener);
    opener.focus({ preventScroll: true });
  }

  for (const { name, button } of sections) {
    button.addEventListener("click", event => open(active === name ? null : name, button, event.detail === 0));
  }
  details?.addEventListener("click", event => open(active === "info" ? null : "info", details, event.detail === 0));
  close.addEventListener("click", dismiss);
  function handleEscape(event: KeyboardEvent): void {
    if (active && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
  }
  side.addEventListener("keydown", handleEscape);
  field("practice-toggle").addEventListener("keydown", handleEscape);
  details?.addEventListener("keydown", handleEscape);
  list.addEventListener("click", event => {
    const button = event.target instanceof Element && event.target.closest<HTMLButtonElement>("button");
    if (!button || button.disabled) return;
    const { objectIndex, lockIndex } = button.dataset;
    const drawing = drawings[Number(objectIndex ?? lockIndex)];
    if (!drawing) return;
    if (lockIndex !== undefined) controller.toggleDrawingLock(drawing);
    else controller.selectObject(drawing);
  });
  remove.addEventListener("click", () => {
    if (controller.removeSelected(false)) {
      (list.querySelector<HTMLButtonElement>("[data-object-index]:enabled") ?? objectButton).focus({ preventScroll: true });
    }
  });
  list.addEventListener("keydown", event => {
    const target = event.target;
    if (event.key === "Delete" && target instanceof HTMLButtonElement && Number(target.dataset.objectIndex) === selected && !remove.disabled) {
      event.preventDefault();
      controller.removeSelected(false);
    }
  });
  controller.observeObjects((next, index, enabled, locked) => {
    if (next === drawings && index === selected && editable === enabled && allLocked === locked) return;
    drawings = next;
    selected = index;
    editable = enabled;
    allLocked = locked;
    showObjects();
  });

  return {
    toggle(next: Panel) {
      if (active === next) dismiss();
      else open(next, field(next + "-toggle"), true);
    },
    showProfile() { open("profile", field("profile-toggle")); },
    showPractice() { open("practice", field("practice-toggle")); },
    closePractice() { if (active === "practice") open(null, opener); },
    setRange: visible.setRange,
    update(next: ChartSelection | null, duration: string, candle: Candle | undefined, timestamp: string,
      label: string, priorClose: number | undefined, series: readonly IndicatorSeries[], index: number | null): void {
      selection = next;
      currentInterval = duration;
      currentCandle = candle;
      currentTime = timestamp;
      candleLabel = label;
      previousClose = priorClose;
      currentSeries = series;
      currentIndex = candle ? index : null;
      showValues();
      if (active === "objects" && shownFormatter !== clock.formatter) showObjects();
    },
  };
}
