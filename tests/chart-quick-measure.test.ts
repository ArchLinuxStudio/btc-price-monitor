import assert from "node:assert/strict";
import test from "node:test";
import type { DrawingView } from "../src/chart-drawing-projection.ts";
import { createQuickMeasure, quickMeasureLines } from "../src/chart-quick-measure.ts";
import { inferProduct } from "../src/product-model.ts";

const minute = 60_000;
const series: DrawingView = {
  candles: [1, 2, 62].map((value, i) => ({ openTime: value * minute, volume: [2, 0, 3][i] })),
  intervalMs: minute, low: 100, high: 200,
  plot: { left: 0, top: 0, width: 500, height: 100 }, viewport: { start: 0, count: 5 },
};
const btc = { version: 1, product: inferProduct("BTC-USD")!, marketSource: "coinbase" } as const;
const first = { time: minute, price: 100 }, last = { time: 62 * minute, price: 125 };

test("quick ruler keeps gap duration, counts elapsed bars and sums observed volume inclusive in either direction", () => {
  assert.deepEqual(quickMeasureLines(first, last, series, btc), [
    "价差 +25.00（+25.00%）", "1小时 1分 · 2 根", "累计量 5 BTC",
  ]);
  assert.deepEqual(quickMeasureLines(last, first, series, btc), [
    "价差 −25.00（−20.00%）", "1小时 1分 · 2 根", "累计量 5 BTC",
  ]);
  const amd = { version: 1, product: inferProduct("AMD-USDT-PERP")!, marketSource: "gate" } as const;
  const flat = { time: 2 * minute, price: 110 };
  assert.deepEqual(quickMeasureLines(flat, flat, series, amd), [
    "价差 0.00（0.00%）", "0分 · 0 根", "累计量 0 张",
  ]);
});

test("quick ruler excludes partial totals, reference history and projected candles", () => {
  for (const patch of [{ volume: undefined }, { volume: NaN }, { volume: -1 }, { reference: true as const }]) {
    const candles = series.candles.map((bar, i) => i === 1 ? { ...bar, ...patch } : bar);
    assert.equal(quickMeasureLines(first, last, { ...series, candles }, btc).length, 2);
  }
  const future = { time: 63 * minute, price: 150 };
  assert.deepEqual(quickMeasureLines(last, future, series, btc), ["价差 +25.00（+20.00%）", "1分"]);
  assert.deepEqual(quickMeasureLines(first, last, { ...series, quoteDigits: 5 }, null), [
    "价差 +25.00000（+25.00%）", "1小时 1分 · 2 根",
  ]);
});

// Use a single event path so document capture precedes canvas pan as in the chart.
class Layer extends EventTarget {
  children: Layer[] = [];
  hidden = false;
  style: Partial<CSSStyleDeclaration> = {};
  dataset: Record<string, string> = {};
  textContent = "";
  offsetHeight = 64;
  offsetWidth = 160;
  setAttribute() {}
  append(...layers: Layer[]) { this.children.push(...layers); }
}

function fixture() {
  let view: DrawingView | null = series;
  let captured = false, available = true, pans = 0;
  const target = new Layer();
  const canvas = Object.assign(target, {
    ownerDocument: target,
    defaultView: new EventTarget(),
    createElement: () => new Layer(),
    after: (layer: Layer) => target.append(layer),
    focus() {},
    getBoundingClientRect: () => ({ left: 10, top: 25 }),
    setPointerCapture() { captured = true; },
    hasPointerCapture: () => captured,
    releasePointerCapture() { captured = false; },
  });
  const measure = createQuickMeasure(canvas as unknown as HTMLCanvasElement, () => view, () => btc, () => available);
  canvas.addEventListener("pointerdown", () => pans++);
  function send(type: string, x = 50, y = 75, options: Partial<PointerEvent> = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      clientX: x + 10, clientY: y + 25, isPrimary: true, button: 0, pointerId: 1, ...options,
    });
    canvas.dispatchEvent(event);
    return event;
  }
  const escape = () => canvas.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" }));
  const [overlay] = target.children, [area, label] = overlay.children;
  return {
    send, escape, overlay, area, label, measure, captured: () => captured, pans: () => pans,
    setView: (next: DrawingView | null) => { view = next; measure.render(); },
    block: () => { available = false; },
    blur: () => canvas.defaultView.dispatchEvent(new Event("blur")),
  };
}

test("Shift-drag takes priority over pan, stays anchored through zoom and clears on a normal press", () => {
  const chart = fixture();
  assert.ok(chart.send("pointerdown", 50, 75, { shiftKey: true }).defaultPrevented);
  assert.ok(chart.captured());
  chart.send("pointermove", 250, 50);
  chart.send("pointerup", 250, 50);
  assert.equal(chart.pans(), 0);
  assert.equal(chart.captured(), false);
  assert.equal(chart.overlay.hidden, false);
  assert.equal(chart.area.style.width, "200px");
  assert.equal(chart.label.textContent, "价差 +25.00（+20.00%）\n1小时 1分 · 2 根\n累计量 5 BTC");
  chart.send("pointermove", 450, 0);
  chart.setView({ ...series, viewport: { start: 0, count: 10 } });
  assert.equal(chart.area.style.width, "100px");
  assert.equal(chart.area.style.left, "25px");
  chart.send("pointerdown");
  assert.ok(chart.overlay.hidden);
  assert.equal(chart.pans(), 1);
});

test("Shift-click previews until the second click, then Escape dismisses only the measurement", () => {
  const chart = fixture();
  chart.send("pointerdown", 250, 25, { shiftKey: true });
  chart.send("pointerup", 250, 25);
  chart.send("pointermove", 50, 50);
  assert.match(chart.label.textContent, /单击确定终点/);
  assert.equal(chart.overlay.dataset.direction, "down");
  chart.send("pointerdown", 150, 75);
  chart.send("pointerup", 150, 75);
  assert.equal(chart.pans(), 0);
  assert.doesNotMatch(chart.label.textContent, /单击确定终点/);
  assert.match(chart.label.textContent, /1小时 · 1 根/);
  assert.ok(chart.send("dblclick").defaultPrevented);
  assert.equal(chart.escape(), false);
  assert.ok(chart.overlay.hidden);
  assert.equal(chart.escape(), true);
});

test("quick ruler respects tool hits, modifiers, plot bounds, capture loss and view teardown", () => {
  const chart = fixture();
  const shift = { shiftKey: true };
  chart.send("pointerdown", 50, 120, shift);
  chart.send("pointerdown", 50, 50, { ...shift, ctrlKey: true });
  chart.send("pointerdown", 50, 50, { ...shift, button: 2 });
  assert.equal(chart.pans(), 3);
  assert.ok(chart.overlay.hidden);
  for (const cancel of ["pointercancel", "lostpointercapture", "blur", "Escape"]) {
    chart.send("pointerdown", 50, 60, shift);
    assert.ok(chart.captured());
    if (cancel === "blur") chart.blur();
    else if (cancel === "Escape") chart.escape();
    else chart.send(cancel);
    assert.equal(chart.captured(), false);
    assert.ok(chart.overlay.hidden);
  }
  chart.send("pointerdown", 50, 60, shift);
  chart.send("pointerup", 900, 250);
  assert.equal(chart.area.style.width, "400px");
  assert.equal(chart.area.style.height, "40px");
  chart.setView(null);
  assert.ok(chart.overlay.hidden);
  chart.setView(series);
  chart.block();
  assert.equal(chart.send("pointerdown", 50, 50, shift).defaultPrevented, false);
});
