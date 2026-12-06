import type { Candle } from "./candle-history.js";
import type { ChartPlot } from "./chart-crosshair.js";
import { chartPriceTicks, formatAxisPrice } from "./chart-price-axis.js";
import { autoPriceRange, priceToY, type ChartPriceRange, type PriceScaleMode } from "./chart-price-scale.js";
import { layoutChartTimeAxis } from "./chart-time-axis.js";
import { candleBarGeometry, candleViewportBounds, type CandleViewport } from "./chart-viewport.js";

export interface ChartScale extends ChartPriceRange {
  readonly plot: ChartPlot;
  readonly mode: PriceScaleMode;
  readonly ticks: readonly { y: number; label: string }[];
}

export const AXIS_FONT = '500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const chartStyle = getComputedStyle(document.documentElement);
const PRICE_AXIS_WIDTH = parseFloat(chartStyle.getPropertyValue("--price-axis-width"));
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

export function chartPlot(width: number, height: number): ChartPlot {
  const left = 4;
  // Leave room above the highest price tag for the quote currency in the scale header.
  const top = 42;
  return {
    left,
    top,
    width: Math.max(1, width - left - PRICE_AXIS_WIDTH),
    height: Math.max(1, height - top - TIME_AXIS_HEIGHT),
  };
}

/** Keep candles and every overlay in the same CSS-pixel coordinate system. */
export function prepareChartCanvas(canvas: HTMLCanvasElement, bounds: DOMRect): CanvasRenderingContext2D | null {
  const ratio = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1));
  const width = Math.max(1, Math.round(bounds.width * ratio));
  const height = Math.max(1, Math.round(bounds.height * ratio));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext("2d");
  if (context) {
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, bounds.width, bounds.height);
  }
  return context;
}

interface CandleFrame {
  readonly candles: readonly Candle[];
  readonly viewport: CandleViewport;
  readonly plot: ChartPlot;
  readonly gridEnabled: boolean;
  readonly chartStyle: "candles" | "line";
  readonly tickLabel: (time: number, previous: number | null) => string;
  readonly startLabel: string | null;
  readonly priceMode?: PriceScaleMode;
  readonly manualRange?: ChartPriceRange | null;
}

export function paintCandleFrame(context: CanvasRenderingContext2D, frame: CandleFrame) {
  const { candles, viewport, plot, gridEnabled, tickLabel, startLabel } = frame;
  const visibleBounds = candleViewportBounds(viewport, candles.length);
  const mode = frame.priceMode ?? "linear";
  let range = frame.manualRange;
  if (!range || (mode === "log" && range.low <= 0)) {
    let lowest = Number.POSITIVE_INFINITY;
    let highest = Number.NEGATIVE_INFINITY;
    for (let index = visibleBounds.startIndex; index < visibleBounds.endIndex; index += 1) {
      lowest = Math.min(lowest, candles[index].low);
      highest = Math.max(highest, candles[index].high);
    }
    range = autoPriceRange(lowest, highest, mode);
  }
  const prices = { low: range.low, high: range.high, mode };
  const priceY = (price: number): number => priceToY(price, plot, prices);
  const ticks = chartPriceTicks(prices.low, prices.high, plot.height, mode)
    .map((price) => ({ y: priceY(price), label: formatAxisPrice(price, prices, plot.height) }));

  context.font = AXIS_FONT;
  context.textBaseline = "middle";
  context.lineWidth = 1;
  const axis = layoutChartTimeAxis(viewport, candles.length, plot,
    (index, previous) => context.measureText(tickLabel(candles[index].openTime, previous === null ? null : candles[previous].openTime)).width,
    startLabel === null ? null : Math.ceil(context.measureText(startLabel).width) + 30);
  if (gridEnabled) {
    context.strokeStyle = CHART_COLORS.grid;
    context.beginPath();
    for (const tick of axis.ticks) {
      const x = Math.round(plot.left + (tick.index + 0.5 - viewport.start) / viewport.count * plot.width) + 0.5;
      context.moveTo(x, 0);
      context.lineTo(x, plot.top + plot.height);
    }
    for (const { y } of ticks) {
      context.moveTo(plot.left, Math.round(y) + 0.5);
      context.lineTo(plot.left + plot.width, Math.round(y) + 0.5);
    }
    context.stroke();
  }
  context.strokeStyle = CHART_COLORS.border;
  context.beginPath();
  context.moveTo(plot.left + plot.width + 0.5, 0);
  context.lineTo(plot.left + plot.width + 0.5, plot.top + plot.height + 0.5);
  context.lineTo(0, plot.top + plot.height + 0.5);
  context.stroke();

  const { spacing: slotWidth, bodyWidth } = candleBarGeometry(plot.width, viewport.count);
  context.lineWidth = Math.min(1, bodyWidth);
  context.save();
  context.beginPath();
  context.rect(plot.left, plot.top, plot.width, plot.height);
  context.clip();
  context.beginPath();
  for (let index = visibleBounds.startIndex; index < visibleBounds.endIndex; index += 1) {
    const candle = candles[index];
    const x = plot.left + (index + 0.5 - viewport.start) * slotWidth;
    const closeY = priceY(candle.close);
    if (frame.chartStyle === "line") {
      if (index === visibleBounds.startIndex) context.moveTo(x, closeY);
      context.lineTo(x, closeY);
      continue;
    }
    const openY = priceY(candle.open);
    const highY = priceY(candle.high);
    const lowY = priceY(candle.low);
    const color = candle.close >= candle.open ? CHART_COLORS.up : CHART_COLORS.down;

    context.strokeStyle = color;
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(x, highY);
    context.lineTo(x, lowY);
    context.stroke();
    const bodyTop = Math.min(openY, closeY);
    const bodyHeight = Math.max(1, Math.abs(closeY - openY));
    context.fillRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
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
  context.textBaseline = "top";
  let previousTick: number | null = null;
  for (const tick of axis.ticks) {
    const time = candles[tick.index].openTime;
    context.textAlign = "center";
    context.fillText(frame.tickLabel(time, previousTick), tick.x, plot.top + plot.height + 8);
    previousTick = time;
  }
  return { scale: { plot, ...prices, ticks }, startMarker: axis.startMarker };
}
