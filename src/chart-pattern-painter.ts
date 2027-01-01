import type { Candle } from "./candle-intervals.js";
import { chartColors, type ChartScale } from "./chart-canvas.js";
import { PATTERNS } from "./chart-pattern-model.js";
import type { PatternMatch } from "./chart-patterns.js";
import { priceToY } from "./chart-price-scale.js";
import type { CandleViewport } from "./chart-viewport.js";

/** Keep the sparse labels on the main plot. Crowded matches remain in the list. */
export function paintPatternMarks(
  ctx: CanvasRenderingContext2D, scale: ChartScale, viewport: CandleViewport,
  candles: readonly Candle[], matches: readonly PatternMatch[], from: number, to: number,
  selectedTime: number | undefined, legend: { width: number; height: number },
): void {
  const { plot } = scale;
  if (from >= to || !viewport.count || plot.height < 65) return;
  const colors = chartColors();
  const step = plot.width / viewport.count;
  const right = plot.left + plot.width;
  const bottom = plot.top + plot.height;
  const blue = document.documentElement.dataset.theme === "light" ? "#2254cd" : "#779fff";
  let lastDot = -Infinity;
  const reserved: { x: number; y: number; half: number }[] = [];
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.left, plot.top, plot.width, plot.height);
  ctx.clip();
  ctx.font = "bold 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const labels: { x: number; y: number; dot: number; half: number; text: string; color: string; priority: number }[] = [];
  for (let i = from; i < to; i++) {
    const hit = matches[i];
    const selected = selectedTime === hit.time;
    const x = plot.left + (hit.index - viewport.start + .5) * step;
    if (x < plot.left || x > right || (!selected && x - lastDot < 6)) continue;
    if (selected) {
      ctx.fillStyle = blue;
      ctx.globalAlpha = .18;
      const width = Math.max(6, step);
      ctx.fillRect(x - width / 2, plot.top, width, plot.height);
      ctx.globalAlpha = 1;
    }
    const first = PATTERNS[hit.kinds[0]];
    const color = first.tone === "neutral" ? blue : colors[first.tone];
    const above = first.tone !== "up";
    const candle = candles[hit.index];
    const anchor = priceToY(above ? candle.high : candle.low, plot, scale);
    const y = anchor + (above ? -6 : 6);
    if (!Number.isFinite(y) || y < plot.top + 3 || y >= bottom - 3 || (x < legend.width && y < legend.height)) continue;
    lastDot = x;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, selected ? 3.5 : 2.4, 0, Math.PI * 2);
    ctx.fill();
    if (step < 6 && !selected) continue;
    const text = first.name + (hit.kinds.length > 1 ? "+" + (hit.kinds.length - 1) : "");
    const half = Math.ceil(ctx.measureText(text).width / 2) + 5;
    // Clear the wicks of neighbouring bars as well as the matched candle.
    // In dense regions prefer a dot to a long connector crossing the price.
    const radius = Math.ceil((half + 3) / step);
    let edge = anchor;
    for (let j = Math.max(0, hit.index - radius); j <= Math.min(candles.length - 1, hit.index + radius); j++) {
      const wick = priceToY(above ? candles[j].high : candles[j].low, plot, scale);
      edge = above ? Math.min(edge, wick) : Math.max(edge, wick);
    }
    if (!selected && Math.abs(edge - anchor) > 26) continue;
    const row = edge + (above ? -20 : 20);
    if (row < plot.top + 10 || row > bottom - 10 || x - half < plot.left || x + half >= right
      || (x - half < legend.width && row < legend.height + 10) || !Number.isFinite(row)) continue;
    const multi = hit.kinds.length > 1;
    labels.push({ x, y: row, dot: y, half, text, color, priority: selected ? 3 : multi ? 2 : first.tone !== "neutral" ? 1 : 0 });
  }
  labels.sort((a, b) => b.priority - a.priority || b.x - a.x);
  for (const label of labels) {
    const { x, y, dot, half, text, color } = label;
    if (reserved.some(old => Math.abs(x - old.x) < old.half + half + 14 && Math.abs(y - old.y) < 90)) continue;
    reserved.push(label);
    ctx.fillStyle = color;
    ctx.globalAlpha = .6;
    ctx.fillRect(Math.floor(x), dot, 1, y - dot);
    ctx.globalAlpha = 1;
    ctx.fillStyle = colors.background;
    ctx.fillRect(x - half, y - 9, half * 2, 18);
    ctx.fillStyle = color;
    ctx.globalAlpha = .14;
    ctx.fillRect(x - half, y - 9, half * 2, 18);
    ctx.globalAlpha = 1;
    ctx.fillText(text, x, y + .5);
  }
  ctx.restore();
}
