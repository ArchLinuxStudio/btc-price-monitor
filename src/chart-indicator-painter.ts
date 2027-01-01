import { AXIS_FONT, chartColors, strokeAxisLines, type ChartScale } from "./chart-canvas.js";
import type { ChartPlot } from "./chart-crosshair.js";
import type { IndicatorKind, IndicatorPane, IndicatorSeries } from "./chart-indicator-model.js";
import { chartPriceTicks } from "./chart-price-axis.js";
import { priceToY, yToPrice } from "./chart-price-scale.js";
import { candleBarGeometry, candleViewportBounds, type CandleViewport, type CandleViewportBounds } from "./chart-viewport.js";
import { formatQuotePrice } from "./price-format.js";

export interface PaintedPane extends IndicatorPane {
  readonly low: number;
  readonly high: number;
}

const volumeFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 5 });
const referenceLevels: Partial<Record<IndicatorKind, readonly number[]>> = {
  RSI: [30, 50, 70], STOCH: [20, 80], STOCHRSI: [20, 80], KDJ: [20, 80], CCI: [-100, 0, 100], MACD: [0],
  WR: [-80, -20], DMI: [25], ROC: [0],
};

function bounded(kind: IndicatorKind): boolean {
  return kind === "RSI" || kind === "STOCH" || kind === "STOCHRSI" || kind === "WR" || kind === "DMI";
}

export function formatIndicatorValue(value: number, kind: IndicatorKind, digits?: number): string {
  if (!Number.isFinite(value)) return "—";
  const sign = value < 0 ? "−" : "";
  const absolute = Math.abs(value);
  if (bounded(kind) || kind === "KDJ" || kind === "CCI") return sign + absolute.toFixed(2);
  if (kind === "ROC") {
    if (absolute === 0) return "0.00%";
    if (absolute < 1e-5 || absolute >= 1e6) return sign + absolute.toExponential(2) + "%";
    return sign + absolute.toFixed(Math.max(2, 2 - Math.floor(Math.log10(absolute)))) + "%";
  }
  if (kind === "OBV") {
    if (absolute > 0 && absolute < 0.0001) return sign + absolute.toExponential(2);
    return sign + volumeFormat.format(absolute);
  }
  if (absolute === 0) return (0).toFixed(digits ?? 2);
  if (absolute < 1e-8 || absolute >= 1e12) return sign + absolute.toExponential(2);
  // Differences can be orders of magnitude smaller than the quoted price.
  if (kind === "MACD" || kind === "ATR") {
    digits = Math.max(digits ?? 2, 2 - Math.floor(Math.log10(absolute)));
  }
  return sign + formatQuotePrice(absolute, digits);
}

export function macdColor(value: number, previous: number): string {
  if (value >= 0) return value > previous ? "#26a69a" : "#b2dfdb";
  return value > previous ? "#ffcdd2" : "#ff5252";
}

type Projection = (value: number) => number;

function clipPlot(context: CanvasRenderingContext2D, plot: ChartPlot): void {
  context.beginPath();
  context.rect(plot.left, plot.top, plot.width, plot.height);
  context.clip();
}

/** Trace each line in order so a channel narrows to zero where its EMAs cross. */
function fillBand(context: CanvasRenderingContext2D, a: readonly number[], b: readonly number[],
  color: string, opacity: number, start: number, end: number, x: Projection, y: Projection): void {
  context.save();
  context.fillStyle = color;
  context.globalAlpha = opacity;
  context.beginPath();
  let first = start;
  for (let i = start; i <= end; i++) {
    const row = i < end ? y(a[i]) : NaN;
    if (Number.isFinite(row) && Number.isFinite(y(b[i]))) {
      if (i === first) context.moveTo(x(i), row);
      else context.lineTo(x(i), row);
      continue;
    }
    if (first < i) {
      for (let j = i - 1; j >= first; j--) context.lineTo(x(j), y(b[j]));
      context.closePath();
    }
    first = i + 1;
  }
  context.fill();
  context.restore();
}

function drawLines(context: CanvasRenderingContext2D, series: IndicatorSeries, bounds: CandleViewportBounds,
  x: Projection, y: Projection): void {
  const { item, values } = series;
  // Extend one point past each edge for the segments crossing the plot clip.
  const start = Math.max(0, bounds.startIndex - 1);
  const end = Math.min(values[0].length, bounds.endIndex + 1);
  if (item.kind === "VEGAS") {
    fillBand(context, values[1], values[2], item.colors[1], 0.2, start, end, x, y);
    fillBand(context, values[3], values[4], item.colors[3], 0.2, start, end, x, y);
  } else if (item.kind === "BB" || item.kind === "DC" || item.kind === "KC") {
    fillBand(context, values[1], values[2], item.colors[0], 0.09, start, end, x, y);
  }
  context.setLineDash([]);
  context.lineWidth = item.width;
  context.lineCap = "round";
  context.lineJoin = "round";
  item.colors.forEach((color, line) => {
    const samples = values[line];
    context.strokeStyle = color;
    context.beginPath();
    let connected = false;
    for (let i = start; i < end; i++) {
      const row = y(samples[i]);
      if (!Number.isFinite(row)) {
        connected = false;
        continue;
      }
      const column = x(i);
      if (!connected) context.moveTo(column, row);
      context.lineTo(column, row);
      connected = true;
    }
    context.stroke();
  });
}

function drawHistogram(context: CanvasRenderingContext2D, samples: readonly number[], bounds: CandleViewportBounds,
  x: Projection, y: Projection, bodyWidth: number): void {
  const { a, d } = context.getTransform();
  const width = (2 * Math.floor(bodyWidth * a / 2) + 1) / a;
  const zero = Math.round(y(0) * d);
  for (let i = bounds.startIndex; i < bounds.endIndex; i++) {
    const value = samples[i];
    if (!Number.isFinite(value) || value === 0) continue;
    const height = Math.max(1, Math.abs(Math.round(y(value) * d) - zero));
    context.fillStyle = macdColor(value, samples[i - 1]);
    context.fillRect(x(i) - width / 2, (value > 0 ? zero - height : zero) / d, width, height / d);
  }
}

function paneScale(pane: IndicatorPane, bounds: CandleViewportBounds): PaintedPane {
  const { series, top, height } = pane;
  const { kind } = series.item;
  let low = kind === "WR" ? -100 : 0, high = low + 100;
  if (!bounded(kind)) {
    // KDJ can overshoot both ends of its reference range. CCI can exceed ±100.
    if (kind === "CCI") low = -100;
    else if (kind === "MACD" || kind === "ROC") high = 0;
    else if (kind !== "KDJ") { low = Infinity; high = -Infinity; }
    for (const samples of series.values) {
      for (let i = bounds.startIndex; i < bounds.endIndex; i++) {
        const value = samples[i];
        if (!Number.isFinite(value)) continue;
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
    if (low > high) { low = 0; high = 1; }
    if (low === high) {
      const margin = Math.abs(high) * 0.05 || 1;
      low -= margin;
      high += margin;
    }
  }
  // Include the legend and bottom margins in the scale used by the crosshair.
  const inner = { top: top + 20, height: Math.max(1, height - 25) };
  const range = { low, high };
  return { ...pane, low: yToPrice(top + height, inner, range), high: yToPrice(top, inner, range) };
}

function paneTicks(pane: PaintedPane): number[] {
  const { low, high, height, series: { item: { kind } } } = pane;
  if (kind === "RSI") return [70, 30, 50, 100, 0];
  if (kind === "WR") return [-20, -80, -50, 0, -100];
  if (kind === "DMI") return [25, 50, 75, 100, 0];
  if (kind === "STOCH" || kind === "STOCHRSI") return [80, 20, 50, 100, 0];
  // chartPriceTicks generates positive ticks. Mirror only the visible negative interval.
  const ticks = new Set(kind === "KDJ" ? [80, 20, 50, 100, 0] : referenceLevels[kind]);
  if (high > 0) {
    const positiveHeight = height * Math.min(1, high / (high - low));
    for (const tick of chartPriceTicks(Math.max(0, low), high, positiveHeight)) ticks.add(tick);
  }
  if (low <= 0 && high >= 0) ticks.add(0);
  if (low < 0 && kind !== "ATR") {
    const negativeHeight = height * Math.min(1, -low / (high - low));
    for (const tick of chartPriceTicks(Math.max(0, -high), -low, negativeHeight)) ticks.add(-tick);
  }
  return Array.from(ticks);
}

/** Choose black or white text against each customizable series color. */
function tagTextColor(color: string): string {
  const [r, g, b] = [1, 3, 5].map(index => {
    const channel = parseInt(color.slice(index, index + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#ffffff";
}

function paintPaneAxis(context: CanvasRenderingContext2D, pane: PaintedPane, index: number,
  right: number, axisWidth: number, ticks: readonly number[], y: Projection): void {
  const { top, height, series: { item, values } } = pane;
  const bottom = top + height;
  const tagHeight = 18;
  const tags = [];
  for (let line = 0; line < values.length && (tags.length + 1) * tagHeight <= height - 2; line++) {
    const value = values[line][index];
    if (!Number.isFinite(value)) continue;
    const color = item.colors[line] ?? macdColor(value, values[line][index - 1]);
    tags.push({ value, color, center: y(value) });
  }
  // Keep the latest values readable when curves coincide or approach an edge.
  tags.sort((a, b) => a.center - b.center);
  context.font = AXIS_FONT;
  context.textBaseline = "middle";
  context.textAlign = "left";
  const gap = Math.max(1, axisWidth - 13);
  let next = top + 1 + tagHeight / 2;
  const centers: number[] = [];
  for (const [i, tag] of tags.entries()) {
    const limit = bottom - 1 - (tags.length - i - 0.5) * tagHeight;
    const center = Math.max(next, Math.min(limit, tag.center));
    next = center + tagHeight;
    centers.push(center);
    context.fillStyle = tag.color;
    context.fillRect(right, center - tagHeight / 2, axisWidth, tagHeight);
    context.fillStyle = tagTextColor(tag.color);
    context.fillText(formatIndicatorValue(tag.value, item.kind), right + 9, center, gap);
  }
  context.fillStyle = chartColors().text;
  for (const tick of ticks) {
    const row = y(tick);
    if (row < top + 8 || row > bottom - 8 || centers.some(center => Math.abs(row - center) < 17)) continue;
    centers.push(row);
    context.fillText(formatIndicatorValue(tick, item.kind), right + 9, row, gap);
  }
}

export function paintIndicators(context: CanvasRenderingContext2D, scale: ChartScale, viewport: CandleViewport,
  overlays: readonly IndicatorSeries[], panes: readonly IndicatorPane[], horizontalGrid: boolean, axisWidth: number): PaintedPane[] {
  if ((!overlays.length && !panes.length) || viewport.count <= 0) return [];
  const { plot } = scale;
  const right = plot.left + plot.width;
  const colors = chartColors();
  const { spacing, bodyWidth } = candleBarGeometry(plot.width, viewport.count);
  const ratio = context.getTransform().a;
  const x = (index: number) => (Math.floor((plot.left + (index + 0.5 - viewport.start) * spacing) * ratio) + 0.5) / ratio;
  const priceY = (value: number) => priceToY(value, plot, scale);
  context.save();
  clipPlot(context, plot);
  for (const series of overlays) {
    if (series.item.hidden) continue;
    drawLines(context, series, candleViewportBounds(viewport, series.values[0].length), x, priceY);
  }
  context.restore();

  const painted: PaintedPane[] = [];
  for (const pane of panes) {
    const { series, top, height } = pane;
    const { item, values } = series;
    if (item.hidden || height <= 0) continue;
    const bounds = candleViewportBounds(viewport, values[0].length);
    const range = paneScale(pane, bounds);
    painted.push(range);
    const y = (value: number) => priceToY(value, range, range);
    const ticks = paneTicks(range);
    const references = referenceLevels[item.kind] ?? [];
    context.save();
    context.strokeStyle = colors.grid;
    strokeAxisLines(context, "horizontal", [top], plot.left, right + axisWidth);
    context.save();
    clipPlot(context, { ...plot, top: top + 1, height: height - 1 });
    if (horizontalGrid) {
      strokeAxisLines(context, "horizontal", ticks.filter(t => !references.includes(t)).map(y), plot.left, right, colors.appearance.gridStyle);
    }
    if (references.length > 1) {
      const upper = y(references[references.length - 1]);
      context.fillStyle = item.colors[0];
      context.globalAlpha = 0.1;
      context.fillRect(plot.left, upper, plot.width, y(references[0]) - upper);
      context.globalAlpha = 1;
    }
    if (references.length) {
      context.strokeStyle = colors.muted;
      strokeAxisLines(context, "horizontal", references.map(y), plot.left, right, "dashed");
    }
    if (item.kind === "MACD") drawHistogram(context, values[2], bounds, x, y, bodyWidth);
    drawLines(context, series, bounds, x, y);
    context.restore();
    paintPaneAxis(context, range, bounds.endIndex - 1, right, axisWidth, ticks, y);
    context.restore();
  }
  return painted;
}
