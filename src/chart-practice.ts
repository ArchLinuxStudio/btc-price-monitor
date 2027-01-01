import { chartIntervalLabel, type Candle, type CandleInterval } from "./candle-intervals.js";
import type { ChartSelection } from "./chart-selection.js";
import type { CandleViewport } from "./chart-viewport.js";
import { chartColors, type ChartScale } from "./chart-canvas.js";
import { PracticeBook } from "./chart-practice-model.js";
import { paintPractice } from "./chart-practice-painter.js";
import { createPracticeReport } from "./chart-practice-report.js";
import { practiceLimits, practiceTicket, practiceUnit } from "./chart-practice-ticket.js";
import type { PracticeAction, PracticePosition, PracticeSide, PracticeState, PracticeTrade } from "./chart-practice-types.js";
import { exitLabels } from "./chart-practice-stats.js";
import { setText } from "./chart-sidebar-range.js";
import { formatQuotePrice, productPriceDigits } from "./price-format.js";
import { productQuoteCurrency } from "./product-labels.js";

interface PracticeFrame {
  candles: readonly Candle[];
  selection: ChartSelection;
  interval: CandleInterval;
  ended: boolean;
  formatTime(time: number): string;
}
interface PracticeOptions {
  frame(): PracticeFrame | null;
  pause(): void;
  step(direction: -1 | 1): void;
  redraw(): void;
  locate(trade: PracticeTrade): void;
}

const amounts = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 8 });

function amount(node: HTMLElement, n: number | undefined, currency = "") {
  node.dataset.sign = n === undefined || n === 0 ? "flat" : n > 0 ? "gain" : "loss";
  setText(node, n === undefined ? "—" : (n > 0 ? "+" : "") + amounts.format(n || 0) + (currency ? " " + currency : ""));
}

export function createPractice(options: PracticeOptions) {
  const root = document.getElementById("sidebar-practice")!;
  const toggle = document.getElementById("sidebar-practice-toggle")!;
  const el = (id: string) => document.getElementById("practice-" + id)!;
  const input = (id: string) => el(id) as HTMLInputElement;
  const button = (id: string) => el(id) as HTMLButtonElement;
  const ticket = el("ticket");
  const reportRoot = el("report");
  const mode = el("mode") as HTMLSelectElement;
  const quantity = input("quantity"), fee = input("fee");
  const stop = input("stop"), target = input("target"), marks = input("marks");
  const autoPause = input("pause");
  const book = new PracticeBook();
  let side: PracticeSide = "long";
  let selected: number | undefined;
  let previous: PracticeState | undefined;
  let lastLength = 0;
  let message = "";
  let confirming = false;
  for (const field of [marks, autoPause]) {
    const key = "crypto-top.chart-" + field.id + ".v1";
    try { field.checked = localStorage.getItem(key) !== "false"; } catch { /* Keep the default. */ }
    field.addEventListener("change", () => {
      try { localStorage.setItem(key, String(field.checked)); } catch { /* Session only. */ }
      options.redraw();
    });
  }

  const report = createPracticeReport(reportRoot, index => {
    const frame = options.frame();
    if (!frame) return;
    options.pause();
    const trade = index === undefined ? undefined : book.update(frame.candles).trades[index];
    selected = trade ? index : undefined;
    if (trade) options.locate(trade);
    options.redraw();
  });

  function showReport(show: boolean) {
    ticket.hidden = show;
    reportRoot.hidden = !show;
    button("ticket-tab").setAttribute("aria-pressed", String(!show));
    button("report-tab").setAttribute("aria-pressed", String(show));
    selected = undefined;
    confirming = false;
    message = "";
    options.redraw();
  }

  function draft() {
    return { side, quantity: quantity.value, fee: fee.value, stop: stop.value,
      target: target.value, percent: mode.value === "percent" };
  }

  function syncLimits(position: PracticePosition | null) {
    mode.value = "price";
    stop.value = String(position?.stop ?? "");
    target.value = String(position?.target ?? "");
    if (position) side = position.side;
  }

  function reset() {
    book.clear();
    report.clear();
    lastLength = 0;
    previous = undefined;
    side = "long";
    fee.value = "0";
    quantity.value = "1";
    syncLimits(null);
    showReport(false);
    setText(toggle, "模拟练习");
    setText(el("count"), "0");
    delete toggle.dataset.side;
    root.querySelector("details")!.open = false;
  }

  function renderTicket(frame: PracticeFrame, state: PracticeState) {
    const focused = document.activeElement;
    const { candles, selection, interval, formatTime, ended } = frame;
    const bar = candles[candles.length - 1];
    const { position, realized, floating } = state;
    const currency = productQuoteCurrency(selection.product);
    const digits = productPriceDigits(selection.product);
    const price = (v?: number) => formatQuotePrice(v, digits);
    setText(el("price"), price(bar.close) + " " + currency);
    setText(el("time"), formatTime(bar.openTime).slice(0, 16));
    setText(el("interval"), chartIntervalLabel(interval));
    setText(el("unit"), practiceUnit(selection.product));
    amount(el("realized"), realized, currency);
    ticket.dataset.side = position?.side ?? side;
    button("long").setAttribute("aria-pressed", String(side === "long"));
    button("short").setAttribute("aria-pressed", String(side === "short"));
    setText(button("enter"), side === "long" ? "模拟开多" : "模拟开空");
    ticket.querySelector<HTMLElement>(".practice-side")!.hidden = !!position;
    el("size").hidden = button("enter").hidden = !!position;
    el("position").hidden = el("manage").hidden = !position;
    if (position) {
      setText(el("direction"), (position.side === "long" ? "多仓 " : "空仓 ") + amounts.format(position.quantity));
      amount(el("floating"), floating, currency);
      setText(el("entry"), "入场 " + price(position.entry));
      setText(el("fee-value"), String(position.feePercent) + "%");
      setText(el("active"), price(position.stop) + " / " + price(position.target));
    }
    const suffix = mode.value === "percent" ? "幅度 (%)" : "价";
    setText(el("stop-label"), "止损" + suffix);
    setText(el("target-label"), "止盈" + suffix);
    const order = practiceTicket(draft(), bar, position);
    const invalid = typeof order === "string";
    const blocked = ended || !!bar.reference;
    button("enter").disabled = blocked || invalid;
    button("reverse").disabled = blocked;
    button("close").disabled = !!bar.reference;
    button("cancel").disabled = blocked || (position?.stop === undefined && position?.target === undefined);
    button("apply").disabled = blocked || invalid
      || (order.limits.stop === position?.stop && order.limits.target === position?.target);
    mode.disabled = stop.disabled = target.disabled = blocked;
    el("preview").hidden = invalid || blocked || (order.risk === undefined && order.reward === undefined);
    if (!invalid && !el("preview").hidden) {
      amount(el("risk"), order.risk);
      amount(el("reward"), order.reward);
      setText(el("ratio"), order.ratio && Number.isFinite(order.ratio) ? order.ratio.toFixed(2) + " ∶ 1" : "—");
    }
    const hint = bar.reference ? "参考价不可模拟成交，请前进至交易 K 线。"
      : ended ? (position ? "回放结束，可按最后收盘价平仓。" : "已到最后一根。可回退练习或查看战绩。")
      : invalid ? order : "按当前收盘价模拟成交。可右击主图填写价格。";
    const note = el("note");
    setText(note, confirming ? "清空本次练习的所有记录？再次点击确认。" : message || hint);
    note.dataset.error = String(confirming || invalid || !!bar.reference);
    button("undo").disabled = !state.canUndo;
    button("clear").disabled = !state.canUndo;
    setText(button("clear"), confirming ? "确认清空" : "清空练习");
    // Opening, closing or undoing a position can remove the focused action.
    // Keep keyboard stepping and Escape within the panel when that happens.
    if (focused instanceof HTMLButtonElement && ticket.contains(focused)
      && (focused.disabled || focused.closest("[hidden]"))) {
      button("ticket-tab").focus({ preventScroll: true });
    }
  }

  // The book only sees the revealed prefix, even while the panel is closed.
  function sync(frame: PracticeFrame): PracticeState {
    const state = book.update(frame.candles);
    if (previous !== state) {
      const rewind = frame.candles.length < lastLength;
      if (rewind && previous?.trades !== state.trades) report.clear();
      if (previous?.position !== state.position || rewind) syncLimits(state.position);
      if (rewind || (selected !== undefined && previous?.trades[selected] !== state.trades[selected])) selected = undefined;
      if (lastLength !== frame.candles.length) {
        confirming = false;
        message = "";
        const last = state.trades[state.trades.length - 1];
        if (!rewind && last && last.exitIndex >= lastLength && !state.position) {
          if (autoPause.checked && (last.reason === "stop" || last.reason === "target")) options.pause();
          message = exitLabels[last.reason] + " · " + formatQuotePrice(last.exit, productPriceDigits(frame.selection.product));
        }
      }
      previous = state;
      lastLength = frame.candles.length;
      setText(el("count"), String(state.trades.length));
      setText(toggle, !state.position ? "模拟练习" : state.position.side === "long" ? "模拟 · 多" : "模拟 · 空");
      if (state.position) toggle.dataset.side = state.position.side;
      else delete toggle.dataset.side;
    }
    return state;
  }

  function refresh() {
    const frame = options.frame();
    if (!frame) return;
    const state = sync(frame);
    if (!root.hidden && !ticket.hidden) renderTicket(frame, state);
  }

  function act(action?: PracticeAction) {
    const frame = options.frame();
    if (!frame) return;
    options.pause();
    confirming = false;
    const { candles, ended } = frame;
    const { position } = sync(frame);
    if (ended && action?.kind !== "close") return;
    if (!action) {
      const parsed = practiceTicket(draft(), candles[candles.length - 1], position);
      if (typeof parsed === "string") { refresh(); return; }
      action = parsed.action;
    }
    const error = book.act(candles, action);
    message = error ?? (action.kind === "open" ? "已模拟开仓。前进或播放以观察盈亏。"
      : action.kind === "close" ? "已模拟平仓，可在战绩中查看。" : action.kind === "reverse"
      ? "已反手，原止损和止盈已取消。" : "止损止盈已更新，下一根起生效。");
    refresh();
    options.redraw();
  }

  function edit() {
    options.pause();
    message = "";
    confirming = false;
    refresh();
  }

  function setPrices() {
    const frame = options.frame();
    if (!frame || mode.value === "price") return;
    const close = frame.candles[frame.candles.length - 1].close;
    const limits = practiceLimits(draft(), close, book.update(frame.candles).position?.side ?? side);
    const value = (v?: number) => v && Number.isFinite(v) && v > 0 ? String(v) : "";
    stop.value = value(limits.stop);
    target.value = value(limits.target);
    mode.value = "price";
  }

  button("ticket-tab").addEventListener("click", () => showReport(false));
  button("report-tab").addEventListener("click", () => showReport(true));
  for (const name of ["long", "short"] as const) {
    button(name).addEventListener("click", () => { side = name; edit(); });
  }
  for (const field of [quantity, fee, stop, target]) field.addEventListener("input", edit);
  mode.addEventListener("change", () => {
    const frame = options.frame();
    if (!frame) return;
    if (mode.value === "price") {
      mode.value = "percent";
      setPrices();
    } else {
      const close = frame.candles[frame.candles.length - 1].close;
      const convert = (input: HTMLInputElement, above: boolean) => {
        const price = Number(input.value);
        const diff = (above ? price - close : close - price) / close * 100;
        input.value = price > 0 && diff > 0 ? String(Number(diff.toPrecision(12))) : "";
      };
      convert(stop, side === "short");
      convert(target, side === "long");
    }
    edit();
  });
  button("enter").addEventListener("click", () => act());
  button("apply").addEventListener("click", () => act());
  button("cancel").addEventListener("click", () => act({ kind: "limits" }));
  button("close").addEventListener("click", () => act({ kind: "close" }));
  button("reverse").addEventListener("click", () => act({ kind: "reverse" }));
  button("undo").addEventListener("click", () => {
    const frame = options.frame();
    if (!frame) return;
    options.pause();
    book.undo(frame.candles);
    confirming = false;
    message = "已撤销上一次手动操作。";
    refresh();
    options.redraw();
  });
  button("clear").addEventListener("click", () => {
    options.pause();
    if (!confirming) { confirming = true; refresh(); return; }
    reset();
    message = "本次模拟记录已清空。";
    refresh();
  });
  button("clear").addEventListener("blur", () => { if (confirming) { confirming = false; refresh(); } });
  root.addEventListener("focusin", () => options.pause());
  document.getElementById("chart-sidebar-panel")!.addEventListener("keydown", e => {
    if (root.hidden || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !e.shiftKey
      || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    options.step(e.key === "ArrowRight" ? 1 : -1);
  });

  function paint(ctx: CanvasRenderingContext2D, scale: ChartScale, viewport: CandleViewport,
    legend: HTMLElement, rightInset: number) {
    const frame = options.frame();
    if (!frame) return;
    const state = sync(frame);
    if (!root.hidden) {
      if (ticket.hidden) report.render(state, frame.selection, frame.interval, frame.formatTime, selected);
      else renderTicket(frame, state);
    }
    if (!marks.checked || (!state.position && !state.trades.length)) return;
    paintPractice(ctx, scale, viewport, state, {
      colors: chartColors(),
      digits: productPriceDigits(frame.selection.product), selected: reportRoot.hidden || root.hidden ? undefined : selected, rightInset,
      legend: { width: legend.offsetLeft + legend.offsetWidth, height: legend.offsetTop + legend.offsetHeight },
    });
  }

  return {
    paint, reset,
    advance() {
      const frame = options.frame();
      if (frame && frame.candles.length !== lastLength) sync(frame);
    },
    fill(field: "stop" | "target", price: string) {
      showReport(false);
      refresh();
      setPrices();
      const input = field === "stop" ? stop : target;
      input.value = price;
      edit();
      input.focus();
      input.select();
    },
  };
}
