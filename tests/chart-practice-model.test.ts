import assert from "node:assert/strict";
import test from "node:test";
import type { Candle } from "../src/candle-intervals.ts";
import { PracticeBook } from "../src/chart-practice-model.ts";
import type { PracticeAction, PracticeSide } from "../src/chart-practice-types.ts";
import { ReplaySeries } from "../src/chart-replay-model.ts";

const minute = 60_000;
function bar(i: number, close = 100, open = close, high = Math.max(open, close), low = Math.min(open, close)): Candle {
  return { openTime: i * minute, open, close, high, low };
}
const long = { kind: "open", side: "long", quantity: 2, feePercent: 0 } as const;
const short = { ...long, side: "short" } as const;
const empty = { position: null, trades: [], floating: 0, realized: 0, canUndo: false };

test("close fills, separate fees and reversal carry quantity but remove old limits", () => {
  const book = new PracticeBook();
  const bars = [bar(0, 100, 98, 140, 60)];
  assert.equal(book.act(bars, { ...long, feePercent: 1, stop: 90, target: 130 }), null);
  const first = book.update(bars);
  assert.equal(first.position?.entry, 100);
  assert.equal(first.position?.entryIndex, 0);
  assert.equal(first.position?.entryTime, 0);
  assert.equal(first.position?.entryFee, 2);
  assert.equal(first.floating, -2);
  assert.equal(first.trades.length, 0); // limits never see the entry candle's range
  bars.push(bar(1, 120));
  assert.equal(book.update(bars).floating, 38);
  assert.equal(book.act(bars, { kind: "reverse" }), null);
  const reversed = book.update(bars);
  assert.equal(reversed.position?.side, "short");
  assert.equal(reversed.position?.quantity, 2);
  assert.equal(reversed.position?.feePercent, 1);
  assert.equal(reversed.position?.stop, undefined);
  assert.equal(reversed.position?.target, undefined);
  assert.equal(reversed.trades[0].reason, "reverse");
  assert.equal(reversed.trades[0].exitFee, 2.4);
  assert.equal(reversed.realized, 35.6);
  assert.equal(reversed.floating, -2.4);
  bars.push(bar(2, 80));
  assert.equal(book.update(bars).floating, 77.6);
  assert.equal(book.act(bars, { kind: "close" }), null);
  const final = book.update(bars);
  assert.equal(final.position, null);
  assert.equal(final.trades[1].reason, "close");
  assert.equal(final.trades[1].net, 76);
  assert.equal(final.realized, 111.6);
  assert.equal(final.floating, 0);
  assert.equal(first.trades.length, 0);
  assert.equal(reversed.trades.length, 1);
  assert.equal(first.position?.target, 130);
  assert.equal(final.trades[0], reversed.trades[0]);
});

test("opening gaps take precedence and in-bar ties favor the stop on both sides", () => {
  const cases: [PracticeSide, number, number, number, string, number][] = [
    ["long", 80, 120, 70, "stop", 80],
    ["long", 120, 120, 70, "target", 120],
    ["long", 110, 110, 80, "target", 110],
    ["long", 100, 110, 91, "target", 110],
    ["long", 100, 110, 90, "stop", 90],
    ["short", 80, 120, 70, "target", 80],
    ["short", 120, 120, 70, "stop", 120],
    ["short", 90, 120, 90, "target", 90],
    ["short", 100, 109, 90, "target", 90],
    ["short", 100, 110, 90, "stop", 110],
  ];
  for (const [side, open, high, low, reason, price] of cases) {
    const book = new PracticeBook();
    const bars = [bar(0), bar(1), bar(10, 100, open, high, low), bar(11, 130)];
    const limits = side === "long" ? { stop: 90, target: 110 } : { stop: 110, target: 90 };
    assert.equal(book.act(bars.slice(0, 1), { ...long, side, ...limits }), null);
    const result = book.update(bars);
    assert.equal(result.position, null);
    assert.equal(result.trades.length, 1);
    const trade = result.trades[0];
    assert.equal(trade.reason, reason);
    assert.equal(trade.exit, price);
    assert.equal(trade.exitTime, 10 * minute);
    assert.equal(trade.exitIndex, 2);
    assert.equal(trade.net, (price - 100) * (side === "long" ? 2 : -2));
  }
});

test("editing a stop after a move can protect a gain and only applies from the next bar", () => {
  const book = new PracticeBook();
  const bars = [bar(1), bar(2, 120, 100, 125, 99)];
  assert.equal(book.act(bars.slice(0, 1), { ...long, target: 140 }), null);
  assert.equal(book.act(bars, { kind: "limits", stop: 110 }), null);
  const current = book.update(bars);
  assert.equal(current.position?.target, undefined);
  assert.equal(current.position?.stop, 110);
  bars.push(bar(3, 117, 125, 155, 102));
  assert.equal(book.update(bars).trades[0].exit, 110);
  book.undo(bars);
  assert.equal(book.update(bars).trades[0].exit, 140);
  assert.equal(book.update(bars).realized, 80);
  book.undo(bars);
  assert.deepEqual(book.update(bars), empty);
});

test("rewind hides actions, advancing restores them, and only a successful change replaces future events", () => {
  const book = new PracticeBook();
  const data = [bar(0), bar(1), bar(2), bar(3, 80), bar(4, 90)];
  const view = new ReplaySeries(data, "1m", 6 * minute, 1, 12, () => {});
  const bars = () => view.navigation.candles;
  assert.equal(book.act(bars(), { ...long, stop: 90 }), null);
  view.move(4);
  assert.equal(book.update(bars()).trades[0].exit, 80);
  assert.equal(book.act(bars(), short), null);
  view.move(5);
  assert.equal(book.act(bars(), { kind: "close" }), null);
  const original = book.update(bars());
  assert.equal(original.realized, -60);
  view.move(1);
  assert.deepEqual(book.update(bars()), empty);
  book.undo(bars()); // never discard future actions before the first visible action
  view.move(3);
  assert.equal(book.update(bars()).trades.length, 0);
  assert.ok(book.act(bars(), { kind: "limits", target: 80 }));
  assert.ok(book.act(bars(), { kind: "limits", stop: 90 }));
  view.move(5);
  assert.deepEqual(book.update(bars()), original);
  view.move(3);
  assert.equal(book.act(bars(), { kind: "limits" }), null);
  view.move(5);
  const changed = book.update(bars());
  assert.equal(changed.position?.side, "long");
  assert.equal(changed.trades.length, 0);
  assert.equal(changed.floating, -20);
  assert.equal(original.trades.length, 2);
});

test("undo removes one visible instruction and later events but preserves an intrabar exit before that instruction", () => {
  const bars = [bar(0), bar(1, 100, 100, 111), bar(2, 130)];
  const book = new PracticeBook();
  assert.equal(book.act(bars.slice(0, 1), { ...long, target: 110 }), null);
  assert.equal(book.act(bars.slice(0, 2), short), null);
  assert.equal(book.act(bars, { kind: "close" }), null);
  book.undo(bars.slice(0, 2));
  const current = book.update(bars);
  assert.equal(current.trades.length, 1);
  assert.equal(current.trades[0].reason, "target");
  assert.equal(current.trades[0].exit, 110);
  assert.equal(current.position, null);
  book.clear();
  assert.deepEqual(book.update(bars), empty);
  assert.deepEqual(book.update(bars.slice(0, 1)), empty);
});

test("empty, reference, invalid and incompatible instructions leave the ledger unchanged", () => {
  const book = new PracticeBook();
  for (const bars of [[], [{ ...bar(0), reference: true as const }], [bar(1, NaN)], [bar(1, 0)], [bar(1, 100, 98, 95)]]) {
    assert.ok(book.act(bars, long));
    assert.deepEqual(book.update(bars), empty);
  }
  const bars = [bar(1)];
  const bad: PracticeAction[] = [
    { kind: "reverse" }, { kind: "close" }, { kind: "limits" },
    { ...long, stop: 100 }, { ...long, target: 99 }, { ...long, stop: 0 }, { ...long, target: Infinity },
    { ...short, stop: 80 }, { ...short, target: 100 }, { ...short, target: NaN },
    ...[0, -1, NaN, Infinity, 1e12 + 1].map(quantity => ({ ...long, quantity })),
    ...[-1, NaN, Infinity, 10.01].map(feePercent => ({ ...short, feePercent })),
  ];
  for (const action of bad) {
    assert.ok(book.act(bars, action));
    assert.deepEqual(book.update(bars), empty);
  }
  assert.equal(book.act(bars, { ...short, quantity: 1e12, feePercent: 10 }), null);
  const entered = book.update(bars);
  assert.ok(book.act(bars, long));
  assert.equal(book.update(bars), entered);
  assert.equal(book.act(bars, { kind: "reverse" }), null);
  book.undo(bars);
  assert.deepEqual(book.update(bars), entered);
});

test("cached and flat updates skip unaffected bars and never mutate returned snapshots", () => {
  const book = new PracticeBook();
  let reads = 0;
  const bars = new Proxy(Array.from({ length: 1000 }, (_, i) => bar(i)), {
    get(data, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(data, key, receiver);
    },
  });
  book.update(bars);
  assert.ok(reads <= 1);
  const open = { ...long, target: 110 };
  assert.equal(book.act(bars, open), null);
  open.target = 200;
  const snapshot = book.update(bars);
  assert.equal(snapshot.position?.target, 110);
  reads = 0;
  assert.equal(book.update(bars), snapshot);
  assert.equal(reads, 0);
  bars.push(bar(1000, 120));
  reads = 0;
  const closed = book.update(bars);
  assert.ok(reads <= 2);
  assert.equal(closed.trades[0].reason, "target");
  assert.ok(Object.isFrozen(snapshot.position) && Object.isFrozen(closed.trades) && Object.isFrozen(closed.trades[0]));
});
