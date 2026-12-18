import { PriceFeed } from "./price-feed.js";
import { startDrawingSyncWorker } from "./drawing-sync-worker.js";
import type { DisplayQuote, FeedStatus, MarketSource, PriceFeedState } from "./price-feed.js";
import { formatQuotePrice, productPriceDigits } from "./price-format.js";
import { createProductIcon } from "./product-icons.js";
import { createQuoteFlagMenu } from "./quote-flag-menu.js";
import {
  marketSourceNames, productDisplaySymbol, productQuoteCurrency, productMarketDescription, watchlistCurrencyLabel,
} from "./product-labels.js";
import {
  formatNetworkRate,
  formatTemperature,
  formatUsage,
  SYSTEM_METRICS_INTERVAL_MS,
  SystemMetricsPoller,
} from "./system-metrics.js";
import type { SystemMetrics } from "./system-metrics.js";
import { createChartSelection, serializeChartSelection } from "./chart-selection.js";
import {
  DEFAULT_PRODUCTS,
  applyBackupSourceMappings,
  fetchBackupSourceMappings,
  fetchProductCatalogSnapshot,
  isForexSearch,
  loadWatchlist,
  searchableMarketListings,
  productKey,
  refreshProductsFromCatalog,
  reorderWatchlist,
  saveWatchlist,
  searchProducts,
} from "./watchlist.js";
import type { BackupSourceMappings, Product } from "./watchlist.js";

interface QuoteView {
  row: HTMLElement;
  symbol: HTMLElement;
  venue: HTMLElement;
  price: HTMLSpanElement;
  change: HTMLSpanElement;
}

interface MonitorLayout {
  rowCount: number;
  managementOpen: boolean;
  itemCount: number;
  fitToContents?: boolean;
}

interface MonitorHeightRequest {
  rowCount: number;
  requestedHeight: number;
}

interface ChartWindowRequest {
  selectionJson: string;
}

interface ResizeDragState {
  startHeight: number;
  startClientY: number;
  pointerId: number | null;
}

interface QuoteDragState {
  productId: string;
  row: HTMLElement;
}

interface QuoteDropState {
  row: HTMLElement;
  placeAfter: boolean;
}

interface TauriApi {
  core?: {
    invoke?: <T = unknown>(command: string, args?: unknown) => Promise<T>;
  };
}

type TauriGlobal = typeof globalThis & {
  __TAURI__?: TauriApi;
};

type TauriCommand =
  | "close_window"
  | "ensure_always_on_top"
  | "set_monitor_layout"
  | "resize_monitor_height"
  | "show_chart_window";
type CatalogState = "idle" | "loading" | "ready" | "error";

const elements = {
  monitor: document.querySelector<HTMLElement>(".monitor")!,
  liveDot: document.querySelector<HTMLSpanElement>("#live-dot")!,
  statusText: document.querySelector<HTMLSpanElement>("#status-text")!,
  marketLabel: document.querySelector<HTMLSpanElement>("#market-label")!,
  sourceLabel: document.querySelector<HTMLSpanElement>("#source-label")!,
  updateTime: document.querySelector<HTMLSpanElement>("#update-time")!,
  watchlistButton: document.querySelector<HTMLButtonElement>("#watchlist-button")!,
  close: document.querySelector<HTMLButtonElement>("#close-button")!,
  quotes: document.querySelector<HTMLElement>("#quotes")!,
  emptyWatchlist: document.querySelector<HTMLButtonElement>("#empty-watchlist")!,
  quoteTemplate: document.querySelector<HTMLTemplateElement>("#quote-row-template")!,
  manager: document.querySelector<HTMLElement>("#watchlist-manager")!,
  search: document.querySelector<HTMLInputElement>("#coin-search")!,
  clearWatchlist: document.querySelector<HTMLButtonElement>("#clear-watchlist")!,
  clearConfirmation: document.querySelector<HTMLElement>("#clear-confirmation")!,
  clearPrompt: document.querySelector<HTMLElement>("#clear-prompt")!,
  cancelClear: document.querySelector<HTMLButtonElement>("#cancel-clear")!,
  confirmClear: document.querySelector<HTMLButtonElement>("#confirm-clear")!,
  managerList: document.querySelector<HTMLDivElement>("#manager-list")!,
  managerStatus: document.querySelector<HTMLSpanElement>("#manager-status")!,
  reorderStatus: document.querySelector<HTMLSpanElement>("#reorder-status")!,
  resizeHandle: document.querySelector<HTMLButtonElement>("#resize-handle")!,
  systemMetrics: document.querySelector<HTMLElement>("#system-metrics")!,
  systemUpload: document.querySelector<HTMLElement>("#system-upload")!,
  uploadRate: document.querySelector<HTMLElement>("#upload-rate")!,
  systemDownload: document.querySelector<HTMLElement>("#system-download")!,
  downloadRate: document.querySelector<HTMLElement>("#download-rate")!,
  systemCpu: document.querySelector<HTMLElement>("#system-cpu")!,
  cpuUsage: document.querySelector<HTMLElement>("#cpu-usage")!,
  cpuTemperature: document.querySelector<HTMLElement>("#cpu-temperature")!,
  systemMemory: document.querySelector<HTMLElement>("#system-memory")!,
  memoryUsage: document.querySelector<HTMLElement>("#memory-usage")!,
  memoryTemperature: document.querySelector<HTMLElement>("#memory-temperature")!,
  systemGpu: document.querySelector<HTMLElement>("#system-gpu")!,
  gpuUsage: document.querySelector<HTMLElement>("#gpu-usage")!,
  gpuTemperature: document.querySelector<HTMLElement>("#gpu-temperature")!,
};

function renderSystemMetrics(metrics: SystemMetrics | null): void {
  const network = [
    ["上传", elements.systemUpload, elements.uploadRate, metrics?.uploadBytesPerSecond],
    ["下载", elements.systemDownload, elements.downloadRate, metrics?.downloadBytesPerSecond],
  ] as const;
  for (const [name, group, rateElement, rate] of network) {
    const formatted = formatNetworkRate(rate ?? null);
    rateElement.textContent = formatted.replace(" ", "");
    group.setAttribute("aria-label", `本机${name}速率 ${formatted === "—" ? "不可用" : formatted}`);
  }
  const hardware = [
    ["CPU", elements.systemCpu, elements.cpuUsage, elements.cpuTemperature, metrics?.cpuUsagePercent, metrics?.cpuTemperatureC],
    ["内存", elements.systemMemory, elements.memoryUsage, elements.memoryTemperature, metrics?.memoryUsagePercent, metrics?.memoryTemperatureC],
    ["显卡", elements.systemGpu, elements.gpuUsage, elements.gpuTemperature, metrics?.gpuUsagePercent, metrics?.gpuTemperatureC],
  ] as const;
  for (const [name, group, usageElement, temperatureElement, usage, temperature] of hardware) {
    const percent = formatUsage(usage ?? null);
    const degrees = formatTemperature(temperature ?? null);
    usageElement.textContent = percent;
    temperatureElement.textContent = degrees;
    group.setAttribute("aria-label", `${name}使用率 ${percent === "—" ? "不可用" : percent}，温度 ${degrees === "—" ? "不可用" : degrees}`);
  }
}

const statusLabels: Record<FeedStatus, { compact: string; full: string }> = {
  live: { compact: "LIVE", full: "实时行情" },
  partial: { compact: "PART", full: "部分行情可用" },
  connecting: { compact: "LINK", full: "正在连接行情" },
  reconnecting: { compact: "RETRY", full: "正在重新连接" },
  offline: { compact: "OFF", full: "行情离线" },
};

const sourceLabels: Record<string, string> = {
  Coinbase: "Coinbase",
  Kraken: "Kraken",
  Bitstamp: "Bitstamp",
  Bitfinex: "Bitfinex",
  "Bybit Perp": "Bybit-P",
  "Gate Perp": "Gate-P",
  "Coinbase REST": "REST",
  "Bybit REST": "BY-REST",
  "Gate REST": "GT-REST",
  OKX: "OKX",
  "OKX REST": "OK-REST",
  Bitget: "Bitget",
};

const sourceAbbreviations: Record<string, string> = {
  Coinbase: "CB",
  Kraken: "KR",
  Bitstamp: "BS",
  Bitfinex: "BFX",
  "Bybit Perp": "BY",
  "Gate Perp": "GT",
  "Coinbase REST": "REST",
  "Bybit REST": "BY-R",
  "Gate REST": "GT-R",
  OKX: "OKX",
  "OKX REST": "OK-R",
  Bitget: "BG",
};

const nativeManagementItemLimit = 4;
const isMac = /Mac/i.test(navigator.platform);

let selectedProducts: Product[] = loadWatchlist();
const flagMenu = createQuoteFlagMenu(
  document.querySelector<HTMLElement>("#quote-flag-menu")!,
  document.querySelector<HTMLElement>("#flag-status")!,
  isMac,
);
let quoteViews = new Map<string, QuoteView>();
const previousPrices = new Map<string, number>();
const priceAnimations = new Map<string, Animation>();
let latestState: PriceFeedState | null = null;
let pendingState: PriceFeedState | null = null;
let renderScheduled = false;
let lastRenderAt = 0;
let lastDataSecond: number | null = null;
let managementOpen = false;
let confirmingClear = false;
let catalogState: CatalogState = "idle";
let catalog: Product[] = [];
let catalogPartial = false;
let catalogRequest: Promise<Product[]> | null = null;
let backupSourceMappings: BackupSourceMappings = { bitstamp: null, bitfinex: null };
let catalogListings = searchableMarketListings(catalog, backupSourceMappings);
let backupSourceMappingState: CatalogState = "idle";
let backupSourceMappingRequest: Promise<BackupSourceMappings> | null = null;
let visibleSearchResults: Product[] = [];
let pendingLayout: MonitorLayout | null = null;
let fitOnNextQuoteLayout = false;
let layoutFrame: number | null = null;
let layoutQueue: Promise<unknown> = Promise.resolve();
let pendingResizeHeight: number | null = null;
let resizeFrame: number | null = null;
let resizeInFlight = false;
let resizeDrag: ResizeDragState | null = null;
let quoteDrag: QuoteDragState | null = null;
let quoteDrop: QuoteDropState | null = null;
let suppressQuoteActivation = false;

function prefersReducedMotion(): boolean {
  return typeof globalThis.matchMedia === "function"
    && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function tauriInvoke(command: "set_monitor_layout", args: MonitorLayout): Promise<unknown>;
function tauriInvoke(command: "resize_monitor_height", args: MonitorHeightRequest): Promise<unknown>;
function tauriInvoke(command: "show_chart_window", args: ChartWindowRequest): Promise<unknown>;
function tauriInvoke(command: "close_window" | "ensure_always_on_top"): Promise<unknown>;
function tauriInvoke(
  command: TauriCommand,
  args?: MonitorLayout | MonitorHeightRequest | ChartWindowRequest,
): Promise<unknown> {
  const tauri = (globalThis as TauriGlobal).__TAURI__;
  const invoke = tauri && tauri.core && tauri.core.invoke;
  if (!invoke) return Promise.resolve();
  return invoke(command, args).catch(() => undefined);
}

function updateQuoteOverflow(): void {
  const scrollable = !managementOpen
    && elements.quotes.scrollHeight > elements.quotes.clientHeight + 1;
  elements.quotes.classList.toggle("is-scrollable", scrollable);
  if (scrollable) {
    elements.quotes.tabIndex = 0;
    elements.quotes.setAttribute("aria-label", "自选品种实时价格，可用方向键滚动");
  } else {
    elements.quotes.removeAttribute("tabindex");
    elements.quotes.setAttribute("aria-label", "自选品种实时价格");
  }
}

function updateQuoteVisibility(): void {
  const empty = selectedProducts.length === 0;
  elements.monitor.classList.toggle("is-empty", empty);
  elements.quotes.hidden = managementOpen || empty;
  elements.emptyWatchlist.hidden = managementOpen || !empty;
  elements.resizeHandle.hidden = managementOpen || selectedProducts.length <= 4;
}

function scheduleMonitorHeight(): void {
  if (resizeFrame !== null || resizeInFlight || pendingResizeHeight === null) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = null;
    if (pendingResizeHeight === null) return;
    const height = pendingResizeHeight!;
    pendingResizeHeight = null;
    resizeInFlight = true;
    layoutQueue = layoutQueue
      .then(() => tauriInvoke("resize_monitor_height", {
        rowCount: selectedProducts.length,
        requestedHeight: height,
      }))
      .catch(() => undefined)
      .finally(() => {
        resizeInFlight = false;
        scheduleMonitorHeight();
      });
  });
}

function queueMonitorHeight(requestedHeight: number): void {
  pendingResizeHeight = Math.max(0, Math.round(requestedHeight));
  scheduleMonitorHeight();
}

function resizeHeightAt(clientY: number): number | null {
  if (!resizeDrag) return null;
  return resizeDrag.startHeight + clientY - resizeDrag.startClientY;
}

function clearResizeDrag(clearPending: boolean): void {
  resizeDrag = null;
  if (clearPending) pendingResizeHeight = null;
  elements.monitor.classList.remove("is-resizing");
}

function setMonitorLayout(itemCount: number): void {
  const requestedItemCount = Number.isFinite(itemCount) ? itemCount : selectedProducts.length;
  pendingLayout = {
    rowCount: selectedProducts.length,
    managementOpen,
    itemCount: Math.min(Math.max(0, Math.trunc(requestedItemCount)), nativeManagementItemLimit),
  };
  if (layoutFrame !== null) return;
  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = null;
    const requestedLayout = pendingLayout!;
    pendingLayout = null;
    // A catalog refresh or a quick return to management can replace the queued layout.
    // Keep the add request until a quote layout is actually sent.
    if (!requestedLayout.managementOpen && fitOnNextQuoteLayout) {
      requestedLayout.fitToContents = true;
      fitOnNextQuoteLayout = false;
    }
    layoutQueue = layoutQueue
      .then(() => tauriInvoke("set_monitor_layout", requestedLayout))
      .catch(() => undefined);
  });
}

function clearElement(element: Element): void {
  while (element.firstChild) element.removeChild(element.firstChild);
}

function clearQuoteDropIndicator(): void {
  if (!quoteDrop) return;
  quoteDrop.row.classList.remove("is-drop-before", "is-drop-after");
  quoteDrop = null;
}

function clearQuoteDrag(): void {
  clearQuoteDropIndicator();
  if (quoteDrag) quoteDrag.row.classList.remove("is-dragging");
  quoteDrag = null;
  elements.quotes.classList.remove("is-reordering");
  if (suppressQuoteActivation) {
    requestAnimationFrame(() => {
      suppressQuoteActivation = false;
    });
  }
}

function setQuoteDropIndicator(row: HTMLElement, placeAfter: boolean): void {
  if (quoteDrop?.row === row && quoteDrop.placeAfter === placeAfter) return;
  clearQuoteDropIndicator();
  row.classList.add(placeAfter ? "is-drop-after" : "is-drop-before");
  quoteDrop = { row, placeAfter };
}

function quoteRowFromEvent(event: Event): HTMLElement | null {
  if (!(event.target instanceof Element)) return null;
  const row = event.target.closest<HTMLElement>(".quote-row[data-product-id]");
  return row && elements.quotes.contains(row) ? row : null;
}

function reorderSelectedProduct(
  movingProductId: string,
  targetProductId: string,
  placeAfter: boolean,
): boolean {
  const previousOrder = selectedProducts.map(productKey).join("\u0000");
  const reordered = reorderWatchlist(
    selectedProducts,
    movingProductId,
    targetProductId,
    placeAfter,
  );
  if (reordered.map(productKey).join("\u0000") === previousOrder) return false;

  selectedProducts = saveWatchlist(reordered);
  rebuildQuoteRows();
  const position = selectedProducts.findIndex((entry) => productKey(entry) === movingProductId) + 1;
  const product = selectedProducts[position - 1];
  if (product && position > 0) {
    elements.reorderStatus.textContent = `已将 ${listingLabel(product)} 移至第 ${position} 项，共 ${selectedProducts.length} 项`;
  }
  return true;
}

function moveSelectedProductBy(movingProductId: string, offset: -1 | 1): void {
  const movingIndex = selectedProducts.findIndex((product) => productKey(product) === movingProductId);
  const targetIndex = movingIndex + offset;
  if (movingIndex < 0 || targetIndex < 0 || targetIndex >= selectedProducts.length) return;
  const targetProduct = selectedProducts[targetIndex];
  if (!reorderSelectedProduct(movingProductId, productKey(targetProduct), offset > 0)) return;
  requestAnimationFrame(() => quoteViews.get(movingProductId)?.row.focus());
}

function openProductChart(productId: string): void {
  const product = selectedProducts.find((entry) => productKey(entry) === productId);
  if (!product) return;
  const quote = latestState?.prices[productId];
  const marketSource = product.venue ?? quote?.marketSource ?? null;
  const selectionJson = serializeChartSelection(createChartSelection(product, marketSource));
  elements.reorderStatus.textContent = `正在打开 ${listingLabel(product)} K 线`;
  void tauriInvoke("show_chart_window", { selectionJson });
}

function updateMarketLabel(): void {
  const label = watchlistCurrencyLabel(selectedProducts);
  elements.marketLabel.textContent = label.text;
  elements.marketLabel.setAttribute("aria-label", label.description);
}

function rebuildQuoteRows(): void {
  const previousScrollTop = elements.quotes.scrollTop;
  flagMenu.close();
  clearQuoteDrag();
  updateMarketLabel();
  const activeIds = new Set(selectedProducts.map(productKey));
  for (const animation of priceAnimations.values()) {
    if (animation) animation.cancel();
  }
  priceAnimations.clear();
  for (const productId of previousPrices.keys()) {
    if (!activeIds.has(productId)) previousPrices.delete(productId);
  }

  clearElement(elements.quotes);
  quoteViews = new Map<string, QuoteView>();
  const fragment = document.createDocumentFragment();

  selectedProducts.forEach((product, index) => {
    const row = elements.quoteTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const asset = row.querySelector<HTMLElement>(".asset")!;
    const symbol = row.querySelector<HTMLElement>(".asset strong")!;
    const venue = row.querySelector<HTMLElement>(".quote-venue")!;
    const price = row.querySelector<HTMLSpanElement>(".price")!;
    const change = row.querySelector<HTMLSpanElement>(".change")!;
    row.dataset.productId = product.id;
    row.dataset.productKey = productKey(product);
    row.draggable = true;
    row.tabIndex = 0;
    row.setAttribute("aria-keyshortcuts", "Enter Space Alt+ArrowUp Alt+ArrowDown Alt+Enter Shift+F10 ContextMenu");
    const flagButton = row.querySelector<HTMLButtonElement>(".quote-flag")!;
    flagButton.id = `quote-flag-${index}`;
    row.setAttribute("aria-describedby", `${flagButton.id} reorder-instructions`);
    row.setAttribute("aria-posinset", String(index + 1));
    row.setAttribute("aria-setsize", String(selectedProducts.length));
    asset.prepend(createProductIcon(product));
    const view = { row, symbol, venue, price, change };
    updateQuoteIdentity(view, product, undefined);
    flagMenu.paintRow(row);
    quoteViews.set(productKey(product), view);
    fragment.appendChild(row);
  });

  elements.quotes.appendChild(fragment);
  elements.quotes.scrollTop = previousScrollTop;
  updateQuoteVisibility();
  requestAnimationFrame(updateQuoteOverflow);
  if (latestState) render(latestState);
  if (!managementOpen) void setMonitorLayout(selectedProducts.length);
}

function queueRender(state: PriceFeedState): void {
  pendingState = state;
  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(function drainFrame(frameTime: number) {
    if (frameTime - lastRenderAt < 33) {
      requestAnimationFrame(drainFrame);
      return;
    }
    renderScheduled = false;
    lastRenderAt = frameTime;
    latestState = pendingState!;
    pendingState = null;
    render(latestState);
  });
}

function compactSourceLabel(sources: string[]): string {
  if (sources.length === 0) return "—";
  if (sources.length === 1) return sourceLabels[sources[0]] || sources[0];
  const compact = sources.map((source) => sourceAbbreviations[source] || source);
  return compact.length === 2 ? compact.join("/") : `${compact[0]}+${compact.length - 1}`;
}

function render(state: PriceFeedState): void {
  if (selectedProducts.length === 0) {
    elements.liveDot.className = "live-dot";
    elements.statusText.textContent = "自选行情";
    elements.statusText.setAttribute("aria-label", "自选列表为空");
    return;
  }
  const status = statusLabels[state.status] ? state.status : "offline";
  const statusLabel = statusLabels[status];
  elements.liveDot.className = `live-dot is-${status}`;
  elements.statusText.textContent = statusLabel.compact;
  elements.statusText.setAttribute("aria-label", statusLabel.full);

  const sources = new Set<string>();
  for (const product of selectedProducts) {
    const quote = product.venueUnavailable ? null : state.prices[productKey(product)];
    renderQuote(product, quote);
    if (quote && quote.sourceLabel) sources.add(quote.sourceLabel);
  }

  const sourceList = Array.from(sources);
  elements.sourceLabel.textContent = compactSourceLabel(sourceList);
  elements.sourceLabel.setAttribute("aria-label", sourceList.length > 0
    ? sourceList.join(" / ")
    : "等待 Coinbase、Kraken、Bitstamp、Bitfinex、Bybit、Gate、OKX 或 Bitget 行情");

  const dataSecond = state.lastUpdateAt ? Math.floor(state.lastUpdateAt / 1_000) : null;
  if (dataSecond !== lastDataSecond) {
    lastDataSecond = dataSecond;
    renderUpdateTime(state.lastUpdateAt);
  }
}

function updateQuoteIdentity(view: QuoteView, product: Product, source: MarketSource | undefined): void {
  const exchange = product.venue ?? source;
  const venue = exchange ? marketSourceNames[exchange] : "";
  const venueLabel = product.venueUnavailable ? `${venue} · 已下架`
    : product.marketType === "cfd" ? `${venue} CFD 买一`
    : product.venue ? venue : venue ? `${venue} · 自动` : "自动";
  const symbol = productDisplaySymbol(product, exchange);
  if (view.venue.textContent === venueLabel && view.symbol.textContent === symbol) return;
  view.venue.textContent = venueLabel;
  setProductSymbol(view.symbol, symbol);
  view.row.setAttribute("aria-label", `${symbol}，${venueLabel}，${product.name}，`
    + `${productQuoteCurrency(product)} 计价${product.marketType === "cfd" ? "，买一价 bid1" : productMarketDescription(product) + "行情"}，按回车查看 K 线`);
}

function renderQuote(product: Product, quote: DisplayQuote | null | undefined): void {
  const key = productKey(product);
  const view = quoteViews.get(key);
  if (!view) return;
  updateQuoteIdentity(view, product, quote?.marketSource);

  if (!quote) {
    view.price.textContent = "—";
    view.price.setAttribute("aria-label", `${product.symbol} 价格尚不可用`);
    view.change.textContent = "—";
    view.change.className = "change neutral";
    view.change.setAttribute("aria-label", `${product.symbol} 当日涨跌尚不可用`);
    view.row.classList.add("is-stale");
    previousPrices.delete(key);
    return;
  }

  const previous = previousPrices.get(key) ?? null;
  const formattedPrice = formatQuotePrice(quote.price, productPriceDigits(product));
  view.price.textContent = formattedPrice;
  view.price.setAttribute(
    "aria-label",
    `${product.symbol} ${formattedPrice} ${productQuoteCurrency(product)}`,
  );
  view.row.classList.toggle("is-stale", quote.stale);

  if (quote.changeUtc === null) {
    view.change.textContent = "—";
    view.change.className = "change neutral";
    view.change.setAttribute("aria-label", `${product.symbol} 相对当天 00:00 UTC 的涨跌尚不可用`);
  } else {
    const direction = quote.changeUtc > 0 ? "up" : quote.changeUtc < 0 ? "down" : "neutral";
    const sign = quote.changeUtc > 0 ? "+" : quote.changeUtc < 0 ? "−" : "";
    const changeText = `${sign}${Math.abs(quote.changeUtc).toFixed(2)}%`;
    view.change.textContent = changeText;
    view.change.className = `change ${direction}`;
    view.change.setAttribute(
      "aria-label",
      `${product.symbol} 相对当天 00:00 UTC ${quote.changeUtc >= 0 ? "上涨" : "下跌"} ${Math.abs(quote.changeUtc).toFixed(2)}%`,
    );
  }

  if (previous !== null && quote.price !== previous && !prefersReducedMotion()) {
    const tickColor = quote.price > previous ? "#3dd49a" : "#f16b75";
    const previousAnimation = priceAnimations.get(key);
    if (previousAnimation) previousAnimation.cancel();
    if (typeof view.price.animate === "function") {
      priceAnimations.set(key, view.price.animate(
        [{ color: tickColor }, { color: "#f3f5f8" }],
        { duration: 200, easing: "ease-out" },
      ));
    }
  }
  previousPrices.set(key, quote.price);
}

function renderUpdateTime(lastUpdateAt: number | null): void {
  if (!lastUpdateAt) {
    elements.updateTime.textContent = "等待首笔行情";
    return;
  }

  const ageSeconds = Math.max(0, Math.floor((Date.now() - lastUpdateAt) / 1_000));
  const age = ageSeconds < 2 ? "刚刚" : `${ageSeconds} 秒前`;
  elements.updateTime.textContent = `行情最后更新于${age}`;
}

function announceManager(message: string): void {
  elements.managerStatus.textContent = message;
}

function managerCell(className: string, text: string): HTMLSpanElement {
  const cell = document.createElement("span");
  cell.className = className;
  cell.textContent = text;
  return cell;
}

function setProductSymbol(element: HTMLElement, symbol: string): void {
  const suffix = symbol.match(/(?:\/[A-Z]{3}|USDT|USD)(?:\.P)?$/)?.[0] ?? "";
  element.replaceChildren(managerCell("pair-base", symbol.slice(0, symbol.length - suffix.length)),
    managerCell("pair-suffix", suffix));
}

function listingLabel(product: Product): string {
  return `${productDisplaySymbol(product)} · ${product.venue ? marketSourceNames[product.venue] : "自动"}`;
}

function populateManagerRow(row: HTMLElement, product: Product): void {
  row.className = "manager-row";
  row.dataset.productKey = productKey(product);
  const details = managerCell("manager-details", "");
  const symbol = managerCell("manager-symbol", "");
  setProductSymbol(symbol, productDisplaySymbol(product));
  const description = product.name.split(" · ")[0] || product.symbol;
  const market = product.marketType === "cfd" ? product.name : `${description} · ${productMarketDescription(product)}`;
  details.append(symbol, managerCell("manager-name", market));
  row.append(createProductIcon(product), details,
    managerCell("manager-venue", product.marketType === "cfd" ? "Bitget 买一"
      : product.venue ? marketSourceNames[product.venue] : "自动"));
}

function renderSelectedProduct(product: Product, index: number): void {
  const row = document.createElement("div");
  populateManagerRow(row, product);

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "manager-remove";
  remove.setAttribute("aria-label", `删除 ${listingLabel(product)}`);
  remove.textContent = "×";
  remove.addEventListener("click", () => removeProduct(productKey(product), index));
  row.appendChild(remove);
  elements.managerList.appendChild(row);
}

function renderSearchProduct(product: Product): void {
  const selectedIndex = selectedProducts.findIndex((entry) => productKey(entry) === productKey(product));
  if (selectedIndex >= 0) {
    renderSelectedProduct(selectedProducts[selectedIndex], selectedIndex);
    return;
  }

  const row = document.createElement("button");
  row.type = "button";
  populateManagerRow(row, product);
  row.setAttribute("aria-label", `添加 ${listingLabel(product)}，${product.name}，${productQuoteCurrency(product)} ${productMarketDescription(product)}`);

  const action = managerCell("manager-action", "+");
  action.setAttribute("aria-hidden", "true");
  row.appendChild(action);
  row.addEventListener("click", () => addProduct(product));
  elements.managerList.appendChild(row);
}

function renderManagerMessage(message: string, retry: boolean): void {
  const row = document.createElement("p");
  row.className = "manager-message";
  row.appendChild(document.createTextNode(message));
  if (retry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "manager-retry";
    button.setAttribute("aria-label", "重新加载交易所目录");
    button.textContent = "↻";
    button.addEventListener("click", () => void ensureCatalog(true));
    row.appendChild(button);
  }
  elements.managerList.appendChild(row);
}

function renderManager(): void {
  if (!managementOpen) return;
  clearElement(elements.managerList);
  visibleSearchResults = [];
  const query = elements.search.value.trim();
  elements.clearWatchlist.hidden = confirmingClear || !!query || selectedProducts.length < 2;
  elements.clearConfirmation.hidden = !confirmingClear;
  elements.managerList.hidden = confirmingClear;

  if (confirmingClear) {
    elements.clearPrompt.textContent = `移除全部 ${selectedProducts.length} 项自选？`;
    setMonitorLayout(1);
    return;
  }

  if (!query) {
    if (!selectedProducts.length) renderManagerMessage("暂无自选，搜索后即可添加", false);
    selectedProducts.forEach(renderSelectedProduct);
    setMonitorLayout(elements.managerList.childElementCount);
    return;
  }

  const limit = isForexSearch(query) ? catalogListings.length : 24;
  visibleSearchResults = searchProducts(catalogListings, query, limit);
  // Keep the original automatic USD rows available after removal, alongside venue listings.
  const removedDefaults = DEFAULT_PRODUCTS.filter(product => !quoteViews.has(product.id));
  visibleSearchResults.push(...searchProducts(removedDefaults, query, 24 - visibleSearchResults.length));
  visibleSearchResults.forEach(renderSearchProduct);
  if (catalogState === "idle" || catalogState === "loading") renderManagerMessage("正在加载交易所目录…", false);
  else if (catalogState === "error") renderManagerMessage("交易所目录加载失败", true);
  else if (catalogPartial) renderManagerMessage("部分交易所目录暂不可用", true);
  else if (visibleSearchResults.length === 0) renderManagerMessage("没有匹配的行情品种", false);
  void setMonitorLayout(elements.managerList.childElementCount);
}

async function ensureCatalog(force: boolean): Promise<Product[]> {
  if (catalogRequest) return catalogRequest;
  if (catalogState === "ready" && !force) return catalog;
  void ensureBackupSourceMappings(force);
  catalogState = "loading";
  renderManager();

  const fetchImpl = typeof globalThis.fetch === "function"
    ? globalThis.fetch.bind(globalThis)
    : null;
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const catalogFetch = fetchProductCatalogSnapshot(fetchImpl
    ? (url, options) => fetchImpl(url, { ...options, signal: controller.signal })
    : null);
  const deadline = new Promise<never>((resolve, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new Error("catalog request timed out"));
    }, 8_000);
  });
  catalogRequest = Promise.race([catalogFetch, deadline])
    .then((snapshot) => {
      const products = snapshot.products;
      if (products.length === 0) throw new Error("catalog is empty");
      catalog = applyBackupSourceMappings(products, backupSourceMappings);
      catalogListings = searchableMarketListings(catalog, backupSourceMappings);
      catalogPartial = Object.values(snapshot.availability).some((available) => !available);
      catalogState = "ready";
      const enriched = refreshProductsFromCatalog(selectedProducts, {
        ...snapshot,
        products: catalog,
      });
      const displayChanged = enriched.some((product, index) => (
        product.name !== selectedProducts[index].name
        || productDisplaySymbol(product) !== productDisplaySymbol(selectedProducts[index])
        || productQuoteCurrency(product) !== productQuoteCurrency(selectedProducts[index])
      ));
      const sourceCoverageBefore = sourceCoverageSignature(selectedProducts);
      selectedProducts = applyBackupSourceMappings(
        saveWatchlist(enriched),
        backupSourceMappings,
      );
      if (sourceCoverageSignature(selectedProducts) !== sourceCoverageBefore) {
        feed.setProducts(selectedProducts);
      }
      if (displayChanged) rebuildQuoteRows();
      renderManager();
      return catalog;
    })
    .catch(() => {
      catalog = [];
      catalogListings = searchableMarketListings(catalog, backupSourceMappings);
      catalogState = "error";
      renderManager();
      return [];
    })
    .finally(() => {
      clearTimeout(timeout!);
      controller.abort();
      catalogRequest = null;
    });
  return catalogRequest;
}

function backupCoverageSignature(products: Product[]): string {
  return products.map((product) => (
    `${productKey(product)}\u0000${product.bitstampSymbol || ""}\u0000${product.bitfinexSymbol || ""}`
  )).join("\u0001");
}

function sourceCoverageSignature(products: Product[]): string {
  return products.map((product) => (
    `${productKey(product)}\u0000${product.venueUnavailable === true}\u0000${product.krakenSymbol || ""}\u0000${product.bitstampSymbol || ""}`
      + `\u0000${product.bitfinexSymbol || ""}\u0000${product.bybitSymbol || ""}`
      + `\u0000${product.gateSymbol || ""}\u0000${product.okxSymbol || ""}\u0000${product.bitgetSymbol || ""}`
  )).join("\u0001");
}

async function ensureBackupSourceMappings(force: boolean): Promise<BackupSourceMappings> {
  if (backupSourceMappingRequest) return backupSourceMappingRequest;
  if (backupSourceMappingState === "ready" && !force) return backupSourceMappings;

  const fetchImpl = typeof globalThis.fetch === "function"
    ? globalThis.fetch.bind(globalThis)
    : null;
  if (!fetchImpl) return backupSourceMappings;

  backupSourceMappingState = "loading";
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const mappingFetch = fetchBackupSourceMappings((url, options) => (
    fetchImpl(url, { ...options, signal: controller.signal })
  ));
  const deadline = new Promise<never>((resolve, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new Error("backup source directory request timed out"));
    }, 8_000);
  });

  backupSourceMappingRequest = Promise.race([mappingFetch, deadline])
    .then((mappings) => {
      if (!(mappings.bitstamp instanceof Map) && !(mappings.bitfinex instanceof Map)) {
        throw new Error("backup source directories are unavailable");
      }
      const before = backupCoverageSignature(selectedProducts);
      backupSourceMappings = {
        bitstamp: mappings.bitstamp instanceof Map
          ? mappings.bitstamp
          : backupSourceMappings.bitstamp,
        bitfinex: mappings.bitfinex instanceof Map
          ? mappings.bitfinex
          : backupSourceMappings.bitfinex,
      };
      selectedProducts = applyBackupSourceMappings(
        saveWatchlist(applyBackupSourceMappings(selectedProducts, backupSourceMappings)),
        backupSourceMappings,
      );
      if (catalogState === "ready") {
        catalog = applyBackupSourceMappings(catalog, backupSourceMappings);
      }
      catalogListings = searchableMarketListings(catalog, backupSourceMappings);
      backupSourceMappingState = "ready";
      if (backupCoverageSignature(selectedProducts) !== before) {
        feed.setProducts(selectedProducts);
      }
      renderManager();
      return backupSourceMappings;
    })
    .catch(() => {
      backupSourceMappingState = "error";
      return backupSourceMappings;
    })
    .finally(() => {
      clearTimeout(timeout!);
      backupSourceMappingRequest = null;
    });
  return backupSourceMappingRequest;
}

function openManager(): void {
  flagMenu.close();
  clearQuoteDrag();
  clearResizeDrag(true);
  managementOpen = true;
  elements.monitor.classList.add("is-managing");
  elements.systemMetrics.hidden = true;
  updateQuoteVisibility();
  elements.manager.hidden = false;
  updateQuoteOverflow();
  elements.watchlistButton.classList.add("is-open");
  elements.watchlistButton.setAttribute("aria-expanded", "true");
  elements.watchlistButton.setAttribute("aria-label", "返回价格列表");
  elements.search.value = "";
  renderManager();
  void ensureCatalog(false);
  requestAnimationFrame(() => {
    if (managementOpen && !elements.manager.hidden) elements.search.focus();
  });
}

function closeManager(restoreFocus: boolean): void {
  if (!managementOpen) return;
  managementOpen = false;
  confirmingClear = false;
  elements.monitor.classList.remove("is-managing");
  elements.systemMetrics.hidden = false;
  updateQuoteVisibility();
  elements.manager.hidden = true;
  elements.watchlistButton.classList.remove("is-open");
  elements.watchlistButton.setAttribute("aria-expanded", "false");
  elements.watchlistButton.setAttribute("aria-label", "添加或管理自选品种");
  elements.search.value = "";
  clearElement(elements.managerList);
  void setMonitorLayout(selectedProducts.length);
  requestAnimationFrame(updateQuoteOverflow);
  if (restoreFocus) elements.watchlistButton.focus();
}

function updateSelection(products: Product[]): void {
  selectedProducts = applyBackupSourceMappings(saveWatchlist(products), backupSourceMappings);
  feed.setProducts(selectedProducts);
  rebuildQuoteRows();
}

function addProduct(product: Product): void {
  if (selectedProducts.some((entry) => productKey(entry) === productKey(product))) return;
  updateSelection(selectedProducts.concat([product]));
  fitOnNextQuoteLayout = true;
  announceManager(`已添加 ${listingLabel(product)}`);
  closeManager(true);
}

function removeProduct(productId: string, previousIndex: number): void {
  const product = selectedProducts.find((entry) => productKey(entry) === productId);
  if (!product) return;
  updateSelection(selectedProducts.filter((entry) => productKey(entry) !== productId));
  announceManager(`已删除 ${listingLabel(product)}`);
  renderManager();
  requestAnimationFrame(() => {
    if (!managementOpen || elements.manager.hidden) return;
    const buttons = elements.managerList.querySelectorAll<HTMLButtonElement>(".manager-remove");
    if (buttons.length > 0) {
      const targetIndex = Math.min(previousIndex, buttons.length - 1);
      if (buttons[targetIndex].isConnected) buttons[targetIndex].focus();
    } else {
      elements.search.focus();
    }
  });
}

elements.emptyWatchlist.addEventListener("click", openManager);
elements.watchlistButton.addEventListener("click", () => {
  if (managementOpen) closeManager(true);
  else openManager();
});

elements.clearWatchlist.addEventListener("click", () => {
  confirmingClear = true;
  renderManager();
  elements.cancelClear.focus();
});

function cancelClear(): void {
  confirmingClear = false;
  renderManager();
  elements.clearWatchlist.focus();
}

elements.cancelClear.addEventListener("click", cancelClear);
elements.confirmClear.addEventListener("click", () => {
  if (!managementOpen || !confirmingClear) return;
  confirmingClear = false;
  updateSelection([]);
  announceManager("已清空自选列表");
  renderManager();
  elements.search.focus();
});

elements.search.addEventListener("input", () => {
  confirmingClear = false;
  renderManager();
});
elements.search.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && elements.search.value.trim()) {
    const firstAvailable = visibleSearchResults.find((product) => (
      !selectedProducts.some((entry) => productKey(entry) === productKey(product))
    ));
    if (firstAvailable) {
      event.preventDefault();
      addProduct(firstAvailable);
    }
  }
});

elements.manager.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    if (confirmingClear) cancelClear();
    else closeManager(true);
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

  const targets = [
    elements.search,
    ...Array.from(elements.manager.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"))
      .filter(button => button.getClientRects().length > 0),
  ] as HTMLElement[];
  const currentIndex = targets.indexOf(document.activeElement as HTMLElement);
  if (currentIndex < 0) return;
  const step = event.key === "ArrowDown" ? 1 : -1;
  const nextIndex = Math.min(Math.max(0, currentIndex + step), targets.length - 1);
  if (nextIndex !== currentIndex) {
    event.preventDefault();
    targets[nextIndex].focus();
  }
});

elements.quotes.addEventListener("dragstart", (event) => {
  flagMenu.close();
  const row = quoteRowFromEvent(event);
  const productId = row?.dataset.productKey;
  if (!row || !productId || managementOpen) {
    event.preventDefault();
    return;
  }
  suppressQuoteActivation = true;
  quoteDrag = { productId, row };
  elements.quotes.classList.add("is-reordering");
  row.classList.add("is-dragging");
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", productId);
  }
});

elements.quotes.addEventListener("dragover", (event) => {
  if (!quoteDrag) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";

  const row = quoteRowFromEvent(event);
  if (!row || row.dataset.productKey === quoteDrag.productId) {
    clearQuoteDropIndicator();
  } else {
    const bounds = row.getBoundingClientRect();
    setQuoteDropIndicator(row, event.clientY >= bounds.top + bounds.height / 2);
  }

  const bounds = elements.quotes.getBoundingClientRect();
  const edge = Math.min(28, bounds.height / 3);
  if (event.clientY < bounds.top + edge) elements.quotes.scrollTop -= 16;
  else if (event.clientY > bounds.bottom - edge) elements.quotes.scrollTop += 16;
});

elements.quotes.addEventListener("dragleave", (event) => {
  const row = quoteRowFromEvent(event);
  if (!row || quoteDrop?.row !== row) return;
  if (event.relatedTarget instanceof Node && row.contains(event.relatedTarget)) return;
  clearQuoteDropIndicator();
});

elements.quotes.addEventListener("drop", (event) => {
  if (!quoteDrag) return;
  event.preventDefault();
  event.stopPropagation();
  const row = quoteRowFromEvent(event);
  const targetProductId = row?.dataset.productKey;
  const movingProductId = quoteDrag.productId;
  if (!row || !targetProductId || targetProductId === movingProductId) {
    clearQuoteDrag();
    return;
  }
  const placeAfter = quoteDrop?.row === row
    ? quoteDrop.placeAfter
    : event.clientY >= row.getBoundingClientRect().top + row.offsetHeight / 2;
  clearQuoteDrag();
  if (reorderSelectedProduct(movingProductId, targetProductId, placeAfter)) {
    requestAnimationFrame(() => quoteViews.get(movingProductId)?.row.focus());
  }
});

elements.quotes.addEventListener("dragend", () => {
  clearQuoteDrag();
});

elements.quotes.addEventListener("contextmenu", (event) => {
  const row = quoteRowFromEvent(event);
  if (!row || quoteDrag || managementOpen) return;
  event.preventDefault();
  const point = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined;
  flagMenu.open(row, point);
});
elements.quotes.addEventListener("scroll", () => flagMenu.close());

elements.quotes.addEventListener("click", (event) => {
  if (event.button !== 0 || (isMac && event.ctrlKey) || suppressQuoteActivation || quoteDrag || managementOpen) return;
  const row = quoteRowFromEvent(event);
  if (row && event.target instanceof Element && event.target.closest(".quote-flag")) {
    flagMenu.toggle(row);
    row.focus({ preventScroll: true });
    return;
  }
  const productId = row?.dataset.productKey;
  if (productId) openProductChart(productId);
});

elements.quotes.addEventListener("keydown", (event) => {
  const row = quoteRowFromEvent(event);
  const productId = row?.dataset.productKey;
  if (row && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
    event.preventDefault();
    if (!event.repeat) flagMenu.open(row);
    return;
  }
  if (row && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === "Enter") {
    event.preventDefault();
    if (!event.repeat) flagMenu.toggle(row);
    return;
  }
  if (
    productId
    && event.altKey
    && (event.key === "ArrowDown" || event.key === "ArrowUp")
  ) {
    event.preventDefault();
    event.stopPropagation();
    moveSelectedProductBy(productId, event.key === "ArrowDown" ? 1 : -1);
    return;
  }
  if (productId && !event.altKey && (event.key === "Enter" || event.key === " ")) {
    if (event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    if (!event.repeat) openProductChart(productId);
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  elements.quotes.scrollTop += event.key === "ArrowDown" ? 33 : -33;
});

document.addEventListener("dragover", (event) => {
  if (!quoteDrag) event.preventDefault();
});

document.addEventListener("drop", (event) => {
  if (!quoteDrag) {
    event.preventDefault();
    return;
  }
  if (!(event.target instanceof Node) || !elements.quotes.contains(event.target)) {
    event.preventDefault();
    clearQuoteDrag();
  }
});

function beginResizeDrag(clientY: number, pointerId: number | null): void {
  resizeDrag = {
    startHeight: globalThis.innerHeight,
    startClientY: clientY,
    pointerId,
  };
  elements.monitor.classList.add("is-resizing");
}

if ("PointerEvent" in globalThis) {
  elements.resizeHandle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary || managementOpen || selectedProducts.length <= 4) {
      return;
    }
    event.preventDefault();
    beginResizeDrag(event.clientY, event.pointerId);
    elements.resizeHandle.setPointerCapture(event.pointerId);
  });

  elements.resizeHandle.addEventListener("pointermove", (event) => {
    if (!resizeDrag || resizeDrag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const height = resizeHeightAt(event.clientY);
    if (height !== null) queueMonitorHeight(height);
  });

  elements.resizeHandle.addEventListener("pointerup", (event) => {
    if (!resizeDrag || resizeDrag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const height = resizeHeightAt(event.clientY);
    if (height !== null) queueMonitorHeight(height);
    if (elements.resizeHandle.hasPointerCapture(event.pointerId)) {
      elements.resizeHandle.releasePointerCapture(event.pointerId);
    }
    clearResizeDrag(false);
  });

  elements.resizeHandle.addEventListener("pointercancel", () => clearResizeDrag(false));
  elements.resizeHandle.addEventListener("lostpointercapture", (event) => {
    if (resizeDrag?.pointerId === event.pointerId) clearResizeDrag(false);
  });
} else {
  elements.resizeHandle.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || managementOpen || selectedProducts.length <= 4) return;
    event.preventDefault();
    beginResizeDrag(event.clientY, null);
  });

  globalThis.addEventListener("mousemove", (event) => {
    if (!resizeDrag) return;
    if ((event.buttons & 1) === 0) {
      clearResizeDrag(false);
      return;
    }
    event.preventDefault();
    const height = resizeHeightAt(event.clientY);
    if (height !== null) queueMonitorHeight(height);
  });

  globalThis.addEventListener("mouseup", (event) => {
    if (!resizeDrag || event.button !== 0) return;
    event.preventDefault();
    const height = resizeHeightAt(event.clientY);
    if (height !== null) queueMonitorHeight(height);
    clearResizeDrag(false);
  });
}

elements.resizeHandle.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  queueMonitorHeight(globalThis.innerHeight + (event.key === "ArrowDown" ? 33 : -33));
});

globalThis.addEventListener("blur", () => {
  flagMenu.close();
  clearQuoteDrag();
  clearResizeDrag(false);
});

globalThis.addEventListener("resize", () => {
  flagMenu.close(true);
  updateQuoteOverflow();
});

elements.close.addEventListener("click", () => {
  closeManager(false);
  void tauriInvoke("close_window");
});

rebuildQuoteRows();
const feed = new PriceFeed({ products: selectedProducts });
feed.subscribe(queueRender);
feed.start();
if (selectedProducts.length) void ensureBackupSourceMappings(false);

const systemMetricsPoller = new SystemMetricsPoller({
  read: async () => {
    const invoke = (globalThis as TauriGlobal).__TAURI__?.core?.invoke;
    return invoke ? invoke("get_system_metrics") : null;
  },
  onChange: renderSystemMetrics,
});
const syncInvoke = (globalThis as TauriGlobal).__TAURI__?.core?.invoke;
if (syncInvoke) startDrawingSyncWorker(syncInvoke);
void systemMetricsPoller.refresh();
const systemMetricsTimer = setInterval(() => {
  if (document.visibilityState === "visible") void systemMetricsPoller.refresh();
}, SYSTEM_METRICS_INTERVAL_MS);

globalThis.addEventListener("online", () => {
  feed.reconnectAll();
  if (selectedProducts.length || managementOpen) void ensureBackupSourceMappings(true);
});
globalThis.addEventListener("offline", () => queueRender(feed.getState()));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void systemMetricsPoller.refresh();
    feed.reconnectAll();
  } else {
    flagMenu.close();
    clearQuoteDrag();
    closeManager(false);
  }
});
function stopSystemMetrics(): void {
  clearInterval(systemMetricsTimer);
  systemMetricsPoller.dispose();
}

globalThis.addEventListener("beforeunload", () => {
  stopSystemMetrics();
  feed.stop();
}, { once: true });
globalThis.addEventListener("pagehide", (event) => {
  if (!event.persisted) stopSystemMetrics();
});

setInterval(() => {
  if (latestState) renderUpdateTime(latestState.lastUpdateAt);
}, 1_000);

setInterval(() => {
  void tauriInvoke("ensure_always_on_top");
}, 10_000);
