import test from "node:test";
import assert from "node:assert/strict";
import {
  DrawingStore, STROKE_POINT_LIMIT, channelCorners, drawingAnchorAt, drawingAnchorCount, drawingPath, drawingRangeLabel,
  drawingSegments, fibTimeLevels, isDrawing, normalizeDrawingText, projectDrawingAnchor, projectToolAnchor, translateDrawing,
} from "../src/chart-drawings.ts";
import type { ChartDrawing, DrawingView } from "../src/chart-drawings.ts";
import { isClosedPolyline } from "../src/chart-drawing-model.ts";
import { doubleCurveControls } from "../src/chart-drawing-projection.ts";
import { shapePath } from "../src/chart-drawing-shapes.ts";
import { StrokeDraft } from "../src/chart-drawing-path.ts";

const hour = 3_600_000;
const start = Date.UTC(2026, 10, 19);
const hourly: DrawingView = {
  candles: [0, 1, 2, 3].map((index) => ({ openTime: start + index * hour })),
  intervalMs: hour, viewport: { start: 0, count: 4 },
  plot: { left: 20, top: 10, width: 400, height: 100 }, low: 100, high: 200,
};
const anchor = { time: start + hour, price: 175 };
const trend: ChartDrawing = {
  tool: "trend", start: anchor, end: { time: start + 2 * hour, price: 125 },
};

test("range measurements preserve the last decimal of an FX quote", () => {
  const range: ChartDrawing = {
    tool: "range", start: { time: start, price: 1.12345 }, end: { time: start + hour, price: 1.12346 },
  };
  assert.match(drawingRangeLabel(range, { ...hourly, quoteDigits: 5 })[0], /^价差 \+0\.00001（/);
});

test("placement uses the crosshair price and rejects the margin before loaded history", () => {
  assert.deepEqual(drawingAnchorAt({ x: 170, y: 35 }, hourly), anchor);
  assert.equal(drawingAnchorAt({ x: 19, y: 35 }, hourly), null);
  const panned = { ...hourly, viewport: { start: -2, count: 4 } };
  assert.equal(drawingAnchorAt({ x: 70, y: 35 }, panned), null);
  assert.equal(drawingAnchorAt({ x: 270, y: 35 }, panned)?.time, start);
});

test("future anchors count intervals from the newest actual open and snap to a visible column", () => {
  const view = {
    ...hourly, candles: [0, 1, 8, 9].map(h => ({ openTime: start + h * hour })),
    viewport: { start: 1.25, count: 4 },
  };
  const at = (x: number) => drawingAnchorAt({ x, y: 35 }, view);
  assert.equal(at(295)?.time, start + 9 * hour);
  const future = { time: start + 10 * hour, price: 175 };
  assert.deepEqual(at(296), future);
  assert.deepEqual(at(420), future); // The following center is beyond the right edge.
  const narrow = { ...view, viewport: { start: 0.25, count: 4 } };
  assert.equal(drawingAnchorAt({ x: 420, y: 35 }, narrow)?.time, start + 9 * hour);
  assert.deepEqual(projectDrawingAnchor(future, view), { x: 345, y: 35 });
  const updated = { ...view, candles: [...view.candles, { openTime: future.time }] };
  assert.deepEqual(drawingAnchorAt({ x: 345, y: 35 }, updated), future);
  assert.deepEqual(projectDrawingAnchor(future, updated), { x: 345, y: 35 });
  assert.equal(drawingAnchorAt({ x: 345, y: 35 }, { ...view, candles: [] }), null);
});

test("stored UTC/price anchors survive prepending, different interval sizes and price-scale changes", () => {
  assert.deepEqual(projectDrawingAnchor(anchor, hourly), { x: 170, y: 35 });
  const prepended = {
    ...hourly, candles: [{ openTime: start - hour }, ...hourly.candles], viewport: { start: 1, count: 4 },
  };
  assert.deepEqual(projectDrawingAnchor(anchor, prepended), { x: 170, y: 35 });
  const coarse = {
    ...hourly, candles: [{ openTime: start }, { openTime: start + 2 * hour }],
    intervalMs: 2 * hour, viewport: { start: 0, count: 2 }, low: 150,
  };
  assert.deepEqual(projectDrawingAnchor(anchor, coarse), { x: 120, y: 60 });
  assert.deepEqual(projectDrawingAnchor(anchor, hourly), { x: 170, y: 35 });
});

test("missing market buckets occupy the real gap and out-of-history times do not stick to edge candles", () => {
  const sparse = { ...hourly, candles: [{ openTime: start }, { openTime: start + 4 * hour }] };
  assert.equal(projectDrawingAnchor({ ...anchor, time: start + 2 * hour }, sparse).x, 120);
  assert.equal(projectDrawingAnchor({ ...anchor, time: start - hour }, sparse).x, -30);
  assert.equal(projectDrawingAnchor({ ...anchor, time: start + 9 * hour }, sparse).x, 670);
});

test("dragging a drawing across a weekend moves all three handles by the same number of chart columns", () => {
  const view = { ...hourly, candles: [0, 1, 58, 59].map(h => ({ openTime: start + h * hour })) };
  const channel: ChartDrawing = {
    tool: "channel", start: { time: start, price: 150 }, end: { time: start + hour, price: 160 },
    third: { time: start + 58 * hour, price: 145 },
  };
  const from = { time: start + hour, price: 155 };
  const to = { time: start + 58 * hour, price: 160 };
  const moved = translateDrawing(channel, from, to, view)!;
  for (const handle of ["start", "end", "third"] as const) {
    const before = projectDrawingAnchor(channel[handle]!, view);
    const after = projectDrawingAnchor(moved[handle]!, view);
    assert.equal(after.x - before.x, 100);
    assert.equal(after.y - before.y, -5);
  }
  assert.deepEqual(translateDrawing(moved, to, from, view), channel);
  const range = translateDrawing({ tool: "range", start: channel.start, end: channel.end }, from, to, view)!;
  assert.equal(drawingRangeLabel(range, view)[1], "2天 9小时 · 1 根");
});

test("body drags retain finer-period offsets, move uncached handles and use ratios on a log axis", () => {
  const view: DrawingView = { ...hourly, mode: "log", candles: [0, 4, 5].map(h => ({ openTime: start + h * hour })) };
  const from = { time: start, price: 100 };
  const to = { time: start + 4 * hour, price: 150 };
  const finer = { tool: "trend", start: { time: start + hour / 4, price: 30 },
    end: { time: start + 6.5 * hour, price: 100 } } as const;
  assert.deepEqual(translateDrawing(finer, from, to, view), {
    tool: "trend", start: { time: start + 4.25 * hour, price: 45 }, end: { time: start + 7.5 * hour, price: 150 },
  });
  const gap = { tool: "vertical", start: { time: start + 2 * hour, price: 100 } } as const;
  assert.equal(translateDrawing(gap, from, to, view)!.start.time, start + 4.5 * hour);
  assert.equal(translateDrawing(finer, to, from, { ...view, mode: "linear" }), null);
});

test("log drawing anchors round-trip through the crosshair and Fibonacci lines preserve their prices", () => {
  const log: DrawingView = { ...hourly, low: 10, high: 1000, mode: "log" };
  const middle = { time: start + hour, price: 100 };
  const point = projectDrawingAnchor(middle, log);
  assert.ok(Math.abs(point.y - 60) < 1e-9);
  assert.ok(Math.abs(drawingAnchorAt(point, log)!.price - 100) < 1e-9);
  const fib: ChartDrawing = { tool: "fibonacci", start: { ...anchor, price: 25 }, end: { ...trend.end!, price: 225 } };
  const half = drawingSegments(fib, log).find(segment => segment.label === "50%")!;
  assert.ok(Math.abs(half.start.y - projectDrawingAnchor({ ...anchor, price: 125 }, log).y) < 1e-9);
});

test("both offscreen endpoints can make a visible trend segment, preserving the real slope", () => {
  const crossing: ChartDrawing = {
    tool: "trend", start: { time: start - hour, price: 100 },
    end: { time: start + 4 * hour, price: 200 },
  };
  assert.deepEqual(drawingSegments(crossing, hourly), [{ start: { x: 20, y: 100 }, end: { x: 420, y: 20 } }]);
  const offscreen = { ...crossing, start: { time: start + 6 * hour, price: 150 } };
  assert.deepEqual(drawingSegments(offscreen, hourly), []);
});

test("horizontal and vertical lines span the plot and disappear when their price or time leaves the scale", () => {
  assert.deepEqual(drawingSegments({ tool: "horizontal", start: anchor }, hourly),
    [{ start: { x: 20, y: 35 }, end: { x: 420, y: 35 } }]);
  assert.deepEqual(drawingSegments({ tool: "vertical", start: anchor }, hourly),
    [{ start: { x: 170, y: 10 }, end: { x: 170, y: 110 } }]);
  assert.deepEqual(drawingSegments({ tool: "horizontal", start: { ...anchor, price: 210 } }, hourly), []);
  assert.deepEqual(drawingSegments({ tool: "vertical", start: { ...anchor, time: start - hour } }, hourly), []);
});

test("a cross line keeps the visible axis when the other leaves the viewport", () => {
  const cross = { tool: "cross-line", start: anchor } as const;
  const horizontal = drawingSegments({ tool: "horizontal", start: anchor }, hourly);
  const vertical = drawingSegments({ tool: "vertical", start: anchor }, hourly);
  assert.deepEqual(drawingSegments(cross, hourly), [...horizontal, ...vertical]);
  assert.deepEqual(drawingSegments({ ...cross, start: { ...anchor, price: 210 } }, hourly), vertical);
  assert.deepEqual(drawingSegments({ ...cross, start: { ...anchor, time: start - hour } }, hourly), horizontal);
});

test("arrowheads follow the actual tip and stay in screen units as the shaft changes length", () => {
  const arrow = { tool: "arrow", start: anchor, end: { ...anchor, time: start + 2 * hour } } as const;
  const [shaft, ...wings] = drawingSegments(arrow, hourly);
  assert.deepEqual(shaft, { start: { x: 170, y: 35 }, end: { x: 270, y: 35 } });
  assert.equal(wings.length, 2);
  for (const wing of wings) {
    assert.deepEqual(wing.start, shaft.end);
    assert.ok(wing.end.x < shaft.end.x);
  }
  assert.equal(wings[0].end.y + wings[1].end.y, 2 * shaft.end.y);
  assert.deepEqual(drawingSegments({ ...arrow, start: { ...anchor, time: start - hour } }, hourly).slice(1), wings);
  const reverse = drawingSegments({ ...arrow, start: arrow.end, end: arrow.start }, hourly);
  assert.ok(reverse.slice(1).every(w => w.end.x > w.start.x));
  const tiny = drawingSegments({ ...arrow, end: { ...anchor, price: 174 } }, hourly);
  assert.ok(tiny.slice(1).every(w => w.end.y > 35 && w.end.y < 36));
  assert.deepEqual(drawingSegments({ ...arrow, end: { ...anchor, time: start + 5 * hour } }, hourly),
    [{ start: { x: 170, y: 35 }, end: { x: 420, y: 35 } }]);
});

test("three-point tools preview the first leg, then a triangle closes and clips its real sides", () => {
  for (const tool of ["triangle", "pitchfork", "fib-extension"] as const) {
    assert.deepEqual(drawingSegments({ ...trend, tool }, hourly), drawingSegments(trend, hourly));
  }
  const third = { ...anchor, time: start + 4 * hour };
  assert.deepEqual(drawingSegments({ ...trend, tool: "triangle", third }, hourly), [
    { start: { x: 170, y: 35 }, end: { x: 270, y: 85 } },
    { start: { x: 270, y: 85 }, end: { x: 420, y: 47.5 } },
    { start: { x: 420, y: 35 }, end: { x: 170, y: 35 } },
  ]);
});

test("a classic pitchfork casts three parallel rays toward the displayed midpoint of its connector", () => {
  const pitchfork = { tool: "pitchfork", start: { time: start, price: 150 }, end: anchor,
    third: { time: start + 3 * hour, price: 125 } } as const;
  assert.deepEqual(drawingSegments(pitchfork, hourly), [
    { start: { x: 70, y: 60 }, end: { x: 420, y: 60 }, pitchforkMedian: true },
    { start: { x: 170, y: 35 }, end: { x: 420, y: 35 } },
    { start: { x: 370, y: 85 }, end: { x: 420, y: 85 } },
    { start: { x: 170, y: 35 }, end: { x: 370, y: 85 }, dashed: true },
  ]);
  const reversed = drawingSegments({ ...pitchfork, start: { time: start + 3 * hour, price: 140 } }, hourly);
  for (const line of reversed.slice(0, 3)) {
    assert.equal(line.end.x, 20);
    assert.ok(Math.abs((line.end.y - line.start.y) / (line.end.x - line.start.x) - 0.1) < 1e-9);
  }
  const log: DrawingView = { ...hourly, low: 10, high: 1000, mode: "log" };
  const [median] = drawingSegments({ ...pitchfork, start: { time: start, price: 100 },
    end: { ...anchor, price: 200 }, third: { ...pitchfork.third, price: 50 } }, log);
  assert.ok(Math.abs(median.end.y - median.start.y) < 1e-9);
  const collapsed = { ...pitchfork, start: { time: start + 2 * hour, price: 150 } };
  assert.deepEqual(drawingSegments(collapsed, hourly), [drawingSegments(pitchfork, hourly)[3]]);
});

test("trend-based Fib projects the first price move from the third point on both scales", () => {
  const fib = { tool: "fib-extension", start: { time: start, price: 100 }, end: { ...anchor, price: 120 },
    third: { time: start + 2 * hour, price: 110 } } as const;
  for (const mode of ["linear", "log"] as const) {
    const view = { ...hourly, mode };
    const [first, second, ...levels] = drawingSegments(fib, view);
    assert.ok(first.dashed && second.dashed);
    assert.deepEqual(first.end, second.start);
    assert.deepEqual(levels.map(s => s.label), [
      "0% 110.00", "38.2% 117.64", "61.8% 122.36", "100% 130.00",
      "161.8% 142.36", "200% 150.00", "261.8% 162.36",
    ]);
    assert.ok(levels.every(line => line.start.x === 270 && line.end.x === 420 && line.start.y === line.end.y));
    const expected = projectDrawingAnchor({ ...anchor, price: 130 }, view);
    assert.ok(Math.abs(levels[3].start.y - expected.y) < 1e-9);
  }
  const reversed = { ...fib, start: fib.end, end: fib.start };
  assert.deepEqual(drawingSegments(reversed, { ...hourly, quoteDigits: 5 }).slice(2).map(s => s.label),
    ["0% 110.00000", "38.2% 102.36000"]);
  const outside = { ...fib, third: { ...fib.third, time: start + 5 * hour } };
  assert.ok(drawingSegments(outside, hourly).every(line => line.dashed));
  const flat = { ...fib, end: { ...anchor, price: 100 } };
  assert.equal(drawingSegments(flat, hourly).filter(line => line.label).length, 1);
  const falling = drawingSegments({ ...reversed, third: { ...fib.third, price: 20 } }, { ...hourly, low: 0 });
  assert.deepEqual(falling.filter(line => line.label).map(line => line.label), ["0% 20.00", "38.2% 12.36", "61.8% 7.64"]);
});

test("rectangles preserve four boundaries and Fibonacci levels retrace from the second price", () => {
  const rectangle = drawingSegments({ ...trend, tool: "rectangle" }, hourly);
  assert.equal(rectangle.length, 4);
  assert.deepEqual(rectangle[0], { start: { x: 170, y: 35 }, end: { x: 270, y: 35 } });
  assert.deepEqual(rectangle[3].end, rectangle[0].start);
  const retracement = drawingSegments({ ...trend, tool: "fibonacci" }, hourly);
  assert.deepEqual(retracement.map((s) => s.label), ["0%", "23.6%", "38.2%", "50%", "61.8%", "78.6%", "100%"]);
  assert.deepEqual(retracement[0], { start: { x: 170, y: 85 }, end: { x: 270, y: 85 }, label: "0%" });
  assert.equal(retracement[3].start.y, 60);
  assert.equal(retracement[6].end.y, 35);
  const reversed = drawingSegments({ tool: "fibonacci", start: trend.end!, end: trend.start }, hourly);
  assert.equal(reversed[0].start.y, 35);
  assert.equal(reversed[6].end.y, 85);
});

function memoryStorage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); } };
}

test("stored drawings preserve optional boolean locks on every anchor layout and note", () => {
  const drawings: ChartDrawing[] = [
    { tool: "vertical", start: anchor }, trend, { ...trend, tool: "triangle", third: { time: start, price: 120 } },
    { tool: "text", start: anchor, text: "观察" },
  ];
  const stored = drawings.flatMap(d => [d, { ...d, locked: true }, { ...d, locked: false }]);
  const storage = memoryStorage();
  const chart = new DrawingStore(() => storage);
  assert.equal(chart.write("BTC-USD", "coinbase", stored), true);
  for (const drawing of drawings) {
    for (const locked of [null, undefined, "true", 1, {}, []]) {
      assert.equal(isDrawing({ ...drawing, locked }), false);
    }
    assert.equal(isDrawing({ ...drawing, locked: true, extra: 1 }), false);
  }
  assert.deepEqual(new DrawingStore(() => storage).read("BTC-USD", "coinbase"), stored);
});

test("annotation input normalizes pasted line breaks and limits Unicode code points without splitting emoji", () => {
  assert.equal(normalizeDrawingText(" \r\n支撑\r\n区间\t1\u0000\r观察\u2028📈\u2029回测 \n"), "支撑\n区间 1\n观察\n📈\n回测");
  assert.equal(normalizeDrawingText(" \u0007 \ud800\ud800 \u0085\t"), "");
  const full = "📈".repeat(500);
  assert.equal(normalizeDrawingText(full + "额外内容"), full);
  assert.equal(normalizeDrawingText("a".repeat(499) + "\n下一行"), "a".repeat(499));
  assert.equal(isDrawing({ tool: "text", start: anchor, text: full }), true);
});

test("a text annotation retains its contents across movement and reload and never turns into a segment", () => {
  const note: ChartDrawing = { tool: "text", start: anchor, text: "支撑 < 175\n观察突破 📈" };
  assert.equal(drawingAnchorCount(note.tool), 1);
  assert.deepEqual(drawingSegments(note, hourly), []);
  const moved = translateDrawing(note, anchor, trend.end!, hourly);
  assert.deepEqual(moved, { ...note, start: trend.end });
  const storage = memoryStorage();
  const store = new DrawingStore(() => storage);
  assert.equal(store.write("BTC-USD", "coinbase", [trend, moved!]), true);
  assert.deepEqual(new DrawingStore(() => storage).read("BTC-USD", "coinbase"), [trend, moved]);
  for (const text of [null, undefined, 1, {}, "", " \n", " x", "x\r\ny", "x\u2028y", "x\0y", "\ud800", "📈".repeat(501)]) {
    assert.equal(isDrawing({ ...note, text }), false);
  }
  assert.equal(isDrawing({ ...note, end: anchor }), false);
  assert.equal(isDrawing({ ...note, third: anchor }), false);
  assert.equal(isDrawing({ ...trend, text: note.text }), false);
});

test("rays are clipped in their actual direction and extended lines reach both edges", () => {
  assert.deepEqual(drawingSegments({ tool: "horizontal-ray", start: anchor }, hourly),
    [{ start: { x: 170, y: 35 }, end: { x: 420, y: 35 } }]);
  assert.deepEqual(drawingSegments({ tool: "horizontal-ray", start: { ...anchor, time: start + 8 * hour } }, hourly), []);
  assert.deepEqual(drawingSegments({ tool: "horizontal-ray", start: { ...anchor, time: start - hour } }, hourly),
    [{ start: { x: 20, y: 35 }, end: { x: 420, y: 35 } }]);
  assert.deepEqual(drawingSegments({ ...trend, tool: "ray" }, hourly),
    [{ start: { x: 170, y: 35 }, end: { x: 320, y: 110 } }]);
  const reversed = { tool: "ray", start: trend.end!, end: anchor } as const;
  assert.deepEqual(drawingSegments(reversed, hourly),
    [{ start: { x: 270, y: 85 }, end: { x: 120, y: 10 } }]);
  assert.deepEqual(drawingSegments({ ...trend, tool: "extended" }, hourly),
    [{ start: { x: 120, y: 10 }, end: { x: 320, y: 110 } }]);
  assert.deepEqual(drawingSegments({ ...reversed, end: reversed.start }, hourly), []);
  const vertical = { ...trend, tool: "extended", end: { ...anchor, price: 130 } } as const;
  assert.deepEqual(drawingSegments(vertical, hourly),
    [{ start: { x: 170, y: 10 }, end: { x: 170, y: 110 } }]);
  const collapsed = { ...trend, tool: "ray", start: { ...anchor, time: start + hour / 4 },
    end: { ...anchor, time: start + hour / 2 } } as const;
  assert.deepEqual(drawingSegments(collapsed, hourly),
    [{ start: { x: 70, y: 35 }, end: { x: 420, y: 35 } }]);
});

test("a parallel channel passes through each handle, spans an outside third anchor, and clips its midline", () => {
  const channel: ChartDrawing = {
    tool: "channel", start: { time: start + hour, price: 160 }, end: { time: start + 2 * hour, price: 170 },
    third: { time: start + 3 * hour, price: 160 },
  };
  assert.deepEqual(channelCorners(channel, hourly), [
    { x: 170, y: 50 }, { x: 370, y: 30 }, { x: 370, y: 50 }, { x: 170, y: 70 },
  ]);
  assert.deepEqual(drawingSegments(channel, hourly), [
    { start: { x: 170, y: 50 }, end: { x: 370, y: 30 } },
    { start: { x: 170, y: 70 }, end: { x: 370, y: 50 } },
    { start: { x: 170, y: 60 }, end: { x: 370, y: 40 }, dashed: true },
  ]);
  assert.deepEqual(drawingSegments({ ...channel, third: undefined }, hourly),
    [{ start: { x: 170, y: 50 }, end: { x: 270, y: 40 } }]);
  assert.deepEqual(drawingSegments({ ...channel, third: { time: start, price: 240 } }, hourly)
    .map(s => s.dashed), [undefined, true]);
  const vertical = { ...channel, end: { time: start + hour, price: 140 } };
  assert.deepEqual(channelCorners(vertical, hourly),
    [{ x: 170, y: 50 }, { x: 170, y: 70 }, { x: 370, y: 70 }, { x: 370, y: 50 }]);
});

test("range labels measure signed prices, elapsed UTC time and observed bar distances across trading gaps", () => {
  const view = { ...hourly, candles: [0, 1, 58].map(h => ({ openTime: start + h * hour })) };
  const range: ChartDrawing = { tool: "range", start: { time: start + hour, price: 150 },
    end: { time: start + 58 * hour, price: 120 } };
  assert.equal(drawingSegments(range, view).length, 4);
  assert.deepEqual(drawingRangeLabel(range, view), ["价差 −30.00（−20.00%）", "2天 9小时 · 1 根"]);
  assert.deepEqual(drawingRangeLabel({ ...range, start: range.end!, end: range.start }, view),
    ["价差 +30.00（+25.00%）", "2天 9小时 · 1 根"]);
  const outside = { ...range, end: { time: start + 76 * hour, price: 150 } };
  assert.deepEqual(drawingRangeLabel(outside, view), ["价差 0.00（0.00%）", "3天 3小时"]);
  assert.deepEqual(drawingRangeLabel({ ...range, end: { time: start + 17 * hour, price: 150 } }, view),
    ["价差 0.00（0.00%）", "16小时"]);
  assert.deepEqual(drawingRangeLabel({ tool: "range", start: { time: start, price: 0 },
    end: { time: start, price: 110 } }, view), ["价差 +110.00", "0分 · 0 根"]);
});

test("single-axis measurements preserve direction while measuring only the requested dimension", () => {
  const gap = { ...hourly, candles: [0, 1, 58, 59].map(h => ({ openTime: start + h * hour })) };
  const date = { tool: "date-range", start: { time: start + 58 * hour, price: 175 }, end: anchor } as const;
  assert.deepEqual(drawingRangeLabel(date, gap), ["2天 9小时 · 1 根"]);
  assert.deepEqual(drawingRangeLabel({ ...date, end: { ...anchor, time: start + 60 * hour } }, gap), ["2小时"]);
  const horizontal = drawingSegments(date, gap);
  assert.equal(horizontal.length, 7);
  assert.deepEqual(horizontal[4], { start: { x: 270, y: 35 }, end: { x: 170, y: 35 } });
  assert.ok(horizontal[0].start.y < 35 && horizontal[2].start.y > 35);
  assert.ok(horizontal.slice(5).every(wing => wing.end.x > wing.start.x));
  const price = { tool: "price-range", start: anchor, end: { ...anchor, price: 140 } } as const;
  assert.deepEqual(drawingRangeLabel(price, { ...gap, mode: "log" }), ["价差 −35.00（−20.00%）"]);
  const vertical = drawingSegments(price, gap);
  assert.equal(vertical.length, 7);
  assert.deepEqual(vertical[4], { start: { x: 170, y: 35 }, end: { x: 170, y: 70 } });
  assert.ok(vertical[0].start.x < 170 && vertical[0].end.x > 170);
  assert.ok(vertical.slice(5).every(wing => wing.end.y < wing.start.y));
  const clipped = drawingSegments({ ...price, end: { ...anchor, price: 50 } }, gap);
  assert.equal(clipped.length, 4, "no arrowhead at the clipping edge");
  assert.ok(clipped.every(line => line.end.y <= 110 && line.start.y <= 110));
});

test("Fibonacci zones use visible trading columns, reverse from the first anchor and survive prepending", () => {
  const gap = { ...hourly, candles: [0, 1, 58, 59].map(h => ({ openTime: start + h * hour })),
    viewport: { start: 0, count: 10 } };
  const zones = { tool: "fib-time-zone", start: anchor, end: { ...anchor, time: start + 58 * hour } } as const;
  const lines = drawingSegments(zones, gap);
  assert.ok(lines[0].dashed);
  assert.deepEqual(lines.slice(1).map(s => [s.label, s.start.x, s.end.x, s.start.y, s.end.y]), [
    ["0", 80, 80, 10, 110], ["1", 120, 120, 10, 110], ["2", 160, 160, 10, 110],
    ["3", 200, 200, 10, 110], ["5", 280, 280, 10, 110], ["8", 400, 400, 10, 110],
  ]);
  const more = { ...gap, candles: [{ openTime: start - hour }, ...gap.candles], viewport: { start: 1, count: 10 } };
  assert.deepEqual(drawingSegments(zones, more), lines);
  const reversed = { ...zones, start: zones.end, end: zones.start };
  assert.deepEqual(drawingSegments(reversed, gap).slice(1).map(s => s.start.x), [120, 80, 40]);
  assert.deepEqual(fibTimeLevels({ ...zones, end: anchor }, gap), []);
  const far = drawingSegments(zones, { ...gap, viewport: { start: 21, count: 4 }, low: 250, high: 450 });
  assert.deepEqual(far.map(s => s.label), ["21"], "visible projection with both base anchors offscreen");
});

test("trend time starts at the third point and keeps sub-candle precision on a coarser log chart", () => {
  const time = { ...trend, tool: "trend-fib-time", third: { time: start + 3 * hour, price: 180 } } as const;
  const coarse = { ...hourly, intervalMs: 4 * hour, mode: "log" as const,
    candles: [0, 4, 8, 12].map(h => ({ openTime: start + h * hour })) };
  assert.deepEqual(fibTimeLevels({ ...time, third: undefined }, coarse), []);
  const lines = drawingSegments(time, coarse);
  assert.equal(lines.filter(s => s.dashed).length, 2);
  const visible = lines.filter(s => s.label);
  assert.deepEqual(visible.map(s => s.label), ["0", "0.382", "0.5", "0.618", "1", "1.618", "2", "2.618"]);
  assert.deepEqual(visible.map(s => Number(s.start.x.toFixed(2))), [145, 154.55, 157.5, 160.45, 170, 185.45, 195, 210.45]);
  assert.equal(lines[0].start.x, projectToolAnchor(time.tool, time.start, coarse).x);
  assert.equal(lines[1].end.x, visible[0].start.x);
  const reversed = { ...time, start: time.end!, end: time.start };
  assert.equal(fibTimeLevels(reversed, coarse).find(l => l.label === "1")?.x, 120);
  const zoomed = { ...coarse, viewport: { start: 0.25, count: 2 } };
  assert.equal(fibTimeLevels(time, zoomed).find(l => l.label === "1")?.x, 270);
});

test("all new tools round trip alongside existing v1 drawings and reject missing or foreign handles", () => {
  const storage = memoryStorage();
  const third = { time: start, price: 155 };
  const models: ChartDrawing[] = [trend, { tool: "horizontal-ray", start: anchor },
    { ...trend, tool: "ray" }, { ...trend, tool: "extended" }, { ...trend, tool: "range" },
    { ...trend, tool: "channel", third }, { tool: "cross-line", start: anchor }, { ...trend, tool: "arrow" },
    { ...trend, tool: "triangle", third }, { ...trend, tool: "pitchfork", third }, { ...trend, tool: "fib-extension", third },
    { ...trend, tool: "date-range" }, { ...trend, tool: "price-range", locked: true },
    { ...trend, tool: "fib-time-zone" }, { ...trend, tool: "trend-fib-time", third, locked: true },
    { ...trend, tool: "arrow-marker" }, { tool: "arrow-up", start: anchor }, { tool: "arrow-down", start: anchor },
    { ...trend, tool: "rotated-rectangle", third }, { ...trend, tool: "arc", third },
    { ...trend, tool: "double-curve", third, fourth: { ...third, price: 120 } },
    { tool: "path", start: anchor, points: [third] }, { tool: "polyline", start: anchor, points: [trend.end!, third, anchor] }];
  assert.deepEqual(models.map(d => drawingAnchorCount(d.tool)),
    [2, 1, 2, 2, 2, 3, 1, 2, 3, 3, 3, 2, 2, 2, 3, 2, 1, 1, 3, 3, 4, 1, 1]);
  const store = new DrawingStore(() => storage);
  assert.equal(store.write("BTC-USD", "coinbase", models), true);
  for (const invalid of [
    { ...trend, tool: "channel" }, { ...trend, tool: "horizontal-ray" }, { ...trend, third: anchor },
    { ...trend, tool: "cross-line" }, { ...trend, tool: "arrow", third }, { tool: "arrow", start: anchor },
    { ...trend, tool: "triangle" }, { ...trend, tool: "pitchfork" }, { ...trend, tool: "fib-extension" },
    { ...trend, tool: "trend-fib-time" }, { ...trend, tool: "fib-time-zone", third },
    { tool: "date-range", start: anchor }, { ...trend, tool: "price-range", third },
    { tool: "arrow-marker", start: anchor }, { ...trend, tool: "arrow-up" }, { ...trend, tool: "arrow-down" },
    { ...trend, tool: "rotated-rectangle" }, { ...trend, tool: "arc", third, fourth: anchor },
    { ...trend, tool: "double-curve", third }, { ...trend, tool: "double-curve", third, fourth: { ...anchor, price: -1 } },
    { tool: "path", start: anchor, points: [] }, { tool: "polyline", start: anchor, points: Array(513).fill(third) },
    { tool: "ray", start: anchor }, { tool: "toString", start: anchor, end: anchor },
  ]) assert.equal(store.write("BTC-USD", "coinbase", [invalid as ChartDrawing]), false);
  assert.deepEqual(new DrawingStore(() => storage).read("BTC-USD", "coinbase"), models);
});

test("completed drawings round trip, stay scoped by exchange and product, and deletions persist", () => {
  const storage = memoryStorage();
  const store = new DrawingStore(() => storage);
  assert.equal(store.write("BTC-USD", "coinbase", [trend]), true);
  const reopened = new DrawingStore(() => storage);
  assert.deepEqual(reopened.read("BTC-USD", "coinbase"), [trend]);
  assert.deepEqual(reopened.read("BTC-USD", "bybit"), []);
  assert.deepEqual(reopened.read("BTC-USDT", "coinbase"), []);
  assert.equal(reopened.write("BTC-USD", "coinbase", []), true);
  assert.deepEqual(new DrawingStore(() => storage).read("BTC-USD", "coinbase"), []);
});

test("malformed and future snapshots are preserved while session edits stay usable", () => {
  const storage = memoryStorage();
  new DrawingStore(() => storage).write("BTC-USD", "coinbase", [trend]);
  const [key] = storage.values.keys();
  const incomplete = { tool: "rectangle", start: anchor };
  const badPrice = { tool: "horizontal", start: { price: "1", time: start } };
  const mixed = JSON.stringify({ version: 1, drawings: [trend, incomplete, badPrice] });
  for (const raw of ["{", JSON.stringify({ version: 2, drawings: [] }), mixed]) {
    storage.setItem(key, raw);
    const store = new DrawingStore(() => storage);
    assert.deepEqual(store.read("BTC-USD", "coinbase"), raw === mixed ? [trend] : []);
    assert.equal(store.canPersist("BTC-USD", "coinbase"), false);
    assert.equal(store.write("BTC-USD", "coinbase", [trend]), false);
    assert.deepEqual(store.read("BTC-USD", "coinbase"), [trend]);
    assert.equal(storage.getItem(key), raw);
  }
});

test("a blocked storage getter and quota errors retain session drawings; a later successful write saves them", () => {
  const blocked = new DrawingStore(() => { throw new Error("Storage blocked"); });
  assert.deepEqual(blocked.read("BTC-USD", "coinbase"), []);
  assert.equal(blocked.write("BTC-USD", "coinbase", [trend]), false);
  assert.deepEqual(blocked.read("BTC-USD", "coinbase"), [trend]);
  const storage = memoryStorage();
  let quotaFull = true;
  const store = new DrawingStore(() => ({
    getItem: storage.getItem,
    setItem: (key, value) => {
      if (quotaFull) throw new Error("Quota exceeded");
      storage.setItem(key, value);
    },
  }));
  assert.equal(store.write("BTC-USD", "coinbase", [trend]), false);
  assert.deepEqual(store.read("BTC-USD", "coinbase"), [trend]);
  quotaFull = false;
  assert.equal(store.write("BTC-USD", "coinbase", [trend]), true);
  assert.equal(store.canPersist("BTC-USD", "coinbase"), true);
});

test("an already loaded session preserves a later external update to the same document", () => {
  const storage = memoryStorage();
  const first = new DrawingStore(() => storage);
  const second = new DrawingStore(() => storage);
  first.read("BTC-USD", "coinbase");
  assert.equal(second.write("BTC-USD", "coinbase", [trend]), true);
  assert.equal(first.write("BTC-USD", "coinbase", []), false);
  assert.deepEqual(new DrawingStore(() => storage).read("BTC-USD", "coinbase"), [trend]);
});

test("freehand samples retain sub-candle detail through closure gaps, future space and log translation", () => {
  const view: DrawingView = { ...hourly, mode: "log",
    candles: [0, 1, 58].map(h => ({ openTime: start + h * hour })) };
  const path = [{ x: 90, y: 45 }, { x: 210, y: 50 }, { x: 355, y: 40 }];
  const [first, ...points] = path.map(p => drawingAnchorAt(p, view, true)!);
  const stroke: ChartDrawing = { tool: "highlighter", start: first, points };
  for (const [i, point] of drawingPath(stroke, view).entries()) {
    assert.ok(Math.hypot(path[i].x - point.x, path[i].y - point.y) < 1e-6);
  }
  const moved = translateDrawing(stroke, first, drawingAnchorAt({ x: 130, y: 60 }, view, true)!, view)!;
  assert.ok(isDrawing(moved));
  for (const [i, point] of drawingPath(moved, view).entries()) {
    assert.ok(Math.hypot(path[i].x + 40 - point.x, path[i].y + 15 - point.y) < 1e-6);
  }
  const coarse = { ...view, intervalMs: 72 * hour, candles: [{ openTime: start }] };
  const [a, b, c] = drawingPath(stroke, coarse);
  assert.ok(a.x < b.x && b.x < c.x);
  assert.deepEqual(drawingPath(stroke, view), drawingPath({ ...stroke, locked: true }, view));
});

test("long strokes keep both endpoints and sharp turns, persist in order, and reject malformed points", () => {
  const draft = new StrokeDraft("brush", { x: 0, y: 0 }, anchor);
  assert.equal(draft.drawing(), null);
  const total = 3 * STROKE_POINT_LIMIT;
  for (let i = 1; i <= total; i++) {
    const y = i === 600 ? 100 : 0;
    draft.append({ x: 3 * i, y }, { time: anchor.time + i, price: 125 + y });
  }
  const stroke = draft.drawing()!;
  assert.deepEqual(stroke.start, anchor);
  assert.equal(stroke.points?.length, STROKE_POINT_LIMIT);
  assert.equal(stroke.points?.at(-1)?.time, anchor.time + total);
  assert.ok(stroke.points?.some(p => p.time === anchor.time + 600 && p.price === 225));
  assert.ok(stroke.points?.every((p, i, points) => i === 0 || p.time > points[i - 1].time));
  const storage = memoryStorage();
  assert.ok(new DrawingStore(() => storage).write("BTC-USD", "coinbase", [stroke]));
  assert.deepEqual(new DrawingStore(() => storage).read("BTC-USD", "coinbase"), [stroke]);
  for (const points of [undefined, [], [null], [{ ...anchor, price: NaN }], Array(STROKE_POINT_LIMIT + 1).fill(anchor)]) {
    assert.equal(isDrawing({ ...stroke, points }), false);
  }
  assert.equal(isDrawing({ ...stroke, end: anchor }), false);
  assert.equal(isDrawing({ ...trend, points: [anchor] }), false);
});

test("shapes flattened by a different scale keep a selectable baseline", () => {
  const a = { time: start, price: 100 }, b = { time: start + 2 * hour, price: 200 };
  const c = { time: start + hour, price: 150 };
  for (const tool of ["curve", "ellipse", "rotated-rectangle", "arc"] as const) {
    const shape = { tool, start: a, end: b, third: c };
    assert.ok(drawingPath(shape, { ...hourly, mode: "log" }).length > 2);
    assert.deepEqual(drawingSegments(shape, hourly), [{ start: { x: 70, y: 110 }, end: { x: 270, y: 10 } }]);
  }
});

test("circles keep the selected radius in screen pixels and close exactly on the second handle", () => {
  const center = { x: 55, y: 87 }, tip = { x: 115, y: 167 };
  const path = shapePath("circle", center, tip);
  assert.deepEqual(path[0], tip);
  assert.deepEqual(path.at(-1), tip);
  for (const [i, p] of path.entries()) {
    assert.ok(Math.abs(Math.hypot(p.x - center.x, p.y - center.y) - 100) < 1e-8);
    if (i === 0) continue;
    const x = (path[i - 1].x + p.x) / 2, y = (path[i - 1].y + p.y) / 2;
    assert.ok(100 - Math.hypot(x - center.x, y - center.y) <= 0.25);
  }
});

test("tilted ellipses use both axis endpoints and the perpendicular width of the third handle", () => {
  const a = { x: 20, y: 10 }, b = { x: 80, y: 90 };
  const path = shapePath("ellipse", a, b, { x: 72, y: 46 });
  assert.deepEqual(path[0], a);
  assert.deepEqual(path.at(-1), a);
  assert.deepEqual(path[(path.length - 1) / 2], b);
  // The third handle is 20 px off the axis and 10 px along it from the midpoint.
  for (const p of path) {
    const x = p.x - 50, y = p.y - 50;
    const u = (0.6 * x + 0.8 * y) / 50, v = (0.8 * x - 0.6 * y) / 20;
    assert.ok(Math.abs(u * u + v * v - 1) < 1e-8);
  }
});

test("a quadratic curve passes through its adjustable third point and stays open", () => {
  const a = { x: 20, y: 5 }, b = { x: 100, y: 5 }, bend = { x: 45, y: 75 };
  const path = shapePath("curve", a, b, bend);
  assert.deepEqual(path[0], a);
  assert.deepEqual(path.at(-1), b);
  assert.deepEqual(path[(path.length - 1) / 2], bend);
  for (const [i, p] of path.entries()) {
    const t = i / (path.length - 1);
    assert.ok(Math.abs(p.y - (5 + 280 * t * (1 - t))) < 1e-8);
  }
});

test("fixed arrow marks retain their direction and pixel size, and a marker ends at its second anchor", () => {
  const mark = { tool: "arrow-up", start: { ...anchor, time: anchor.time + hour / 4 } } as const;
  const up = drawingPath(mark, hourly), down = drawingPath({ ...mark, tool: "arrow-down" }, hourly);
  assert.deepEqual(up[0], { x: 195, y: 35 });
  assert.deepEqual(up.at(-1), up[0]);
  assert.ok(up.slice(1, -1).every(point => point.y > up[0].y));
  assert.deepEqual(down, up.map(({ x, y }) => ({ x: 390 - x, y: 70 - y })));
  const zoomed = drawingPath(mark, { ...hourly, viewport: { start: 1, count: 2 }, high: 250 });
  const offsets = (path: typeof up) => path.map(p => [p.x - path[0].x, p.y - path[0].y]);
  assert.deepEqual(offsets(zoomed), offsets(up));
  const arrow = { ...trend, tool: "arrow-marker" } as const;
  const outline = drawingPath(arrow, hourly);
  assert.deepEqual(outline[0], projectToolAnchor(arrow.tool, arrow.end!, hourly));
  assert.deepEqual(outline.at(-1), outline[0]);
  assert.equal(drawingSegments(arrow, hourly).length, outline.length - 1);
  assert.deepEqual(drawingPath({ ...arrow, end: anchor }, hourly), []);
});

test("paths point along the final leg only and closed polylines keep their joined vertex through a move", () => {
  const vertices = [trend.end!, { ...anchor, time: start + 2 * hour }];
  const line = { tool: "polyline", start: anchor, points: vertices } as const;
  assert.equal(isClosedPolyline(line), false);
  const path = { ...line, tool: "path" } as const;
  const tip = projectToolAnchor(path.tool, vertices[1], hourly);
  const segments = drawingSegments(path, hourly);
  assert.deepEqual(segments.slice(0, 2), drawingSegments(line, hourly));
  assert.equal(segments.length, 4);
  for (const wing of segments.slice(2)) {
    assert.deepEqual(wing.start, tip);
    assert.ok(wing.end.y > tip.y);
  }
  const clipped = { ...path, points: [trend.end!, { ...anchor, time: start + 6 * hour }] };
  assert.equal(drawingSegments(clipped, hourly).length, 2);
  const closed = { ...line, points: [...vertices, { ...anchor }] };
  assert.ok(isClosedPolyline(closed));
  assert.equal(drawingSegments(closed, hourly).length, 3);
  assert.ok(isClosedPolyline(translateDrawing(closed, anchor, trend.end!, hourly)!));
  assert.equal(isClosedPolyline({ ...closed, tool: "path" }), false);
});

test("rotated rectangles use both endpoints as side midpoints and project the perpendicular half-width", () => {
  const a = { x: 20, y: 10 }, b = { x: 80, y: 90 };
  const expected = [{ x: 36, y: -2 }, { x: 96, y: 78 }, { x: 64, y: 102 }, { x: 4, y: 22 }, { x: 36, y: -2 }];
  for (const handle of [{ x: 72, y: 46 }, { x: 66, y: 38 }]) {
    const path = shapePath("rotated-rectangle", a, b, handle);
    assert.equal(path.length, expected.length);
    for (const [i, p] of path.entries()) assert.ok(Math.hypot(p.x - expected[i].x, p.y - expected[i].y) < 1e-8);
  }
});

test("arc height determines the signed circular segment for small and large sweeps", () => {
  const a = { x: 0, y: 0 }, b = { x: 100, y: 0 };
  for (const y of [-80, -25, 15, 50, 95]) {
    const path = shapePath("arc", a, b, { x: 65, y });
    assert.deepEqual(path[0], a);
    assert.deepEqual(path.at(-1), b);
    assert.deepEqual(path[(path.length - 1) / 2], { x: 50, y });
    const centerY = (y * y - 50 * 50) / (2 * y);
    const radius = Math.abs(y - centerY);
    for (const p of path) assert.ok(Math.abs(Math.hypot(p.x - 50, p.y - centerY) - radius) < 1e-8);
  }
});

test("double curves seed opposite controls, accept independent bends and translate all four anchors", () => {
  const view = { ...hourly, mode: "log" } as const;
  const a = drawingAnchorAt({ x: 170, y: 60 }, view, true)!;
  const b = drawingAnchorAt({ x: 270, y: 60 }, view, true)!;
  const shape = { tool: "double-curve", start: a, end: b, ...doubleCurveControls(a, b, view) } as const;
  const c = projectToolAnchor(shape.tool, shape.third, view), d = projectToolAnchor(shape.tool, shape.fourth, view);
  assert.ok(Math.hypot(c.x - 170, c.y - 30) < 1e-8 && Math.hypot(d.x - 270, d.y - 90) < 1e-8);
  const path = drawingPath(shape, view);
  assert.deepEqual(path[0], projectToolAnchor(shape.tool, a, view));
  assert.deepEqual(path.at(-1), projectToolAnchor(shape.tool, b, view));
  assert.ok(path.some(p => p.y < 55) && path.some(p => p.y > 65));
  assert.ok(drawingPath({ ...shape, fourth: b }, view).every(p => p.y <= 60 + 1e-8));
  const moved = translateDrawing(shape, a, b, view)!;
  assert.ok(isDrawing(moved));
  for (const handle of ["start", "end", "third", "fourth"] as const) {
    assert.deepEqual(moved[handle], { ...shape[handle], time: shape[handle].time + hour });
  }
  assert.equal(shapePath("double-curve", c, d, c, { x: 1e9, y: 1e11 }).length, 513);
});

test("shape drafts preview their baseline, invalid shapes disappear, and offscreen sampling is bounded", () => {
  const a = { x: 0, y: 0 }, b = { x: 10, y: 10 };
  for (const tool of ["ellipse", "curve", "arc", "rotated-rectangle"]) {
    assert.deepEqual(shapePath(tool, a, b), [a, b]);
    assert.deepEqual(shapePath(tool, a, b, { x: 4, y: 4 }), []);
    assert.deepEqual(shapePath(tool, a, b, { x: 5, y: NaN }), []);
  }
  for (const tool of ["circle", "ellipse", "curve", "arc"]) {
    assert.deepEqual(shapePath(tool, a, a), []);
    assert.deepEqual(shapePath(tool, a, { x: Infinity, y: 0 }), []);
    const small = shapePath(tool, a, b, { x: 2, y: 8 });
    const large = shapePath(tool, a, { x: 1e12, y: 1e10 }, { x: 2, y: 1e12 });
    assert.ok(large.length > small.length && large.length <= 513);
    assert.ok(large.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
  }
});
