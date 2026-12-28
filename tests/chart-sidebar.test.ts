import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { defaultIndicator } from "../src/chart-indicator-model.ts";
import { inferProduct } from "../src/product-model.ts";

class Cell {
  textContent = "";
  style = { backgroundColor: "" };
  open = false;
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
  return { ...await import("../src/chart-sidebar.ts"), ...await import("../src/chart-sidebar-studies.ts") };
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
