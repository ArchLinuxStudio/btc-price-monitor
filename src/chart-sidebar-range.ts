import type { Candle } from "./candle-intervals.js";
import type { ChartSelection } from "./chart-selection.js";
import type { ChartTimeFormatter } from "./chart-timezone.js";
import { candleViewportBounds, type CandleViewport, type CandleViewportBounds } from "./chart-viewport.js";
import { chartPercentMagnitude, formatChartChange, formatPriceDifference, formatQuotePrice, productPriceDigits } from "./price-format.js";
import { candleVolumeUnit } from "./product-labels.js";

const volumeNumber = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 12 });

export function sidebarVolume(volume: number | undefined, selection: ChartSelection | null): string {
  if (volume === undefined || !Number.isFinite(volume) || volume < 0) return "—";
  const unit = selection && candleVolumeUnit(selection.product, selection.marketSource);
  return unit ? volumeNumber.format(volume) + " " + unit : "—";
}

export function sidebarRange(candle: Pick<Candle, "high" | "low"> | undefined, digits?: number): string {
  if (!candle || !(candle.high >= candle.low && candle.low > 0)) return "—";
  const span = candle.high - candle.low;
  return formatPriceDifference(span, digits) + " (" + chartPercentMagnitude(span, candle.low) + ")";
}

export function setText(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

export function setChange(field: HTMLElement, close?: number, base?: number, digits?: number): void {
  let value = "—";
  let direction = "flat";
  if (close !== undefined && base !== undefined && base > 0) {
    const delta = close - base;
    value = formatChartChange(close, base, digits);
    direction = delta < 0 ? "down" : delta > 0 ? "up" : "flat";
  }
  setText(field, value);
  if (field.dataset.direction !== direction) field.dataset.direction = direction;
}

export function appendField(group: HTMLElement, id: string, name: string) {
  const row = document.createElement("div");
  const label = document.createElement("dt");
  label.textContent = name;
  const value = document.createElement("dd");
  value.id = id;
  row.append(label, value);
  group.append(row);
  return value;
}

/** Match the footer and copied rows. Only an entirely pre-listing window uses reference prices. */
export function visibleRangeStats(candles: readonly Candle[], { startIndex, endIndex }: CandleViewportBounds) {
  if (startIndex >= endIndex) return null;
  let first = startIndex;
  while (first < endIndex && candles[first].reference) first++;
  const reference = first === endIndex;
  if (reference) first = startIndex;
  let last = first, high = -Infinity, low = Infinity;
  let up = 0, down = 0, flat = 0, total = 0;
  for (let index = first; index < endIndex; index++) {
    const bar = candles[index];
    if (!reference && bar.reference) continue;
    last = index;
    high = Math.max(high, bar.high);
    low = Math.min(low, bar.low);
    if (bar.close > bar.open) up++;
    else if (bar.close < bar.open) down++;
    else flat++;
    total += bar.volume !== undefined && bar.volume >= 0 ? bar.volume : NaN;
  }
  return {
    first: candles[first], last: candles[last], high, low, up, down, flat, reference,
    omitted: endIndex - startIndex - (up + down + flat),
    volume: reference || !Number.isFinite(total) ? undefined : total,
  };
}

export function createSidebarRange(
  data: HTMLElement, clock: { readonly formatter: Pick<ChartTimeFormatter, "detail"> },
  getSelection: () => ChartSelection | null,
) {
  const section = document.createElement("details");
  section.id = "sidebar-visible-range";
  section.className = "sidebar-study";
  section.hidden = true;
  const summary = document.createElement("summary");
  const count = document.createElement("span");
  summary.append("可视区统计", count);
  const scope = document.createElement("p");
  const fields = document.createElement("dl");
  fields.className = "sidebar-fields";
  section.append(summary, scope, fields);
  data.append(section);
  const field = (id: string, name: string) => appendField(fields, "sidebar-visible-" + id, name);
  const first = field("first", "首根时间"), last = field("last", "末根时间");
  const open = field("open", "首根开盘"), close = field("close", "末根收盘");
  const change = field("change", "区间涨跌");
  const high = field("high", "最高"), low = field("low", "最低");
  const range = field("span", "高低差"), directions = field("counts", "阳 / 阴 / 平");
  const volume = field("volume", "累计成交量");

  let candles: readonly Candle[] = [];
  let viewport: CandleViewport = { start: 0, count: 0 };
  function show(): void {
    if (data.hidden) return;
    const selection = getSelection();
    section.hidden = !candles.length || !selection;
    if (section.hidden || !selection) return;
    const bounds = candleViewportBounds(viewport, candles.length);
    const size = bounds.endIndex - bounds.startIndex;
    setText(count, size + " 根");
    if (!section.open) return;
    const stats = visibleRangeStats(candles, bounds);
    if (!stats) return;
    const digits = productPriceDigits(selection.product);
    scope.hidden = !stats.reference && !stats.omitted;
    setText(scope, stats.reference ? "上线前 · 前复权参考价" : stats.omitted
      ? `仅统计 ${size - stats.omitted} 根合约，已排除 ${stats.omitted} 根参考价` : "");
    setText(first, clock.formatter.detail(stats.first.openTime));
    setText(last, clock.formatter.detail(stats.last.openTime));
    setText(open, formatQuotePrice(stats.first.open, digits));
    setText(close, formatQuotePrice(stats.last.close, digits));
    setChange(change, stats.last.close, stats.first.open, digits);
    setText(high, formatQuotePrice(stats.high, digits));
    setText(low, formatQuotePrice(stats.low, digits));
    setText(range, sidebarRange(stats, digits));
    setText(directions, `${stats.up} / ${stats.down} / ${stats.flat}`);
    setText(volume, sidebarVolume(stats.volume, selection));
  }
  section.addEventListener("toggle", show);
  return {
    show,
    setRange(next: readonly Candle[], view: CandleViewport) {
      candles = next;
      viewport = view;
      show();
    },
  };
}
