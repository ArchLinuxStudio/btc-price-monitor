import {
  CandleHistoryError, chartIntervalLabel, candleIntervalDurationMs, supportedCandleIntervals, candleSourceLabel,
  type Candle, type CandleInterval,
} from "./candle-intervals.js";
import { createCandleHistoryLoader, fetchRecentCandleHistory, supportsOkxReference } from "./candle-history.js";
import { getChartElements } from "./chart-elements.js";
import { chartWindowTitle, createChartTitleUpdater, createWindowShortcut, invokeTauri, tauriApi } from "./chart-window.js";
import { bindIntervalToolbar, createInstrumentHeader } from "./chart-instrument.js";
import { createChartRenderer } from "./chart-renderer.js";
import { createChartIndicators } from "./chart-indicators.js";
import { createHistoryStore } from "./candle-history-store.js";
import { parseChartSelection, serializeChartSelection } from "./chart-selection.js";
import { marketSourceNames, productDisplaySymbol } from "./product-labels.js";
import type { ChartSelection } from "./chart-selection.js";
import { ChartNavigation } from "./chart-navigation.js";
import { createChartJump } from "./chart-jump.js";
import { createQuickInterval } from "./chart-quick-interval.js";
import { createChartReplay } from "./chart-replay.js";
import { dateRangeViewport, isChartDateRange, rangeInterval, type ChartDateRange } from "./chart-date-range.js";
import { createChartSidebar } from "./chart-sidebar.js";
import type { ChartStyle } from "./chart-canvas.js";
import { createChartClock } from "./chart-clock.js";
import { ChartDrawingController } from "./chart-drawing-controller.js";
import { createDrawingPicker } from "./chart-drawing-picker.js";
import { bindChartToolHints } from "./chart-tool-hints.js";
import { createChartToolbar } from "./chart-toolbar.js";
import { ChartCurrentPrice } from "./chart-current-price.js";
import type { ChartCurrentPriceState } from "./chart-current-price.js";
import { ChartLiveCandles } from "./chart-live-candles.js";
import { ChartPriceControls } from "./chart-price-controls.js";
import { bindChartInput, type ChartInput } from "./chart-input.js";
import {
  candleViewportBounds,
  createCandleViewport,
  normalizeCandleViewport,
} from "./chart-viewport.js";
import { formatQuotePrice, productPriceDigits } from "./price-format.js";

type ChartStateKind = "loading" | "empty" | "error" | "ready";

const elements = getChartElements();
const historyStore = createHistoryStore(tauriApi()?.core?.invoke);
const DEFAULT_CHART_INTERVAL: CandleInterval = "1d";
let selection: ChartSelection | null = null;
let selectionKey: string | null = null;
let selectedInterval: CandleInterval = DEFAULT_CHART_INTERVAL;
let dateRange: ChartDateRange | null = null;
let candles: Candle[] = [];
let viewport = createCandleViewport(0);
let navigation: ChartNavigation | null = null;
let requestController: AbortController | null = null;
let requestRevision = 0;
let currentPriceFeed: ChartCurrentPrice | null = null;
let currentPriceKey: string | null = null;
let currentPriceState: ChartCurrentPriceState = { quote: null, stale: true };
let liveCandles: ChartLiveCandles | null = null;
let removeSelectionListener: (() => void) | null = null;
let resizeObserver: ResizeObserver | null = null;
let displayDensity: MediaQueryList | null = null;
let chartStyle: ChartStyle = "candles";

const goToDate = document.querySelector<HTMLButtonElement>("#go-to-date")!;
const cancelJump = document.querySelector<HTMLButtonElement>("#cancel-jump")!;
const timezone = document.querySelector<HTMLSelectElement>("#chart-timezone")!;

function replayPrice() {
  return { price: candles.at(-1)?.close ?? null, stale: false, syncing: false };
}

const renderer: ReturnType<typeof createChartRenderer> = createChartRenderer(elements, () => ({
  selection, selectedInterval, candles, viewport, chartStyle,
  liveCandles: replay.navigation ? { state: replayPrice() } : liveCandles,
  replaying: !!replay.navigation,
  locatedIndex: replay.navigation ? -1 : navigation?.locatedIndex ?? -1,
  historyStartReached: !replay.navigation && !!navigation?.historyStartReached,
  chartClock, sidebar, chartToolbar, priceControls, drawingController, indicators,
}), () => updateViewportPresentation(!input.panning), currentSourceLabel);
const { scheduleDraw, schedulePriceLine, drawCurrentPrice, clearCrosshair } = renderer;
const indicators = createChartIndicators(elements.stage, scheduleDraw, clearCrosshair);
const chartClock = createChartClock(scheduleDraw, renderer.tickCountdown);
const drawingPicker = createDrawingPicker();
bindChartToolHints();
const chartToolbar = createChartToolbar(selectInterval, style => {
  chartStyle = style;
  scheduleDraw();
}, scheduleDraw);
const priceControls = new ChartPriceControls(() => renderer.scale, scheduleDraw);
const drawingController = new ChartDrawingController(elements.canvas, () => {
  const crosshairScale = renderer.scale;
  if (!crosshairScale || !candles.length || !elements.state.hidden) return null;
  const { plot, low, high, mode } = crosshairScale;
  return { plot, low, high, mode, candles, viewport, timeAxisTop: crosshairScale.timeAxisTop,
    intervalMs: candleIntervalDurationMs(selectedInterval),
    quoteDigits: productPriceDigits(selection?.product) };
}, time => chartClock.formatter.detail(time), schedulePriceLine);
const sidebar = createChartSidebar(drawingController, chartClock, indicators);
const header = createInstrumentHeader(elements, chartToolbar, drawingController);
const handleWindowShortcut = createWindowShortcut(elements.windowMessage, closeChart);
const setWindowTitle = createChartTitleUpdater();

function updateWindowTitle(): void {
  if (replay.navigation) {
    const mode = candles.at(-1)?.reference ? "回放 · 上线前参考价 · " : "回放 · ";
    void setWindowTitle(mode + chartWindowTitle(selection, replayPrice()));
    return;
  }
  // The title follows the live guide even while inspecting a different candle.
  const current = liveCandles?.state ?? {
    price: currentPriceState.quote?.price ?? null, stale: currentPriceState.stale, syncing: false,
  };
  void setWindowTitle(chartWindowTitle(selection, current, liveCandles ? candles.at(-1)?.close : undefined));
}

function updateIntervalUi(): void {
  const supported = supportedCandleIntervals(selection?.marketSource);
  if (!supported.some(({ value }) => value === selectedInterval)) selectedInterval = DEFAULT_CHART_INTERVAL;
  header.setIntervals(supported, selectedInterval);
}

function updateInstrumentUi(nextSelection: ChartSelection | null): void {
  indicators.close();
  drawingController.finishTextEdit();
  dateRange = null;
  updateIntervalUi();
  header.setInstrument(nextSelection);
  chartToolbar.setReferenceAvailable(!!nextSelection && supportsOkxReference(nextSelection.product, nextSelection.marketSource));
  updateWindowTitle();
}

function setChartState(kind: ChartStateKind, message: string): void {
  const ready = kind === "ready";
  priceControls.setAvailable(ready);
  drawingPicker.setEnabled(ready);
  elements.stage.setAttribute("aria-busy", String(kind === "loading"));
  elements.state.hidden = ready;
  elements.stateMessage.textContent = message;
  elements.stateSpinner.hidden = kind !== "loading";
  elements.retry.hidden = kind !== "error" && kind !== "empty";
}

function stopLiveCandles(): void {
  const live = liveCandles;
  liveCandles = null;
  live?.stop();
}

function abortHistoryRequest(): void {
  jump.close();
  quickInterval.close();
  replay.stop();
  priceControls.cancel();
  drawingController.finishTextEdit();
  drawingController.cancelInteraction();
  stopLiveCandles();
  clearCrosshair();
  requestRevision += 1;
  requestController?.abort();
  requestController = null;
  navigation?.cancel();
}

function stopCurrentPrice(): void {
  stopLiveCandles();
  const feed = currentPriceFeed;
  currentPriceFeed = null;
  currentPriceKey = null;
  feed?.stop();
  currentPriceState = { quote: null, stale: true };
  updateWindowTitle();
  drawCurrentPrice();
}

function ensureCurrentPrice(): void {
  if (!selection || document.visibilityState === "hidden") return;
  if (currentPriceFeed && currentPriceKey === selectionKey) return;
  stopCurrentPrice();
  if (!candleSourceLabel(selection.marketSource)) return;
  try {
    const feed = new ChartCurrentPrice({
      product: selection.product,
      marketSource: selection.marketSource,
      onChange: (state) => {
        if (currentPriceFeed !== feed) return;
        currentPriceState = state;
        if (liveCandles) liveCandles.setQuote(state);
        else updateWindowTitle();
        if (!replay.navigation) schedulePriceLine();
      },
    });
    currentPriceFeed = feed;
    currentPriceKey = selectionKey;
    feed.start();
  } catch {
    stopCurrentPrice();
  }
}

function updateViewportControls(): void {
  const total = candles.length;
  viewport = normalizeCandleViewport(viewport, total);
  const bounds = candleViewportBounds(viewport, total);

  replay.renderControls();
  goToDate.disabled = elements.goToStart.disabled = elements.goToLatest.disabled = total === 0 || !!replay.navigation;
  for (const button of elements.dateRanges) {
    button.disabled = total === 0 || !!replay.navigation || replay.selecting;
    button.setAttribute("aria-pressed", String(button.dataset.chartRange === dateRange));
  }
  elements.viewCaption.textContent = `显示 ${bounds.endIndex - bounds.startIndex} / ${total} 根`;
  const located = candles[navigation?.locatedIndex ?? -1];
  if (!replay.navigation && located) elements.viewCaption.textContent = "定位 " + chartClock.formatter.detail(located.openTime);
  cancelJump.hidden = !navigation?.seekingDate || !!replay.navigation;
  elements.historyMessage.textContent = replay.navigation ? ""
    : navigation?.seekingDate && navigation.loadingOlder
      ? "正在定位，已加载至 " + chartClock.formatter.detail(candles[0].openTime)
      : navigation?.historyMessage ?? "";
  elements.loadOlder.hidden = !!replay.navigation || !navigation?.canLoadOlder
    || (!navigation.needsOlder && total > 0);
  elements.loadOlder.disabled = navigation?.loadingOlder ?? false;
  elements.loadOlder.textContent = navigation?.loadingOlder ? "加载中…" : "继续加载";
}

function updateReadySummary(): void {
  if (!selection || candles.length === 0) return;
  const bounds = candleViewportBounds(viewport, candles.length);
  const first = candles[bounds.startIndex];
  const last = candles[bounds.endIndex - 1];
  const visibleCount = bounds.endIndex - bounds.startIndex;
  const timeRange = `${chartClock.formatter.detail(first.openTime)} 至 ${chartClock.formatter.detail(last.openTime)}`;
  const symbol = productDisplaySymbol(selection.product, selection.marketSource ?? selection.product.venue);
  const digits = productPriceDigits(selection.product);
  const reference = first.reference ? "含合约上线前的前复权参考价，无合约成交量。" : "";
  const summary = reference + `${symbol}，${currentSourceLabel()}，每根 ${chartIntervalLabel(selectedInterval)}，`
    + `已加载 ${candles.length} 根；当前显示第 ${bounds.startIndex + 1} 至 ${bounds.endIndex} 根，`
    + `${timeRange}；`
    + `视图末根开盘 ${formatQuotePrice(last.open, digits)}，最高 ${formatQuotePrice(last.high, digits)}，`
    + `最低 ${formatQuotePrice(last.low, digits)}，收盘 ${formatQuotePrice(last.close, digits)}`;
  elements.summary.textContent = summary;
  elements.canvas.setAttribute(
    "aria-label",
    `${symbol}，${currentSourceLabel()}，每根 ${chartIntervalLabel(selectedInterval)} K 线图，`
      + `当前显示 ${visibleCount} / ${candles.length} 根，`
      + timeRange + reference,
  );
}

function updateViewportPresentation(updateAccessibility = true): void {
  updateViewportControls();
  if (updateAccessibility) updateReadySummary();
}

function fitSelectedDateRange(): void {
  if (!dateRange || !navigation || !candles.length || replay.navigation) return;
  const target = navigation.fitLatest(dateRangeViewport(candles, dateRange, selectedInterval));
  if (target.start !== viewport.start || target.count !== viewport.count) navigation.setViewport(target);
}

function syncNavigation(prepended: number, changedFrom?: number): void {
  if (!navigation || replay.navigation) return;
  if (changedFrom !== undefined) indicators.invalidate(changedFrom);
  candles = navigation.candles;
  viewport = navigation.viewport;
  fitSelectedDateRange();
  input.prependHistory(prepended);
  updateViewportControls();
  if (candles.length > 0) setChartState("ready", "");
  else if (!navigation.canLoadOlder) {
    setChartState("empty", navigation.historyMessage || "该数据源暂无可查询的历史 K 线");
  }
  scheduleDraw();
}

function resetViewport(): void {
  dateRange = null;
  input.cancelPan();
  priceControls.reset();
  const view = replay.navigation ?? navigation;
  view?.reset();
  viewport = view?.viewport ?? createCandleViewport(0);
  updateViewportControls();
  scheduleDraw();
}

function clearChart(summary: string): void {
  clearCrosshair();
  renderer.clearScale();
  drawCurrentPrice();
  elements.historyStart.hidden = true;
  input.cancelPan();
  navigation?.cancel();
  navigation = null;
  candles = [];
  viewport = createCandleViewport(0);
  updateViewportControls();
  elements.summary.textContent = summary;
  elements.canvas.setAttribute("aria-label", summary);
  scheduleDraw();
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function historyErrorMessage(error: unknown): string {
  if (error instanceof CandleHistoryError) return error.message;
  return "K 线加载失败，请稍后重试";
}

function currentSourceLabel(): string {
  if (!selection) return "未知来源";
  return candleSourceLabel(selection.marketSource)
    ?? (selection.marketSource ? marketSourceNames[selection.marketSource] : "未知来源");
}

async function loadHistory(): Promise<void> {
  abortHistoryRequest();
  if (!selection) {
    stopCurrentPrice();
    clearChart("尚未选择 K 线标的");
    setChartState("empty", "请在主行情窗口点击一个标的查看 K 线");
    return;
  }
  if (document.visibilityState === "hidden") return;

  if (selection.product.venueUnavailable && selection.product.venue) {
    stopCurrentPrice();
    const message = `${marketSourceNames[selection.product.venue]} 当前目录中没有这个交易对`;
    clearChart(message);
    setChartState("empty", message);
    return;
  }

  const revision = requestRevision;
  const controller = new AbortController();
  requestController = controller;
  const symbol = productDisplaySymbol(selection.product, selection.marketSource ?? selection.product.venue);
  clearChart(`${symbol} K 线正在加载`);
  setChartState(
    "loading",
    `正在加载 ${symbol} 的每根 ${chartIntervalLabel(selectedInterval)} K 线…`,
  );

  try {
    const selectedProduct = selection.product;
    const selectedSource = selection.marketSource;
    const interval = selectedInterval;
    ensureCurrentPrice();
    const loadPage = createCandleHistoryLoader({
      product: selectedProduct,
      marketSource: selectedSource,
      interval,
      referenceHistory: chartToolbar.referenceHistory,
    }, historyStore);
    const snapshotStartedAt = Date.now();
    const page = await loadPage(undefined, controller.signal);
    if (revision !== requestRevision || controller.signal.aborted) return;
    requestController = null;
    navigation = new ChartNavigation(page, {
      futureRatio: 1 / 8,
      loadPage,
      onChange: syncNavigation,
    });
    candles = navigation.candles;
    viewport = navigation.viewport;
    const selectedNavigation = navigation;
    const live = new ChartLiveCandles({
      interval,
      productId: selectedProduct.id,
      marketSource: selectedSource!,
      snapshotStartedAt,
      getCandles: () => selectedNavigation.candles,
      mergeCandles: (recent) => selectedNavigation.mergeRecentCandles(recent, !!replay.navigation || !input.panning),
      loadRecent: (signal) => fetchRecentCandleHistory({
        product: selectedProduct, marketSource: selectedSource, interval, signal,
      }),
      onChange: () => {
        if (liveCandles !== live || replay.navigation) return;
        updateWindowTitle();
        scheduleDraw();
      },
    });
    liveCandles = live;
    live.start();
    live.setQuote(currentPriceState);
    navigation.startPrefetch();
    if (candles.length === 0) {
      updateViewportControls();
      elements.summary.textContent = `${symbol} 当前范围暂无 K 线数据`;
      setChartState("empty", navigation.canLoadOlder
        ? "当前查询范围暂无 K 线，可继续查询更早历史"
        : "该数据源暂无可查询的历史 K 线");
      return;
    }

    fitSelectedDateRange();
    updateViewportPresentation();
    setChartState("ready", "");
    scheduleDraw();
  } catch (error) {
    if (revision !== requestRevision || isAbortError(error)) return;
    requestController = null;
    stopCurrentPrice();
    clearChart(`${symbol} K 线加载失败`);
    setChartState("error", historyErrorMessage(error));
  }
}

function acceptSelection(value: unknown, reason: "open" | "refresh" | "sync"): void {
  const parsed = parseChartSelection(value);
  if (!parsed) {
    stopCurrentPrice();
    selection = null;
    selectionKey = null;
    updateInstrumentUi(null);
    abortHistoryRequest();
    clearChart("K 线标的无效");
    setChartState("error", "无法读取主行情窗口选择的标的");
    return;
  }

  const nextKey = serializeChartSelection(parsed);
  const changed = nextKey !== selectionKey;
  if (changed || reason === "open") replay.stop();
  if (changed) stopCurrentPrice();
  selection = parsed;
  selectionKey = nextKey;
  // Reopening the same market from the watchlist also starts on daily candles.
  if (changed || reason === "open") {
    selectedInterval = DEFAULT_CHART_INTERVAL;
    priceControls.reset();
    updateInstrumentUi(parsed);
  }
  if (changed || reason !== "sync") void loadHistory();
}

async function refreshSelectionFromNative(reason: "refresh" | "sync"): Promise<void> {
  try {
    const value = await invokeTauri<unknown>("get_chart_selection");
    if (value === null || value === undefined) {
      stopCurrentPrice();
      selection = null;
      selectionKey = null;
      updateInstrumentUi(null);
      abortHistoryRequest();
      clearChart("尚未选择 K 线标的");
      setChartState("empty", "请在主行情窗口点击一个标的查看 K 线");
      return;
    }
    acceptSelection(value, reason);
  } catch {
    stopCurrentPrice();
    abortHistoryRequest();
    clearChart("无法连接图表窗口接口");
    setChartState("error", "无法读取主行情窗口选择的标的");
  }
}

async function closeChart(): Promise<void> {
  stopCurrentPrice();
  abortHistoryRequest();
  resetViewport();
  try {
    await invokeTauri<void>("close_chart_window");
  } catch {
    setChartState("error", "无法关闭 K 线窗口，请稍后重试");
  }
}

function selectInterval(interval: CandleInterval, range: ChartDateRange | null = null): void {
  jump.close();
  quickInterval.close();
  if (interval !== selectedInterval || range) replay.stop();
  dateRange = range;
  if (interval === selectedInterval) {
    fitSelectedDateRange();
    updateViewportControls();
    return;
  }
  if (!supportedCandleIntervals(selection?.marketSource)
    .some(({ value }) => value === interval)) return;
  selectedInterval = interval;
  priceControls.reset();
  updateIntervalUi();
  void loadHistory();
}

bindIntervalToolbar(elements, selectInterval);

const input: ChartInput = bindChartInput(elements, renderer, priceControls, {
  get navigation() { return replay.navigation ?? navigation; },
  get candleCount() { return candles.length; },
  get viewport() { return viewport; },
  clearDateRange() { if (!replay.navigation) dateRange = null; },
  resetViewport,
});

const jump = createChartJump({
  getCandles: () => candles,
  getZone: () => timezone.value,
  getInterval: () => selectedInterval,
  jump(time) {
    if (!navigation || replay.navigation) return;
    dateRange = null;
    input.cancelPan();
    clearCrosshair();
    priceControls.reset();
    navigation.seek(time, selectedInterval);
    elements.canvas.focus({ preventScroll: true });
  },
});
cancelJump.addEventListener("click", () => {
  if (navigation?.seekingDate) navigation.setViewport(navigation.viewport);
});
const quickInterval = createQuickInterval({
  supported: () => supportedCandleIntervals(selection?.marketSource),
  select: selectInterval,
});

let beforeReplay: { hidden: boolean; range: ChartPriceControls["manualRange"] } | null = null;
function syncReplay(changedFrom?: number): void {
  const view = replay.navigation ?? navigation;
  if (!view) return;
  if (changedFrom !== undefined) indicators.invalidate(changedFrom);
  candles = view.candles;
  viewport = view.viewport;
  updateWindowTitle();
  updateViewportControls();
  scheduleDraw();
}

const replay = createChartReplay({
  canvas: elements.canvas,
  getCandles: () => navigation?.candles ?? [],
  getViewport: () => viewport,
  getInterval: () => selectedInterval,
  getScale: () => renderer.scale,
  formatTime: time => chartClock.formatter.detail(time).slice(0, 16),
  onViewChange: syncReplay,
  onModeChange() {
    input.cancelPan();
    drawingController.finishTextEdit();
    drawingController.cancelInteraction();
    if (replay.navigation) {
      beforeReplay = { hidden: drawingController.drawingsHidden, range: priceControls.manualRange };
      if (navigation?.seekingDate) navigation.setViewport(navigation.viewport);
      drawingController.setDrawingsHidden(true);
      priceControls.reset();
    } else if (beforeReplay) {
      drawingController.setDrawingsHidden(beforeReplay.hidden);
      priceControls.reset();
      const { range } = beforeReplay;
      if (range && (priceControls.mode !== "log" || range.low > 0)) {
        priceControls.setManualRange(range);
      }
      beforeReplay = null;
      if (navigation && dateRange) {
        candles = navigation.candles;
        viewport = navigation.viewport;
        fitSelectedDateRange();
      }
    }
    syncReplay();
    clearCrosshair();
  },
});

for (const button of elements.dateRanges) {
  button.addEventListener("click", () => {
    const range = button.dataset.chartRange;
    if (isChartDateRange(range)) selectInterval(rangeInterval(range, selection?.marketSource), range);
  });
}
elements.retry.addEventListener("click", () => void refreshSelectionFromNative("refresh"));
document.querySelector("#toggle-reference-history")!.addEventListener("click", () => {
  if (!selection || !supportsOkxReference(selection.product, selection.marketSource)) return;
  replay.stop();
  priceControls.reset();
  void loadHistory();
});
elements.loadOlder.addEventListener("click", () => navigation?.continueLoading());

// Handle F11 before editors and menus consume keyboard events. Escape stays local first.
window.addEventListener("keydown", (event) => {
  if (event.key !== "F11" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (!event.repeat && !event.isComposing) void handleWindowShortcut("F11");
}, true);

document.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLTextAreaElement) return;
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing
    && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) {
    if (event.code === "KeyL") {
      event.preventDefault();
      if (!event.repeat) priceControls.toggleLog();
      return;
    }
    const crosshairPointer = renderer.pointer;
    if (event.code === "KeyC" && !event.repeat && crosshairPointer && !input.panning) {
      const bounds = elements.canvas.getBoundingClientRect();
      if (drawingController.markCrossLine({
        x: crosshairPointer.clientX - bounds.left, y: crosshairPointer.clientY - bounds.top,
      })) event.preventDefault();
      return;
    }
  }
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
  event.preventDefault();
  if (replay.navigation || replay.selecting) {
    if (!event.repeat) replay.stop();
    return;
  }
  if (!event.repeat) void handleWindowShortcut("Escape");
});

document.addEventListener("dragover", (event) => event.preventDefault());
document.addEventListener("drop", (event) => event.preventDefault());

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    indicators.close();
    stopCurrentPrice();
    abortHistoryRequest();
    resetViewport();
  } else {
    void refreshSelectionFromNative("refresh");
    scheduleDraw();
  }
});

globalThis.addEventListener("focus", () => void historyStore.migrate());
globalThis.addEventListener("focus", () => void refreshSelectionFromNative("sync"));
globalThis.addEventListener("blur", () => {
  drawingController.finishTextEdit();
  priceControls.cancel();
  input.cancelPan();
  clearCrosshair();
  drawingController.cancelInteraction();
});
globalThis.addEventListener("resize", scheduleDraw);
// Moving the native window to another display can keep its CSS dimensions.
function watchDisplayDensity(): void {
  displayDensity = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
  displayDensity.addEventListener("change", watchDisplayDensity, { once: true });
  scheduleDraw();
}
globalThis.addEventListener("online", () => void refreshSelectionFromNative("refresh"));
globalThis.addEventListener("pagehide", () => {
  stopCurrentPrice();
  abortHistoryRequest();
  resetViewport();
});
globalThis.addEventListener("beforeunload", () => {
  stopCurrentPrice();
  abortHistoryRequest();
  input.cancelPan();
  removeSelectionListener?.();
  resizeObserver?.disconnect();
  displayDensity?.removeEventListener("change", watchDisplayDensity);
}, { once: true });

async function initialize(): Promise<void> {
  void historyStore.migrate();
  updateIntervalUi();
  updateViewportControls();
  watchDisplayDensity();
  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(scheduleDraw);
    resizeObserver.observe(elements.stage);
  }

  const listen = tauriApi()?.event?.listen;
  if (listen) {
    try {
      removeSelectionListener = await listen<string>("chart-selection-changed", (event) => {
        acceptSelection(event.payload, "open");
      });
    } catch {
      removeSelectionListener = null;
    }
  }
  await refreshSelectionFromNative("sync");
}

void initialize();
