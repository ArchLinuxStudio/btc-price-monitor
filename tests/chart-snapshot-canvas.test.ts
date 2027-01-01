import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { captureChartSnapshot } from "../src/chart-snapshot-canvas.ts";

const options = { includeDrawings: true, includeLegend: true, replaying: false, caption: "BTCUSD · 1天 · Coinbase" };

function scene(t: TestContext) {
  const images: string[] = [], labels: string[] = [];
  const fills: [string, number[]][] = [];
  const ctx = {
    fillStyle: "",
    save() {}, restore() {}, beginPath() {}, setTransform() {}, resetTransform() {}, translate() {},
    drawImage(layer: { id: string }) { images.push(layer.id); },
    fillRect(...coords: number[]) { fills.push([ctx.fillStyle, coords]); },
    fillText(text: string) { labels.push(text); },
    measureText(text: string) { return { width: text.length * 7 }; },
  };
  const output = { width: 0, height: 0, getContext: () => ctx };
  const bounds = { left: 56, top: 42, width: 800.25, height: 420.25 };
  const layer = (id: string) => ({ id, width: 1000, height: 525, getBoundingClientRect: () => bounds });
  const text = (textContent: string) => ({ textContent, getBoundingClientRect: () => ({ ...bounds, width: 58, height: 20 }) });
  const box = (value: string) => ({ ...text(""), querySelectorAll: () => [text(value)] });
  const price = layer("price");
  const layers: Record<string, unknown> = {
    "#candle-canvas": layer("candles"), "#drawing-canvas": layer("drawings"),
    "#current-price-canvas": price, "#crosshair-canvas": layer("crosshair"),
    "#legend-values": box("收盘"), "#current-price-marker": box("101.25"),
  };
  const stage = {
    querySelector: (query: string) => layers[query],
    querySelectorAll: (query: string) => query === "#current-price-marker" ? [layers[query]] : [],
  };
  const state = { hidden: true };
  const ids: Record<string, unknown> = {
    "chart-stage": stage, "chart-state": state, "replay-time": text("2026-12-01 00:00"),
    "feed-indicator": { hidden: false, getAttribute: () => "延时行情" },
  };
  const document = {
    getElementById: (id: string) => ids[id],
    querySelector: () => ({ selectedOptions: [text("UTC+8")] }),
    createElement(tag: string) { assert.equal(tag, "canvas"); return output; },
  };
  const style = { visibility: "visible", backgroundColor: "#131313", getPropertyValue: () => "#eeeeee" };
  for (const [key, value] of Object.entries({ document, getComputedStyle: () => style })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return { state, bounds, images, fills, labels, layers };
}

test("snapshot preserves the backing resolution, active background and chart layers without the moving crosshair", t => {
  const { images, labels, fills } = scene(t);
  const image = captureChartSnapshot({ ...options, capturedAt: "2026-12-02 12:30" })!;
  assert.equal(image.width, 1000);
  assert.equal(image.height, 525 + Math.round(34 * 525 / 420.25));
  assert.deepEqual(fills[0], ["#131313", [0, 0, image.width, image.height]]);
  assert.deepEqual(images, ["candles", "drawings", "price"]);
  assert.ok(labels.includes(options.caption));
  assert.ok(labels.includes("延时行情  ·  截取于 2026-12-02 12:30  ·  UTC+8"));
  assert.ok(labels.includes("101.25"));
  assert.ok(labels.includes("收盘"));
});

test("clean replay snapshots hide drawings while preserving price and historical provenance", t => {
  const { images, labels, layers } = scene(t);
  layers["#reference-region"] = { getBoundingClientRect: () => ({ width: 100, height: 400, left: 56 }) };
  captureChartSnapshot({ ...options, includeLegend: false, includeDrawings: false, replaying: true, capturedAt: "live" });
  assert.deepEqual(images, ["candles", "price"]);
  assert.ok(labels.includes("回放  ·  " + options.caption + "  ·  含前复权参考价"));
  assert.ok(labels.includes("2026-12-01 00:00  ·  UTC+8"));
  assert.ok(labels.includes("101.25"));
  assert.ok(!labels.includes("收盘"));
  assert.ok(!labels.some(x => x.includes("延时行情")));
});

test("narrow snapshots use a second line for status and capture time", t => {
  const { bounds, labels, layers } = scene(t);
  bounds.width = 320;
  (layers["#candle-canvas"] as HTMLCanvasElement).width = 400;
  const image = captureChartSnapshot({ ...options, capturedAt: "2026-12-02 12:30" })!;
  assert.equal(image.height, 525 + Math.round(48 * 525 / bounds.height));
  assert.ok(labels.includes("延时行情  ·  截取于 2026-12-02 12:30  ·  UTC+8"));
});

test("a hidden, loading or unidentified chart cannot export a leftover canvas", t => {
  const { state, bounds, images } = scene(t);
  assert.equal(captureChartSnapshot({ ...options, caption: " " }), null);
  state.hidden = false;
  assert.equal(captureChartSnapshot(options), null);
  state.hidden = true;
  bounds.width = 0;
  assert.equal(captureChartSnapshot(options), null);
  assert.deepEqual(images, []);
});
