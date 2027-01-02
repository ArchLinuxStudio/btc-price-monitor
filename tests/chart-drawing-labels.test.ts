import assert from "node:assert/strict";
import test from "node:test";
import { papers } from "../src/chart-appearance-model.ts";
import { drawingColors, fibLevelColor } from "../src/chart-drawing-colors.ts";
import { paintCrossLineMarkers, paintExtensionLabels, paintFibTimeLabels } from "../src/chart-drawing-labels.ts";
import { paintDrawingText } from "../src/chart-drawing-text.ts";
import { paintDrawingPath } from "../src/chart-drawing-path.ts";
import type { DrawingView } from "../src/chart-drawings.ts";

const plot = { left: 0, top: 0, width: 500, height: 300 };
const view: DrawingView = {
  plot, viewport: { start: 0, count: 5 }, candles: [1, 2, 3, 4].map(openTime => ({ openTime })),
  intervalMs: 1, low: 100, high: 400, quoteDigits: 2,
};

function painter() {
  const labels: string[] = [];
  const origins: { x: number; y: number }[] = [];
  const fills: string[] = [];
  const ctx = {
    save() {}, restore() {}, strokeRect() {},
    fillRect() { fills.push(String(ctx.fillStyle)); },
    measureText: (text: string) => ({ width: 7 * text.length }),
    fillText(text: string, x: number, y: number) {
      labels.push(text);
      origins.push({ x, y });
      fills.push(String(ctx.fillStyle));
    },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, labels, fills, origins };
}

test("solid arrows, closed shapes and control handles use the active drawing palette", () => {
  const start = { time: 1, price: 220 }, end = { time: 3, price: 220 }, third = { time: 2, price: 300 };
  const fills: Array<[string, number]> = [];
  let handles = 0;
  const ctx = {
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, setLineDash() {},
    arc() { handles++; },
    fill() { fills.push([String(ctx.fillStyle), ctx.globalAlpha]); },
  } as unknown as CanvasRenderingContext2D;
  for (const theme of ["dark", "light"]) {
    const colors = drawingColors(theme);
    for (const tool of ["arrow-up", "arrow-down", "arrow-marker"] as const) {
      paintDrawingPath(ctx, { tool, start, end: tool === "arrow-marker" ? end : undefined }, view, colors, false, false);
      assert.deepEqual(fills.pop(), [colors.tools[tool], 1]);
    }
    for (const tool of ["arc", "rotated-rectangle"] as const) {
      paintDrawingPath(ctx, { tool, start, end, third }, view, colors, true, false);
      assert.deepEqual(fills.pop(), [colors.tools[tool], colors.shapeOpacity]);
    }
    const line = { tool: "polyline", start, points: [end, third] } as const;
    paintDrawingPath(ctx, line, view, colors, false, false);
    assert.equal(fills.length, 0);
    handles = 0;
    paintDrawingPath(ctx, { ...line, points: [end, third, start] }, view, colors, true, true);
    assert.equal(handles, 3, "the closing vertex shares its handle with the start");
    assert.deepEqual(fills.shift(), [colors.tools.polyline, colors.shapeOpacity]);
    paintDrawingPath(ctx, { tool: "double-curve", start, end, third, fourth: { time: 3, price: 180 } },
      view, colors, true, true);
    assert.equal(handles, 7);
    assert.deepEqual(fills.splice(0), Array(7).fill([colors.handle, 1]));
  }
});

test("text retains its exact intraday time and price through zoom, daily aggregation and back", () => {
  const { ctx, origins } = painter();
  const start = Date.UTC(2026, 11, 21);
  const hour = 3_600_000;
  const hourly = {
    ...view, intervalMs: hour, candles: [14, 15, 16, 17].map(h => ({ openTime: start + h * hour })),
  };
  const daily = {
    ...view, intervalMs: 24 * hour, candles: [0, 24].map(h => ({ openTime: start + h * hour })),
    viewport: { start: 0, count: 2 }, low: 100, high: 400, mode: "log" as const,
  };
  const anchor = Object.freeze({ time: start + 15 * hour, price: 200 });
  for (const frame of [
    hourly, { ...hourly, viewport: { start: 0.25, count: 2 } }, daily,
    { ...daily, candles: daily.candles.slice(0, 1) }, hourly,
  ]) {
    paintDrawingText(ctx, anchor, "下午", frame, false, drawingColors("dark"));
  }
  assert.deepEqual(origins.map(({ x }) => x), [150, 312.5, 281.25, 281.25, 150]);
  assert.deepEqual(origins.map(({ y }) => Math.round(y)), [200, 200, 150, 150, 200]);
});

test("wide multiline notes never slide inward at a plot edge or stick to an offscreen point", () => {
  const { ctx, origins } = painter();
  const note = (start: number, price: number) => paintDrawingText(
    ctx, { time: 3, price }, "支撑位附近观察\n第二行", { ...view, viewport: { start, count: 5 } },
    true, drawingColors("light"),
  );
  const box = note(-2.375, 103);
  assert.deepEqual(box, { left: 481.5, top: 283, width: 61, height: 48 });
  assert.deepEqual(origins[0], { x: 487.5, y: 297 });
  note(2.5, 400);
  assert.deepEqual(origins[2], { x: 0, y: 0 });
  assert.equal(note(-2.75, 103), null);
  assert.equal(note(2.75, 103), null);
  assert.equal(note(0, 401), null);
  assert.equal(origins.length, 4);
});

test("fixed crosses share axis space with the live quote, history flag and other crosses", () => {
  const { ctx, labels } = painter();
  const markers = paintCrossLineMarkers(ctx, [
    { time: 1, price: 300 }, { time: 3, price: 251 }, { time: 3, price: 250 },
    { time: 5, price: 450 }, { time: 9, price: 150 },
  ], view, { width: 572, height: 328 }, time => "date " + time, drawingColors("dark"), [
    { left: 500, top: 90, width: 72, height: 20 }, { left: 0, top: 302, width: 80, height: 24 },
  ]);
  assert.deepEqual(labels, ["150.00", "date 5", "250.00", "date 3"]);
  assert.equal(markers.length, 4);
  for (const box of markers) {
    assert.ok(box.left >= plot.width || box.top >= plot.height);
    assert.ok(box.left + box.width <= 572 && box.top + box.height <= 328);
  }
});

test("extension labels fit either side of a pivot and skip crowded levels", () => {
  const { ctx, labels } = painter();
  const level = (x: number, y: number, label: string) => ({ start: { x, y }, end: { x: 500, y }, label });
  const boxes = paintExtensionLabels(ctx, [
    level(100, 298, "0% 102.00"), level(100, 290, "38.2% 110.00"), level(495, 2, "100% 398.00"),
  ], plot, drawingColors("light"));
  assert.deepEqual(labels, ["0% 102.00", "100% 398.00"]);
  assert.ok(boxes[0].left > 100 && boxes[0].top + boxes[0].height <= 300);
  assert.ok(boxes[1].left + boxes[1].width < 495 && boxes[1].top >= 0);
  const narrow = paintExtensionLabels(ctx, [
    level(100, 22, "200% 378.00"), level(100, 64, "161.8% 336.00"),
  ], plot, drawingColors("light"), 62);
  assert.deepEqual(narrow.map(box => box.top), [62]);
});

test("Fibonacci time labels reserve space below the legend, prioritise 0 and 1, and stay in bounds", () => {
  const { ctx, labels } = painter();
  const colors = drawingColors("dark");
  const line = (x: number, label: string) => ({ start: { x, y: 0 }, end: { x, y: 300 }, label });
  const lines = [line(1, "0"), line(10, "0.382"), line(30, "0.5"), line(45, "0.618"),
    line(60, "1"), line(134, "1.618"), line(499, "2")];
  const boxes = paintFibTimeLabels(ctx, lines, plot, colors, "trend-fib-time", 48);
  assert.deepEqual(labels, ["0", "1", "1.618", "2"]);
  assert.equal(boxes.length, labels.length);
  for (const [i, box] of boxes.entries()) {
    assert.ok(box.left >= 0 && box.left + box.width <= plot.width && box.top > 48);
    assert.ok(boxes.slice(i + 1).every(other => other.left >= box.left + box.width + 3));
  }
  assert.deepEqual(paintFibTimeLabels(ctx, lines, plot, colors, "fib-time-zone", 285), []);
});

test("fixed crosses display the relative scale while stored anchors remain ordinary prices", () => {
  const { ctx, labels } = painter();
  const anchor = { time: 3, price: 250 };
  for (const kind of ["percent", "indexed"] as const) {
    paintCrossLineMarkers(ctx, [anchor], { ...view, relative: { kind, base: 200, digits: 2 } },
      { width: 572, height: 328 }, String, drawingColors("dark"), []);
  }
  assert.deepEqual(labels, ["+25.00%", "3", "125.00", "3"]);
  assert.deepEqual(anchor, { time: 3, price: 250 });
});

test("theme switches repaint fixed markers, extension levels and both states of a note", () => {
  const { ctx, fills } = painter();
  const anchor = { time: 3, price: 250 };
  const level = { start: { x: 100, y: 120 }, end: { x: 500, y: 120 }, label: "100% 180.00" };
  assert.equal(drawingColors(undefined), drawingColors("dark"));
  for (const theme of ["dark", "light", "dark"]) {
    const colors = drawingColors(theme);
    paintCrossLineMarkers(ctx, [anchor], view, { width: 572, height: 328 }, String, colors, []);
    paintExtensionLabels(ctx, [level], plot, colors);
    paintDrawingText(ctx, anchor, "支撑位", view, false, colors);
    paintDrawingText(ctx, anchor, "支撑位", view, true, colors);
    assert.deepEqual(fills.splice(0), [
      colors.tools["cross-line"], colors.markerText, colors.tools["cross-line"], colors.markerText,
      colors.label, colors.tools["fib-extension"], colors.note, colors.tools.text, colors.selectedNote, colors.labelText,
    ]);
    assert.equal(ctx.strokeStyle, colors.selection);
  }
});

function contrast(a: string, b: string): number {
  function luminance(hex: string): number {
    const [r, g, b] = hex.slice(1).match(/../g)!.map(component => {
      const v = parseInt(component, 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test("both palettes keep drawing strokes, handles and price labels distinguishable", () => {
  for (const theme of ["dark", "light"] as const) {
    const colors = drawingColors(theme);
    const plot = papers[theme].default[1];
    for (const color of [...Object.values(colors.tools), colors.rangeDown, colors.selection]) {
      assert.ok(contrast(color, plot) >= 3, theme + " " + color);
    }
    assert.ok(contrast(colors.selection, colors.handle) >= 3);
    assert.ok(contrast(colors.tools["cross-line"], colors.markerText) >= 4.5);
    assert.ok(contrast(colors.tools["fib-extension"], colors.label) >= 4.5);
    assert.ok(contrast(colors.tools["fib-time-zone"], colors.label) >= 4.5);
    assert.ok(contrast(colors.tools["trend-fib-time"], colors.label) >= 4.5);
    assert.ok(contrast(colors.tools.fibonacci, plot) >= 4.5);
    assert.ok(contrast(colors.labelText, colors.label) >= 4.5);
    assert.ok(contrast(colors.labelText, colors.rangeLabel) >= 4.5);
  }
});

test("note backgrounds show half the underlying candles while text stays opaque and readable", () => {
  for (const theme of ["dark", "light"]) {
    const colors = drawingColors(theme);
    for (const [fill, text] of [[colors.note, colors.tools.text], [colors.selectedNote, colors.labelText]]) {
      assert.match(fill, /^#[0-9a-f]{6}80$/);
      assert.match(text, /^#[0-9a-f]{6}$/);
      for (const candle of ["#089981", "#f23645"]) {
        const background = "#" + [1, 3, 5].map(i => {
          const overlay = parseInt(fill.slice(i, i + 2), 16);
          const under = parseInt(candle.slice(i, i + 2), 16);
          return Math.round((overlay * 128 + under * 127) / 255).toString(16).padStart(2, "0");
        }).join("");
        assert.ok(contrast(text, background) >= 4.5);
      }
    }
  }
});

test("dark drawing levels keep the same color when clipped or shown with a price", () => {
  const dark = drawingColors("dark");
  const light = drawingColors("light");
  assert.equal(dark.tools.trend, "#2962ff");
  assert.equal(dark.handle, "#000000");
  assert.equal(dark.selection, "#1e53e5");
  for (const [tool, label, stroke] of [
    ["fibonacci", "38.2%", "#ff9800"], ["fib-extension", "38.2% 112.00", "#ff9800"],
    ["fib-extension", "161.8% 336.00", "#2962ff"], ["fib-time-zone", "0", "#808080"],
    ["fib-time-zone", "5", "#2962ff"], ["trend-fib-time", "0.382", "#f23645"],
    ["trend-fib-time", "2.618", "#a02bb4"],
  ] as const) {
    assert.equal(fibLevelColor(dark, tool, label), stroke);
    assert.ok(contrast(fibLevelColor(dark, tool, label, true), dark.label) >= 4.5);
    assert.equal(fibLevelColor(light, tool, label), light.tools[tool]);
  }
});
