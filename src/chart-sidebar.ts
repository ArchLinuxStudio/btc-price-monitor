import type { Candle } from "./candle-history.js";
import { toolNames, type ChartDrawingController } from "./chart-drawing-controller.js";
import type { ChartDrawing } from "./chart-drawings.js";
import { formatAxisPrice } from "./chart-price-axis.js";
import type { ChartSelection } from "./chart-selection.js";
import type { ChartTimeFormatter } from "./chart-timezone.js";
import { formatPriceDifference, formatQuotePrice, productPriceDigits } from "./price-format.js";
import { createProductIcon } from "./product-icons.js";
import { marketSourceNames, productDisplaySymbol } from "./product-labels.js";

type Panel = "data" | "objects";

export function createChartSidebar(controller: ChartDrawingController, clock: { readonly formatter: ChartTimeFormatter }) {
  const side = document.querySelector<HTMLElement>(".chart-sidebar")!;
  const field = (name: string) => side.querySelector<HTMLElement>("#sidebar-" + name)!;
  const panel = side.querySelector<HTMLElement>("#chart-sidebar-panel")!;
  const heading = side.querySelector<HTMLElement>("#chart-sidebar-title")!;
  const close = side.querySelector<HTMLButtonElement>("#chart-sidebar-close")!;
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

  let active: Panel | null = null;
  let opener: HTMLElement = dataButton;
  let selection: ChartSelection | null = null;
  let currentInterval = "";
  let currentCandle: Candle | undefined;
  let currentTime = "—";
  let inspecting = false;
  let previousClose: number | undefined;
  let shownSelection: ChartSelection | null | undefined;
  let drawings: readonly ChartDrawing[] = [];
  let shownDrawings: readonly ChartDrawing[] | undefined;
  let shownFormatter: ChartTimeFormatter | undefined;
  let selected = -1;
  let editable = false;

  function setText(element: HTMLElement, value: string): void {
    if (element.textContent !== value) element.textContent = value;
  }

  function showValues(): void {
    if (!active) return;
    if (shownSelection !== selection) {
      shownSelection = selection;
      const market = selection?.marketSource;
      symbol.textContent = selection ? productDisplaySymbol(selection.product, market ?? selection.product.venue) : "—";
      source.textContent = market === "bitget" ? "Bitget · 外汇 CFD" : market ? marketSourceNames[market] : "—";
      icon.replaceChildren(...(selection ? [createProductIcon(selection.product)] : []));
    }
    if (active !== "data") return;
    setText(interval, selection ? currentInterval : "—");
    setText(timeLabel, inspecting ? "光标 K 线" : "最新 K 线");
    setText(time, currentCandle ? currentTime : "—");
    const digits = productPriceDigits(selection?.product);
    for (const key of ["open", "high", "low", "close"] as const) {
      setText(prices[key], currentCandle ? formatQuotePrice(currentCandle[key], digits) : "—");
    }
    let value = "—";
    let direction = "flat";
    if (currentCandle && previousClose !== undefined && previousClose > 0) {
      const delta = currentCandle.close - previousClose;
      const sign = delta < 0 ? "−" : delta > 0 ? "+" : "";
      const amount = formatPriceDifference(delta, digits);
      value = sign + amount + " (" + sign + Math.abs(delta / previousClose * 100).toFixed(2) + "%)";
      direction = delta < 0 ? "down" : delta > 0 ? "up" : "flat";
    }
    setText(change, value);
    if (change.dataset.direction !== direction) change.dataset.direction = direction;
  }

  function showObjects(): void {
    if (active !== "objects") return;
    const focused = document.activeElement;
    const focusIndex = focused instanceof HTMLButtonElement && list.contains(focused) ? focused.dataset.objectIndex : undefined;
    if (shownDrawings !== drawings || shownFormatter !== clock.formatter) {
      shownDrawings = drawings;
      shownFormatter = clock.formatter;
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
        value.textContent = drawing.tool === "vertical"
          ? clock.formatter.detail(drawing.start.time)
          : formatAxisPrice(drawing.start.price, undefined, undefined, productPriceDigits(selection?.product));
        button.append(value);
        const item = document.createElement("li");
        item.append(button);
        fragment.append(item);
      }
      list.replaceChildren(fragment);
      count.textContent = "绘图 (" + drawings.length + ")";
      empty.hidden = drawings.length > 0;
    }
    for (const button of list.querySelectorAll<HTMLButtonElement>("button")) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.objectIndex) === selected));
      button.disabled = !editable;
    }
    remove.disabled = selected < 0 || !editable;
    if (focusIndex !== undefined && focused && !focused.isConnected) {
      const next = list.querySelector<HTMLButtonElement>('[data-object-index="' + Math.min(Number(focusIndex), drawings.length - 1) + '"]');
      (next && !next.disabled ? next : objectButton).focus({ preventScroll: true });
    }
  }

  function open(next: Panel | null, trigger: HTMLElement, focusPanel = false): void {
    active = next;
    opener = trigger;
    panel.hidden = !next;
    data.hidden = next !== "data";
    objects.hidden = next !== "objects";
    heading.textContent = next === "objects" ? "对象树" : "数据窗口";
    dataButton.setAttribute("aria-expanded", String(next === "data"));
    details?.setAttribute("aria-expanded", String(next === "data"));
    objectButton.setAttribute("aria-expanded", String(next === "objects"));
    showValues();
    showObjects();
    if (next && focusPanel) close.focus({ preventScroll: true });
  }

  function dismiss(): void {
    open(null, opener);
    opener.focus({ preventScroll: true });
  }

  dataButton.addEventListener("click", event => open(active === "data" ? null : "data", dataButton, event.detail === 0));
  objectButton.addEventListener("click", event => open(active === "objects" ? null : "objects", objectButton, event.detail === 0));
  details?.addEventListener("click", event => open("data", details, event.detail === 0));
  close.addEventListener("click", dismiss);
  function handleEscape(event: KeyboardEvent): void {
    if (active && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
  }
  side.addEventListener("keydown", handleEscape);
  details?.addEventListener("keydown", handleEscape);
  list.addEventListener("click", event => {
    const button = event.target instanceof Element && event.target.closest<HTMLButtonElement>("button[data-object-index]");
    if (button && !button.disabled) {
      const drawing = drawings[Number(button.dataset.objectIndex)];
      if (drawing) controller.selectObject(drawing);
    }
  });
  remove.addEventListener("click", () => {
    controller.removeSelected(false);
    (list.querySelector<HTMLButtonElement>("button:enabled") ?? objectButton).focus({ preventScroll: true });
  });
  list.addEventListener("keydown", event => {
    const target = event.target;
    if (event.key === "Delete" && target instanceof HTMLButtonElement && Number(target.dataset.objectIndex) === selected && !remove.disabled) {
      event.preventDefault();
      controller.removeSelected(false);
    }
  });
  controller.observeObjects((next, index, enabled) => {
    if (next === drawings && index === selected && editable === enabled) return;
    drawings = next;
    selected = index;
    editable = enabled;
    showObjects();
  });

  return {
    update(next: ChartSelection | null, duration: string, candle: Candle | undefined, timestamp: string, inspection: boolean, priorClose?: number): void {
      selection = next;
      currentInterval = duration;
      currentCandle = candle;
      currentTime = timestamp;
      inspecting = inspection;
      previousClose = priorClose;
      showValues();
      if (active === "objects" && shownFormatter !== clock.formatter) showObjects();
    },
  };
}
