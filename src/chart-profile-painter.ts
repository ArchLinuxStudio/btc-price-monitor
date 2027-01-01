import { chartColors, strokeAxisLines, type ChartScale } from "./chart-canvas.js";
import { formatScaleLabel } from "./chart-price-axis.js";
import { priceToY } from "./chart-price-scale.js";
import type { PriceProfile, ProfileMetric } from "./chart-profile-model.js";
import type { CandleViewport } from "./chart-viewport.js";

export interface ProfilePaintOptions {
  metric: ProfileMetric;
  side: "left" | "right";
  width: number;
  split: boolean;
  levels: boolean;
  first: number;
  last: number;
  fixed: boolean;
  digits?: number;
  legend?: { width: number; height: number };
  /** Width of a floating sidebar covering the plot on narrow windows. */
  rightInset?: number;
}

function paintRows(ctx: CanvasRenderingContext2D, scale: ChartScale, profile: PriceProfile,
  options: ProfilePaintOptions, blue: string, width: number): void {
  const { plot } = scale;
  const { rows, poc, vaLow, vaHigh } = profile;
  const { volumeUp, volumeDown } = chartColors();
  const left = options.side === "left";
  const split = options.metric === "volume" && options.split;
  const { d } = ctx.getTransform();
  const peak = rows[poc].total;
  let pending: { top: number; bottom: number; index: number } | undefined;
  function flush(): void {
    if (!pending) return;
    const { top, bottom, index } = pending;
    const row = rows[index];
    const length = row.total / peak * width;
    const first = split ? Math.min(row.up, row.total) / peak * width : length;
    const x = left ? plot.left : plot.left + plot.width;
    const height = (bottom - top) / d;
    const h = height >= 4 && row.high > row.low ? height - 1 : height;
    ctx.globalAlpha = index === poc ? .62 : index >= vaLow && index <= vaHigh ? .44 : .2;
    if (first > 0) {
      ctx.fillStyle = split ? volumeUp : blue;
      ctx.fillRect(left ? x : x - first, top / d, first, h);
    }
    if (first < length) {
      ctx.fillStyle = volumeDown;
      ctx.fillRect(left ? x + first : x - length, top / d, length - first, h);
    }
  }

  for (let i = 0; i < rows.length; i++) {
    const { low, high, total } = rows[i];
    if (!(total > 0) || high < scale.low || low > scale.high) continue;
    if (low !== high && (high === scale.low || low === scale.high)) continue;
    // Project both edges. Log scales give equal price intervals different heights.
    const y1 = priceToY(Math.min(high, scale.high), plot, scale);
    const y2 = priceToY(Math.max(low, scale.low), plot, scale);
    if (!Number.isFinite(y1 + y2)) continue;
    let top = Math.round(y1 * d), bottom = Math.round(y2 * d);
    if (low === high) {
      top -= Math.ceil(2 * d);
      bottom += Math.ceil(2 * d);
    } else if (top === bottom) {
      top = Math.floor((y1 + y2) * d / 2);
      bottom = top + 1;
    }
    // At subpixel density, paint the peak once instead of stacking translucent rows.
    if (pending && top === pending.top && bottom === pending.bottom) {
      if (i === poc || total > rows[pending.index].total) pending.index = i;
    } else {
      flush();
      pending = { top, bottom, index: i };
    }
  }
  flush();
}

function paintLevels(ctx: CanvasRenderingContext2D, scale: ChartScale, profile: PriceProfile,
  options: ProfilePaintOptions, blue: string, width: number): void {
  const { plot } = scale;
  const { rows, poc, vaLow, vaHigh } = profile;
  const { background, mean } = chartColors();
  const center = rows[poc].low + (rows[poc].high - rows[poc].low) / 2;
  const right = plot.left + plot.width;
  const bottom = plot.top + plot.height;
  const guides: { name: string; price: number; y: number; color: string }[] = [];
  function guide(name: string, price: number, color: string): void {
    const y = priceToY(price, plot, scale);
    if (!Number.isFinite(y) || y < plot.top || y >= bottom || guides.some(g => Math.abs(g.y - y) < 2)) return;
    guides.push({ name, price, y, color });
    ctx.strokeStyle = color;
    ctx.globalAlpha = name === "POC" ? .95 : .7;
    strokeAxisLines(ctx, "horizontal", [y], plot.left, right, "dashed");
  }
  guide("POC", center, mean);
  guide("VAH", rows[vaHigh].high, blue);
  guide("VAL", rows[vaLow].low, blue);

  // Keep the right edge free for key levels. Drop the value first on narrow plots.
  const occupied: number[] = [];
  ctx.font = "600 11px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  for (const { name, price, y, color } of guides) {
    if (y < plot.top + 9 || y > bottom - 9 || occupied.some(previous => Math.abs(previous - y) < 18)) continue;
    const legend = options.legend;
    const min = legend && y < legend.height + 10 ? Math.max(plot.left, legend.width) + 6 : plot.left + 6;
    const max = right - 46;
    const value = formatScaleLabel(price, scale, plot.height, options.digits);
    for (const text of [name + " " + value, name]) {
      const length = Math.ceil(ctx.measureText(text).width) + 8;
      if (max - min < length) continue;
      const target = options.side === "right" ? right - width - length - 5 : plot.left + width + 5;
      const x = Math.max(min, Math.min(max - length, target));
      ctx.fillStyle = background;
      ctx.globalAlpha = .88;
      ctx.fillRect(x, y - 8, length, 16);
      ctx.fillStyle = color;
      ctx.globalAlpha = 1;
      ctx.fillText(text, x + 4, y + .5);
      occupied.push(y);
      break;
    }
  }
}

/** The histogram follows the price scale but never participates in autoscaling. */
export function paintPriceProfile(ctx: CanvasRenderingContext2D, scale: ChartScale, viewport: CandleViewport,
  profile: PriceProfile, options: ProfilePaintOptions): void {
  const { plot } = scale;
  if (!(profile.rows[profile.poc]?.total > 0) || viewport.count <= 0 || plot.width <= 0 || plot.height <= 0) return;
  // Only the histogram and its labels follow the unobstructed width. Keep the
  // actual time geometry for the two anchors, regardless of sidebar placement.
  const available = plot.width - Math.max(0, options.rightInset ?? 0);
  if (available <= 0) return;
  const visible = available === plot.width ? scale : { ...scale, plot: { ...plot, width: available } };
  const width = available * options.width / 100;
  const blue = document.documentElement.dataset.theme === "light" ? "#2254cd" : "#779fff";
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.left, plot.top, available, plot.height);
  ctx.clip();
  if (options.fixed) {
    // Place the edges outside both included candle slots, including a single-bar range.
    const edges = [options.first, options.last + 1]
      .map(i => plot.left + (i - viewport.start) * plot.width / viewport.count)
      .filter(x => x >= plot.left && x < plot.left + available);
    if (edges.length) {
      ctx.strokeStyle = blue;
      ctx.globalAlpha = .55;
      strokeAxisLines(ctx, "vertical", edges, plot.top, plot.top + plot.height, "dashed");
    }
  }
  paintRows(ctx, visible, profile, options, blue, width);
  if (options.levels) paintLevels(ctx, visible, profile, options, blue, width);
  ctx.restore();
}
