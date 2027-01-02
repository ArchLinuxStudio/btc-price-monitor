import type { Candle } from "./candle-intervals.js";
import type { AnchoredVwap } from "./chart-anchors.js";
import { parseAppearance } from "./chart-appearance-model.js";
import type { ChartPlot } from "./chart-crosshair.js";
import { isClosingSeries, type ChartStyle } from "./chart-style.js";
import { visibleWickExtrema } from "./chart-range-marks.js";
import type { IndicatorSeries } from "./chart-indicator-model.js";
import { formatAxisPrice, formatScaleLabel, relativeAxis, scalePriceTicks, type RelativeAxis, type RelativeMode } from "./chart-price-axis.js";
import { paintWatermark, visibleCloses } from "./chart-guides.js";
import { autoPriceRange, priceToY, yToPrice, type ChartPriceRange, type PriceScaleMode } from "./chart-price-scale.js";
import { layoutChartTimeAxis, slotOpen, type ChartTimeMark } from "./chart-time-axis.js";
import { candleBarGeometry, candleViewportBounds, type CandleViewport } from "./chart-viewport.js";

export type { ChartStyle };

/** Hollow candles always compare closes. Regular candles can opt in without changing body geometry. */
export function candleRising(style: ChartStyle, candle: Pick<Candle, "open" | "close">, previousClose?: number,
  previous = false): boolean {
  const compareCloses = style === "hollow" || (style === "candles" && previous);
  return candle.close >= (compareCloses ? previousClose ?? candle.open : candle.open);
}

export interface ChartScale extends ChartPriceRange {
  readonly relative?: RelativeAxis;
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

function readChartColors(raw: string | undefined) {
  const style = getComputedStyle(document.documentElement);
  const color = (name: string) => style.getPropertyValue(name).trim();
  const light = document.documentElement.dataset.theme === "light";
  const appearance = parseAppearance(raw, light ? "light" : "dark");
  return {
    light, appearance,
    background: color("--pane"),
    grid: color("--chart-grid"),
    border: color("--chart-axis-border"),
    text: color("--chart-axis-text"),
    up: color("--chart-up"),
    down: color("--chart-down"),
    volumeUp: color("--volume-up"),
    volumeDown: color("--volume-down"),
    // Match the 8-bit alpha of rgba(..., 0.5). Canvas globalAlpha can truncate to 127.
    volumeAlpha: !light && appearance.volumeOpacity === 50 ? 128 / 255 : appearance.volumeOpacity / 100,
    line: light ? color("--chart-line") : null,
    highLow: color("--focus"),
    mean: color("--guide-mean"),
    muted: color("--chart-muted"),
    crosshair: color("--chart-crosshair"),
  };
}

export type ChartSurfaceColors = Pick<ReturnType<typeof readChartColors>, "light" | "background">;

// Supercharts uses the full plot height for its dark line gradient, including on log scales.
function gradientColor(fraction: number): string {
  const t = Math.max(0, Math.min(1, fraction));
  const channel = (top: number, bottom: number) => Math.round(top + (bottom - top) * t);
  return `rgb(${channel(213, 0)}, ${channel(0, 188)}, ${channel(249, 229)})`;
}

/** Empty removes the line override so candles and the light theme retain their directional colors. */
export function linePriceColor(style: ChartStyle, scale: ChartScale, price: number): string {
  if (!isClosingSeries(style) || chartColors().line !== null) return "";
  const { plot } = scale;
  return gradientColor((priceToY(price, plot, scale) - plot.top) / plot.height);
}

// Cache resolved CSS colors across frames, including independent crosshair paints.
let palette: { theme?: string; appearance?: string; colors: ReturnType<typeof readChartColors> } | undefined;
export function chartColors() {
  const { theme, appearance } = document.documentElement.dataset;
  if (!palette || palette.theme !== theme || palette.appearance !== appearance) {
    palette = { theme, appearance, colors: readChartColors(appearance) };
  }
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
  readonly rangeMarksVisible?: boolean;
  readonly tickMark: (time: Candle | number, previous: number | null) => ChartTimeMark;
  readonly startLabel: string | null;
  readonly currentPrice: number | null;
  readonly quoteDigits?: number;
  readonly legendHeight: number;
  readonly priceMode?: PriceScaleMode;
  readonly relativeMode?: RelativeMode;
  readonly meanVisible?: boolean;
  readonly periodBreaks?: ChartTimeMark["boundary"];
  readonly anchoredVwap?: Pick<AnchoredVwap, "valueAt">;
  readonly watermark?: string;
  readonly manualRange?: ChartPriceRange | null;
  readonly paneHeight?: number;
  readonly overlays?: readonly IndicatorSeries[];
}

const MIN_RANGE_LABEL_SLOT = 32;

function measureCandleFrame(context: CanvasRenderingContext2D, frame: CandleFrame, viewport: CandleViewport) {
  const { candles, bounds } = frame;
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
    if (!range && frame.anchoredVwap) {
      const weighted = frame.anchoredVwap.valueAt(index);
      if (Number.isFinite(weighted) && weighted > 0) {
        lowest = Math.min(lowest, weighted);
        highest = Math.max(highest, weighted);
      }
    }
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
      // Only reserve label space when individual high-low bars can carry readable values.
      const room = frame.chartStyle === "high-low"
        && (bounds.width - MIN_PRICE_AXIS_WIDTH) / viewport.count >= MIN_RANGE_LABEL_SLOT ? 19 : 0;
      const above = Math.min(height / 4, Math.max(frame.legendHeight + 4 + room, priceToY(highest, { top, height }, range)));
      const below = Math.min(height / 4, Math.max((volumeHeight ? volumeHeight + 5 : 0) + room,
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
  const { base, mean } = visibleCloses(candles, viewport, !!frame.meanVisible);
  const relative = relativeAxis(frame.relativeMode, base?.close ?? 0, range, height);
  const prices = { low: range.low, high: range.high, mode, relative };
  const levels = scalePriceTicks(prices, height);
  const label = (value: number) => formatScaleLabel(value, prices, height, frame.quoteDigits);
  const ticks = levels.map(price => ({ y: priceToY(price, { top, height }, prices), label: label(price) }));
  context.font = AXIS_FONT;
  const priceLabels = [label(prices.low), label(prices.high), ...ticks.map(tick => tick.label)];
  if (frame.currentPrice !== null) {
    const arrow = frame.currentPrice < prices.low ? "↓ " : frame.currentPrice > prices.high ? "↑ " : "";
    priceLabels.push(arrow + label(frame.currentPrice));
  }
  const axisWidth = Math.max(MIN_PRICE_AXIS_WIDTH, ...priceLabels.map(value => Math.ceil(context.measureText(value).width) + 16));
  const plot = { left: 0, top, width: Math.max(1, bounds.width - axisWidth), height };
  return { plot, prices, ticks, timeAxisTop, visibleBounds, referenceEnd, volumeMax, volumeHeight, base, mean };
}

export function paintCandleFrame(
  context: CanvasRenderingContext2D,
  frame: CandleFrame,
  fitPlotWidth?: (width: number) => CandleViewport,
) {
  const colors = chartColors();
  const { candles, startLabel } = frame;
  let viewport = frame.viewport;
  let layout = measureCandleFrame(context, frame, viewport);
  // A wider price label can reduce the plot. Only remeasure on a strict
  // reduction, so all layers use the final scale on this same repaint.
  while (fitPlotWidth) {
    const fitted = fitPlotWidth(layout.plot.width);
    if (fitted.count >= viewport.count) break;
    viewport = fitted;
    layout = measureCandleFrame(context, frame, viewport);
  }
  const { plot, prices, ticks, timeAxisTop, visibleBounds, referenceEnd, volumeMax, volumeHeight } = layout;
  const right = plot.left + plot.width;
  const bottom = plot.top + plot.height;
  const priceY = (price: number) => priceToY(price, plot, prices);
  const markerWidth = startLabel === null ? null : Math.ceil(context.measureText(startLabel).width) + 30;
  const breaks: number[] = [];
  const axis = layoutChartTimeAxis(viewport, candles.length, plot,
    (index, previous) => {
      const mark = frame.tickMark(candles[index] ?? slotOpen(index, frame),
        previous < 0 ? null : slotOpen(previous, frame));
      // Reuse the time axis pass but keep real boundaries even when the date
      // label is suppressed. Projected dates are never observed boundaries.
      const unit = frame.periodBreaks;
      if (unit && mark.boundary && index > 0 && index < candles.length
        && (unit === "day" || mark.boundary === unit || mark.boundary === "year")) breaks.push(index);
      return mark;
    },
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
  if (frame.watermark) paintWatermark(context, plot, frame.watermark, colors.text);
  context.strokeStyle = colors.grid;
  const { appearance } = colors;
  if (frame.verticalGridEnabled) strokeAxisLines(context, "vertical", timeXs, 0, timeAxisTop, appearance.gridStyle);
  if (frame.horizontalGridEnabled) strokeAxisLines(context, "horizontal", priceYs, plot.left, right, appearance.gridStyle);
  if (breaks.length) {
    context.save();
    context.strokeStyle = colors.highLow;
    // Keep adjacent boundaries legible at compressed intraday resolutions.
    context.globalAlpha = Math.min(0.65, plot.width / (breaks.length * 18));
    strokeAxisLines(context, "vertical", breaks.map(i => centerX(i - 0.5)), 0, timeAxisTop, "dashed");
    context.restore();
  }
  context.strokeStyle = colors.border;
  strokeAxisLines(context, "vertical", [right], 0, timeAxisTop);
  strokeAxisLines(context, "horizontal", [timeAxisTop], 0, right);
  strokeAxisLines(context, "vertical", timeXs, timeAxisTop, timeAxisTop + 4);
  strokeAxisLines(context, "horizontal", priceYs, right, right + 4);
  function guide(value: number | undefined, color: string) {
    if (value === undefined || value < prices.low || value > prices.high) return;
    context.strokeStyle = color;
    strokeAxisLines(context, "horizontal", [priceY(value)], plot.left, right, "dashed");
  }
  guide(prices.relative?.base, colors.muted);
  guide(layout.mean?.price, colors.mean);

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

  const closingSeries = isClosingSeries(frame.chartStyle);
  const showValues = frame.chartStyle === "high-low" && slotWidth >= MIN_RANGE_LABEL_SLOT;
  const extrema = showValues && frame.rangeMarksVisible
    ? visibleWickExtrema(plot, viewport, candles, xRatio, frame.volumeVisible) : null;
  if (showValues) {
    context.font = AXIS_FONT;
    context.textAlign = "center";
    context.textBaseline = "middle";
  }
  function rangeValue(x: number, y: number, price: number): void {
    if (y - 7 < plot.top + frame.legendHeight || y + 7 > bottom - volumeHeight) return;
    const label = formatAxisPrice(price, prices, plot.height, frame.quoteDigits);
    const width = context.measureText(label).width;
    if (width + 6 > slotWidth || x - width / 2 < plot.left || x + width / 2 > right) return;
    context.strokeStyle = colors.background;
    context.lineWidth = 3;
    context.strokeText(label, x, y);
    context.fillStyle = colors.text;
    context.fillText(label, x, y);
  }
  let previousCloseY = 0;
  const wickStyle = frame.chartStyle === "bars" ? "match" : appearance.wick;
  context.lineWidth = 1 / xRatio;
  context.setLineDash([]);
  context.beginPath();
  for (let index = visibleBounds.startIndex; index < visibleBounds.endIndex; index++) {
    const candle = candles[index];
    const x = pixelCenter(centerX(index), xRatio);
    if (closingSeries) {
      const closeY = priceY(candle.close);
      if (index === visibleBounds.startIndex) context.moveTo(x, closeY);
      else if (frame.chartStyle === "step-line") context.lineTo(x, previousCloseY);
      context.lineTo(x, closeY);
      previousCloseY = closeY;
      continue;
    }
    const highRow = Math.floor(priceY(candle.high) * yRatio);
    const lowRow = Math.floor(priceY(candle.low) * yRatio);
    if (frame.chartStyle === "high-low") {
      context.fillStyle = colors.highLow;
      context.fillRect(x - halfBody, highRow / yRatio, bodyPixels / xRatio, (lowRow - highRow + 1) / yRatio);
      // Optional visible-range markers take precedence at their two anchor prices.
      if (showValues && index !== extrema?.peak) rangeValue(x, highRow / yRatio - 10, candle.high);
      if (showValues && index !== extrema?.trough) rangeValue(x, (lowRow + 1) / yRatio + 10, candle.low);
      continue;
    }
    const previous = candles[index - 1];
    const priorClose = previous?.reference === candle.reference ? previous?.close : undefined;
    const color = candleRising(frame.chartStyle, candle, priorClose, appearance.previous) ? colors.up : colors.down;
    context.fillStyle = color;
    // A one-pixel body can share a single rectangle with a matching wick.
    if (bodyPixels === 1 && wickStyle === "match") {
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
    const wickColor = wickStyle === "neutral" ? colors.text : color;
    const left = x - halfBody;
    if (bodyPixels >= 3 && frame.chartStyle === "hollow" && candle.close > candle.open && lastRow - firstRow > 1) {
      // Split the wick at the body edges so a transparent center reveals the grid and studies.
      if (wickStyle !== "hidden") {
        const wick = x - 0.5 / xRatio;
        context.fillStyle = wickColor;
        context.fillRect(wick, highRow / yRatio, 1 / xRatio, (firstRow - highRow) / yRatio);
        context.fillRect(wick, (lastRow + 1) / yRatio, 1 / xRatio, (lowRow - lastRow) / yRatio);
        context.fillStyle = color;
      }
      context.fillRect(left, firstRow / yRatio, 2 * halfBody, 1 / yRatio);
      context.fillRect(left, lastRow / yRatio, 2 * halfBody, 1 / yRatio);
      const interior = (lastRow - firstRow - 1) / yRatio;
      context.fillRect(left, (firstRow + 1) / yRatio, 1 / xRatio, interior);
      context.fillRect(x + halfBody - 1 / xRatio, (firstRow + 1) / yRatio, 1 / xRatio, interior);
      continue;
    }
    if (wickStyle !== "hidden") {
      context.strokeStyle = wickColor;
      context.beginPath();
      context.moveTo(x, highRow / yRatio);
      context.lineTo(x, (lowRow + 1) / yRatio);
      context.stroke();
    }
    // Keep the outline inside the body and leave at least three colored pixels on each axis.
    const rows = lastRow - firstRow + 1;
    if (appearance.border && bodyPixels >= 5 && rows >= 5) {
      context.fillStyle = colors.text;
      context.fillRect(left, firstRow / yRatio, bodyPixels / xRatio, rows / yRatio);
      context.fillStyle = color;
      context.fillRect(left + 1 / xRatio, (firstRow + 1) / yRatio, (bodyPixels - 2) / xRatio, (rows - 2) / yRatio);
    } else {
      context.fillRect(left, firstRow / yRatio, bodyPixels / xRatio, rows / yRatio);
    }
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
    if (frame.chartStyle === "line-markers" && slotWidth >= 4) {
      // Batch distinct dots. With less room the continuous line remains legible.
      const radius = Math.min(3.5, (slotWidth - 1) / 2);
      context.fillStyle = context.strokeStyle;
      context.beginPath();
      for (let index = visibleBounds.startIndex; index < visibleBounds.endIndex; index++) {
        const x = pixelCenter(centerX(index), xRatio);
        const y = priceY(candles[index].close);
        context.moveTo(x + radius, y);
        context.arc(x, y, radius, 0, 2 * Math.PI);
      }
      context.fill();
    }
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
  return { scale: { plot, ...prices, ticks, timeAxisTop }, viewport, startMarker: axis.startMarker, reference,
    base: layout.base, mean: layout.mean };
}
