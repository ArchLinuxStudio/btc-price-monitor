import { candleIntervalDurationMs, chartIntervalLabel, type Candle, type CandleInterval } from "./candle-intervals.js";
import type { ChartElements } from "./chart-elements.js";
import type { ChartSelection } from "./chart-selection.js";
import type { CandleViewport } from "./chart-viewport.js";
import type { ChartDrawingController } from "./chart-drawing-controller.js";
import type { ChartLiveCandles } from "./chart-live-candles.js";
import type { ChartPriceControls } from "./chart-price-controls.js";
import type { createChartClock } from "./chart-clock.js";
import type { createChartToolbar } from "./chart-toolbar.js";
import type { createChartSidebar } from "./chart-sidebar.js";
import type { createChartAnchorView } from "./chart-anchor-view.js";
import type { createPatternPanel } from "./chart-pattern-panel.js";
import type { createProfilePanel } from "./chart-profile-panel.js";
import type { createChartLevels } from "./chart-levels.js";
import type { createPractice } from "./chart-practice.js";
import { projectChartCrosshair } from "./chart-crosshair.js";
import { slotOpen } from "./chart-time-axis.js";
import {
  AXIS_FONT, TIME_AXIS_HEIGHT, candleRising, chartColors, linePriceColor, paintCandleFrame,
  prepareChartCanvas, strokeAxisLines, type ChartScale, type ChartStyle,
} from "./chart-canvas.js";
import { activeBarClose, remainingBarTime } from "./chart-countdown.js";
import { paintRangeMarks } from "./chart-range-marks.js";
import type { createChartIndicators } from "./chart-indicators.js";
import { formatIndicatorValue, paintIndicators, type PaintedPane } from "./chart-indicator-painter.js";
import { projectChartPriceLine } from "./chart-price-line.js";
import { formatScaleLabel } from "./chart-price-axis.js";
import { productDisplaySymbol, productQuoteCurrency } from "./product-labels.js";
import { formatChartChange, formatQuotePrice, productPriceDigits } from "./price-format.js";
import { captureChartSnapshot, type SnapshotOptions } from "./chart-snapshot-canvas.js";

const volumeFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 4 });

interface ChartFrame {
  readonly selection: ChartSelection | null;
  readonly selectedInterval: CandleInterval;
  readonly candles: readonly Candle[];
  readonly viewport: CandleViewport;
  fitPlotWidth(width: number): CandleViewport;
  readonly liveCandles: Pick<ChartLiveCandles, "state"> | null;
  readonly historyStartReached: boolean;
  readonly replaying: boolean;
  readonly locatedIndex: number;
  readonly chartStyle: ChartStyle;
  readonly indicators: ReturnType<typeof createChartIndicators>;
  readonly chartClock: ReturnType<typeof createChartClock>;
  readonly sidebar: Pick<ReturnType<typeof createChartSidebar>, "update" | "setRange">;
  readonly anchors: ReturnType<typeof createChartAnchorView>;
  readonly patterns: ReturnType<typeof createPatternPanel>;
  readonly profile: ReturnType<typeof createProfilePanel>;
  readonly levels: ReturnType<typeof createChartLevels>;
  readonly practice: ReturnType<typeof createPractice>;
  readonly chartToolbar: Pick<ReturnType<typeof createChartToolbar>, "grid" | "volumeVisible" | "countdownVisible"
    | "rangeMarksVisible" | "meanVisible" | "watermarkVisible" | "periodBreaksVisible">;
  readonly priceControls: Pick<ChartPriceControls, "mode" | "manualRange" | "relativeMode">;
  readonly drawingController: Pick<ChartDrawingController, "paintAxisMarkers" | "render" | "renderSnapshot">;
  readonly quickMeasure: { render(): void };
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
  let panes: PaintedPane[] = [];
  let crosshairEnabled = true;
  let countdownEnd: number | null = null;

  function colorLegend(frame: ChartFrame, candle?: Candle): void {
    const color = candle && crosshairScale ? linePriceColor(frame.chartStyle, crosshairScale, candle.close) : "";
    elements.legendValues.style.setProperty("--line-color", color);
  }

  /** Shows real OHLC for the inspected candle, or the latest bar when not inspecting. */
  function updateLegend(frame: ChartFrame, inspectedIndex?: number | null): void {
    const { candles, selection, selectedInterval, chartClock, sidebar, chartToolbar } = frame;
    const inspecting = inspectedIndex !== undefined;
    const index = inspecting ? inspectedIndex : candles.length - 1;
    elements.legend.hidden = selection === null;
    elements.legendValues.hidden = candles.length === 0;
    elements.legendTime.hidden = !inspecting;
    const candle = index === null ? undefined : candles[index];
    elements.referenceBadge.hidden = !candle?.reference;
    if (crosshairScale) colorLegend(frame, candle);
    const prior = index !== null && index > 0 ? candles[index - 1] : undefined;
    const previous = prior?.reference === candle?.reference ? prior : undefined;
    const label = candle?.reference ? "前复权参考价" : inspecting ? "光标 K 线" : frame.replaying ? "回放 K 线" : "最新 K 线";
    sidebar.update(selection, chartIntervalLabel(selectedInterval), candle,
      candle ? chartClock.formatter.detail(candle.openTime) : "—", label, previous?.close, frame.indicators.getSeries(), index);
    const delta = candle && previous ? candle.close - previous.close : 0;
    const digits = productPriceDigits(selection?.product);
    frame.indicators.inspect(index, digits);
    frame.anchors.inspect(candles, index, digits);
    frame.patterns.inspect(index);
    frame.levels.inspect(inspectedIndex);
    elements.legendChange.textContent = candle && previous && previous.close > 0
      ? formatChartChange(candle.close, previous.close, digits) : "";
    elements.legendChange.dataset.direction = delta === 0 ? "flat" : delta > 0 ? "up" : "down";
    elements.legendValues.dataset.direction = !candle ? "none"
      : candleRising(frame.chartStyle, candle, previous?.close, chartColors().appearance.previous) ? "up" : "down";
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
      : label;
  }

  function drawCandles(): void {
    drawFrame = null;
    crosshairScale = null;
    elements.historyStart.hidden = true;
    elements.referenceRegion.hidden = true;
    const bounds = elements.canvas.getBoundingClientRect();
    const context = prepareChartCanvas(elements.canvas, bounds);
    prepareViewport();
    const frame = read();
    const { candles, selection, selectedInterval, historyStartReached, chartStyle,
      chartClock, chartToolbar, priceControls, liveCandles } = frame;
    elements.guideValues.hidden = !candles.length || (!chartToolbar.meanVisible && !priceControls.relativeMode);
    panes = [];
    const layout = frame.indicators.prepare(candles, Math.max(0, bounds.height - TIME_AXIS_HEIGHT));
    const formatter = chartClock.formatter;
    const digits = productPriceDigits(selection?.product);
    const anchoredVwap = frame.anchors.prepare(candles, selectedInterval, formatter.detail, digits);
    frame.patterns.prepare(frame);
    // Measure the latest candle's legend on the first frame and every rescale.
    // Hover text and the preceding loading state must not shift the price axis.
    updateLegend(frame);
    if (!context || !candles.length || bounds.width < 160 || bounds.height < 120) {
      frame.sidebar.setRange([], frame.viewport);
      frame.profile.clear();
      frame.levels.clear();
      return;
    }

    const daily = /[dw]$/.test(selectedInterval);
    const startLabel = historyStartReached ? `历史起点 · ${formatter.axis(candles[0].openTime, daily)}` : null;
    const { scale, viewport, startMarker: marker, reference, base, mean } = paintCandleFrame(context, {
      candles, viewport: frame.viewport, bounds, horizontalGridEnabled: chartToolbar.grid.horizontal,
      verticalGridEnabled: chartToolbar.grid.vertical, chartStyle, startLabel,
      volumeVisible: chartToolbar.volumeVisible, currentPrice: liveCandles?.state.price ?? null,
      quoteDigits: digits, relativeMode: priceControls.relativeMode,
      meanVisible: chartToolbar.meanVisible, rangeMarksVisible: chartToolbar.rangeMarksVisible,
      anchoredVwap,
      periodBreaks: !chartToolbar.periodBreaksVisible ? undefined
        : selectedInterval === "1w" ? "year" : selectedInterval === "1d" ? "month" : "day",
      watermark: chartToolbar.watermarkVisible && selection
        ? productDisplaySymbol(selection.product, selection.marketSource ?? selection.product.venue) + " · " + chartIntervalLabel(selectedInterval)
        : undefined,
      legendHeight: elements.legend.offsetHeight,
      intervalMs: candleIntervalDurationMs(selectedInterval),
      tickMark: (time, previous) => formatter.tickMark(time, previous, daily),
      priceMode: priceControls.mode, manualRange: priceControls.manualRange,
      overlays: layout.overlays, paneHeight: layout.paneHeight,
    }, frame.fitPlotWidth);
    crosshairScale = scale;
    frame.sidebar.setRange(candles, viewport);
    // The narrow sidebar floats above the canvas. Inset only the annotations.
    const rightInset = elements.sidebarPanel.hidden ? 0 : Math.max(0,
      bounds.left + scale.plot.left + scale.plot.width - elements.sidebarPanel.getBoundingClientRect().left);
    frame.profile.paint(context, scale, viewport, frame, elements.legend, rightInset);
    frame.levels.paint(context, scale, viewport, candles, selectedInterval, digits, rightInset);
    frame.anchors.paint(context, scale, viewport, candles);
    frame.patterns.paint(context, scale, viewport, elements.legend);
    if (frame.replaying) frame.practice.paint(context, scale, viewport, elements.legend, rightInset);
    if (selection) {
      const currency = productQuoteCurrency(selection.product);
      const unit = scale.relative ? (scale.relative.kind === "percent" ? "涨跌 %" : "指数") : currency;
      if (elements.axisCurrency.textContent !== unit) elements.axisCurrency.textContent = unit;
      elements.priceBase.hidden = !scale.relative;
      if (scale.relative) {
        const label = scale.relative.kind === "percent" ? "0%" : "100";
        elements.priceBase.textContent = (base?.reference ? "参考价 " : "") + label + " = "
          + formatQuotePrice(scale.relative.base, digits) + " " + currency;
      }
      elements.priceMean.hidden = !mean;
      if (mean) {
        const label = mean.reference ? "参考均收" : mean.mixed ? "交易均收" : "平均收盘";
        elements.priceMean.textContent = label + " " + formatQuotePrice(mean.price, digits) + " " + currency;
      }
    }
    if (reference) {
      const region = elements.referenceRegion;
      const width = reference.right - reference.left;
      region.style.left = reference.left + "px";
      region.style.width = width + "px";
      region.dataset.boundary = String(reference.boundary);
      region.querySelector("span")!.hidden = width < 150;
      region.hidden = false;
    }
    colorLegend(frame, candles[candles.length - 1]);
    const { plot } = scale;
    panes = paintIndicators(context, scale, viewport, layout.overlays, layout.panes,
      chartToolbar.grid.horizontal, bounds.width - plot.left - plot.width);
    if (frame.locatedIndex >= 0) {
      const x = plot.left + (frame.locatedIndex + 0.5 - viewport.start) * plot.width / viewport.count;
      if (x >= plot.left && x <= plot.left + plot.width) {
        context.save();
        context.strokeStyle = "#2962ff";
        context.setLineDash([5, 4]);
        context.beginPath();
        context.moveTo(x, plot.top);
        context.lineTo(x, scale.timeAxisTop ?? plot.top + plot.height);
        context.stroke();
        context.restore();
      }
    }
    if (chartToolbar.rangeMarksVisible) {
      const rows = elements.legend.querySelectorAll(".legend-instrument, .legend-values, #volume-value, #price-base, #price-mean, #chart-anchors > div, #indicator-rows, #fold-indicators");
      const occupied = Array.from(rows, row => {
        const rect = row.getBoundingClientRect();
        return { right: rect.right - bounds.left, bottom: rect.bottom - bounds.top };
      });
      paintRangeMarks(context, scale, viewport, candles, occupied,
        productPriceDigits(selection?.product), chartToolbar.volumeVisible);
    }
    const axisWidth = `${bounds.width - plot.left - plot.width}px`;
    if (elements.stage.style.getPropertyValue("--price-axis-width") !== axisWidth) {
      elements.stage.style.setProperty("--price-axis-width", axisWidth);
    }
    if (marker && startLabel) {
      elements.historyStartLabel.textContent = startLabel;
      elements.historyStart.setAttribute("aria-label", `已确认到达该数据源的历史起点，${chartClock.formatter.detail(candles[0].openTime)}`);
      elements.historyStart.style.left = `${marker.left}px`;
      elements.historyStart.style.top = `${(scale.timeAxisTop + bounds.height - 24) / 2}px`;
      elements.historyStart.style.width = `${marker.width}px`;
      elements.historyStart.style.setProperty("--start-anchor", `${marker.x - marker.left}px`);
      elements.historyStart.hidden = false;
    }
  }

  function tickCountdown(now: number): void {
    // The clock also ticks once during setup, before the chart is wired.
    if (crosshairScale && now >= read().patterns.deadline) scheduleDraw();
    if (countdownEnd === null) return;
    const text = remainingBarTime(countdownEnd, now);
    if (!text) {
      countdownEnd = null;
      schedulePriceLine();
    } else if (elements.currentPriceStatus.textContent !== text) elements.currentPriceStatus.textContent = text;
  }

  function drawCurrentPrice(): void {
    countdownEnd = null;
    if (priceLineFrame !== null) cancelAnimationFrame(priceLineFrame);
    priceLineFrame = null;
    elements.currentPrice.hidden = true;
    const bounds = elements.canvas.getBoundingClientRect();
    const context = prepareChartCanvas(elements.priceLine, bounds);
    if (!context) return;
    const { liveCandles, replaying, candles, selection, drawingController, chartStyle, chartToolbar, selectedInterval, chartClock } = read();
    const { price, stale, syncing } = liveCandles?.state ?? { price: null, stale: true, syncing: false };
    elements.feedIndicator.hidden = replaying || price === null;
    elements.feedIndicator.dataset.stale = String(stale || syncing);
    const cashStatus = selection?.marketSource === "eastmoney" ? (liveCandles?.state.marketClosed ? "休市" : "延时行情") : "";
    elements.feedIndicator.setAttribute("aria-label", stale ? "报价滞后" : syncing ? "正在同步 K 线" : cashStatus || "实时行情");
    if (!crosshairScale || candles.length === 0) return;
    const { plot, ticks } = crosshairScale;
    const position = price === null ? null : projectChartPriceLine(price, plot, crosshairScale);
    const labelTop = elements.axisCurrency.offsetTop + elements.axisCurrency.offsetHeight + 2;
    const latest = candles[candles.length - 1];
    const now = Date.now();
    if (position && !replaying && !cashStatus && chartToolbar.countdownVisible && !stale && !syncing && plot.height >= labelTop + 36) {
      countdownEnd = activeBarClose(latest.openTime, selectedInterval, now);
    }
    const statusText = replaying ? (latest.reference ? "参考价回放" : "回放") : stale ? "报价滞后" : syncing ? "同步 K 线…"
      : countdownEnd !== null ? remainingBarTime(countdownEnd, now) : cashStatus;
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
    const prior = candles[candles.length - 2];
    const rising = candleRising(chartStyle, latest,
      prior?.reference === latest.reference ? prior?.close : undefined, colors.appearance.previous);
    const lineColor = linePriceColor(chartStyle, crosshairScale, price);
    elements.currentPrice.style.setProperty("--line-color", lineColor);
    const color = stale || syncing ? colors.muted : lineColor || (rising ? colors.up : colors.down);
    if (position.lineY !== null && colors.appearance.priceStyle !== "hidden") {
      context.strokeStyle = color;
      strokeAxisLines(context, "horizontal", [position.lineY], plot.left, plot.left + plot.width, colors.appearance.priceStyle);
    }
    const prefix = position.edge === "above" ? "↑ " : position.edge === "below" ? "↓ " : "";
    const digits = productPriceDigits(selection?.product);
    const priceLabel = prefix + (digits === undefined || crosshairScale.relative
      ? formatScaleLabel(price, crosshairScale, plot.height, digits) : formatQuotePrice(price, digits));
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
    const current = selection?.marketSource === "bitget" ? "当前买一价 bid1" : cashStatus || "当前价格";
    const closeTime = countdownEnd === null ? "" : "，当前 K 线结束时间 " + chartClock.formatter.detail(countdownEnd);
    elements.currentPrice.setAttribute("aria-label",
      `${replaying ? "回放收盘价" : stale ? "最新 K 线价格，报价滞后" : syncing ? "最新 K 线价格，同步中" : current} ${formatQuotePrice(price, digits)} ${selection ? productQuoteCurrency(selection.product) : "USD"}，${currentSourceLabel()}${outside}${closeTime}`);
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
      frame.profile.inspect();
      if (!latestLegendShown) updateLegend(frame);
      return;
    }
    const { plot } = crosshairScale;
    const { viewport, candles, selection, chartClock } = frame;
    const point = { x: crosshairPointer.clientX - bounds.left, y: crosshairPointer.clientY - bounds.top };
    const axisTop = crosshairScale.timeAxisTop ?? plot.top + plot.height;
    const pane = panes.find(p => point.y >= p.top && point.y <= p.top + p.height);
    const area = pane ? { ...plot, top: pane.top, height: pane.height } : plot;
    const position = projectChartCrosshair(point, area, viewport, candles.length, pane ?? crosshairScale);
    if (!position) {
      frame.profile.inspect();
      if (!latestLegendShown) updateLegend(frame);
      return;
    }
    updateLegend(frame, position.rightMarginIndex === undefined ? position.index : undefined);
    frame.profile.inspect(pane ? undefined : position.price);

    const colors = chartColors();
    context.strokeStyle = colors.crosshair;
    strokeAxisLines(context, "vertical", [position.x], 0, axisTop, colors.appearance.crosshairStyle);
    strokeAxisLines(context, "horizontal", [position.y], plot.left, plot.left + plot.width, colors.appearance.crosshairStyle);

    const priceLabel = pane ? formatIndicatorValue(position.price, pane.series.item.kind, productPriceDigits(selection?.product))
      : formatScaleLabel(position.price, crosshairScale, plot.height, productPriceDigits(selection?.product));
    context.font = AXIS_FONT;
    const priceWidth = bounds.width - plot.left - plot.width;
    const labelTop = pane ? pane.top : elements.axisCurrency.offsetTop + elements.axisCurrency.offsetHeight + 2;
    elements.crosshairPrice.textContent = priceLabel;
    elements.crosshairPrice.style.left = `${plot.left + plot.width}px`;
    elements.crosshairPrice.style.top = `${Math.max(labelTop, Math.min(area.top + area.height - 20, position.y - 10))}px`;
    elements.crosshairPrice.style.width = `${priceWidth}px`;
    elements.crosshairPrice.hidden = false;
    const slot = position.index ?? position.rightMarginIndex;
    if (slot !== undefined) {
      const time = slotOpen(slot, { candles, intervalMs: candleIntervalDurationMs(frame.selectedInterval) });
      const timeLabel = chartClock.formatter.detail(time);
      const timeWidth = Math.min(plot.width, Math.ceil(context.measureText(timeLabel).width) + 16);
      elements.crosshairTime.textContent = timeLabel;
      elements.crosshairTime.style.left = `${Math.max(plot.left, Math.min(plot.left + plot.width - timeWidth, position.x - timeWidth / 2))}px`;
      elements.crosshairTime.style.top = `${(axisTop + bounds.height - 20) / 2}px`;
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

  function paintFrame(): void {
    drawCandles();
    read().drawingController.render();
    read().quickMeasure.render();
    drawCurrentPrice();
    drawCrosshair(true);
  }

  function scheduleDraw(): void {
    if (drawFrame === null) drawFrame = requestAnimationFrame(paintFrame);
  }

  function snapshot(options: SnapshotOptions) {
    crosshairPointer = null;
    if (drawFrame !== null) cancelAnimationFrame(drawFrame);
    drawCandles();
    const { drawingController } = read();
    try {
      // Cross-line tags share the price layer. Reflow ticks without those tags
      // when drawings are omitted, then restore the same interactive selection.
      drawingController.renderSnapshot(options.includeDrawings);
      drawCurrentPrice();
      return captureChartSnapshot(options);
    } finally {
      drawingController.render();
      drawCurrentPrice();
      drawCrosshair(true);
    }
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
    scheduleDraw, schedulePriceLine, drawCurrentPrice, tickCountdown, trackCrosshair, clearCrosshair, toggleCrosshair, snapshot,
  };
}
