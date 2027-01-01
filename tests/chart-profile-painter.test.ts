import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ChartScale } from "../src/chart-canvas.ts";
import type { PriceProfile } from "../src/chart-profile-model.ts";
import type { ProfilePaintOptions } from "../src/chart-profile-painter.ts";

const scale: ChartScale = {
  plot: { left: 10, top: 4, width: 500, height: 300 },
  mode: "linear", low: 1, high: 101, ticks: [],
};
const viewport = { start: 5, count: 20 };
const profile: PriceProfile = {
  rows: [
    { low: 11, high: 31, total: 40, up: 20, down: 20 },
    { low: 31, high: 51, total: 100, up: 75, down: 25 },
    { low: 51, high: 71, total: 10, up: 0, down: 10 },
  ],
  poc: 1, vaLow: 0, vaHigh: 1, total: 150, valueTotal: 140,
};
const options: ProfilePaintOptions = {
  metric: "volume", side: "right", width: 20, split: true, levels: false,
  fixed: false, first: 8, last: 11, digits: 2,
};

class Recorder {
  fillStyle = "";
  globalAlpha = 1;
  depth = 0;
  path: number[][] = [];
  clipPath: number[][] = [];
  lines: number[][] = [];
  labels: { text: string; x: number; y: number; color: string }[] = [];
  rects: { rect: number[]; alpha: number; color: string }[] = [];
  getTransform() { return { a: 1, d: 1 }; }
  save() { this.depth++; }
  restore() { this.depth--; }
  beginPath() { this.path = []; }
  rect(...coords: number[]) { this.path.push(coords); }
  clip() { this.clipPath = this.path; }
  fillRect(...rect: number[]) { this.rects.push({ rect, alpha: this.globalAlpha, color: this.fillStyle }); }
  setLineDash() {}
  moveTo(...coords: number[]) { this.path.push(coords); }
  lineTo(...coords: number[]) { this.path.push(coords); }
  stroke() { this.lines.push(...this.path); }
  measureText(text: string) { return { width: text.length * 7 }; }
  fillText(text: string, x: number, y: number) { this.labels.push({ text, x, y, color: this.fillStyle }); }
}

async function fixture(t: TestContext, theme = "dark") {
  const document = { documentElement: { dataset: { theme } } };
  const getComputedStyle = () => ({ getPropertyValue: (name: string) => name });
  for (const [name, value] of Object.entries({ document, getComputedStyle })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const { paintPriceProfile } = await import("../src/chart-profile-painter.ts");
  return (settings: Partial<ProfilePaintOptions> = {}, range = scale, data = profile) => {
    const recording = new Recorder();
    paintPriceProfile(recording as unknown as CanvasRenderingContext2D, range, viewport, data, { ...options, ...settings });
    assert.equal(recording.depth, 0);
    return recording;
  };
}

test("volume bars share a maximum, preserve directional shares and emphasize the value area", async t => {
  const draw = await fixture(t);
  const { clipPath, rects, lines, labels } = draw();
  assert.deepEqual(clipPath, [[10, 4, 500, 300]]);
  assert.deepEqual(rects.map(r => r.rect), [
    [490, 214, 20, 59], [470, 214, 20, 59],
    [435, 154, 75, 59], [410, 154, 25, 59], [500, 94, 10, 59],
  ]);
  assert.equal(rects[2].color, "--volume-up");
  assert.equal(rects[3].color, "--volume-down");
  assert.ok(1 > rects[2].alpha && rects[2].alpha > rects[0].alpha && rects[0].alpha > rects[4].alpha);
  assert.equal(lines.length + labels.length, 0);
});

test("TPO ignores the split switch and a left profile follows the light theme and logarithmic scale", async t => {
  const draw = await fixture(t, "light");
  const { rects } = draw({ metric: "tpo", side: "left", width: 30 }, { ...scale, mode: "log" });
  assert.equal(rects.length, 3);
  assert.ok(rects.every(r => r.rect[0] === 10 && r.color === "#2254cd"));
  assert.equal(rects[1].rect[2], 150);
  assert.ok(rects[0].rect[3] > rects[1].rect[3] && rects[1].rect[3] > rects[2].rect[3]);
});

test("fixed endpoints bracket included slots while only the profile width follows a floating sidebar", async t => {
  const draw = await fixture(t);
  const { rects, lines, clipPath } = draw({ fixed: true, rightInset: 200, split: false });
  assert.deepEqual(clipPath, [[10, 4, 300, 300]]);
  assert.deepEqual(rects[1].rect, [250, 154, 60, 59]);
  assert.deepEqual(lines, [[85.5, 4], [85.5, 304], [185.5, 4], [185.5, 304]]);
  assert.equal(draw({ fixed: true, first: 0, last: 25 }).lines.length, 0);
});

test("POC uses the peak midpoint and VA edges use actual bounds, with room for the legend and right-side tags", async t => {
  const draw = await fixture(t);
  const { labels } = draw({ levels: true });
  assert.deepEqual(labels.map(l => [l.text, l.y]), [["POC 41.00", 184.5], ["VAH 51.00", 154.5], ["VAL 11.00", 274.5]]);
  assert.equal(labels[0].color, "--guide-mean");
  assert.ok(labels.every(l => l.x + l.text.length * 7 < 465));
  const narrow = draw({ levels: true, legend: { width: 510, height: 170 }, rightInset: 410 });
  assert.deepEqual(narrow.labels.map(l => l.text), ["POC", "VAL"]);
  const relative = draw({ levels: true }, { ...scale, relative: { kind: "percent", base: 41, digits: 2 } });
  assert.equal(relative.labels[0].text, "POC 0.00%");
});

test("coincident prices have one visible band and one guide, while off-scale levels are omitted", async t => {
  const draw = await fixture(t);
  const flat = { ...profile, rows: [{ ...profile.rows[1], low: 41, high: 41 }], poc: 0, vaHigh: 0 };
  const { labels, lines, rects } = draw({ levels: true, split: false }, scale, flat);
  assert.equal(labels.length, 1);
  assert.equal(lines.length, 2);
  assert.deepEqual(rects[0].rect, [410, 182, 100, 4]);
  const above = draw({ levels: true }, { ...scale, high: 120, low: 80 });
  assert.equal(above.labels.length + above.rects.length + above.lines.length, 0);
});

test("many rows projecting to one pixel keep only the strongest band and label", async t => {
  const draw = await fixture(t);
  const compressed = { ...scale, low: 1, high: 100_001, plot: { ...scale.plot, height: 100 } };
  const { rects } = draw({ split: false }, compressed);
  assert.deepEqual(rects.map(r => r.rect), [[410, 103, 100, 1]]);
  assert.equal(draw({ levels: true }, { ...scale, low: -5000, high: 5000 }).labels.length, 1);
});
