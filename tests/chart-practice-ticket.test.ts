import assert from "node:assert/strict";
import test from "node:test";
import { inferProduct } from "../src/product-model.ts";
import { PracticeBook } from "../src/chart-practice-model.ts";
import { practiceTicket, practiceUnit, type PracticeDraft } from "../src/chart-practice-ticket.ts";

const bar = { openTime: 1000, open: 98, high: 111, low: 95, close: 100 };
const draft: PracticeDraft = { quantity: ".5", fee: "0.1", side: "long", percent: true, stop: "3", target: "10" };

test("a ticket converts relative distances to absolute thresholds and deducts both fees in previews", () => {
  for (const side of ["long", "short"] as const) {
    const ticket = practiceTicket({ ...draft, side }, bar, null);
    assert.ok(typeof ticket !== "string");
    assert.deepEqual(ticket.limits, side === "long" ? { stop: 97, target: 110 } : { stop: 103, target: 90 });
    const book = new PracticeBook();
    assert.equal(book.act([bar], ticket.action), null);
    const next = { ...bar, openTime: 2000, open: 100, low: side === "long" ? 99 : 90, high: side === "long" ? 110 : 102 };
    const state = book.update([bar, next]);
    assert.equal(state.trades[0].net, ticket.reward);
    assert.equal(state.trades[0].exit, ticket.limits.target);
    assert.ok(ticket.ratio! > 2 && ticket.ratio! < 10 / 3);
  }
});

test("modifying limits uses the current close but keeps the original short, size, entry price and fee", () => {
  const book = new PracticeBook();
  book.act([bar], { kind: "open", side: "short", quantity: 2, feePercent: .05 });
  const next = { ...bar, openTime: 2000, low: 88, high: 106, close: 90 };
  const pos = book.update([bar, next]).position;
  const ticket = practiceTicket({ ...draft, fee: "", quantity: "" }, next, pos);
  assert.ok(typeof ticket !== "string");
  assert.deepEqual(ticket.action, { kind: "limits", stop: 92.7, target: 81 });
  assert.equal(ticket.ratio, undefined);
  assert.ok(Math.abs(ticket.reward! - (38 - (100 + 81) * .001)) < 1e-10);
  assert.equal(book.act([bar, next], ticket.action), null);
  assert.equal(book.update([bar, next]).position?.stop, 92.7);
});

test("blank optional limits are allowed, invalid numeric text and reference bars are blocked", () => {
  const ticket = practiceTicket({ ...draft, target: " ", stop: "" }, bar, null);
  assert.ok(typeof ticket !== "string" && ticket.action.kind === "open");
  assert.equal(ticket.action.target, undefined);
  assert.equal(ticket.reward, undefined);
  for (const override of [{ target: "-2" }, { stop: "100" }, { stop: "1e300" }, { fee: " " }, { fee: "10.01" },
    { quantity: "0x10" }, { quantity: "NaN" }, { quantity: "1,2" }, { percent: false, stop: "110", target: "" }]) {
    assert.equal(typeof practiceTicket({ ...draft, ...override }, bar, null), "string");
  }
  assert.equal(typeof practiceTicket(draft, { ...bar, reference: true }, null), "string");
});

test("quantity labels preserve each instrument's practice units", () => {
  assert.equal(practiceUnit(inferProduct("USD-CNH-CFD")!), "数量 (USD)");
  const btc = inferProduct("BTC-USD")!;
  assert.equal(practiceUnit(btc), "数量 (BTC)");
  assert.equal(practiceUnit({ ...btc, marketType: "etf" }), "数量 (股)");
  assert.equal(practiceUnit({ ...btc, marketType: "index" }), "点数倍数");
  assert.equal(practiceUnit({ ...btc, marketType: "perpetual" }), "标的单位数");
});
