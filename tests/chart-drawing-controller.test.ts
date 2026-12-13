import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { drawingJournalPrefix, drawingStorageKey, type ChartDrawing, type DrawingView } from "../src/chart-drawings.ts";

// Dispatch the controller's actual DOM event handlers. Canvas painting is covered separately.
class Control extends EventTarget {
  dataset: { drawingTool?: string } = {};
  textContent = "";
  captured = new Set<number>();
  focus() {}
  setAttribute() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 100 }; }
  getContext() { return null; }
  setPointerCapture(id: number) { this.captured.add(id); }
  hasPointerCapture(id: number) { return this.captured.has(id); }
  releasePointerCapture(id: number) { this.captured.delete(id); }
}

async function fixture(t: TestContext) {
  const win = new EventTarget();
  const canvas = new Control();
  const status = new Control();
  const undo = new Control(), redo = new Control();
  const controls = new Map([["#drawing-status", status], ["#undo-drawing", undo], ["#redo-drawing", redo]]);
  const tools = ["trend", "horizontal", "vertical"].map(name => {
    const button = new Control();
    button.dataset.drawingTool = name;
    return button;
  });
  const doc = Object.assign(new EventTarget(), {
    querySelector: (selector: string) => controls.get(selector) ?? new Control(),
    querySelectorAll: () => tools,
  });
  const storage = new Map<string, string>();
  let writeCount = 0;
  for (const [name, value] of Object.entries({
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    document: doc, window: win, Element: Control, HTMLInputElement: Control, HTMLSelectElement: Control,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, raw: string) => { storage.set(key, raw); writeCount++; },
    },
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const view: DrawingView = {
    plot: { left: 0, top: 0, width: 600, height: 100 }, viewport: { start: 0, count: 6 },
    candles: [1, 2, 3, 4].map(openTime => ({ openTime })), intervalMs: 1, low: 100, high: 200,
  };
  const { ChartDrawingController } = await import("../src/chart-drawing-controller.ts");
  const controller = new ChartDrawingController(canvas as unknown as HTMLCanvasElement, () => view);
  const key = drawingStorageKey("BTC-USD", "coinbase");
  controller.setMarket("BTC-USD", "coinbase");
  function press(type: string, x: number, y: number, pointerId = 1) {
    const event = Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, pointerId, isPrimary: true, button: 0 });
    canvas.dispatchEvent(event);
    return event;
  }
  return {
    choose: (name: string) => tools.find(button => button.dataset.drawingTool === name)!.dispatchEvent(new Event("click")),
    click: (x: number, y: number) => { press("pointerdown", x, y); press("pointerup", x, y); },
    press, canvas, writes: () => writeCount,
    undo: () => undo.dispatchEvent(new Event("click")),
    redo: () => redo.dispatchEvent(new Event("click")),
    market: (id: string) => controller.setMarket(id, "coinbase"),
    acknowledge: () => win.dispatchEvent(Object.assign(new Event("storage"), { key: drawingJournalPrefix("1") + key + ".ack" })),
    replaceFromSync: () => {
      storage.set(key, JSON.stringify({ version: 1, drawings: [] }));
      win.dispatchEvent(Object.assign(new Event("storage"), { key }));
    },
    escape: () => doc.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" })),
    saved: (): ChartDrawing[] => JSON.parse(storage.get(key) ?? '{"drawings":[]}').drawings,
  };
}

test("drawing history restores completed edits, invalidates redo on a new edit and isolates replaced markets", async t => {
  const chart = await fixture(t);
  chart.choose("horizontal");
  chart.click(50, 25);
  const first = chart.saved();
  chart.press("pointerdown", 250, 25);
  chart.press("pointerup", 250, 40);
  const moved = chart.saved();
  assert.notDeepEqual(first, moved);
  chart.undo();
  assert.deepEqual(chart.saved(), first);
  chart.undo();
  assert.deepEqual(chart.saved(), []);
  chart.redo();
  assert.deepEqual(chart.saved(), first);
  chart.choose("vertical");
  chart.click(250, 70);
  chart.redo();
  assert.equal(chart.saved().length, 2);
  chart.replaceFromSync();
  chart.undo();
  assert.deepEqual(chart.saved(), []);
  chart.choose("horizontal");
  chart.click(150, 30);
  chart.market("ETH-USD");
  chart.market("BTC-USD");
  chart.undo();
  assert.equal(chart.saved().length, 1);
});

test("acknowledging the last edit preserves an unfinished drawing, while a changed snapshot cancels it", async t => {
  const chart = await fixture(t);
  chart.choose("horizontal");
  chart.click(50, 25);
  chart.choose("trend");
  chart.click(150, 30);
  chart.acknowledge();
  chart.click(250, 70);
  assert.deepEqual(chart.saved().map(item => item.tool), ["horizontal", "trend"]);
  chart.choose("trend");
  chart.click(150, 30);
  chart.replaceFromSync();
  chart.click(250, 70);
  assert.deepEqual(chart.saved(), []);
});

test("releasing a handle on its other endpoint discards the edit, including the last valid preview", async t => {
  const chart = await fixture(t);
  chart.choose("trend");
  chart.click(50, 20);
  chart.click(250, 60);
  const original = chart.saved();
  chart.press("pointerdown", 50, 20);
  chart.press("pointermove", 150, 40);
  chart.press("pointerup", 250, 60);
  assert.deepEqual(chart.saved(), original);
  chart.press("pointerdown", 50, 20);
  chart.press("pointerup", 150, 40);
  assert.deepEqual(chart.saved()[0].start, { time: 2, price: 160 });
});

test("a captured drawing ignores a second primary pointer, and cancellation discards all previews", async t => {
  const chart = await fixture(t);
  chart.choose("trend");
  chart.press("pointerdown", 50, 20);
  assert.equal(chart.press("pointerdown", 250, 30, 2).defaultPrevented, true);
  chart.press("pointermove", 350, 30, 2);
  chart.press("pointerup", 350, 30, 2);
  assert.deepEqual([...chart.canvas.captured], [1]);
  chart.press("pointerup", 150, 40);
  const original = chart.saved();
  assert.deepEqual(original[0].end, { time: 2, price: 160 });
  for (const cancel of ["pointercancel", "lostpointercapture", "Escape"]) {
    chart.press("pointerdown", 100, 30);
    chart.press("pointermove", 200, 40);
    if (cancel === "Escape") chart.escape();
    else chart.press(cancel, 200, 40);
    chart.press("pointerup", 200, 40);
    assert.deepEqual(chart.saved(), original);
    assert.equal(chart.canvas.captured.size, 0);
  }
});

test("the horizontal line moves from blank space and axis-line body drags preserve the other coordinate", async t => {
  const chart = await fixture(t);
  chart.choose("horizontal");
  chart.click(150, 30);
  chart.press("pointerdown", 500, 32);
  chart.press("pointerup", 550, 52);
  assert.deepEqual(chart.saved()[0].start, { time: 2, price: 150 });
  const writes = chart.writes();
  chart.press("pointerdown", 450, 50);
  chart.press("pointerup", 550, 50);
  assert.equal(chart.writes(), writes);
  chart.choose("vertical");
  chart.click(50, 20);
  chart.press("pointerdown", 50, 80);
  chart.press("pointerup", 150, 70);
  assert.deepEqual(chart.saved()[1].start, { time: 2, price: 180 });
});

test("a trend line can start in the future, extend across the latest candle and move back into the future", async t => {
  const chart = await fixture(t);
  chart.choose("trend");
  chart.press("pointerdown", 450, 20);
  chart.press("pointerup", 550, 60);
  assert.deepEqual(chart.saved(), [{
    tool: "trend", start: { time: 5, price: 180 }, end: { time: 6, price: 140 },
  }]);
  chart.press("pointerdown", 450, 20);
  chart.press("pointerup", 250, 30);
  assert.deepEqual(chart.saved()[0].start, { time: 3, price: 170 });
  // Grab the line body in a real column, then drag it two columns into the future.
  chart.press("pointerdown", 350, 40);
  chart.press("pointermove", 550, 40);
  chart.press("pointerup", 550, 40);
  assert.deepEqual(chart.saved(), [{
    tool: "trend", start: { time: 5, price: 170 }, end: { time: 8, price: 140 },
  }]);
});
