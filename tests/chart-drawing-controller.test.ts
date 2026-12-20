import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { drawingJournalPrefix, drawingStorageKey, type ChartDrawing, type DrawingView } from "../src/chart-drawings.ts";

// Dispatch the controller's actual DOM event handlers. Canvas painting is covered separately.
class Control extends EventTarget {
  dataset: { drawingTool?: string } = {};
  textContent = "";
  value = "";
  hidden = true;
  style = {};
  offsetWidth = 240;
  offsetHeight = 80;
  captured = new Set<number>();
  focus() {}
  select() {}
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
  const editor = new Control(), input = new Control(), save = new Control(), cancel = new Control();
  const controls = new Map([["#drawing-status", status], ["#undo-drawing", undo], ["#redo-drawing", redo],
    ["#drawing-text-editor", editor], ["#drawing-text-input", input], ["#drawing-text-save", save], ["#drawing-text-cancel", cancel]]);
  const tools = ["trend", "horizontal", "vertical", "ray", "extended", "channel", "text", "rectangle"].map(name => {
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
  function press(type: string, x: number, y: number, pointerId = 1, shiftKey = false) {
    const event = Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, pointerId, isPrimary: true, button: 0, shiftKey });
    canvas.dispatchEvent(event);
    return event;
  }
  return {
    choose: (name: string) => tools.find(button => button.dataset.drawingTool === name)!.dispatchEvent(new Event("click")),
    click: (x: number, y: number) => { press("pointerdown", x, y); press("pointerup", x, y); },
    press, canvas, status, editor, input, writes: () => writeCount,
    finishText: (commit: boolean) => (commit ? save : cancel).dispatchEvent(new Event("click")),
    shift: (held: boolean) => doc.dispatchEvent(Object.assign(new Event(held ? "keydown" : "keyup"), { key: "Shift" })),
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

test("Shift constrains drags, two-click lines, and endpoint edits but leaves other tools free", async t => {
  const chart = await fixture(t);
  for (const [i, tool] of ["trend", "ray", "extended", "channel", "rectangle"].entries()) {
    chart.choose(tool);
    if (i % 2) {
      chart.click(50, 20);
      chart.press("pointerdown", 350, 65, 1, true);
    } else {
      chart.press("pointerdown", 50, 20);
    }
    chart.press("pointermove", 350, 65);
    chart.shift(true);
    chart.press("pointerup", 350, 65, 1, true);
    if (tool === "channel") chart.click(150, 80);
    assert.equal(chart.saved()[i].end?.price, tool === "rectangle" ? 135 : 180);
    if (tool !== "rectangle") {
      chart.press("pointerdown", 350, 20);
      chart.press("pointerup", 450, 52, 1, true);
      assert.deepEqual(chart.saved()[i].end, { time: 5, price: 180 });
      chart.press("pointerdown", 50, 20);
      chart.press("pointermove", 150, 49, 1, true);
      chart.shift(false);
      chart.press("pointerup", 150, 49);
      assert.deepEqual(chart.saved()[i].start, { time: 2, price: 151 });
    }
  }
});

test("double-click and the text tool create editable, undoable market annotations only on commit", async t => {
  const chart = await fixture(t);
  assert.equal(chart.press("dblclick", 610, 25).defaultPrevented, false);
  assert.equal(chart.press("dblclick", 450, 25).defaultPrevented, true);
  assert.equal(chart.editor.hidden, false);
  chart.input.value = "  支撑位\n等待确认  ";
  assert.equal(chart.writes(), 0);
  chart.finishText(true);
  assert.equal(chart.editor.hidden, true);
  assert.deepEqual(chart.saved(), [{ tool: "text", start: { time: 5, price: 175 }, text: "支撑位\n等待确认" }]);
  chart.undo();
  assert.deepEqual(chart.saved(), []);
  chart.redo();
  chart.choose("text");
  chart.click(50, 25);
  chart.input.value = "取消";
  chart.finishText(false);
  assert.equal(chart.saved().length, 1);
  chart.choose("text");
  chart.click(50, 25);
  chart.input.value = "测试";
  chart.finishText(true);
  assert.equal(chart.saved()[1].text, "测试");
  chart.click(250, 50);
  chart.press("dblclick", 250, 50);
  assert.equal(chart.editor.hidden, false);
  chart.input.value = "草稿";
  chart.market("ETH-USD");
  assert.equal(chart.editor.hidden, true);
  chart.finishText(true);
  chart.market("BTC-USD");
  assert.equal(chart.saved().length, 2);
});

test("a rapid second line anchor cannot also open a text box and selecting a ray does not write", async t => {
  const chart = await fixture(t);
  chart.choose("ray");
  chart.click(50, 30);
  chart.click(250, 30);
  chart.press("dblclick", 250, 30);
  assert.equal(chart.editor.hidden, true);
  const writes = chart.writes();
  chart.click(250, 80);
  assert.equal(chart.status.hidden, true);
  chart.click(450, 30);
  assert.match(chart.status.textContent, /已选中射线/);
  assert.equal(chart.writes(), writes);
  chart.press("dblclick", 450, 30);
  assert.equal(chart.editor.hidden, false);
  chart.finishText(false);
});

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
