import { marketSourceNames, productDisplaySymbol } from "./product-labels.js";
import type { Product } from "./product-model.js";

export function getMonitorElements() {
  return {
    monitor: document.querySelector<HTMLElement>(".monitor")!,
    liveDot: document.querySelector<HTMLSpanElement>("#live-dot")!,
    statusText: document.querySelector<HTMLSpanElement>("#status-text")!,
    watchlistClock: document.querySelector<HTMLTimeElement>("#watchlist-clock")!,
    watchlistDate: document.querySelector<HTMLTimeElement>("#watchlist-date")!,
    usSession: document.querySelector<HTMLSpanElement>("#us-session")!,
    usSessionHint: document.querySelector<HTMLSpanElement>("#us-session-hint")!,
    updateTime: document.querySelector<HTMLSpanElement>("#update-time")!,
    watchlistButton: document.querySelector<HTMLButtonElement>("#watchlist-button")!,
    close: document.querySelector<HTMLButtonElement>("#close-button")!,
    flagMenu: document.querySelector<HTMLElement>("#quote-flag-menu")!,
    flagStatus: document.querySelector<HTMLElement>("#flag-status")!,
    quotes: document.querySelector<HTMLElement>("#quotes")!,
    emptyWatchlist: document.querySelector<HTMLButtonElement>("#empty-watchlist")!,
    quoteTemplate: document.querySelector<HTMLTemplateElement>("#quote-row-template")!,
    sectionTemplate: document.querySelector<HTMLTemplateElement>("#watch-section-template")!,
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
    systemCpuFan: document.querySelector<HTMLElement>("#system-cpu-fan")!,
    cpuFanRpm: document.querySelector<HTMLElement>("#cpu-fan-rpm")!,
    systemGpuFan: document.querySelector<HTMLElement>("#system-gpu-fan")!,
    gpuFanRpm: document.querySelector<HTMLElement>("#gpu-fan-rpm")!,
  };
}

export type MonitorElements = ReturnType<typeof getMonitorElements>;

export function clearElement(element: Element): void {
  while (element.firstChild) element.removeChild(element.firstChild);
}

export function createTextSpan(className: string, text: string): HTMLSpanElement {
  const cell = document.createElement("span");
  cell.className = className;
  cell.textContent = text;
  return cell;
}

export function setProductSymbol(element: HTMLElement, symbol: string): void {
  const suffix = symbol.match(/(?:\/[A-Z]{3}|USDT|USD)(?:\.P)?$/)?.[0] ?? "";
  element.replaceChildren(createTextSpan("pair-base", symbol.slice(0, symbol.length - suffix.length)),
    createTextSpan("pair-suffix", suffix));
}

export function listingLabel(product: Product): string {
  return `${productDisplaySymbol(product)} · ${product.venue ? marketSourceNames[product.venue] : "自动"}`;
}
