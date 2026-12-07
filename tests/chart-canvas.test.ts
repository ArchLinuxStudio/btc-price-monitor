import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { priceToY } from "../src/chart-price-scale.ts";

class RecordingContext {
  ratioX = 1;
  ratioY = 1;
  lineWidth = 1;
  strokeStyle = "";
  fillStyle = "";
  dash: number[] = [];
  path: number[][] = [];
  strokes: { color: string; width: number; dash: number[]; path: number[][] }[] = [];
  fills: number[][] = [];
  bodies: number[][] = [];
  setTransform(a: number, _b: number, _c: number, d: number) { this.ratioX = a; this.ratioY = d; }
  getTransform() { return { a: this.ratioX, d: this.ratioY }; }
  clearRect() {}
  save() {}
  restore() {}
  clip() {}
  beginPath() { this.path = []; }
  moveTo(x: number, y: number) { this.path.push([x, y]); }
  lineTo(x: number, y: number) { this.path.push([x, y]); }
  rect(...values: number[]) { this.path.push(values); }
  setLineDash(dash: number[]) { this.dash = dash; }
  stroke() { this.strokes.push({ color: this.strokeStyle, width: this.lineWidth, dash: this.dash, path: this.path }); }
  fill() { this.fills.push(...this.path); }
  fillRect(...values: number[]) { this.bodies.push(values); }
  fillText() {}
  measureText(value: string) { return { width: value.length * 6 }; }
}

async function fixture(t: TestContext, ratio: number) {
  const style = { getPropertyValue: (name: string) => {
    if (name === "--price-axis-width") return "72px";
    if (name === "--time-axis-height") return "28px";
    return name;
  } };
  for (const [name, value] of Object.entries({ document: {}, getComputedStyle: () => style, devicePixelRatio: ratio })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const { prepareChartCanvas, paintCandleFrame } = await import("../src/chart-canvas.ts");
  const recorder = new RecordingContext();
  const canvas = { width: 0, height: 0, getContext: () => recorder };
  const bounds = { width: 633.5, height: 411.25 } as DOMRect;
  const context = prepareChartCanvas(canvas as unknown as HTMLCanvasElement, bounds)!;
  const frame = {
    bounds, candles: [10, 0, 20].map((volume, index) => ({
      openTime: index * 60_000, open: 43_300, high: 43_510, low: 43_180, close: 43_300, volume,
    })),
    viewport: { start: 0, count: 3 }, currentPrice: null, legendHeight: 42,
    chartStyle: "candles" as const, startLabel: null,
    verticalGridEnabled: true, horizontalGridEnabled: true, volumeVisible: true,
    tickMark: () => ({ weight: 1, major: false, label: "12:00" }),
  };
  return { recorder, context, canvas, frame, paintCandleFrame };
}

function near(actual: number, expected: number) { assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`); }

for (const ratio of [1.25, 3]) {
  test(`actual backing pixels align time grid, wicks, dojis and volume at ${ratio}×`, async t => {
    const { recorder, canvas, context, frame, paintCandleFrame } = await fixture(t, ratio);
    const { scale } = paintCandleFrame(context, frame);
    const { ratioX, ratioY } = recorder;
    assert.equal(canvas.width, Math.round(frame.bounds.width * ratio));
    assert.equal(canvas.height, Math.round(frame.bounds.height * ratio));
    near(ratioX * frame.bounds.width, canvas.width);
    near(ratioY * frame.bounds.height, canvas.height);

    const [vertical, horizontal] = recorder.strokes.filter(stroke => stroke.color === "--chart-grid");
    near(vertical.width * ratioX, 1);
    near(horizontal.width * ratioY, 1);
    near(vertical.dash[0] * ratioY, 1);
    near(horizontal.dash[0] * ratioX, 1);
    const wicks = recorder.strokes.filter(stroke => stroke.color === "--chart-up");
    assert.equal(recorder.bodies.length, 3);
    recorder.bodies.forEach(([x, y, width, height], index) => {
      for (const edge of [x * ratioX, (x + width) * ratioX, y * ratioY]) near(edge, Math.round(edge));
      near(height * ratioY, 1);
      near(x + width / 2, wicks[index].path[0][0]);
      near(x + width / 2, vertical.path[2 * index][0]);
    });
    assert.equal(recorder.fills.length, 2);
    near(recorder.fills[0][0], recorder.bodies[0][0]);
    near(recorder.fills[1][0], recorder.bodies[2][0]);
    near(recorder.fills[1][3] * ratioY, Math.round(scale.plot.height * 0.16 * ratioY));
  });
}

test("a long live price widens the scale and hiding a grid direction or volume affects only that layer", async t => {
  const { recorder, context, frame, paintCandleFrame } = await fixture(t, 1);
  const normal = paintCandleFrame(context, frame);
  assert.equal(frame.bounds.width - normal.scale.plot.width, 72);
  assert.equal(normal.scale.plot.top, 0);
  near(priceToY(frame.candles[0].high, normal.scale.plot, normal.scale), frame.legendHeight + 4);
  recorder.strokes = [];
  recorder.fills = [];
  const expanded = paintCandleFrame(context, { ...frame, currentPrice: 1_234_567_890, verticalGridEnabled: false, volumeVisible: false });
  assert.ok(expanded.scale.plot.width < normal.scale.plot.width);
  assert.deepEqual(expanded.scale.ticks, normal.scale.ticks);
  assert.equal(recorder.strokes.filter(stroke => stroke.color === "--chart-grid").length, 1);
  assert.equal(recorder.fills.length, 0);
});
