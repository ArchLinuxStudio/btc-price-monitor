import type { Candle } from "./candle-intervals.js";
import { checkLimits, checkSize, exitResult } from "./chart-practice-model.js";
import type { PracticeAction, PracticeLimits, PracticePosition, PracticeSide } from "./chart-practice-types.js";
import type { Product } from "./product-model.js";

export interface PracticeDraft {
  side: PracticeSide;
  quantity: string;
  fee: string;
  stop: string;
  target: string;
  percent: boolean;
}

export function practiceUnit(product: Product): string {
  if (product.marketType === "index") return "点数倍数";
  if (product.marketType === "cfd") return "数量 (" + product.symbol.split("/")[0] + ")";
  if (product.marketType === "etf") return "数量 (股)";
  if (product.marketType === "perpetual") return "标的单位数";
  return "数量 (" + product.symbol.replace(/\/USDT$/, "") + ")";
}

function decimal(input: string): number {
  const text = input.trim();
  return /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) ? Number(text) : NaN;
}

export function practiceLimits(draft: PracticeDraft, close: number, side: PracticeSide): PracticeLimits {
  function price(text: string, above: boolean) {
    if (!text.trim()) return undefined;
    const n = decimal(text);
    if (!draft.percent) return n;
    if (!(n > 0 && Number.isFinite(n))) return NaN;
    // Keep an exact decimal threshold reachable at a candle's printed high/low.
    return Number((close * (1 + (above ? n : -n) / 100)).toPrecision(15));
  }
  return { stop: price(draft.stop, side === "short"), target: price(draft.target, side === "long") };
}

/** Percentages are a one-time conversion. Existing levels stay at their accepted prices. */
export function practiceTicket(draft: PracticeDraft, bar: Candle, position: PracticePosition | null) {
  if (bar.reference || !Number.isFinite(bar.close) || bar.close <= 0) return "参考价不可模拟成交，请前进至交易 K 线。";
  const side = position?.side ?? draft.side;
  const quantity = position?.quantity ?? decimal(draft.quantity);
  const feePercent = position?.feePercent ?? decimal(draft.fee);
  const limits = practiceLimits(draft, bar.close, side);
  const error = checkSize(quantity, feePercent) ?? checkLimits(limits, side, bar.close);
  if (error) return error;
  const action: PracticeAction = position ? { kind: "limits", ...limits }
    : { kind: "open", side, quantity, feePercent, ...limits };
  const basis = position ?? {
    side, quantity, feePercent, entry: bar.close, entryTime: bar.openTime, entryIndex: 0,
    entryFee: bar.close * quantity * (feePercent / 100),
  };
  const net = (price?: number) => price === undefined ? undefined : exitResult(basis, price).net;
  const risk = net(limits.stop), reward = net(limits.target);
  if (![risk, reward, basis.entryFee].every(n => n === undefined || Number.isFinite(n))) return "模拟盈亏超出计算范围";
  const ratio = risk !== undefined && risk < 0 && reward !== undefined && reward > 0 ? reward / -risk : undefined;
  return { action, limits, risk, reward, ratio };
}
