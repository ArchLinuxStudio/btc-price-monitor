import type { Candle, CandleInterval } from "./candle-intervals.js";
import type { ChartSelection } from "./chart-selection.js";
import type { ChartDrawingController } from "./chart-drawing-controller.js";
import { drawingAnchorAt, type DrawingView } from "./chart-drawing-projection.js";
import { toolNames } from "./chart-drawing-tools.js";
import { candleViewportBounds } from "./chart-viewport.js";
import { projectChartCrosshair, type ChartPoint } from "./chart-crosshair.js";
import { formatAxisPrice } from "./chart-price-axis.js";
import { closedBarCount } from "./chart-replay-model.js";
import { candleTable, copyChartText } from "./chart-copy.js";
import { canAnchorVwap, type AnchorKind } from "./chart-anchors.js";

interface Context {
  view: Omit<DrawingView, "candles"> & { candles: readonly Candle[] };
  interval: CandleInterval;
  selection: ChartSelection;
  replaying: boolean;
}

export function plotShortcut(event: KeyboardEvent) {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.defaultPrevented) return null;
  switch (event.code) {
    case "KeyH": return "horizontal";
    case "KeyV": return "vertical";
    case "KeyC": return "cross-line";
    case "KeyR": return "reset";
    default: return null;
  }
}

interface MenuOptions {
  canvas: HTMLCanvasElement;
  drawingController: Pick<ChartDrawingController, "markAt" | "contextAt" | "toggleDrawingLock">;
  getContext(): Context | null;
  analysisTime(): number;
  getPointer(): Pick<MouseEvent, "clientX" | "clientY"> | null;
  formatTime(time: number): string;
  setAnchor(kind: AnchorKind, time: number): void;
  hasProfileStart(): boolean;
  setProfile(time: number, end: boolean): void;
  startReplay(time: number): void;
  startPractice(time: number): void;
  fillPractice(field: "stop" | "target", price: string): void;
  resetViewport(): void;
}

/** Capture the clicked bar and visible slice before live updates or pagination change indices. */
export function chartContextAt({ view, interval, replaying }: Context, point: ChartPoint, now: number) {
  const { viewport, candles, plot } = view;
  const hit = projectChartCrosshair(point, plot, viewport, candles.length, view);
  if (!hit) return null;
  const anchor = drawingAnchorAt(point, view);
  const bar = hit.index === null ? null : candles[hit.index];
  const { startIndex, endIndex } = candleViewportBounds(viewport, candles.length);
  const closed = replaying ? 0 : closedBarCount(candles, interval, now);
  return {
    bar, anchor, visible: candles.slice(startIndex, endIndex),
    price: hit.price >= 0 ? formatAxisPrice(hit.price, view, plot.height, view.quoteDigits) : null,
    canReplay: hit.index !== null && closed >= 2 && hit.index < closed,
  };
}

export function createChartContextMenu(options: MenuOptions) {
  const { canvas, drawingController } = options;
  const menu = document.querySelector<HTMLElement>("#chart-context-menu")!;
  const status = document.querySelector<HTMLElement>("#chart-copy-status")!;
  let timer: number | undefined;
  let copyRequest = 0;

  function close(restore = false): void {
    if (menu.hidden) return;
    menu.hidden = true;
    menu.replaceChildren();
    if (restore) canvas.focus({ preventScroll: true });
  }

  async function copy(text: string, description: string) {
    const id = ++copyRequest;
    const copied = await copyChartText(text);
    if (copyRequest !== id) return;
    status.textContent = copied ? "已复制" + description : "无法复制，请检查剪贴板权限";
    status.hidden = false;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { status.hidden = true; }, 2200);
  }

  function action(name: string, label: string, run: () => void, hint?: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.action = name;
    button.tabIndex = -1;
    button.setAttribute("role", "menuitem");
    button.textContent = label;
    if (hint) {
      const key = document.createElement("kbd");
      key.textContent = hint;
      button.append(key);
    }
    button.addEventListener("click", () => {
      close(true);
      run();
    });
    menu.append(button);
    return button;
  }

  function separator() {
    const line = document.createElement("div");
    line.setAttribute("role", "separator");
    menu.append(line);
  }

  function open(pointer: Pick<MouseEvent, "clientX" | "clientY"> | null) {
    close();
    copyRequest++;
    status.hidden = true;
    const context = options.getContext();
    if (!context) return;
    const { view, selection, interval } = context;
    const bounds = canvas.getBoundingClientRect();
    const point = pointer ? { x: pointer.clientX - bounds.left, y: pointer.clientY - bounds.top }
      : { x: view.plot.left + view.plot.width / 2, y: view.plot.top + view.plot.height / 2 };
    const snapshot = chartContextAt(context, point, options.analysisTime());
    if (!snapshot) return;
    const target = drawingController.contextAt(point);
    if (!target) return;
    const { drawing } = target;
    const { anchor, price, bar, visible, canReplay } = snapshot;
    const header = document.createElement("div");
    header.className = "context-heading";
    header.textContent = anchor ? (bar ? "" : "推算 · ") + options.formatTime(anchor.time) : "绘图区";
    menu.append(header);

    if (context.replaying && price && !bar?.reference && Number(price.replace(/,/g, "")) > 0) {
      const value = price.replace(/,/g, "");
      action("practice-stop", "填入模拟止损价", () => options.fillPractice("stop", value), price);
      action("practice-target", "填入模拟止盈价", () => options.fillPractice("target", value), price);
      separator();
    }
    if (drawing) {
      const name = toolNames[drawing.tool];
      action("lock", target.allLocked ? "全部图形已锁定" : (drawing.locked ? "解锁" : "锁定") + name,
        () => drawingController.toggleDrawingLock(drawing)).disabled = target.allLocked;
      action("remove", "删除" + name, target.remove, "Delete");
      separator();
    }
    if (price) action("copy-price", "复制价格", () => void copy(price.replace(/,/g, ""), "价格"), price);
    if (bar) action("copy-bar", bar.reference ? "复制此根参考 K 线" : "复制此根 K 线",
      () => void copy(candleTable(selection, interval, [bar]), " 1 根 K 线"));
    action("copy-visible", "复制可视区 K 线",
      () => void copy(candleTable(selection, interval, visible), " " + visible.length + " 根 K 线"), visible.length + " 根");

    if (bar) {
      separator();
      action("compare", "以此收盘价比较涨跌", () => options.setAnchor("compare", bar.openTime));
      if (selection.marketSource !== "bitget" && selection.product.marketType !== "index" && canAnchorVwap(bar)) {
        action("vwap", "从此处锚定 VWAP", () => options.setAnchor("vwap", bar.openTime));
      }
      if (!bar.reference) {
        action("profile-start", "从此处统计价格分布", () => options.setProfile(bar.openTime, false));
        if (options.hasProfileStart()) {
          action("profile-end", "设为价格分布终点", () => options.setProfile(bar.openTime, true));
        }
      }
    }
    if (anchor && !drawing) {
      separator();
      const mark = (tool: Parameters<typeof drawingController.markAt>[1], shortcut?: string) => {
        action(tool, "添加" + toolNames[tool], () => drawingController.markAt(anchor, tool), shortcut);
      };
      mark("horizontal", "Alt+H");
      mark("horizontal-ray");
      mark("vertical", "Alt+V");
      mark("cross-line", "Alt+C");
      mark("text");
    }
    separator();
    if (bar && canReplay) {
      action("replay", "从此处开始回放", () => options.startReplay(bar.openTime));
      if (!bar.reference) action("practice", "从此处开始模拟练习", () => options.startPractice(bar.openTime));
    }
    action("reset", "重置图表视图", options.resetViewport, "Alt+R");

    menu.hidden = false;
    menu.scrollTop = 0;
    const limit = (value: number, available: number) => Math.max(6, Math.min(value, available - 6)) + "px";
    menu.style.left = limit(bounds.left + point.x, window.innerWidth - menu.offsetWidth);
    menu.style.top = limit(bounds.top + point.y, window.innerHeight - menu.offsetHeight);
    menu.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true });
  }

  canvas.addEventListener("contextmenu", event => {
    event.preventDefault();
    open(event);
  });
  canvas.addEventListener("keydown", event => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    open(options.getPointer());
  });
  menu.addEventListener("contextmenu", event => event.preventDefault());
  window.addEventListener("keydown", event => {
    if (menu.hidden || event.key === "F11") return;
    event.stopPropagation();
    if (event.key === "Tab" || event.key === "Escape") {
      if (event.key === "Escape") event.preventDefault();
      close(true);
      return;
    }
    if (event.key === "Delete" && !event.repeat) {
      event.preventDefault();
      menu.querySelector<HTMLButtonElement>('[data-action="remove"]')?.click();
      return;
    }
    const name = plotShortcut(event);
    if (name) {
      event.preventDefault();
      if (!event.repeat) menu.querySelector<HTMLButtonElement>('[data-action="' + name + '"]')?.click();
      return;
    }
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:enabled"));
    const current = items.findIndex(item => item === event.target);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowUp" ? (current + items.length - 1) % items.length
      : event.key === "ArrowDown" ? (current + 1) % items.length : null;
    if (next === null) return;
    event.preventDefault();
    items[next].focus();
  }, true);
  const dismiss = (event: Event) => {
    if (!menu.hidden && event.target instanceof Node && !menu.contains(event.target)) close();
  };
  document.addEventListener("pointerdown", dismiss, true);
  document.addEventListener("focusin", dismiss);
  canvas.addEventListener("wheel", () => close(true), { passive: true });
  window.addEventListener("blur", () => close());
  window.addEventListener("resize", () => close(true));
  return { close };
}
