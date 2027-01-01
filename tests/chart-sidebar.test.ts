import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { defaultIndicator } from "../src/chart-indicator-model.ts";
import { candleAnatomy, createSidebarCandle } from "../src/chart-sidebar-candle.ts";
import { inferProduct } from "../src/product-model.ts";

class Cell extends EventTarget {
  textContent = "";
  style = { backgroundColor: "", top: "", height: "" };
  open = false;
  hidden = false;
  id = "";
  dataset: Record<string, string> = {};
  children: Cell[] = [];
  append(...nodes: Cell[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Cell[]) { this.children = nodes; }
  setAttribute() {}
}

async function fixture(t: TestContext) {
  const document = { documentElement: {}, createElement: () => new Cell() };
  const getComputedStyle = () => ({ getPropertyValue: () => "0px" });
  for (const [name, value] of Object.entries({ document, getComputedStyle })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const { createSidebarRange, setChange, visibleRangeStats } = await import("../src/chart-sidebar-range.ts");
  return { ...await import("../src/chart-sidebar.ts"), ...await import("../src/chart-sidebar-studies.ts"),
    createSidebarRange, setChange, visibleRangeStats };
}

test("data window reports range relative to low and preserves venue volume units and gaps", async t => {
  const { sidebarRange, sidebarVolume } = await fixture(t);
  const bar = { openTime: 0, open: 92, low: 80, high: 100, close: 90 };
  assert.equal(sidebarRange(bar), "20.00 (25.00%)");
  assert.equal(sidebarRange({ ...bar, high: 80 }, 5), "0.00000 (0.00%)");
  assert.equal(sidebarRange(undefined), "—");
  assert.equal(sidebarRange({ ...bar, low: 0 }), "—");
  const btc = inferProduct("BTC-USDT-CRYPTO-PERP")!;
  assert.equal(sidebarVolume(1_234.567, { version: 1, product: btc, marketSource: "okx" }), "1,234.567 BTC");
  assert.equal(sidebarVolume(0, { version: 1, product: inferProduct("AMD-USDT-PERP")!, marketSource: "gate" }), "0 张");
  assert.equal(sidebarVolume(undefined, null), "—");
});

const bars = [
  { openTime: 10, open: 100, high: 105, low: 90, close: 104, volume: 5.5 },
  { openTime: 20, open: 104, high: 110, low: 96, close: 98, volume: 2 },
  { openTime: 40, open: 98, high: 102, low: 95, close: 98, volume: 0 },
];

test("candle anatomy uses real wicks and the preceding close only for gap and true range", () => {
  assert.deepEqual(candleAnatomy(bars[0], 85), {
    span: 15, upper: 1, body: 4, lower: 10, position: 14 / 15, direction: "up", prior: 85, trueRange: 20,
  });
  assert.deepEqual(candleAnatomy(bars[1], 115), {
    span: 14, upper: 6, body: 6, lower: 2, position: 2 / 14, direction: "down", prior: 115, trueRange: 19,
  });
  const doji = candleAnatomy(bars[2], bars[1].close)!;
  assert.equal(doji.direction, "flat");
  assert.equal(doji.body, 0);
  assert.equal(doji.upper + doji.lower, doji.span);
  assert.equal(doji.trueRange, 7);
  assert.equal(candleAnatomy({ ...bars[0], high: 99 }), null);
  assert.equal(candleAnatomy({ ...bars[0], low: NaN }), null);
  assert.equal(candleAnatomy(bars[0], Infinity)?.prior, undefined);
});

test("single-bar disclosure tracks inspection and rewind without carrying over a preceding reference close", async t => {
  await fixture(t);
  const root = new Cell();
  const update = createSidebarCandle(root as unknown as HTMLElement);
  const section = root.children[0];
  const wick = section.children[0].children[2];
  const value = (id: string) => section.children[1].children.map(row => row.children[1])
    .find(cell => cell.id === "sidebar-candle-" + id)!;
  update(bars[1], 115);
  assert.equal(value("tr").textContent, "");
  assert.equal(section.dataset.side, "down");
  section.open = true;
  section.dispatchEvent(new Event("toggle"));
  assert.equal(value("tr").textContent, "19.00");
  assert.equal(value("gap").textContent, "−11.00 (−9.57%)");
  assert.equal(value("gap").dataset.direction, "down");
  update(bars[0], undefined);
  assert.equal(section.dataset.side, "up");
  assert.equal(value("tr").textContent, "15.00");
  assert.equal(value("gap").textContent, "—");
  assert.equal(value("position").textContent, "93.33%");
  assert.equal(value("upper").textContent, "1.00 (6.67%)");
  assert.equal(value("body").textContent, "4.00 (26.67%)");
  assert.equal(value("lower").textContent, "10.00 (66.67%)");
  update({ openTime: 1, open: 7.1, low: 7.1, high: 7.10002, close: 7.10001 }, 7.09999, 5);
  assert.equal(value("gap").textContent, "+0.00001 (+0.00014%)");
  assert.equal(value("body").textContent, "0.00001 (50.00%)");
  assert.equal(value("tr").textContent, "0.00003");
  update({ openTime: 1, open: 7.1, low: 7.1, high: 7.1, close: 7.1 }, undefined, 5);
  assert.equal(wick.dataset.range, "flat");
  assert.equal(value("body").textContent, "0.00000");
  assert.equal(value("position").textContent, "—");
  update(undefined);
  assert.equal(wick.hidden, true);
  for (const row of section.children[1].children) assert.equal(row.children[1].textContent, "—");
});

test("visible statistics separate reference history from traded prices and volumes", async t => {
  const { visibleRangeStats } = await fixture(t);
  const ref = { ...bars[0], openTime: 1, high: 500, low: 1, reference: true as const };
  const series = [ref, ...bars];
  assert.equal(visibleRangeStats([], { startIndex: 0, endIndex: 0 }), null);
  assert.deepEqual(visibleRangeStats(series, { startIndex: 0, endIndex: 4 }), {
    first: bars[0], last: bars[2], high: 110, low: 90, up: 1, down: 1, flat: 1,
    reference: false, omitted: 1, volume: 7.5,
  });
  assert.deepEqual(visibleRangeStats(series, { startIndex: 0, endIndex: 1 }), {
    first: ref, last: ref, high: 500, low: 1, up: 1, down: 0, flat: 0,
    reference: true, omitted: 0, volume: undefined,
  });
});

test("the range total requires every volume even for sparse, zero-quantity or overflowing candles", async t => {
  const { visibleRangeStats } = await fixture(t);
  for (const volume of [undefined, -1, NaN, Infinity, Number.MAX_VALUE]) {
    const series = bars.map(bar => ({ ...bar, volume }));
    assert.equal(visibleRangeStats(series, { startIndex: 0, endIndex: 3 })?.volume, undefined);
  }
  assert.equal(visibleRangeStats(bars, { startIndex: 2, endIndex: 3 })?.volume, 0);
  assert.equal(visibleRangeStats([{ ...bars[0], volume: undefined }, ...bars], { startIndex: 0, endIndex: 4 })?.volume, undefined);
});

test("collapsed or hidden visible statistics defer reading bars and refresh on open, pan or replay rewind", async t => {
  const { createSidebarRange } = await fixture(t);
  const root = new Cell();
  const clock = { formatter: { detail: (value: number) => "UTC " + value } };
  const ui = createSidebarRange(root as unknown as HTMLElement, clock,
    () => ({ version: 1, product: inferProduct("BTC-USD")!, marketSource: "coinbase" }));
  const section = root.children[0];
  const value = (id: string) => section.children[2].children.map(row => row.children[1])
    .find(field => field.id === "sidebar-visible-" + id)!.textContent;
  const viewport = { start: 0, count: 3 };
  const unread = new Proxy(bars, { get(target, key) {
    assert.equal(key, "length");
    return target.length;
  } });
  ui.setRange(unread, viewport);
  root.hidden = true;
  section.open = true;
  ui.setRange(unread, viewport);
  ui.setRange(bars, viewport);
  root.hidden = false;
  ui.show();
  assert.equal(value("first"), "UTC 10");
  assert.equal(value("last"), "UTC 40");
  assert.equal(value("counts"), "1 / 1 / 1");
  assert.equal(value("change"), "−2.00 (−2.00%)");
  assert.equal(value("volume"), "7.5 BTC");
  ui.setRange(bars, { start: 1.7, count: 3 });
  assert.equal(value("first"), "UTC 20");
  assert.equal(value("counts"), "0 / 1 / 1");
  assert.equal(value("volume"), "2 BTC");
  ui.setRange(bars.slice(0, 1), viewport);
  assert.equal(value("last"), "UTC 10");
  assert.equal(value("change"), "+4.00 (+4.00%)");
  assert.equal(value("high"), "105.00");
  assert.equal(value("volume"), "5.5 BTC");
  ui.setRange([], { start: 0, count: 0 });
  assert.equal(section.hidden, true);
});

test("USD/CNH statistics preserve small price moves and withhold unavailable volume", async t => {
  const { sidebarRange, sidebarVolume, setChange } = await fixture(t);
  const field = new Cell();
  setChange(field as unknown as HTMLElement, 7.10001, 7.10, 5);
  assert.equal(field.textContent, "+0.00001 (+0.00014%)");
  assert.equal(field.dataset.direction, "up");
  assert.equal(sidebarRange({ high: 7.10001, low: 7.10 }, 5), "0.00001 (0.00014%)");
  assert.equal(sidebarVolume(1, { version: 1, product: inferProduct("USD-CNH-CFD")!, marketSource: "bitget" }), "—");
});

test("data window reuses expanded groups, tracks the same candle and skips disabled Vegas lines", async t => {
  const { createStudyData, studyLines } = await fixture(t);
  const vegas = { ...defaultIndicator("VEGAS", "i1"), filterHidden: true };
  assert.deepEqual(studyLines(vegas).map(field => field.line), [1, 2, 3, 4]);
  const root = new Cell();
  const update = createStudyData(root as unknown as HTMLElement);
  const macd = { item: defaultIndicator("MACD", "i2"), values: [[1, 4], [2, 2], [-1, 2]] };
  const series = [{ item: vegas, values: [[NaN], [120], [101], [111], [105]] }, macd];
  update(series, 0);
  const panel = root.children[0];
  const [first, second] = panel.children;
  const values = (group: Cell) => group.children[1].children.map(row => row.children[1].textContent);
  assert.deepEqual(values(first), ["120.00", "101.00", "111.00", "105.00"]);
  assert.deepEqual(values(second), ["1.00", "2.00", "−1.00"]);
  first.open = false;
  update([...series], 1);
  assert.equal(panel.children[0], first);
  assert.equal(first.open, false);
  assert.deepEqual(values(second), ["4.00", "2.00", "2.00"]);
  update([macd], null);
  assert.deepEqual(panel.children, [second]);
  assert.deepEqual(values(second), ["—", "—", "—"]);
});
