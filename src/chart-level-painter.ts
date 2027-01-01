import type { ChartScale, ChartSurfaceColors } from "./chart-canvas.js";
import { levelLabels, type LevelName, type LevelPrices } from "./chart-level-model.js";
import { priceToY } from "./chart-price-scale.js";

const priority: readonly LevelName[] = ["P", "open", "high", "low", "close", "R1", "S1", "R2", "S2", "R3", "S3"];

function color(name: LevelName, light: boolean): string {
  if (name === "high" || name.startsWith("R")) return light ? "#bf3658" : "#fb8097";
  if (name === "low" || name.startsWith("S")) return light ? "#047766" : "#44c1ac";
  if (name === "P") return light ? "#905d00" : "#efba50";
  return light ? "#2358bf" : "#85acff";
}

/** The overlay never expands the automatic price range. If several levels
 * coincide, the selected row has first claim on the label and line. */
export function paintLevels(ctx: CanvasRenderingContext2D, scale: ChartScale, values: LevelPrices,
  selected: LevelName | undefined, rightInset: number, { light, background }: ChartSurfaceColors) {
  const { plot } = scale;
  const bottom = plot.top + plot.height;
  const right = plot.left + plot.width;
  const edge = right - rightInset;
  const lines: { y: number; key: LevelName; label: boolean; emphasis: boolean }[] = [];
  const keys = selected ? [selected, ...priority.filter(k => k !== selected)] : priority;
  for (const key of keys) {
    const price = values[key];
    if (price === undefined) continue;
    const y = priceToY(price, plot, scale);
    if (!Number.isFinite(y) || y < plot.top || y > bottom || lines.some(l => Math.abs(l.y - y) < 1.5)) continue;
    const label = edge - plot.left > 65 && y > plot.top + 8 && y < bottom - 8
      && !lines.some(l => l.label && Math.abs(l.y - y) < 16);
    lines.push({ y, key, label, emphasis: key === selected });
  }
  if (!lines.length) return;
  const focused = lines.some(line => line.emphasis);
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.left, plot.top, plot.width, plot.height);
  ctx.clip();
  ctx.font = "600 11px system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const { y, key, emphasis } of lines) {
    ctx.globalAlpha = emphasis ? 1 : focused ? .25 : key === "P" ? .8 : .57;
    ctx.lineWidth = emphasis ? 2 : 1;
    ctx.strokeStyle = color(key, light);
    ctx.setLineDash(key === "P" || emphasis ? [] : /^[RS]/.test(key) ? [4, 4] : [2, 3]);
    ctx.beginPath();
    ctx.moveTo(plot.left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }
  for (const { y, key, label, emphasis } of lines) {
    if (!label) continue;
    const text = levelLabels[key];
    const width = ctx.measureText(text).width + 7;
    const ink = color(key, light);
    ctx.globalAlpha = 1;
    ctx.fillStyle = emphasis ? ink : background;
    ctx.fillRect(edge - width - 3, y - 7, width, 14);
    ctx.fillStyle = emphasis ? background : ink;
    ctx.fillText(text, edge - 6, y);
  }
  ctx.restore();
}
