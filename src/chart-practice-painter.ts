import type { ChartScale, ChartSurfaceColors } from "./chart-canvas.js";
import type { PracticeState, PracticeTrade } from "./chart-practice-types.js";
import { formatScaleLabel } from "./chart-price-axis.js";
import { priceToY } from "./chart-price-scale.js";
import type { CandleViewport } from "./chart-viewport.js";

interface PracticePaintOptions {
  colors: ChartSurfaceColors;
  digits?: number;
  rightInset: number;
  legend: { width: number; height: number };
  selected?: number;
}

const exitNames = { close: "平仓", reverse: "反手", stop: "止损", target: "止盈" } as const;

/** All prices and candle centers use the existing plot. A floating sidebar clips
 * the visible region without moving fills away from the underlying bars. */
export function paintPractice(ctx: CanvasRenderingContext2D, scale: ChartScale, viewport: CandleViewport,
  state: PracticeState, options: PracticePaintOptions): void {
  const { trades, position } = state;
  const { plot } = scale;
  const { left, top, width, height } = plot;
  const right = left + width - Math.max(0, options.rightInset);
  const bottom = top + height;
  if ((!trades.length && !position) || viewport.count <= 0 || !(right > left && height > 0)) return;
  const step = width / viewport.count;
  const xAt = (index: number) => left + (index - viewport.start + .5) * step;
  const { light, background: paper } = options.colors;
  const up = light ? "#007662" : "#38dbb2";
  const down = light ? "#c12b4d" : "#ff698a";
  const gold = light ? "#a05a00" : "#ffc568";
  const blue = light ? "#1653cf" : "#86afff";
  const choice = options.selected === undefined ? undefined : trades[options.selected];
  // Panning a selection completely off screen should not dim the visible trades.
  const selected = choice && xAt(choice.entryIndex) <= right && xAt(choice.exitIndex) >= left
    && Math.max(choice.entry, choice.exit) >= scale.low && Math.min(choice.entry, choice.exit) <= scale.high
    ? choice : undefined;
  const labels: { name: string; price: number; color: string; x?: number }[] = [];
  const occupied: { start: number; end: number; y: number }[] = [];

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, height);
  ctx.clip();
  ctx.lineJoin = "round";

  // Entry arrows point up for long and down for short. Leave the exact fill
  // price clear for the diamond when a reversal closes and opens on one bar.
  function mark(x: number, y: number, color: string, direction: -1 | 0 | 1, prominent: boolean) {
    if (x < left || x > right || !(y >= top && y <= bottom)) return;
    const size = prominent ? 5 : 3.5;
    ctx.beginPath();
    if (direction) {
      const tip = y + direction * 4;
      const base = tip + direction * size * 1.4;
      const tail = base + direction * size;
      ctx.moveTo(x, tip);
      ctx.lineTo(x - size, base);
      ctx.lineTo(x - size * .38, base);
      ctx.lineTo(x - size * .38, tail);
      ctx.lineTo(x + size * .38, tail);
      ctx.lineTo(x + size * .38, base);
      ctx.lineTo(x + size, base);
    } else {
      ctx.moveTo(x, y - size);
      ctx.lineTo(x + size, y);
      ctx.lineTo(x, y + size);
      ctx.lineTo(x - size, y);
    }
    ctx.closePath();
    ctx.setLineDash([]);
    ctx.strokeStyle = paper;
    ctx.lineWidth = prominent ? 3 : 2;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
    if (prominent) occupied.push({ start: x - 7, end: x + 7, y: y + direction * 8 });
  }

  function closed(trade: PracticeTrade, emphasis: boolean): void {
    const start = xAt(trade.entryIndex), end = xAt(trade.exitIndex);
    if (start > right || end < left) return;
    const a = priceToY(trade.entry, plot, scale), b = priceToY(trade.exit, plot, scale);
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.min(a, b) > bottom || Math.max(a, b) < top) return;
    ctx.globalAlpha = emphasis ? 1 : selected ? .24 : .7;
    if (start !== end || a !== b) {
      ctx.strokeStyle = trade.net > 0 ? up : trade.net < 0 ? down : gold;
      ctx.lineWidth = emphasis ? 2 : 1.35;
      ctx.setLineDash(emphasis ? [] : [4, 3]);
      ctx.beginPath();
      ctx.moveTo(start, a);
      ctx.lineTo(end, b);
      ctx.stroke();
    }
    const long = trade.side === "long";
    mark(start, a, long ? up : down, long ? 1 : -1, emphasis);
    mark(end, b, gold, 0, emphasis);
    if (emphasis) {
      labels.push({ name: long ? "开多" : "开空", price: trade.entry, color: long ? up : down, x: start });
      labels.push({ name: exitNames[trade.reason], price: trade.exit, color: gold, x: end });
    }
  }

  // Trades are chronological and non-overlapping. Start at the rightmost
  // visible entry and thin short trades when many share a few screen pixels.
  let from = 0, to = trades.length;
  while (from < to) {
    const mid = Math.floor((from + to) / 2);
    if (xAt(trades[mid].entryIndex) > right) to = mid;
    else from = mid + 1;
  }
  let next = Infinity;
  for (let i = from - 1; i >= 0; i--) {
    const trade = trades[i];
    const x = xAt(trade.exitIndex);
    if (x < left) break;
    if (trade === selected || (x > next && (trade.exitIndex - trade.entryIndex) * step < 9)) continue;
    closed(trade, false);
    next = x - 9;
  }

  function guide(name: string, price: number | undefined, color: string, entry = false) {
    if (price === undefined) return;
    const y = priceToY(price, plot, scale);
    if (!(y >= top && y <= bottom)) return;
    ctx.globalAlpha = .84;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.setLineDash(entry ? [7, 3] : [3, 3]);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    labels.push({ name, price, color });
  }

  if (position) {
    const long = position.side === "long";
    guide(long ? "多仓" : "空仓", position.entry, blue, true);
    guide("止损", position.stop, down);
    guide("止盈", position.target, up);
    ctx.globalAlpha = 1;
    mark(xAt(position.entryIndex), priceToY(position.entry, plot, scale), long ? up : down, long ? 1 : -1, true);
  }
  if (selected) closed(selected, true);

  ctx.font = "600 11px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const { name, price, color, x } of labels) {
    const y = priceToY(price, plot, scale);
    if (!(y >= top + 9 && y <= bottom - 9) || (x !== undefined && (x < left || x > right))) continue;
    const min = (y < options.legend.height + 10 ? Math.max(left, options.legend.width) : left) + 5;
    const value = formatScaleLabel(price, scale, height, options.digits);
    for (const text of [name + " " + value, name]) {
      const span = Math.ceil(ctx.measureText(text).width) + 12;
      const starts = x === undefined ? [min, ...occupied.map(o => o.end + 5)] : [x + 10, x - span - 10];
      const start = starts.find(s => s >= min && s + span <= right - 5
        && !occupied.some(o => Math.abs(o.y - y) < 18 && s < o.end + 3 && s + span > o.start - 3));
      if (start === undefined) continue;
      occupied.push({ start, end: start + span, y });
      ctx.globalAlpha = .94;
      ctx.fillStyle = paper;
      ctx.fillRect(start, y - 8, span, 16);
      ctx.globalAlpha = 1;
      ctx.fillStyle = color;
      ctx.fillRect(start, y - 8, 2, 16);
      ctx.fillText(text, start + 6, y + .5);
      break;
    }
  }
  ctx.restore();
}
