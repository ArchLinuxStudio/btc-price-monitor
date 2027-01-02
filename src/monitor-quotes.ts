import type { DisplayQuote, FeedStatus, MarketSource, PriceFeedState } from "./price-feed-types.js";
import { formatQuotePrice, productPriceDigits } from "./price-format.js";
import { createProductIcon } from "./product-icons.js";
import {
  marketSourceNames, productDisplaySymbol, productQuoteCurrency, productMarketDescription,
} from "./product-labels.js";
import { productKey, type Product } from "./product-model.js";
import { visibleWatchRows, type WatchRow } from "./watchlist-sections.js";
import { createSectionView } from "./watchlist-section-view.js";
import { clearElement, listingLabel, setProductSymbol, type MonitorElements } from "./monitor-elements.js";
import type { QuoteLayout } from "./monitor-window.js";

type QuoteElements = Pick<MonitorElements,
  "monitor" | "quotes" | "quoteTemplate" | "sectionTemplate" | "liveDot" | "statusText"
  | "emptyWatchlist" | "resizeHandle" | "updateTime"
>;

interface QuoteView {
  row: HTMLElement;
  symbol: HTMLElement;
  venue: HTMLElement;
  price: HTMLSpanElement;
  change: HTMLSpanElement;
}

type ConnectionStatus = Exclude<FeedStatus, "closed">;
const statusLabels: Record<ConnectionStatus, { compact: string; full: string }> = {
  live: { compact: "LIVE", full: "自选行情数据可用" },
  partial: { compact: "PART", full: "部分行情可用" },
  connecting: { compact: "LINK", full: "正在连接行情" },
  reconnecting: { compact: "RETRY", full: "正在重新连接" },
  offline: { compact: "OFF", full: "行情离线" },
};

/** A confirmed closing price is usable until the feed marks it stale. */
export function renderFeedIndicator(
  { liveDot, statusText }: Pick<QuoteElements, "liveDot" | "statusText">,
  feed: FeedStatus, available: number, total: number,
): void {
  if (!total) {
    liveDot.className = "live-dot";
    statusText.textContent = "自选行情";
    statusText.setAttribute("aria-label", "自选列表为空");
    return;
  }
  const status: ConnectionStatus = available === total ? "live"
    : available > 0 ? "partial"
    : feed === "offline" || feed === "reconnecting" ? feed : "connecting";
  liveDot.className = `live-dot is-${status}`;
  statusText.textContent = statusLabels[status].compact;
  statusText.setAttribute("aria-label", statusLabels[status].full);
}

function prefersReducedMotion(): boolean {
  return typeof globalThis.matchMedia === "function"
    && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function updateQuoteIdentity(view: QuoteView, product: Product, source: MarketSource | undefined, closed = false): void {
  const exchange = product.venue ?? source;
  const venue = exchange ? marketSourceNames[exchange] : "";
  const venueLabel = product.venueUnavailable ? `${venue} · 已下架`
    : closed ? `${venue} · 休市`
    : product.marketType === "cfd" ? `${venue} CFD 买一`
    : product.venue ? venue : venue ? `${venue} · 自动` : "自动";
  const symbol = productDisplaySymbol(product, exchange);
  if (view.venue.textContent === venueLabel && view.symbol.textContent === symbol) return;
  view.venue.textContent = venueLabel;
  setProductSymbol(view.symbol, symbol);
  view.row.setAttribute("aria-label", `${symbol}，${venueLabel}，${product.name}，`
    + `${productQuoteCurrency(product)} 计价${product.marketType === "cfd" ? "，买一价 bid1" : productMarketDescription(product) + "行情"}，按回车查看 K 线`);
}

export function createQuoteRenderer(
  elements: QuoteElements,
  getProducts: () => readonly Product[],
  isManagementOpen: () => boolean,
  paintFlag: (row: HTMLElement) => void,
) {
  const sectionViews = new Map<string, HTMLElement>();
  let quoteViews = new Map<string, QuoteView>();
  const previousPrices = new Map<string, number>();
  const priceAnimations = new Map<string, Animation>();
  let latestState: PriceFeedState | null = null;
  let pendingState: PriceFeedState | null = null;
  let renderScheduled = false;
  let lastRenderAt = 0;
  let lastDataSecond: number | null = null;

  function updateQuoteOverflow(): void {
    const scrollable = !isManagementOpen()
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
    const managementOpen = isManagementOpen();
    const empty = getProducts().length === 0;
    elements.monitor.classList.toggle("is-empty", empty);
    elements.quotes.hidden = managementOpen;
    elements.emptyWatchlist.hidden = managementOpen || !empty;
    elements.resizeHandle.hidden = managementOpen || quoteViews.size <= 4;
  }

  function quoteLayout(): QuoteLayout {
    const selectedProducts = getProducts();
    return {
      rowCount: selectedProducts.length ? quoteViews.size : 1,
      sectionCount: sectionViews.size,
    };
  }

  function focusWatchRow(key: string | undefined): void {
    const active = document.activeElement;
    const rows = quoteViews;
    requestAnimationFrame(() => {
      // A second reorder or a new keyboard target takes priority over the last drop.
      if (isManagementOpen() || rows !== quoteViews || document.activeElement !== active) return;
      const target = key && (sectionViews.get(key) ?? quoteViews.get(key)?.row);
      if (target) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest" });
      } else if (!getProducts().length) elements.emptyWatchlist.focus();
    });
  }

  function rebuildRows(watchRows: readonly WatchRow[], previousScrollTop: number): void {
    const selectedProducts = getProducts();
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
    sectionViews.clear();
    const fragment = document.createDocumentFragment();
    const visible = visibleWatchRows(watchRows);
    const byKey = new Map(selectedProducts.map(product => [productKey(product), product]));
    const sizes = new Map<string, number>();
    let size = 0;
    for (let i = watchRows.length - 1; i >= 0; i--) {
      const item = watchRows[i];
      if (typeof item === "string") size++;
      else {
        sizes.set(item.id, size);
        size = 0;
      }
    }
    visible.forEach((item, index) => {
      if (typeof item !== "string") {
        const header = createSectionView(elements.sectionTemplate, item, sizes.get(item.id)!);
        header.setAttribute("aria-posinset", String(index + 1));
        header.setAttribute("aria-setsize", String(visible.length));
        sectionViews.set(item.id, header);
        fragment.appendChild(header);
        return;
      }
      const product = byKey.get(item)!;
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
      row.querySelector(".quote-remove")!.setAttribute("aria-label", `从自选中删除 ${listingLabel(product)}`);
      row.setAttribute("aria-describedby", `${flagButton.id} reorder-instructions`);
      row.setAttribute("aria-posinset", String(index + 1));
      row.setAttribute("aria-setsize", String(visible.length));
      asset.prepend(createProductIcon(product));
      const view = { row, symbol, venue, price, change };
      updateQuoteIdentity(view, product, undefined);
      paintFlag(row);
      quoteViews.set(productKey(product), view);
      fragment.appendChild(row);
    });

    elements.quotes.append(fragment, elements.emptyWatchlist);
    elements.quotes.scrollTop = previousScrollTop;
    updateQuoteVisibility();
    requestAnimationFrame(updateQuoteOverflow);
    if (latestState) render(latestState);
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

  function render(state: PriceFeedState): void {
    const selectedProducts = getProducts();
    let available = 0;
    for (const product of selectedProducts) {
      const quote = product.venueUnavailable ? null : state.prices[productKey(product)];
      if (quote && !quote.stale) available++;
      renderQuote(product, quote);
    }
    renderFeedIndicator(elements, state.status, available, selectedProducts.length);
    if (!selectedProducts.length) return;

    const dataSecond = state.lastUpdateAt ? Math.floor(state.lastUpdateAt / 1_000) : null;
    if (dataSecond !== lastDataSecond) {
      lastDataSecond = dataSecond;
      renderUpdateTime(state.lastUpdateAt);
    }
  }

  function renderQuote(product: Product, quote: DisplayQuote | null | undefined): void {
    const key = productKey(product);
    const view = quoteViews.get(key);
    if (!view) return;
    updateQuoteIdentity(view, product, quote?.marketSource, quote?.marketClosed);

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

  function refreshQuoteTime(): void {
    if (latestState) renderUpdateTime(latestState.lastUpdateAt);
  }

  return {
    focusWatchRow, queueRender, quoteLayout, rebuildRows, refreshQuoteTime,
    updateQuoteOverflow, updateQuoteVisibility,
    get sectionViews(): ReadonlyMap<string, HTMLElement> { return sectionViews; },
    get latestState() { return latestState; },
    get visibleCount() { return quoteViews.size; },
  };
}
