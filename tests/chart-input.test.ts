import assert from "node:assert/strict";
import test from "node:test";
import { bindChartInput } from "../src/chart-input.ts";
import { ChartNavigation } from "../src/chart-navigation.ts";

function fixture() {
  const candles = Array.from({ length: 1600 }, (_, openTime) => ({
    openTime, open: 10, high: 11, low: 9, close: 10,
  }));
  const navigation = new ChartNavigation({ candles, nextBefore: 0 }, {
    futureRatio: 1 / 8, onChange() {}, loadPage: async () => assert.fail("complete series"),
  });
  const plot = { left: 5, top: 0, width: 600, height: 250 };
  navigation.setPlotWidth(plot.width);
  let captured: number | undefined;
  let cleared = 0, pricePans = 0;
  const canvas = Object.assign(new EventTarget(), {
    style: { cursor: "" },
    focus() {},
    getBoundingClientRect: () => ({ left: 10, top: 20, height: 378 }),
    setPointerCapture(id: number) { captured = id; },
    hasPointerCapture: (id: number) => captured === id,
    releasePointerCapture() { captured = undefined; },
  });
  const button = () => new EventTarget() as HTMLButtonElement;
  const input = bindChartInput({
    canvas: canvas as unknown as HTMLCanvasElement,
    toggleCrosshair: button(), goToStart: button(), goToLatest: button(),
  }, {
    scale: { plot, timeAxisTop: 350, mode: "linear", low: 8, high: 12, ticks: [] },
    toggleCrosshair() {}, clearCrosshair() {}, trackCrosshair() {}, scheduleDraw() {},
  }, {
    manualRange: { low: 8, high: 12, mode: "linear" }, setManualRange() { pricePans++; },
  }, {
    navigation, candleCount: candles.length,
    get viewport() { return navigation.viewport; },
    clearDateRange() { cleared++; },
    resetViewport() { navigation.reset(); },
  });
  function send(type: string, props: object) {
    const event = Object.assign(new Event(type, { cancelable: true }), props);
    canvas.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const pointer = (type: string, x: number, y = 360, pointerId = 1, button = 0) => send(type, {
    clientX: x + 10 + plot.left, clientY: y + 20, offsetX: x + plot.left, offsetY: y, isPrimary: true, pointerId, button,
  });
  const wheel = (options: Partial<WheelEvent>) => send("wheel", {
    clientX: 165, deltaX: 0, deltaY: 0, deltaMode: 0, ...options,
  });
  return {
    pointer, wheel, canvas, navigation, input,
    captured: () => captured, cleared: () => cleared, pricePans: () => pricePans,
  };
}

test("time-scale dragging zooms immediately, keeping latest alignment or a historical center", () => {
  const { pointer, navigation, canvas, input, captured, pricePans, cleared } = fixture();
  const initial = navigation.viewport;
  pointer("pointermove", 300);
  assert.equal(canvas.style.cursor, "ew-resize");
  assert.ok(pointer("pointerdown", 300));
  assert.equal(captured(), 1);
  pointer("pointermove", 200, 100, 2);
  assert.deepEqual(navigation.viewport, initial);
  assert.equal(cleared(), 0);
  pointer("pointermove", 200, 100);
  const zoom = navigation.viewport;
  assert.ok(zoom.count < initial.count);
  assert.equal(zoom.start + zoom.count * 8 / 9, navigation.candles.length);
  assert.equal(pricePans(), 0);
  assert.equal(cleared(), 1);
  pointer("pointermove", 300);
  assert.ok(Math.abs(navigation.viewport.count - initial.count) < 1e-8);
  pointer("pointerup", 300);
  assert.equal(input.panning, false);
  assert.equal(captured(), undefined);
  navigation.setViewport({ start: 100, count: 100 });
  pointer("pointerdown", 300);
  pointer("pointermove", 400);
  assert.ok(navigation.viewport.count > 100);
  assert.equal(navigation.viewport.start + navigation.viewport.count / 2, 150);
  pointer("pointerup", 400);
  assert.ok(pointer("dblclick", 400));
  assert.deepEqual(navigation.viewport, initial);
});

test("time drag reverses at either zoom bound without accumulating excess movement", () => {
  const { pointer, navigation } = fixture();
  pointer("pointerdown", 300);
  pointer("pointermove", 1000);
  assert.equal(navigation.viewport.count, 1200);
  pointer("pointermove", 1100);
  pointer("pointermove", 1099);
  assert.ok(navigation.viewport.count < 1200);
  pointer("pointermove", -300);
  assert.equal(navigation.viewport.count, 12);
  pointer("pointermove", -299);
  assert.ok(navigation.viewport.count > 12);
});

test("axis capture is cancellable and distinct from plot, indicator and price gestures", () => {
  const { pointer, navigation, canvas, input, pricePans, wheel } = fixture();
  const initial = navigation.viewport;
  assert.equal(pointer("pointerdown", 650), false);
  assert.equal(pointer("pointerdown", 200, 360, 1, 2), false);
  for (const cancel of ["pointercancel", "lostpointercapture"]) {
    pointer("pointerdown", 200);
    assert.ok(input.panning);
    pointer(cancel, 200);
    assert.equal(input.panning, false);
    pointer("pointermove", 400, 180);
    assert.equal(canvas.style.cursor, "");
    assert.deepEqual(navigation.viewport, initial);
  }
  pointer("pointerdown", 100, 310);
  pointer("pointermove", 180, 350);
  assert.ok(navigation.viewport.start < initial.start);
  assert.equal(navigation.viewport.count, initial.count);
  assert.equal(pricePans(), 0);
  pointer("pointerup", 180, 350);
  assert.equal(pointer("dblclick", 200, 310), false);
  pointer("pointerdown", 100, 180);
  pointer("pointermove", 150, 190);
  assert.equal(pricePans(), 1);
  pointer("pointerup", 150, 190);
  pointer("pointerdown", 150);
  wheel({ deltaX: -80 });
  assert.equal(input.panning, false);
});

test("Shift-wheel and horizontal trackpad gestures pan in chart slots, without also zooming", () => {
  const { wheel, navigation } = fixture();
  navigation.setViewport({ start: 500, count: 120 });
  assert.ok(wheel({ deltaY: -50, shiftKey: true }));
  assert.deepEqual(navigation.viewport, { start: 490, count: 120 });
  assert.ok(wheel({ deltaX: 50, shiftKey: true }));
  assert.deepEqual(navigation.viewport, { start: 500, count: 120 });
  assert.ok(wheel({ deltaX: -5, deltaY: 1, deltaMode: 1 }));
  assert.deepEqual(navigation.viewport, { start: 484, count: 120 });
  assert.ok(wheel({ deltaX: 1, deltaMode: 2 }));
  assert.deepEqual(navigation.viewport, { start: 604, count: 120 });
  assert.equal(wheel({ shiftKey: true }), false);
});

test("predominantly vertical scrolling and pinch zoom still use the pointer anchor", () => {
  const { wheel, navigation } = fixture();
  navigation.setViewport({ start: 500, count: 120 });
  assert.ok(wheel({ deltaX: -5, deltaY: -40 }));
  const after = navigation.viewport;
  assert.ok(after.count < 120);
  assert.equal(after.start + after.count / 4, 530);
  assert.ok(wheel({ deltaX: 50, deltaY: 40, ctrlKey: true }));
  assert.ok(Math.abs(navigation.viewport.count - 120) < 1e-8);
  assert.equal(navigation.viewport.start, 500);
});
