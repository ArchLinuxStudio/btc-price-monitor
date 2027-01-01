import type { Candle } from "./candle-intervals.js";
import type {
  PracticeAction, PracticeExit, PracticeLimits, PracticePosition, PracticeSide, PracticeState, PracticeTrade,
} from "./chart-practice-types.js";

interface Checkpoint {
  index: number;
  manual: boolean;
  position: PracticePosition | null;
  realized: number;
  tradeCount: number;
}

function tradable(bar: Candle | undefined): bar is Candle {
  return !!bar && !bar.reference && Number.isSafeInteger(bar.openTime) && bar.openTime >= 0
    && bar.low > 0 && bar.low <= Math.min(bar.open, bar.close)
    && bar.high >= Math.max(bar.open, bar.close) && Number.isFinite(bar.high);
}

export function checkLimits({ stop, target }: PracticeLimits, side: PracticeSide, price: number): string | null {
  const long = side === "long";
  if (stop !== undefined) {
    if (!Number.isFinite(stop) || stop <= 0) return "止损价必须是正数";
    if (long ? stop >= price : stop <= price) return long ? "多单止损须低于当前收盘价" : "空单止损须高于当前收盘价";
  }
  if (target !== undefined) {
    if (!Number.isFinite(target) || target <= 0) return "止盈价必须是正数";
    if (long ? target <= price : target >= price) return long ? "多单止盈须高于当前收盘价" : "空单止盈须低于当前收盘价";
  }
  return null;
}

export function checkSize(quantity: number, feePercent: number): string | null {
  if (!(quantity > 0 && quantity <= 1e12 && Number.isFinite(quantity))) return "数量须大于 0 且不超过 1 万亿";
  if (!(feePercent >= 0 && feePercent <= 10 && Number.isFinite(feePercent))) return "单边费率须在 0% 至 10% 之间";
  return null;
}

function enter(bar: Candle, index: number, side: PracticeSide, quantity: number, feePercent: number,
  { stop, target }: PracticeLimits = {}): PracticePosition {
  return {
    side, quantity, feePercent, stop, target, entry: bar.close, entryIndex: index,
    entryTime: bar.openTime, entryFee: bar.close * quantity * (feePercent / 100),
  };
}

function floating(position: PracticePosition, price: number): number {
  const change = position.side === "long" ? price - position.entry : position.entry - price;
  return change * position.quantity - position.entryFee;
}

export function exitResult(position: PracticePosition, price: number) {
  const exitFee = price * position.quantity * (position.feePercent / 100);
  return { exitFee, net: floating(position, price) - exitFee };
}

function exit(position: PracticePosition, index: number, bar: Candle, reason: PracticeExit, price: number): PracticeTrade {
  return { ...position, exit: price, exitIndex: index, exitTime: bar.openTime, reason, ...exitResult(position, price) };
}

/** A gap at the open is observed first. If both levels are crossed later,
 * OHLC gives no ordering information, so use the adverse outcome. */
function trigger(position: PracticePosition, index: number, bar: Candle): PracticeTrade | undefined {
  const { stop, target, side } = position;
  const long = side === "long";
  if (stop !== undefined && (long ? bar.open <= stop : bar.open >= stop)) return exit(position, index, bar, "stop", bar.open);
  if (target !== undefined && (long ? bar.open >= target : bar.open <= target)) return exit(position, index, bar, "target", bar.open);
  if (stop !== undefined && (long ? bar.low <= stop : bar.high >= stop)) return exit(position, index, bar, "stop", stop);
  if (target !== undefined && (long ? bar.high >= target : bar.low <= target)) return exit(position, index, bar, "target", target);
}

/** One instance per frozen replay. Save changes rather than one state per bar.
 * Rewinding only moves the visible cutoff until the user commits a new action. */
export class PracticeBook {
  private events: Checkpoint[] = [];
  private trades: PracticeTrade[] = [];
  private scanned = 0;
  private visible = 0;
  private cached?: { length: number; state: PracticeState };

  clear(): void {
    this.truncate(0, 0);
    this.cached = undefined;
  }

  private truncate(count: number, scanned: number): void {
    this.events.length = count;
    this.trades.length = this.events[count - 1]?.tradeCount ?? 0;
    this.scanned = scanned;
    this.visible = count;
  }

  private record(index: number, manual: boolean, position: PracticePosition | null, trade?: PracticeTrade): void {
    const realized = this.events[this.events.length - 1]?.realized ?? 0;
    if (trade) this.trades.push(Object.freeze(trade));
    this.events.push({ index, manual, position: position ? Object.freeze(position) : null,
      realized: realized + (trade?.net ?? 0), tradeCount: this.trades.length });
  }

  private advance(candles: readonly Candle[]): void {
    if (candles.length <= this.scanned) return;
    const position = this.events[this.events.length - 1]?.position;
    // Any manual actions up to the furthest visited point already have
    // checkpoints. Only the last position can trigger on newly revealed bars.
    if (position && (position.stop !== undefined || position.target !== undefined)) {
      for (let i = this.scanned; i < candles.length; i++) {
        const bar = candles[i];
        if (!tradable(bar)) continue;
        const trade = trigger(position, i, bar);
        if (trade) {
          this.record(i, false, null, trade);
          break;
        }
      }
    }
    this.scanned = candles.length;
  }

  update(candles: readonly Candle[]): PracticeState {
    const length = candles.length;
    if (this.cached?.length === length) return this.cached.state;
    this.advance(candles);
    let lo = 0, hi = this.events.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.events[mid].index < length) lo = mid + 1;
      else hi = mid;
    }
    this.visible = lo;
    const checkpoint = this.events[lo - 1];
    const position = checkpoint?.position ?? null;
    const count = checkpoint?.tradeCount ?? 0;
    const prior = this.cached?.state.trades;
    const trades = prior && prior.length === count && prior[count - 1] === this.trades[count - 1]
      ? prior : Object.freeze(this.trades.slice(0, count));
    const bar = candles[length - 1];
    const state = Object.freeze({
      position, trades, realized: checkpoint?.realized ?? 0, canUndo: lo > 0,
      floating: position && tradable(bar) ? floating(position, bar.close) : 0,
    });
    this.cached = { length, state };
    return state;
  }

  act(candles: readonly Candle[], action: PracticeAction): string | null {
    const index = candles.length - 1;
    const bar = candles[index];
    if (!tradable(bar)) return "请选择已回放的交易 K 线，参考价不能用于模拟成交";
    const { position, realized } = this.update(candles);
    let next: PracticePosition | null = null;
    let trade: PracticeTrade | undefined;
    if (action.kind === "open") {
      if (position) return "已有持仓，请先平仓或反手";
      const { side, quantity, feePercent } = action;
      if (side !== "long" && side !== "short") return "请选择做多或做空";
      const error = checkSize(quantity, feePercent) ?? checkLimits(action, side, bar.close);
      if (error) return error;
      next = enter(bar, index, side, quantity, feePercent, action);
    } else {
      if (!position) return "当前没有持仓";
      if (action.kind === "limits") {
        const error = checkLimits(action, position.side, bar.close);
        if (error) return error;
        if (action.stop === position.stop && action.target === position.target) return "止损和止盈未变化";
        next = { ...position, stop: action.stop, target: action.target };
      } else if (action.kind === "close" || action.kind === "reverse") {
        trade = exit(position, index, bar, action.kind, bar.close);
        if (!Number.isFinite(realized + trade.net)) return "模拟盈亏超出计算范围";
        if (action.kind === "reverse") {
          next = enter(bar, index, position.side === "long" ? "short" : "long", position.quantity, position.feePercent);
        }
      } else return "未知的模拟操作";
    }
    if (next) {
      for (const price of [next.entry, next.stop, next.target]) {
        if (price !== undefined && (!Number.isFinite(price * next.quantity) || price * next.quantity === 0)) {
          return "价格与数量的乘积超出计算范围";
        }
      }
    }
    // Validation must finish before abandoning any hidden future actions.
    this.truncate(this.visible, candles.length);
    this.record(index, true, next, trade);
    this.cached = undefined;
    return null;
  }

  undo(candles: readonly Candle[]): void {
    this.update(candles);
    let count = this.visible;
    while (count > 0 && !this.events[count - 1].manual) count--;
    if (!count) return;
    // The reversed instruction executed at the close. Preserve any intrabar
    // fill on this bar and check the restored limits from the next one.
    this.truncate(count - 1, this.events[count - 1].index + 1);
    this.cached = undefined;
    this.update(candles);
  }
}
