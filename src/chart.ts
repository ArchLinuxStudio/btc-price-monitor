import {
  CANDLE_INTERVALS,
  CandleHistoryError,
  candleIntervalLabel,
  candleIntervalDurationMs,
  supportedCandleIntervals,
  candleSourceLabel,
  createCandleHistoryLoader,
  fetchRecentCandleHistory,
} from "./candle-history.js";
import type { Candle, CandleInterval } from "./candle-history.js";
import { parseChartSelection, serializeChartSelection } from "./chart-selection.js";
import { marketSourceNames, productDisplaySymbol, productQuoteCurrency, productMarketBadge, productMarketDescription } from "./product-labels.js";
import type { ChartSelection } from "./chart-selection.js";
import { ChartNavigation } from "./chart-navigation.js";
import { dateRangeViewport, isChartDateRange, rangeInterval, type ChartDateRange } from "./chart-date-range.js";
import { createChartSidebar } from "./chart-sidebar.js";
import { projectChartCrosshair } from "./chart-crosshair.js";
import { AXIS_FONT, CHART_COLORS, chartPlot, paintCandleFrame, prepareChartCanvas, type ChartScale } from "./chart-canvas.js";
import { createChartClock } from "./chart-clock.js";
import { ChartDrawingController } from "./chart-drawing-controller.js";
import { createDrawingPicker } from "./chart-drawing-picker.js";
import { createChartToolbar } from "./chart-toolbar.js";
import { ChartCurrentPrice } from "./chart-current-price.js";
import type { ChartCurrentPriceState } from "./chart-current-price.js";
import { ChartLiveCandles } from "./chart-live-candles.js";
import { projectChartPriceLine } from "./chart-price-line.js";
import { ChartPriceControls } from "./chart-price-controls.js";
import { formatAxisPrice } from "./chart-price-axis.js";
import { panPriceRange, type ChartPriceRange } from "./chart-price-scale.js";
import {
  MIN_VISIBLE_CANDLES,
  candleViewportBounds,
  createCandleViewport,
  isCandleViewportReset,
  normalizeCandleViewport,
} from "./chart-viewport.js";
import type { CandleViewport } from "./chart-viewport.js";
import { formatUsdPrice } from "./price-format.js";
import { createProductIcon } from "./product-icons.js";

interface TauriEvent<T> {
  payload: T;
}

interface TauriApi {
  core?: {
    invoke?: <T>(command: string, args?: unknown) => Promise<T>;
  };
  event?: {
    listen?: <T>(event: string, handler: (event: TauriEvent<T>) => void) => Promise<() => void>;
  };
}

type TauriGlobal = typeof globalThis & {
  __TAURI__?: TauriApi;
};

type ChartStateKind = "loading" | "empty" | "error" | "ready";

interface PanState {
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startPriceRange: ChartPriceRange | null;
  readonly startViewport: CandleViewport;
}

const elements = {
  stage: document.querySelector<HTMLElement>("#chart-stage")!,
  canvas: document.querySelector<HTMLCanvasElement>("#candle-canvas")!,
  historyStart: document.querySelector<HTMLElement>("#history-start-marker")!,
  historyStartLabel: document.querySelector<HTMLElement>("#history-start-label")!,
  priceLine: document.querySelector<HTMLCanvasElement>("#current-price-canvas")!,
  currentPrice: document.querySelector<HTMLElement>("#current-price-marker")!,
  currentPriceValue: document.querySelector<HTMLElement>("#current-price-value")!,
  currentPriceStatus: document.querySelector<HTMLElement>("#current-price-status")!,
  crosshair: document.querySelector<HTMLCanvasElement>("#crosshair-canvas")!,
  crosshairPrice: document.querySelector<HTMLSpanElement>("#crosshair-price")!,
  crosshairTime: document.querySelector<HTMLSpanElement>("#crosshair-time")!,
  state: document.querySelector<HTMLElement>("#chart-state")!,
  stateMessage: document.querySelector<HTMLParagraphElement>("#state-message")!,
  stateSpinner: document.querySelector<HTMLSpanElement>("#state-spinner")!,
  retry: document.querySelector<HTMLButtonElement>("#retry-button")!,
  intervalToolbar: document.querySelector<HTMLElement>("#interval-toolbar")!,
  intervalButtons: Array.from(
    document.querySelectorAll<HTMLButtonElement>("#interval-toolbar [data-interval]"),
  ),
  viewCaption: document.querySelector<HTMLSpanElement>("#view-caption")!,
  dateRanges: document.querySelectorAll<HTMLButtonElement>("[data-chart-range]"),
  zoomOut: document.querySelector<HTMLButtonElement>("#zoom-out")!,
  zoomIn: document.querySelector<HTMLButtonElement>("#zoom-in")!,
  panLeft: document.querySelector<HTMLButtonElement>("#pan-left")!,
  panRight: document.querySelector<HTMLButtonElement>("#pan-right")!,
  resetView: document.querySelector<HTMLButtonElement>("#reset-view")!,
  symbol: document.querySelector<HTMLSpanElement>("#chart-symbol")!,
  productName: document.querySelector<HTMLElement>("#product-name")!,
  marketBadge: document.querySelector<HTMLSpanElement>("#market-badge")!,
  sourceName: document.querySelector<HTMLSpanElement>("#source-name")!,
  summary: document.querySelector<HTMLParagraphElement>("#chart-summary")!,
  historyMessage: document.querySelector<HTMLSpanElement>("#history-message")!,
  loadOlder: document.querySelector<HTMLButtonElement>("#load-older")!,
  legend: document.querySelector<HTMLElement>("#chart-legend")!,
  legendProductIcon: document.querySelector<HTMLElement>("#legend-product-icon")!,
  legendInterval: document.querySelector<HTMLElement>("#legend-interval")!,
  legendValues: document.querySelector<HTMLElement>("#legend-values")!,
  legendOpen: document.querySelector<HTMLElement>("#legend-open")!,
  legendHigh: document.querySelector<HTMLElement>("#legend-high")!,
  legendLow: document.querySelector<HTMLElement>("#legend-low")!,
  legendClose: document.querySelector<HTMLElement>("#legend-close")!,
  feedIndicator: document.querySelector<HTMLElement>("#feed-indicator")!,
  legendChange: document.querySelector<HTMLElement>("#legend-change")!,
  legendTime: document.querySelector<HTMLElement>("#legend-time")!,
  axisCurrency: document.querySelector<HTMLElement>("#axis-currency")!,
  toggleCrosshair: document.querySelector<HTMLButtonElement>("#toggle-crosshair")!,
  toggleGrid: document.querySelector<HTMLButtonElement>("#toggle-grid")!,
  goToStart: document.querySelector<HTMLButtonElement>("#go-to-start")!,
  goToLatest: document.querySelector<HTMLButtonElement>("#go-to-latest")!,
};

const intervalValues = new Set<CandleInterval>(CANDLE_INTERVALS.map(({ value }) => value));
let selection: ChartSelection | null = null;
let selectionKey: string | null = null;
let selectedInterval: CandleInterval = "1h";
let dateRange: ChartDateRange | null = null;
let candles: Candle[] = [];
let viewport = createCandleViewport(0);
let navigation: ChartNavigation | null = null;
let panState: PanState | null = null;
let requestController: AbortController | null = null;
let requestRevision = 0;
let drawFrame: number | null = null;
let crosshairFrame: number | null = null;
let priceLineFrame: number | null = null;
let currentPriceFeed: ChartCurrentPrice | null = null;
let currentPriceKey: string | null = null;
let currentPriceState: ChartCurrentPriceState = { quote: null, stale: true };
let liveCandles: ChartLiveCandles | null = null;
let crosshairPointer: { readonly clientX: number; readonly clientY: number } | null = null;
let crosshairScale: ChartScale | null = null;
let removeSelectionListener: (() => void) | null = null;
let resizeObserver: ResizeObserver | null = null;
let crosshairEnabled = true;
let gridEnabled = true;
let chartStyle: "candles" | "line" = "candles";
const chartClock = createChartClock(scheduleDraw);
const drawingPicker = createDrawingPicker();
const chartToolbar = createChartToolbar(selectInterval, style => {
  chartStyle = style;
  scheduleDraw();
});
const priceControls = new ChartPriceControls(() => crosshairScale, scheduleDraw);
const drawingController = new ChartDrawingController(elements.canvas, () => {
  if (!crosshairScale || !candles.length || !elements.state.hidden) return null;
  const { plot, low, high, mode } = crosshairScale;
  return { plot, low, high, mode, candles, viewport, intervalMs: candleIntervalDurationMs(selectedInterval) };
});
const sidebar = createChartSidebar(drawingController);

function tauriApi(): TauriApi | null {
  const tauri = (globalThis as TauriGlobal).__TAURI__;
  return tauri && tauri.core && typeof tauri.core.invoke === "function" ? tauri : null;
}

function invokeTauri<T>(command: "get_chart_selection" | "close_chart_window"): Promise<T> {
  const invoke = tauriApi()?.core?.invoke;
  if (!invoke) return Promise.reject(new Error("Tauri API is unavailable"));
  return invoke<T>(command);
}

function isCandleInterval(value: unknown): value is CandleInterval {
  return typeof value === "string" && intervalValues.has(value as CandleInterval);
}

function intervalLabel(interval: CandleInterval): string {
  return candleIntervalLabel(interval).replace("分", " 分钟");
}

function updateIntervalUi(): void {
  const supported = supportedCandleIntervals(selection?.marketSource);
  if (!supported.some(({ value }) => value === selectedInterval)) selectedInterval = "1h";
  const label = intervalLabel(selectedInterval);
  elements.legendInterval.textContent = label;
  for (const button of elements.intervalButtons) {
    const interval = button.dataset.interval;
    button.disabled = !supported.some(({ value }) => value === interval);
    const selected = interval === selectedInterval;
    button.setAttribute("aria-pressed", String(selected));
    if (isCandleInterval(interval)) {
      button.setAttribute("aria-label", `每根 K 线 ${intervalLabel(interval)}`);
    }
  }
  chartToolbar.setIntervals(supported, selectedInterval);
}

function updateInstrumentUi(nextSelection: ChartSelection | null): void {
  dateRange = null;
  updateIntervalUi();
  elements.axisCurrency.hidden = !nextSelection;
  const source = nextSelection?.marketSource;
  if (nextSelection && source && candleSourceLabel(source)) {
    drawingController.setMarket(nextSelection.product.id, source);
  } else {
    drawingController.setMarket(null, null);
  }
  if (!nextSelection) {
    elements.legendProductIcon.replaceChildren();
    elements.symbol.textContent = "K线图";
    elements.productName.textContent = "等待主界面选择标的";
    elements.marketBadge.textContent = "行情";
    elements.marketBadge.removeAttribute("aria-label");
    elements.sourceName.textContent = "—";
    return;
  }

  const { product, marketSource } = nextSelection;
  elements.legendProductIcon.replaceChildren(createProductIcon(product));
  elements.symbol.textContent = productDisplaySymbol(product, marketSource ?? product.venue);
  elements.productName.textContent = product.name;
  elements.marketBadge.textContent = productMarketBadge(product);
  elements.marketBadge.setAttribute("aria-label", `${productQuoteCurrency(product)} ${productMarketDescription(product)}`);
  elements.axisCurrency.textContent = productQuoteCurrency(product);
  const supportedSource = candleSourceLabel(marketSource);
  const venue = marketSource ?? product.venue;
  elements.sourceName.textContent = supportedSource
    ?? (venue ? `${marketSourceNames[venue]} · 暂无K线` : "等待行情源");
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

function abortHistoryRequest(): void {
  priceControls.cancel();
  drawingController.cancelInteraction();
  liveCandles?.stop();
  liveCandles = null;
  clearCrosshair();
  requestRevision += 1;
  requestController?.abort();
  requestController = null;
  navigation?.cancel();
}

function stopCurrentPrice(): void {
  liveCandles?.stop();
  liveCandles = null;
  const feed = currentPriceFeed;
  currentPriceFeed = null;
  currentPriceKey = null;
  feed?.stop();
  currentPriceState = { quote: null, stale: true };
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
        liveCandles?.setQuote(state);
        schedulePriceLine();
      },
    });
    currentPriceFeed = feed;
    currentPriceKey = selectionKey;
    feed.start();
  } catch {
    stopCurrentPrice();
  }
}

function cancelPan(releaseCapture = true): void {
  const activePan = panState;
  panState = null;
  if (!activePan || !releaseCapture || !elements.canvas.hasPointerCapture(activePan.pointerId)) {
    return;
  }
  try {
    elements.canvas.releasePointerCapture(activePan.pointerId);
  } catch {
    // The WebView may already have released capture while hiding the window.
  }
}

function updateViewportControls(): void {
  const total = candles.length;
  viewport = normalizeCandleViewport(viewport, total);
  const minimum = Math.min(MIN_VISIBLE_CANDLES, total);
  const tolerance = Math.max(1, total) * Number.EPSILON * 32;
  const reset = isCandleViewportReset(viewport, total);
  const bounds = candleViewportBounds(viewport, total);

  elements.zoomIn.disabled = total === 0 || viewport.count <= minimum + tolerance;
  elements.zoomOut.disabled = total === 0
    || viewport.count >= (navigation?.maximumViewportCount ?? 0) - tolerance;
  elements.resetView.disabled = total === 0 || (reset && !navigation?.needsOlder && !priceControls.manualRange);
  elements.goToStart.disabled = total === 0;
  elements.goToLatest.disabled = total === 0;
  for (const button of elements.dateRanges) {
    button.disabled = total === 0;
    button.setAttribute("aria-pressed", String(button.dataset.chartRange === dateRange));
  }
  elements.panLeft.disabled = total === 0;
  elements.panRight.disabled = total === 0;
  elements.viewCaption.textContent = `显示 ${bounds.endIndex - bounds.startIndex} / ${total} 根`;
  elements.historyMessage.textContent = navigation?.historyMessage ?? "";
  elements.loadOlder.hidden = !navigation?.canLoadOlder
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
  const summary = `${symbol}，${currentSourceLabel()}，每根 ${intervalLabel(selectedInterval)}，`
    + `已加载 ${candles.length} 根；当前显示第 ${bounds.startIndex + 1} 至 ${bounds.endIndex} 根，`
    + `${timeRange}；`
    + `视图末根开盘 ${formatUsdPrice(last.open)}，最高 ${formatUsdPrice(last.high)}，`
    + `最低 ${formatUsdPrice(last.low)}，收盘 ${formatUsdPrice(last.close)}`;
  elements.summary.textContent = summary;
  elements.canvas.setAttribute(
    "aria-label",
    `${symbol}，${currentSourceLabel()}，每根 ${intervalLabel(selectedInterval)} K 线图，`
      + `当前显示 ${visibleCount} / ${candles.length} 根，`
      + timeRange,
  );
}

function updateViewportPresentation(updateAccessibility = true): void {
  updateViewportControls();
  if (updateAccessibility) updateReadySummary();
}

function fitSelectedDateRange(): void {
  if (!dateRange || !navigation || !candles.length) return;
  const target = dateRangeViewport(candles, dateRange);
  if (target.start !== viewport.start || target.count !== viewport.count) navigation.setViewport(target);
}

function syncNavigation(prepended: number): void {
  if (!navigation) return;
  candles = navigation.candles;
  viewport = navigation.viewport;
  fitSelectedDateRange();
  if (panState && prepended !== 0) {
    panState = {
      ...panState,
      startViewport: {
        ...panState.startViewport,
        start: panState.startViewport.start + prepended,
      },
    };
  }
  updateViewportControls();
  if (candles.length > 0) setChartState("ready", "");
  else if (!navigation.canLoadOlder) {
    setChartState("empty", navigation.historyMessage || "该数据源暂无可查询的历史 K 线");
  }
  scheduleDraw();
}

function resetViewport(): void {
  dateRange = null;
  cancelPan();
  priceControls.reset();
  navigation?.reset();
  viewport = createCandleViewport(candles.length);
  updateViewportControls();
  scheduleDraw();
}

function clearChart(summary: string): void {
  clearCrosshair();
  crosshairScale = null;
  drawCurrentPrice();
  elements.historyStart.hidden = true;
  cancelPan();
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
    `正在加载 ${symbol} 的每根 ${intervalLabel(selectedInterval)} K 线…`,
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
    });
    const snapshotStartedAt = Date.now();
    const page = await loadPage(undefined, controller.signal);
    if (revision !== requestRevision || controller.signal.aborted) return;
    requestController = null;
    navigation = new ChartNavigation(page, {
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
      mergeCandles: (recent) => selectedNavigation.mergeRecentCandles(recent, panState === null),
      loadRecent: (signal) => fetchRecentCandleHistory({
        product: selectedProduct, marketSource: selectedSource, interval, signal,
      }),
      onChange: () => { if (liveCandles === live) scheduleDraw(); },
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

    viewport = createCandleViewport(candles.length);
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

function acceptSelection(value: unknown, reloadUnchanged: boolean): void {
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
  if (changed) {
    stopCurrentPrice();
    priceControls.reset();
  }
  selection = parsed;
  selectionKey = nextKey;
  if (changed) updateInstrumentUi(parsed);
  if (changed || reloadUnchanged) void loadHistory();
}

async function refreshSelectionFromNative(reloadUnchanged: boolean): Promise<void> {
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
    acceptSelection(value, reloadUnchanged);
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

function drawTimeLabel(candle: Candle): string {
  return chartClock.formatter.axis(candle.openTime, /[dw]$/.test(selectedInterval));
}

/** Shows real OHLC for the inspected candle, or the latest bar when not inspecting. */
function updateLegend(index: number | null = candles.length - 1, inspecting = false): void {
  elements.legend.hidden = selection === null;
  elements.legendValues.hidden = candles.length === 0;
  elements.legendTime.hidden = !inspecting;
  const candle = index === null ? undefined : candles[index];
  const previous = index !== null && index > 0 ? candles[index - 1] : undefined;
  sidebar.update(selection, intervalLabel(selectedInterval), candle, candle ? chartClock.formatter.detail(candle.openTime) : "—", inspecting, previous?.close);
  const change = candle && previous ? (candle.close / previous.close - 1) * 100 : null;
  elements.legendChange.textContent = change === null ? "" : `${change > 0 ? "+" : ""}${change.toFixed(2)}%`;
  elements.legendChange.dataset.direction = change === null || change === 0 ? "flat" : change > 0 ? "up" : "down";
  elements.legendValues.dataset.direction = !candle ? "none" : candle.close >= candle.open ? "up" : "down";
  elements.legendOpen.textContent = candle ? formatUsdPrice(candle.open) : "—";
  elements.legendHigh.textContent = candle ? formatUsdPrice(candle.high) : "—";
  elements.legendLow.textContent = candle ? formatUsdPrice(candle.low) : "—";
  elements.legendClose.textContent = candle ? formatUsdPrice(candle.close) : "—";
  elements.legendTime.textContent = inspecting
    ? candle ? chartClock.formatter.detail(candle.openTime) : "空白区域"
    : "最新 K 线";
}

function drawCandles(): void {
  drawFrame = null;
  crosshairScale = null;
  elements.historyStart.hidden = true;
  const bounds = elements.canvas.getBoundingClientRect();
  const context = prepareChartCanvas(elements.canvas, bounds);
  updateViewportPresentation(panState === null);
  if (!context || !candles.length || bounds.width < 160 || bounds.height < 120) return;

  const plot = chartPlot(bounds.width, bounds.height);
  const startLabel = navigation?.historyStartReached ? `历史起点 · ${drawTimeLabel(candles[0])}` : null;
  const { scale, startMarker: marker } = paintCandleFrame(context, {
    candles, viewport, plot, gridEnabled, chartStyle, startLabel,
    tickLabel: (time, previous) => chartClock.formatter.tick(time, previous, /[dw]$/.test(selectedInterval)),
    priceMode: priceControls.mode, manualRange: priceControls.manualRange,
  });
  crosshairScale = scale;
  if (marker && startLabel) {
    elements.historyStartLabel.textContent = startLabel;
    elements.historyStart.setAttribute("aria-label", `已确认到达该数据源的历史起点，${chartClock.formatter.detail(candles[0].openTime)}`);
    elements.historyStart.style.left = `${marker.left}px`;
    elements.historyStart.style.top = `${plot.top + plot.height + 7}px`;
    elements.historyStart.style.width = `${marker.width}px`;
    elements.historyStart.style.setProperty("--start-anchor", `${marker.x - marker.left}px`);
    elements.historyStart.hidden = false;
  }
}

function drawCurrentPrice(): void {
  if (priceLineFrame !== null) cancelAnimationFrame(priceLineFrame);
  priceLineFrame = null;
  elements.currentPrice.hidden = true;
  const bounds = elements.canvas.getBoundingClientRect();
  const context = prepareChartCanvas(elements.priceLine, bounds);
  if (!context) return;
  const { price, stale, syncing } = liveCandles?.state ?? { price: null, stale: true, syncing: false };
  elements.feedIndicator.hidden = price === null;
  elements.feedIndicator.dataset.stale = String(stale || syncing);
  elements.feedIndicator.setAttribute("aria-label", stale ? "报价滞后" : syncing ? "正在同步 K 线" : "实时行情");
  if (!crosshairScale || candles.length === 0) return;
  const { plot, ticks } = crosshairScale;
  const position = price === null ? null : projectChartPriceLine(price, plot, crosshairScale);
  const statusText = stale ? "报价滞后" : syncing ? "同步 K 线…" : "";
  const markerHeight = statusText ? 40 : 24;
  const markerTop = position
    ? Math.max(plot.top - 12, Math.min(plot.top + plot.height - markerHeight, position.labelY - 12))
    : Infinity;
  // Redraw scale text with the live tag so a moving or stale tag never cuts a numeral in half.
  context.font = AXIS_FONT;
  context.fillStyle = CHART_COLORS.text;
  context.textBaseline = "middle";
  for (const { y, label } of ticks) {
    if (y + 7 < markerTop || y - 7 > markerTop + markerHeight) {
      context.fillText(label, plot.left + plot.width + 9, y);
    }
  }
  if (!position || price === null) return;
  const rising = price >= candles[candles.length - 1].open;
  const color = stale || syncing ? CHART_COLORS.muted : rising ? CHART_COLORS.up : CHART_COLORS.down;
  if (position.lineY !== null) {
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.setLineDash([2, 3]);
    context.beginPath();
    context.moveTo(plot.left, position.lineY);
    context.lineTo(plot.left + plot.width, position.lineY);
    context.stroke();
  }
  const prefix = position.edge === "above" ? "↑ " : position.edge === "below" ? "↓ " : "";
  const priceLabel = `${prefix}${formatAxisPrice(price, crosshairScale, plot.height)}`;
  const markerWidth = Math.min(bounds.width - plot.left - plot.width,
    Math.max(Math.ceil(context.measureText(priceLabel).width) + 16, statusText ? 84 : 0));
  elements.currentPriceValue.textContent = priceLabel;
  elements.currentPriceStatus.textContent = statusText;
  elements.currentPriceStatus.hidden = !statusText;
  elements.currentPrice.dataset.direction = stale || syncing ? "stale" : rising ? "up" : "down";
  elements.currentPrice.dataset.syncing = String(syncing);
  elements.currentPrice.dataset.edge = position.edge ?? "none";
  elements.currentPrice.style.left = `${plot.left + plot.width}px`;
  elements.currentPrice.style.top = `${markerTop}px`;
  elements.currentPrice.style.width = `${markerWidth}px`;
  const outside = position.edge === "above" ? "，高于当前可视价格范围"
    : position.edge === "below" ? "，低于当前可视价格范围" : "";
  elements.currentPrice.setAttribute("aria-label",
    `${stale ? "最新 K 线价格，报价滞后" : syncing ? "最新 K 线价格，同步中" : "当前价格"} ${formatUsdPrice(price)} ${selection?.product.quoteCurrency ?? "USD"}，${currentSourceLabel()}${outside}`);
  elements.currentPrice.hidden = false;
}

function schedulePriceLine(): void {
  if (priceLineFrame !== null || drawFrame !== null) return;
  priceLineFrame = requestAnimationFrame(drawCurrentPrice);
}

// Pointer motion redraws only this transparent layer, leaving the candle canvas intact.
function drawCrosshair(): void {
  if (crosshairFrame !== null) cancelAnimationFrame(crosshairFrame);
  crosshairFrame = null;
  const bounds = elements.canvas.getBoundingClientRect();
  const context = prepareChartCanvas(elements.crosshair, bounds);
  elements.crosshairPrice.hidden = true;
  elements.crosshairTime.hidden = true;
  if (!context || !crosshairEnabled || !crosshairPointer || !crosshairScale || document.visibilityState === "hidden") {
    updateLegend();
    return;
  }
  const { plot } = crosshairScale;
  const position = projectChartCrosshair({
    x: crosshairPointer.clientX - bounds.left,
    y: crosshairPointer.clientY - bounds.top,
  }, plot, viewport, candles.length, crosshairScale);
  if (!position) {
    updateLegend();
    return;
  }
  updateLegend(position.index, true);

  context.strokeStyle = CHART_COLORS.crosshair;
  context.lineWidth = 1;
  context.setLineDash([4, 4]);
  context.beginPath();
  context.moveTo(position.x, plot.top);
  context.lineTo(position.x, plot.top + plot.height);
  context.moveTo(plot.left, position.y);
  context.lineTo(plot.left + plot.width, position.y);
  context.stroke();

  const priceLabel = formatAxisPrice(position.price, crosshairScale, plot.height);
  context.font = AXIS_FONT;
  const priceWidth = Math.min(bounds.width - plot.left - plot.width, Math.ceil(context.measureText(priceLabel).width) + 16);
  elements.crosshairPrice.textContent = priceLabel;
  elements.crosshairPrice.style.left = `${plot.left + plot.width}px`;
  elements.crosshairPrice.style.top = `${Math.max(0, Math.min(plot.top + plot.height - 24, position.y - 12))}px`;
  elements.crosshairPrice.style.width = `${priceWidth}px`;
  elements.crosshairPrice.hidden = false;
  if (position.index !== null) {
    const timeLabel = chartClock.formatter.detail(candles[position.index].openTime);
    const timeWidth = Math.min(bounds.width, Math.ceil(context.measureText(timeLabel).width) + 16);
    elements.crosshairTime.textContent = timeLabel;
    elements.crosshairTime.style.left = `${Math.max(0, Math.min(bounds.width - timeWidth, position.x - timeWidth / 2))}px`;
    elements.crosshairTime.style.top = `${plot.top + plot.height + 7}px`;
    elements.crosshairTime.style.width = `${timeWidth}px`;
    elements.crosshairTime.hidden = false;
  }
}

function scheduleCrosshair(): void {
  if (crosshairFrame !== null || drawFrame !== null) return;
  crosshairFrame = requestAnimationFrame(drawCrosshair);
}

function clearCrosshair(): void {
  crosshairPointer = null;
  drawCrosshair();
}

function trackCrosshair(event: PointerEvent): void {
  if (!crosshairEnabled || !event.isPrimary || event.pointerType === "touch") return;
  crosshairPointer = { clientX: event.clientX, clientY: event.clientY };
  scheduleCrosshair();
}

function scheduleDraw(): void {
  if (drawFrame !== null) return;
  drawFrame = requestAnimationFrame(() => {
    drawCandles();
    drawingController.render();
    drawCurrentPrice();
    drawCrosshair();
  });
}

function zoomViewport(scale: number, anchor?: number): void {
  if (candles.length === 0) return;
  dateRange = null;
  cancelPan();
  navigation?.zoom(scale, anchor);
}

function panViewport(delta: number): void {
  if (candles.length === 0) return;
  dateRange = null;
  cancelPan();
  navigation?.pan(delta);
}

function stepViewport(direction: -1 | 1): void {
  panViewport(direction * Math.max(1, viewport.count * 0.1));
}

function goToStart(): void {
  dateRange = null;
  cancelPan();
  navigation?.setViewport({ start: 0, count: viewport.count });
}

function wheelDeltaPixels(event: WheelEvent, pageHeight: number): number {
  if (event.deltaMode === 1) return event.deltaY * 16;
  if (event.deltaMode === 2) return event.deltaY * Math.max(1, pageHeight);
  return event.deltaY;
}

function handleCanvasWheel(event: WheelEvent): void {
  if (candles.length === 0 || event.deltaY === 0) return;
  const canvasBounds = elements.canvas.getBoundingClientRect();
  const plot = chartPlot(canvasBounds.width, canvasBounds.height);
  const anchor = Math.min(
    1,
    Math.max(0, (event.clientX - canvasBounds.left - plot.left) / plot.width),
  );
  const deltaPixels = Math.min(
    240,
    Math.max(-240, wheelDeltaPixels(event, canvasBounds.height)),
  );
  event.preventDefault();
  zoomViewport(Math.exp(-deltaPixels * 0.002), anchor);
}

function handlePointerDown(event: PointerEvent): void {
  trackCrosshair(event);
  if (
    candles.length === 0
    || !event.isPrimary
    || event.button !== 0
  ) {
    return;
  }
  const canvasBounds = elements.canvas.getBoundingClientRect();
  const plot = chartPlot(canvasBounds.width, canvasBounds.height);
  const localX = event.clientX - canvasBounds.left;
  const localY = event.clientY - canvasBounds.top;
  if (
    localX < plot.left
    || localX > plot.left + plot.width
    || localY < plot.top
    || localY > plot.top + plot.height
  ) {
    return;
  }

  cancelPan();
  try {
    elements.canvas.setPointerCapture(event.pointerId);
  } catch {
    return;
  }
  navigation?.setViewport(viewport);
  panState = {
    pointerId: event.pointerId,
    startClientX: event.clientX,
    startClientY: event.clientY,
    startPriceRange: priceControls.manualRange,
    startViewport: viewport,
  };
  elements.canvas.focus({ preventScroll: true });
  event.preventDefault();
}

function handlePointerMove(event: PointerEvent): void {
  trackCrosshair(event);
  if (!panState || event.pointerId !== panState.pointerId) return;
  const canvasBounds = elements.canvas.getBoundingClientRect();
  const plot = chartPlot(canvasBounds.width, canvasBounds.height);
  const delta = (
    (panState.startClientX - event.clientX) * panState.startViewport.count / plot.width
  );
  const requestedStart = panState.startViewport.start + delta;
  if (delta !== 0) dateRange = null;
  if (panState.startPriceRange && panState.startPriceRange.mode === priceControls.manualRange?.mode) {
    priceControls.setManualRange(panPriceRange(panState.startPriceRange, event.clientY - panState.startClientY, plot.height));
  }
  navigation?.setViewport({
    start: requestedStart,
    count: panState.startViewport.count,
  });
  if (Math.abs(viewport.start - requestedStart) > 1e-8) {
    // Discard movement beyond the edge so reversing a held drag responds at once.
    panState = { ...panState, startClientX: event.clientX, startViewport: viewport };
  }
  event.preventDefault();
}

function finishPointerPan(event: PointerEvent): void {
  if (!panState || event.pointerId !== panState.pointerId) return;
  event.preventDefault();
  cancelPan();
  scheduleDraw();
}

function handleCanvasKeydown(event: KeyboardEvent): void {
  if (candles.length === 0 || event.ctrlKey || event.metaKey || event.altKey) return;
  let handled = true;
  switch (event.key) {
    case "+":
    case "=":
      zoomViewport(1.4);
      break;
    case "-":
    case "_":
      zoomViewport(1 / 1.4);
      break;
    case "ArrowLeft":
      stepViewport(-1);
      break;
    case "ArrowRight":
      stepViewport(1);
      break;
    case "Home":
      goToStart();
      break;
    case "End":
      panViewport(Number.POSITIVE_INFINITY);
      break;
    case "0":
      resetViewport();
      break;
    default:
      handled = false;
  }
  if (handled) event.preventDefault();
}

function selectInterval(interval: CandleInterval, range: ChartDateRange | null = null): void {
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

elements.intervalToolbar.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>("button[data-interval]");
  const interval = button?.dataset.interval;
  if (button && elements.intervalToolbar.contains(button) && isCandleInterval(interval)) {
    selectInterval(interval);
  }
});

elements.intervalToolbar.addEventListener("keydown", (event) => {
  if (!(event.target instanceof HTMLButtonElement)) return;
  if (event.defaultPrevented) return;
  const controls = Array.from(elements.intervalToolbar.querySelectorAll<HTMLButtonElement>(":scope > button:enabled"))
    .filter(button => button.getClientRects().length > 0);
  const index = controls.indexOf(event.target);
  if (index < 0) return;
  let nextIndex: number | null = null;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") {
    nextIndex = (index + 1) % controls.length;
  } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
    nextIndex = (index - 1 + controls.length) % controls.length;
  } else if (event.key === "Home") {
    nextIndex = 0;
  } else if (event.key === "End") {
    nextIndex = controls.length - 1;
  }
  if (nextIndex === null) return;
  event.preventDefault();
  controls[nextIndex].focus();
});

elements.zoomOut.addEventListener("click", () => zoomViewport(1 / 1.4));
for (const button of elements.dateRanges) {
  button.addEventListener("click", () => {
    const range = button.dataset.chartRange;
    if (isChartDateRange(range)) selectInterval(rangeInterval(range), range);
  });
}
elements.zoomIn.addEventListener("click", () => zoomViewport(1.4));
elements.panLeft.addEventListener("click", () => stepViewport(-1));
elements.panRight.addEventListener("click", () => stepViewport(1));
elements.resetView.addEventListener("click", resetViewport);
elements.toggleCrosshair.addEventListener("click", () => {
  crosshairEnabled = !crosshairEnabled;
  elements.toggleCrosshair.setAttribute("aria-pressed", String(crosshairEnabled));
  clearCrosshair();
});
elements.toggleGrid.addEventListener("click", () => {
  gridEnabled = !gridEnabled;
  elements.toggleGrid.setAttribute("aria-pressed", String(gridEnabled));
  scheduleDraw();
});
elements.goToStart.addEventListener("click", goToStart);
elements.goToLatest.addEventListener("click", () => panViewport(Number.POSITIVE_INFINITY));
elements.canvas.addEventListener("wheel", handleCanvasWheel, { passive: false });
elements.canvas.addEventListener("pointerdown", handlePointerDown);
elements.canvas.addEventListener("pointermove", handlePointerMove);
elements.canvas.addEventListener("pointerup", finishPointerPan);
elements.canvas.addEventListener("pointerleave", clearCrosshair);
elements.canvas.addEventListener("pointercancel", (event) => {
  finishPointerPan(event);
  clearCrosshair();
});
elements.canvas.addEventListener("lostpointercapture", (event) => {
  if (panState?.pointerId === event.pointerId) cancelPan(false);
});
elements.canvas.addEventListener("dblclick", (event) => {
  if (candles.length === 0
    || (isCandleViewportReset(viewport, candles.length) && !navigation?.needsOlder && !priceControls.manualRange)) return;
  event.preventDefault();
  resetViewport();
});
elements.canvas.addEventListener("keydown", handleCanvasKeydown);
elements.retry.addEventListener("click", () => void refreshSelectionFromNative(true));
elements.loadOlder.addEventListener("click", () => navigation?.continueLoading());

document.addEventListener("keydown", (event) => {
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === "KeyL"
    && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) {
    event.preventDefault();
    if (!event.repeat) priceControls.toggleLog();
    return;
  }
  if (event.key !== "Escape") return;
  event.preventDefault();
  void closeChart();
});

document.addEventListener("dragover", (event) => event.preventDefault());
document.addEventListener("drop", (event) => event.preventDefault());

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    stopCurrentPrice();
    abortHistoryRequest();
    resetViewport();
  } else {
    void refreshSelectionFromNative(true);
    scheduleDraw();
  }
});

globalThis.addEventListener("focus", () => void refreshSelectionFromNative(false));
globalThis.addEventListener("blur", () => {
  priceControls.cancel();
  cancelPan();
  clearCrosshair();
  drawingController.cancelInteraction();
});
globalThis.addEventListener("resize", scheduleDraw);
globalThis.addEventListener("online", () => void refreshSelectionFromNative(true));
globalThis.addEventListener("pagehide", () => {
  stopCurrentPrice();
  abortHistoryRequest();
  resetViewport();
});
globalThis.addEventListener("beforeunload", () => {
  stopCurrentPrice();
  abortHistoryRequest();
  cancelPan();
  removeSelectionListener?.();
  resizeObserver?.disconnect();
}, { once: true });

async function initialize(): Promise<void> {
  updateIntervalUi();
  updateViewportControls();
  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(scheduleDraw);
    resizeObserver.observe(elements.stage);
  }

  const listen = tauriApi()?.event?.listen;
  if (listen) {
    try {
      removeSelectionListener = await listen<string>("chart-selection-changed", (event) => {
        acceptSelection(event.payload, true);
      });
    } catch {
      removeSelectionListener = null;
    }
  }
  await refreshSelectionFromNative(false);
}

void initialize();
