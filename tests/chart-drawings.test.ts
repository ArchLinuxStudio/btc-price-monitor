import test from "node:test";
import assert from "node:assert/strict";
import {
  DrawingStore, channelCorners, drawingAnchorAt, drawingAnchorCount, drawingRangeLabel,
  drawingSegments, isDrawing, normalizeDrawingText, projectDrawingAnchor, translateDrawing,
} from "../src/chart-drawings.ts";
import type { ChartDrawing, DrawingView } from "../src/chart-drawings.ts";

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

test("all new tools round trip alongside existing v1 drawings and reject missing or foreign handles", () => {
  const storage = memoryStorage();
  const models: ChartDrawing[] = [trend, { tool: "horizontal-ray", start: anchor },
    { ...trend, tool: "ray" }, { ...trend, tool: "extended" }, { ...trend, tool: "range" },
    { ...trend, tool: "channel", third: { time: start, price: 155 } }];
  assert.deepEqual(models.map(d => drawingAnchorCount(d.tool)), [2, 1, 2, 2, 2, 3]);
  const store = new DrawingStore(() => storage);
  assert.equal(store.write("BTC-USD", "coinbase", models), true);
  for (const invalid of [
    { ...trend, tool: "channel" }, { ...trend, tool: "horizontal-ray" }, { ...trend, third: anchor },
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
