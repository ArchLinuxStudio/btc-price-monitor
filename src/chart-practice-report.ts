import type { CandleInterval } from "./candle-intervals.js";
import { copyChartText } from "./chart-copy.js";
import { button, element } from "./chart-dialog-elements.js";
import { curveIndices, exitLabels, practiceStats, practiceTable } from "./chart-practice-stats.js";
import type { PracticeState, PracticeTrade } from "./chart-practice-types.js";
import type { ChartSelection } from "./chart-selection.js";
import { formatQuotePrice, productPriceDigits } from "./price-format.js";
import { productQuoteCurrency } from "./product-labels.js";

const pageSize = 10;
const amounts = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 8 });
const number = (value: number) => value === 0 ? "0" : amounts.format(value);
function signed(node: HTMLElement, value: number) {
  node.dataset.sign = value > 0 ? "gain" : value < 0 ? "loss" : "flat";
  node.textContent = (value > 0 ? "+" : "") + number(value);
}

function createCurve() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.id = "practice-curve";
  svg.setAttribute("viewBox", "0 0 216 68");
  svg.setAttribute("role", "img");
  const baseline = document.createElementNS(ns, "path");
  const area = document.createElementNS(ns, "path");
  const line = document.createElementNS(ns, "path");
  const dot = document.createElementNS(ns, "circle");
  baseline.setAttribute("class", "practice-zero");
  area.setAttribute("class", "practice-area");
  line.setAttribute("class", "practice-curve-line");
  dot.setAttribute("r", "3");
  svg.append(baseline, area, line, dot);

  function update({ curve, peak, trough }: ReturnType<typeof practiceStats>, selected?: number) {
    const last = curve.length - 1;
    const x = (i: number) => 4 + 208 * i / last;
    const y = (net: number) => peak === trough ? 34 : 4 + 60 * (peak - net) / (peak - trough);
    const zero = y(0);
    const current = selected !== undefined && curve[selected + 1] !== undefined ? selected + 1 : last;
    const path = "M" + curveIndices(curve, 208).map(i => x(i).toFixed(2) + " " + y(curve[i]).toFixed(2)).join("L");
    baseline.setAttribute("d", "M0 " + zero + "H216");
    area.setAttribute("d", path + "V" + zero + "H4Z");
    line.setAttribute("d", path);
    dot.setAttribute("cx", String(x(current)));
    dot.setAttribute("cy", String(y(curve[current])));
    svg.setAttribute("aria-label", "已平仓累计净盈亏，最低 " + number(trough) + "，最高 " + number(peak)
      + "，第 " + current + " 笔后 " + number(curve[current]));
  }
  function clear() {
    for (const path of [baseline, area, line]) path.removeAttribute("d");
    svg.removeAttribute("aria-label");
    dot.removeAttribute("cx");
    dot.removeAttribute("cy");
  }
  return { svg, update, clear };
}

function tradeButton(trade: PracticeTrade, index: number, digits: number | undefined,
  formatTime: (ms: number) => string, choose: () => void) {
  const row = button("", choose);
  row.dataset.trade = String(index);
  const head = element("span", "practice-log-head");
  const side = trade.side === "long" ? "多" : "空";
  const pnl = element("strong");
  signed(pnl, trade.net);
  head.append(element("strong", "", "#" + (index + 1) + "　" + side + " · " + exitLabels[trade.reason]), pnl);
  row.append(head);
  const price = (value?: number) => formatQuotePrice(value, digits);
  function event(label: string, time: number, value: number) {
    const line = element("span", "practice-log-price");
    line.append(element("span", "", label + " " + formatTime(time).slice(0, 16)), element("span", "", price(value)));
    row.append(line);
  }
  event("开", trade.entryTime, trade.entry);
  event("平", trade.exitTime, trade.exit);
  if (trade.stop !== undefined || trade.target !== undefined) {
    row.append(element("span", "", "止损 " + price(trade.stop) + "　止盈 " + price(trade.target)));
  }
  row.append(element("span", "", "数量 " + number(trade.quantity) + "　费用 " + number(trade.entryFee + trade.exitFee)));
  return row;
}

interface Report {
  trades: readonly PracticeTrade[];
  stats: ReturnType<typeof practiceStats>;
  selection: ChartSelection;
  interval: CandleInterval;
  formatTime(ms: number): string;
  selected?: number;
}

export function createPracticeReport(root: HTMLElement, select: (index: number | undefined) => void) {
  const empty = element("p", "practice-empty", "暂无已平仓记录。完成一次模拟平仓后，这里会显示累计净盈亏和逐笔明细。");
  const summary = element("div", "practice-summary");
  const caption = element("span");
  const total = element("strong");
  total.id = "practice-net";
  const chart = createCurve();
  const score = element("div", "practice-score");
  const metrics = element("dl", "practice-metrics");

  function metric(label: string, id: string) {
    const group = element("div");
    const value = element("dd");
    value.id = "practice-" + id;
    group.append(element("dt", "", label), value);
    metrics.append(group);
    return value;
  }
  const rate = metric("胜率", "wins");
  const drawdown = metric("最大回撤", "drawdown");
  const profits = metric("盈利合计", "profits");
  const deficits = metric("亏损合计", "deficits");
  const average = metric("每笔均值", "average");
  const fees = metric("手续费合计", "fees");
  summary.append(caption, total, chart.svg, score, metrics,
    element("p", "", "仅统计已平仓的模拟交易。盈亏已扣双边费用，回撤按每次平仓后的累计净额计算。"));

  const history = element("div", "practice-log");
  const header = element("div", "practice-log-head");
  const count = element("strong");
  const copy = button("复制明细", () => void copyTrades());
  copy.id = "practice-copy";
  copy.setAttribute("aria-live", "polite");
  header.append(count, copy);
  const pages = element("div", "practice-pages");
  const newer = button("较新", () => { page--; showPage(); });
  const older = button("较早", () => { page++; showPage(); });
  const position = element("span");
  newer.id = "practice-newer";
  older.id = "practice-older";
  pages.append(newer, position, older);
  const list = element("ul");
  list.id = "practice-list";
  list.setAttribute("aria-label", "已平仓交易，最近的在前");
  history.append(header, element("p", "", "按图表时区显示 K 线起始时间。点记录可定位，再点取消。"), pages, list);
  root.append(empty, summary, history);

  let report: Report | undefined;
  let page = 0, copyVersion = 0, timer = 0;

  function resetCopy() {
    window.clearTimeout(timer);
    copyVersion++;
    copy.textContent = "复制明细";
  }

  async function copyTrades() {
    if (!report) return;
    resetCopy();
    const version = copyVersion;
    const { trades, selection, interval } = report;
    const ok = await copyChartText(practiceTable(trades, selection, interval));
    if (version !== copyVersion) return;
    copy.textContent = ok ? "已复制 " + trades.length + " 笔" : "复制失败";
    timer = window.setTimeout(resetCopy, 2200);
  }

  function highlight() {
    for (const row of list.querySelectorAll<HTMLButtonElement>("button")) {
      row.setAttribute("aria-pressed", String(Number(row.dataset.trade) === report?.selected));
    }
  }

  function showPage() {
    if (!report) return;
    const { trades, selection, formatTime } = report;
    const totalPages = Math.ceil(trades.length / pageSize);
    page = Math.max(0, Math.min(page, totalPages - 1));
    pages.hidden = totalPages <= 1;
    newer.disabled = page === 0;
    older.disabled = page === totalPages - 1;
    position.textContent = (page + 1) + " / " + totalPages;
    const digits = productPriceDigits(selection.product);
    const rows = document.createDocumentFragment();
    const end = trades.length - page * pageSize;
    for (let i = end - 1; i >= Math.max(0, end - pageSize); i--) {
      const item = element("li");
      item.append(tradeButton(trades[i], i, digits, formatTime, () => select(report?.selected === i ? undefined : i)));
      rows.append(item);
    }
    list.replaceChildren(rows);
    highlight();
  }

  function clear() {
    report = undefined;
    resetCopy();
    page = 0;
    copy.disabled = true;
    summary.hidden = history.hidden = true;
    empty.hidden = false;
    for (const value of [total, score, rate, drawdown, profits, deficits, average, fees, count, position]) {
      value.textContent = "";
    }
    chart.clear();
    list.replaceChildren();
  }

  function render(state: PracticeState, selection: ChartSelection, interval: CandleInterval,
    formatTime: (ms: number) => string, selected: number | undefined) {
    const { trades } = state;
    if (!trades.length) {
      if (report) clear();
      return;
    }
    const previous = report;
    const changed = previous?.trades !== trades || previous.selection !== selection || previous.interval !== interval;
    if (!changed && previous.formatTime === formatTime && previous.selected === selected) return;
    const stats = changed ? practiceStats(trades) : previous.stats;
    report = { trades, stats, selection, interval, formatTime, selected };
    if (changed) {
      resetCopy();
      empty.hidden = true;
      copy.disabled = summary.hidden = history.hidden = false;
      caption.textContent = "累计净盈亏 · " + productQuoteCurrency(selection.product);
      signed(total, stats.net);
      score.textContent = stats.wins + " 胜　" + stats.losses + " 负　" + stats.flat + " 平";
      rate.textContent = (stats.winRate! * 100).toFixed(1) + "%";
      drawdown.textContent = number(stats.drawdown);
      signed(profits, stats.profits);
      signed(deficits, stats.deficits);
      signed(average, stats.net / trades.length);
      fees.textContent = number(stats.fees);
      count.textContent = "已平仓 " + trades.length + " 笔";
    }
    if (changed || previous.selected !== selected) chart.update(stats, selected);
    if (changed || previous.formatTime !== formatTime) showPage();
    else highlight();
  }

  clear();
  return { render, clear };
}
