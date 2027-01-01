import type { Candle } from "./candle-intervals.js";
import type { ChartPlot } from "./chart-crosshair.js";
import type { CandleViewport } from "./chart-viewport.js";

/** Use the same visible centers as the crosshair. Exclude future slots and clipped edges. */
export function visibleCloses(candles: readonly Candle[], viewport: CandleViewport, showMean: boolean) {
  const first = Math.max(0, Math.ceil(viewport.start - 0.5));
  const last = Math.min(candles.length - 1, Math.floor(viewport.start + viewport.count - 0.5));
  const base = first <= last ? candles[first] : undefined;
  if (!base || !showMean) return { base, mean: undefined };

  // A view spanning a listing uses only traded bars for its average. A purely
  // historical reference window has a separately identified reference mean.
  const reference = !!candles[last].reference;
  let price = 0, count = 0;
  for (let i = first; i <= last; i++) {
    const bar = candles[i];
    if (!!bar.reference !== reference) continue;
    price += (bar.close - price) / ++count;
  }
  return { base, mean: { price, reference, mixed: count !== last - first + 1 } };
}

/** The text is painted behind the bars and never intercepts a plot gesture. */
export function paintWatermark(
  context: CanvasRenderingContext2D, plot: ChartPlot, text: string, color: string,
): void {
  if (plot.width < 180 || plot.height < 100) return;
  context.save();
  const size = Math.min(88, Math.floor(plot.height * 0.16), Math.floor(plot.width / 9));
  context.font = "600 " + size + "px system-ui, sans-serif";
  const width = context.measureText(text).width;
  if (width > plot.width * 0.8) {
    context.font = "600 " + Math.max(12, Math.floor(size * plot.width * 0.8 / width)) + "px system-ui, sans-serif";
  }
  context.textBaseline = "middle";
  context.textAlign = "center";
  context.fillStyle = color;
  context.globalAlpha = 0.105;
  context.fillText(text, plot.left + plot.width / 2, plot.top + plot.height / 2, plot.width * 0.8);
  context.restore();
}
