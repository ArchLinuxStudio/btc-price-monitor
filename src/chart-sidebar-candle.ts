import type { Candle } from "./candle-intervals.js";
import { appendField, setChange, setText } from "./chart-sidebar-range.js";
import { chartPercentMagnitude, formatPriceDifference } from "./price-format.js";

/** The renderer supplies the same preceding close as the OHLC legend, omitting
 * it on the first bar and at the reference-to-contract boundary. */
export function candleAnatomy(bar: Candle, previous?: number) {
  const { open, high, low, close } = bar;
  const top = Math.max(open, close), bottom = Math.min(open, close);
  const span = high - low;
  if (!(low > 0 && bottom >= low && high >= top && Number.isFinite(high))) return null;
  const prior = previous !== undefined && previous > 0 && Number.isFinite(previous) ? previous : undefined;
  return {
    span, upper: high - top, body: top - bottom, lower: bottom - low,
    position: span > 0 ? (close - low) / span : undefined,
    direction: close > open ? "up" : close < open ? "down" : "flat",
    prior, trueRange: prior === undefined ? span : Math.max(high, prior) - Math.min(low, prior),
  };
}

export function createSidebarCandle(data: HTMLElement) {
  const section = document.createElement("details");
  section.id = "sidebar-candle-analysis";
  section.className = "sidebar-study";
  const summary = document.createElement("summary");
  const direction = document.createElement("span");
  const wick = document.createElement("i");
  wick.setAttribute("aria-hidden", "true");
  const glyph = document.createElement("i");
  wick.append(glyph);
  summary.append("单根分析", direction, wick);
  const fields = document.createElement("dl");
  fields.className = "sidebar-fields";
  section.append(summary, fields);
  data.append(section);
  const field = (id: string, label: string) => appendField(fields, "sidebar-candle-" + id, label);
  const upper = field("upper", "上影线"), body = field("body", "实体"), lower = field("lower", "下影线");
  const position = field("position", "收盘位置（低 → 高）");
  const gap = field("gap", "开盘较前收"), tr = field("tr", "真实波幅 TR");

  let stats: ReturnType<typeof candleAnatomy> = null;
  let open: number | undefined;
  let digits: number | undefined;
  function showDetails(): void {
    if (!section.open || data.hidden) return;
    const part = (value?: number) => value === undefined ? "—" : formatPriceDifference(value, digits)
      + (stats?.span ? " (" + chartPercentMagnitude(value, stats.span) + ")" : "");
    setText(upper, part(stats?.upper));
    setText(body, part(stats?.body));
    setText(lower, part(stats?.lower));
    setText(position, stats?.position === undefined ? "—" : chartPercentMagnitude(stats.position, 1));
    setChange(gap, open, stats?.prior, digits);
    setText(tr, stats ? formatPriceDifference(stats.trueRange, digits) : "—");
  }
  section.addEventListener("toggle", showDetails);
  return (bar?: Candle, previous?: number, precision?: number) => {
    stats = bar ? candleAnatomy(bar, previous) : null;
    open = bar?.open;
    digits = precision;
    const side = stats?.direction ?? "none";
    if (section.dataset.side !== side) section.dataset.side = side;
    setText(direction, side === "up" ? "阳线" : side === "down" ? "阴线" : stats ? "平盘" : "—");
    if (wick.hidden !== !stats) wick.hidden = !stats;
    if (stats) {
      const range = stats.span ? "span" : "flat";
      if (wick.dataset.range !== range) wick.dataset.range = range;
      // Keep a one-pixel doji inside the 20px preview even when it closes at the low.
      glyph.style.top = (stats.span ? Math.min(95, stats.upper / stats.span * 100) : 50) + "%";
      glyph.style.height = (stats.span ? stats.body / stats.span * 100 : 0) + "%";
    }
    showDetails();
  };
}
