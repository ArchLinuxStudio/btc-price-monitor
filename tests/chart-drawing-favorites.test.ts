import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { moveFavorites, parseDrawingFavorites, toggleDrawingFavorite } from "../src/chart-drawing-favorites.ts";
import { toolNames } from "../src/chart-drawing-tools.ts";

test("every drawing favorite has a unique source button, including text outside the menus", () => {
  const html = readFileSync(new URL("../src/chart.html", import.meta.url), "utf8");
  const tools = [...html.matchAll(/data-drawing-tool="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual([...tools].sort(), Object.keys(toolNames).sort());
  assert.match(html, /id="toggle-drawing-favorites"[^>]+aria-controls="drawing-favorites"/);
  assert.match(html, /href="\.\/chart-drawing-favorites\.css"/);
  const saved = { tools: tools.reverse(), visible: false, x: 0.125, y: 0.25 };
  assert.deepEqual(parseDrawingFavorites(JSON.stringify(saved)), saved);
});

test("invalid preferences cannot inject tools, duplicate shortcuts or move the grip outside the plot", () => {
  const empty = { tools: [], visible: true, x: 0.5, y: 1 };
  for (const raw of [null, "", "{", "false", "[]", '{"tools":{}}', '{"tools":[],"x":null,"y":true}']) {
    assert.deepEqual(parseDrawingFavorites(raw), empty);
  }
  const tools = ["text", "trend", "text", "unknown", "constructor", "__proto__", null, {}, ["range"], 123];
  assert.deepEqual(parseDrawingFavorites(JSON.stringify({ tools, visible: 0, x: -10, y: 10 })), {
    tools: ["text", "trend"], visible: true, x: 0, y: 1,
  });
});

test("starring reveals shortcuts in insertion order and unstarring leaves a hidden toolbar hidden", () => {
  const saved = parseDrawingFavorites('{"tools":["trend","path"],"visible":false,"x":0.9,"y":0.1}');
  const removed = toggleDrawingFavorite(saved, "trend");
  assert.deepEqual(removed, { tools: ["path"], visible: false, x: 0.9, y: 0.1 });
  assert.deepEqual(toggleDrawingFavorite(removed, "trend"), {
    tools: ["path", "trend"], visible: true, x: 0.9, y: 0.1,
  });
  assert.deepEqual(toggleDrawingFavorite(removed, "path").tools, []);
  assert.deepEqual(saved.tools, ["trend", "path"]);
});

test("favorite toolbar drag clamps to the current pane and keeps the horizontal position when full", () => {
  const start = { x: 0.5, y: 1 };
  assert.deepEqual(moveFavorites(start, 50, -40, 200, 80), { x: 0.75, y: 0.5 });
  assert.deepEqual(moveFavorites(start, -200, -200, 200, 80), { x: 0, y: 0 });
  assert.deepEqual(moveFavorites(start, 200, 200, 200, 80), { x: 1, y: 1 });
  assert.deepEqual(moveFavorites(start, 500, -20, 0, 80), { x: 0.5, y: 0.75 });
  assert.deepEqual(moveFavorites(start, NaN, -20, 100, -1), start);
});
