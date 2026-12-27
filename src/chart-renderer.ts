import { chartIntervalLabel, type Candle, type CandleInterval } from "./candle-intervals.js";
import type { ChartElements } from "./chart-elements.js";
import type { ChartSelection } from "./chart-selection.js";
import type { CandleViewport } from "./chart-viewport.js";
import type { ChartDrawingController } from "./chart-drawing-controller.js";
import type { ChartLiveCandles } from "./chart-live-candles.js";
import type { ChartPriceControls } from "./chart-price-controls.js";
import type { createChartClock } from "./chart-clock.js";
import type { createChartToolbar } from "./chart-toolbar.js";
import type { createChartSidebar } from "./chart-sidebar.js";
import { projectChartCrosshair } from "./chart-crosshair.js";
import { AXIS_FONT, chartColors, paintCandleFrame, prepareChartCanvas, strokeAxisLines, type ChartScale } from "./chart-canvas.js";
import { projectChartPriceLine } from "./chart-price-line.js";
import { formatAxisPrice } from "./chart-price-axis.js";
import { formatPriceDifference, formatQuotePrice, productPriceDigits } from "./price-format.js";

const volumeFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 4 });

interface ChartFrame {
  readonly selection: ChartSelection | null;
  readonly selectedInterval: CandleInterval;
  readonly candles: readonly Candle[];
  readonly viewport: CandleViewport;
  readonly liveCandles: Pick<ChartLiveCandles, "state"> | null;
  readonly historyStartReached: boolean;
  readonly chartStyle: "candles" | "line";
  readonly chartClock: ReturnType<typeof createChartClock>;
  readonly sidebar: Pick<ReturnType<typeof createChartSidebar>, "update">;
  readonly chartToolbar: Pick<ReturnType<typeof createChartToolbar>, "grid" | "volumeVisible">;
  readonly priceControls: Pick<ChartPriceControls, "mode" | "manualRange">;
  readonly drawingController: Pick<ChartDrawingController, "paintAxisMarkers" | "render">;
}

/** Read the latest state on repaint, after viewport normalization or a history prepend. */
export function createChartRenderer(
  elements: ChartElements, read: () => ChartFrame, prepareViewport: () => void, currentSourceLabel: () => string,
) {
  let drawFrame: number | null = null;
  let crosshairFrame: number | null = null;
  let priceLineFrame: number | null = null;
  let crosshairPointer: { readonly clientX: number; readonly clientY: number } | null = null;
  let crosshairScale: ChartScale | null = null;
  let crosshairEnabled = true;

  /** Shows real OHLC for the inspected candle, or the latest bar when not inspecting. */
  function updateLegend(frame: ChartFrame, inspectedIndex?: number | null): void {
    const { candles, selection, selectedInterval, chartClock, sidebar, chartToolbar } = frame;
    const inspecting = inspectedIndex !== undefined;
    const index = inspecting ? inspectedIndex : candles.length - 1;
    elements.legend.hidden = selection === null;
    elements.legendValues.hidden = candles.length === 0;
    elements.legendTime.hidden = !inspecting;
    const candle = index === null ? undefined : candles[index];
    const previous = index !== null && index > 0 ? candles[index - 1] : undefined;
    sidebar.update(selection, chartIntervalLabel(selectedInterval), candle, candle ? chartClock.formatter.detail(candle.openTime) : "—", inspecting, previous?.close);
    const delta = candle && previous ? candle.close - previous.close : 0;
    const digits = productPriceDigits(selection?.product);
    const change = previous && previous.close > 0 ? delta / previous.close * 100 : null;
    const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
    elements.legendChange.textContent = change === null ? ""
      : `${sign}${formatPriceDifference(delta, digits)} (${sign}${Math.abs(change).toFixed(2)}%)`;
    elements.legendChange.dataset.direction = change === null || change === 0 ? "flat" : change > 0 ? "up" : "down";
    elements.legendValues.dataset.direction = !candle ? "none" : candle.close >= candle.open ? "up" : "down";
    elements.legendOpen.textContent = candle ? formatQuotePrice(candle.open, digits) : "—";
    elements.legendHigh.textContent = candle ? formatQuotePrice(candle.high, digits) : "—";
    elements.legendLow.textContent = candle ? formatQuotePrice(candle.low, digits) : "—";
    elements.legendClose.textContent = candle ? formatQuotePrice(candle.close, digits) : "—";
    elements.legendVolume.hidden = !chartToolbar.volumeVisible || candle?.volume === undefined;
    if (candle?.volume !== undefined) {
      elements.volumeValue.textContent = volumeFormat.format(candle.volume);
      elements.volumeValue.dataset.direction = candle.close >= candle.open ? "up" : "down";
    }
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
    prepareViewport();
    const frame = read();
    const { candles, viewport, selection, selectedInterval, historyStartReached, chartStyle,
      chartClock, chartToolbar, priceControls, liveCandles } = frame;
    // Measure the latest candle's legend on the first frame and every rescale.
    // Hover text and the preceding loading state must not shift the price axis.
    updateLegend(frame);
    if (!context || !candles.length || bounds.width < 160 || bounds.height < 120) return;

    const formatter = chartClock.formatter;
    const daily = /[dw]$/.test(selectedInterval);
    const startLabel = historyStartReached ? `历史起点 · ${formatter.axis(candles[0].openTime, daily)}` : null;
    const { scale, startMarker: marker } = paintCandleFrame(context, {
      candles, viewport, bounds, horizontalGridEnabled: chartToolbar.grid.horizontal,
      verticalGridEnabled: chartToolbar.grid.vertical, chartStyle, startLabel,
      volumeVisible: chartToolbar.volumeVisible, currentPrice: liveCandles?.state.price ?? null,
      quoteDigits: productPriceDigits(selection?.product),
      legendHeight: elements.legend.offsetHeight,
      tickMark: (candle, previous) => formatter.tickMark(candle, previous, daily),
      priceMode: priceControls.mode, manualRange: priceControls.manualRange,
    });
    crosshairScale = scale;
    const { plot } = scale;
    const axisWidth = `${bounds.width - plot.left - plot.width}px`;
    if (elements.stage.style.getPropertyValue("--price-axis-width") !== axisWidth) {
      elements.stage.style.setProperty("--price-axis-width", axisWidth);
    }
    if (marker && startLabel) {
      elements.historyStartLabel.textContent = startLabel;
      elements.historyStart.setAttribute("aria-label", `已确认到达该数据源的历史起点，${chartClock.formatter.detail(candles[0].openTime)}`);
      elements.historyStart.style.left = `${marker.left}px`;
      elements.historyStart.style.top = `${(plot.top + plot.height + bounds.height - 24) / 2}px`;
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
    const { liveCandles, candles, selection, drawingController } = read();
    const { price, stale, syncing } = liveCandles?.state ?? { price: null, stale: true, syncing: false };
    elements.feedIndicator.hidden = price === null;
    elements.feedIndicator.dataset.stale = String(stale || syncing);
    elements.feedIndicator.setAttribute("aria-label", stale ? "报价滞后" : syncing ? "正在同步 K 线" : "实时行情");
    if (!crosshairScale || candles.length === 0) return;
    const { plot, ticks } = crosshairScale;
    const position = price === null ? null : projectChartPriceLine(price, plot, crosshairScale);
    const labelTop = elements.axisCurrency.offsetTop + elements.axisCurrency.offsetHeight + 2;
    const statusText = stale ? "报价滞后" : syncing ? "同步 K 线…" : "";
    const markerHeight = statusText ? 36 : 20;
    const markerTop = position
      ? Math.max(labelTop, Math.min(plot.top + plot.height - markerHeight, position.labelY - 10))
      : Infinity;
    // Give the live quote and history boundary priority over fixed cross lines, then ordinary ticks.
    const axisLeft = plot.left + plot.width;
    const markerWidth = bounds.width - axisLeft;
    const reserved = [{ left: axisLeft, top: 0, width: markerWidth, height: labelTop }];
    if (position) reserved.push({ left: axisLeft, top: markerTop, width: markerWidth, height: markerHeight });
    if (!elements.historyStart.hidden) {
      const flag = elements.historyStart;
      reserved.push({ left: flag.offsetLeft, top: flag.offsetTop, width: flag.offsetWidth, height: flag.offsetHeight });
    }
    const markers = drawingController.paintAxisMarkers(context, bounds, reserved);
    context.font = AXIS_FONT;
    const colors = chartColors();
    context.fillStyle = colors.text;
    context.textBaseline = "middle";
    for (const { y, label } of ticks) {
      if (y - 7 >= labelTop && y + 7 <= plot.top + plot.height
        && (y + 7 < markerTop || y - 7 > markerTop + markerHeight)
        && !markers.some(box => box.left === axisLeft && y + 7 >= box.top && y - 7 <= box.top + box.height)) {
        context.fillText(label, plot.left + plot.width + 9, y);
      }
    }
    if (!position || price === null) return;
    const rising = price >= candles[candles.length - 1].open;
    const color = stale || syncing ? colors.muted : rising ? colors.up : colors.down;
    if (position.lineY !== null) {
      context.strokeStyle = color;
      strokeAxisLines(context, "horizontal", [position.lineY], plot.left, plot.left + plot.width, "dotted");
    }
    const prefix = position.edge === "above" ? "↑ " : position.edge === "below" ? "↓ " : "";
    const digits = productPriceDigits(selection?.product);
    const priceLabel = prefix + (digits === undefined
      ? formatAxisPrice(price, crosshairScale, plot.height) : formatQuotePrice(price, digits));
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
    const current = selection?.marketSource === "bitget" ? "当前买一价 bid1" : "当前价格";
    elements.currentPrice.setAttribute("aria-label",
      `${stale ? "最新 K 线价格，报价滞后" : syncing ? "最新 K 线价格，同步中" : current} ${formatQuotePrice(price, digits)} ${selection?.product.quoteCurrency ?? "USD"}，${currentSourceLabel()}${outside}`);
    elements.currentPrice.hidden = false;
  }

  function schedulePriceLine(): void {
    if (priceLineFrame !== null || drawFrame !== null) return;
    priceLineFrame = requestAnimationFrame(drawCurrentPrice);
  }

  // Pointer motion redraws only this transparent layer, leaving the candle canvas intact.
  function drawCrosshair(latestLegendShown = false): void {
    if (crosshairFrame !== null) cancelAnimationFrame(crosshairFrame);
    crosshairFrame = null;
    const bounds = elements.canvas.getBoundingClientRect();
    const context = prepareChartCanvas(elements.crosshair, bounds);
    elements.crosshairPrice.hidden = true;
    elements.crosshairTime.hidden = true;
    const frame = read();
    if (!context || !crosshairEnabled || !crosshairPointer || !crosshairScale || document.visibilityState === "hidden") {
      if (!latestLegendShown) updateLegend(frame);
      return;
    }
    const { plot } = crosshairScale;
    const { viewport, candles, selection, chartClock } = frame;
    const position = projectChartCrosshair({
      x: crosshairPointer.clientX - bounds.left,
      y: crosshairPointer.clientY - bounds.top,
    }, plot, viewport, candles.length, crosshairScale);
    if (!position) {
      if (!latestLegendShown) updateLegend(frame);
      return;
    }
    updateLegend(frame, position.rightMarginIndex === undefined ? position.index : undefined);

    context.strokeStyle = chartColors().crosshair;
    strokeAxisLines(context, "vertical", [position.x], 0, plot.top + plot.height, "dashed");
    strokeAxisLines(context, "horizontal", [position.y], plot.left, plot.left + plot.width, "dashed");

    const priceLabel = formatAxisPrice(position.price, crosshairScale, plot.height, productPriceDigits(selection?.product));
    context.font = AXIS_FONT;
    const priceWidth = bounds.width - plot.left - plot.width;
    const labelTop = elements.axisCurrency.offsetTop + elements.axisCurrency.offsetHeight + 2;
    elements.crosshairPrice.textContent = priceLabel;
    elements.crosshairPrice.style.left = `${plot.left + plot.width}px`;
    elements.crosshairPrice.style.top = `${Math.max(labelTop, Math.min(plot.top + plot.height - 20, position.y - 10))}px`;
    elements.crosshairPrice.style.width = `${priceWidth}px`;
    elements.crosshairPrice.hidden = false;
    if (position.index !== null) {
      const timeLabel = chartClock.formatter.detail(candles[position.index].openTime);
      const timeWidth = Math.min(plot.width, Math.ceil(context.measureText(timeLabel).width) + 16);
      elements.crosshairTime.textContent = timeLabel;
      elements.crosshairTime.style.left = `${Math.max(plot.left, Math.min(plot.left + plot.width - timeWidth, position.x - timeWidth / 2))}px`;
      elements.crosshairTime.style.top = `${(plot.top + plot.height + bounds.height - 20) / 2}px`;
      elements.crosshairTime.style.width = `${timeWidth}px`;
      elements.crosshairTime.hidden = false;
    }
  }

  function scheduleCrosshair(): void {
    if (crosshairFrame !== null || drawFrame !== null) return;
    crosshairFrame = requestAnimationFrame(() => drawCrosshair());
  }

  function clearCrosshair(): void {
    crosshairPointer = null;
    drawCrosshair();
  }

  function trackCrosshair(event: PointerEvent): void {
    if (!event.isPrimary || event.pointerType === "touch") return;
    // Alt+C also works when the moving crosshair is hidden.
    crosshairPointer = { clientX: event.clientX, clientY: event.clientY };
    if (crosshairEnabled) scheduleCrosshair();
  }

  function scheduleDraw(): void {
    if (drawFrame !== null) return;
    drawFrame = requestAnimationFrame(() => {
      drawCandles();
      read().drawingController.render();
      drawCurrentPrice();
      drawCrosshair(true);
    });
  }

  function toggleCrosshair(): void {
    crosshairEnabled = !crosshairEnabled;
    elements.toggleCrosshair.setAttribute("aria-pressed", String(crosshairEnabled));
    clearCrosshair();
  }

  return {
    get scale() { return crosshairScale; },
    get pointer() { return crosshairPointer; },
    clearScale() { crosshairScale = null; },
    scheduleDraw, schedulePriceLine, drawCurrentPrice, trackCrosshair, clearCrosshair, toggleCrosshair,
  };
}
