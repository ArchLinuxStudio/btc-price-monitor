import type { CandleInterval } from "./candle-intervals.js";
import { textCell } from "./chart-copy.js";
import type { PracticeExit, PracticeTrade } from "./chart-practice-types.js";
import type { ChartSelection } from "./chart-selection.js";
import { marketSourceNames, productDisplaySymbol, productQuoteCurrency } from "./product-labels.js";

export const exitLabels: Record<PracticeExit, string> = {
  close: "手动平仓", reverse: "反手", stop: "止损", target: "止盈",
};

/** One point per completed trade, starting at zero. Net results already include both fees. */
export function practiceStats(trades: readonly PracticeTrade[]) {
  let wins = 0, losses = 0, profits = 0, deficits = 0;
  let fees = 0, net = 0, peak = 0, trough = 0, drawdown = 0;
  const curve = [0];
  for (const trade of trades) {
    if (trade.net > 0) {
      wins++;
      profits += trade.net;
    } else if (trade.net < 0) {
      losses++;
      deficits += trade.net;
    }
    fees += trade.entryFee + trade.exitFee;
    net += trade.net;
    peak = Math.max(peak, net);
    trough = Math.min(trough, net);
    drawdown = Math.max(drawdown, peak - net);
    curve.push(net);
  }
  return {
    wins, losses, flat: trades.length - wins - losses,
    winRate: trades.length ? wins / trades.length : null,
    profits, deficits, fees, net, peak, trough, drawdown, curve,
  };
}

/** Bound SVG size while retaining each column's high and low in time order. */
export function curveIndices(values: readonly number[], width: number): number[] {
  const last = values.length - 1;
  if (last <= width * 2) return Array.from(values.keys());
  const indices = [0];
  for (let col = 0; col < width; col++) {
    const first = 1 + Math.floor(col * (last - 1) / width);
    const end = 1 + Math.floor((col + 1) * (last - 1) / width);
    let low = first, high = first;
    for (let i = first + 1; i < end; i++) {
      if (values[i] < values[low]) low = i;
      if (values[i] > values[high]) high = i;
    }
    indices.push(Math.min(low, high));
    if (low !== high) indices.push(Math.max(low, high));
  }
  indices.push(last);
  return indices;
}

export function practiceTable(trades: readonly PracticeTrade[], selection: ChartSelection, interval: CandleInterval): string {
  const { marketSource, product } = selection;
  if (!marketSource || !trades.length) return "";
  const common = ["本地模拟", textCell(marketSourceNames[marketSource]), textCell(productDisplaySymbol(product, marketSource)),
    textCell(interval), textCell(productQuoteCurrency(product))];
  const rows = [["类型", "数据源", "标的", "周期", "计价单位", "序号", "方向", "数量", "开仓 K 线起始 (UTC)", "开仓价",
    "平仓 K 线起始 (UTC)", "平仓价", "平仓原因", "止损价", "止盈价", "单边费率 (%)", "开仓费", "平仓费",
    "净盈亏", "累计净盈亏"].join("\t")];
  let total = 0;
  trades.forEach((trade, i) => {
    total += trade.net;
    rows.push([...common, i + 1, trade.side === "long" ? "多" : "空", trade.quantity,
      new Date(trade.entryTime).toISOString(), trade.entry, new Date(trade.exitTime).toISOString(),
      trade.exit, exitLabels[trade.reason], trade.stop ?? "", trade.target ?? "", trade.feePercent,
      trade.entryFee, trade.exitFee, trade.net, total].join("\t"));
  });
  return rows.join("\n");
}
