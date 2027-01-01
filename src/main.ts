import { PriceFeed } from "./price-feed.js";
import { startDrawingSyncWorker } from "./drawing-sync-worker.js";
import { createQuoteFlagMenu, type WatchMenuAction } from "./quote-flag-menu.js";
import {
  addSection, insertWatchProduct, loadWatchRows, rowKey, saveWatchRows,
  visibleWatchRows, type WatchRow, type WatchSection,
} from "./watchlist-sections.js";
import { editSectionName } from "./watchlist-section-view.js";
import { createChartSelection, serializeChartSelection } from "./chart-selection.js";
import { serveChartWatchlist } from "./chart-watch-source.js";
import { SYSTEM_METRICS_INTERVAL_MS } from "./system-metrics.js";
import { loadWatchlist, productKey, saveWatchlist, type Product } from "./watchlist.js";
import { clearElement, getMonitorElements, listingLabel } from "./monitor-elements.js";
import { bindMonitorWindow, getTauriInvoke, tauriInvoke } from "./monitor-window.js";
import { createSystemMetricsPoller, startWatchlistClock } from "./monitor-status.js";
import { bindQuoteInteractions, watchKey } from "./monitor-interactions.js";
import { createQuoteRenderer } from "./monitor-quotes.js";
import { createMonitorCatalog } from "./monitor-catalog.js";
import { renderManagerList } from "./monitor-manager.js";

const elements = getMonitorElements();
const isMac = /Mac/i.test(navigator.platform);

let selectedProducts: Product[] = loadWatchlist();
let watchRows = loadWatchRows(selectedProducts.map(productKey));
let additionAnchor: string | null = null;
let managementOpen = false;
let confirmingClear = false;
let visibleSearchResults: Product[] = [];

const flagMenu = createQuoteFlagMenu(elements.flagMenu, elements.flagStatus, isMac, handleWatchMenu);
const isManagementOpen = () => managementOpen;
const getSelectedProducts = () => selectedProducts;
const quotes = createQuoteRenderer(elements, getSelectedProducts, isManagementOpen, flagMenu.paintRow);
const {
  sectionViews, focusWatchRow, queueRender, updateQuoteVisibility, updateQuoteOverflow,
} = quotes;
const catalog = createMonitorCatalog({
  getSelectedProducts,
  replaceProducts: products => { selectedProducts = products; },
  updateFeed: products => feed.setProducts(products),
  rebuildQuoteRows,
  renderManager,
});
const { ensureCatalog, ensureBackupSourceMappings } = catalog;

// Only the display order changes here. Hidden rows stay subscribed and keep their flags.
function applyWatchRows(next: WatchRow[], focusKey: string | undefined, fit = false): void {
  const products = new Map(selectedProducts.map(product => [productKey(product), product]));
  const reordered = next.filter((row): row is string => typeof row === "string").map(key => products.get(key)!);
  if (reordered.some((product, index) => product !== selectedProducts[index])) {
    selectedProducts = saveWatchlist(reordered);
  }
  watchRows = next;
  saveWatchRows(watchRows);
  const wasVisible = quotes.visibleCount;
  rebuildQuoteRows();
  if (fit || quotes.visibleCount > wasVisible) fitNextQuoteLayout();
  focusWatchRow(focusKey);
}

function reorderSelectedProduct(next: WatchRow[], movingKey: string): void {
  if (next.every((row, index) => row === watchRows[index])) return;
  applyWatchRows(next, movingKey);
  const visible = visibleWatchRows(next);
  const position = visible.findIndex(row => rowKey(row) === movingKey);
  const row = visible[position];
  if (row) {
    const name = typeof row === "string" ? listingLabel(selectedProducts.find(p => productKey(p) === row)!) : row.name;
    elements.reorderStatus.textContent = `已将 ${name} 移至第 ${position + 1} 项，共 ${visible.length} 项`;
  }
}

function findSection(key: string): WatchSection | undefined {
  return watchRows.find((row): row is WatchSection => typeof row !== "string" && row.id === key);
}

function toggleSection(key: string, collapse?: boolean): void {
  const section = findSection(key);
  if (!section || section.collapsed === collapse) return;
  const updated = { ...section, collapsed: !section.collapsed };
  applyWatchRows(watchRows.map(row => row === section ? updated : row), key);
  elements.reorderStatus.textContent = `已${updated.collapsed ? "折叠" : "展开"} ${section.name}`;
}

function renameSection(key: string): void {
  const section = findSection(key);
  const header = sectionViews.get(key);
  if (!section || !header) return;
  editSectionName(header, section, name => {
    watchRows = watchRows.map(row => row === section ? { ...section, name } : row);
    saveWatchRows(watchRows);
    elements.reorderStatus.textContent = `板块已重命名为 ${name}`;
  });
}

function deleteSection(key: string): void {
  const section = findSection(key);
  if (!section) return;
  const index = watchRows.indexOf(section);
  const next = watchRows.filter(row => row !== section);
  // Deleting a divider should leave its symbols visible even below a folded group.
  if (typeof next[index] === "string") {
    for (let i = index - 1; i >= 0; i--) {
      const previous = next[i];
      if (typeof previous === "string") continue;
      if (previous.collapsed) next[i] = { ...previous, collapsed: false };
      break;
    }
  }
  const focus = next[index] ?? visibleWatchRows(next).pop();
  applyWatchRows(next, focus && rowKey(focus));
  elements.reorderStatus.textContent = `已删除板块 ${section.name}，保留全部品种`;
}

function handleWatchMenu(action: WatchMenuAction, owner: HTMLElement): void {
  const key = watchKey(owner);
  if (action === "add-symbol") {
    additionAnchor = key ?? null;
    openManager();
  } else if (action === "add-section") {
    const next = addSection(watchRows, key ?? null);
    const added = next.find((row): row is WatchSection => typeof row !== "string" && !sectionViews.has(row.id));
    if (!added) return;
    applyWatchRows(next, added.id, true);
    elements.reorderStatus.textContent = `已添加 ${added.name}，双击或按 F2 重命名`;
  } else if (key && action === "rename") {
    renameSection(key);
  } else if (key && action === "delete-section") {
    deleteSection(key);
  }
}

function openProductChart(productId: string): void {
  const product = selectedProducts.find((entry) => productKey(entry) === productId);
  if (!product) return;
  const quote = quotes.latestState?.prices[productId];
  const marketSource = product.venue ?? quote?.marketSource ?? null;
  const selectionJson = serializeChartSelection(createChartSelection(product, marketSource));
  elements.reorderStatus.textContent = `正在打开 ${listingLabel(product)} K 线`;
  void tauriInvoke("show_chart_window", { selectionJson });
}

function rebuildQuoteRows(): void {
  const previousScrollTop = elements.quotes.scrollTop;
  flagMenu.close();
  clearQuoteDrag();
  quotes.rebuildRows(watchRows, previousScrollTop);
  if (!managementOpen) setMonitorLayout();
}

function announceManager(message: string): void {
  elements.managerStatus.textContent = message;
}

function renderManager(): void {
  if (!managementOpen) return;
  visibleSearchResults = renderManagerList(
    elements,
    { selectedProducts, watchRows, confirmingClear, hasSections: sectionViews.size > 0 },
    catalog,
    { addProduct, removeProduct, ensureCatalog },
  );
}

const defaultSearchPlaceholder = elements.search.placeholder;

function openManager(): void {
  flagMenu.close();
  clearQuoteDrag();
  clearResizeDrag(true);
  managementOpen = true;
  setMonitorLayout();
  elements.monitor.classList.add("is-managing");
  elements.systemMetrics.hidden = true;
  updateQuoteVisibility();
  elements.manager.hidden = false;
  updateQuoteOverflow();
  elements.watchlistButton.classList.add("is-open");
  elements.watchlistButton.setAttribute("aria-expanded", "true");
  elements.watchlistButton.setAttribute("aria-label", "返回价格列表");
  const destination = additionAnchor && findSection(additionAnchor);
  elements.search.placeholder = destination ? `添加到「${destination.name}」` : defaultSearchPlaceholder;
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
  additionAnchor = null;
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
  setMonitorLayout();
  requestAnimationFrame(updateQuoteOverflow);
  if (restoreFocus) elements.watchlistButton.focus();
}

function updateSelection(products: Product[]): void {
  selectedProducts = catalog.persistProducts(products);
  saveWatchRows(watchRows);
  feed.setProducts(selectedProducts);
  rebuildQuoteRows();
}

function addProduct(product: Product): void {
  const key = productKey(product);
  if (selectedProducts.some(entry => productKey(entry) === key)) return;
  watchRows = insertWatchProduct(watchRows, key, additionAnchor);
  const next = selectedProducts.slice();
  const index = watchRows.filter(row => typeof row === "string").indexOf(key);
  next.splice(index, 0, product);
  updateSelection(next);
  fitNextQuoteLayout();
  announceManager(`已添加 ${listingLabel(product)}`);
  closeManager(true);
  focusWatchRow(key);
}

function removeProduct(productId: string, previousIndex?: number): void {
  const product = selectedProducts.find((entry) => productKey(entry) === productId);
  if (!product) return;
  let neighbor: WatchRow | undefined;
  if (previousIndex === undefined) {
    const visible = visibleWatchRows(watchRows);
    const index = visible.indexOf(productId);
    neighbor = visible[index + 1] ?? visible[index - 1];
  }
  watchRows = watchRows.filter(row => row !== productId);
  if (additionAnchor === productId) additionAnchor = null;
  updateSelection(selectedProducts.filter((entry) => productKey(entry) !== productId));
  const message = `已删除 ${listingLabel(product)}`;
  if (previousIndex === undefined) {
    elements.reorderStatus.textContent = message;
    focusWatchRow(selectedProducts.length && neighbor ? rowKey(neighbor) : undefined);
    return;
  }
  announceManager(message);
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
  watchRows = [];
  additionAnchor = null;
  elements.search.placeholder = defaultSearchPlaceholder;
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

const { clearQuoteDrag } = bindQuoteInteractions(elements, {
  flagMenu, isMac, isManagementOpen, getWatchRows: () => watchRows, reorderSelectedProduct,
  renameSection, toggleSection, handleWatchMenu, removeProduct, openProductChart,
});
const { clearResizeDrag, setMonitorLayout, fitNextQuoteLayout } = bindMonitorWindow(
  elements, isManagementOpen, quotes.quoteLayout,
);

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
serveChartWatchlist(getSelectedProducts, () => feed.getState());
feed.subscribe(queueRender);
feed.start();
if (selectedProducts.length) void ensureBackupSourceMappings(false);

const systemMetricsPoller = createSystemMetricsPoller(elements);
const syncInvoke = getTauriInvoke();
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

startWatchlistClock(elements, quotes.refreshQuoteTime);

setInterval(() => {
  void tauriInvoke("ensure_always_on_top");
}, 10_000);
