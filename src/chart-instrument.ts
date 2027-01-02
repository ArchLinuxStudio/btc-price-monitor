import {
  CANDLE_INTERVALS, chartIntervalLabel, candleSourceLabel, type CandleInterval, type CandleIntervalOption,
} from "./candle-intervals.js";
import type { ChartElements } from "./chart-elements.js";
import type { ChartSelection } from "./chart-selection.js";
import type { createChartToolbar } from "./chart-toolbar.js";
import type { ChartDrawingController } from "./chart-drawing-controller.js";
import {
  candleVolumeUnit, marketSourceNames, productDisplaySymbol, productQuoteCurrency,
  productMarketBadge, productMarketDescription,
} from "./product-labels.js";
import { createProductIcon } from "./product-icons.js";

const intervalValues = new Set<CandleInterval>(CANDLE_INTERVALS.map(({ value }) => value));
const initialInterval: CandleInterval = "1h";

function isCandleInterval(value: unknown): value is CandleInterval {
  return typeof value === "string" && intervalValues.has(value as CandleInterval);
}

/** A source fallback or a date-range preset can temporarily display a different interval. */
export function createIntervalPreference(storage: () => Pick<Storage, "getItem" | "setItem"> = () => localStorage) {
  const key = "crypto-top.chart-interval.v1";
  let preferred: CandleInterval = initialInterval;
  try {
    const saved = storage().getItem(key);
    if (isCandleInterval(saved)) preferred = saved;
  } catch { /* Use the initial interval. */ }
  return {
    get value() { return preferred; },
    remember(interval: CandleInterval) {
      preferred = interval;
      try { storage().setItem(key, interval); } catch { /* Session only. */ }
    },
  };
}

export function createInstrumentHeader(
  elements: ChartElements,
  chartToolbar: Pick<ReturnType<typeof createChartToolbar>, "setVolumeAvailable" | "setIntervals">,
  drawingController: Pick<ChartDrawingController, "setMarket">,
) {
  let cash = false;
  let interval: CandleInterval = initialInterval;
  function cashSource(): string {
    return marketSourceNames.eastmoney + (interval === "1m" ? " · 仅最近交易日" : "");
  }
  function setIntervals(supported: readonly CandleIntervalOption[], selectedInterval: CandleInterval): void {
    interval = selectedInterval;
    if (cash) elements.sourceName.textContent = cashSource();
    elements.legendInterval.textContent = chartIntervalLabel(selectedInterval);
    chartToolbar.setIntervals(supported, selectedInterval, elements.intervalButtons);
  }

  function setInstrument(nextSelection: ChartSelection | null): void {
    elements.axisCurrency.hidden = !nextSelection;
    const source = nextSelection?.marketSource;
    cash = source === "eastmoney";
    chartToolbar.setVolumeAvailable(source !== "bitget" && nextSelection?.product.marketType !== "index");
    if (nextSelection && source && candleSourceLabel(source)) {
      drawingController.setMarket(nextSelection.product.id, source);
    } else {
      drawingController.setMarket(null, null);
    }
    if (!nextSelection) {
      elements.legendProductIcon.replaceChildren();
      elements.symbol.textContent = "K线图";
      elements.toolbarProductIcon.replaceChildren();
      elements.productName.textContent = "等待主界面选择标的";
      elements.marketBadge.textContent = "行情";
      elements.marketBadge.removeAttribute("aria-label");
      elements.sourceName.textContent = "—";
      return;
    }

    const { product, marketSource } = nextSelection;
    const unit = candleVolumeUnit(product, marketSource);
    elements.volumeUnit.textContent = unit ? "成交量 · " + unit : "成交量";
    elements.legendProductIcon.replaceChildren(createProductIcon(product));
    elements.symbol.textContent = cash ? product.symbol : productDisplaySymbol(product, marketSource ?? product.venue);
    elements.toolbarProductIcon.replaceChildren(createProductIcon(product));
    elements.productName.textContent = product.marketType !== "cfd" && productQuoteCurrency(product) === "USD"
      ? product.name + " / USD" : product.name;
    elements.marketBadge.textContent = productMarketBadge(product);
    elements.marketBadge.setAttribute("aria-label", `${productQuoteCurrency(product)} ${productMarketDescription(product)}`);
    elements.axisCurrency.textContent = productQuoteCurrency(product);
    const supportedSource = candleSourceLabel(marketSource);
    const venue = marketSource ?? product.venue;
    elements.sourceName.textContent = supportedSource && venue === "bitget" ? `${supportedSource} · 实时买一价`
      : cash ? cashSource() : supportedSource ?? (venue ? `${marketSourceNames[venue]} · 暂无K线` : "等待行情源");
  }

  return { setIntervals, setInstrument };
}

export function bindIntervalToolbar(elements: ChartElements, selectInterval: (interval: CandleInterval) => void): void {
  elements.intervalToolbar.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>("button[data-interval]");
    const interval = button?.dataset.interval;
    if (button && !button.disabled && !button.hidden && elements.intervalToolbar.contains(button) && isCandleInterval(interval)) {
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
}
