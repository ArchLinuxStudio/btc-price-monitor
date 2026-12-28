import type { Candle } from "./candle-intervals.js";
import type { ChartPlot } from "./chart-crosshair.js";
import type { IndicatorSeries } from "./chart-indicator-model.js";
import { chartPriceTicks, formatAxisPrice } from "./chart-price-axis.js";
import { autoPriceRange, priceToY, yToPrice, type ChartPriceRange, type PriceScaleMode } from "./chart-price-scale.js";
import { layoutChartTimeAxis, slotOpen, type ChartTimeMark } from "./chart-time-axis.js";
import { candleBarGeometry, candleViewportBounds, type CandleViewport } from "./chart-viewport.js";

export type ChartStyle = "candles" | "hollow" | "bars" | "line" | "area";

/** Hollow bodies encode open versus close, but their color compares consecutive closes. */
export function candleRising(style: ChartStyle, candle: Pick<Candle, "open" | "close">, previousClose?: number): boolean {
  return candle.close >= (style === "hollow" ? previousClose ?? candle.open : candle.open);
}

export interface ChartScale extends ChartPriceRange {
  readonly plot: ChartPlot;
  readonly timeAxisTop?: number;
  readonly mode: PriceScaleMode;
  readonly ticks: readonly { y: number; label: string }[];
}

export const AXIS_FONT = '12px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
const MAJOR_AXIS_FONT = "600 " + AXIS_FONT;
const chartStyle = getComputedStyle(document.documentElement);
const MIN_PRICE_AXIS_WIDTH = parseFloat(chartStyle.getPropertyValue("--price-axis-width"));
export const TIME_AXIS_HEIGHT = parseFloat(chartStyle.getPropertyValue("--time-axis-height"));

function readChartColors() {
  const style = getComputedStyle(document.documentElement);
  const color = (name: string) => style.getPropertyValue(name).trim();
  const light = document.documentElement.dataset.theme === "light";
  return {
    grid: color("--chart-grid"),
    border: color("--chart-axis-border"),
    text: color("--chart-axis-text"),
    up: color("--chart-up"),
    down: color("--chart-down"),
    volumeUp: color("--volume-up"),
    volumeDown: color("--volume-down"),
    // Match the 8-bit alpha of rgba(..., 0.5) on black. Canvas globalAlpha can truncate to 127.
    volumeAlpha: light ? 0.5 : 128 / 255,
    line: light ? color("--chart-line") : null,
    muted: color("--chart-muted"),
    crosshair: color("--chart-crosshair"),
  };
}

// Supercharts uses the full plot height for its dark line gradient, including on log scales.
function gradientColor(fraction: number): string {
  const t = Math.max(0, Math.min(1, fraction));
  const channel = (top: number, bottom: number) => Math.round(top + (bottom - top) * t);
  return `rgb(${channel(213, 0)}, ${channel(0, 188)}, ${channel(249, 229)})`;
}

/** Empty removes the line override so candles and the light theme retain their directional colors. */
export function linePriceColor(style: ChartStyle, scale: ChartScale, price: number): string {
  if ((style !== "line" && style !== "area") || chartColors().line !== null) return "";
  const { plot } = scale;
  return gradientColor((priceToY(price, plot, scale) - plot.top) / plot.height);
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
  readonly intervalMs: number;
  readonly viewport: CandleViewport;
  readonly bounds: Pick<DOMRect, "width" | "height">;
  readonly horizontalGridEnabled: boolean;
  readonly verticalGridEnabled: boolean;
  readonly volumeVisible: boolean;
  readonly chartStyle: ChartStyle;
  readonly tickMark: (time: Candle | number, previous: number | null) => ChartTimeMark;
  readonly startLabel: string | null;
  readonly currentPrice: number | null;
  readonly quoteDigits?: number;
  readonly legendHeight: number;
  readonly priceMode?: PriceScaleMode;
  readonly manualRange?: ChartPriceRange | null;
  readonly paneHeight?: number;
  readonly overlays?: readonly IndicatorSeries[];
}

export function paintCandleFrame(context: CanvasRenderingContext2D, frame: CandleFrame) {
  const colors = chartColors();
  const { candles, viewport, bounds, startLabel } = frame;
  const visibleBounds = candleViewportBounds(viewport, candles.length);
  const mode = frame.priceMode ?? "linear";
  let range = frame.manualRange;
  let volumeMax = 0;
  let referenceEnd = visibleBounds.startIndex;
  let lowest = Infinity;
  let highest = -Infinity;
  for (let index = visibleBounds.startIndex; index < visibleBounds.endIndex; index++) {
    const candle = candles[index];
    if (candle.reference) referenceEnd = index + 1;
    lowest = Math.min(lowest, candle.low);
    highest = Math.max(highest, candle.high);
    if (frame.volumeVisible) volumeMax = Math.max(volumeMax, candle.volume ?? 0);
  }
  if (!range) {
    for (const series of frame.overlays ?? []) {
      for (const line of series.values) {
        for (let i = visibleBounds.startIndex; i < visibleBounds.endIndex; i++) {
          const value = line[i];
          if (!Number.isFinite(value) || (mode === "log" && value <= 0)) continue;
          lowest = Math.min(lowest, Math.max(0, value));
          highest = Math.max(highest, value);
        }
      }
    }
  }
  const top = 0;
  const timeAxisTop = bounds.height - TIME_AXIS_HEIGHT;
  const height = Math.max(1, timeAxisTop - top - (frame.paneHeight ?? 0));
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
    (index, previous) => frame.tickMark(candles[index] ?? slotOpen(index, frame),
      previous < 0 ? null : slotOpen(previous, frame)),
    (text, major) => {
      context.font = major ? MAJOR_AXIS_FONT : AXIS_FONT;
      return context.measureText(text).width;
    }, markerWidth);

  const { spacing: slotWidth, bodyWidth } = candleBarGeometry(plot.width, viewport.count);
  const centerX = (index: number) => plot.left + (index + 0.5 - viewport.start) * slotWidth;
  const reference = referenceEnd > visibleBounds.startIndex ? {
    left: Math.max(plot.left, plot.left - viewport.start * slotWidth),
    right: Math.min(right, plot.left + (referenceEnd - viewport.start) * slotWidth),
    boundary: referenceEnd < visibleBounds.endIndex,
  } : null;
  const timeXs = axis.ticks.map(tick => centerX(tick.index));
  const priceYs = ticks.map(tick => tick.y);
  context.strokeStyle = colors.grid;
  if (frame.verticalGridEnabled) strokeAxisLines(context, "vertical", timeXs, 0, timeAxisTop, "dotted");
  if (frame.horizontalGridEnabled) strokeAxisLines(context, "horizontal", priceYs, plot.left, right, "dotted");
  context.strokeStyle = colors.border;
  strokeAxisLines(context, "vertical", [right], 0, timeAxisTop);
  strokeAxisLines(context, "horizontal", [timeAxisTop], 0, right);
  strokeAxisLines(context, "vertical", timeXs, timeAxisTop, timeAxisTop + 4);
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
    context.globalAlpha = colors.volumeAlpha;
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

  const closingSeries = frame.chartStyle === "line" || frame.chartStyle === "area";
  context.lineWidth = 1 / xRatio;
  context.setLineDash([]);
  context.beginPath();
  for (let index = visibleBounds.startIndex; index < visibleBounds.endIndex; index++) {
    const candle = candles[index];
    const x = pixelCenter(centerX(index), xRatio);
    if (closingSeries) {
      const closeY = priceY(candle.close);
      if (index === visibleBounds.startIndex) context.moveTo(x, closeY);
      context.lineTo(x, closeY);
      continue;
    }
    const previous = candles[index - 1];
    const priorClose = previous?.reference === candle.reference ? previous?.close : undefined;
    const color = candleRising(frame.chartStyle, candle, priorClose) ? colors.up : colors.down;
    context.fillStyle = color;
    const highRow = Math.floor(priceY(candle.high) * yRatio);
    const lowRow = Math.floor(priceY(candle.low) * yRatio);
    // At one physical pixel the body is wholly inside its wick. Keep the
    // original candle order and color without stroking a path for every bar.
    if (bodyPixels === 1) {
      context.fillRect(x - halfBody, highRow / yRatio, 1 / xRatio, (lowRow - highRow + 1) / yRatio);
      continue;
    }
    const openRow = Math.floor(priceY(candle.open) * yRatio);
    const closeRow = Math.floor(priceY(candle.close) * yRatio);
    const firstRow = Math.min(openRow, closeRow);
    const lastRow = Math.max(openRow, closeRow);
    if (frame.chartStyle === "bars") {
      // Center stem, left opening tick and right closing tick, each one backing pixel thick.
      const halfStem = 0.5 / xRatio;
      context.fillRect(x - halfStem, highRow / yRatio, 2 * halfStem, (lowRow - highRow + 1) / yRatio);
      context.fillRect(x - halfBody, openRow / yRatio, halfBody - halfStem, 1 / yRatio);
      context.fillRect(x + halfStem, closeRow / yRatio, halfBody - halfStem, 1 / yRatio);
      continue;
    }
    if (frame.chartStyle === "hollow" && candle.close > candle.open && lastRow - firstRow > 1) {
      // Split the wick at the body edges so a transparent center reveals the grid and studies.
      const left = x - halfBody;
      const wick = x - 0.5 / xRatio;
      context.fillRect(wick, highRow / yRatio, 1 / xRatio, (firstRow - highRow) / yRatio);
      context.fillRect(wick, (lastRow + 1) / yRatio, 1 / xRatio, (lowRow - lastRow) / yRatio);
      context.fillRect(left, firstRow / yRatio, 2 * halfBody, 1 / yRatio);
      context.fillRect(left, lastRow / yRatio, 2 * halfBody, 1 / yRatio);
      const interior = (lastRow - firstRow - 1) / yRatio;
      context.fillRect(left, (firstRow + 1) / yRatio, 1 / xRatio, interior);
      context.fillRect(x + halfBody - 1 / xRatio, (firstRow + 1) / yRatio, 1 / xRatio, interior);
      continue;
    }
    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(x, highRow / yRatio);
    context.lineTo(x, (lowRow + 1) / yRatio);
    context.stroke();
    context.fillRect(x - halfBody, firstRow / yRatio, bodyPixels / xRatio, (lastRow - firstRow + 1) / yRatio);
  }
  if (closingSeries) {
    if (colors.line === null) {
      const gradient = context.createLinearGradient(0, plot.top, 0, bottom);
      gradient.addColorStop(0, gradientColor(0));
      gradient.addColorStop(1, gradientColor(1));
      context.strokeStyle = gradient;
    } else {
      context.strokeStyle = colors.line;
    }
    context.lineWidth = 2;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.stroke();
    if (frame.chartStyle === "area" && visibleBounds.endIndex > visibleBounds.startIndex) {
      // Close only the fill at the baseline. Never shade the projected future slots.
      const wash = context.createLinearGradient(0, plot.top, 0, bottom);
      wash.addColorStop(0, colors.line ?? gradientColor(0));
      if (colors.line === null) wash.addColorStop(0.55, "rgba(96, 103, 238, 0.5)");
      wash.addColorStop(1, "transparent");
      context.fillStyle = wash;
      context.globalAlpha = 0.32;
      context.lineTo(pixelCenter(centerX(visibleBounds.endIndex - 1), xRatio), bottom);
      context.lineTo(pixelCenter(centerX(visibleBounds.startIndex), xRatio), bottom);
      context.fill();
    }
  }
  context.restore();

  context.fillStyle = colors.text;
  context.textBaseline = "middle";
  context.textAlign = "center";
  for (const tick of axis.ticks) {
    context.font = tick.major ? MAJOR_AXIS_FONT : AXIS_FONT;
    context.fillText(tick.label, tick.x, timeAxisTop + TIME_AXIS_HEIGHT / 2);
  }
  return { scale: { plot, ...prices, ticks, timeAxisTop }, startMarker: axis.startMarker, reference };
}
