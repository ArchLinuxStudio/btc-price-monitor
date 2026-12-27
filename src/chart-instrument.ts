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

function isCandleInterval(value: unknown): value is CandleInterval {
  return typeof value === "string" && intervalValues.has(value as CandleInterval);
}

export function createInstrumentHeader(
  elements: ChartElements,
  chartToolbar: Pick<ReturnType<typeof createChartToolbar>, "setVolumeAvailable" | "setIntervals">,
  drawingController: Pick<ChartDrawingController, "setMarket">,
) {
  const defaultQuickIntervals = elements.intervalButtons.map(button => button.dataset.interval!);

  function setIntervals(supported: readonly CandleIntervalOption[], selectedInterval: CandleInterval): void {
    const label = chartIntervalLabel(selectedInterval);
    elements.legendInterval.textContent = label;
    for (const [index, button] of elements.intervalButtons.entries()) {
      // Bitget has exactly five resolutions. Show all of them without a disabled 5m shortcut.
      const interval = supported.length === elements.intervalButtons.length
        ? supported[index].value : defaultQuickIntervals[index];
      button.dataset.interval = interval;
      button.textContent = interval;
      button.disabled = !supported.some(({ value }) => value === interval);
      const selected = interval === selectedInterval;
      button.setAttribute("aria-pressed", String(selected));
      if (isCandleInterval(interval)) {
        button.setAttribute("aria-label", `每根 K 线 ${chartIntervalLabel(interval)}`);
      }
    }
    chartToolbar.setIntervals(supported, selectedInterval);
  }

  function setInstrument(nextSelection: ChartSelection | null): void {
    elements.axisCurrency.hidden = !nextSelection;
    const source = nextSelection?.marketSource;
    chartToolbar.setVolumeAvailable(source !== "bitget");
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
    elements.symbol.textContent = productDisplaySymbol(product, marketSource ?? product.venue);
    elements.toolbarProductIcon.replaceChildren(createProductIcon(product));
    elements.productName.textContent = product.marketType !== "cfd" && productQuoteCurrency(product) === "USD"
      ? product.name + " / USD" : product.name;
    elements.marketBadge.textContent = productMarketBadge(product);
    elements.marketBadge.setAttribute("aria-label", `${productQuoteCurrency(product)} ${productMarketDescription(product)}`);
    elements.axisCurrency.textContent = productQuoteCurrency(product);
    const supportedSource = candleSourceLabel(marketSource);
    const venue = marketSource ?? product.venue;
    elements.sourceName.textContent = supportedSource && venue === "bitget" ? `${supportedSource} · 实时买一价`
      : supportedSource ?? (venue ? `${marketSourceNames[venue]} · 暂无K线` : "等待行情源");
  }

  return { setIntervals, setInstrument };
}

export function bindIntervalToolbar(elements: ChartElements, selectInterval: (interval: CandleInterval) => void): void {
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
}
