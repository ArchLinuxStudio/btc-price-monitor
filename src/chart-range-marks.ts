import type { Candle } from "./candle-intervals.js";
import type { ChartScale } from "./chart-canvas.js";
import { formatAxisPrice } from "./chart-price-axis.js";
import { priceToY } from "./chart-price-scale.js";
import { candleBarGeometry, candleViewportBounds, type CandleViewport } from "./chart-viewport.js";

/** Mark the visible wicks, independent of close-only styles, indicator ranges and future slots. */
export function paintRangeMarks(
  context: CanvasRenderingContext2D, scale: ChartScale, viewport: CandleViewport,
  candles: readonly Candle[], legend: readonly { right: number; bottom: number }[], digits?: number, volumeVisible = true,
): void {
  const { plot } = scale;
  if (plot.width < 180 || plot.height < 110 || !candles.length || viewport.count <= 0) return;
  const { startIndex, endIndex } = candleViewportBounds(viewport, candles.length);
  const { spacing } = candleBarGeometry(plot.width, viewport.count);
  const { a, d } = context.getTransform();
  const center = (index: number) => (Math.floor((plot.left + (index + 0.5 - viewport.start) * spacing) * a) + 0.5) / a;
  const right = plot.left + plot.width;
  const bottom = plot.top + plot.height;
  let high = -Infinity, low = Infinity, peak = -1, trough = -1, hasVolume = false;
  for (let i = startIndex; i < endIndex; i++) {
    const candle = candles[i];
    if (volumeVisible && candle.volume) hasVolume = true;
    // A fractional edge slot may intersect the viewport with its wick offscreen.
    if (center(i) < plot.left || center(i) >= right) continue;
    if (candle.high >= high) { high = candle.high; peak = i; }
    if (candle.low <= low) { low = candle.low; trough = i; }
  }
  const bottomLimit = bottom - (hasVolume ? plot.height * 0.16 : 0) - 11;
  if (high <= low) return;

  const style = getComputedStyle(context.canvas);
  const color = (name: string) => style.getPropertyValue(name).trim();
  context.save();
  context.font = '12px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
  context.textBaseline = "middle";
  context.textAlign = "left";
  context.lineJoin = "round";
  context.setLineDash([]);
  let occupied: { left: number; right: number; y: number } | undefined;
  for (const isHigh of [true, false]) {
    const price = isHigh ? high : low;
    const x = center(isHigh ? peak : trough);
    const y = priceToY(price, plot, scale);
    if (!Number.isFinite(y) || y < plot.top || y >= bottom) continue;
    const text = (isHigh ? "高 " : "低 ") + formatAxisPrice(price, scale, plot.height, digits);
    const width = Math.ceil(context.measureText(text).width);
    const side = x + width + 30 <= right ? 1 : -1;
    const left = x + side * 24 - (side < 0 ? width : 0);
    if (left < plot.left + 5) continue;
    // Later legend rows (volume, overlays, collapse control) often occupy only the left corner.
    let topLimit = plot.top + 11;
    for (const rect of legend) {
      if (rect.right + 5 >= Math.min(left, x)) topLimit = Math.max(topLimit, rect.bottom + 11);
    }

    // Turn inward when the legend or volume histogram leaves no room outside the wick.
    const offset = isHigh ? -15 : 15;
    const labelY = [y + offset, y - offset].find(row =>
      row >= topLimit && row <= bottomLimit && (!occupied || Math.abs(occupied.y - row) >= 21
        || left > occupied.right + 4 || left + width < occupied.left - 4));
    if (labelY === undefined) continue;
    occupied = { left, right: left + width, y: labelY };
    const row = (Math.floor(labelY * d) + 0.5) / d;
    context.strokeStyle = color(isHigh ? "--value-up" : "--value-down");
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + side * 10, row);
    context.lineTo(x + side * 20, row);
    context.stroke();
    // A small halo keeps the text legible over grid lines and other overlays.
    context.lineWidth = 3;
    context.strokeStyle = color("--pane");
    context.strokeText(text, left, row);
    context.fillStyle = color("--legend-ink");
    context.fillText(text, left, row);
  }
  context.restore();
}
