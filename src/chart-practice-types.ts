/** Replay exercises only. Indices are zero-based in a single frozen candle series. */
export type PracticeSide = "long" | "short";
export type PracticeExit = "close" | "reverse" | "stop" | "target";
export interface PracticeLimits {
  stop?: number;
  target?: number;
}
export type PracticeAction =
  | ({ kind: "open"; side: PracticeSide; quantity: number; feePercent: number } & PracticeLimits)
  | ({ kind: "limits" } & PracticeLimits)
  | { kind: "close" | "reverse" };

export interface PracticePosition extends PracticeLimits {
  side: PracticeSide;
  quantity: number;
  feePercent: number;
  entry: number;
  entryIndex: number;
  entryTime: number;
  entryFee: number;
}
export interface PracticeTrade extends PracticePosition {
  exit: number;
  exitIndex: number;
  exitTime: number;
  reason: PracticeExit;
  exitFee: number;
  net: number;
}
export interface PracticeState {
  position: PracticePosition | null;
  trades: readonly PracticeTrade[];
  /** Open P&L after the entry fee, before a future exit fee. */
  floating: number;
  /** Sum of completed net trades, excluding the open position. */
  realized: number;
  canUndo: boolean;
}
