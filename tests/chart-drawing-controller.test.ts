import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { drawingColors } from "../src/chart-drawing-colors.ts";
import { drawingJournalPrefix, drawingStorageKey, STROKE_POINT_LIMIT, type ChartDrawing, type DrawingView } from "../src/chart-drawings.ts";

// Dispatch the controller's actual DOM event handlers. Canvas painting is covered separately.
class Control extends EventTarget {
  dataset: { drawingTool?: string; mode?: string } = {};
  textContent = "";
  value = "";
  hidden = true;
  disabled = false;
  attributes = new Map<string, string>();
  style: Partial<CSSStyleDeclaration> = {};
  offsetWidth = 240;
  offsetHeight = 80;
  captured = new Set<number>();
  focus() {}
  select() {}
  querySelector() { return this; }
  cloneNode() { return new Control(); }
  prepend() {}
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 100 }; }
  getClientRects() { return this.hidden ? [] : [this.getBoundingClientRect()]; }
  getContext() { return null; }
  setPointerCapture(id: number) { this.captured.add(id); }
  hasPointerCapture(id: number) { return this.captured.has(id); }
  releasePointerCapture(id: number) { this.captured.delete(id); }
}

async function fixture(t: TestContext, painter?: Partial<CanvasRenderingContext2D>, intervalMs = 1, storage = new Map<string, string>()) {
  const win = new EventTarget();
  const canvas = new Control();
  const status = new Control();
  const undo = new Control(), redo = new Control();
  const hideAll = new Control();
  const magnet = new Control(), stay = new Control();
  const lockAll = new Control(), lockOne = new Control(), remove = new Control();
  const dialog = new Control(), confirm = new Control(), dismiss = new Control();
  const modal = new Control();
  const editor = new Control(), input = new Control(), save = new Control(), cancel = new Control();
  const controls = new Map([["#drawing-status", status], ["#undo-drawing", undo], ["#redo-drawing", redo],
    ["#drawing-magnet", magnet], ["#stay-in-drawing", stay],
    ["#hide-all-drawings", hideAll], ["#lock-all-drawings", lockAll], ["#lock-selected-drawing", lockOne], ["#delete-drawing", remove],
    ["#locked-delete-overlay", dialog], ["#locked-delete-confirm", confirm], ["#locked-delete-cancel", dismiss],
    ["#drawing-text-editor", editor], ["#drawing-text-input", input], ["#drawing-text-save", save], ["#drawing-text-cancel", cancel]]);
  const tools = ["trend", "horizontal", "vertical", "ray", "extended", "channel", "text", "rectangle",
    "arrow", "cross-line", "triangle", "pitchfork", "fib-extension", "fib-time-zone", "trend-fib-time",
    "date-range", "price-range", "circle", "ellipse", "curve", "brush", "highlighter", "arrow-marker",
    "arrow-up", "arrow-down", "rotated-rectangle", "path", "polyline", "arc", "double-curve"].map(name => {
    const button = new Control();
    button.dataset.drawingTool = name;
    return button;
  });
  if (painter) {
    controls.set("#drawing-canvas", Object.assign(new Control(), { getContext: () => painter }));
    controls.set("#chart-legend", Object.assign(new Control(), { offsetHeight: 10 }));
  }
  const doc = Object.assign(new EventTarget(), {
    documentElement: { dataset: { theme: "dark" } },
    querySelector: (selector: string) => controls.get(selector) ?? new Control(),
    querySelectorAll: (selector: string) => selector === "[data-drawing-tool]" ? tools : [dialog, modal],
  });
  let writeCount = 0;
  for (const [name, value] of Object.entries({
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    document: doc, window: win, Element: Control, HTMLElement: Control, HTMLInputElement: Control, HTMLSelectElement: Control,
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
    candles: [1, 2, 3, 4].map(slot => ({ openTime: slot * intervalMs })), intervalMs, low: 100, high: 200,
  };
  const { ChartDrawingController } = await import("../src/chart-drawing-controller.ts");
  let axisRefreshes = 0;
  const controller = new ChartDrawingController(canvas as unknown as HTMLCanvasElement, () => view, String, () => { axisRefreshes++; });
  const key = drawingStorageKey("BTC-USD", "coinbase");
  controller.setMarket("BTC-USD", "coinbase");
  function press(type: string, x: number, y: number, pointerId = 1, shiftKey = false, modifiers: Partial<PointerEvent> = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      clientX: x, clientY: y, pointerId, isPrimary: true, button: 0, shiftKey, ...modifiers,
    });
    canvas.dispatchEvent(event);
    return event;
  }
  return {
    choose: (name: string) => tools.find(button => button.dataset.drawingTool === name)!.dispatchEvent(new Event("click")),
    mark: (x: number, y: number) => controller.markLine({ x, y }, "cross-line"),
    click: (x: number, y: number) => { press("pointerdown", x, y); press("pointerup", x, y); },
    press, canvas, status, editor, input, writes: () => writeCount,
    view, magnet, stay,
    cycleMagnet: () => magnet.dispatchEvent(new Event("click")),
    toggleStay: () => stay.dispatchEvent(new Event("click")),
    temporaryMagnet: (held: boolean) => doc.dispatchEvent(Object.assign(
      new Event(held ? "keydown" : "keyup"), { key: "Control", ctrlKey: held },
    )),
    controller, hideAll, modal, undoButton: undo, redoButton: redo, removeButton: remove,
    axisRefreshes: () => axisRefreshes,
    toggleHidden: () => hideAll.dispatchEvent(new Event("click")),
    shortcut: (options: Partial<KeyboardEvent> = {}) => doc.dispatchEvent(Object.assign(
      new Event("keydown", { cancelable: true }), { key: "h", code: "KeyH", ctrlKey: true, altKey: true }, options,
    )),
    lockAll: () => lockAll.dispatchEvent(new Event("click")),
    lockOne: () => lockOne.dispatchEvent(new Event("click")),
    remove: () => remove.dispatchEvent(new Event("click")),
    dialog, answer: (yes: boolean) => (yes ? confirm : dismiss).dispatchEvent(new Event("click")),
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
    key: (key: string) => doc.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key })),
    saved: (): ChartDrawing[] => JSON.parse(storage.get(key) ?? '{"drawings":[]}').drawings,
  };
}

test("magnet and repeat settings restore separately from market snapshots, without saving a temporary override", async t => {
  const storage = new Map<string, string>();
  const chart = await fixture(t, undefined, 1, storage);
  assert.equal(chart.magnet.dataset.mode, "off");
  assert.equal(chart.stay.attributes.get("aria-pressed"), "false");
  chart.cycleMagnet();
  chart.toggleStay();
  chart.choose("trend");
  chart.press("pointermove", 150, 22);
  chart.temporaryMagnet(true);
  assert.equal(chart.magnet.dataset.mode, "off");
  assert.equal(chart.writes(), 2);
  assert.equal(chart.saved().length, 0);
  const next = await fixture(t, undefined, 1, storage);
  assert.equal(next.magnet.dataset.mode, "weak");
  assert.equal(next.stay.attributes.get("aria-pressed"), "true");
  next.cycleMagnet();
  assert.equal(next.magnet.dataset.mode, "strong");
  next.cycleMagnet();
  assert.equal(next.magnet.dataset.mode, "off");
});

test("temporary Ctrl or Command magnet updates previews and placement without overriding future slots or Shift angles", async t => {
  const chart = await fixture(t);
  for (const bar of chart.view.candles) Object.assign(bar, { open: 170, high: 190, low: 120, close: 145 });
  chart.choose("trend");
  chart.press("pointermove", 50, 40);
  chart.temporaryMagnet(true);
  assert.match(chart.status.textContent, /吸附 170/);
  chart.temporaryMagnet(false);
  assert.doesNotMatch(chart.status.textContent, /吸附 170/);
  chart.press("pointerdown", 50, 40, 1, false, { ctrlKey: true });
  chart.press("pointerup", 350, 91, 1, true, { ctrlKey: true });
  assert.deepEqual(chart.saved()[0], { tool: "trend", start: { time: 1, price: 170 }, end: { time: 4, price: 170 } });
  chart.cycleMagnet();
  chart.cycleMagnet();
  chart.press("pointerdown", 350, 30);
  chart.press("pointerup", 350, 94);
  assert.equal(chart.saved()[0].end?.price, 120);
  chart.press("pointerdown", 350, 80, 1, false, { metaKey: true });
  chart.press("pointerup", 350, 94, 1, false, { metaKey: true });
  assert.equal(chart.saved().length, 1);
  assert.equal(chart.saved()[0].end?.price, 106);
  chart.choose("horizontal");
  chart.click(450, 24);
  assert.deepEqual(chart.saved()[1].start, { time: 5, price: 176 });
});

test("magnet aligns path vertices to candle times but keeps freehand strokes continuous", async t => {
  const chart = await fixture(t, undefined, 60_000);
  for (const bar of chart.view.candles) Object.assign(bar, { open: 170, high: 190, low: 120, close: 145 });
  chart.cycleMagnet();
  chart.choose("path");
  chart.click(121, 24);
  chart.click(232, 51);
  chart.key("Enter");
  assert.deepEqual(chart.saved()[0], {
    tool: "path", start: { time: 120_000, price: 170 }, points: [{ time: 180_000, price: 145 }],
  });
  chart.choose("brush");
  chart.press("pointerdown", 121, 24);
  chart.press("pointerup", 232, 51);
  assert.deepEqual(chart.saved()[1].start, minutePoint(121, 24));
  assert.deepEqual(chart.saved()[1].points, [minutePoint(232, 51)]);
});

test("continuous drawing resets completed drafts, supports undo between objects and exits on Escape", async t => {
  const chart = await fixture(t);
  chart.toggleStay();
  chart.choose("trend");
  assert.equal(chart.controller.canMeasure, false);
  chart.click(50, 20);
  chart.click(350, 55);
  assert.match(chart.status.textContent, /连续绘图/);
  assert.equal(chart.undoButton.disabled, false);
  chart.click(150, 35);
  assert.equal(chart.undoButton.disabled, true);
  chart.undo();
  assert.equal(chart.saved().length, 1);
  chart.click(250, 20);
  assert.equal(chart.saved().length, 2);
  chart.undo();
  assert.equal(chart.saved().length, 1);
  chart.redo();
  assert.equal(chart.saved().length, 2);
  chart.escape();
  assert.equal(chart.controller.canMeasure, true);
  chart.click(50, 90);
  chart.click(350, 90);
  assert.equal(chart.saved().length, 2);
  chart.choose("horizontal");
  chart.click(50, 25);
  chart.click(50, 60);
  assert.deepEqual(chart.saved().slice(2).map(d => d.start.price), [175, 140]);
  chart.toggleStay();
  chart.click(50, 78);
  assert.match(chart.status.textContent, /已选中水平线/);
});

test("continuous text and paths repeat after a save but cancel or finish cleanly on Escape", async t => {
  const chart = await fixture(t);
  chart.toggleStay();
  chart.choose("text");
  for (const text of ["支撑", "目标"]) {
    chart.click(50, 50);
    assert.equal(chart.editor.hidden, false);
    chart.input.value = text;
    chart.finishText(true);
  }
  assert.deepEqual(chart.saved().map(d => d.text), ["支撑", "目标"]);
  chart.click(250, 20);
  chart.finishText(false);
  assert.equal(chart.controller.canMeasure, true);
  chart.choose("polyline");
  chart.click(50, 20);
  chart.click(150, 45);
  chart.key("Enter");
  assert.match(chart.status.textContent, /连续绘图/);
  chart.click(250, 65);
  chart.click(350, 20);
  chart.escape();
  assert.equal(chart.saved().length, 4);
  assert.equal(chart.controller.canMeasure, true);
});

test("Ctrl or Command body drag previews a copy and saves it as a separate undoable edit", async t => {
  const chart = await fixture(t);
  chart.choose("trend");
  chart.click(50, 20);
  chart.click(250, 60);
  const original = chart.saved()[0];
  chart.press("pointerdown", 150, 40, 1, false, { ctrlKey: true });
  chart.press("pointermove", 250, 60);
  assert.match(chart.status.textContent, /复制趋势线/);
  assert.deepEqual(chart.saved(), [original]);
  chart.press("pointerup", 250, 60);
  const copy = { tool: "trend", start: { time: 2, price: 160 }, end: { time: 4, price: 120 } };
  assert.deepEqual(chart.saved(), [original, copy]);
  chart.undo();
  assert.deepEqual(chart.saved(), [original]);
  chart.redo();
  assert.deepEqual(chart.saved(), [original, copy]);
  chart.press("pointerdown", 250, 60, 1, false, { metaKey: true });
  chart.press("pointermove", 350, 30);
  chart.escape();
  chart.press("pointerup", 350, 30);
  assert.deepEqual(chart.saved(), [original, copy]);
  chart.lockAll();
  assert.equal(chart.press("pointerdown", 150, 40, 1, false, { ctrlKey: true }).defaultPrevented, false);
  assert.equal(chart.controller.canMeasure, false);
  chart.press("pointerup", 250, 40);
  assert.deepEqual(chart.saved(), [original, copy]);
});

test("Command dragging text paints both copies before release but keeps previews out of storage", async t => {
  const notes: number[] = [];
  const chart = await fixture(t, {
    setTransform() {}, save() {}, restore() {}, clip() {}, beginPath() {}, rect() {}, fillRect() {}, strokeRect() {},
    clearRect() { notes.length = 0; },
    measureText(text) { return { width: text.length * 8 } as TextMetrics; },
    fillText(_text, x) { notes.push(x); },
  });
  chart.choose("text");
  chart.click(50, 40);
  chart.input.value = "压力位";
  chart.finishText(true);
  chart.press("pointerdown", 52, 40, 1, false, { metaKey: true });
  chart.press("pointermove", 152, 60);
  assert.deepEqual(notes, [50, 150]);
  assert.equal(chart.saved().length, 1);
  chart.press("pointerup", 152, 60);
  assert.deepEqual(notes, [50, 150]);
  assert.equal(chart.saved()[1].text, "压力位");
  chart.undo();
  assert.deepEqual(notes, [50]);
});

test("individual locks preserve the drawing, block handle and body drags, and follow undo and redo", async t => {
  const chart = await fixture(t);
  chart.choose("trend");
  chart.click(50, 20);
  chart.click(250, 60);
  const original = chart.saved()[0];
  chart.lockOne();
  assert.deepEqual(chart.saved(), [{ ...original, locked: true }]);
  const count = chart.writes();
  for (const [x, y] of [[50, 20], [150, 40], [250, 60]]) {
    const event = chart.press("pointerdown", x, y);
    assert.equal(event.defaultPrevented, false);
    assert.equal(chart.canvas.captured.size, 0);
    chart.press("pointermove", 350, 72);
    chart.press("pointerup", 350, 72);
  }
  assert.equal(chart.writes(), count);
  assert.match(chart.status.textContent, /已锁定/);
  chart.undo();
  assert.deepEqual(chart.saved(), [original]);
  chart.redo();
  assert.equal(chart.saved()[0].locked, true);
  chart.click(150, 40);
  chart.lockOne();
  assert.deepEqual(chart.saved(), [original]);
  assert.equal(chart.press("pointerdown", 50, 20).defaultPrevented, true);
  chart.press("pointerup", 50, 40);
  assert.equal(chart.saved()[0].start.price, 160);
});

test("lock all leaves individual locks intact across markets and guards new drawings without rewriting them", async t => {
  const chart = await fixture(t);
  chart.choose("horizontal");
  chart.click(50, 25);
  chart.lockOne();
  const before = chart.saved();
  chart.lockAll();
  chart.lockOne();
  assert.deepEqual(chart.saved(), before);
  chart.market("ETH-USD");
  chart.market("BTC-USD");
  chart.choose("vertical");
  chart.click(250, 65);
  assert.equal(chart.saved()[1].locked, undefined);
  assert.equal(chart.press("pointerdown", 250, 65).defaultPrevented, false);
  chart.press("pointerup", 450, 65);
  assert.equal(chart.saved()[1].start.time, 3);
  chart.lockAll();
  assert.equal(chart.press("pointerdown", 250, 65).defaultPrevented, true);
  chart.press("pointerup", 450, 65);
  assert.equal(chart.saved()[1].start.time, 5);
  assert.equal(chart.saved()[0].locked, true);
});

test("hiding clears the drawing canvas and both fixed axis markers, while pan and zoom keep the layer hidden", async t => {
  let strokes = 0;
  const context: Partial<CanvasRenderingContext2D> = {
    setTransform() {}, save() {}, restore() {}, clip() {}, beginPath() {}, rect() {}, moveTo() {}, lineTo() {},
    setLineDash() {}, arc() {}, fill() {}, fillRect() {}, fillText() {},
    clearRect() { strokes = 0; }, stroke() { strokes++; },
    measureText(text) { return { width: text.length * 7 } as TextMetrics; },
  };
  const chart = await fixture(t, context);
  const markers = () => chart.controller.paintAxisMarkers(
    context as CanvasRenderingContext2D, { width: 680, height: 130 } as DOMRect, [],
  );
  chart.mark(150, 35);
  assert.ok(strokes > 0);
  assert.equal(markers().length, 2);
  const refreshes = chart.axisRefreshes();
  chart.toggleHidden();
  assert.equal(chart.axisRefreshes(), refreshes + 1);
  assert.equal(chart.hideAll.attributes.get("aria-pressed"), "true");
  assert.equal(chart.hideAll.attributes.get("aria-label"), "显示所有图形");
  assert.equal(chart.press("pointerdown", 150, 35).defaultPrevented, false);
  chart.press("pointermove", 350, 45);
  chart.press("pointerup", 350, 45);
  chart.press("dblclick", 150, 35);
  chart.controller.render();
  assert.equal(chart.editor.hidden, true);
  assert.equal(chart.status.hidden, true);
  assert.equal(strokes, 0);
  assert.deepEqual(markers(), []);
  chart.toggleHidden();
  assert.equal(chart.hideAll.attributes.get("aria-pressed"), "false");
  assert.equal(chart.hideAll.attributes.get("aria-label"), "隐藏所有图形");
  assert.ok(strokes > 0);
  assert.equal(markers().length, 2);
  assert.equal(chart.saved()[0].start.price, 165);
});

test("Ctrl+Alt+H cancels drags and guards hidden drawings without changing locks or either history stack", async t => {
  const chart = await fixture(t);
  chart.choose("horizontal");
  chart.click(50, 25);
  chart.lockOne();
  chart.undo();
  const count = chart.writes();
  chart.press("pointerdown", 150, 25);
  chart.press("pointermove", 150, 85);
  assert.equal(chart.canvas.captured.size, 1);
  assert.equal(chart.shortcut({ ctrlKey: false }), true);
  assert.equal(chart.shortcut({ isComposing: true }), true);
  assert.equal(chart.shortcut(), false);
  chart.shortcut({ repeat: true });
  assert.equal(chart.controller.drawingsHidden, true);
  assert.equal(chart.canvas.captured.size, 0);
  chart.press("pointerup", 150, 85);
  assert.equal(chart.removeButton.disabled, true);
  assert.equal(chart.undoButton.disabled, true);
  assert.equal(chart.redoButton.disabled, true);
  chart.remove();
  chart.undo();
  chart.redo();
  chart.shortcut();
  assert.equal(chart.writes(), count);
  assert.equal(chart.saved()[0].start.price, 175);
  assert.equal(chart.undoButton.disabled, false);
  assert.equal(chart.redoButton.disabled, false);
  chart.redo();
  assert.equal(chart.saved()[0].locked, true);
  chart.click(50, 25);
  chart.remove();
  assert.equal(chart.dialog.hidden, false);
  chart.controller.setDrawingsHidden(true);
  assert.equal(chart.dialog.hidden, true);
  chart.answer(true);
  assert.equal(chart.saved()[0].locked, true);
});

test("hidden drawings follow the session until choosing an object, tool or valid cross mark", async t => {
  const chart = await fixture(t);
  chart.choose("text");
  chart.click(150, 25);
  chart.input.value = "注释";
  assert.equal(chart.shortcut(), true);
  assert.equal(chart.controller.drawingsHidden, false);
  chart.controller.setDrawingsHidden(true);
  assert.equal(chart.saved()[0].text, "注释");
  assert.equal(chart.editor.hidden, true);
  chart.lockAll();
  chart.market("ETH-USD");
  chart.market("BTC-USD");
  assert.equal(chart.controller.drawingsHidden, true);
  let objects: readonly ChartDrawing[] = [];
  chart.controller.observeObjects(drawings => { objects = drawings; });
  assert.equal(objects.length, 1);
  chart.controller.selectObject(objects[0]);
  assert.equal(chart.controller.drawingsHidden, false);
  assert.match(chart.status.textContent, /已锁定/);
  chart.toggleHidden();
  chart.choose("trend");
  assert.equal(chart.controller.drawingsHidden, false);
  chart.click(50, 25);
  chart.toggleHidden();
  assert.equal(chart.mark(-20, 50), false);
  assert.equal(chart.controller.drawingsHidden, true);
  assert.equal(chart.mark(150, 45), true);
  assert.equal(chart.controller.drawingsHidden, false);
  assert.deepEqual(chart.saved().map(drawing => drawing.tool), ["text", "cross-line"]);
});

test("open dialogs keep drawing shortcuts, Escape and undo from changing the chart", async t => {
  const chart = await fixture(t);
  chart.mark(150, 50);
  chart.modal.hidden = false;
  const undo = () => chart.shortcut({ key: "z", code: "KeyZ", altKey: false });
  assert.equal(undo(), true);
  assert.equal(chart.escape(), true);
  assert.equal(chart.shortcut(), true);
  assert.equal(chart.saved().length, 1);
  assert.equal(chart.removeButton.disabled, false);
  assert.equal(chart.controller.drawingsHidden, false);
  chart.modal.hidden = true;
  assert.equal(chart.escape(), false);
  assert.equal(chart.removeButton.disabled, true);
  assert.equal(undo(), false);
  assert.equal(chart.saved().length, 0);
});

test("locked removal requires a fresh confirmation and cannot delete a replacement selection", async t => {
  const chart = await fixture(t);
  chart.choose("horizontal");
  chart.click(50, 25);
  chart.lockOne();
  const saved = chart.saved();
  chart.remove();
  assert.equal(chart.dialog.hidden, false);
  chart.escape();
  assert.equal(chart.dialog.hidden, true);
  assert.deepEqual(chart.saved(), saved);
  chart.remove();
  chart.answer(false);
  assert.deepEqual(chart.saved(), saved);
  chart.remove();
  chart.answer(true);
  assert.deepEqual(chart.saved(), []);
  chart.undo();
  assert.deepEqual(chart.saved(), saved);
  chart.click(50, 25);
  chart.remove();
  chart.replaceFromSync();
  assert.equal(chart.dialog.hidden, true);
  const count = chart.writes();
  chart.answer(true);
  assert.equal(chart.writes(), count);
});

test("Shift constrains drags, two-click lines, and endpoint edits but leaves other tools free", async t => {
  const chart = await fixture(t);
  const tools = ["trend", "ray", "extended", "channel", "rectangle", "arrow", "arrow-marker", "rotated-rectangle"];
  for (const [i, tool] of tools.entries()) {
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
    if (tool === "channel" || tool === "rotated-rectangle") chart.click(150, 80);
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

test("fixed crosses follow both coordinates, work in the future and leave other drafts alone", async t => {
  const chart = await fixture(t);
  assert.equal(chart.mark(610, 20), false);
  assert.equal(chart.mark(450, 20), true);
  assert.deepEqual(chart.saved(), [{ tool: "cross-line", start: { time: 5, price: 180 } }]);
  chart.press("pointerdown", 50, 20);
  assert.equal(chart.mark(50, 20), false);
  chart.press("pointerup", 150, 35);
  assert.deepEqual(chart.saved()[0].start, { time: 6, price: 165 });
  chart.undo();
  assert.equal(chart.saved()[0].start.time, 5);
  chart.choose("cross-line");
  chart.click(250, 50);
  assert.equal(chart.saved()[1].tool, "cross-line");
  chart.choose("triangle");
  chart.click(150, 42);
  assert.equal(chart.mark(150, 22), false);
  chart.escape();
  chart.choose("text");
  chart.click(250, 45);
  assert.equal(chart.mark(350, 25), false);
  assert.equal(chart.editor.hidden, false);
  assert.equal(chart.saved().length, 2);
});

test("context actions use the captured price, guard replaced selections and preserve active drafts", async t => {
  const chart = await fixture(t);
  const point = { x: 250, y: 40 };
  const anchor = { time: 3, price: 160 };
  assert.equal(chart.controller.markAt(anchor, "horizontal"), true);
  const target = chart.controller.contextAt(point);
  assert.equal(target?.drawing?.tool, "horizontal");
  assert.deepEqual(chart.saved(), [{ tool: "horizontal", start: anchor }]);
  assert.equal(chart.controller.markLine({ x: 150, y: 50 }, "vertical"), true);
  target!.remove();
  assert.equal(chart.saved().length, 2);
  const current = chart.controller.contextAt(point);
  current!.remove();
  assert.deepEqual(chart.saved(), [{ tool: "vertical", start: { time: 2, price: 150 } }]);
  chart.undo();
  chart.choose("trend");
  chart.click(50, 30);
  assert.equal(chart.controller.contextAt(point), null);
  assert.equal(chart.controller.markAt(anchor, "horizontal-ray"), false);
  chart.click(350, 60);
  assert.equal(chart.saved()[2].tool, "trend");
});

test("quick text uses the ordinary editor and saves only when confirmed", async t => {
  const chart = await fixture(t);
  const anchor = { time: 3, price: 165.12345 };
  assert.equal(chart.controller.markAt(anchor, "text"), true);
  assert.equal(chart.controller.contextAt({ x: 150, y: 30 }), null);
  assert.equal(chart.saved().length, 0);
  chart.input.value = "关键价位";
  chart.finishText(true);
  assert.deepEqual(chart.saved(), [{ tool: "text", start: anchor, text: "关键价位" }]);
});

test("three-point tools preview each step and commit only complete, editable geometry", async t => {
  const chart = await fixture(t);
  for (const [i, tool] of ["triangle", "pitchfork", "fib-extension"].entries()) {
    const before = chart.writes();
    chart.choose(tool);
    chart.click(50, 60);
    chart.click(250, 20);
    assert.match(chart.status.textContent, /第三个顶点|另一侧转折点|回调终点/);
    chart.press("pointermove", 350, 50);
    chart.escape();
    assert.equal(chart.writes(), before);
    chart.choose(tool);
    chart.press("pointerdown", 50, 60);
    chart.press("pointerup", 250, 20);
    chart.click(250, 20);
    assert.equal(chart.writes(), before);
    chart.click(350, 50);
    const original = chart.saved()[i];
    assert.deepEqual(original, { tool, start: { time: 1, price: 140 }, end: { time: 3, price: 180 },
      third: { time: 4, price: 150 } });
    chart.press("pointerdown", 350, 50);
    chart.press("pointerup", 450, 70);
    assert.deepEqual(chart.saved()[i].third, { time: 5, price: 130 });
    chart.undo();
    assert.deepEqual(chart.saved()[i], original);
    chart.redo();
    assert.deepEqual(chart.saved()[i].third, { time: 5, price: 130 });
  }
});

test("rejects flat extension legs and collapsed shapes, accepts a collinear retracement", async t => {
  const chart = await fixture(t);
  for (const tool of ["triangle", "pitchfork", "fib-extension"]) {
    chart.choose(tool);
    chart.click(50, 80);
    if (tool === "fib-extension") chart.click(150, 80);
    chart.click(250, 20);
    chart.click(150, 50);
    assert.equal(chart.writes(), tool === "fib-extension" ? 1 : 0);
    chart.escape();
  }
  assert.deepEqual(chart.saved()[0].end, { time: 3, price: 180 });
});

// On the minute chart, x=50 represents 60,000 ms and each 100px column spans another minute.
function minutePoint(x: number, y: number) {
  return { time: 60_000 + (x - 50) * 600, price: 200 - y };
}

test("up and down arrows place on one click, move by their tips and retain individual locks", async t => {
  const chart = await fixture(t, undefined, 60_000);
  for (const [i, tool] of ["arrow-up", "arrow-down"].entries()) {
    chart.choose(tool);
    chart.click(123, 55);
    assert.deepEqual(chart.saved()[i], { tool, start: minutePoint(123, 55) });
    chart.press("pointerdown", 123, 55);
    chart.press("pointerup", 234, 45);
    chart.lockOne();
    assert.deepEqual(chart.saved()[i], { tool, start: minutePoint(234, 45), locked: true });
    assert.equal(chart.press("pointerdown", 234, 45).defaultPrevented, false);
    chart.press("pointerup", 345, 15);
    assert.deepEqual(chart.saved()[i].start, minutePoint(234, 45));
  }
});

test("a thick arrow can be selected and dragged by its filled interior, away from either edge", async t => {
  const chart = await fixture(t, undefined, 60_000);
  chart.choose("arrow-marker");
  chart.click(110, 40);
  chart.click(420, 40);
  chart.escape();
  assert.equal(chart.press("pointerdown", 245, 40).defaultPrevented, true);
  chart.press("pointerup", 270, 60);
  assert.deepEqual(chart.saved(), [{ tool: "arrow-marker", start: minutePoint(135, 60), end: minutePoint(445, 60) }]);
});

test("double curves need only two endpoints and store two independently draggable controls", async t => {
  const chart = await fixture(t, undefined, 60_000);
  chart.choose("double-curve");
  chart.click(120, 50);
  chart.click(120, 50);
  chart.press("pointermove", 220, 50);
  assert.equal(chart.writes(), 0);
  chart.click(220, 50);
  const curve = chart.saved()[0];
  assert.equal(curve.tool, "double-curve");
  assert.deepEqual(curve.start, minutePoint(120, 50));
  assert.deepEqual(curve.end, minutePoint(220, 50));
  assert.equal(curve.third?.time, curve.start.time);
  assert.equal(curve.fourth?.time, curve.end?.time);
  assert.ok(Math.abs(curve.third!.price - 180) < 1e-9);
  assert.ok(Math.abs(curve.fourth!.price - 120) < 1e-9);
  chart.press("pointerdown", 120, 20);
  chart.press("pointerup", 140, 50);
  chart.press("pointerdown", 220, 80);
  chart.press("pointerup", 230, 90);
  assert.deepEqual(chart.saved(), [{ ...curve, third: minutePoint(140, 50), fourth: minutePoint(230, 90) }]);
  chart.undo();
  chart.undo();
  assert.deepEqual(chart.saved(), [curve]);
});

for (const finish of ["Escape", "Enter", "contextmenu", "dblclick"]) {
  test(`multi-point paths remove draft vertices and commit a single edit on ${finish}`, async t => {
    const chart = await fixture(t, undefined, 60_000);
    chart.choose("path");
    chart.click(114, 30);
    chart.click(168, 65);
    chart.click(344, 25);
    assert.equal(chart.key("Backspace"), false);
    chart.click(238, 50);
    chart.press("pointermove", 270, 45);
    assert.equal(chart.writes(), 0);
    if (finish === "dblclick" || finish === "contextmenu") {
      if (finish === "dblclick") chart.click(239, 51);
      assert.equal(chart.press(finish, 239, 51).defaultPrevented, true);
    } else assert.equal(chart.key(finish), false);
    assert.equal(chart.editor.hidden, true);
    assert.equal(chart.writes(), 1);
    const path = { tool: "path", start: minutePoint(114, 30), points: [minutePoint(168, 65), minutePoint(238, 50)] };
    assert.deepEqual(chart.saved(), [path]);
    chart.undo();
    assert.deepEqual(chart.saved(), []);
    chart.redo();
    assert.deepEqual(chart.saved(), [path]);
  });
}

test("multi-point tools drop one-point and interrupted drafts, snap each leg, and keep open ends editable", async t => {
  const chart = await fixture(t, undefined, 60_000);
  chart.choose("path");
  chart.click(115, 30);
  chart.escape();
  chart.choose("polyline");
  chart.click(115, 30);
  chart.click(168, 65);
  chart.market("ETH-USD");
  chart.market("BTC-USD");
  assert.equal(chart.writes(), 0);
  chart.choose("polyline");
  chart.press("pointerdown", 115, 30);
  chart.press("pointerup", 170, 65, 1, true);
  chart.press("pointerdown", 236, 65, 1, true);
  chart.press("pointerup", 236, 65, 1, true);
  chart.key("Enter");
  const [first, second] = chart.saved()[0].points!;
  assert.equal(first.time, minutePoint(170, 85).time);
  assert.equal(second.time, minutePoint(236, 85).time);
  assert.ok(Math.abs(first.price - 115) < 1e-9);
  assert.equal(second.price, first.price);
  chart.press("pointerdown", 236, 85);
  chart.press("pointerup", 238, 15, 1, true);
  const [unchanged, moved] = chart.saved()[0].points!;
  assert.deepEqual(unchanged, first);
  assert.equal(moved.time, minutePoint(238, 17).time);
  assert.ok(Math.abs(moved.price - 183) < 1e-9);
});

test("a polyline closes near its start, links both ends on edit, and lets inner vertices move independently", async t => {
  const chart = await fixture(t, undefined, 60_000);
  chart.choose("polyline");
  chart.click(115, 30);
  chart.click(228, 20);
  chart.click(185, 75);
  assert.equal(chart.writes(), 0);
  chart.click(118, 32);
  const poly = { tool: "polyline", start: minutePoint(115, 30),
    points: [minutePoint(228, 20), minutePoint(185, 75), minutePoint(115, 30)] };
  assert.deepEqual(chart.saved(), [poly]);
  chart.press("pointerdown", 228, 20);
  chart.press("pointerup", 185, 75);
  assert.equal(chart.writes(), 1);
  chart.press("pointerdown", 228, 20);
  chart.press("pointerup", 245, 35);
  chart.press("pointerdown", 115, 30);
  chart.press("pointerup", 132, 42);
  assert.deepEqual(chart.saved(), [{ ...poly, start: minutePoint(132, 42),
    points: [minutePoint(245, 35), minutePoint(185, 75), minutePoint(132, 42)] }]);
  chart.undo();
  chart.undo();
  assert.deepEqual(chart.saved(), [poly]);
});

test("a path completes at the stored point limit and releases capture without discarding the last vertex", async t => {
  const chart = await fixture(t, undefined, 60_000);
  chart.choose("path");
  chart.click(115, 30);
  for (let i = 1; i < STROKE_POINT_LIMIT; i++) chart.click(115 + i % 2 * 100, 40);
  assert.equal(chart.writes(), 0);
  chart.click(270, 85);
  assert.equal(chart.canvas.captured.size, 0);
  assert.equal(chart.writes(), 1);
  const points = chart.saved()[0].points!;
  assert.equal(points.length, STROKE_POINT_LIMIT);
  assert.deepEqual(points[points.length - 1], minutePoint(270, 85));
});

test("a circle accepts a radius within one candle and selects anywhere on the circumference", async t => {
  const chart = await fixture(t, undefined, 60_000);
  chart.choose("circle");
  chart.click(116, 50);
  chart.click(116, 50);
  chart.press("pointermove", 146, 50);
  assert.equal(chart.writes(), 0);
  chart.click(146, 50);
  const original = chart.saved();
  assert.deepEqual(original, [{ tool: "circle", start: minutePoint(116, 50), end: minutePoint(146, 50) }]);
  chart.escape();
  chart.click(86, 50);
  assert.match(chart.status.textContent, /已选中/);
  chart.press("pointerdown", 146, 50);
  chart.press("pointerup", 116, 90);
  assert.deepEqual(chart.saved()[0], { ...original[0], end: minutePoint(116, 90) });
  chart.undo();
  assert.deepEqual(chart.saved(), original);
});

for (const tool of ["ellipse", "curve", "rotated-rectangle", "arc"]) {
  test(`${tool} previews a tilted axis and commits only after a non-collinear third point`, async t => {
    const chart = await fixture(t, undefined, 60_000);
    chart.choose(tool);
    chart.press("pointerdown", 100, 25);
    chart.press("pointerup", 260, 65);
    chart.click(180, 45);
    chart.press("pointermove", 172, 77);
    assert.equal(chart.writes(), 0);
    chart.click(172, 77);
    const original = chart.saved();
    assert.deepEqual(original, [{ tool, start: minutePoint(100, 25), end: minutePoint(260, 65), third: minutePoint(172, 77) }]);
    chart.escape();
    // Select the opposite side of the ellipse or the actual bend of the curve.
    if (tool === "ellipse") chart.click(188, 13);
    else chart.click(172, 77);
    assert.match(chart.status.textContent, /已选中/);
    chart.press("pointerdown", 172, 77);
    chart.press("pointermove", 170, 85);
    assert.equal(chart.writes(), 1);
    chart.press("pointerup", 170, 85);
    assert.deepEqual(chart.saved()[0], { ...original[0], third: minutePoint(170, 85) });
    chart.undo();
    assert.deepEqual(chart.saved(), original);
  });
}

for (const tool of ["brush", "highlighter"]) {
  test(`${tool} saves independent strokes on release and supports undo between strokes`, async t => {
    const chart = await fixture(t, undefined, 60_000);
    chart.choose(tool);
    chart.click(110, 20);
    chart.press("pointerdown", 110, 20);
    chart.press("pointermove", 130, 50);
    assert.equal(chart.writes(), 0);
    chart.press("pointerup", 155, 20);
    const first = { tool, start: minutePoint(110, 20), points: [minutePoint(130, 50), minutePoint(155, 20)] };
    assert.deepEqual(chart.saved(), [first]);
    chart.press("pointerdown", 320, 40);
    chart.press("pointermove", 370, 15);
    assert.equal(chart.writes(), 1);
    chart.press("pointerup", 425, 70);
    assert.deepEqual(chart.saved(), [first,
      { tool, start: minutePoint(320, 40), points: [minutePoint(370, 15), minutePoint(425, 70)] }]);
    chart.undo();
    assert.deepEqual(chart.saved(), [first]);
    chart.escape();
    chart.click(122, 38);
    assert.match(chart.status.textContent, /已选中/);
    // Even the first point is part of the body, never an editable handle.
    chart.press("pointerdown", 110, 20);
    chart.press("pointerup", 134, 30);
    const moved = { tool, start: minutePoint(134, 30), points: [minutePoint(154, 60), minutePoint(179, 30)] };
    assert.deepEqual(chart.saved(), [moved]);
    chart.lockOne();
    assert.equal(chart.press("pointerdown", 154, 60).defaultPrevented, false);
    chart.press("pointerup", 254, 60);
    assert.deepEqual(chart.saved(), [{ ...moved, locked: true }]);
  });
}

test("the highlighter paints one translucent path and selected ink has no point handles", async t => {
  const strokes: { width: number; alpha: number }[] = [];
  let handles = 0;
  const chart = await fixture(t, {
    setTransform() {}, save() {}, restore() {}, clip() {}, beginPath() {}, rect() {}, moveTo() {}, lineTo() {},
    closePath() {}, setLineDash() {}, fill() {},
    clearRect() { handles = strokes.length = 0; },
    arc() { handles++; },
    stroke() { strokes.push({ width: this.lineWidth ?? 1, alpha: this.globalAlpha ?? 1 }); },
  }, 60_000);
  for (const [index, tool] of ["brush", "highlighter"].entries()) {
    chart.choose(tool);
    chart.press("pointerdown", 110, 20);
    chart.press("pointermove", 130, 50);
    assert.ok(strokes.length > index);
    chart.press("pointerup", 155, 20);
    chart.escape();
  }
  assert.equal(strokes.length, 2);
  const [brush, highlight] = strokes;
  assert.ok(highlight.width > brush.width);
  assert.ok(highlight.alpha > 0 && highlight.alpha < brush.alpha);
  chart.click(130, 50);
  assert.match(chart.status.textContent, /已选中/);
  assert.equal(handles, 0);
});

test("Escape and pointer cancellation discard pending strokes and release capture", async t => {
  const chart = await fixture(t, undefined, 60_000);
  for (const [tool, cancel] of [["brush", "Escape"], ["highlighter", "pointercancel"]]) {
    chart.choose(tool);
    chart.press("pointerdown", 120, 25);
    chart.press("pointermove", 130, 55);
    assert.equal(chart.canvas.captured.size, 1);
    if (cancel === "Escape") chart.escape();
    else chart.press(cancel, 130, 55);
    assert.equal(chart.canvas.captured.size, 0);
    chart.press("pointerup", 140, 40);
    assert.equal(chart.writes(), 0);
  }
});

test("time projections and measurement previews paint selectable labels without committing drafts", async t => {
  const text: { value: string; x: number; y: number }[] = [];
  const fills: number[][] = [];
  const chart = await fixture(t, {
    setTransform() {}, save() {}, restore() {}, clip() {}, beginPath() {}, rect() {}, moveTo() {}, lineTo() {},
    setLineDash() {}, stroke() {}, arc() {}, fill() {}, strokeRect() {},
    clearRect() { text.length = fills.length = 0; },
    measureText(value) { return { width: value.length * 7 } as TextMetrics; },
    fillText(value, x, y) { text.push({ value, x, y }); },
    fillRect(x, y, w, h) { fills.push([x, y, w, h]); },
  });
  chart.choose("date-range");
  chart.click(50, 60);
  chart.press("pointermove", 350, 60);
  assert.match(text[0].value, /3 根/);
  assert.ok(fills.some(([x, , w, h]) => x === 50 && w === 300 && h > 0));
  assert.equal(chart.writes(), 0);
  chart.click(350, 60);
  chart.escape();
  chart.click(text[0].x + 10, text[0].y);
  assert.match(chart.status.textContent, /已选中日期范围/);
  chart.remove();
  chart.choose("price-range");
  chart.click(250, 60);
  chart.click(450, 95);
  assert.match(text[0].value, /−25.00%/);
  chart.remove();
  chart.choose("fib-time-zone");
  chart.click(50, 65);
  chart.click(150, 55);
  assert.deepEqual(text.map(item => item.value), ["0", "1", "2", "3", "5"]);
  assert.equal(fills.filter(([, , , h]) => h === 100).length, 3);
  chart.remove();
  chart.choose("trend-fib-time");
  chart.click(50, 70);
  chart.click(250, 45);
  chart.click(350, 60);
  chart.escape();
  const ratio = text.find(item => item.value === "0.382")!;
  assert.ok(ratio);
  // The click is inside the caption, clear of the vertical line's six-pixel hit zone.
  chart.click(ratio.x - 12, ratio.y);
  assert.match(chart.status.textContent, /已选中趋势斐波那契时间/);
});

test("a projected Fibonacci time line selects, locks and moves the entire drawing", async t => {
  const chart = await fixture(t);
  chart.choose("fib-time-zone");
  chart.click(50, 40);
  chart.click(50, 80);
  assert.equal(chart.writes(), 0);
  chart.click(150, 40);
  const original = chart.saved();
  assert.deepEqual(original, [{ tool: "fib-time-zone", start: { time: 1, price: 160 }, end: { time: 2, price: 160 } }]);
  chart.escape();
  // The 2× line is beyond both handles and away from the horizontal baseline.
  chart.click(250, 82);
  assert.match(chart.status.textContent, /已选中斐波那契时间周期/);
  assert.equal(chart.writes(), 1);
  chart.lockOne();
  assert.equal(chart.press("pointerdown", 250, 82).defaultPrevented, false);
  chart.press("pointerup", 350, 82);
  assert.deepEqual(chart.saved(), [{ ...original[0], locked: true }]);
  chart.lockOne();
  chart.press("pointerdown", 250, 82);
  chart.press("pointermove", 350, 82);
  assert.deepEqual(chart.saved(), original);
  chart.press("pointerup", 350, 82);
  assert.deepEqual(chart.saved()[0], { tool: "fib-time-zone", start: { time: 2, price: 160 }, end: { time: 3, price: 160 } });
  chart.undo();
  assert.deepEqual(chart.saved(), original);
});

test("trend Fibonacci time accepts a collinear origin and requires a distinct base interval", async t => {
  const chart = await fixture(t);
  chart.choose("trend-fib-time");
  chart.press("pointerdown", 50, 40);
  chart.press("pointerup", 150, 40);
  chart.press("pointermove", 250, 40);
  chart.escape();
  assert.equal(chart.writes(), 0);
  chart.choose("trend-fib-time");
  chart.click(50, 40);
  chart.click(50, 80);
  chart.click(150, 40);
  chart.click(150, 40);
  assert.equal(chart.writes(), 0);
  chart.click(250, 40);
  const original = chart.saved();
  assert.deepEqual(original, [{ tool: "trend-fib-time", start: { time: 1, price: 160 },
    end: { time: 2, price: 160 }, third: { time: 3, price: 160 } }]);
  chart.escape();
  chart.click(350, 80);
  assert.match(chart.status.textContent, /已选中趋势斐波那契时间/);
  chart.press("pointerdown", 250, 40);
  chart.press("pointerup", 450, 70);
  assert.deepEqual(chart.saved()[0], { ...original[0], third: { time: 5, price: 130 } });
  chart.undo();
  assert.deepEqual(chart.saved(), original);
  chart.redo();
  assert.deepEqual(chart.saved()[0].third, { time: 5, price: 130 });
});

test("date range measures horizontal spans and rejects a collapsed time span on placement or edit", async t => {
  const chart = await fixture(t);
  chart.choose("date-range");
  chart.click(50, 40);
  chart.click(50, 80);
  assert.equal(chart.writes(), 0);
  chart.click(350, 40);
  assert.deepEqual(chart.saved(), [{ tool: "date-range", start: { time: 1, price: 160 }, end: { time: 4, price: 160 } }]);
  assert.match(chart.status.textContent, /3\s*根/);
  assert.doesNotMatch(chart.status.textContent, /%/);
  chart.press("pointerdown", 350, 40);
  chart.press("pointermove", 250, 60);
  assert.match(chart.status.textContent, /2\s*根/);
  chart.press("pointerup", 50, 60);
  assert.equal(chart.writes(), 1);
  assert.match(chart.status.textContent, /3\s*根/);
});

test("price range allows a vertical drag and updates only price statistics during handle edits", async t => {
  const chart = await fixture(t);
  chart.choose("price-range");
  chart.press("pointerdown", 50, 40);
  chart.press("pointerup", 350, 40);
  assert.equal(chart.writes(), 0);
  chart.escape();
  chart.choose("price-range");
  chart.press("pointerdown", 50, 40);
  chart.press("pointermove", 50, 80);
  assert.equal(chart.writes(), 0);
  chart.press("pointerup", 50, 80);
  const original = chart.saved();
  assert.deepEqual(original, [{ tool: "price-range", start: { time: 1, price: 160 }, end: { time: 1, price: 120 } }]);
  assert.match(chart.status.textContent, /25\.00%/);
  assert.doesNotMatch(chart.status.textContent, /根/);
  chart.press("pointerdown", 50, 80);
  chart.press("pointermove", 250, 20);
  assert.match(chart.status.textContent, /12\.50%/);
  assert.deepEqual(chart.saved(), original);
  chart.press("pointerup", 250, 20);
  assert.deepEqual(chart.saved()[0].end, { time: 3, price: 180 });
  chart.undo();
  assert.deepEqual(chart.saved(), original);
});

test("the editor uses the same translucent fill and text as a selected note", async t => {
  const chart = await fixture(t);
  for (const theme of ["dark", "light"]) {
    document.documentElement.dataset.theme = theme;
    chart.press("dblclick", 450, 25);
    const colors = drawingColors(theme);
    assert.equal(chart.editor.style.backgroundColor, colors.selectedNote);
    assert.equal(chart.editor.style.color, colors.labelText);
    chart.finishText(false);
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
