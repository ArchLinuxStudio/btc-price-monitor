import type { Candle } from "./candle-history.js";
import type { ChartPlot } from "./chart-crosshair.js";
import { chartPriceTicks, formatAxisPrice } from "./chart-price-axis.js";
import { autoPriceRange, priceToY, yToPrice, type ChartPriceRange, type PriceScaleMode } from "./chart-price-scale.js";
import { layoutChartTimeAxis, type ChartTimeMark } from "./chart-time-axis.js";
import { candleBarGeometry, candleViewportBounds, type CandleViewport } from "./chart-viewport.js";

export interface ChartScale extends ChartPriceRange {
  readonly plot: ChartPlot;
  readonly mode: PriceScaleMode;
  readonly ticks: readonly { y: number; label: string }[];
}

export const AXIS_FONT = '12px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
const MAJOR_AXIS_FONT = "600 " + AXIS_FONT;
const chartStyle = getComputedStyle(document.documentElement);
const MIN_PRICE_AXIS_WIDTH = parseFloat(chartStyle.getPropertyValue("--price-axis-width"));
const TIME_AXIS_HEIGHT = parseFloat(chartStyle.getPropertyValue("--time-axis-height"));
export const CHART_COLORS = Object.freeze({
  grid: chartStyle.getPropertyValue("--chart-grid").trim(),
  border: chartStyle.getPropertyValue("--chart-border").trim(),
  text: chartStyle.getPropertyValue("--chart-axis-text").trim(),
  up: chartStyle.getPropertyValue("--chart-up").trim(),
  down: chartStyle.getPropertyValue("--chart-down").trim(),
  line: chartStyle.getPropertyValue("--selected").trim(),
  muted: chartStyle.getPropertyValue("--chart-muted").trim(),
  crosshair: chartStyle.getPropertyValue("--chart-crosshair").trim(),
});

/** Use the rounded backing dimensions themselves, including at fractional display scaling. */
export function prepareChartCanvas(canvas: HTMLCanvasElement, bounds: DOMRect): CanvasRenderingContext2D | null {
  const ratio = globalThis.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(bounds.width * ratio));
  const height = Math.max(1, Math.round(bounds.height * ratio));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext("2d");
  if (context && bounds.width > 0 && bounds.height > 0) {
    context.setTransform(width / bounds.width, 0, 0, height / bounds.height, 0, 0);
    context.clearRect(0, 0, bounds.width, bounds.height);
  }
  return context;
}

function pixelCenter(value: number, ratio: number): number {
  return (Math.floor(value * ratio) + 0.5) / ratio;
}

/** Marks, grids and inspection guides share the same one-device-pixel center. */
export function strokeAxisLines(
  context: CanvasRenderingContext2D, direction: "horizontal" | "vertical", positions: readonly number[],
  start: number, end: number, style: "solid" | "dotted" | "dashed" = "solid",
): void {
  const { a, d } = context.getTransform();
  const horizontal = direction === "horizontal";
  const across = horizontal ? d : a;
  const along = horizontal ? a : d;
  context.lineWidth = 1 / across;
  const period = Math.max(2, Math.round(4 * along));
  if (style === "dotted") context.setLineDash([1 / along, (period - 1) / along]);
  else if (style === "dashed") context.setLineDash([period / along, period / along]);
  else context.setLineDash([]);
  const from = Math.round(start * along) / along;
  const to = Math.round(end * along) / along;
  context.beginPath();
  for (const position of positions) {
    const center = pixelCenter(position, across);
    if (horizontal) {
      context.moveTo(from, center);
      context.lineTo(to, center);
    } else {
      context.moveTo(center, from);
      context.lineTo(center, to);
    }
  }
  context.stroke();
}

interface CandleFrame {
  readonly candles: readonly Candle[];
  readonly viewport: CandleViewport;
  readonly bounds: Pick<DOMRect, "width" | "height">;
  readonly horizontalGridEnabled: boolean;
  readonly verticalGridEnabled: boolean;
  readonly volumeVisible: boolean;
  readonly chartStyle: "candles" | "line";
  readonly tickMark: (time: number, previous: number | null) => ChartTimeMark;
  readonly startLabel: string | null;
  readonly currentPrice: number | null;
  readonly quoteDigits?: number;
  readonly legendHeight: number;
  readonly priceMode?: PriceScaleMode;
  readonly manualRange?: ChartPriceRange | null;
}

export function paintCandleFrame(context: CanvasRenderingContext2D, frame: CandleFrame) {
  const { candles, viewport, bounds, startLabel } = frame;
  const visibleBounds = candleViewportBounds(viewport, candles.length);
  const mode = frame.priceMode ?? "linear";
  let range = frame.manualRange;
  let volumeMax = 0;
  let lowest = Infinity;
  let highest = -Infinity;
  for (let index = visibleBounds.startIndex; index < visibleBounds.endIndex; index++) {
    const candle = candles[index];
    lowest = Math.min(lowest, candle.low);
    highest = Math.max(highest, candle.high);
    if (frame.volumeVisible) volumeMax = Math.max(volumeMax, candle.volume ?? 0);
  }
  const top = 0;
  const height = Math.max(1, bounds.height - top - TIME_AXIS_HEIGHT);
  if (!range || (mode === "log" && range.low <= 0)) {
    range = autoPriceRange(lowest, highest, mode);
    // Reserve space for the overlay legend without cutting the grid off below it.
    const clearance = Math.min(height / 4, frame.legendHeight + 4);
    if (priceToY(highest, { top, height }, range) < clearance) {
      const high = yToPrice(0, { top: clearance, height: height - clearance }, { ...range, high: highest });
      range = { ...range, high: Math.min(Number.MAX_VALUE, Math.max(range.high, high)) };
    }
  }
  const prices = { low: range.low, high: range.high, mode };
  const levels = chartPriceTicks(prices.low, prices.high, height, mode);
  const label = (value: number) => formatAxisPrice(value, prices, height, frame.quoteDigits);
  const ticks = levels.map(price => ({ y: priceToY(price, { top, height }, prices), label: label(price) }));
  context.font = AXIS_FONT;
  const priceLabels = [label(prices.low), label(prices.high), ...ticks.map(tick => tick.label)];
  if (frame.currentPrice !== null) {
    const arrow = frame.currentPrice < prices.low ? "↓ " : frame.currentPrice > prices.high ? "↑ " : "";
    priceLabels.push(arrow + label(frame.currentPrice));
  }
  const axisWidth = Math.max(MIN_PRICE_AXIS_WIDTH, ...priceLabels.map(value => Math.ceil(context.measureText(value).width) + 16));
  const plot = { left: 0, top, width: Math.max(1, bounds.width - axisWidth), height };
  const right = plot.left + plot.width;
  const bottom = plot.top + plot.height;
  const priceY = (price: number) => priceToY(price, plot, prices);
  const markerWidth = startLabel === null ? null : Math.ceil(context.measureText(startLabel).width) + 30;
  const axis = layoutChartTimeAxis(viewport, candles.length, plot,
    index => frame.tickMark(candles[index].openTime, index > 0 ? candles[index - 1].openTime : null),
    (text, major) => {
      context.font = major ? MAJOR_AXIS_FONT : AXIS_FONT;
      return context.measureText(text).width;
    }, markerWidth);

  const { spacing: slotWidth, bodyWidth } = candleBarGeometry(plot.width, viewport.count);
  const centerX = (index: number) => plot.left + (index + 0.5 - viewport.start) * slotWidth;
  const timeXs = axis.ticks.map(tick => centerX(tick.index));
  const priceYs = ticks.map(tick => tick.y);
  context.strokeStyle = CHART_COLORS.grid;
  if (frame.verticalGridEnabled) strokeAxisLines(context, "vertical", timeXs, 0, bottom, "dotted");
  if (frame.horizontalGridEnabled) strokeAxisLines(context, "horizontal", priceYs, plot.left, right, "dotted");
  context.strokeStyle = CHART_COLORS.border;
  strokeAxisLines(context, "vertical", [right], 0, bottom);
  strokeAxisLines(context, "horizontal", [bottom], 0, right);
  strokeAxisLines(context, "vertical", timeXs, bottom, bottom + 4);
  strokeAxisLines(context, "horizontal", priceYs, right, right + 4);

  const { a: xRatio, d: yRatio } = context.getTransform();
  // Odd body widths center exactly on the same backing pixel as the wick and crosshair.
  const targetWidth = Math.min(Math.round(bodyWidth * xRatio), Math.floor(slotWidth * xRatio) - 1);
  const bodyPixels = Math.max(1, targetWidth % 2 === 0 ? targetWidth - 1 : targetWidth);
  const halfBody = bodyPixels / (2 * xRatio);
  context.save();
  context.beginPath();
  context.rect(plot.left, plot.top, plot.width, plot.height);
  context.clip();
  if (volumeMax > 0) {
    context.save();
    context.globalAlpha = 0.35;
    const volumeHeight = plot.height * 0.16;
    const baseline = Math.round(bottom * yRatio) / yRatio;
    for (const rising of [false, true]) {
      context.fillStyle = rising ? CHART_COLORS.up : CHART_COLORS.down;
      context.beginPath();
      for (let index = visibleBounds.startIndex; index < visibleBounds.endIndex; index++) {
        const candle = candles[index];
        if (!candle.volume || (candle.close >= candle.open) !== rising) continue;
        const barHeight = Math.max(1, Math.round(candle.volume / volumeMax * volumeHeight * yRatio)) / yRatio;
        context.rect(pixelCenter(centerX(index), xRatio) - halfBody, baseline - barHeight, 2 * halfBody, barHeight);
      }
      context.fill();
    }
    context.restore();
  }

  context.lineWidth = 1 / xRatio;
  context.setLineDash([]);
  context.beginPath();
  for (let index = visibleBounds.startIndex; index < visibleBounds.endIndex; index++) {
    const candle = candles[index];
    const x = pixelCenter(centerX(index), xRatio);
    const closeY = priceY(candle.close);
    if (frame.chartStyle === "line") {
      if (index === visibleBounds.startIndex) context.moveTo(x, closeY);
      context.lineTo(x, closeY);
      continue;
    }
    const openY = priceY(candle.open);
    const color = candle.close >= candle.open ? CHART_COLORS.up : CHART_COLORS.down;
    context.strokeStyle = color;
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(x, Math.floor(priceY(candle.high) * yRatio) / yRatio);
    context.lineTo(x, (Math.floor(priceY(candle.low) * yRatio) + 1) / yRatio);
    context.stroke();
    const firstRow = Math.floor(Math.min(openY, closeY) * yRatio);
    const lastRow = Math.floor(Math.max(openY, closeY) * yRatio);
    context.fillRect(x - halfBody, firstRow / yRatio, bodyPixels / xRatio, (lastRow - firstRow + 1) / yRatio);
  }
  if (frame.chartStyle === "line") {
    context.strokeStyle = CHART_COLORS.line;
    context.lineWidth = 2;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.stroke();
  }
  context.restore();

  context.fillStyle = CHART_COLORS.text;
  context.textBaseline = "middle";
  context.textAlign = "center";
  for (const tick of axis.ticks) {
    context.font = tick.major ? MAJOR_AXIS_FONT : AXIS_FONT;
    context.fillText(tick.label, tick.x, bottom + TIME_AXIS_HEIGHT / 2);
  }
  return { scale: { plot, ...prices, ticks }, startMarker: axis.startMarker };
}
