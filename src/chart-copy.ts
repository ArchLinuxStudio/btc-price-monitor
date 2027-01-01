import type { Candle, CandleInterval } from "./candle-intervals.js";
import type { ChartSelection } from "./chart-selection.js";
import { candleVolumeUnit, marketSourceNames, productDisplaySymbol } from "./product-labels.js";

// Venue identifiers are text cells, even when a spreadsheet might parse a formula.
export function textCell(value: string): string {
  const cell = value.replace(/[\r\n\t]/g, " ");
  return /^\s*[=+@-]/.test(cell) ? "'" + cell : cell;
}

/** Tab-separated raw exchange values, with UTC times independent of chart display settings. */
export function candleTable(selection: ChartSelection, interval: CandleInterval, bars: readonly Candle[]): string {
  const { product, marketSource } = selection;
  if (!marketSource || !bars.length) return "";
  const venue = marketSourceNames[marketSource];
  const symbol = textCell(productDisplaySymbol(product, marketSource));
  const unit = textCell(candleVolumeUnit(product, marketSource));
  const rows = ["交易所\t标的\t周期\t开盘时间 (UTC)\t开盘\t最高\t最低\t收盘\t成交量\t成交量单位\t数据类型"];
  for (const bar of bars) {
    const volume = bar.reference || marketSource === "bitget" || product.marketType === "index" ? undefined : bar.volume;
    rows.push([venue, symbol, interval, new Date(bar.openTime).toISOString(), bar.open, bar.high,
      bar.low, bar.close, volume ?? "", volume === undefined ? "" : unit,
      bar.reference ? "上线前 · 前复权参考价" : "交易所行情"].join("\t"));
  }
  return rows.join("\n");
}

/** Only run on an explicit copy action. Some desktop WebViews lack async clipboard support. */
export async function copyChartText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { return false; }
  const field = document.createElement("textarea");
  const previous = document.activeElement;
  field.className = "sr-only";
  field.readOnly = true;
  field.value = text;
  document.body.append(field);
  try {
    field.select();
    return document.execCommand("copy");
  } catch { return false; }
  finally {
    field.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  }
}
