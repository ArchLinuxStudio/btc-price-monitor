import type { MonitorElements } from "./monitor-elements.js";
import type { createQuoteFlagMenu, WatchMenuAction } from "./quote-flag-menu.js";
import { moveWatchRow, stepWatchRow, type WatchRow } from "./watchlist-sections.js";

interface QuoteDragState {
  key: string;
  row: HTMLElement;
}

interface QuoteDropState {
  row: HTMLElement;
  placeAfter: boolean;
}

export function watchKey(row: HTMLElement | null): string | undefined {
  return row?.dataset.sectionId ?? row?.dataset.productKey;
}

interface QuoteActions {
  flagMenu: Pick<ReturnType<typeof createQuoteFlagMenu>, "open" | "close" | "toggle">;
  isMac: boolean;
  isManagementOpen: () => boolean;
  getWatchRows: () => readonly WatchRow[];
  reorderSelectedProduct: (next: WatchRow[], key: string) => void;
  renameSection: (key: string) => void;
  toggleSection: (key: string, collapse?: boolean) => void;
  handleWatchMenu: (action: WatchMenuAction, row: HTMLElement) => void;
  removeProduct: (key: string) => void;
  openProductChart: (key: string) => void;
}

export function bindQuoteInteractions(
  elements: Pick<MonitorElements, "quotes" | "emptyWatchlist">,
  actions: QuoteActions,
) {
  const {
    flagMenu, isMac, isManagementOpen, getWatchRows, reorderSelectedProduct,
    renameSection, toggleSection, handleWatchMenu, removeProduct, openProductChart,
  } = actions;

  let quoteDrag: QuoteDragState | null = null;
  let quoteDrop: QuoteDropState | null = null;
  let suppressQuoteActivation = false;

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
    const row = event.target.closest<HTMLElement>(".quote-row[data-product-id], .watch-section");
    return row && elements.quotes.contains(row) ? row : null;
  }

  elements.quotes.addEventListener("dragstart", (event) => {
    flagMenu.close();
    const row = quoteRowFromEvent(event);
    const key = watchKey(row);
    if (!row || !key || isManagementOpen() || row.classList.contains("is-editing")) {
      event.preventDefault();
      return;
    }
    suppressQuoteActivation = true;
    quoteDrag = { key, row };
    elements.quotes.classList.add("is-reordering");
    row.classList.add("is-dragging");
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", key);
    }
  });

  elements.quotes.addEventListener("dragover", (event) => {
    if (!quoteDrag) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";

    const row = quoteRowFromEvent(event);
    if (!row || watchKey(row) === quoteDrag.key) {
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
    const targetKey = watchKey(row);
    const movingKey = quoteDrag.key;
    if (!row || !targetKey || targetKey === movingKey) {
      clearQuoteDrag();
      return;
    }
    const placeAfter = quoteDrop?.row === row
      ? quoteDrop.placeAfter
      : event.clientY >= row.getBoundingClientRect().top + row.offsetHeight / 2;
    clearQuoteDrag();
    const watchRows = getWatchRows();
    reorderSelectedProduct(moveWatchRow(watchRows, movingKey, targetKey, placeAfter), movingKey);
  });

  elements.quotes.addEventListener("dragend", () => {
    clearQuoteDrag();
  });

  elements.quotes.addEventListener("contextmenu", (event) => {
    if (quoteDrag || isManagementOpen() || event.target instanceof HTMLInputElement) return;
    const row = quoteRowFromEvent(event) ?? (event.target === elements.emptyWatchlist ? elements.emptyWatchlist : elements.quotes);
    event.preventDefault();
    const point = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined;
    flagMenu.open(row, point);
  });
  elements.quotes.addEventListener("scroll", () => flagMenu.close());

  elements.quotes.addEventListener("dblclick", (event) => {
    if (event.button !== 0 || quoteDrag || isManagementOpen() || suppressQuoteActivation) return;
    if (event.target instanceof Element && event.target.closest("button, input")) return;
    const key = quoteRowFromEvent(event)?.dataset.sectionId;
    if (key) renameSection(key);
  });

  elements.quotes.addEventListener("click", (event) => {
    if (event.button !== 0 || (isMac && event.ctrlKey) || suppressQuoteActivation || quoteDrag || isManagementOpen()) return;
    // A second click on the trash button can land on the row that just moved up.
    if (event.detail > 1) return;
    const row = quoteRowFromEvent(event);
    if (row?.dataset.sectionId && event.target instanceof Element) {
      if (event.target.closest(".section-toggle")) toggleSection(row.dataset.sectionId);
      else if (event.target.closest(".section-add")) handleWatchMenu("add-symbol", row);
      return;
    }
    if (row && event.target instanceof Element && event.target.closest(".quote-flag")) {
      flagMenu.toggle(row);
      row.focus({ preventScroll: true });
      return;
    }
    const productId = row?.dataset.productKey;
    if (productId && event.target instanceof Element && event.target.closest(".quote-remove")) {
      removeProduct(productId);
      return;
    }
    if (productId) openProductChart(productId);
  });

  elements.quotes.addEventListener("keydown", (event) => {
    const row = quoteRowFromEvent(event);
    const productId = row?.dataset.productKey;
    const key = watchKey(row);
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      if (!event.repeat) flagMenu.open(row ?? (event.target === elements.emptyWatchlist ? elements.emptyWatchlist : elements.quotes));
      return;
    }
    if (row && productId && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) flagMenu.toggle(row);
      return;
    }
    if (
      key
      && event.altKey
      && (event.key === "ArrowDown" || event.key === "ArrowUp")
    ) {
      event.preventDefault();
      event.stopPropagation();
      const watchRows = getWatchRows();
      reorderSelectedProduct(stepWatchRow(watchRows, key, event.key === "ArrowDown" ? 1 : -1), key);
      return;
    }
    if (row?.dataset.sectionId && !event.altKey && !event.metaKey && !event.ctrlKey
      && ["Enter", " ", "F2", "ArrowLeft", "ArrowRight"].includes(event.key)) {
      if (event.target instanceof HTMLButtonElement && (event.key === "Enter" || event.key === " ")) return;
      event.preventDefault();
      if (event.repeat) return;
      if (event.key === "F2") renameSection(row.dataset.sectionId);
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") toggleSection(row.dataset.sectionId, event.key === "ArrowLeft");
      else toggleSection(row.dataset.sectionId);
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

  return { clearQuoteDrag };
}
