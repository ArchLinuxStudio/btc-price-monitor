import type { Candle } from "./candle-intervals.js";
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

function readChartColors() {
  const style = getComputedStyle(document.documentElement);
  const color = (name: string) => style.getPropertyValue(name).trim();
  return {
    grid: color("--chart-grid"),
    border: color("--chart-border"),
    text: color("--chart-axis-text"),
    up: color("--chart-up"),
    down: color("--chart-down"),
    volumeUp: color("--volume-up"),
    volumeDown: color("--volume-down"),
    line: color("--chart-line"),
    muted: color("--chart-muted"),
    crosshair: color("--chart-crosshair"),
  };
}

// Cache resolved CSS colors across frames, including independent crosshair paints.
let palette: { theme: string | undefined; colors: ReturnType<typeof readChartColors> } | undefined;
export function chartColors() {
  const theme = document.documentElement.dataset.theme;
  if (!palette || palette.theme !== theme) palette = { theme, colors: readChartColors() };
  return palette.colors;
}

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
  readonly tickMark: (candle: Candle, previous: number | null) => ChartTimeMark;
  readonly startLabel: string | null;
  readonly currentPrice: number | null;
  readonly quoteDigits?: number;
  readonly legendHeight: number;
  readonly priceMode?: PriceScaleMode;
  readonly manualRange?: ChartPriceRange | null;
}

export function paintCandleFrame(context: CanvasRenderingContext2D, frame: CandleFrame) {
  const colors = chartColors();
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
  const volumeHeight = volumeMax > 0 ? height * 0.16 : 0;
  if (!range || (mode === "log" && range.low <= 0)) {
    range = autoPriceRange(lowest, highest, mode);
    // Fit the wicks between the legend and the histogram. The axes and drawing
    // layers still use the full plot, including the space behind both overlays.
    if (highest > lowest) {
      const above = Math.min(height / 4, Math.max(frame.legendHeight + 4, priceToY(highest, { top, height }, range)));
      const below = Math.min(height / 4, Math.max(volumeHeight ? volumeHeight + 5 : 0,
        height - priceToY(lowest, { top, height }, range)));
      const interior = { top: above, height: height - above - below };
      const extrema = { low: lowest, high: highest, mode };
      range = {
        low: Math.max(mode === "log" ? Number.MIN_VALUE : 0, yToPrice(height, interior, extrema)),
        high: Math.min(Number.MAX_VALUE, yToPrice(0, interior, extrema)),
        mode,
      };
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
    index => frame.tickMark(candles[index], index > 0 ? candles[index - 1].openTime : null),
    (text, major) => {
      context.font = major ? MAJOR_AXIS_FONT : AXIS_FONT;
      return context.measureText(text).width;
    }, markerWidth);

  const { spacing: slotWidth, bodyWidth } = candleBarGeometry(plot.width, viewport.count);
  const centerX = (index: number) => plot.left + (index + 0.5 - viewport.start) * slotWidth;
  const timeXs = axis.ticks.map(tick => centerX(tick.index));
  const priceYs = ticks.map(tick => tick.y);
  context.strokeStyle = colors.grid;
  if (frame.verticalGridEnabled) strokeAxisLines(context, "vertical", timeXs, 0, bottom, "dotted");
  if (frame.horizontalGridEnabled) strokeAxisLines(context, "horizontal", priceYs, plot.left, right, "dotted");
  context.strokeStyle = colors.border;
  strokeAxisLines(context, "vertical", [right], 0, bottom);
  strokeAxisLines(context, "horizontal", [bottom], 0, right);
  strokeAxisLines(context, "vertical", timeXs, bottom, bottom + 4);
  strokeAxisLines(context, "horizontal", priceYs, right, right + 4);

  const { a: xRatio, d: yRatio } = context.getTransform();
  // Odd body widths center exactly on the same backing pixel as the wick and crosshair.
  const nearestOdd = 2 * Math.floor(bodyWidth * xRatio / 2) + 1;
  const maxOddWithGap = 2 * Math.floor(slotWidth * xRatio / 2) - 1;
  const bodyPixels = Math.max(1, Math.min(nearestOdd, maxOddWithGap));
  const halfBody = bodyPixels / (2 * xRatio);
  context.save();
  context.beginPath();
  context.rect(plot.left, plot.top, plot.width, plot.height);
  context.clip();
  if (volumeMax > 0) {
    context.save();
    context.globalAlpha = 0.5;
    const baseline = Math.round(bottom * yRatio) / yRatio;
    for (const rising of [false, true]) {
      context.fillStyle = rising ? colors.volumeUp : colors.volumeDown;
      context.beginPath();
      // Equal-color bars on the same device pixel overlap from the baseline.
      // Paint their union once, retaining the tallest bar in each color.
      let column = 0, peak = 0;
      const paintColumn = () => {
        if (!peak) return;
        const height = Math.max(1, Math.round(peak / volumeMax * volumeHeight * yRatio)) / yRatio;
        context.rect(column - halfBody, baseline - height, 2 * halfBody, height);
      };
      for (let index = visibleBounds.startIndex; index < visibleBounds.endIndex; index++) {
        const candle = candles[index];
        if (!candle.volume || (candle.close >= candle.open) !== rising) continue;
        const x = pixelCenter(centerX(index), xRatio);
        if (x !== column) {
          paintColumn();
          column = x;
          peak = 0;
        }
        peak = Math.max(peak, candle.volume);
      }
      paintColumn();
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
    if (frame.chartStyle === "line") {
      const closeY = priceY(candle.close);
      if (index === visibleBounds.startIndex) context.moveTo(x, closeY);
      context.lineTo(x, closeY);
      continue;
    }
    const color = candle.close >= candle.open ? colors.up : colors.down;
    context.fillStyle = color;
    const highRow = Math.floor(priceY(candle.high) * yRatio);
    const lowRow = Math.floor(priceY(candle.low) * yRatio);
    // At one physical pixel the body is wholly inside its wick. Keep the
    // original candle order and color without stroking a path for every bar.
    if (bodyPixels === 1) {
      context.fillRect(x - halfBody, highRow / yRatio, 1 / xRatio, (lowRow - highRow + 1) / yRatio);
      continue;
    }
    const openY = priceY(candle.open);
    const closeY = priceY(candle.close);
    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(x, highRow / yRatio);
    context.lineTo(x, (lowRow + 1) / yRatio);
    context.stroke();
    const firstRow = Math.floor(Math.min(openY, closeY) * yRatio);
    const lastRow = Math.floor(Math.max(openY, closeY) * yRatio);
    context.fillRect(x - halfBody, firstRow / yRatio, bodyPixels / xRatio, (lastRow - firstRow + 1) / yRatio);
  }
  if (frame.chartStyle === "line") {
    context.strokeStyle = colors.line;
    context.lineWidth = 2;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.stroke();
  }
  context.restore();

  context.fillStyle = colors.text;
  context.textBaseline = "middle";
  context.textAlign = "center";
  for (const tick of axis.ticks) {
    context.font = tick.major ? MAJOR_AXIS_FONT : AXIS_FONT;
    context.fillText(tick.label, tick.x, bottom + TIME_AXIS_HEIGHT / 2);
  }
  return { scale: { plot, ...prices, ticks }, startMarker: axis.startMarker };
}
